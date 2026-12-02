import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Human 2026-11-17 ("담당자 잘못 지정하는 경우가 있어서 내가 보낸 대화 중지 시키는게 있어야 할것 같은데 담당자별로"): the owner
// window stops one owner's running turn, or cancels one query that has not started, without touching the other owners.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');

const lane = (agentId, change = {}) => ({ agentId, created: true, busy: false, cancelRequested: false, followUps: [], ...change });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function conductor() {
  const calls = [], routes = [], records = [];
  const runtime = new Proxy({
    async cancel(agentId, runId) { calls.push(['cancel', agentId, runId]); },
    async send(agentId, text) { calls.push(['send', agentId, text.split('\n')[0]]); return { agentId, runId: `run-${agentId}-${calls.length}` }; }
  }, { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const events = new Proxy({ onRoute: route => routes.push(route) }, { get: (target, name) => target[name] ?? (() => {}) });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4, conductorChat: true, routingRecord: record => records.push(record) });
  controller.restoreTopics = async () => {};
  // Only the dispatch itself is exercised; capability reads, context and polling are not part of this contract.
  controller.delegationCapabilities = async () => ({});
  controller.laneContext = async () => '';
  controller.backgroundWorkflowStatus = async () => '';
  controller.ensureProvider = async () => {};
  controller.pollUntilTerminal = async () => {};
  return { controller, calls, routes, records };
}

const queued = (text, messageId, resolved) => ({ text, attachments: [], execution: { messageId }, resolve: () => resolved.push(messageId) });

test('stopping one working owner cancels only its run; the other owners keep working', async () => {
  const { controller, calls } = conductor();
  controller.busy = true; controller.currentRunId = 'run-main'; controller.currentRunAgentId = 'main-chat';
  controller.lanes.push(lane('main-chat-c1', { busy: true, runId: 'run-a02' }), lane('main-chat-c2', { busy: true, runId: 'run-a03' }));
  await controller.stopSession('main-chat-c1');
  assert.deepEqual(calls, [['cancel', 'main-chat-c1', 'run-a02']], 'Only A02 is stopped');
  assert.equal(controller.lanes[0].cancelRequested, true);
  assert.equal(controller.lanes[1].cancelRequested, false, 'A03 is not asked to stop');
  assert.equal(controller.sessionRunning('main-chat-c2'), true, 'A03 keeps working');
  assert.equal(controller.sessionRunning('main-chat'), true, 'The primary owner keeps working');
  assert.equal(controller.cancelRequested, false, "The chat's own stop is not raised");
});

test("stopping the chat's primary owner leaves the other owners running", async () => {
  const { controller, calls } = conductor();
  controller.busy = true; controller.currentRunId = 'run-main'; controller.currentRunAgentId = 'main-chat';
  controller.lanes.push(lane('main-chat-c1', { busy: true, runId: 'run-a02' }));
  await controller.stopSession('main-chat');
  assert.deepEqual(calls, [['cancel', 'main-chat', 'run-main']]);
  assert.equal(controller.lanes[0].cancelRequested, false);
  assert.equal(controller.sessionRunning('main-chat-c1'), true);
});

test('an owner that is not working has nothing to stop', async () => {
  const { controller, calls } = conductor();
  controller.lanes.push(lane('main-chat-c1'), lane('main-chat-c2', { busy: true, runId: 'run-a03' }));
  await controller.stopSession('main-chat-c1');
  await controller.stopSession('main-chat');
  assert.deepEqual(calls, []);
});

test('a query cancelled while it waits for its owner never runs, and the next waiting query runs', async () => {
  const { controller, calls, routes, records } = conductor();
  const resolved = [];
  const owner = lane('main-chat-c1', { busy: true, runId: 'run-a02' });
  owner.followUps.push(queued('잘못 보낸 질의', 'm-wrong', resolved), queued('다음 질의', 'm-next', resolved));
  controller.lanes.push(owner);
  assert.equal(controller.queueLength, 2);
  assert.equal(await controller.removeQueued('m-wrong'), true);
  assert.equal(await controller.removeQueued('m-wrong'), false, 'A query is cancelled once');
  assert.deepEqual(resolved, ['m-wrong'], 'The cancelled send settles instead of hanging');
  assert.equal(controller.queueLength, 1);
  assert.equal(routes.at(-1).messageId, 'm-wrong');
  assert.equal(routes.at(-1).status, 'cancelled', 'Its route ends cancelled, so the owner window and the ledger show it cancelled');
  assert.ok(records.some(record => record.event === 'cancelled' && record.messageId === 'm-wrong'));
  // The owner's current turn ends: the next waiting query runs on it, the cancelled one does not.
  owner.busy = false; owner.runId = undefined;
  await controller.runOnLane(owner, queued('현재 질의', 'm-current', resolved));
  for (let index = 0; index < 5; index++) await tick();
  const sent = calls.filter(call => call[0] === 'send').map(call => call[2]);
  assert.deepEqual(sent, ['현재 질의', '다음 질의']);
  assert.ok(!sent.includes('잘못 보낸 질의'));
  assert.equal(controller.queueLength, 0);
});

test('a query waiting for the distributor is cancelled before it is assigned', async () => {
  const { controller, routes } = conductor();
  const resolved = [];
  const abort = new AbortController();
  controller.routedSends.push({ item: queued('분배 대기 질의', 'm-routed', resolved), abort }, { item: queued('남는 질의', 'm-keep', resolved), abort: new AbortController() });
  assert.equal(await controller.removeQueued('m-routed'), true);
  assert.equal(abort.signal.aborted, true);
  assert.deepEqual(resolved, ['m-routed']);
  assert.deepEqual(controller.routedSends.map(value => value.item.execution.messageId), ['m-keep'], 'The other waiting query stays');
  assert.equal(routes.at(-1).status, 'cancelled');
});

for (const stage of ['routed', 'assigned', 'ordinary', 'follow-up']) {
  test(`withdrawing from ${stage} preserves callback order and the remaining queues`, async () => {
    const events = [];
    const controller = new ChatSessionController({}, {
      onRoute: route => events.push([route.status, route.messageId]),
      onQueueChanged: count => events.push(['count', count])
    }, 'main', { conductorChat: true, routingRecord: record => events.push([record.event, record.reason, record.agentId]) });
    const other = lane('other');
    other.followUps.push(queued('untouched', 'other-id', []));
    const owner = lane('owner');
    controller.lanes.push(other, owner);
    const routing = stage === 'routed' || stage === 'assigned';
    const target = stage === 'assigned' ? owner.agentId : undefined;
    const queue = { routed: controller.routedSends, assigned: controller.assignedSends,
      ordinary: controller.queuedSends, 'follow-up': owner.followUps }[stage];
    for (const id of ['first', 'withdraw', 'last']) {
      const item = { text: id, attachments: [], execution: { messageId: id }, resolve: () => events.push(['resolve', id]) };
      const abort = new AbortController();
      abort.signal.addEventListener('abort', () => events.push(['abort', id, controller.queueLength]));
      queue.push(routing ? { item, abort, target } : item);
    }
    assert.equal(await controller.removeQueued('withdraw'), true);
    assert.equal(await controller.removeQueued('withdraw'), false);
    assert.equal(await controller.removeQueued('unknown'), false);
    const routeEvents = [['cancelled', 'withdraw'], ['cancelled', 'removed', target]];
    const resolved = ['resolve', 'withdraw'];
    assert.deepEqual(events, routing
      ? [['abort', 'withdraw', 3], resolved, ...routeEvents, ['count', 3]]
      : [...routeEvents, resolved, ['count', 3]]);
    assert.deepEqual(queue.map(entry => (entry.item ?? entry).execution.messageId), ['first', 'last']);
    assert.deepEqual(other.followUps.map(item => item.execution.messageId), ['other-id']);
  });
}

test('the owner window stop and cancel messages are validated', () => {
  assert.deepEqual(parseClientMessage({ type: 'work.session.stop', chatId: 'chat-main', agentId: 'main-chat-c1', extra: 1 }),
    { type: 'work.session.stop', chatId: 'chat-main', agentId: 'main-chat-c1' });
  assert.equal(parseClientMessage({ type: 'work.session.stop', chatId: 'chat-main' }), undefined);
  assert.equal(parseClientMessage({ type: 'work.session.stop', chatId: '', agentId: 'main-chat' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'work.query.cancel', chatId: 'chat-main', messageId: 'm-1' }),
    { type: 'work.query.cancel', chatId: 'chat-main', messageId: 'm-1' });
  assert.equal(parseClientMessage({ type: 'work.query.cancel', chatId: 'chat-main', messageId: 7 }), undefined);
  assert.equal(parseClientMessage({ type: 'work.query.cancel', messageId: 'm-1' }), undefined);
});
