import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bridgeCandidates, heartbeatAge, sandboxBridge, sandboxRoot, selectBridge } from "../../scripts/debug-bridge-location.mjs";
import { hostEnvironment, injectWorkbenchOptions, newestWebServer, sandboxProcesses, workbenchUrl } from "../../scripts/sandbox-host.mjs";

const env = { AGENT_FACTORY_HOME: "/runtime" };
const home = "/home/someone";
const AI = "/runtime/cache/extension-sandbox/appdata/Code/User/globalStorage/agent-factory.agent-factory-main-chat/debug-bridge";
const F5 = "/home/someone/.vscode-server/data/User/globalStorage/agent-factory.agent-factory-main-chat/debug-bridge";
/** A file system where the given bridges exist with the given heartbeat ages (seconds). */
const world = ages => ({ env, home, exists: path => Object.keys(ages).some(bridge => path === join(bridge, "bridge.json")), age: path => ages[path] ?? Infinity });

test("the AI sandbox keeps its state under the runtime cache, never the Human's VS Code data", () => {
  assert.equal(sandboxRoot(env), "/runtime/cache/extension-sandbox");
  assert.equal(sandboxRoot({ ...env, AGENT_FACTORY_EXTENSION_SANDBOX: "/elsewhere" }), "/elsewhere");
  assert.equal(sandboxBridge(env), AI);
  assert.deepEqual(bridgeCandidates(env, home).map(candidate => candidate.host), ["ai", "f5", "f5"]);
});

test("the one live sandbox is used; when both run the caller must choose", () => {
  assert.deepEqual(selectBridge(world({ [AI]: 2, [F5]: 3_000_000 })), { path: AI, host: "ai", reason: "only live sandbox" });
  assert.deepEqual(selectBridge(world({ [AI]: 900, [F5]: 1 })), { path: F5, host: "f5", reason: "only live sandbox" });
  const both = selectBridge(world({ [AI]: 1, [F5]: 2 }));
  assert.match(both.error, /Both the AI sandbox .* and the F5 sandbox .* are running; choose one with --host ai or --host f5/);
  assert.deepEqual(selectBridge({ ...world({ [AI]: 1, [F5]: 2 }), host: "f5" }), { path: F5, host: "f5", reason: "--host" });
  assert.deepEqual(selectBridge({ ...world({ [AI]: 1, [F5]: 2 }), env: { ...env, AGENT_FACTORY_DEBUG_HOST: "ai" } }), { path: AI, host: "ai", reason: "--host" });
});

test("with no live sandbox the most recent bridge is returned so its stale heartbeat is reported", () => {
  assert.deepEqual(selectBridge(world({ [AI]: 400, [F5]: 3_000_000 })), { path: AI, host: "ai", reason: "most recent bridge" });
  assert.match(selectBridge(world({})).error, /No chat test bridge found .*sandbox-host\.mjs launch/);
  assert.match(selectBridge({ ...world({ [AI]: 1 }), host: "f5" }).error, /No chat test bridge found .*\.vscode-server/);
  assert.match(selectBridge({ ...world({}), host: "desktop" }).error, /Unknown sandbox host "desktop"/);
});

test("--bridge and AGENT_FACTORY_DEBUG_BRIDGE name a bridge directly", () => {
  assert.deepEqual(selectBridge({ ...world({}), bridge: "/x" }), { path: "/x", host: "explicit", reason: "--bridge" });
  assert.deepEqual(selectBridge({ ...world({}), env: { ...env, AGENT_FACTORY_DEBUG_BRIDGE: "/y" } }), { path: "/y", host: "explicit", reason: "AGENT_FACTORY_DEBUG_BRIDGE" });
});

test("the host environment cannot reach the Human's VS Code window or this AI run", () => {
  const result = hostEnvironment({
    HOME: home, LANG: "ko_KR.UTF-8", LC_ALL: "C.UTF-8", AGENT_FACTORY_HOME: "/runtime",
    PATH: `/usr/bin:${home}/.vscode-server/bin/abc/bin/remote-cli:${home}/.local/bin:/opt/x/remote-cli`,
    VSCODE_IPC_HOOK_CLI: "/run/user/1000/vscode-ipc.sock", BROWSER: `${home}/.vscode-server/bin/abc/bin/helpers/browser.sh`,
    GIT_EDITOR: "code --wait", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "s", AGENT_FACTORY_PARENT_STATE: "p",
    AGENT_FACTORY_EXECUTION_POLICY: "bypass", ELECTRON_RUN_AS_NODE: "1", VSCODE_NLS_CONFIG: "{}"
  }, { AF_EXTENSION_SANDBOX: "/root" });
  assert.deepEqual(result, { HOME: home, LANG: "ko_KR.UTF-8", LC_ALL: "C.UTF-8", AGENT_FACTORY_HOME: "/runtime", PATH: `/usr/bin:${home}/.local/bin`, AF_EXTENSION_SANDBOX: "/root" });
});

test("a server without the web workbench is passed over, even when it is newer", () => {
  const servers = mkdtempSync(join(tmpdir(), "af-sandbox-servers-"));
  const server = (name, web, seconds) => {
    const dir = join(servers, name), workbench = join(dir, "out", "vs", "code", "browser", "workbench");
    for (const path of [join(dir, "bin"), ...(web ? [workbench] : [])]) mkdirSync(path, { recursive: true });
    for (const file of [join(dir, "bin", "code-server"), join(dir, "node"), ...(web ? [join(workbench, "workbench.html")] : [])]) writeFileSync(file, "");
    utimesSync(dir, seconds, seconds);
    return dir;
  };
  try {
    assert.equal(newestWebServer(join(servers, "missing")), undefined);
    server("remote-only", false, 3000);
    assert.equal(newestWebServer(servers), undefined);
    server("older-web", true, 1000);
    const newer = server("newer-web", true, 2000);
    server("newest-web.partial-1", true, 4000);
    assert.equal(newestWebServer(servers), newer);
  } finally { rmSync(servers, { recursive: true, force: true }); }
});

test("the workbench page gets the development payload and the AI window's options", () => {
  const url = new URL(workbenchUrl("127.0.0.1:4000", "/work/sandbox", "/work/extension"));
  assert.equal(url.origin, "http://127.0.0.1:4000");
  assert.equal(url.searchParams.get("folder"), "/work/sandbox");
  assert.deepEqual(JSON.parse(url.searchParams.get("payload")), [["extensionDevelopmentPath", "vscode-remote://127.0.0.1:4000/work/extension"]]);
  assert.equal(url.searchParams.has("tkn"), false, "the connection token travels as a cookie, never in the address");

  const original = { remoteAuthority: "127.0.0.1:4000", developmentOptions: { logLevel: 2 }, note: "a \"quoted\" <tag> & more" };
  const escaped = JSON.stringify(original).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = `<head><meta id="vscode-workbench-web-configuration" data-settings="${escaped}">\n<meta id="other" data-settings="x"></head>`;
  const injected = injectWorkbenchOptions(html);
  const value = /data-settings="([^"]*)"/.exec(injected)[1].replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const config = JSON.parse(value);
  assert.equal(config.note, original.note);
  assert.deepEqual(config.developmentOptions, { logLevel: 2, enableSmokeTestDriver: true });
  assert.equal(config.configurationDefaults["security.workspace.trust.enabled"], false);
  assert.equal(config.configurationDefaults["chat.disableAIFeatures"], true);
  assert.match(injected, /<meta id="other" data-settings="x">/);
  assert.throws(() => injectWorkbenchOptions("<html></html>"), /no vscode-workbench-web-configuration element/);
});

test("close finds every process that inherited the sandbox marker, and only those", () => {
  const proc = mkdtempSync(join(tmpdir(), "af-sandbox-host-test-"));
  try {
    const add = (pid, environ, cmdline) => {
      mkdirSync(join(proc, String(pid)));
      writeFileSync(join(proc, String(pid), "environ"), environ.join("\0") + "\0");
      writeFileSync(join(proc, String(pid), "cmdline"), cmdline.join("\0"));
    };
    add(101, ["HOME=/h", "AF_EXTENSION_SANDBOX=/root"], ["node", "server-main.js"]);
    add(102, ["AF_EXTENSION_SANDBOX=/root/other"], ["chrome"]);
    add(103, ["X_AF_EXTENSION_SANDBOX=/root"], ["codex"]);
    add(104, ["PATH=/bin", "AF_EXTENSION_SANDBOX=/root"], ["chrome", "--headless"]);
    mkdirSync(join(proc, "self"));
    assert.deepEqual(sandboxProcesses("AF_EXTENSION_SANDBOX=/root", proc).sort((a, b) => a.pid - b.pid),
      [{ pid: 101, cmd: "node server-main.js" }, { pid: 104, cmd: "chrome --headless" }]);
  } finally { rmSync(proc, { recursive: true, force: true }); }
});

test("a heartbeat counts only while the extension host that wrote it still runs", () => {
  const bridge = mkdtempSync(join(tmpdir(), "af-sandbox-host-test-"));
  try {
    const now = Date.parse("2026-12-20T21:00:10Z");
    writeFileSync(join(bridge, "bridge.json"), JSON.stringify({ pid: 4242, heartbeatAt: "2026-12-20T21:00:08Z" }));
    assert.equal(heartbeatAge(bridge, now, () => true), 2);
    // Right after close the last heartbeat is 2 s old, but its host is gone: a request would never be answered.
    assert.equal(heartbeatAge(bridge, now, pid => pid !== 4242), Infinity);
    assert.equal(heartbeatAge(join(bridge, "missing"), now, () => true), Infinity);
  } finally { rmSync(bridge, { recursive: true, force: true }); }
});
