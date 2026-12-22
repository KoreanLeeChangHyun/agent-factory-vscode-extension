#!/usr/bin/env node
// Starts, reloads and stops the AI's own sandbox Extension Development Host on this server, so the chat test bridge
// (scripts/debug-chat.mjs, tests/system/debug-scenario.mjs) works without the Human's F5 window (Human request
// 2026-12-20, 84bd616b). The server has no desktop VS Code or display, so a private copy of the installed VS Code server
// runs in web mode on 127.0.0.1 only, and headless Chromium keeps its workbench open with this checkout's extension/ as
// the development extension (ExtensionMode.Development, so the bridge is on) and AGENT_FACTORY_DEV_PLUGIN_ROOT=plugin/,
// like .vscode/launch.json "Run Main Chat Extension".
//
//   node scripts/sandbox-host.mjs launch [--project <dir>] [--no-build] [--server <dir>] [--locale ko] [--wait-sec 180]
//     (builds, starts the host in the background and waits for the bridge heartbeat; the default project is the
//      workspace's sandbox/ that the F5 sandbox used; the window shows Korean like the Human's, --locale en for English)
//   node scripts/sandbox-host.mjs status [--json]
//   node scripts/sandbox-host.mjs reload [--no-build]   (builds, then reloads the window so the new build runs; follows
//     the shared lease through `debug-chat.mjs reload` when the bridge is alive)
//   node scripts/sandbox-host.mjs close                 (stops every process the sandbox started)
// Afterwards: node scripts/debug-chat.mjs status --host ai (--host chooses when the F5 sandbox also runs).
//
// Everything lives under <AGENT_FACTORY_HOME>/cache/extension-sandbox (AGENT_FACTORY_EXTENSION_SANDBOX overrides): the
// server copy, user data (appdata/), extensions, the Chromium profile, host.json and host.log. The Human's
// ~/.vscode-server data, extensions and windows are never used, and the host gets a minimal environment, so nothing in it
// can reach the Human's VS Code window (VSCODE_IPC_HOOK_CLI, BROWSER) or this AI session (CLAUDECODE, run bindings).
// Exit codes: 0 done, 1 failed.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { heartbeatAge, LIVE_SECONDS, sandboxBridge, sandboxRoot } from "./debug-bridge-location.mjs";

const SELF = fileURLToPath(import.meta.url);
const EXTENSION = resolve(dirname(SELF), "..");
const WORKSPACE = resolve(EXTENSION, "..");
const PLUGIN = join(WORKSPACE, "plugin");
/** The project the Human's F5 sandbox opened (its chats' sessions work in it); --project overrides. */
const DEFAULT_PROJECT = join(WORKSPACE, "sandbox");
/** Set on the supervisor and inherited by everything it starts; `close` finds leftovers by it. */
const MARKER = "AF_EXTENSION_SANDBOX";
/**
 * Variables the host may inherit. Everything else stays out: this shell runs inside the Human's VS Code server
 * (VSCODE_IPC_HOOK_CLI, BROWSER and GIT_EDITOR reach their window) and inside an AI run (CLAUDECODE, AGENT_FACTORY_* run
 * bindings), and provider CLIs started by the sandbox must behave like the F5 sandbox's.
 */
const KEEP_ENV = /^(HOME|USER|LOGNAME|SHELL|PATH|LANG|LANGUAGE|LC_[A-Z]+|TZ|TMPDIR|XDG_RUNTIME_DIR|XDG_DATA_DIRS|XDG_CONFIG_HOME|XDG_CACHE_HOME|SSH_AUTH_SOCK|AGENT_FACTORY_HOME|PLAYWRIGHT_MODULE|PLAYWRIGHT_BROWSERS_PATH)$/;
/**
 * Workbench options for the AI's window only (served into the page, nothing written to disk): the smoke-test driver
 * switch makes a built web workbench honour the extensionDevelopmentPath payload, and the defaults keep the window
 * trusted and free of first-run pages and the built-in AI chat.
 */
const CONFIGURATION_DEFAULTS = {
  "security.workspace.trust.enabled": false,
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "chat.disableAIFeatures": true,
  "telemetry.telemetryLevel": "off",
  "extensions.autoUpdate": false,
  "extensions.autoCheckUpdates": false,
  "update.mode": "none"
};
/** A page served by Playwright has no address, so Chromium would block its WebSocket to 127.0.0.1 as a local-network request. */
const BROWSER_ARGS = ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights"];
const VIEWPORT = { width: 1400, height: 900 };

const root = sandboxRoot();
const paths = {
  state: join(root, "host.json"), token: join(root, "token"), log: join(root, "host.log"), browser: join(root, "browser"),
  appdata: join(root, "appdata"), extensions: join(root, "extensions"), serverData: join(root, "server-data"), servers: join(root, "server"),
  bridge: sandboxBridge()
};

const options = { build: true, json: false, waitSec: 180, project: undefined, server: undefined, locale: "ko" };

const delay = milliseconds => new Promise(done => setTimeout(done, milliseconds));
function fail(text) { console.error(text); process.exit(1); }
function readJson(path) { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return undefined; } }
function alive(pid) { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch { return false; } }
function writeState(state) {
  mkdirSync(root, { recursive: true });
  writeFileSync(`${paths.state}.tmp`, JSON.stringify(state, null, 1), { mode: 0o600 });
  renameSync(`${paths.state}.tmp`, paths.state);
}

/** The minimal host environment (see KEEP_ENV); PATH also loses the Human's VS Code remote CLI. */
export function hostEnvironment(source, extra) {
  const env = {};
  for (const [key, value] of Object.entries(source)) if (KEEP_ENV.test(key) && value !== undefined) env[key] = value;
  if (env.PATH) env.PATH = env.PATH.split(":").filter(entry => entry && !/[/\\]\.vscode-server[/\\]|[/\\]remote-cli$/.test(entry)).join(":");
  return { ...env, ...extra };
}

/** Processes the sandbox started, found by the marker every one of them inherits (also detached ones and Chromium). */
export function sandboxProcesses(marker = `${MARKER}=${root}`, procRoot = "/proc") {
  const found = [];
  let names;
  try { names = readdirSync(procRoot); } catch { return found; }
  for (const name of names) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    let environ;
    try { environ = readFileSync(join(procRoot, name, "environ"), "latin1"); } catch { continue; }
    if (!environ.split("\0").includes(marker)) continue;
    let cmd = "";
    try { cmd = readFileSync(join(procRoot, name, "cmdline"), "utf8").split("\0").join(" ").trim(); } catch { /* exited */ }
    found.push({ pid: Number(name), cmd });
  }
  return found;
}

/** Only the web build of the server has the page the sandbox opens; the installation VS Code makes for Remote-SSH may lack it. */
export function hasWebWorkbench(dir) {
  return existsSync(join(dir, "bin", "code-server")) && existsSync(join(dir, "node"))
    && existsSync(join(dir, "out", "vs", "code", "browser", "workbench", "workbench.html"));
}

/** The newest server in `parent` that can show the workbench, or undefined. */
export function newestWebServer(parent) {
  return (existsSync(parent) ? readdirSync(parent) : []).filter(name => !name.includes(".partial")).map(name => join(parent, name))
    .filter(hasWebWorkbench).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

/** The server to run: --server, else a copy kept from before, else the Human's installation (only read and copied, never run). */
function webServer() {
  const installed = join(homedir(), ".vscode-server", "bin");
  const chosen = options.server ? resolve(options.server) : newestWebServer(paths.servers) ?? newestWebServer(installed);
  if (chosen && hasWebWorkbench(chosen)) return chosen;
  return fail(`${chosen ?? `No server under ${paths.servers} or ${installed}`} has no web workbench. Unpack the web build `
    + `(https://update.code.visualstudio.com/latest/server-linux-x64-web/stable) into a new folder under ${paths.servers}, or pass --server <dir>.`);
}

/**
 * A private copy of the server: VS Code removes old server versions from ~/.vscode-server when it updates, which must not
 * stop the sandbox. Hard links make the copy free when both are on one file system. Copies are never deleted here: a newer
 * installation can lack the web workbench, and then an older copy is the only one that works (Human decision 2026-12-22).
 */
function serverCopy(source) {
  if (dirname(source) === paths.servers) return source;
  const target = join(paths.servers, basename(source));
  if (hasWebWorkbench(target)) return target;
  mkdirSync(paths.servers, { recursive: true });
  const partial = `${target}.partial-${Date.now()}`;
  if (spawnSync("cp", ["-al", source, partial]).status !== 0
    && spawnSync("cp", ["-a", source, `${partial}-full`], { stdio: "inherit" }).status !== 0) fail(`Could not copy ${source} to ${partial}-full`);
  if (existsSync(target)) renameSync(target, `${target}.no-web-${Date.now()}`);
  renameSync(existsSync(`${partial}-full`) ? `${partial}-full` : partial, target);
  console.log(`server copy ${target}`);
  return target;
}

function build() {
  console.log("building extension (npm run build)");
  const result = spawnSync("npm", ["run", "build"], { cwd: EXTENSION, stdio: ["ignore", "inherit", "inherit"] });
  if (result.status !== 0) fail("The extension build failed; the sandbox was not changed.");
}

/** Waits for a bridge heartbeat written after `since` by a host process other than `previousPid`. */
async function waitForBridge(since, previousPid, supervisorPid) {
  const until = Date.now() + options.waitSec * 1000;
  while (Date.now() < until) {
    const beat = readJson(join(paths.bridge, "bridge.json"));
    if (beat && Date.parse(beat.heartbeatAt) > since && beat.pid !== previousPid && heartbeatAge(paths.bridge) < LIVE_SECONDS) return beat;
    if (supervisorPid && !alive(supervisorPid)) fail(`The sandbox stopped while starting; see ${paths.log}`);
    await delay(1000);
  }
  fail(`No bridge heartbeat within ${options.waitSec} s; see ${paths.log}`);
}

function describe() {
  const state = readJson(paths.state);
  const running = Boolean(state && alive(state.supervisorPid));
  const age = heartbeatAge(paths.bridge);
  const beat = readJson(join(paths.bridge, "bridge.json"));
  return {
    running, root, bridge: paths.bridge, heartbeatAgeSeconds: Number.isFinite(age) ? Math.round(age * 10) / 10 : null,
    bridgeLive: age < LIVE_SECONDS, hostPid: beat?.pid ?? null,
    ...(state ? { supervisorPid: state.supervisorPid, serverPid: state.serverPid, serverAlive: alive(state.serverPid), port: state.port,
      url: state.url, project: state.project, extension: state.extension, pluginRoot: state.pluginRoot, server: state.server,
      startedAt: state.startedAt, stoppedAt: state.stoppedAt } : {}),
    processes: sandboxProcesses().length, log: paths.log
  };
}

function printStatus(info) {
  if (options.json) { console.log(JSON.stringify(info, null, 1)); return; }
  console.log(`AI sandbox ${info.running ? "running" : "stopped"}${info.url ? ` · ${info.url}` : ""}`);
  if (info.project) console.log(`project  ${info.project}\nextension ${info.extension} (plugin ${info.pluginRoot})\nserver   ${info.server}`);
  if (info.supervisorPid) console.log(`pids     supervisor ${info.supervisorPid} · server ${info.serverPid}${info.serverAlive ? "" : " (exited)"} · extension host ${info.hostPid ?? "-"}`);
  console.log(`bridge   ${info.bridge} · heartbeat ${info.heartbeatAgeSeconds ?? "none"}${info.heartbeatAgeSeconds === null ? "" : " s ago"}${info.bridgeLive ? " (live)" : ""}`);
  console.log(`processes ${info.processes} · log ${info.log}`);
}

async function launch() {
  const state = readJson(paths.state);
  if (state && alive(state.supervisorPid)) { console.log("The AI sandbox is already running."); printStatus(describe()); return; }
  const project = resolve(options.project ?? DEFAULT_PROJECT);
  if (!existsSync(project) || !statSync(project).isDirectory()) fail(`The test project ${project} does not exist; pass --project <dir>.`);
  if (!existsSync(join(EXTENSION, "package.json")) || !existsSync(join(PLUGIN, "scripts"))) fail(`No extension/ and plugin/ checkout at ${WORKSPACE}`);
  const leftovers = sandboxProcesses();
  if (leftovers.length) { console.log(`stopping ${leftovers.length} process(es) left from an earlier sandbox`); await stopProcesses(leftovers); }
  if (options.build) build();
  if (!existsSync(join(EXTENSION, "dist", "extension.js"))) fail("extension/dist/extension.js is missing; build the extension first.");
  const server = serverCopy(webServer());
  for (const dir of [root, paths.appdata, paths.extensions, paths.serverData, paths.browser]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(paths.token, randomBytes(32).toString("hex"), { mode: 0o600 });
  const port = await reusablePort(state?.port);
  const since = Date.now();
  const previousPid = readJson(join(paths.bridge, "bridge.json"))?.pid;
  const log = openSync(paths.log, "a");
  const child = spawn(process.execPath, [SELF, "serve"], {
    cwd: root, detached: true, stdio: ["ignore", log, log],
    env: hostEnvironment(process.env, { [MARKER]: root, AF_SANDBOX_PROJECT: project, AF_SANDBOX_SERVER: server,
      AF_SANDBOX_LOCALE: options.locale, AF_SANDBOX_PORT: String(port), AGENT_FACTORY_DEV_PLUGIN_ROOT: PLUGIN, VSCODE_APPDATA: paths.appdata })
  });
  child.unref();
  closeSync(log);
  console.log(`starting the AI sandbox (supervisor ${child.pid}, project ${project})`);
  await waitForBridge(since, previousPid, child.pid);
  printStatus(describe());
  console.log("\nnext: node scripts/debug-chat.mjs status --host ai");
}

/**
 * The workbench keeps each window's state (open chat tabs, workspace state such as chat names) under its address, and the
 * address carries the port, so the previous port is used again while it is free.
 */
async function reusablePort(previous) {
  const free = port => new Promise(done => {
    const probe = createServer();
    probe.once("error", () => done(undefined));
    probe.listen(port, "127.0.0.1", () => { const chosen = probe.address().port; probe.close(() => done(chosen)); });
  });
  if (Number.isInteger(previous) && previous > 0 && await free(previous)) return previous;
  if (previous) console.log(`port ${previous} is in use; the sandbox window gets a new address and starts without its earlier tabs`);
  return free(0);
}

async function stopProcesses(list) {
  for (const { pid } of list) { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } }
  const until = Date.now() + 5000;
  while (Date.now() < until && list.some(({ pid }) => alive(pid))) await delay(200);
  for (const { pid } of list) if (alive(pid)) { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
  await delay(300);
}

async function close() {
  const state = readJson(paths.state);
  if (state && alive(state.supervisorPid)) {
    process.kill(state.supervisorPid, "SIGTERM");
    const until = Date.now() + 30_000;
    while (Date.now() < until && alive(state.supervisorPid)) await delay(250);
    if (alive(state.supervisorPid)) process.kill(state.supervisorPid, "SIGKILL");
    console.log(`stopped supervisor ${state.supervisorPid}`);
  } else console.log("The AI sandbox supervisor is not running.");
  const leftovers = sandboxProcesses();
  if (leftovers.length) {
    console.log(`stopping ${leftovers.length} remaining sandbox process(es):`);
    for (const { pid, cmd } of leftovers) console.log(`  ${pid} ${cmd.slice(0, 160)}`);
    await stopProcesses(leftovers);
  }
  rmSync(paths.token, { force: true });
  if (state) writeState({ ...state, stoppedAt: new Date().toISOString() });
  const remaining = sandboxProcesses();
  console.log(`remaining sandbox processes: ${remaining.length}`);
  for (const { pid, cmd } of remaining) console.log(`  ${pid} ${cmd.slice(0, 160)}`);
  if (remaining.length) process.exit(1);
}

async function reload() {
  const state = readJson(paths.state);
  if (!state || !alive(state.supervisorPid)) fail("The AI sandbox is not running; start it with: node scripts/sandbox-host.mjs launch");
  if (options.build) build();
  if (heartbeatAge(paths.bridge) < LIVE_SECONDS) {
    // Through the bridge, so the shared lease (a scenario run in progress) is respected and the restart is confirmed.
    const result = spawnSync(process.execPath, [join(EXTENSION, "scripts", "debug-chat.mjs"), "reload", "--host", "ai"], { stdio: "inherit" });
    process.exit(result.status ?? 1);
  }
  // No live bridge (the previous build failed to start): reload the page itself.
  const since = Date.now();
  const previousPid = readJson(join(paths.bridge, "bridge.json"))?.pid;
  process.kill(state.supervisorPid, "SIGUSR2");
  console.log("reloading the sandbox window (no live bridge)");
  const beat = await waitForBridge(since, previousPid, state.supervisorPid);
  console.log(`  restarted · pid ${beat.pid}`);
}

/** The background supervisor: runs the server and keeps the workbench open until SIGTERM. */
async function serve() {
  const project = process.env.AF_SANDBOX_PROJECT, server = process.env.AF_SANDBOX_SERVER;
  const token = readFileSync(paths.token, "utf8").trim();
  const stamp = () => new Date().toISOString();
  const startedAt = Date.now();
  let stopping = false, context, page;
  const serverProcess = spawn(join(server, "bin", "code-server"), ["--host", "127.0.0.1", "--port", process.env.AF_SANDBOX_PORT || "0", "--connection-token-file", paths.token,
    "--accept-server-license-terms", "--server-data-dir", paths.serverData, "--extensions-dir", paths.extensions, "--telemetry-level", "off"],
  { cwd: root, detached: true, stdio: ["ignore", "pipe", "pipe"], env: process.env });
  const shutdown = async code => {
    if (stopping) return;
    stopping = true;
    console.log(`${stamp()} stopping`);
    // Unloading the page lets the workbench write its state (tabs, chat names) before the browser closes.
    if (page && !page.isClosed()) {
      const closed = new Promise(done => page.once("close", done));
      await page.close({ runBeforeUnload: true }).catch(() => undefined);
      await Promise.race([closed, delay(10_000)]);
      await delay(1000);
    }
    await Promise.race([context?.close().catch(() => undefined), delay(10_000)]);
    try { process.kill(-serverProcess.pid, "SIGTERM"); } catch { /* gone */ }
    const until = Date.now() + 10_000;
    while (Date.now() < until && alive(serverProcess.pid)) await delay(200);
    try { process.kill(-serverProcess.pid, "SIGKILL"); } catch { /* gone */ }
    process.exit(code);
  };
  process.on("SIGTERM", () => { void shutdown(0); });
  process.on("SIGINT", () => { void shutdown(0); });
  serverProcess.on("exit", code => { console.log(`${stamp()} server exited (${code})`); void shutdown(1); });
  const port = await new Promise((done, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("The server did not report its port within 60 s")), 60_000);
    const read = chunk => {
      process.stdout.write(chunk);
      output += chunk;
      const match = /Server bound to 127\.0\.0\.1:(\d+)/.exec(output);
      if (match) { clearTimeout(timer); done(Number(match[1])); }
    };
    serverProcess.stdout.setEncoding("utf8"); serverProcess.stderr.setEncoding("utf8");
    serverProcess.stdout.on("data", read); serverProcess.stderr.on("data", chunk => process.stdout.write(chunk));
  }).catch(async error => { console.log(`${stamp()} ${error.message}`); await shutdown(1); });
  // Later server output stays in the log.
  serverProcess.stdout.on("data", () => undefined);

  const authority = `127.0.0.1:${port}`;
  const url = workbenchUrl(authority, project, EXTENSION);
  const require = createRequire(import.meta.url);
  const { playwright } = require("./playwright-module.cjs").loadPlaywright();
  context = await playwright.chromium.launchPersistentContext(paths.browser, { headless: true, args: BROWSER_ARGS, viewport: VIEWPORT, env: process.env });
  const locale = process.env.AF_SANDBOX_LOCALE || "ko";
  // The display language the Human's F5 sandbox shows (the server reads this cookie; --locale en switches).
  await context.addCookies([{ name: "vscode-tkn", value: token, url: `http://${authority}/` }, { name: "vscode.nls.locale", value: locale, url: `http://${authority}/` }]);
  await context.addInitScript(value => { try { globalThis.localStorage.setItem("vscode.nls.locale", value); } catch { /* storage unavailable */ } }, locale);
  await context.route(request => request.origin === `http://${authority}` && request.pathname === "/", async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({ response, body: injectWorkbenchOptions(await response.text()) });
  });
  const open = async () => {
    page = await context.newPage();
    // A window reload asks before unloading; Playwright would otherwise dismiss the question and cancel the reload.
    page.on("dialog", dialog => { void (dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()).catch(() => undefined); });
    page.on("crash", () => { console.log(`${stamp()} workbench page crashed; reopening`); void page.close().catch(() => undefined); });
    page.on("close", () => { if (!stopping) { console.log(`${stamp()} workbench page closed; reopening`); void open(); } });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(error => console.log(`${stamp()} ${error.message}`));
    const language = await page.evaluate(() => globalThis._VSCODE_NLS_LANGUAGE ?? "en").catch(() => "unknown");
    console.log(`${stamp()} workbench language ${language}`);
  };
  for (const stale of context.pages()) await stale.close().catch(() => undefined);
  await open();
  process.on("SIGUSR2", () => { console.log(`${stamp()} reloading the workbench`); void page?.reload({ waitUntil: "domcontentloaded" }).catch(error => console.log(`${stamp()} ${error.message}`)); });
  writeState({ schemaVersion: 1, supervisorPid: process.pid, serverPid: serverProcess.pid, port, url: `http://${authority}/`, project,
    extension: EXTENSION, pluginRoot: process.env.AGENT_FACTORY_DEV_PLUGIN_ROOT, server, locale, startedAt: stamp() });
  console.log(`${stamp()} workbench open on ${authority} (project ${project})`);
  await ensureDebugChat(page, startedAt).then(text => console.log(`${stamp()} ${text}`), error => console.log(`${stamp()} debug chat setup failed: ${error.message}`));
}

/** Chat titles the live bridge reports, or undefined while no host writes a heartbeat. */
function liveChatTitles(since) {
  const beat = readJson(join(paths.bridge, "bridge.json"));
  const fresh = beat && Date.parse(beat.heartbeatAt) > since && heartbeatAge(paths.bridge) < LIVE_SECONDS;
  return fresh ? (beat.chats ?? []).map(chat => chat.title) : undefined;
}

/** Runs a contributed command through the command palette by its English title (the web workbench runs in English). */
async function runCommand(page, id) {
  const titles = readJson(join(EXTENSION, "package.nls.json")) ?? {};
  const contributed = (readJson(join(EXTENSION, "package.json"))?.contributes?.commands ?? []).find(item => item.command === id);
  if (!contributed) throw new Error(`The extension contributes no command ${id}`);
  const title = String(contributed.title).replace(/^%(.+)%$/, (match, key) => titles[key] ?? match);
  await page.locator(".monaco-workbench").waitFor({ timeout: 60_000 });
  const input = page.locator(".quick-input-widget input").first();
  // A chat webview may hold the focus; keys typed into its frame do not open the workbench's palette.
  for (let attempt = 0; ; attempt++) {
    await page.evaluate(() => { globalThis.document.activeElement?.blur(); });
    await page.keyboard.press("F1");
    if (await input.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) break;
    if (attempt === 4) throw new Error("the command palette did not open");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(2000);
  }
  await input.fill(`>${contributed.category ? `${contributed.category}: ` : ""}${title}`);
  await page.waitForTimeout(500);
  await page.keyboard.press("Enter");
}

/**
 * The bridge's default chat is the owner chat titled "디버그센터" (DEFAULT_DEBUG_CHAT). The AI sandbox starts with its own
 * user data, so on the first start the chat is created and named like the Human named theirs in the F5 sandbox.
 */
async function ensureDebugChat(page, since, title = "디버그센터") {
  const until = Date.now() + 120_000;
  let titles;
  // Only a heartbeat written after this start counts; the previous host's last one can still look fresh.
  while (!(titles = liveChatTitles(since)) && Date.now() < until) await delay(1000);
  if (!titles) throw new Error("no live bridge");
  if (titles.includes(title)) return `debug chat ${title} exists`;
  await runCommand(page, "agentFactory.mainChat.open");
  await page.waitForTimeout(4000);
  await runCommand(page, "agentFactory.mainChat.rename");
  const input = page.locator(".quick-input-widget input").first();
  await input.waitFor({ state: "visible", timeout: 10_000 });
  await page.waitForTimeout(300);
  await input.fill(title);
  await page.keyboard.press("Enter");
  const named = Date.now() + 30_000;
  while (Date.now() < named) {
    if (liveChatTitles(since)?.includes(title)) return `created the debug chat ${title}`;
    await delay(1000);
  }
  throw new Error(`the chat ${title} did not appear in the bridge heartbeat`);
}

/** The workbench URL: the folder to open and the development extension as the web workbench's payload. */
export function workbenchUrl(authority, project, extension) {
  const payload = JSON.stringify([["extensionDevelopmentPath", `vscode-remote://${authority}${extension}`]]);
  return `http://${authority}/?folder=${encodeURIComponent(project)}&payload=${encodeURIComponent(payload)}`;
}

/** Adds the AI window's workbench options to the server's HTML-escaped configuration attribute. */
export function injectWorkbenchOptions(html) {
  const unescape = text => text.replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const escape = text => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let found = false;
  const result = html.replace(/(id="vscode-workbench-web-configuration" data-settings=")([^"]*)(")/, (match, start, value, end) => {
    const config = JSON.parse(unescape(value));
    config.developmentOptions = { ...config.developmentOptions, enableSmokeTestDriver: true };
    config.configurationDefaults = { ...config.configurationDefaults, ...CONFIGURATION_DEFAULTS };
    found = true;
    return `${start}${escape(JSON.stringify(config))}${end}`;
  });
  if (!found) throw new Error("The workbench page has no vscode-workbench-web-configuration element");
  return result;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === SELF;
if (isMain) {
  const args = process.argv.slice(3);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--no-build") options.build = false;
    else if (arg === "--json") options.json = true;
    else if (arg === "--wait-sec") options.waitSec = Number(args[++index]);
    else if (arg === "--project") options.project = args[++index];
    else if (arg === "--server") options.server = args[++index];
    else if (arg === "--locale") options.locale = args[++index];
    else fail(`Unknown option ${arg} (see the header of scripts/sandbox-host.mjs)`);
  }
  const command = process.argv[2];
  if (command === "launch") await launch();
  else if (command === "status") printStatus(describe());
  else if (command === "close" || command === "shutdown") await close();
  else if (command === "reload") await reload();
  else if (command === "serve") await serve();
  else fail("Unknown sandbox action: use launch, status, reload or close (see the header of scripts/sandbox-host.mjs)");
}
