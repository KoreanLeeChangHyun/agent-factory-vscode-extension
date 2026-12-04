import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Human 2026-11-15, message fcda0521: a conductor chat resets one owner's conversation at a time, never every owner's.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { ChatOutbox } = await importTypeScript('src/modules/chat-queue/outbox.ts');
const { restoreChatState } = await importTypeScript('src/modules/chat/chat-state.ts');

const lane = (agentId, change = {}) => ({ agentId, created: true, busy: false, cancelRequested: false, followUps: [], ...change });

function conductor() {
  const calls = [];
  const runtime = new Proxy({
    async resetConversation(agentId) { calls.push(['reset', agentId]); return { conversationId: `conversation-${agentId}-new`, startedAt: '2026-11-15T00:00:00Z' }; },
    async cancel(agentId, runId) { calls.push(['cancel', agentId, runId]); }
  }, { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4, conductorChat: true });
  controller.restoreTopics = async () => {};
  controller.lanes.push(lane('main-chat-c1'), lane('main-chat-c2'));
  controller.topics.set('main-chat', [{ role: 'user', text: '로그인 화면', runId: 'run-1' }]);
  controller.topics.set('main-chat-c1', [{ role: 'user', text: '작업 탭 정리', runId: 'run-2' }]);
  controller.topics.set('main-chat-c2', [{ role: 'user', text: '문서 갱신', runId: 'run-3' }]);
  controller.recentTurns.push({ role: 'human', text: '작업 탭 정리' });
  return { controller, calls };
}

test('resetting one owner starts only that owner on a new conversation and forgets only its topic', async () => {
  const { controller, calls } = conductor();
  const reset = await controller.resetSession('main-chat-c1');
  assert.equal(reset.conversationId, 'conversation-main-chat-c1-new');
  assert.deepEqual(calls, [['reset', 'main-chat-c1']], 'Neither the primary session nor another owner is reset');
  assert.equal(controller.topics.has('main-chat-c1'), false, 'The router no longer binds new topics to its old one');
  assert.equal(controller.topics.get('main-chat').length, 1);
  assert.equal(controller.topics.get('main-chat-c2').length, 1);
  assert.equal(controller.recentTurns.length, 1, "The chat's recent turns are not one owner's memory");
  assert.deepEqual(controller.lanes.map(value => value.agentId), ['main-chat-c1', 'main-chat-c2'], 'Every owner keeps its session');
});

test("resetting the chat's primary session resets only it", async () => {
  const { controller, calls } = conductor();
  const reset = await controller.resetSession('main-chat');
  assert.equal(reset.conversationId, 'conversation-main-chat-new');
  assert.deepEqual(calls, [['reset', 'main-chat']], 'No owner session is reset with the primary one');
  assert.equal(controller.topics.has('main-chat'), false);
  assert.equal(controller.topics.get('main-chat-c1').length, 1);
  assert.equal(controller.topics.get('main-chat-c2').length, 1);
});

test('an owner that never ran has no conversation to reset; an unknown session is refused', async () => {
  const { controller, calls } = conductor();
  controller.lanes.push(lane('main-chat-c3', { created: false }));
  assert.equal(await controller.resetSession('main-chat-c3'), undefined);
  assert.deepEqual(calls, []);
  await assert.rejects(controller.resetSession('other-chat-c1'));
  assert.deepEqual(calls, []);
});

test('a working owner is reset only after its turn ends and takes no new turn meanwhile', async () => {
  const { controller, calls } = conductor();
  const working = controller.lanes[0];
  working.busy = true; working.runId = 'run-9';
  assert.equal(controller.sessionRunning('main-chat-c1'), true);
  const resetting = controller.resetSession('main-chat-c1');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(calls, [], 'The conversation is not replaced under a running turn');
  working.busy = false; working.runId = undefined;
  assert.equal(controller.sessionFree('main-chat-c1'), false, 'A session being reset takes no message');
  assert.equal(controller.routingState().owners.find(owner => owner.agentId === 'main-chat-c1').busy, true, 'The plugin\'s routing learns the owner takes no message now');
  controller.emitRunning(false);
  await resetting;
  assert.deepEqual(calls, [['reset', 'main-chat-c1']]);
  assert.equal(controller.sessionFree('main-chat-c1'), true, 'After the reset the owner takes messages again');
});

test("the primary session's running turn counts and stops on its own", async () => {
  const { controller, calls } = conductor();
  assert.equal(controller.sessionRunning('main-chat'), false);
  controller.busy = true; controller.currentRunId = 'run-7'; controller.currentRunAgentId = 'main-chat';
  controller.lanes[1].busy = true; controller.lanes[1].runId = 'run-8';
  assert.equal(controller.sessionRunning('main-chat'), true);
  await controller.stopSession('main-chat');
  assert.deepEqual(calls, [['cancel', 'main-chat', 'run-7']], 'Stopping the primary session leaves other owners running');
});

test('the owner window asks to reset one owner; malformed identities are refused', () => {
  assert.deepEqual(parseClientMessage({ type: 'work.session.reset', chatId: 'chat-1', agentId: 'main-chat-c1' }),
    { type: 'work.session.reset', chatId: 'chat-1', agentId: 'main-chat-c1' });
  assert.deepEqual(parseClientMessage({ type: 'session.reset', agentId: 'main-chat' }), { type: 'session.reset', agentId: 'main-chat' });
  for (const bad of [{ chatId: 'chat-1' }, { chatId: 'chat-1', agentId: '../x' }, { chatId: '', agentId: 'main-chat' }, { chatId: 'chat/1', agentId: 'main-chat' }, { chatId: 'chat-1', agentId: 7 }]) {
    assert.equal(parseClientMessage({ type: 'work.session.reset', ...bad }), undefined, JSON.stringify(bad));
  }
  assert.equal(parseClientMessage({ type: 'session.reset' }), undefined);
  assert.equal(parseClientMessage({ type: 'session.reset', agentId: 'a b' }), undefined);
});

test("the chat's waiting inputs follow the primary session's new conversation", async () => {
  const values = new Map();
  const disk = { get: (key, fallback) => structuredClone(values.get(key) ?? fallback), async update(key, value) { values.set(key, structuredClone(value)); } };
  const outbox = new ChatOutbox(disk, 'panel');
  const request = id => ({ type: 'chat.send', id, text: id, attachments: [], execution: { taskMode: 'direct', fast: false, goal: false } });
  await outbox.enqueue(request('a'), 'workspace-write', true, { agentId: 'main-chat', conversationId: 'conversation-old' });
  await outbox.enqueue(request('b'), 'workspace-write', true, { agentId: 'main-chat', conversationId: 'conversation-other' });
  await outbox.rescope('conversation-old', 'conversation-new');
  assert.deepEqual(outbox.get('a').scope, { agentId: 'main-chat', conversationId: 'conversation-new' });
  assert.deepEqual(outbox.get('b').scope, { agentId: 'main-chat', conversationId: 'conversation-other' });
});

test("an owner's earlier conversations stay readable in the chat after a restart", () => {
  const restored = restoreChatState({ panelId: 'panel', title: '지휘자', agentId: 'main-chat', conversationId: 'conversation-new',
    sessionConversations: { 'main-chat': ['conversation-old', 'conversation-old', '../x'], 'main-chat-c1': ['conversation-c1'], '../bad': ['conversation-x'], 'main-chat-c2': 'conversation-y' } });
  assert.deepEqual(restored.sessionConversations, { 'main-chat': ['conversation-old'], 'main-chat-c1': ['conversation-c1'] });
});

test('a conductor chat refuses the whole-chat reset an older screen may still send', () => {
  // The chat's message switch moved from the chat panel manager to messages.ts (unit 30 lane 3).
  const source = readFileSync(new URL('../../src/infrastructure/vscode/chat/panels/messages.ts', import.meta.url), 'utf8');
  const clear = source.slice(source.indexOf('      case "conversation.clear": {'), source.indexOf('      case "models.request":'));
  assert.ok(clear.indexOf('this.host.conductors.flowSessionRole(managed.state) === "conductor"') >= 0 &&
    clear.indexOf('this.host.conductors.flowSessionRole(managed.state) === "conductor"') < clear.indexOf('this.host.sessions.transitionConversation(managed)'), clear);
});
