import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// Conductor mode (no conductor-queue setting): while a slow request A runs, an independent message B is answered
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

function gatedRuntime({ existingAgents = ["main-chat"], activeRuns = [] } = {}) {
  const runs = new Map(), agents = new Set(existingAgents), log = [];
  let seq = 0;
  for (const run of activeRuns) { runs.set(run.runId, { status: "running", resultText: "", execution: {}, ...run }); agents.add(run.agentId); }
  const start = (op, agentId, text, execution) => {
    const runId = `run-${++seq}-${agentId}`;
    const slow = /^SLOW/.test(text);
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

const controllers = [];
test.afterEach(() => { for (const controller of controllers.splice(0)) controller.dispose(); });

function harness(runtime, options) {
  const finals = [], running = [], queue = [], progress = [], decisions = [], started = [], outputs = [], routes = [];
  const controller = new ChatSessionController(runtime, {
    ...(options.presentOutput ? { onOutput: output => outputs.push(output) } : {}),
    onRoute: route => routes.push(route),
    onBound() {}, onRunningChanged: value => running.push(value), onQueueChanged: count => queue.push(count),
    onAssistantText: (text, phase, runId) => { if (phase !== "commentary") finals.push({ text, runId }); },
    onProgress: text => progress.push(text), onActivity() {}, onUsage() {}, onError: (error, level) => { if (level !== "cancelled") throw new Error(String(error)); },
    onDecision: (runId, canApprove) => decisions.push({ runId, canApprove })
  }, options.initiallyUnbound ? undefined : "main-chat", { pollIntervalMs: 0, ...options });
  controllers.push(controller);
  const send = (text, execution = {}) => controller.send(text, [], { messageId: text, taskMode: "orchestrate", businessMode: "normal", model: "fixed-model", reasoningEffort: "high", fast: false,
    agentPermissions: { main: "bypass", work: "workspace-write", verification: "read-only" }, ...execution }, submission => started.push({ text, runId: submission.runId }));
  return { controller, finals, running, queue, progress, decisions, started, outputs, routes, send };
}
const runOf = (runtime, text) => runtime.log.find(entry => entry.op !== "cancel" && entry.text.startsWith(text));

function semantic(select, calls = []) {
  return async (prompt, schema, execution, signal) => {
    calls.push({ prompt, schema, execution, signal });
    if (schema.properties.agentId) return select(prompt, schema);
    return { reply: 'Combined evidence [1] [2]', sources: schema.properties.sources.items.enum };
  };
}

test('routing reads edited and removed session labels without recreating the controller', async () => {
  const runtime = gatedRuntime(), calls = [];
  let label = '화면';
  const chat = harness(runtime, { maxSessions: 2, sessionLabel: id => id === 'main-chat' ? label : undefined,
    semanticInference: semantic(() => ({ agentId: 'main-chat', continuation: false }), calls) });
  await chat.send('Initial scope');
  for (const next of ['화면', '런타임', undefined]) {
    label = next;
    await chat.send('Label routing ' + String(next));
    const call = calls.filter(call => call.schema.properties.agentId).at(-1);
    const data = JSON.parse(call.prompt.slice(call.prompt.lastIndexOf('\n') + 1));
    assert.equal(data.sessions.find(session => session.agentId === 'main-chat').label, next);
  }
});

test('a labeled session without current-conversation dialogue stays selectable and an unknown named session is reported', async () => {
  // Observed 2026-10-27: c1 "테스트2" kept its label after a conversation reset left no current dialogue, so the router never saw it.
  const runtime = gatedRuntime({ existingAgents: ['main-chat', 'main-chat-c1'] }), calls = [];
  runtime.listSessions = async () => [{ agentId: 'main-chat' }, { agentId: 'main-chat-c1' }];
  runtime.history = async agentId => ({ messages: agentId === 'main-chat' ? [{ type: 'user', text: 'Earlier topic', runId: 'run-old' }] : [] });
  let route = { agentId: 'main-chat-c1', continuation: false, routingOnly: true, unmatchedTarget: '' };
  const chat = harness(runtime, { maxSessions: 2, sessionLabel: id => id === 'main-chat-c1' ? '테스트2' : undefined,
    semanticInference: semantic(() => route, calls) });
  await chat.send('테스트2에 분배해보세요');
  const call = calls.find(call => call.schema.properties.agentId);
  const data = JSON.parse(call.prompt.slice(call.prompt.lastIndexOf('\n') + 1));
  assert.deepEqual(data.sessions.find(session => session.agentId === 'main-chat-c1'), { agentId: 'main-chat-c1', label: '테스트2', messages: [], busy: false });
  assert.ok(call.schema.required.includes('unmatchedTarget'));
  const delivered = runOf(runtime, '테스트2에 분배해보세요');
  assert.equal(delivered.agentId, 'main-chat-c1');
  assert.doesNotMatch(delivered.text, /was not found/);
  route = { agentId: 'main-chat', continuation: false, routingOnly: true, unmatchedTarget: ' 테스트9 ' };
  await chat.send('테스트9에 분배해보세요');
  const missing = runOf(runtime, '테스트9에 분배해보세요');
  assert.match(missing.text, /named the destination session "테스트9", but no session of this chat has that name or label/);
  assert.doesNotMatch(missing.text, /Do not mention routing/);
});

for (const initiallyUnbound of [false, true]) {
  test(`performer messages stay on one session without routing or assignment (${initiallyUnbound ? 'new' : 'existing'} chat)`, async () => {
    const runtime = gatedRuntime({ existingAgents: initiallyUnbound ? [] : ['main-chat'] });
    let inferenceCalls = 0;
    runtime.listChildSessions = async () => { throw new Error('a session turn must not look up delegated work'); };
    const chat = harness(runtime, { initiallyUnbound, maxSessions: 4, presentOutput: true,
      semanticInference: async () => { inferenceCalls++; throw new Error('performer messages must not call a router/editor'); } });
    const first = chat.send('SLOW session turn', { taskMode: 'direct' });
    await until(() => runOf(runtime, 'SLOW session turn'), 'performer turn active');
    const second = chat.send('Unrelated arithmetic question', { taskMode: 'direct', conversationTarget: 'new' });
    await until(() => chat.controller.queueLength === 1, 'performer follow-up queued');
    assert.equal(runtime.log.length, 1, 'the next message waits for the same session');
    runtime.release(runOf(runtime, 'SLOW session turn').runId, 'first answer');
    await Promise.all([first, second]);
    await chat.controller.send('Follow-up with omitted mode', [], { messageId: 'omitted' });
    assert.equal(new Set(runtime.log.map(entry => entry.agentId)).size, 1);
    assert.equal(inferenceCalls, 0);
    assert.deepEqual(chat.routes, []);
    assert.ok(runtime.log.every(entry => !/Main conversation routing observation|Concurrent conductor session|Background workflow status/.test(entry.text)));
    assert.equal(chat.controller.running, false);
    assert.equal(chat.controller.queueLength, 0);
  });
}

test('switching from conductor to performer uses the primary session while an old internal session runs', async () => {
  const runtime = gatedRuntime(), calls = [];
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => ({ agentId: null, question: '' }), calls) });
  const primary = chat.send('SLOW conductor primary');
  await until(() => runOf(runtime, 'SLOW conductor primary'), 'primary active');
  const internal = chat.send('SLOW conductor internal');
  await until(() => runOf(runtime, 'SLOW conductor internal'), 'internal session active');
  runtime.release(runOf(runtime, 'SLOW conductor primary').runId);
  await primary;
  const before = calls.length;
  await chat.send('Performer turn after switching', { taskMode: 'direct', conversationTarget: 'current' });
  assert.equal(runOf(runtime, 'Performer turn after switching').agentId, 'main-chat');
  assert.equal(calls.length, before);
  assert.ok(!chat.routes.some(route => route.messageId === 'Performer turn after switching'));
  runtime.release(runOf(runtime, 'SLOW conductor internal').runId);
  await internal;
});

test('a second topic waits for initial identity acceptance without merging into the first request', async () => {
  const runtime = gatedRuntime({ existingAgents: [] });
  const submit = runtime.submit;
  let acceptFirst;
  runtime.submit = async (...args) => {
    if (args[1].startsWith('SLOW first')) await new Promise(resolve => { acceptFirst = resolve; });
    return submit(...args);
  };
  const chat = harness(runtime, { initiallyUnbound: true, maxSessions: 2, semanticInference: semantic(() => ({ agentId: null, question: '' })) });
  const first = chat.send('SLOW first topic');
  await until(() => acceptFirst, 'initial acceptance pending');
  const second = chat.send('Second unrelated topic');
  await settle();
  assert.equal(runOf(runtime, 'Second unrelated topic'), undefined);
  acceptFirst();
  await second;
  const primary = runOf(runtime, 'SLOW first topic');
  assert.equal(runOf(runtime, 'Second unrelated topic').agentId, primary.agentId + '-c1');
  assert.ok(!primary.text.includes('Second unrelated topic'));
  runtime.release(primary.runId);
  await first;
});

test('semantic routing pins related follow-ups to their busy owner and reuses the topic session when primary is idle', async () => {
  const runtime = gatedRuntime(), calls = [];
  const chat = harness(runtime, { maxSessions: 2, presentOutput: true, semanticInference: semantic(prompt => {
    if (prompt.includes('"message":"A follow-up"')) return { agentId: 'main-chat', question: '', relatedOutputIds: ['output-run-1-main-chat'] };
    if (prompt.includes('"message":"B follow-up"')) return { agentId: 'main-chat-c1', question: '' };
    return { agentId: null, question: '' };
  }, calls) });
  const a = chat.send('SLOW A');
  await until(() => runOf(runtime, 'SLOW A'), 'A started');
  await chat.send('B independent topic');
  const follow = chat.send('A follow-up', { executionMode: 'workspace-write' });
  await until(() => chat.controller.queueLength === 1, 'follow-up queued');
  await settle();
  assert.equal(runOf(runtime, 'A follow-up'), undefined, 'idle B cannot steal A continuation');
  runtime.release(runOf(runtime, 'SLOW A').runId, 'A done');
  await Promise.all([a, follow]);
  assert.equal(runOf(runtime, 'A follow-up').agentId, 'main-chat');
  assert.equal(runOf(runtime, 'A follow-up').execution.executionMode, 'workspace-write');
  await chat.send('B follow-up');
  assert.equal(runOf(runtime, 'B follow-up').agentId, 'main-chat-c1');
  assert.equal(runOf(runtime, 'B follow-up').op, 'send');
  assert.ok(calls.find(call => call.prompt.includes('"message":"B follow-up"')).prompt.includes('B independent topic'));
  await until(() => chat.outputs.some(output => output.synthesis?.status === 'ready'), 'semantic synthesis delivered');
  assert.ok(chat.outputs.find(output => output.synthesis?.status === 'ready').synthesis.text.includes('Combined evidence'));
});

test('different topics create separate histories while concurrency stays bounded and waiting owners keep FIFO', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => ({ agentId: null, question: '' })) });
  const a = chat.send('SLOW A');
  await until(() => runOf(runtime, 'SLOW A'), 'A');
  const b = chat.send('SLOW B');
  await until(() => runOf(runtime, 'SLOW B'), 'B');
  const c = chat.send('C unrelated');
  await until(() => chat.controller.queueLength === 1, 'C queued');
  await settle();
  assert.equal(runOf(runtime, 'C unrelated'), undefined);
  runtime.release(runOf(runtime, 'SLOW B').runId);
  await Promise.all([b, c]);
  assert.equal(runOf(runtime, 'C unrelated').agentId, 'main-chat-c2', 'new topic must not inherit B history');
  runtime.release(runOf(runtime, 'SLOW A').runId);
  await a;
});

test('an explicit different Main session overrides the old performer topic and delivers only the routing acknowledgement', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => ({
    agentId: 'main-chat', question: '', newSession: true, routingOnly: true, relatedOutputIds: []
  })) });
  const first = chat.send('SLOW previous performer test');
  await until(() => runOf(runtime, 'SLOW previous performer test'), 'old owner active');
  const text = '분배 테스트 다른 세션에 분배하셈';
  await chat.send(text, { taskMode: 'orchestrate', businessMode: 'maestro', executionMode: 'bypass' });
  const delivered = runOf(runtime, text);
  assert.equal(delivered.agentId, 'main-chat-c1');
  assert.equal(delivered.op, 'submit');
  assert.equal(delivered.execution.taskMode, 'orchestrate');
  assert.equal(delivered.execution.executionMode, 'bypass');
  assert.match(delivered.text, /host has already routed this exact message to Main session "main-chat-c1"/);
  assert.match(delivered.text, /No project work, worker lookup, status CLI call, skill workflow, or performer dispatch is requested/);
  // The chat marks the assignment on the user's message, so the reply does not announce the session.
  assert.match(delivered.text, /Do not mention routing, the assigned session or session IDs in the reply unless the user explicitly asks/);
  assert.doesNotMatch(delivered.text, /session identity if needed/);
  assert.ok(!delivered.text.includes('[Orchestrator mode]'), 'delivery-only requests do not receive a performer dispatch recipe');
  assert.ok(!delivered.text.includes('SLOW previous performer test'), 'routing receipt does not inherit unrelated active work');
  assert.equal(runtime.runs.get(runOf(runtime, 'SLOW previous performer test').runId).status, 'running');
  assert.equal(runtime.log.filter(entry => entry.op === 'submit').length, 1);
  assert.equal(runtime.log.filter(entry => entry.op === 'cancel').length, 0);
  runtime.release(runOf(runtime, 'SLOW previous performer test').runId);
  await first;
});

test('substantive work routed to another Main retains its task and is not reduced to an acknowledgement', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => ({
    agentId: null, question: '', newSession: true, routingOnly: false
  })) });
  await chat.send('First topic');
  await chat.send('다른 메인 세션에서 입력 큐 버그를 수정해주세요.', { taskMode: 'orchestrate' });
  const delivered = runOf(runtime, '다른 메인 세션에서');
  assert.equal(delivered.agentId, 'main-chat-c1');
  assert.match(delivered.text, /Handle the substantive user request under its captured task mode/);
  assert.match(delivered.text, /Do not mention routing, the assigned session or session IDs in the reply/);
  assert.ok(!delivered.text.includes('This request only tests or asks for message delivery'));
});

test('a routing identity outside this chat never receives the message', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => ({ agentId: 'other-chat', question: '' })) });
  await chat.send('First topic');
  let failure;
  await chat.controller.send('Ambiguous follow-up', [], { messageId: 'ambiguous', taskMode: 'orchestrate' }, undefined, error => { failure = error; });
  assert.match(failure.message, /identity/);
  assert.equal(runOf(runtime, 'Ambiguous follow-up'), undefined);
  assert.equal(chat.controller.queueLength, 0);
});

test('repeated requests reach a conductor without a router question changing their authority', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => ({
    agentId: 'main-chat', continuation: false, question: 'Continue or start a separate test?'
  })) });
  const first = chat.send('SLOW original test');
  await until(() => runOf(runtime, 'SLOW original test'), 'original active');
  const text = '지휘자 분배 와 수행자 실행 테스트 진행하세요 해당 요청은 여러번 요청하겠습니다.';
  const failures = [];
  const settings = { taskMode: 'orchestrate', executionMode: 'required', model: 'fixed-model',
    agentPermissions: { main: 'required', work: 'workspace-write' } };
  await Promise.all([1, 2, 3].map(index => chat.controller.send(text, [], { ...settings, messageId: 'repeat-' + index },
    undefined, error => failures.push(error))));
  const delivered = runtime.log.filter(item => item.text?.startsWith(text));
  assert.equal(delivered.length, 3, 'each submission survives independently');
  assert.deepEqual(delivered.map(item => item.execution.messageId), ['repeat-1', 'repeat-2', 'repeat-3']);
  assert.ok(delivered.every(item => item.agentId === 'main-chat-c1'), 'the free session handles independent repetitions');
  for (const item of delivered) {
    assert.equal(item.execution.executionMode, 'required', 'routing cannot approve work');
    assert.deepEqual(item.execution.agentPermissions, settings.agentPermissions);
    assert.equal(item.execution.taskMode, 'orchestrate');
  }
  assert.deepEqual(failures, []);
  assert.equal(chat.routes.some(route => route.status === 'failed'), false);
  assert.equal(chat.controller.queueLength, 0);
  runtime.release(runOf(runtime, 'SLOW original test').runId);
  await first;
});

test('routing can be withdrawn during inference without dispatching or losing the next input', async () => {
  const runtime = gatedRuntime();
  let resolveRoute, signal;
  const chat = harness(runtime, { maxSessions: 2, semanticInference: async (_prompt, _schema, _execution, abort) => {
    signal = abort;
    return new Promise(resolve => { resolveRoute = resolve; });
  } });
  await chat.send('First topic');
  const waiting = chat.send('Withdraw me');
  await until(() => resolveRoute, 'routing pending');
  assert.equal(chat.controller.removeQueued('Withdraw me'), true);
  assert.equal(signal.aborted, true);
  resolveRoute({ agentId: 'main-chat', question: '' });
  await waiting;
  assert.equal(runOf(runtime, 'Withdraw me'), undefined);
});

test('topic routing restores idle sessions outside the active concurrency window from durable histories', async () => {
  const runtime = gatedRuntime({ existingAgents: ['main-chat', 'main-chat-c4'] });
  runtime.listSessions = async () => [{ agentId: 'main-chat' }, { agentId: 'main-chat-c4' }, { agentId: 'another-chat-c4' }];
  runtime.history = async agentId => ({ messages: [{ type: 'user', runId: 'old', text: agentId === 'main-chat-c4' ? 'Database migration' : 'UI colors' }] });
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(prompt => {
    assert.ok(prompt.includes('Database migration')); assert.ok(!prompt.includes('another-chat-c4'));
    return { agentId: 'main-chat-c4', question: '' };
  }) });
  await chat.send('That schema change');
  assert.equal(runOf(runtime, 'That schema change').agentId, 'main-chat-c4');
  assert.equal(runOf(runtime, 'That schema change').op, 'send');
});

test("the common presenter keeps unrelated concurrent questions in separate outputs", async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, presentOutput: true });
  const a = chat.send("SLOW A");
  await until(() => runOf(runtime, "SLOW A"), "A dispatched");
  await chat.send("B question");
  const partial = chat.outputs.at(-1);
  assert.deepEqual(partial.runs.map(run => [run.request, run.status]), [["B question", "completed"]]);
  assert.deepEqual(chat.finals, [], "raw finals cannot bypass the presenter");
  runtime.release(runOf(runtime, "SLOW A").runId, "A result");
  await a;
  const complete = chat.outputs.at(-1);
  assert.notEqual(complete.id, partial.id);
  assert.deepEqual(complete.runs.map(run => run.text), ["A result"]);
  assert.ok(complete.runs.every(run => run.final));
});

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
  assert.match(b.text, /Without such an explicit instruction, do not cancel, restart or take over the running request/);
  // Mode, model, reasoning, Fast and captured permissions reach the second session unchanged.
  assert.equal(b.execution.model, "fixed-model");
  assert.equal(b.execution.reasoningEffort, "high");
  assert.equal(b.execution.fast, false);
  assert.equal(b.execution.taskMode, "orchestrate");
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

// Human request 2026-10-19: an explicit stop/restart of the running request was refused by the other session, which
// demanded a resend with "Continue current request".
test("another session may carry out an explicit Human stop or restart of the running request, but never on its own", async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2 });
  const a = chat.send("SLOW A");
  await until(() => runOf(runtime, "SLOW A"), "A dispatched");
  const aRun = runOf(runtime, "SLOW A").runId;
  for (const message of ["지금 하는거 중지시키고 다시 진행시켜", "오늘 날씨 어때?", "그거 멈춰"]) {
    await chat.send(message);
    const lane = runOf(runtime, message);
    assert.equal(lane.agentId, "main-chat-c1", `${message}: answered now by the other session, not queued behind A`);
    assert.match(lane.text, new RegExp(`still working on this request \\(run ${aRun}\\)`), "the target's run is identified");
    assert.match(lane.text, /explicitly tells you to stop, restart or change the running request or its delegated work, carry it out as a management command/);
    assert.match(lane.text, /read its latest state in the runtime records/);
    assert.match(lane.text, /keeping their identifiers, records, captured permissions and approval policy/);
    assert.match(lane.text, /Ask one short question only when the target is ambiguous/);
    assert.match(lane.text, /Without such an explicit instruction, do not cancel, restart or take over the running request/);
    assert.doesNotMatch(lane.text, /applies when the Human sends it with|do not apply it yourself/);
  }
  assert.ok(runtime.log.every(entry => entry.op !== "cancel"), "the host itself never cancels A");
  assert.equal(runtime.runs.get(aRun).status, "running");
  runtime.release(aRun, "A done");
  await a;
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
  assert.deepEqual(chat.decisions.filter(decision => decision.runId), [{ runId: runOf(runtime, "SLOW B").runId, canApprove: false }]);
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
  const base = { type: "chat.send", id: "m1", text: "hello", attachments: [], execution: { taskMode: "direct", fast: false, goal: false } };
  assert.equal(parseClientMessage({ ...base, execution: { ...base.execution, conversationTarget: "new" } })?.execution.conversationTarget, "new");
  assert.equal(parseClientMessage({ ...base, execution: { ...base.execution, conversationTarget: "current" } })?.execution.conversationTarget, "current");
  assert.equal(parseClientMessage(base)?.execution.conversationTarget, undefined);
  assert.equal(parseClientMessage({ ...base, execution: { ...base.execution, conversationTarget: "other" } }), undefined);
});

test('message trace follows actual router calls, busy owner, run identity and bypass without dispatch changes', async () => {
  const runtime = gatedRuntime(), calls = [];
  const chat = harness(runtime, { maxSessions: 2, presentOutput: true, semanticInference: semantic(() =>
    ({ agentId: 'main-chat', question: '', reason: 'Continues the same queue issue.' }), calls) });
  const first = chat.send('SLOW queue issue');
  await until(() => runOf(runtime, 'SLOW queue issue'), 'first run');
  assert.equal(chat.routes.find(route => route.messageId === 'SLOW queue issue' && route.reason === 'no-candidates').status, 'skipped');
  assert.equal(calls.length, 0, 'an empty inventory does not invoke a router');
  const next = chat.send('Follow-up', { agentModels: { router: { model: 'gpt-router', fast: false } } });
  await until(() => chat.routes.some(route => route.messageId === 'Follow-up' && route.status === 'completed'), 'routing result');
  const trace = chat.routes.filter(route => route.messageId === 'Follow-up');
  assert.deepEqual(trace.map(route => route.status), ['waiting', 'running', 'completed']);
  assert.equal(trace.at(-1).agentId, 'main-chat');
  assert.equal(trace.at(-1).selection, 'existing');
  assert.equal(trace.at(-1).model, 'gpt-router');
  assert.equal(trace.at(-1).explanation, 'Continues the same queue issue.');
  assert.equal(runOf(runtime, 'Follow-up'), undefined, 'selected owner is still busy');
  runtime.release(runOf(runtime, 'SLOW queue issue').runId);
  await Promise.all([first, next]);
  const actual = runOf(runtime, 'Follow-up');
  const source = chat.outputs.flatMap(output => output.runs).find(run => run.runId === actual.runId);
  assert.deepEqual(source.messageIds, ['Follow-up']);
  assert.equal(source.agentId, trace.at(-1).agentId);
  assert.equal(source.model, 'fixed-model');
  await chat.send('Explicit current', { conversationTarget: 'current' });
  assert.equal(chat.routes.find(route => route.messageId === 'Explicit current').reason, 'fixed-target');
});

test('router failure and withdrawing pending routing produce truthful terminal routing evidence', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => { throw new Error('router offline'); }) });
  const first = chat.send('SLOW first');
  await until(() => runOf(runtime, 'SLOW first'), 'first run');
  const errors = [];
  await chat.controller.send('Rejected route', [], { messageId: 'rejected', taskMode: 'orchestrate' }, undefined, error => errors.push(error.message));
  assert.deepEqual(errors, ['router offline']);
  assert.equal(chat.routes.filter(route => route.messageId === 'rejected').at(-1).status, 'failed');
  assert.equal(runOf(runtime, 'Rejected route'), undefined);
  runtime.release(runOf(runtime, 'SLOW first').runId);
  await first;

  let finish;
  const blocked = harness(gatedRuntime(), { maxSessions: 2, semanticInference: semantic(() => new Promise(resolve => { finish = resolve; })) });
  const active = blocked.send('SLOW owner');
  await until(() => blocked.routes.some(route => route.reason === 'no-candidates'), 'empty inventory');
  const waiting = blocked.send('Pending route');
  await until(() => finish, 'routing in flight');
  assert.equal(blocked.controller.removeQueued('Pending route'), true);
  assert.equal(blocked.routes.filter(route => route.messageId === 'Pending route').at(-1).status, 'cancelled');
  finish({ agentId: null, question: '', reason: 'Late result' });
  await waiting;
  blocked.controller.dispose();
  await active;
});

test('maestro routes a burst before execution: related messages keep their owner and never become a merged batch', async () => {
  const runtime = gatedRuntime(), calls = [];
  const chat = harness(runtime, { maxSessions: 2, presentOutput: true, semanticInference: semantic(prompt => {
    const input = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1));
    return { agentId: input.message.startsWith('A correction') ? 'main-chat' : null, question: '',
      reason: '요청의 담당 세션을 유지합니다.', relatedOutputIds: input.message.startsWith('A correction') ? ['output-run-1-main-chat'] : [] };
  }, calls) });
  const settings = { businessMode: 'maestro', taskMode: 'orchestrate', fast: true };
  const a = chat.send('SLOW A task', settings);
  await until(() => runOf(runtime, 'SLOW A task'), 'primary started');
  const queued = Array.from({ length: 16 }, (_, i) => chat.send(`A correction ${i}`, { ...settings, messageId: `maestro-${i}` }));
  await until(() => chat.routes.filter(route => route.status === 'completed').length === 16, 'all inputs routed');
  await chat.send('Independent B question', settings);
  assert.notEqual(runOf(runtime, 'Independent B question').agentId, 'main-chat');
  assert.equal(runtime.log.filter(entry => entry.text?.startsWith('A correction')).length, 0);
  runtime.release(runOf(runtime, 'SLOW A task').runId, 'A original result');
  await Promise.all([a, ...queued]);
  const dispatched = runtime.log.filter(entry => entry.text?.startsWith('A correction'));
  assert.equal(dispatched.length, 16);
  assert.deepEqual(dispatched.map(entry => entry.execution.messageId), Array.from({ length: 16 }, (_, i) => `maestro-${i}`));
  assert.ok(dispatched.every(entry => entry.agentId === 'main-chat' && entry.execution.businessMode === 'maestro' && entry.execution.taskMode === 'orchestrate' && entry.execution.fast));
  assert.ok(dispatched.every(entry => !entry.text.includes('[Queued Human messages]')));
  // One queue (Human decision 2026-10-18): each correction keeps its own block under its message; the editor takes
  // the finished corrections one at a time with the original answer as context, and the original never moves.
  const latest = () => new Map(chat.outputs.map(output => [output.id, output]));
  const corrections = () => [...latest().values()].filter(output => output.runs[0].request.startsWith('A correction'));
  await until(() => corrections().length === 16 && corrections().every(output => output.synthesis?.status === 'ready'), 'every correction edited in turn');
  assert.ok(corrections().every(output => output.runs.length === 1 && output.runs[0].agentId === 'main-chat'));
  assert.deepEqual(latest().get('output-' + runOf(runtime, 'SLOW A task').runId).runs.map(run => run.text), ['A original result']);
  const edits = calls.filter(call => call.schema.properties.reply);
  assert.equal(edits.length, 16);
  assert.ok(edits.every(call => call.prompt.includes('A original result')), 'each edit reads the original answer as context');
  assert.ok(calls.filter(call => call.schema.properties.agentId).length >= 17);
});

test('explicit consolidation restores only selected historical results across sessions', async () => {
  const runtime = gatedRuntime({ existingAgents: ['main-chat', 'main-chat-c1'] });
  runtime.listSessions = async () => [{ agentId: 'main-chat' }, { agentId: 'main-chat-c1' }];
  runtime.history = async agentId => ({ messages: [{ type: 'user', runId: `past-${agentId}`, text: agentId === 'main-chat' ? 'Storage investigation' : 'Latency investigation' }] });
  const fetched = [];
  const result = runtime.result;
  runtime.result = async (agentId, runId) => {
    if (!runId.startsWith('past-')) return result(agentId, runId);
    fetched.push(runId);
    return { status: agentId === 'main-chat' ? 'completed' : 'failed', text: `Recorded ${agentId}` };
  };
  const calls = [];
  const chat = harness(runtime, { maxSessions: 2, presentOutput: true, semanticInference: semantic(() => ({
    agentId: 'main-chat', question: '', relatedOutputIds: ['output-past-main-chat', 'output-past-main-chat-c1']
  }), calls) });
  await chat.send('두 조사 결과를 함께 정리해주세요.', { businessMode: 'maestro' });
  await until(() => chat.outputs.at(-1).synthesis?.status === 'ready', 'history synthesis');
  assert.deepEqual(fetched, ['past-main-chat', 'past-main-chat-c1']);
  // The earlier results are context for the new answer; they are already in the timeline and are not shown again.
  assert.equal(chat.outputs.at(-1).runs.length, 1);
  assert.ok(!chat.outputs.some(output => output.runs.some(run => run.runId.startsWith('past-'))));
  const edit = calls.find(call => call.schema.properties.reply);
  assert.match(edit.prompt, /Recorded main-chat".*Recorded main-chat-c1|Recorded main-chat-c1".*Recorded main-chat"/s);
  assert.match(edit.prompt, /"status":"failed"/);
  const receiving = runtime.log.find(entry => entry.text.startsWith('두 조사 결과'));
  assert.match(receiving.text, /Related source data:.*Recorded main-chat/s, 'the conductor receives the prepared source answers, not just their IDs');
  assert.match(receiving.text, /Recorded main-chat-c1/);
});

test('assignment releases the input queue even while its session prepares historical results or waits for capacity', async () => {
  const runtime = gatedRuntime({ existingAgents: ['main-chat', 'main-chat-c1'] });
  runtime.listSessions = async () => [{ agentId: 'main-chat' }, { agentId: 'main-chat-c1' }];
  runtime.history = async agentId => ({ messages: [{ type: 'user', runId: 'past-' + agentId, text: 'Old result' }] });
  const result = runtime.result;
  let releaseHistory;
  runtime.result = (agentId, runId) => runId.startsWith('past-')
    ? new Promise(resolve => { releaseHistory = () => resolve({ status: 'completed', text: 'Historical evidence' }); })
    : result(agentId, runId);
  const calls = [];
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(prompt => {
    if (prompt.includes('"message":"needs history"')) return { agentId: 'main-chat', question: '', relatedOutputIds: ['output-past-main-chat'] };
    return { agentId: 'main-chat-c1', question: '', continuation: true };
  }, calls) });
  const blocked = chat.send('needs history');
  await until(() => releaseHistory, 'assigned message begins its own history preparation');
  assert.equal(chat.routes.filter(route => route.messageId === 'needs history').at(-1).status, 'completed');
  assert.equal(chat.controller.routedSends.length, 0, 'the single input queue no longer owns an assigned message');
  assert.equal(chat.controller.assignedSends.length, 1);
  const running = chat.send('SLOW other session');
  await until(() => runOf(runtime, 'SLOW other session'), 'another session starts while the history read remains blocked');
  const next = chat.send('same busy owner');
  await until(() => chat.routes.filter(route => route.messageId === 'same busy owner').at(-1)?.status === 'completed', 'router assigns the next message without waiting for execution');
  assert.equal(chat.controller.routedSends.length, 0);
  assert.equal(runOf(runtime, 'same busy owner'), undefined);
  releaseHistory();
  runtime.release(runOf(runtime, 'SLOW other session').runId);
  await Promise.all([blocked, running, next]);
  assert.equal(chat.controller.queueLength, 0);
});

test('an independent message on a busy topic goes to a free session while a continuation still waits for its owner', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(prompt => {
    if (prompt.includes('"message":"continue A"')) return { agentId: 'main-chat', question: '', continuation: true };
    if (prompt.includes('"message":"same topic test')) return { agentId: 'main-chat', question: '', continuation: false };
    return { agentId: null, question: '' };
  }) });
  const a = chat.send('SLOW A same topic');
  await until(() => runOf(runtime, 'SLOW A'), 'A started');
  await chat.send('same topic test 2');
  assert.equal(runOf(runtime, 'same topic test 2').agentId, 'main-chat-c1', 'a shared topic alone does not hold an independent message behind the busy owner');
  assert.equal(runtime.runs.get(runOf(runtime, 'SLOW A').runId).status, 'running');
  assert.equal(chat.routes.filter(route => route.messageId === 'same topic test 2').at(-1).selection, 'free');
  const follow = chat.send('continue A');
  await until(() => chat.controller.queueLength === 1, 'continuation queued');
  await settle();
  assert.equal(runOf(runtime, 'continue A'), undefined, 'a continuation waits for its owner even though another session is free');
  await chat.send('same topic test 3');
  assert.equal(runOf(runtime, 'same topic test 3').agentId, 'main-chat-c1', 'the freed internal session takes the next independent message ahead of the pinned one');
  assert.equal(runOf(runtime, 'continue A'), undefined);
  runtime.release(runOf(runtime, 'SLOW A').runId, 'A done');
  await Promise.all([a, follow]);
  assert.equal(runOf(runtime, 'continue A').agentId, 'main-chat');
  assert.equal(chat.routes.filter(route => route.messageId === 'continue A').at(-1).selection, 'existing');
});

test('independent messages wait only while every session is busy and then take sessions in arrival order', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(prompt => prompt.includes('"message":"SLOW first"')
    ? { agentId: null, question: '' } : { agentId: 'main-chat', question: '', continuation: false }) });
  const first = chat.send('SLOW first');
  await until(() => runOf(runtime, 'SLOW first'), 'first started');
  const second = chat.send('SLOW second same topic');
  await until(() => runOf(runtime, 'SLOW second'), 'second started on a free session');
  assert.equal(runOf(runtime, 'SLOW second').agentId, 'main-chat-c1');
  const third = chat.send('third same topic');
  const fourth = chat.send('fourth same topic');
  await until(() => chat.controller.queueLength === 2, 'both wait');
  await settle();
  assert.equal(runOf(runtime, 'third same topic'), undefined, 'no free session: independent messages wait');
  runtime.release(runOf(runtime, 'SLOW second').runId, 'second done');
  await Promise.all([second, third, fourth]);
  assert.equal(runOf(runtime, 'third same topic').agentId, 'main-chat-c1');
  assert.equal(runOf(runtime, 'fourth same topic').agentId, 'main-chat-c1');
  assert.ok(runtime.log.findIndex(entry => entry.text.startsWith('third')) < runtime.log.findIndex(entry => entry.text.startsWith('fourth')));
  assert.equal(runtime.runs.get(runOf(runtime, 'SLOW first').runId).status, 'running');
  runtime.release(runOf(runtime, 'SLOW first').runId, 'first done');
  await first;
  assert.equal(runtime.log.filter(entry => entry.op === 'submit').length, 1, 'one internal session is created and reused');
});

test('a router stream that stalls runs the message on the primary session instead of holding the queue', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(prompt => {
    if (prompt.includes('"message":"stalled route"')) throw Object.assign(new Error('Provider stream stalled while answering'), { code: 'stream_stalled' });
    return { agentId: 'main-chat', question: '', continuation: false };
  }) });
  await chat.send('first topic');
  const failures = [];
  await chat.controller.send('stalled route', [], { messageId: 'stalled route', taskMode: 'orchestrate' }, undefined, error => failures.push(error));
  assert.deepEqual(failures, [], 'a stalled router never fails the message');
  assert.equal(runOf(runtime, 'stalled route').agentId, 'main-chat');
  const route = chat.routes.filter(item => item.messageId === 'stalled route').at(-1);
  assert.deepEqual([route.status, route.agentId, route.reason], ['completed', 'main-chat', 'router-stalled']);
  await chat.send('next message');
  assert.ok(runOf(runtime, 'next message'), 'later messages keep routing after the fallback');
});

test('with no router model on this host (Antigravity alone) messages run on the primary session instead of failing', async () => {
  const runtime = gatedRuntime();
  const chat = harness(runtime, { maxSessions: 2, semanticInference: semantic(() => {
    throw Object.assign(new Error('Semantic routing/presentation requires a selected Codex or Claude model'), { code: 'semantic_unavailable' });
  }) });
  await chat.send('first topic');
  const failures = [];
  await chat.controller.send('second topic', [], { messageId: 'second topic', taskMode: 'orchestrate' }, undefined, error => failures.push(error));
  assert.deepEqual(failures, []);
  assert.equal(runOf(runtime, 'second topic').agentId, 'main-chat');
  const route = chat.routes.filter(item => item.messageId === 'second topic').at(-1);
  assert.deepEqual([route.status, route.agentId, route.reason], ['completed', 'main-chat', 'router-unavailable']);
});

test("a background report continues the internal session that dispatched the work, after that session's own request", async () => {
  // Observed 2026-10-18: a Scribe dispatched by main-chat-c6 finished, but its report never reached the chat.
  const runtime = gatedRuntime({ existingAgents: ["main-chat", "main-chat-c6"] });
  const chat = harness(runtime, { maxSessions: 2 });
  const report = (id, sessionAgentId) => chat.controller.send(`report ${id}`, [], { taskMode: "direct", deliveryId: `dispatch-child-${id}`, sessionAgentId });
  await report("one", "main-chat-c6");
  await until(() => runtime.runs.get(runOf(runtime, "report one").runId).status === "completed", "first report");
  assert.equal(runOf(runtime, "report one").agentId, "main-chat-c6", "the report runs in the dispatching session, not the primary");
  assert.equal(runOf(runtime, "report one").op, "send", "an existing internal session is continued, never re-created");
  assert.equal(runOf(runtime, "report one").execution.deliveryId, "dispatch-child-one");

  // While that session works on its own request, the report waits behind it instead of moving to another session.
  const c6 = chat.controller.lanes.find(lane => lane.agentId === "main-chat-c6");
  c6.busy = true;
  void report("two", "main-chat-c6");
  await settle();
  assert.equal(runOf(runtime, "report two"), undefined);
  assert.equal(c6.followUps.length, 1);
  c6.busy = false;
  void chat.controller.runOnLane(c6, c6.followUps.shift(), true);
  await until(() => runOf(runtime, "report two"), "second report");
  assert.equal(runOf(runtime, "report two").agentId, "main-chat-c6");

  // Another chat's session, or none, keeps the primary route.
  await report("three", "main-other-c1");
  await until(() => runOf(runtime, "report three"), "third report");
  assert.equal(runOf(runtime, "report three").agentId, "main-chat");
});

test("after a restart an answer the chat still showed unfinished is presented with its recorded end; other chats' runs are ignored", async () => {
  // Observed 2026-10-18: a run finished during the restart stayed "unknown" with a spinning row.
  const runtime = gatedRuntime({ existingAgents: ["main-chat", "main-chat-c1"] });
  runtime.runs.set("run-done", { agentId: "main-chat-c1", runId: "run-done", status: "completed", resultText: "finished while away", execution: {} });
  runtime.runs.set("run-going", { agentId: "main-chat-c1", runId: "run-going", status: "running", resultText: "", execution: {} });
  runtime.runs.set("run-other", { agentId: "main-other", runId: "run-other", status: "completed", resultText: "another chat", execution: {} });
  const chat = harness(runtime, { maxSessions: 2, presentOutput: true });
  await chat.controller.reconcileRuns([{ agentId: "main-chat-c1", runId: "run-done" }, { agentId: "main-chat-c1", runId: "run-going" },
    { agentId: "main-other", runId: "run-other" }]);
  assert.deepEqual([...new Set(chat.outputs.map(output => output.id))], ["output-run-done"], 'recovery and delivery revisions refer only to this chat\'s finished run');
  assert.deepEqual(chat.outputs.at(-1).runs.map(run => [run.agentId, run.status, run.final, run.text]), [["main-chat-c1", "completed", true, "finished while away"]]);
});
