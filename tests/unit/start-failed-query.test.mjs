import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginRules } from '../support/plugin-routing.mjs';
import { AgentFactoryRunStatus } from '../support/chat-source.mjs';

// Human 2026-11-30 (message 3758e2d1, "@A04 안고치냐"): a query sent to A03 whose provider move failed before any run took
// it stayed in the owner window as "지정한 세션으로 보냈습니다 · 대기 1". A query the chosen session never took has failed:
// it waits nowhere, is not counted as waiting, and a reload, a retry or its removal says so too.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { MessageFlowStore, startFailed } = await importTypeScript('src/modules/chat/message-flow.ts');
const { trackRequests } = await importTypeScript('src/modules/control-center/request-ledger.ts');

const until = async condition => { for (let wait = 0; wait < 400 && !condition(); wait++) await new Promise(resolve => setTimeout(resolve, 5)); };
const MIGRATE_ERROR = 'codex executable was not found';

/** A conductor chat whose A03 (main-chat-c2) runs on Claude while its owner model is a Codex model, as on 2026-11-30. */
function conductor() {
  const calls = [], routes = [], errors = [];
  let migrate = async () => { throw new Error(MIGRATE_ERROR); };
  const runtime = new Proxy({
    async send(agentId, text) { calls.push(['send', agentId, text.split('\n')[0]]); return { agentId, runId: `run-${agentId}-${calls.length}` }; }
  }, { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const events = new Proxy({ onRoute: route => routes.push(route), onError: text => errors.push(text) }, { get: (target, name) => target[name] ?? (() => {}) });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4, conductorChat: true, router: pluginRules(),
    sessionProvider: async () => 'claude', sessionModel: agentId => agentId === 'main-chat-c2' ? { model: 'gpt-6.2-astra' } : undefined,
    migrateSession: (...args) => migrate(...args) });
  controller.restoreTopics = async () => {};
  controller.delegationCapabilities = async () => ({});
  controller.laneContext = async () => '';
  controller.backgroundWorkflowStatus = async () => '';
  controller.pollUntilTerminal = async () => {};
  controller.lanes.push({ agentId: 'main-chat-c2', created: true, busy: false, cancelRequested: false, followUps: [] });
  // Like the real chat, both owners have earlier topics, so the routing step completes with candidates.
  controller.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
  controller.topics.set('main-chat-c2', [{ role: 'user', text: '인터뷰' }]);
  return { controller, calls, routes, errors, migrateWith: next => { migrate = next; } };
}

const latestRoute = (routes, messageId) => routes.filter(route => route.messageId === messageId).at(-1);
/** The flow the host keeps from the controller's routes, as the owner window and the request ledger read it. */
function flowOf(routes, outputs = []) {
  const store = new MessageFlowStore();
  for (const route of routes) store.record('chat', 'A03 작업', { route });
  for (const output of outputs) store.record('chat', 'A03 작업', { output });
  return store;
}

/** The owner window's view model (static/js/control/flow/model.js) over a flow snapshot. */
function viewModel(chats, tracked = []) {
  const context = vm.createContext({ globalThis: undefined, AgentFactoryRunStatus, Date, JSON, Map, Set, Math, Number, String, Array, Object, Boolean, RegExp });
  context.globalThis = context;
  // The flow model reads helper runs through the shared run-state adapter (state-mark.js), loaded before it as on the page.
  vm.runInContext(readFileSync(new URL('../../static/js/shared/components/state-mark.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../../static/js/control/flow/model.js', import.meta.url), 'utf8'), context);
  return { model: context.AgentFactoryConductorFlowModel({ chats, tracked }), status: context.AgentFactoryConductorFlowStatus };
}
const requestNode = (model, messageId) => model.nodes.find(node => node.kind === 'request' && node.messageId === messageId);

test('a pinned query whose provider move fails before any run records a failed session, not a waiting one', async () => {
  const { controller, calls, routes, errors } = conductor();
  void controller.send('인터뷰 답변', [], { taskMode: 'orchestrate', sessionTarget: 'main-chat-c2', messageId: 'm-a03' });
  await until(() => errors.length);
  assert.deepEqual(calls, [], 'No run was started');
  const route = latestRoute(routes, 'm-a03');
  assert.ok(route.explanation, 'The pinned choice keeps its explanation ("지정한 세션으로 보냈습니다.")');
  assert.deepEqual([route.status, route.agentId, route.sessionStatus, route.sessionError],
    ['completed', 'main-chat-c2', undefined, MIGRATE_ERROR], 'The router chose A03; A03 never took it');
  // Unit E11: one start failure record (the queue ledger's code and message) that every screen shows as it is.
  assert.deepEqual(route.startFailure, { code: 'dispatch_failed', message: MIGRATE_ERROR });
  assert.equal(controller.queueLength, 0, 'Nothing waits in the controller');

  const flow = flowOf(routes);
  const [tracked] = trackRequests({ flows: flow.snapshot() });
  assert.deepEqual([tracked.stage, tracked.next, tracked.reason, tracked.detail], ['failed', 'user', 'start-failed', MIGRATE_ERROR]);
  // The owner window without the ledger yet, and with it: failed both ways, and its line tells the error.
  for (const list of [[], [tracked]]) {
    const { model, status } = viewModel(flow.snapshot(), list);
    const node = requestNode(model, 'm-a03');
    assert.equal(status(node), 'failed', 'Not "대기": ' + JSON.stringify(list.length));
    assert.equal(node.detail, MIGRATE_ERROR);
  }
  assert.ok(flow.pending('chat', 'm-a03'), 'The Human may remove it, as any query that ended before running');
});

test('a retry after the failure is a new attempt: it waits normally, then runs, without the old error', async () => {
  const { controller, calls, routes, errors, migrateWith } = conductor();
  void controller.send('인터뷰 답변', [], { taskMode: 'orchestrate', sessionTarget: 'main-chat-c2', messageId: 'm-a03' });
  await until(() => errors.length);
  let release;
  const moved = new Promise(resolve => { release = resolve; });
  migrateWith(async () => { await moved; });
  void controller.send('인터뷰 답변', [], { taskMode: 'orchestrate', sessionTarget: 'main-chat-c2', messageId: 'm-a03' });
  await until(() => latestRoute(routes, 'm-a03').status === 'completed' && !latestRoute(routes, 'm-a03').startFailure);
  const waiting = latestRoute(routes, 'm-a03');
  assert.deepEqual([waiting.sessionStatus, waiting.sessionError, waiting.startFailure], [undefined, undefined, undefined], 'The earlier failure no longer describes it');
  assert.ok(waiting.explanation);
  const [tracked] = trackRequests({ flows: flowOf(routes).snapshot() });
  assert.deepEqual([tracked.stage, tracked.reason], ['not-started', 'queued'], 'While it is being delivered it waits normally');
  assert.equal(flowOf(routes).pending('chat', 'm-a03'), undefined, 'A waiting query is not offered for removal as ended');
  release();
  await until(() => calls.length);
  assert.deepEqual(calls, [['send', 'main-chat-c2', '인터뷰 답변']], 'The retry runs on A03');
});

test('an older saved route of such a failure reloads as failed, also after the runtime confirmed no run', () => {
  // A route saved by an E11 host carries the ledger's record and reloads unchanged.
  const recorded = { messageId: 'm-new', producer: 'chat', revision: 1, observedAt: '2026-12-03T00:00:00.000Z', status: 'completed', agentId: 'main-chat-c2',
    request: '질의', startFailure: { code: 'provider_move_failed', message: MIGRATE_ERROR } };
  assert.deepEqual(new MessageFlowStore([{ chatId: 'chat', title: 'A03', routes: [recorded], outputs: [] }]).snapshot()[0].routes[0].startFailure, recorded.startFailure);
  // Written before sessionStatus "failed" existed: a completed routing with a session error and no run.
  const legacy = { messageId: 'm-old', producer: 'chat', revision: 3, observedAt: '2026-11-30T16:42:55.711Z', status: 'completed', agentId: 'main-chat-c2',
    request: '인터뷰 답변', explanation: '지정한 세션으로 보냈습니다.', sessionStatus: 'unknown', sessionError: MIGRATE_ERROR };
  const store = new MessageFlowStore([{ chatId: 'chat', title: 'A03 작업', routes: [legacy], outputs: [] }]);
  const reloaded = store.snapshot()[0].routes[0];
  assert.equal(reloaded.restored, true);
  assert.equal(startFailed(reloaded), true);
  assert.deepEqual(reloaded.startFailure, { code: 'start_failed', message: MIGRATE_ERROR }, 'Read once as the start failure record');
  let [tracked] = trackRequests({ flows: store.snapshot() });
  assert.deepEqual([tracked.stage, tracked.reason, tracked.detail], ['failed', 'start-failed', MIGRATE_ERROR]);
  assert.equal(store.markAbsent('chat', 'm-old'), true);
  [tracked] = trackRequests({ flows: store.snapshot() });
  assert.deepEqual([tracked.stage, tracked.reason], ['failed', 'start-failed'], 'Not "다시 보내야 시작됩니다" waiting');
  const { model, status } = viewModel(store.snapshot());
  assert.equal(status(requestNode(model, 'm-old')), 'failed');
  // Removing it (the chat's ✕ on the failed message) clears it from the owner window and keeps it removed.
  assert.ok(store.pending('chat', 'm-old'));
  assert.equal(store.dismissPending('chat', 'm-old'), true);
  assert.deepEqual(store.snapshot()[0].routes, []);
  store.record('chat', 'A03 작업', { route: { ...legacy, revision: 4 } });
  assert.deepEqual(store.snapshot()[0].routes, [], 'A stale observation does not bring it back');
});

test('normal waiting, a run, an uncertain error and a cancellation keep their own states', () => {
  const base = { producer: 'chat', revision: 1, observedAt: '2026-11-30T16:00:00.000Z', status: 'completed', agentId: 'main-chat-c2', request: '질의' };
  const routes = [
    { ...base, messageId: 'm-wait' },
    // A primary batch that failed before sending keeps its message for the next batch: it still waits.
    { ...base, messageId: 'm-retained', sessionStatus: 'unknown', sessionError: 'discovery failed' },
    { ...base, messageId: 'm-ran', sessionStatus: 'unknown', sessionError: 'poll lost' },
    { ...base, messageId: 'm-cancel', status: 'cancelled', sessionStatus: 'failed', sessionError: MIGRATE_ERROR }
  ];
  const run = { agentId: 'main-chat-c2', runId: 'run-20261130T160000000000Z-ran', request: '질의', messageIds: ['m-ran'], status: 'running', text: '', final: false, conflicts: [] };
  const flows = [{ chatId: 'chat', title: 'A03 작업', routes, outputs: [{ id: 'o', producer: 'chat', revision: 1, runs: [run] }] }];
  const stages = Object.fromEntries(trackRequests({ flows }).map(item => [item.messageId, [item.stage, item.reason]]));
  assert.deepEqual(stages, { 'm-wait': ['not-started', 'queued'], 'm-retained': ['not-started', 'queued'], 'm-ran': ['running', 'conductor-running'],
    'm-cancel': ['cancelled', 'cancelled'] });
  const { model, status } = viewModel(flows);
  assert.deepEqual(['m-wait', 'm-retained', 'm-ran', 'm-cancel'].map(id => status(requestNode(model, id))), ['waiting', 'waiting', 'running', 'cancelled']);
  const store = new MessageFlowStore();
  for (const route of routes) store.record('chat', 'A03 작업', { route });
  store.record('chat', 'A03 작업', { output: flows[0].outputs[0] });
  assert.deepEqual(['m-wait', 'm-retained', 'm-ran'].map(id => Boolean(store.pending('chat', id))), [false, false, false], 'Only an ended query can be removed');
});
