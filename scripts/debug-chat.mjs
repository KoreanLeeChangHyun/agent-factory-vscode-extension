#!/usr/bin/env node
// Drives the development host's chat test bridge (src/infrastructure/vscode/debug/debug-bridge.ts).
// The sandbox Extension Development Host must run a build that contains the bridge.
//
//   node scripts/debug-chat.mjs status
//   node scripts/debug-chat.mjs send [--chat 담당자] [--gap-ms 300] [--wait-sec 1800] [--no-follow] "message" ["message" ...]
//     (waits until work the owner delegated during the test has finished and been reported; --no-follow stops at
//      the owner's own answers)
//   node scripts/debug-chat.mjs snapshot [--chat 담당자]
//   node scripts/debug-chat.mjs clear [--chat 담당자]
//   node scripts/debug-chat.mjs reset-sandbox-view --authorization-reference message:<id>
//     (development sandbox only; refuses while any runtime Main session remains)
//   node scripts/debug-chat.mjs close [--chat 담당자]   (closes the chat's tab; the next snapshot/capture reopens it)
//   node scripts/debug-chat.mjs result <id>
//   node scripts/debug-chat.mjs reload            (reloads the development window and restores its tabs with the new build)
//   node scripts/debug-chat.mjs quota [claude] [codex] [antigravity]   (marks providers as used up for the automatic
//     provider switch until cleared by `quota` without providers or a host restart; no real quota is spent)
//   node scripts/debug-chat.mjs capture [--chat 담당자] [--view performers|dashboard|flow|chat|logs|docs] [--click "#model-button" ...] [--keep]
//                                       [--element ".composer"] [--out shot.png]
//   capture --keep --select "select" "value" --fill "input" "text" [--click "button"]
//     (operate live form controls before clicks; keep also leaves the control-center screen open)
//     (the chat serializes its live document; Playwright renders it with the extension's own CSS into a PNG. Clicks run
//      before the capture and are undone afterwards unless --keep. --view captures that control center screen of the chat's
//      project instead; a screen that was not open opens without focus and closes again. Playwright is found by
//      scripts/playwright-module.cjs.)
// While a scenario run (scripts/debug-scenario.mjs) holds <bridge>/lease.json, send, clear and reload from anyone else wait
// for it to end (several AI sessions share one sandbox); status, snapshot, capture and result never wait.
// The bridge: --host ai (scripts/sandbox-host.mjs, the AI's own sandbox) or --host f5 (the Human's F5 window); without it
// the one live sandbox is used and, when both run, the command asks for --host. --bridge <dir> names a bridge directly.
// Add --json to print the full result. Exit codes: 0 finished, 1 failed or no bridge, 2 still running when the wait ended,
// 3 the captured chat shows runtime guidance inside a user message.
import { existsSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { LIVE_SECONDS, processAlive, selectBridge } from "./debug-bridge-location.mjs";


const args = process.argv.slice(2);
const command = args.shift();
const options = { chat: undefined, gapMs: undefined, waitSec: 1800, json: false, bridge: undefined, clicks: [], controls: [], keep: false, element: undefined, out: undefined, follow: true, view: undefined };
const positional = [];
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "--chat") options.chat = args[++index];
  else if (arg === "--gap-ms") options.gapMs = Number(args[++index]);
  else if (arg === "--wait-sec") options.waitSec = Number(args[++index]);
  else if (arg === "--bridge") options.bridge = args[++index];
  else if (arg === "--host") options.host = args[++index];
  else if (arg === "--json") options.json = true;
  else if (arg === "--click") options.clicks.push(args[++index]);
  else if (arg === "--select" || arg === "--fill") options.controls.push({ kind: arg.slice(2), selector: args[++index], value: args[++index] });
  else if (arg === "--keep") options.keep = true;
  else if (arg === "--no-follow") options.follow = false;
  else if (arg === "--view") options.view = args[++index];
  else if (arg === "--authorization-reference") options.authorizationReference = args[++index];
  else if (arg === "--element") options.element = args[++index];
  else if (arg === "--out") options.out = args[++index];
  else positional.push(arg);
}

const fail = text => { console.error(text); process.exit(1); };
const selected = selectBridge({ bridge: options.bridge, host: options.host });
const bridge = selected.path;
if (!["status", "send", "snapshot", "clear", "result", "reload", "capture", "quota", "close", "reset-sandbox-view"].includes(command)) fail("Unknown debug action (see the header of this file)");
if (command === "reset-sandbox-view" && !options.authorizationReference?.trim()) fail("reset-sandbox-view requires --authorization-reference");
if (!bridge) fail(selected.error);
if (command === "status") console.log(`bridge ${selected.host} ${bridge} (${selected.reason})`);
const read = path => JSON.parse(readFileSync(path, "utf8"));

/**
 * User rows of the captured chat that still show recorded runtime guidance as if the Human wrote it (2026-10-18: an
 * internal session's restored turn showed every guidance block). Exit code 3 marks such a capture.
 */
const GUIDANCE = /(^|\n)\[(Orchestrator mode|End [^\]\n]+|Concurrent (?:conductor|owner) session[^\]\n]*|Managed submission preparation[^\]\n]*|Delegated agent [^\]\n]+|Main conversation routing observation|Background workflow status[^\]\n]*|Agent Factory administrator command handoff)\]\n/;
function guidanceLeaks(result) {
  return (result.snapshot?.timeline ?? []).filter(item => item.type === "user" && typeof item.text === "string" && GUIDANCE.test(item.text));
}

/**
 * The captured theme names the Human's desktop fonts (Windows UI fonts, a Korean coding font); this server lacks them.
 * Each is aliased to the closest installed face with the same metrics class, so widths and wrapping stay comparable.
 */
const FONT_ALIASES = [
  [["Segoe WPC", "Segoe UI", "Malgun Gothic", "맑은 고딕", "-apple-system", "BlinkMacSystemFont", "system-ui"], "Noto Sans CJK KR"],
  [["D2Coding", "D2Coding ligature", "Consolas", "Cascadia Code", "Cascadia Mono", "Menlo", "SF Mono"], "Noto Sans Mono CJK KR"]
].flatMap(([families, face]) => families.flatMap(family => [400, 700].map(weight =>
  `@font-face { font-family: ${JSON.stringify(family)}; font-weight: ${weight}; src: local(${JSON.stringify(weight === 700 ? `${face} Bold` : face)}); }`))).join("\n");

const heartbeat = read(join(bridge, "bridge.json"));
const age = (Date.now() - Date.parse(heartbeat.heartbeatAt)) / 1000;
if (!(age < LIVE_SECONDS)) fail(`The bridge heartbeat is ${Math.round(age)}s old: the development host is closed or runs a build without the bridge.`);
if (!processAlive(heartbeat.pid)) fail(`The extension host ${heartbeat.pid} that wrote the bridge heartbeat has exited: the development host is closed.`);

if (command === "result") {
  if (!positional[0]) fail("result needs a test id");
  const result = read(join(bridge, "results", `${positional[0]}.json`));
  report(result);
  process.exit(guidanceLeaks(result).length ? 3 : 0);
}

if (["send", "clear", "reload", "reset-sandbox-view"].includes(command) || command === "capture" && (options.controls.length || options.clicks.length)) await waitForLease();

const id = `${new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15)}-${randomBytes(3).toString("hex")}`;
const request = { schemaVersion: 1, id, action: command,
  ...(command === "reset-sandbox-view" ? { authorizationReference: options.authorizationReference } : {}),
  ...(options.chat ? { chat: options.chat } : {}),
  ...(command === "send" ? { messages: positional, ...(options.follow ? {} : { follow: false }) } : {}),
  ...(command === "quota" ? { exhausted: positional } : {}),
  ...(options.gapMs !== undefined ? { gapMs: options.gapMs } : {}),
  ...(command === "capture" ? { clicks: options.clicks, controls: options.controls, ...(options.keep ? { keep: true } : {}), ...(options.view ? { view: options.view } : {}) } : {}) };
if (command === "send" && !positional.length) fail("send needs at least one message");
const target = join(bridge, "requests", `${id}.json`);
await writeFile(`${target}.tmp`, JSON.stringify(request), { mode: 0o600 });
await rename(`${target}.tmp`, target);
console.log(`test ${id} → ${request.chat ?? heartbeat.defaultChat} (${command})`);

const resultPath = join(bridge, "results", `${id}.json`);
const deadline = Date.now() + options.waitSec * 1000;
let lastLine = "";
for (;;) {
  await new Promise(resolve => setTimeout(resolve, 500));
  if (!existsSync(resultPath)) continue;
  let result;
  try { result = read(resultPath); } catch { continue; }
  const line = progress(result);
  if (line !== lastLine) { console.log(line); lastLine = line; }
  if (result.status !== "running") {
    if (command === "reload" && result.status === "settled") await waitForRestart(result.reloadingPid);
    if (command === "capture" && result.status === "settled") await renderCapture(result.capture);
    report(result); process.exit(result.status === "failed" ? 1 : guidanceLeaks(result).length ? 3 : 0);
  }
  if (Date.now() > deadline) {
    report(result);
    console.log(`still running; check later with: node scripts/debug-chat.mjs result ${id}`);
    process.exit(2);
  }
}

/**
 * Another holder's unexpired lease whose process still runs; a scenario run's own debug-chat calls carry its lease ID in
 * AF_DEBUG_LEASE and pass (2026-10-18: another session's reloads interrupted a scenario run in the shared sandbox).
 */
function activeLease() {
  let lease;
  try { lease = read(join(bridge, "lease.json")); } catch { return undefined; }
  if (!lease || lease.owner === process.env.AF_DEBUG_LEASE || !(Date.parse(lease.until) > Date.now())) return undefined;
  try { process.kill(lease.pid, 0); } catch { return undefined; }
  return lease;
}
async function waitForLease() {
  const until = Date.now() + options.waitSec * 1000;
  let announced = false;
  for (let lease = activeLease(); lease; lease = activeLease()) {
    if (!announced) { console.log(`The sandbox is in use by ${lease.purpose} (lease ${lease.owner}, until ${lease.until}); waiting for it to end.`); announced = true; }
    if (Date.now() > until) fail(`The sandbox stayed in use by ${lease.purpose}; try again after ${lease.until}.`);
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
}

/** The restarted host writes a new heartbeat from another process once the new build is active. */
async function waitForRestart(previousPid) {
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    let beat;
    try { beat = read(join(bridge, "bridge.json")); } catch { continue; }
    if (beat.pid !== previousPid && Date.now() - Date.parse(beat.heartbeatAt) < 15_000) { console.log(`  restarted · pid ${beat.pid}`); return; }
  }
  fail("The extension host did not come back within 120 s");
}

/* global document, window, requestAnimationFrame -- renderCapture's page.evaluate callback runs in the rendering page */
/**
 * Renders the chat's serialized document in headless Chromium. Webview resource URLs are answered from the local files
 * they name, so the screenshot uses the extension's real CSS, icons and the theme variables the document carried.
 */
async function renderCapture(capture) {
  let playwright;
  try { ({ playwright } = createRequire(import.meta.url)("./playwright-module.cjs").loadPlaywright()); }
  catch (error) { fail(`${error.message} The document is at ${capture.html}`); }
  const html = readFileSync(capture.html, "utf8");
  const viewport = { width: Math.max(200, Math.round(capture.viewport?.width ?? 420)), height: Math.max(200, Math.round(capture.viewport?.height ?? 800)) };
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport, deviceScaleFactor: capture.viewport?.deviceScaleFactor || 1 });
    const missing = [];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.href === "https://capture.invalid/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
      if (url.hostname.endsWith(".vscode-resource.vscode-cdn.net")) {
        const path = decodeURIComponent(url.pathname);
        if (existsSync(path)) return route.fulfill({ path });
        missing.push(path);
      }
      return route.abort();
    });
    await page.goto("https://capture.invalid/", { waitUntil: "load" });
    await page.addStyleTag({ content: FONT_ALIASES });
    await page.evaluate(async scroll => {
      await document.fonts.ready;
      for (const element of document.querySelectorAll("[data-capture-scroll]")) {
        const [top, left, end] = element.getAttribute("data-capture-scroll").split(",").map(Number);
        element.scrollLeft = left;
        if (end === 1) { element.scrollTop = element.scrollHeight; continue; }
        const [index, offset] = (element.getAttribute("data-capture-anchor") || "").split(",").map(Number);
        const child = Number.isInteger(index) ? element.children[index] : undefined;
        element.scrollTop = top;
        if (child) element.scrollTop += child.getBoundingClientRect().top - element.getBoundingClientRect().top - offset;
      }
      window.scrollTo(scroll?.x ?? 0, scroll?.y ?? 0);
      document.querySelector("[data-capture-focus]")?.focus({ preventScroll: true });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, capture.scroll);
    const out = options.out ?? capture.html.replace(/\.capture\.html$/, ".png");
    // Hidden panels (dialogs, other tabs' forms) also match broad selectors; the first visible match is the one shown.
    const target = options.element ? page.locator(options.element).filter({ visible: true }).first() : page;
    if (options.element && !await target.count()) fail(`No visible element matches ${options.element}. The document is at ${capture.html}`);
    await target.screenshot({ path: out, animations: "disabled", timeout: 10_000 });
    console.log(`  screenshot ${out} (${viewport.width}×${viewport.height}${capture.truncated ? ", document truncated" : ""})`);
    for (const path of new Set(missing)) console.log(`  missing resource ${path}`);
  } finally { await browser.close(); }
}

function progress(result) {
  const counts = (result.messages ?? []).map(message => message.inputError ? "input-error" : message.rejected ? "rejected"
    : message.runs?.length && message.runs.every(run => run.final) ? "answered" : message.acceptedAt ? "running" : message.messageId ? "queued" : "sending");
  const delegated = (result.delegation?.runs ?? []).map(run => `${run.agentId} ${run.status}`);
  return `  ${result.phase}${counts.length ? " · " + counts.join(", ") : ""}${delegated.length ? ` · delegated ${delegated.join(", ")}` : ""}` +
    `${result.followUps?.length ? ` · follow-ups ${result.followUps.length}` : ""}`;
}

function report(result) {
  if (options.json) { console.log(JSON.stringify(result, null, 1)); return; }
  const chat = result.chat ? `${result.chat.title} (panel ${result.chat.panelId}${result.chat.agentId ? `, ${result.chat.agentId}` : ""})` : "-";
  console.log(`\nstatus ${result.status}${result.error ? ` — ${result.error}` : ""}\nchat   ${chat}\ntrace  ${result.trace}`);
  if (result.timeline) console.log(`timeline ${result.timeline}`);
  if (result.exhausted) console.log(`used-up providers: ${result.exhausted.join(", ") || "none"}`);
  if (result.capture) console.log(`document ${result.capture.html}${result.capture.clicks?.length ? ` · clicks ${result.capture.clicks.map(click => `${click.selector}${click.found ? "" : " (not found)"}`).join(", ")}` : ""}`);
  for (const chat of result.chats ?? []) console.log(`chat   ${chat.title} (panel ${chat.panelId}) · ${chat.open ? "open" : "closed"} · tabs ${chat.tabs ?? "?"}${chat.tabPlaces?.length ? ` [${chat.tabPlaces.join(", ")}]` : ""}`);
  const stats = result.traceStats;
  if (stats) console.log(`records ${stats.lines} written, ${stats.suppressed} unchanged repeats collapsed, ${stats.runtime} runtime records merged`);
  for (const message of result.messages ?? []) {
    const route = message.route ? `${short(message.route.agentId)} ${message.route.selection ?? ""}${message.route.reason ? ` (${message.route.reason})` : ""}` : "no route";
    console.log(`\n[${message.index + 1}] ${JSON.stringify(message.text)}\n    id ${message.messageId ?? "-"} · ${route}` +
      (message.inputError ? ` · input error: ${message.inputError}` : "") + (message.rejected ? ` · rejected${message.rejected.retryable ? " (retryable)" : ""}` : ""));
    for (const run of message.runs ?? []) {
      console.log(`    run ${run.runId} ${short(run.agentId)} ${run.status ?? ""}${run.final ? "" : " (not final)"}`);
      if (run.answer) console.log(run.answer.split("\n").map(text => `      ${text}`).join("\n"));
    }
    if (message.editor) {
      console.log(`    editor ${message.editor.status} (output ${message.outputId})`);
      if (message.editor.text) console.log(message.editor.text.split("\n").map(text => `      ${text}`).join("\n"));
    }
  }
  for (const run of result.delegation?.runs ?? []) {
    console.log(`\ndelegated ${run.agentId} ${run.runId} ${run.status} · ${run.profile ?? "no profile"} · ${run.provider ?? "-"} ${run.model ?? "-"} ${run.reasoningEffort ?? ""} · from ${short(run.sessionAgentId)}`);
  }
  if (result.delegation?.pending) console.log("delegated work is still running or not reported yet");
  for (const followUp of result.followUps ?? []) {
    console.log(`\nfollow-up output ${followUp.outputId}`);
    for (const run of followUp.runs) {
      console.log(`    run ${run.runId} ${short(run.agentId)} ${run.status ?? ""}${run.final ? "" : " (not final)"}`);
      if (run.answer) console.log(run.answer.split("\n").map(text => `      ${text}`).join("\n"));
    }
    if (followUp.editor) console.log(`    editor ${followUp.editor.status}${followUp.editor.text ? `\n${followUp.editor.text.split("\n").map(text => `      ${text}`).join("\n")}` : ""}`);
  }
  const snapshot = result.snapshot;
  for (const item of guidanceLeaks(result)) console.log(`\nGUIDANCE LEAK in user row ${item.id}: ${JSON.stringify(item.text.slice(0, 80))}`);
  if (snapshot?.timeline) {
    console.log(`\ntimeline (${snapshot.timeline.length}${snapshot.hidden ? ", tab hidden" : ""}):`);
    for (const item of snapshot.timeline.slice(-30)) {
      const text = (item.text ?? "").replace(/\s+/g, " ").slice(0, 60);
      const detail = item.presentation ? `output ${item.presentation.runs.map(run => `${short(run.agentId)}:${run.status}`).join(" ")}` : text;
      console.log(`  ${item.type.padEnd(9)} ${item.phase ? item.phase.padEnd(10) : "".padEnd(10)} ${detail}`);
    }
  }
}

function short(agentId) {
  return typeof agentId === "string" ? agentId.replace(/^(main-[0-9a-f]{8})(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/, "$1") : "-";
}
