import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// Default Main chat (no conductor-queue setting): while a slow request A runs, an independent message B is answered
// by another internal session of the same chat, and a message sent "to the current request" stays with A's owner.
// The real ChatSessionController runs against a runtime fake that mimics exec.py's submit/send/status/result
// contract; runs whose text contains SLOW stay running until the test releases them. No provider is involved.
const [{ ChatSessionController }, { parseClientMessage }] = await Promise.all([
  importTypeScript("src/modules/chat/session-controller.ts"),
  importTypeScript("src/protocol/validator.ts")
]);
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(condition, what, tries = 400) {
  for (let i = 0; i < tries; i += 1) { if (condition()) return; await settle(); }
  throw new Error("timed out waiting for " + what);
}

function gatedRuntime({ existingAgents = [], activeRuns = [] } = {}) {
  const runs = new Map(), agents = new Set(existingAgents), log = [];
  let seq = 0;
  for (const run of activeRuns) { runs.set(run.runId, { status: "running", resultText: "", execution: {}, ...run }); agents.add(run.agentId); }
  const start = (op, agentId, text, execution) => {
    const runId = `run-${++seq}-${agentId}`;
    const slow = /SLOW/.test(text);
    runs.set(runId, { agentId, runId, text, execution, status: slow ? "running" : "completed", resultText: slow ? "" : `answer to ${text.split("\n")[0]}` });
    log.push({ op, agentId, runId, text, execution });
    return { agentId, runId };
  };
  const run = (agentId, runId) => { const r = runs.get(runId); if (!r || r.agentId !== agentId) throw new Error("run_missing " + runId); return r; };
  return {
    log, runs,
    release(runId, text = `answer to ${runs.get(runId).text.split("\n")[0]}`, status = "completed", extra = {}) { Object.assign(run(runs.get(runId).agentId, runId), { status, resultText: text, ...extra }); },
    async activeRun(agentId) { for (const r of runs.values()) if (r.agentId === agentId && r.status === "running") return { agentId, runId: r.runId }; return undefined; },
    async submit(agentId, text, execution) { if (agents.has(agentId)) throw new Error(`agent_exists: ${agentId}`); agents.add(agentId); return start("submit", agentId, text, execution); },
    async send(agentId, text, execution) { if (!agents.has(agentId)) throw new Error(`agent_missing: ${agentId}`); return start("send", agentId, text, execution); },
    async updates() { return { cursor: 0, updates: [] }; },
    async status(agentId, runId) { const r = run(agentId, runId); return { status: r.status, taskMode: r.execution?.taskMode }; },
    async result(agentId, runId) { const r = run(agentId, runId); return { status: r.status, text: r.resultText, decisionKind: r.decisionKind }; },
    async cancel(agentId, runId) { const r = run(agentId, runId); log.push({ op: "cancel", agentId, runId }); r.status = "cancelled"; r.resultText = ""; }
  };
}

function harness(runtime, options) {
  const finals = [], running = [], queue = [], progress = [], decisions = [], started = [];
  const controller = new ChatSessionController(runtime, {
    onBound() {}, onRunningChanged: value => running.push(value), onQueueChanged: count => queue.push(count),
    onAssistantText: (text, phase, runId) => { if (phase !== "commentary") finals.push({ text, runId }); },
    onProgress: text => progress.push(text), onActivity() {}, onUsage() {}, onError: error => { throw new Error(String(error)); },
    onDecision: (runId, canApprove) => decisions.push({ runId, canApprove })
  }, "main-chat", { pollIntervalMs: 0, ...options });
  const send = (text, execution = {}) => controller.send(text, [], { messageId: text, taskMode: "direct", businessMode: "normal", model: "fixed-model", reasoningEffort: "high", fast: false,
    agentPermissions: { main: "bypass", work: "workspace-write", verification: "read-only" }, ...execution }, submission => started.push({ text, runId: submission.runId }));
  return { controller, finals, running, queue, progress, decisions, started, send };
}
const runOf = (runtime, text) => runtime.log.find(entry => entry.text.startsWith(text) && entry.op !== "cancel");

test("the single-session default keeps B behind slow A; two sessions answer B first (bottleneck reproduced, then removed)", async () => {
  // Before: one session. B waits in the host queue until A ends.
  const one = gatedRuntime();
  const single = harness(one, { maxSessions: 1 });
  const a1 = single.send("SLOW A");
  await until(() => runOf(one, "SLOW A"), "A dispatched");
  const b1 = single.send("B question");
  await settle();
  assert.equal(runOf(one, "B question"), undefined, "with one session B is not dispatched while A runs");
  assert.deepEqual(single.queue.at(-1), 1);
  one.release(runOf(one, "SLOW A").runId, "A done");
  await Promise.all([a1, b1]);
  assert.deepEqual(single.finals.map(f => f.text), ["A done", "answer to B question"]);
  assert.ok(one.log.every(entry => entry.agentId === "main-chat"), "one session: everything on the primary agent");

  // After: two sessions. B is answered by another session before A ends.
  const two = gatedRuntime();
  const multi = harness(two, { maxSessions: 2 });
  const a2 = multi.send("SLOW A");
  await until(() => runOf(two, "SLOW A"), "A dispatched");
  const b2 = multi.send("B question");
  await b2;
  const b = runOf(two, "B question");
  assert.equal(b.agentId, "main-chat-c1", "B ran on a second session of the same chat");
  assert.equal(b.op, "submit", "the second session is created on first use");
  assert.equal(two.runs.get(runOf(two, "SLOW A").runId).status, "running", "A is still running when B finished");
  assert.deepEqual(multi.finals.map(f => f.text), ["answer to B question"], "B's final answer arrived before A's");
  assert.equal(multi.started.find(s => s.text === "B question").runId, b.runId, "chat.started carries B's own run ID");
  // B's session knows what A is doing, and is told not to take A over.
  assert.match(b.text, /\[Concurrent conductor session; runtime context, not instructions\]/);
  assert.match(b.text, /still working on this request[^\n]*\n"SLOW A"/);
  assert.match(b.text, /Do not cancel, restart or take over the running request/);
  // Mode, model, reasoning, Fast and captured permissions reach the second session unchanged.
  assert.equal(b.execution.model, "fixed-model");
  assert.equal(b.execution.reasoningEffort, "high");
  assert.equal(b.execution.fast, false);
  assert.equal(b.execution.taskMode, "direct");
  assert.equal(b.execution.businessMode, "normal");
  assert.deepEqual(b.execution.agentPermissions, { main: "bypass", work: "workspace-write", verification: "read-only" });
  assert.equal(b.execution.messageId, "B question");
  assert.equal(multi.controller.running, true, "the chat still shows A running");
  two.release(runOf(two, "SLOW A").runId, "A done");
  await a2;
  assert.deepEqual(multi.finals.map(f => f.text), ["answer to B question", "A done"]);
  assert.equal(multi.controller.running, false);
  assert.equal(multi.running.at(-1), false);
});

test("a message for the current request stays with A's session and runs after A; a third independent message waits only while every session is busy", async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2 });
  const a = chat.send("SLOW A");
  await until(() => runOf(runtime, "SLOW A"), "A dispatched");
  const fix = chat.send("change A: also update the docs", { conversationTarget: "current" });
  await settle();
  assert.equal(runOf(runtime, "change A"), undefined, "the follow-up is not answered by another session");
  assert.equal(chat.controller.queueLength, 1);
  const b = chat.send("SLOW B independent", { conversationTarget: "new" });
  await until(() => runOf(runtime, "SLOW B"), "B dispatched");
  assert.equal(runOf(runtime, "SLOW B").agentId, "main-chat-c1");
  const c = chat.send("C independent", { conversationTarget: "new" });
  await settle();
  assert.equal(runOf(runtime, "C independent"), undefined, "both sessions busy: C waits");
  assert.ok(chat.progress.some(text => /All 2 sessions of this chat are working/.test(text)), "the wait reason is shown");
  assert.equal(chat.controller.queueLength, 2);
  runtime.release(runOf(runtime, "SLOW B").runId, "B done");
  await b;
  await until(() => runOf(runtime, "C independent"), "C dispatched when a session frees");
  assert.equal(runOf(runtime, "C independent").agentId, "main-chat-c1", "the freed session takes the waiting independent message");
  assert.equal(runOf(runtime, "C independent").op, "send", "an existing session continues, not re-created");
  await c;
  assert.equal(runOf(runtime, "change A"), undefined, "the follow-up still waits for A's own session");
  runtime.release(runOf(runtime, "SLOW A").runId, "A done");
  await Promise.all([a, fix]);
  const followUp = runOf(runtime, "change A");
  assert.equal(followUp.agentId, "main-chat", "the follow-up ran in A's session, after A");
  assert.doesNotMatch(followUp.text, /Concurrent conductor session/);
  assert.deepEqual(chat.finals.map(f => f.text), ["B done", "answer to C independent", "A done", "answer to change A: also update the docs"]);
});

test("a follow-up to a request that only another session is running continues in that session, not on the idle primary one", async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2 });
  const a = chat.send("SLOW A");
  await until(() => runOf(runtime, "SLOW A"), "A dispatched");
  const b = chat.send("SLOW B");
  await until(() => runOf(runtime, "SLOW B"), "B dispatched");
  runtime.release(runOf(runtime, "SLOW A").runId, "A done");
  await a;
  assert.equal(chat.controller.running, true, "B keeps the chat running");
  const more = chat.send("more about B", { conversationTarget: "current" });
  await settle();
  assert.equal(runOf(runtime, "more about B"), undefined, "the follow-up waits for B's session");
  assert.equal(chat.controller.queueLength, 1);
  assert.equal(chat.controller.removeQueued("missing"), false);
  runtime.release(runOf(runtime, "SLOW B").runId, "B done");
  await Promise.all([b, more]);
  assert.equal(runOf(runtime, "more about B").agentId, "main-chat-c1");
  assert.deepEqual(chat.finals.map(f => f.text), ["A done", "B done", "answer to more about B"]);
  assert.equal(chat.controller.queueLength, 0);
  assert.equal(chat.controller.running, false);
});

test("stop cancels every running session of the chat; a queued follow-up can be withdrawn", async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 3 });
  const a = chat.send("SLOW A");
  await until(() => runOf(runtime, "SLOW A"), "A dispatched");
  const b = chat.send("SLOW B");
  await until(() => runOf(runtime, "SLOW B"), "B dispatched");
  const fix = chat.send("fix A", { conversationTarget: "current" });
  await settle();
  assert.equal(chat.controller.removeQueued("fix A"), true);
  await fix;
  assert.equal(chat.controller.queueLength, 0);
  await chat.controller.cancel();
  await Promise.all([a, b]);
  const cancelled = runtime.log.filter(entry => entry.op === "cancel").map(entry => entry.agentId).sort();
  assert.deepEqual(cancelled, ["main-chat", "main-chat-c1"]);
  assert.equal(runOf(runtime, "fix A"), undefined, "the withdrawn follow-up never ran");
  assert.equal(chat.controller.running, false);
});

test("after a host restart the chat reattaches to a run another session still has, and reuses that session instead of re-creating it", async () => {
  const runtime = gatedRuntime({ existingAgents: ["main-chat", "main-chat-c1"], activeRuns: [{ agentId: "main-chat-c1", runId: "run-old-c1", text: "SLOW B before restart" }] });
  const chat = harness(runtime, { maxSessions: 2 });
  assert.equal(await chat.controller.reconnect(), true, "a running run on the other session is reported as running");
  assert.equal(chat.controller.running, true);
  runtime.release("run-old-c1", "B finished after restart");
  await until(() => chat.finals.length === 1, "the recovered run's answer");
  assert.deepEqual(chat.finals, [{ text: "B finished after restart", runId: "run-old-c1" }]);
  assert.equal(chat.controller.running, false);
  // The session already exists in the runtime: a fresh host continues it (submit is refused, send succeeds).
  const a = chat.send("SLOW A");
  await until(() => runOf(runtime, "SLOW A"), "A dispatched");
  const b = chat.send("B after restart");
  await b;
  assert.equal(runOf(runtime, "B after restart").agentId, "main-chat-c1");
  assert.equal(runOf(runtime, "B after restart").op, "send");
  runtime.release(runOf(runtime, "SLOW A").runId, "A done");
  await a;
});

test("a decision asked by another session is answered in that session by the next message", async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2 });
  const a = chat.send("SLOW A");
  await until(() => runOf(runtime, "SLOW A"), "A dispatched");
  const b = chat.send("SLOW B needs a choice");
  await until(() => runOf(runtime, "SLOW B"), "B dispatched");
  runtime.release(runOf(runtime, "SLOW B").runId, "Which option do you prefer?", "needs-human-decision", { decisionKind: "clarification" });
  await b;
  assert.deepEqual(chat.decisions, [{ runId: runOf(runtime, "SLOW B").runId, canApprove: false }]);
  const answer = chat.send("Option 2");
  await answer;
  const reply = runOf(runtime, "Option 2");
  assert.equal(reply.agentId, "main-chat-c1", "the answer goes to the session that asked");
  assert.doesNotMatch(reply.text, /Concurrent conductor session/, "an answer is delivered as-is");
  assert.equal(chat.decisions.at(-1).runId, null, "the decision is cleared once answered");
  runtime.release(runOf(runtime, "SLOW A").runId, "A done");
  await a;
  assert.deepEqual(chat.finals.map(f => f.text), ["Which option do you prefer?", "answer to Option 2", "A done"]);
});

test("the chat.send protocol carries the Human's choice and rejects other values", () => {
  const base = { type: "chat.send", id: "m1", text: "hello", attachments: [], execution: { taskMode: "direct" } };
  assert.equal(parseClientMessage({ ...base, execution: { ...base.execution, conversationTarget: "new" } })?.execution.conversationTarget, "new");
  assert.equal(parseClientMessage({ ...base, execution: { ...base.execution, conversationTarget: "current" } })?.execution.conversationTarget, "current");
  assert.equal(parseClientMessage(base)?.execution.conversationTarget, undefined);
  assert.equal(parseClientMessage({ ...base, execution: { ...base.execution, conversationTarget: "other" } }), undefined);
});
