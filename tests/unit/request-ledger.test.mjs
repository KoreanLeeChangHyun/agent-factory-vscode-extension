import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { build as bundle } from 'esbuild';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const ledger = await importTypeScript('src/modules/control-center/request-ledger.ts');
const { trackRequests, runStartedAt } = ledger;
const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');

const at = minute => new Date(Date.UTC(2026, 9, 19, 10, minute)).toISOString();
const runId = (minute, tag) => `run-20261019T10${String(minute).padStart(2, '0')}00000000Z-${tag}`;
const route = (messageId, minute, extra = {}) => ({ messageId, producer: 'chat', revision: 1, observedAt: at(minute), status: 'completed', agentId: 'main-a', request: messageId, ...extra });
const run = (id, messageIds, status, extra = {}) => ({ agentId: 'main-a', runId: id, request: '', messageIds, status, text: '', final: status !== 'running', conflicts: [], ...extra });
const output = (r, extra = {}) => ({ id: 'output-' + r.runId, producer: 'chat', revision: 1, runs: [r], ...extra });
const task = (id, parentRunId, status, finishedMinute) => ({ id, title: id, workStatus: status,
  runs: [{ role: 'work', agentId: 'worker-' + id, runId: runId(finishedMinute ?? 0, id), parentRunId, status, ...(finishedMinute !== undefined ? { finishedAt: at(finishedMinute) } : {}) }] });
const byMessage = list => Object.fromEntries(list.map(item => [item.messageId, item]));

test('routing and final output delivery have their own next actor, independent of conductor execution', () => {
  const r = run(runId(1, 'answer'), ['m'], 'completed');
  for (const editorStatus of ['waiting', 'running']) {
    const tracked = trackRequests({ flows: [{ chatId: 'chat', title: 'Main', routes: [route('m', 1)],
      outputs: [output(r, { delivery: 'pending', editor: { status: editorStatus } })] }] })[0];
    assert.deepEqual([tracked.stage, tracked.next, tracked.reason], ['waiting-internal', 'output', editorStatus === 'running' ? 'output-processing' : 'output-queued']);
  }
  const delivered = trackRequests({ flows: [{ chatId: 'chat', title: 'Main', routes: [route('m', 1)], outputs: [output(r, { delivery: 'ready' })] }] })[0];
  assert.equal(delivered.reason, 'answer-delivered');
  const routing = trackRequests({ flows: [{ chatId: 'chat', title: 'Main', routes: [route('m', 1, { agentId: undefined, status: 'running' })], outputs: [] }] })[0];
  assert.equal(routing.next, 'router');
});

test('one chat keeps every request, its corrections and its own stage across a topic switch', () => {
  const r1 = runId(1, 'one'), r3 = runId(3, 'three'), r4 = runId(4, 'four');
  const flows = [{ chatId: 'chat', title: 'Main', routes: [
    route('feature-a', 1), route('feature-b', 2), route('feature-c', 3), route('question', 4),
    route('fix-c', 5, { follows: r3, followKind: 'continue', request: 'make it blue' })
  ], outputs: [output(run(r1, ['feature-a'], 'completed')), output(run(r3, ['feature-c'], 'running')),
    output(run(r4, ['question'], 'needs-human-decision', { text: 'Which format?' }))] }];
  const entries = [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [task('impl-a', r1, 'running')] }];
  // Whether a request stalled is the plugin's verdict (`conductor_queue.py requests`, unit P10, K31); the thresholds are its tests'.
  const result = byMessage(trackRequests({ flows, entries, stalls: new Set(['feature-b']) }));
  assert.deepEqual(Object.keys(result), ['feature-a', 'feature-b', 'feature-c', 'question'], 'A correction is not a new request');
  assert.deepEqual([result['feature-a'].stage, result['feature-a'].next, result['feature-a'].reason, result['feature-a'].tasks], ['waiting-internal', 'performer', 'performer-running', 1]);
  assert.deepEqual([result['feature-b'].stage, result['feature-b'].next], ['not-started', 'conductor'], 'A routed message without a run is not started, not completed');
  assert.equal(result['feature-b'].stalled, true, 'The plugin found it not started for longer than its threshold');
  assert.equal(result['feature-c'].stalled, false, 'Only the plugin\'s verdict marks a stall');
  assert.equal(ledger.NOT_STARTED_STALL_MS, undefined, 'no stall threshold in the extension');
  assert.deepEqual([result['feature-c'].stage, result['feature-c'].corrections.map(item => item.text)], ['running', ['make it blue']]);
  assert.deepEqual([result.question.stage, result.question.next, result.question.detail, result.question.decision.runId], ['needs-human-decision', 'user', 'Which format?', r4]);
});

test('a delivered answer or a finished performer alone never completes a request', () => {
  const r1 = runId(1, 'one'), r2 = runId(2, 'two');
  const flows = [{ chatId: 'chat', title: 'Main', routes: [route('ask', 1), route('build', 2)],
    outputs: [output(run(r1, ['ask'], 'completed', { text: 'Here is the review.' })), output(run(r2, ['build'], 'completed'))] }];
  const finished = [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [task('impl', r2, 'completed', 9)] }];
  let result = byMessage(trackRequests({ flows, entries: finished }));
  assert.deepEqual([result.ask.stage, result.ask.reason, result.ask.next], ['result-check', 'answer-delivered', 'user']);
  assert.deepEqual([result.build.stage, result.build.reason, result.build.next], ['waiting-internal', 'awaiting-report', 'conductor'], 'The performer ended after the conductor run: its report is pending');
  // The engine report continues the delegating run; its own state is the request's state.
  const report = (status, minute) => [route('report', minute, { request: '[Engine workflow result — not a new Human request]\n' + JSON.stringify({ parentAgentId: 'main-a', parentRunId: r2 }) })];
  const r10 = runId(10, 'report');
  for (const [status, stage, reason] of [['running', 'running', 'report-running'], ['failed', 'failed', 'report-failed'], ['completed', 'result-check', 'result-reported']]) {
    const withReport = [{ ...flows[0], routes: [...flows[0].routes, ...report(status, 10)], outputs: [...flows[0].outputs, output(run(r10, ['report'], status))] }];
    result = byMessage(trackRequests({ flows: withReport, entries: finished }));
    assert.equal(result.report, undefined, 'An engine report is not a Human request');
    assert.deepEqual([result.build.stage, result.build.reason], [stage, reason], status);
    assert.ok(result.build.runs.some(item => item.runId === r10 && item.kind === 'report'));
  }
  // A report restored from the conversation history has no message reference; its text still names the delegating run.
  const restoredReport = run(r10, [], 'completed', { request: '[Engine workflow result — not a new Human request]\n' + JSON.stringify({ parentAgentId: 'main-a', parentRunId: r2 }) });
  result = byMessage(trackRequests({ flows: [{ ...flows[0], outputs: [...flows[0].outputs, output(restoredReport, { restored: true }), output(restoredReport, { id: 'again', restored: true })] }], entries: finished }));
  assert.deepEqual([result.build.stage, result.build.reason], ['result-check', 'result-reported'], 'A restored report without a message ID still settles its request');
  assert.equal(result.build.runs.filter(item => item.runId === r10).length, 1, 'The same restored report counts once');
  const confirmed = [{ ...flows[0], acknowledged: { ask: at(20) } }];
  assert.deepEqual([byMessage(trackRequests({ flows: confirmed })).ask.stage, byMessage(trackRequests({ flows: confirmed })).ask.next], ['completed', 'none'], 'Only the Human confirmation completes it');
});

test('a decision answer links to its request and is not started until a run carries it', () => {
  const r1 = runId(1, 'one'), r6 = runId(6, 'six');
  const base = { chatId: 'chat', title: 'Main', routes: [route('work', 1), route('yes', 5, { follows: r1, followKind: 'answer', request: 'Yes, proceed' })],
    outputs: [output(run(r1, ['work'], 'needs-human-decision', { text: 'Proceed?' }))] };
  let result = trackRequests({ flows: [base] });
  assert.equal(result.length, 1);
  assert.deepEqual([result[0].stage, result[0].reason, result[0].corrections[0].kind], ['not-started', 'answer-pending-start', 'answer']);
  result = trackRequests({ flows: [{ ...base, outputs: [...base.outputs, output(run(r6, ['yes'], 'running'))] }] });
  assert.deepEqual([result[0].stage, result[0].runs.map(item => item.runId)], ['running', [r1, r6]]);
  const performerDecision = [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [task('impl', r1, 'needs-human-decision')] }];
  result = trackRequests({ flows: [{ ...base, routes: [base.routes[0]], outputs: [output(run(r1, ['work'], 'completed'))] }], entries: performerDecision });
  assert.deepEqual([result[0].stage, result[0].reason, result[0].next], ['needs-human-decision', 'performer-decision', 'user'], 'A performer decision is a Human decision, not internal waiting');
});

test('restored, recovered and failed requests say what evidence they have', () => {
  const r1 = runId(1, 'one');
  const flows = [{ chatId: 'chat', title: 'Main', routes: [
    route('cached', 1, { status: 'waiting', restored: true }), route('absent', 2, { restored: true, runtimeCheck: 'absent', checkedAt: at(9) }),
    route('routing-error', 3, { status: 'failed', explanation: 'router unavailable' }), route('recovered', 4, { restored: true }), route('stale-run', 5)
  ], outputs: [output(run(r1, ['recovered'], 'needs-human-decision', { settled: true, recovered: true }), { restored: true }),
    output(run(runId(5, 'five'), ['stale-run'], 'running'), { restored: true })] }];
  const result = byMessage(trackRequests({ flows, stalls: new Set(['absent']) }));
  assert.deepEqual([result.cached.stage, result.cached.reason, result.cached.next, result.cached.evidence], ['unconfirmed', 'insufficient-evidence', 'unknown', 'none']);
  assert.deepEqual([result.absent.stage, result.absent.reason, result.absent.next, result.absent.stalled], ['not-started', 'no-run-recorded', 'user', false],
    'Nothing will start it by itself, so it is the Human\'s turn, not a stall');
  assert.deepEqual([result['routing-error'].stage, result['routing-error'].detail], ['failed', 'router unavailable']);
  assert.deepEqual([result.recovered.stage, result.recovered.evidence], ['needs-human-decision', 'recovered']);
  assert.deepEqual([result['stale-run'].stage, result['stale-run'].reason], ['unconfirmed', 'insufficient-evidence'], 'A cached running observation is not claimed as running');
});

test('the store recovers message links, records absence and confirmation, and keeps them across a restart', () => {
  let store = new MessageFlowStore();
  store.record('chat', 'Main', { route: route('m1', 1) });
  store.record('chat', 'Main', { route: route('m2', 2) });
  store.record('chat', 'Main', { route: route('routing', 3, { status: 'running' }) });
  store.record('chat', 'Main', { output: output(run(runId(4, 'live'), ['m3'], 'running')) });
  assert.deepEqual(store.unlinked(), [], 'An open chat still reports its own messages');
  const reopened = new MessageFlowStore(store.snapshot());
  assert.deepEqual(reopened.unlinked().map(item => item.messageId), ['m1', 'm2', 'routing']);
  store = reopened;
  assert.equal(store.link('chat', 'm1', { agentId: 'main-a-c1', runId: runId(1, 'found'), status: 'needs-human-decision' }), true);
  assert.equal(store.link('chat', 'm1', { agentId: 'main-a-c1', runId: runId(1, 'other'), status: 'completed' }), false, 'An existing link is never replaced');
  assert.equal(store.markAbsent('chat', 'm2'), true);
  assert.equal(store.markAbsent('chat', 'routing'), true);
  assert.deepEqual(store.unlinked(), []);
  assert.equal(store.acknowledge('chat', 'unknown-message'), false);
  const restored = new MessageFlowStore(store.snapshot());
  const result = byMessage(trackRequests({ flows: restored.snapshot() }));
  assert.deepEqual([result.m1.stage, result.m1.agentId, result.m1.evidence], ['needs-human-decision', 'main-a-c1', 'recovered']);
  assert.deepEqual([result.m2.stage, result.m2.reason], ['not-started', 'no-run-recorded']);
  assert.equal(result.m3.stage, 'unconfirmed', 'A run observed before the restart is unconfirmed until the runtime is read');
  restored.settle('main-a', runId(4, 'live'), 'completed');
  assert.equal(restored.acknowledge('chat', 'm3'), true);
  assert.equal(restored.acknowledge('chat', 'm3'), false, 'Confirmation is idempotent');
  assert.equal(byMessage(trackRequests({ flows: new MessageFlowStore(restored.snapshot()).snapshot() })).m3.stage, 'completed');
});

test('a report run found in the runtime settles the request it continues, once', () => {
  const r1 = runId(1, 'one'), r9 = runId(9, 'report');
  const entries = [{ id: 'wf', mainAgentId: 'main-a', status: 'completed', tasks: [task('impl', r1, 'completed', 8)] }];
  for (const history of [false, true]) {
    const store = new MessageFlowStore();
    store.record('chat', 'Main', { route: route('build', 1) });
    store.record('chat', 'Main', { output: output(run(r1, ['build'], 'completed')) });
    // The conversation history restores the report with neither its text nor a message reference.
    if (history) store.record('chat', 'Main', { output: output(run(r9, [], 'completed', { request: 'Displayed report text' })) });
    assert.equal(trackRequests({ flows: store.snapshot(), entries })[0].reason, 'awaiting-report');
    assert.equal(store.linkReport('chat', { agentId: 'main-a', runId: r9, status: 'completed' }, { agentId: 'main-a', runId: r1 }), true);
    assert.equal(store.linkReport('chat', { agentId: 'main-a', runId: r9, status: 'completed' }, { agentId: 'main-a', runId: r1 }), false, 'A linked report is not added twice');
    const tracked = trackRequests({ flows: new MessageFlowStore(store.snapshot()).snapshot(), entries });
    assert.equal(tracked.length, 1, 'A report is not a Human request');
    assert.deepEqual([tracked[0].stage, tracked[0].reason], ['result-check', 'result-reported'], history ? 'restored' : 'missing');
  }
});

test('run IDs order runs by their creation time', () => {
  assert.equal(runStartedAt('run-20261019T135155339099Z-ef9ebfaa'), Date.UTC(2026, 9, 19, 13, 51, 55, 339));
  assert.equal(runStartedAt('dispatch-x'), undefined);
});

test('interview and planning requests are pre-start phases until work is delegated, never approvals', () => {
  const r1 = runId(1, 'one'), r2 = runId(2, 'two'), r3 = runId(3, 'three');
  const flows = [{ chatId: 'chat', title: 'Main', routes: [route('interview', 1, { businessMode: 'interview' }), route('plan', 2, { businessMode: 'planning' }),
    route('plan-run', 3), route('later', 4, { businessMode: 'interview' })],
  outputs: [output(run(r1, ['interview'], 'needs-human-decision', { text: 'Shall we start the interview?' })), output(run(r2, ['plan'], 'running')),
    output(run(r3, ['plan-run'], 'planning'))] }];
  let result = byMessage(trackRequests({ flows }));
  assert.deepEqual([result.interview.stage, result.interview.next, result.interview.reason, result.interview.decision.runId], ['interviewing', 'user', 'interview-answer', r1]);
  assert.deepEqual([result.plan.stage, result.plan.next, result.plan.reason], ['planning', 'conductor', 'planning-organizing']);
  assert.deepEqual([result['plan-run'].stage, result['plan-run'].reason], ['planning', 'planning-run'], 'The runtime planning state is planning');
  assert.deepEqual([result.later.stage, result.later.next], ['not-started', 'conductor'], 'An interview message that has not started is not started');
  // Delegated work ends the pre-start phase: the request follows its work.
  const entries = [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [task('impl', r1, 'running')] }];
  const delegated = [{ ...flows[0], outputs: [output(run(r1, ['interview'], 'completed')), ...flows[0].outputs.slice(1)] }];
  assert.equal(byMessage(trackRequests({ flows: delegated, entries })).interview.stage, 'waiting-internal');
  // The Human can close an interview that waits on them; that is not an approval and starts nothing.
  result = byMessage(trackRequests({ flows: [{ ...flows[0], acknowledged: { interview: at(9) } }] }));
  assert.equal(result.interview.stage, 'completed');
});

test('a task whose loop stopped at runtime-error no longer waits for a performer', () => {
  // Observed 2026-10-29: the query kept a "수행 중" spinner while its loop had stopped with the task still `running`.
  const r2 = runId(2, 'two');
  const flows = [{ chatId: 'chat', title: 'Main', routes: [route('build', 2)], outputs: [output(run(r2, ['build'], 'completed'))] }];
  const stopped = [{ id: 'wf', mainAgentId: 'main-a', status: 'runtime-error', updatedAt: at(9), tasks: [task('impl', r2, 'running', 9)] }];
  const tracked = trackRequests({ flows, entries: stopped })[0];
  assert.notEqual(tracked.reason, 'performer-queued');
  assert.notEqual(tracked.reason, 'performer-running');
  assert.deepEqual([tracked.stage, tracked.next], ['waiting-internal', 'conductor'], 'The stop is reported to the conductor like any ended task');
});

test('a recovery attempt during the report turn does not reopen a stopped task', () => {
  // Observed 2026-11-07 (worker-crash): the worker run failed at 3, the report started at 10 and tried to heal the loop,
  // which moved the stopped loop's updatedAt to 11. The run's own end dates the task, so the report settles the request.
  const r2 = runId(2, 'two'), r10 = runId(10, 'report');
  const report = route('report', 10, { request: '[Engine workflow result — not a new Human request]\n' + JSON.stringify({ parentAgentId: 'main-a', parentRunId: r2 }) });
  const flows = [{ chatId: 'chat', title: 'Main', routes: [route('build', 2), report],
    outputs: [output(run(r2, ['build'], 'completed')), output(run(r10, ['report'], 'completed'))] }];
  const healed = [{ id: 'wf', mainAgentId: 'main-a', status: 'runtime-error', updatedAt: at(11), tasks: [task('impl', r2, 'failed', 3)] }];
  const tracked = byMessage(trackRequests({ flows, entries: healed })).build;
  assert.deepEqual([tracked.stage, tracked.reason], ['result-check', 'result-reported']);
});

// Observed 2026-11-15 (A04, "분배자 제대로 하는지 로그로 기록해고 사후 분석 할 수 있게 해줘"): the work run finished at
// 09:11:17.936, the engine started the report at 09:11:25.900, and the worker's exit bookkeeping (pending lessons,
// heartbeat) rewrote the run state at 09:11:37.971. The rewrite dated the task's end after the report start, so the
// reported request stayed "보고 대기" for good. The runtime records below are copied from that case.
const A04 = {
  conductor: 'main-0775bfe4-fca2-43cd-8c7c-ac8725c06554-c3', request: 'run-20261115T085915942578Z-2770c787',
  report: 'run-20261115T091125900797Z-ccca6306', work: 'run-20261115T090013052024Z-c8b9cfa7', worker: 'work-a04-routing-log-20261115'
};
const a04Text = '분배자 제대로 하는지 로그로 기록해고 사후 분석 할 수 있게 해줘';
const a04Marker = '[Engine workflow result — not a new Human request]\n' + JSON.stringify({ completion: { work: 'completed' }, parentAgentId: A04.conductor, parentRunId: A04.request });
const a04Run = (id, request, messageIds, status = 'completed') => ({ agentId: A04.conductor, runId: id, request, messageIds, status, text: '', final: true, conflicts: [] });
const a04Entries = (updatedAt = '2026-11-15T09:11:37.971206Z') => [{ id: 'brief-fe87236b58d0', mainAgentId: A04.conductor, status: 'completed', updatedAt: '2026-11-15T09:11:19.647550Z',
  tasks: [{ id: 'task-fe87236b58d0', title: 'routing log', workStatus: 'completed', verificationStatus: 'pending', runs: [{ role: 'work', agentId: A04.worker, runId: A04.work,
    parentRunId: A04.request, status: 'completed', acceptedAt: '2026-11-15T09:00:13.055731Z', startedAt: '2026-11-15T09:00:15.032153Z',
    finishedAt: '2026-11-15T09:11:17.936370Z', updatedAt }] }] }];
const a04Store = withReport => {
  const store = new MessageFlowStore();
  store.record('chat-a04', '지휘자', { route: { messageId: 'msg-a04', producer: 'chat', revision: 1, observedAt: '2026-11-15T08:59:15.000Z', status: 'completed', agentId: A04.conductor, request: a04Text } });
  store.record('chat-a04', '지휘자', { output: output(a04Run(A04.request, a04Text, ['msg-a04'])) });
  // The chat records an engine report without a message reference.
  if (withReport) store.record('chat-a04', '지휘자', { output: output(a04Run(A04.report, a04Marker, [])) });
  return store;
};

test('a report that started before the finished work run state was rewritten still reports the request', () => {
  const tracked = trackRequests({ flows: a04Store(true).snapshot(), entries: a04Entries() });
  assert.equal(tracked.length, 1, 'The engine report is not a Human request');
  assert.deepEqual([tracked[0].stage, tracked[0].reason, tracked[0].next], ['result-check', 'result-reported', 'user']);
  assert.deepEqual(tracked[0].runs.map(run => [run.runId, run.kind]), [[A04.request, 'conductor'], [A04.report, 'report'], [A04.work, 'work']]);
});

test('a missing report keeps the request waiting, and the runtime report found by its parent run settles it', () => {
  // No report anywhere: the finished work waits for the conductor's report, however late its state was rewritten.
  for (const updatedAt of ['2026-11-15T09:11:17.936370Z', '2026-11-15T09:11:37.971206Z']) {
    const waiting = trackRequests({ flows: a04Store(false).snapshot(), entries: a04Entries(updatedAt) })[0];
    assert.deepEqual([waiting.stage, waiting.reason, waiting.next], ['waiting-internal', 'awaiting-report', 'conductor']);
  }
  // A report that started before the work finished does not report it.
  const early = 'run-20261115T091000000000Z-earlyrep';
  const before = a04Store(false);
  before.record('chat-a04', '지휘자', { output: output(a04Run(early, a04Marker, [])) });
  assert.equal(trackRequests({ flows: before.snapshot(), entries: a04Entries() })[0].reason, 'awaiting-report');
  // The flow record lost the report: the runtime lookup by parent run links the completed report and settles the request.
  const store = a04Store(false);
  assert.equal(store.linkReport('chat-a04', { agentId: A04.conductor, runId: A04.report, status: 'completed' }, { agentId: A04.conductor, runId: A04.request }), true);
  const settled = trackRequests({ flows: new MessageFlowStore(store.snapshot()).snapshot(), entries: a04Entries() })[0];
  assert.deepEqual([settled.stage, settled.reason], ['result-check', 'result-reported']);
});

test('the conductor screen settles a request whose flow record lost the report, from the runtime report of its run', async () => {
  const compiled = await bundle({ entryPoints: ['src/infrastructure/vscode/windows/control-center-window.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'vscode' ? {} : require(name), console, process, Buffer, setTimeout, clearTimeout });
  const host = new module.exports.ControlCenterWindows({ localResourceRoots: [], render: async () => '' }, async () => [], async () => {});
  host.flowHost.flows.set('/project', new MessageFlowStore(a04Store(false).snapshot()));
  host.flowHost.requestEntries.set('/project', { readAt: Date.now(), entries: a04Entries() });
  assert.equal(host.trackedRequests('/project')[0].reason, 'awaiting-report');
  const asked = [];
  host.team = { async runStatus() { return 'completed'; },
    async reportRuns(_root, conductor, parents) { asked.push([conductor, ...parents]); return { [A04.request]: { agentId: A04.conductor, runId: A04.report } }; } };
  await host.flowHost.settleFlows('/project', { ready: true, closed: false, panel: { webview: { postMessage: () => Promise.resolve(true) } } }, true);
  assert.deepEqual(asked, [['main-0775bfe4-fca2-43cd-8c7c-ac8725c06554', A04.request]], 'The conductor is asked by the run that delegated the work');
  const tracked = host.trackedRequests('/project')[0];
  assert.deepEqual([tracked.stage, tracked.reason], ['result-check', 'result-reported']);
  host.dispose?.();
});
