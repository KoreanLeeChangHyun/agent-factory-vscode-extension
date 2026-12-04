import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Human 2026-11-16, message cc65f550: each owner's conversation can be compacted now, next to its reset.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');

const lane = (agentId, change = {}) => ({ agentId, created: true, busy: false, cancelRequested: false, followUps: [], ...change });

function conductor(compactConversation) {
  const calls = [];
  const runtime = new Proxy({
    compactConversation: compactConversation ?? (async agentId => {
      calls.push(['compact', agentId]);
      return { status: 'compacted', before: { usedTokens: 180000, contextWindowTokens: 258000 }, after: { usedTokens: 42000, contextWindowTokens: 258000 } };
    }),
    async resetConversation(agentId) { calls.push(['reset', agentId]); return { conversationId: 'conversation-new', startedAt: '2026-11-16T00:00:00Z' }; },
    async cancel(agentId, runId) { calls.push(['cancel', agentId, runId]); }
  }, { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4, conductorChat: true });
  controller.restoreTopics = async () => {};
  controller.lanes.push(lane('main-chat-c1'), lane('main-chat-c2'));
  controller.topics.set('main-chat-c1', [{ role: 'user', text: '작업 탭 정리', runId: 'run-2' }]);
  return { controller, calls };
}

test('compacting one owner compacts only that owner and keeps its topic and session', async () => {
  const { controller, calls } = conductor();
  const result = await controller.compactSession('main-chat-c1');
  assert.equal(result.status, 'compacted');
  assert.equal(result.after.usedTokens, 42000);
  assert.deepEqual(calls, [['compact', 'main-chat-c1']], 'Neither the primary session nor another owner is compacted, and nothing is reset');
  assert.equal(controller.topics.get('main-chat-c1').length, 1, 'Unlike a reset, the owner keeps its topic');
  assert.deepEqual(controller.lanes.map(value => value.agentId), ['main-chat-c1', 'main-chat-c2']);
  assert.equal(controller.sessionFree('main-chat-c1'), true);
});

test("the chat's primary session compacts alone", async () => {
  const { controller, calls } = conductor();
  await controller.compactSession('main-chat');
  assert.deepEqual(calls, [['compact', 'main-chat']]);
});

test('a working owner is not compacted and nothing is stopped for it', async () => {
  const { controller, calls } = conductor();
  controller.lanes[0].busy = true; controller.lanes[0].runId = 'run-9';
  await assert.rejects(controller.compactSession('main-chat-c1'));
  controller.busy = true; controller.currentRunId = 'run-7';
  await assert.rejects(controller.compactSession('main-chat'));
  assert.deepEqual(calls, [], 'No compaction and no cancellation');
});

test('an owner that never ran has nothing to compact; an unknown session is refused', async () => {
  const { controller, calls } = conductor();
  controller.lanes.push(lane('main-chat-c3', { created: false }));
  assert.equal((await controller.compactSession('main-chat-c3')).status, 'no-conversation');
  await assert.rejects(controller.compactSession('other-chat-c1'));
  assert.deepEqual(calls, []);
});

test('a message for the owner waits while it compacts and starts on the compacted conversation', async () => {
  let finish;
  const order = [];
  const { controller } = conductor(agentId => new Promise(resolve => { order.push(['compact', agentId]); finish = () => resolve({ status: 'compacted' }); }));
  const started = [];
  controller.runOnLane = async (target, item) => { started.push([target.agentId, item.text]); order.push(['start', item.text]); };
  const compacting = controller.compactSession('main-chat-c1');
  assert.equal(controller.sessionCompacting('main-chat-c1'), true);
  assert.equal(controller.sessionFree('main-chat-c1'), false, 'A compacting owner takes no message');
  assert.equal(controller.routingState().owners.find(owner => owner.agentId === 'main-chat-c1').busy, true, 'The plugin\'s routing learns the owner takes no message now');
  await assert.rejects(controller.compactSession('main-chat-c1'), 'A second compaction of the same owner is refused');
  await assert.rejects(controller.resetSession('main-chat-c1'), 'A reset waits for no compaction; it is refused meanwhile');
  controller.lanes[0].followUps.push({ text: '다음 질의', execution: {} });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(started, [], 'The message did not start during the compaction');
  assert.equal(controller.sessionFree('main-chat-c2'), true, 'Another owner keeps taking messages');
  finish();
  await compacting;
  assert.deepEqual(started, [['main-chat-c1', '다음 질의']]);
  assert.deepEqual(order.map(entry => entry[0]), ['compact', 'start']);
  assert.equal(controller.sessionCompacting('main-chat-c1'), false);
});

test('a failed compaction releases the owner', async () => {
  const { controller } = conductor(async () => { throw new Error('compaction_failed'); });
  await assert.rejects(controller.compactSession('main-chat-c1'), /compaction_failed/);
  assert.equal(controller.sessionFree('main-chat-c1'), true);
  assert.equal(controller.sessionCompacting('main-chat-c1'), false);
});

test('the owner window asks to compact one owner; malformed identities are refused', () => {
  assert.deepEqual(parseClientMessage({ type: 'work.session.compact', chatId: 'chat-1', agentId: 'main-chat-c1' }),
    { type: 'work.session.compact', chatId: 'chat-1', agentId: 'main-chat-c1' });
  assert.deepEqual(parseClientMessage({ type: 'session.compact', agentId: 'main-chat' }), { type: 'session.compact', agentId: 'main-chat' });
  for (const bad of [{ chatId: 'chat-1' }, { chatId: 'chat-1', agentId: '../x' }, { chatId: '', agentId: 'main-chat' }, { chatId: 'chat/1', agentId: 'main-chat' }, { chatId: 'chat-1', agentId: 7 }]) {
    assert.equal(parseClientMessage({ type: 'work.session.compact', ...bad }), undefined, JSON.stringify(bad));
  }
  assert.equal(parseClientMessage({ type: 'session.compact' }), undefined);
  assert.equal(parseClientMessage({ type: 'session.compact', agentId: 'a b' }), undefined);
});

test('the host compacts without asking first, unlike a reset', () => {
  // The owner session actions moved from the chat panel manager to modules/owners (unit 30 lane 3).
  const source = readFileSync(new URL('../../src/modules/owners/session-actions.ts', import.meta.url), 'utf8');
  const start = source.indexOf('  private async compactOwnerSession(');
  assert.ok(start > 0);
  const body = source.slice(start, source.indexOf('\n  }\n', start));
  assert.equal(body.includes('showWarningMessage'), false, body);
  assert.ok(body.includes('controller.compactSession(agentId)'));
});
