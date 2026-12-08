import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { withLedger } from '../support/queue-ledger.mjs';

// "Send now" on a waiting message (2026-12-08 interview answer 3): it moves to the front of the queue and the current run
// stops; the stopped run keeps its records and the message leaves first, without a confirmation.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { ChatQueueHost } = await importTypeScript('src/modules/chat-queue/host.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');

const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function events(extra = {}) {
  return { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError() {}, ...extra };
}

/** A session whose first run lasts until it is cancelled; later runs complete at once. */
function session() {
  const stopped = deferred(), sent = [], cancelled = [];
  const runtime = withLedger({
    async activeRun() {},
    async send(agentId, text) { sent.push(text.split('\n')[0]); return { agentId, runId: `run-${sent.length}` }; },
    async updates() { return { cursor: 0, updates: [] }; },
    async status(_agentId, runId) {
      if (runId === 'run-1') { await stopped.promise; return { status: 'cancelled' }; }
      return { status: 'completed' };
    },
    async result(_agentId, runId) { return { status: runId === 'run-1' ? 'cancelled' : 'completed', text: 'done' }; },
    async cancel(agentId, runId) { cancelled.push(runId); stopped.resolve(); }
  });
  const queueSizes = [];
  const controller = new ChatSessionController(runtime, events({ onQueueChanged: size => queueSizes.push(size) }), 'main-existing', { pollIntervalMs: 0 });
  return { controller, runtime, sent, cancelled, queueSizes };
}

test('a promoted waiting message leaves first once the running turn is stopped, ahead of older ones', async () => {
  const { controller, runtime, sent, cancelled } = session();
  const first = controller.send('first', [], { messageId: 'm1' });
  await tick();
  // Different settings: without the promotion "older" would leave first, alone.
  const older = controller.send('older', [], { messageId: 'm2', model: 'a' });
  const chosen = controller.send('chosen', [], { messageId: 'm3', model: 'b' });
  await tick();
  assert.equal(await controller.promoteQueued('m3'), true);
  assert.deepEqual(runtime.queueLedger.items.filter(item => item.status === 'queued').map(item => [item.messageId, item.promoted ?? 0]),
    [['m2', 0], ['m3', 1]], 'the ledger records the promotion');
  await controller.cancel();
  await Promise.all([first, older, chosen]);
  assert.deepEqual(cancelled, ['run-1'], 'the running turn was stopped');
  assert.deepEqual(sent, ['first', 'chosen', 'older']);
  assert.equal(controller.queueLength, 0);
});

test('a message that no longer waits is not promoted', async () => {
  const { controller, runtime } = session();
  const first = controller.send('first', [], { messageId: 'm1' });
  await tick();
  const waiting = controller.send('waiting', [], { messageId: 'm2' });
  await tick();
  assert.equal(await controller.promoteQueued('m1'), false, 'the running message is not in the queue');
  assert.equal(await controller.promoteQueued('missing'), false);
  // A batch already took it in the ledger: the ledger refuses and nothing moves.
  runtime.queueLedger.items.find(item => item.messageId === 'm2').status = 'dispatching';
  assert.equal(await controller.promoteQueued('m2'), false);
  runtime.queueLedger.items.find(item => item.messageId === 'm2').status = 'queued';
  await controller.cancel();
  await Promise.all([first, waiting]);
});

test('queue.sendNow promotes, answers the view and stops the run; a late one stops nothing', async () => {
  const posted = [], calls = [];
  const host = new ChatQueueHost({ post: async (_managed, message) => { posted.push(message); } });
  const controller = {
    running: true,
    async promoteQueued(id) { calls.push(['promote', id]); return id === 'm2'; },
    async cancel() { calls.push(['cancel']); },
    async reconnect() { calls.push(['reconnect']); return true; }
  };
  const managed = { state: { panelId: 'panel' }, controller };
  assert.equal(host.handles({ type: 'queue.sendNow', id: 'm2' }), true);
  await host.handle(managed, { type: 'queue.sendNow', id: 'm2' });
  assert.deepEqual(posted, [{ type: 'chat.sendNow', id: 'm2', sent: true }]);
  assert.deepEqual(calls, [['promote', 'm2'], ['cancel']]);
  posted.length = 0; calls.length = 0;
  await host.handle(managed, { type: 'queue.sendNow', id: 'm9' });
  assert.deepEqual(posted, [{ type: 'chat.sendNow', id: 'm9', sent: false }]);
  assert.deepEqual(calls, [['promote', 'm9']], 'a message a batch already took stops nothing');
  // Nothing runs (the run ended meanwhile): the queue is resumed instead of cancelling.
  controller.running = false; calls.length = 0;
  await host.handle(managed, { type: 'queue.sendNow', id: 'm2' });
  assert.deepEqual(calls, [['promote', 'm2'], ['reconnect']]);
});

test('queue.sendNow is validated before it reaches the host', () => {
  assert.deepEqual(parseClientMessage({ type: 'queue.sendNow', id: 'm1', extra: 1 }), { type: 'queue.sendNow', id: 'm1' });
  assert.equal(parseClientMessage({ type: 'queue.sendNow', id: '' }), undefined);
  assert.equal(parseClientMessage({ type: 'queue.sendNow' }), undefined);
  assert.equal(parseClientMessage({ type: 'queue.sendNow', id: 'x'.repeat(201) }), undefined);
});
