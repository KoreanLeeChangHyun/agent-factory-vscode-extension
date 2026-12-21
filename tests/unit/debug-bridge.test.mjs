import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importTypeScript } from "../support/import-typescript.mjs";

const { DebugBridge, parseRequest } = await importTypeScript("src/infrastructure/vscode/debug/debug-bridge.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");

// The bridge's polling and settle windows scaled down tenfold; every ordering below keeps the same proportions.
const FAST = { pollMs: 40, heartbeatMs: 500, settleMs: 150, delegationPollMs: 200 };

async function until(read, what, tries = 200) {
  for (let index = 0; index < tries; index++) {
    const value = await read().catch(() => undefined);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("timed out waiting for " + what);
}

// A fake panel manager: the webview answers debug.input with a message ID, then the host routes, accepts and answers it.
function fixture(options = {}) {
  const state = { running: false, posted: [], delivered: [], opened: [], bridge: undefined, sent: 0 };
  const host = {
    async chats() { return [{ panelId: "debug-panel", title: "디버그센터", open: false, tabs: state.debugTabs ?? 1 }, { panelId: "other", title: "Main Agent", agentId: "main-other", open: true, tabs: 1 }]; },
    async open(panelId) { state.opened.push(panelId); return panelId === "debug-panel"; },
    async post(panelId, message) {
      state.posted.push(message);
      const bridge = state.bridge;
      bridge.outbound(panelId, message); // the panel manager reports every post it makes
      const report = payload => bridge.report(panelId, { type: "debug.report", requestId: message.requestId, kind: message.type === "debug.input" ? "input" : message.type === "debug.capture.request" ? "capture" : "snapshot", payload });
      if (message.type === "debug.capture.request") setTimeout(() => report({ html: "<!DOCTYPE html>\n<html><body>디버그센터</body></html>",
        clicks: message.clicks.map(selector => ({ selector, found: true })), viewport: { width: 400, height: 700, deviceScaleFactor: 2 }, scroll: { x: 0, y: 0 } }), 10);
      if (message.type === "debug.snapshot.request") setTimeout(() => report({ timeline: [{ type: "user", id: "m1" }, { type: "assistant", id: "output-run-1" }] }), 10);
      if (message.type === "debug.input") {
        const id = `m${++state.sent}`;
        setTimeout(() => {
          // An earlier test's open question is replayed when the chat reconnects (observed 2026-11-07).
          if (options.staleDecision) bridge.outbound(panelId, { type: "decision.pending", runId: "run-earlier-test" });
          bridge.inbound(panelId, { type: "chat.send", id, text: message.text });
          report({ messageId: id, text: message.text });
          state.running = true;
          bridge.outbound(panelId, { type: "chat.route", route: { messageId: id, producer: "host", revision: 1, observedAt: "now", status: "completed", agentId: "main-root-c1", selection: "free" } });
          bridge.outbound(panelId, { type: "chat.started", id, text: message.text, attachments: [], submission: { taskMode: "orchestrate", businessMode: "normal", goal: false, runId: `run-${id}` } });
          bridge.outbound(panelId, { type: "chat.output", output: { id: `output-run-${id}`, producer: "host", revision: 1, runs: [{ agentId: "main-root-c1", runId: `run-${id}`, request: message.text, messageIds: [id], status: "running", text: "", final: false, conflicts: [] }] } });
          bridge.diagnostic({ at: "now", level: "info", scope: "extension.controller", event: "routing.selected", data: { messageId: id, agentId: "main-root-c1" } });
          bridge.inference(panelId, { call: "c-" + id, role: "router", messageId: id, phase: "started", prompt: "Route " + message.text });
          bridge.inference(panelId, { call: "c-" + id, role: "router", messageId: id, phase: "attempt", attempt: 1, outcome: "completed", response: '{"agentId":"main-root"}' });
          // Status polling repeats the same state; only the change is written.
          for (let poll = 0; poll < 5; poll++) bridge.diagnostic({ at: "t" + poll, level: "info", scope: "extension.host.chat.controller", event: "run.status", data: { panelId, agentId: "main-root-c1", runId: `run-${id}`, status: "running", durationMs: poll } });
          bridge.diagnostic({ at: "t9", level: "info", scope: "extension.host.chat.controller", event: "run.status", data: { panelId, agentId: "main-root-c1", runId: `run-${id}`, status: "completed" } });
          bridge.diagnostic({ at: "now", level: "info", scope: "extension.runtime", event: "command.finished", data: { agentId: "main-unrelated" } });
          setTimeout(() => {
            const done = { id: `output-run-${id}`, producer: "host", revision: 2, runs: [{ agentId: "main-root-c1", runId: `run-${id}`, request: message.text, messageIds: [id], status: "completed", text: `answer to ${message.text}`, final: true, conflicts: [] }] };
            // With an Editor, the combined answer is still being written after every run is final and the chat is idle.
            bridge.outbound(panelId, { type: "chat.output", output: { ...done, ...(options.editorMs ? { synthesis: { status: "pending", sourceKey: id } } : {}),
              ...(options.deliveryMs ? { delivery: "pending" } : {}) } });
            state.running = false;
            if (options.editorMs) setTimeout(() => bridge.outbound(panelId, { type: "chat.output", output: { ...done, revision: 3,
              synthesis: { status: "ready", sourceKey: id, text: `combined ${message.text}` } } }), options.editorMs);
            if (options.deliveryMs) setTimeout(() => bridge.outbound(panelId, { type: "chat.output", output: { ...done, revision: 3, delivery: "ready" } }), options.deliveryMs);
          }, 100);
        }, 10);
      }
      return true;
    },
    async deliver(panelId, message) { state.delivered.push({ panelId, message }); },
    activity() { return { running: state.running, queued: 0, pending: 0, agentId: "main-root" }; },
    async runRecords(_panelId, agentId, runId) {
      // The runtime trace times each provider event; events.jsonl holds the same events' contents in the same order.
      const at = offset => new Date(Date.now() - 60_000 + offset).toISOString();
      return {
        trace: [
          JSON.stringify({ event: "run.accepted", observedAt: at(0), agentId, runId, data: {} }),
          JSON.stringify({ event: "provider.event", observedAt: at(10), agentId, runId, data: { eventType: "item.completed", itemType: "command_execution" } }),
          JSON.stringify({ event: "provider.event", observedAt: at(20), agentId, runId, data: { eventType: "turn.completed" } }),
          JSON.stringify({ event: "run.terminal", observedAt: at(30), agentId, runId, data: { status: "completed" } })
        ],
        events: [JSON.stringify({ type: "item.completed", item: { type: "command_execution", command: "ls" } }), JSON.stringify({ type: "turn.completed" })]
      };
    }
  };
  return { state, host };
}

test("a send request drives the chat composer, traces both directions and settles with routing, runs and answers", async t => {
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  const heartbeat = JSON.parse(await readFile(join(directory, "bridge.json"), "utf8"));
  assert.equal(heartbeat.defaultChat, "디버그센터");
  assert.deepEqual(heartbeat.chats.map(chat => chat.title), ["디버그센터", "Main Agent"]);
  await writeFile(join(directory, "requests", "t1.json"), JSON.stringify({ schemaVersion: 1, id: "t1", action: "send", messages: ["첫 번째", "두 번째"], gapMs: 20 }));
  const result = await until(async () => { const value = JSON.parse(await readFile(join(directory, "results", "t1.json"), "utf8")); return value.status !== "running" && value; }, "settled result");
  assert.equal(result.status, "settled");
  assert.deepEqual(state.opened, ["debug-panel"], "the default chat is the debug center");
  assert.deepEqual(state.posted.filter(message => message.type === "debug.input").map(message => message.text), ["첫 번째", "두 번째"], "messages go through the composer in order");
  assert.deepEqual(result.messages.map(message => [message.messageId, message.route.agentId, message.route.selection, message.runs[0].runId, message.runs[0].answer]),
    [["m1", "main-root-c1", "free", "run-m1", "answer to 첫 번째"], ["m2", "main-root-c1", "free", "run-m2", "answer to 두 번째"]]);
  assert.deepEqual(result.snapshot.timeline.map(item => item.id), ["m1", "output-run-1"], "the chat is captured after settling");
  assert.equal(result.chat.agentId, "main-root");
  const trace = (await readFile(result.trace, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const kinds = new Set(trace.map(line => `${line.direction}:${line.type}`));
  for (const kind of ["bridge:request", "in:chat.send", "out:debug.input", "out:chat.route", "out:chat.started", "out:chat.output", "diag:routing.selected", "bridge:finished"]) assert.ok(kinds.has(kind), kind);
  assert.ok(!trace.some(line => line.data?.data?.agentId === "main-unrelated"), "diagnostics of unrelated sessions stay out of the trace");
  assert.ok(trace.find(line => line.direction === "out" && line.type === "chat.output" && line.data.output.runs[0].final).data.output.runs[0].text.startsWith("answer to"), "full message content is kept");
  assert.deepEqual(await readdir(join(directory, "requests")), [], "a request is consumed once");
  // Router input and every attempt are traced with the raw response.
  const router = trace.filter(line => line.direction === "infer");
  assert.deepEqual(router.map(line => line.type), ["router.started", "router.attempt", "router.started", "router.attempt"]);
  assert.equal(router[0].data.prompt, "Route 첫 번째");
  assert.equal(router[1].data.response, '{"agentId":"main-root"}');
  // Five identical polls collapse to one line plus a repeat count; the change is still written.
  const statuses = trace.filter(line => line.direction === "diag" && line.type === "run.status" && line.data.data.runId === "run-m1");
  assert.deepEqual(statuses.map(line => line.data.data.status), ["running", "completed"]);
  const repeat = trace.find(line => line.direction === "repeat" && line.type === "run.status");
  assert.equal(repeat.data.unchangedRepeats, 4);
  assert.ok(result.traceStats.suppressed >= 8 && result.traceStats.runtime === 8, JSON.stringify(result.traceStats));
  // The timeline merges both runs' runtime records in time order and attaches each provider event's content.
  assert.equal(result.timeline, result.trace.replace(/\.jsonl$/, ".timeline.jsonl"));
  const timeline = (await readFile(result.timeline, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  const times = timeline.map(line => Date.parse(line.at));
  assert.deepEqual(times, [...times].sort((left, right) => left - right), "timeline is in time order");
  const runtime = timeline.filter(line => line.direction === "runtime" && line.runId === "run-m1");
  assert.deepEqual(runtime.map(line => line.type), ["run.accepted", "provider.event", "provider.event", "run.terminal"]);
  assert.deepEqual(runtime[1].content, { type: "item.completed", item: { type: "command_execution", command: "ls" } });
  assert.equal(timeline.length, trace.length + 8, "every live line and every runtime line is in the timeline");
});

test("a send waits for the Editor's combined answer before it settles", async t => {
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture({ editorMs: 250 });
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  await writeFile(join(directory, "requests", "t3.json"), JSON.stringify({ schemaVersion: 1, id: "t3", action: "send", messages: ["묶음"], gapMs: 0 }));
  const result = await until(async () => { const value = JSON.parse(await readFile(join(directory, "results", "t3.json"), "utf8")); return value.status !== "running" && value; }, "settled result", 400);
  assert.equal(result.status, "settled");
  assert.deepEqual(result.messages[0].editor, { status: "ready", text: "combined 묶음" }, "the settled result carries the finished combined answer");
});

test("clear, snapshot, status, unknown chats and invalid requests produce explicit results", async t => {
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  const requests = { clear: { action: "clear" }, snap: { action: "snapshot", chat: "debug-panel" }, stat: { action: "status" },
    missing: { action: "snapshot", chat: "없는 채팅" } };
  for (const [id, request] of Object.entries(requests)) await writeFile(join(directory, "requests", `${id}.json`), JSON.stringify({ schemaVersion: 1, id, ...request }));
  await writeFile(join(directory, "requests", "broken.json"), "{not json");
  const result = id => until(async () => { const value = JSON.parse(await readFile(join(directory, "results", `${id}.json`), "utf8")); return value.status !== "running" && value; }, id);
  assert.equal((await result("clear")).status, "settled");
  assert.deepEqual(state.delivered, [{ panelId: "debug-panel", message: { type: "conversation.clear" } }]);
  assert.deepEqual((await result("snap")).snapshot.timeline.length, 2);
  assert.deepEqual((await result("stat")).chats.map(chat => chat.panelId), ["debug-panel", "other"]);
  const missing = await result("missing");
  assert.equal(missing.status, "failed");
  assert.match(missing.error, /No chat titled.*Chats: 디버그센터, Main Agent/);
  assert.match((await result("broken")).error, /Invalid request/);
});

test("requests and webview reports are validated strictly", () => {
  assert.deepEqual(parseRequest({ schemaVersion: 1, id: "a.b-1", action: "send", messages: ["x"] }),
    { id: "a.b-1", action: "send", chat: "디버그센터", messages: ["x"], gapMs: 300 });
  for (const invalid of [null, [], { schemaVersion: 2, id: "a", action: "status" }, { schemaVersion: 1, id: "../x", action: "status" },
    { schemaVersion: 1, id: "a", action: "delete" }, { schemaVersion: 1, id: "a", action: "send", messages: [] },
    { schemaVersion: 1, id: "a", action: "send", messages: [" "] }, { schemaVersion: 1, id: "a", action: "send", messages: ["x"], gapMs: -1 },
    { schemaVersion: 1, id: "a", action: "capture", clicks: "#model-button" }, { schemaVersion: 1, id: "a", action: "capture", clicks: Array(11).fill("a") },
    { schemaVersion: 1, id: "a", action: "capture", clicks: [""] }, { schemaVersion: 1, id: "a", action: "capture", keep: "yes" }]) {
    assert.throws(() => parseRequest(invalid));
  }
  assert.deepEqual(parseRequest({ schemaVersion: 1, id: "a", action: "capture", clicks: ["#model-button"], keep: true }),
    { id: "a", action: "capture", chat: "디버그센터", messages: [], gapMs: 300, clicks: ["#model-button"], keep: true });
  const report = { type: "debug.report", requestId: "t1#input#0", kind: "input", payload: { messageId: "m1" } };
  assert.deepEqual(parseClientMessage(report), report);
  assert.deepEqual(parseClientMessage({ ...report, kind: "capture" }), { ...report, kind: "capture" });
  for (const invalid of [{ ...report, kind: "other" }, { ...report, payload: "m1" }, { ...report, requestId: "" }, { ...report, requestId: "x".repeat(201) }]) {
    assert.equal(parseClientMessage(invalid), undefined);
  }
});

test("a request that leaves its chat in two tabs fails, and a reload is not checked before the restart", async t => {
  // Human report 2026-10-18: restarts left a restored "디버그센터" tab beside a newly opened one.
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  let reloads = 0;
  host.reload = async () => { reloads++; };
  state.debugTabs = 2;
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  for (const [id, action] of [["dup", "snapshot"], ["all", "status"], ["restart", "reload"]]) {
    await writeFile(join(directory, "requests", `${id}.json`), JSON.stringify({ schemaVersion: 1, id, action, ...(action === "snapshot" ? { chat: "debug-panel" } : {}) }));
  }
  const result = id => until(async () => { const value = JSON.parse(await readFile(join(directory, "results", `${id}.json`), "utf8")); return value.status !== "running" && value; }, id);
  const duplicate = await result("dup");
  assert.equal(duplicate.status, "failed");
  assert.equal(duplicate.error, 'Duplicate tabs: 2 tabs show "디버그센터"');
  assert.equal(duplicate.snapshot.timeline.length, 2, "the capture is kept for diagnosis");
  assert.match((await result("all")).error, /Duplicate tabs: 2 tabs show "디버그센터"/);
  assert.equal((await result("restart")).status, "settled");
  await until(async () => reloads === 1, "reload");
});

test("a capture writes the chat's serialized document beside the trace and reports where it is", async t => {
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  await writeFile(join(directory, "requests", "shot.json"), JSON.stringify({ schemaVersion: 1, id: "shot", action: "capture", clicks: ["#model-button"] }));
  const result = await until(async () => { const value = JSON.parse(await readFile(join(directory, "results", "shot.json"), "utf8")); return value.status !== "running" && value; }, "capture");
  assert.equal(result.status, "settled");
  const request = state.posted.find(message => message.type === "debug.capture.request");
  assert.deepEqual([...request.clicks], ["#model-button"]);
  assert.equal(request.restore, true, "clicks are undone unless the request keeps them");
  assert.equal(result.capture.html, join(directory, "traces", "shot.capture.html"));
  assert.deepEqual({ ...result.capture.viewport }, { width: 400, height: 700, deviceScaleFactor: 2 });
  assert.match(await readFile(result.capture.html, "utf8"), /<body>디버그센터<\/body>/);
  const trace = await readFile(result.trace, "utf8");
  assert.doesNotMatch(trace, /<body>/, "the trace keeps the document's size, not the document");
});

test("live form controls require an explicit kept capture and reject arbitrary actions", () => {
  const value = { schemaVersion: 1, id: "forms", action: "capture", keep: true,
    controls: [{ kind: "select", selector: "[data-experience-mode]", value: "runs" }, { kind: "fill", selector: "input", value: "근거" }] };
  assert.equal(JSON.stringify(parseRequest(value).controls), JSON.stringify(value.controls));
  assert.throws(() => parseRequest({ ...value, keep: false }), /capture --keep/);
  assert.throws(() => parseRequest({ ...value, action: "status" }), /capture --keep/);
  for (const control of [{ kind: "eval", selector: "body", value: "1" }, { kind: "fill", selector: "input", value: 3 },
    { kind: "fill", selector: "input", value: "text", script: "unsafe()" }]) {
    assert.throws(() => parseRequest({ ...value, controls: [control] }), /controls/);
  }
});

test("a send waits for work the conductor delegated and records the conductor's report of it", async t => {
  // 2026-10-18 Worker test: the send settled on "작업자에게 위임했습니다", before the Worker ran and its report arrived.
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  const worker = { agentId: "worker-w1", runId: "run-w1", status: "running", sessionAgentId: "main-root-c1", profile: "workLight", provider: "claude", model: "claude-sonnet-5-5" };
  state.delegation = { pending: true, runs: [worker] };
  const asked = [];
  host.delegation = async (panelId, since) => { asked.push({ panelId, since }); return state.delegation; };
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  await writeFile(join(directory, "requests", "follow.json"), JSON.stringify({ schemaVersion: 1, id: "follow", action: "send", messages: ["작업자에게 맡겨 주세요"] }));
  await writeFile(join(directory, "requests", "nofollow.json"), JSON.stringify({ schemaVersion: 1, id: "nofollow", action: "send", messages: ["바로 답해 주세요"], follow: false }));
  const read = id => readFile(join(directory, "results", `${id}.json`), "utf8").then(JSON.parse);
  const waiting = await until(async () => { const value = await read("follow"); return value.phase === "waiting for delegated work" && value; }, "the delegation wait");
  assert.equal(waiting.status, "running");
  assert.equal(waiting.delegation.runs[0].profile, "workLight");
  assert.equal(asked[0].panelId, "debug-panel");
  assert.ok(Math.abs(asked[0].since - Date.parse(waiting.startedAt)) < 5, "only work dispatched since the test started counts");
  assert.equal((await until(async () => { const value = await read("nofollow"); return value.status !== "running" && value; }, "nofollow")).status, "settled",
    "follow:false settles on the conductor's own answer while the delegated work still runs");

  // The Worker finishes; the chat reports it to the dispatching session, which answers on its own.
  const report = (status, final, text) => bridge.outbound("debug-panel", { type: "chat.output", output: { id: "output-report", producer: "host", revision: final ? 2 : 1,
    runs: [{ agentId: "main-root-c1", runId: "run-report", request: "", messageIds: ["delivery-1"], status, text, final, conflicts: [] }] } });
  state.running = true;
  state.delegation = { pending: false, runs: [{ ...worker, status: "completed" }] };
  // Another session of the chat reporting its own earlier work is not this test's follow-up.
  bridge.outbound("debug-panel", { type: "chat.output", output: { id: "output-other", producer: "host", revision: 1,
    runs: [{ agentId: "main-root-c9", runId: "run-other", request: "", messageIds: ["delivery-9"], status: "running", text: "", final: false, conflicts: [] }] } });
  report("running", false, "");
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.equal((await read("follow")).status, "running", "a running report holds the test");
  report("completed", true, "작업자가 완료했습니다");
  state.running = false;
  const result = await until(async () => { const value = await read("follow"); return value.status !== "running" && value; }, "follow");
  assert.equal(result.status, "settled");
  assert.deepEqual(result.followUps.map(item => item.runs.map(run => [run.runId, run.final, run.answer])), [[["run-report", true, "작업자가 완료했습니다"]]]);
  assert.equal(result.delegation.runs[0].status, "completed");
  // A refresh re-posting a finished output is history, not a follow-up.
  assert.equal(result.followUps.length, 1);
});

test("a test the previous extension host left running is marked interrupted when the bridge starts", async t => {
  // 2026-10-18: a window reload during W2 ended the bridge session; its result stayed "running" and the CLI waited on.
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  const { mkdir } = await import("node:fs/promises");
  await mkdir(join(directory, "results"), { recursive: true });
  await mkdir(join(directory, "traces"), { recursive: true });
  const trace = join(directory, "traces", "w2.jsonl");
  await writeFile(trace, "");
  await writeFile(join(directory, "results", "w2.json"), JSON.stringify({ schemaVersion: 1, id: "w2", status: "running", phase: "waiting for answers", pid: 1, trace }));
  await writeFile(join(directory, "results", "done.json"), JSON.stringify({ schemaVersion: 1, id: "done", status: "settled", pid: 1 }));
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  const interrupted = JSON.parse(await readFile(join(directory, "results", "w2.json"), "utf8"));
  assert.equal(interrupted.status, "failed");
  assert.equal(interrupted.interrupted, true);
  assert.match(interrupted.error, new RegExp(`^Interrupted: the extension host restarted while this test ran \\(pid 1 → ${process.pid}\\)`));
  assert.match(await readFile(trace, "utf8"), /"type":"interrupted"/);
  assert.equal(JSON.parse(await readFile(join(directory, "results", "done.json"), "utf8")).status, "settled", "finished tests are left alone");
});

test("a capture with a view captures that control center screen and closes a screen it opened", async t => {
  // 2026-10-18: the AI needs the control center as rendered, not only the chat.
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  const targets = [];
  let closed = 0;
  host.open = async () => { throw new Error('The unrelated chat has not finished restoring'); };
  host.controlCenter = async (panelId, view, interactive) => { targets.push({ panelId, view, interactive }); return view === "performers" ? { id: "control-center:performers:/sandbox", opened: true, close() { closed++; } } : undefined; };
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  await writeFile(join(directory, "requests", "center.json"), JSON.stringify({ schemaVersion: 1, id: "center", action: "capture", view: "performers" }));
  await writeFile(join(directory, "requests", "missing.json"), JSON.stringify({ schemaVersion: 1, id: "missing", action: "capture", view: "nowhere" }));
  const result = id => until(async () => { const value = JSON.parse(await readFile(join(directory, "results", `${id}.json`), "utf8")); return value.status !== "running" && value; }, id);
  const center = await result("center");
  assert.equal(center.status, "settled");
  assert.deepEqual(targets[0], { panelId: "debug-panel", view: "performers", interactive: false });
  const request = state.posted.find(message => message.type === "debug.capture.request");
  assert.ok(request, "the capture request reached the screen");
  assert.match(await readFile(center.capture.html, "utf8"), /<body>/);
  assert.equal(closed, 1, "a screen opened for the capture is closed again");
  const missing = await result("missing");
  assert.equal(missing.status, "failed");
  assert.match(missing.error, /No control center screen "nowhere"/);
  const controls = [{ kind: "select", selector: "select", value: "lessons" }];
  await writeFile(join(directory, "requests", "kept.json"), JSON.stringify({ schemaVersion: 1, id: "kept", action: "capture", view: "performers", keep: true, controls }));
  const kept = await result("kept");
  assert.equal(kept.status, "settled");
  assert.deepEqual(targets.at(-1), { panelId: "debug-panel", view: "performers", interactive: true });
  const keptRequest = state.posted.filter(message => message.type === "debug.capture.request").at(-1);
  assert.deepEqual(keptRequest.controls, controls);
  assert.equal(keptRequest.restore, false);
  assert.equal(closed, 1, "a kept interactive screen remains open for the next step");
  assert.throws(() => parseRequest({ schemaVersion: 1, id: "a", action: "capture", view: "../x" }));
});

test("sandbox observation reset carries explicit authorization without reopening an old chat", async t => {
  assert.throws(() => parseRequest({ schemaVersion: 1, id: "reset", action: "reset-sandbox-view" }), /authorization/);
  const directory = await mkdtemp(join(tmpdir(), "af-debug-reset-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture();
  const references = [];
  host.resetSandboxView = async reference => { references.push(reference); return { clearedChats: 3, clearedFlows: 6 }; };
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose()); await bridge.start();
  await writeFile(join(directory, "requests", "reset.json"), JSON.stringify({ schemaVersion: 1, id: "reset", action: "reset-sandbox-view", authorizationReference: "message:reset" }));
  const result = await until(async () => { const value = JSON.parse(await readFile(join(directory, "results", "reset.json"), "utf8")); return value.status !== "running" && value; }, "reset result");
  assert.equal(result.status, "settled");
  assert.equal(result.clearedChats, 3);
  assert.equal(result.clearedFlows, 6);
  assert.deepEqual(references, ["message:reset"]);
  assert.deepEqual(state.opened, []);
  assert.deepEqual(state.delivered, []);
});

test("an earlier test's open question does not settle a new send as a decision", async t => {
  const directory = await mkdtemp(join(tmpdir(), "af-debug-bridge-"));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const { state, host } = fixture({ staleDecision: true });
  const bridge = state.bridge = new DebugBridge(directory, host, undefined, FAST);
  t.after(() => bridge.dispose());
  await bridge.start();
  await writeFile(join(directory, "requests", "t1.json"), JSON.stringify({ schemaVersion: 1, id: "t1", action: "send", messages: ["새 요청"], gapMs: 20 }));
  const result = await until(async () => { const value = JSON.parse(await readFile(join(directory, "results", "t1.json"), "utf8")); return value.status !== "running" && value; }, "settled result");
  assert.equal(result.status, "settled");
  assert.equal(result.messages[0].runs[0].answer, "answer to 새 요청");
});
