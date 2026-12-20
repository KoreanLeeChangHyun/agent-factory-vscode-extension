import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { importTypeScript } from "../support/import-typescript.mjs";
import { withLedger } from "../support/queue-ledger.mjs";

// Characterization of the single-chat migration units (refactoring phase 1, 2026-12-01) at their public entry points:
// E1 chat queue, E2 decisions and interviews, E3 chat runs. Each test states the behaviour the move must keep;
// expectedFailure() marks a known defect whose correct behaviour is asserted until the unit that fixes it.
// Since unit E2 the plugin judges a decision (agent snapshot `openDecision`); the harness runtime stands in for it.
const { ChatSessionController } = await importTypeScript("src/modules/chat/session-controller.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
const events = (extra = {}) => ({ onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError() {}, ...extra });

/**
 * A runtime whose first run ("first") stays in flight until released and then ends with `firstStatus`. A decision it
 * ends in is open by the plugin's verdict (`pendingDecision`) until another run starts; one click may approve it when
 * it asks for approval (plugin runs/actions.py `decision_verdicts`).
 */
function harness({ firstStatus = "completed", decisionKind } = {}) {
  const release = deferred(), sent = [], cancelled = [], queueCounts = [], running = [];
  const runtime = {
    async activeRun() {},
    async send(agentId, text) { sent.push(text); return { agentId, runId: sent.length === 1 ? "first" : `run-${sent.length}` }; },
    async updates() { return { cursor: 0, updates: [] }; },
    async status(_agentId, runId) { if (runId === "first") await release.promise; return { status: "completed" }; },
    async result(_agentId, runId) {
      return runId === "first" ? { status: firstStatus, text: "result", ...(decisionKind ? { decisionKind } : {}) } : { status: "completed", text: "done" };
    },
    async cancel(agentId, runId) { cancelled.push(runId); return { status: "cancelling", agentId, runId }; },
    async pendingDecision() {
      return firstStatus === "needs-human-decision" && sent.length === 1 ? { runId: "first", canApprove: decisionKind === "approval" } : undefined;
    }
  };
  // Since unit E11 the waiting inputs are the plugin queue ledger's (a stand-in with the plugin's rules here).
  const controller = new ChatSessionController(withLedger(runtime), events({ onQueueChanged: count => queueCounts.push(count), onRunningChanged: value => running.push(value) }),
    "main-existing", { pollIntervalMs: 0 });
  return { controller, release, sent, cancelled, queueCounts, running, ledger: runtime.queueLedger };
}

test("E1 queue: sends during a run wait in order, withdrawal removes exactly one, the rest leave as one batch", async () => {
  const { controller, release, sent, queueCounts, ledger } = harness();
  const first = controller.send("first", [], {});
  await tick();
  const kept = controller.send("kept", [], { messageId: "m-kept" });
  const withdrawn = controller.send("withdrawn", [], { messageId: "m-withdrawn" });
  const last = controller.send("last", [], { messageId: "m-last" });
  assert.equal(controller.queueLength, 3);
  assert.equal(await controller.removeQueued("m-withdrawn"), true);
  assert.equal(await controller.removeQueued("m-withdrawn"), false, "a second withdrawal finds nothing");
  assert.equal(await controller.removeQueued("m-unknown"), false);
  assert.equal(controller.queueLength, 2);
  await withdrawn;
  release.resolve();
  await Promise.all([first, kept, last]);
  assert.equal(sent.length, 2, "the queued messages leave as one batch");
  assert.match(sent[1], /kept/);
  assert.match(sent[1], /last/);
  assert.doesNotMatch(sent[1], /withdrawn/);
  assert.equal(queueCounts.at(-1), 0);
  // The ledger keeps the record: the withdrawn input is withdrawn, the batch went under one dispatch identity.
  const records = Object.fromEntries(ledger.items.map(item => [item.messageId, item]));
  assert.equal(records["m-withdrawn"].status, "withdrawn");
  assert.equal(records["m-kept"].dispatchId, records["m-last"].dispatchId);
});

test("E1 protocol: chat.send and the queue messages keep their names and required fields", () => {
  const send = parseClientMessage({ type: "chat.send", id: "m-1", text: "hello", attachments: [], execution: { fast: false, goal: false } });
  assert.equal(send?.type, "chat.send");
  assert.equal(send?.id, "m-1");
  for (const message of [{ type: "queue.remove", id: "m-1" }, { type: "queue.resume" }, { type: "queue.answer" }, { type: "run.cancel" }]) {
    assert.equal(parseClientMessage(message)?.type, message.type, message.type);
  }
  assert.equal(parseClientMessage({ type: "chat.send", text: "no id", attachments: [], execution: { fast: false, goal: false } }), undefined);
  assert.equal(parseClientMessage({ type: "chat.send", id: "m-1", text: "no flags", attachments: [], execution: {} }), undefined,
    "fast and goal are always explicit");
  assert.equal(parseClientMessage({ type: "queue.unknown" }), undefined);
});

test("E2 decisions: a Human turn that ends in a question holds the queue until an explicit answer", async () => {
  const { controller, release, sent } = harness({ firstStatus: "needs-human-decision", decisionKind: "clarification" });
  const first = controller.send("first", [], {});
  await tick();
  const queued = controller.send("queued", [], { messageId: "m-queued" });
  release.resolve();
  await first;
  assert.equal(controller.queueLength, 1, "the queue waits for the answer");
  assert.equal(sent.length, 1);
  assert.equal(controller.answerDecisionWithQueued(), true);
  assert.equal(controller.answerDecisionWithQueued(), false, "the batch is already on its way");
  await queued;
  assert.equal(sent.length, 2);
  assert.match(sent[1], /queued/);
});

test("E2 decisions: one-click approval answers the pending decision once", async () => {
  const { controller, release, sent } = harness({ firstStatus: "needs-human-decision", decisionKind: "approval" });
  const first = controller.send("first", [], { taskMode: "work" });
  await tick();
  release.resolve();
  await first;
  assert.equal(controller.approveDecision("other-run", {}, "en"), false, "only the pending run's decision");
  assert.equal(controller.approveDecision("first", {}, "en"), true);
  assert.equal(controller.approveDecision("first", {}, "en"), false, "already answered");
  await tick(); await tick();
  assert.equal(sent.length, 2);
});

test("E3 runs: the running flag follows one run, stop targets that run and keeps the queue", async () => {
  const { controller, release, cancelled, running } = harness();
  const first = controller.send("first", [], {});
  await tick();
  assert.equal(controller.running, true);
  assert.equal(controller.runId, "first");
  const queued = controller.send("queued", [], { messageId: "m-queued" });
  await controller.cancel();
  assert.deepEqual(cancelled, ["first"]);
  assert.equal(controller.queueLength, 1, "stopping a run keeps the waiting messages");
  release.resolve();
  await Promise.all([first, queued]);
  assert.equal(controller.running, false);
  assert.equal(running.at(-1), false);
});

// E2 webview gate: whether the interview's choice buttons are enabled (static/js/chat/decisions/interview.js canAnswerInterview).
function interviewGate(stateOverrides, eventOverrides = {}) {
  const question = { id: "scope", current: 1, total: 1, text: "Which scope?", yesNo: false,
    options: [{ value: "a", label: "A", pros: "", cons: "" }, { value: "b", label: "B", pros: "", cons: "" }] };
  const event = { id: "question-one", type: "interview", question, ...eventOverrides };
  const state = { timeline: [{ id: "user-one", type: "user", text: "start" }, event], runtimeAvailable: true, running: false,
    pendingRequests: [], ...stateOverrides };
  const node = () => ({ children: [], dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, before() {}, append() {},
    replaceChildren() {}, setAttribute() {}, addEventListener() {} });
  const context = vm.createContext({ document: { createElement: node, getElementById: () => null } });
  // The page loads the run status vocabulary first (templates/chat.html); since unit E3 the gate reads its settled set.
  context.globalThis = context;
  vm.runInContext(readFileSync(new URL("../../static/js/rules/run-status.js", import.meta.url), "utf8"), context);
  for (const file of ["interview-owners.js", "interview.js"]) vm.runInContext(readFileSync(new URL("../../static/js/chat/decisions/" + file, import.meta.url), "utf8"), context);
  const api = context.AgentFactoryChat.interview({ state, dock: node(), submit: () => true, renderAll() {}, persist() {},
    indexedTimeline: () => ({ positions: new Map(state.timeline.map((item, index) => [item.id, index])), latestTurn: event }) });
  return api.canAnswerInterview(event);
}

test("E2 interview gate: open when idle; closed while running, after an answer and without the runtime", () => {
  assert.equal(interviewGate({}), true);
  assert.equal(interviewGate({ running: true }), false);
  assert.equal(interviewGate({ runtimeAvailable: false }), false);
  assert.equal(interviewGate({}, { choiceAnswer: "a" }), false);
});

// K1, fixed by unit E2: the host holds queued messages until the interview is answered, and the buttons follow the
// plugin's verdict on the open decision (`decision.pending`), not the queue, so the answer can always go first.
test("E2 interview gate: messages queued behind the question leave its buttons usable", () => {
  const waiting = { id: "m-later", text: "later", execution: {}, submittedAt: "2026-12-01T00:00:00Z" };
  assert.equal(interviewGate({ pendingRequests: [waiting], pendingDecisionRunId: "first" }), true);
});
