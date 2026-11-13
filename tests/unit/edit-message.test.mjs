import assert from 'node:assert/strict';
import test from 'node:test';
import { readChatSource, runChatInNewContext } from '../support/chat-source.mjs';
import { importTypeScript } from '../support/import-typescript.mjs';

const source = await readChatSource();
const send = source.slice(source.indexOf('  function sendEditedMessage('), source.indexOf('  function openMessageEditor('));

test('editing targets the original session and run, retains attachments, and leaves the original visible until acknowledgement', () => {
  const original = { id: 'old', type: 'user', text: 'BANANA', agentId: 'main-other', runId: 'run-2', attachments: [{ id: 'a', kind: 'file', name: 'a.txt', uri: 'file:///a.txt', previewUri: 'private' }] };
  const sent = [];
  const context = { original, state: { role: 'main', runtimeAvailable: true, agentId: 'main-primary', timeline: [original], pendingRequests: [], messageRoutes: {} },
    conversationClearing: false, secureMessage: () => false, createId: () => 'edit-1', persist() {}, renderAll() {}, vscode: { postMessage: value => sent.push(value) } };
  runChatInNewContext(send + ';sendEditedMessage(original, "DATE");sendEditedMessage(original, "DATE");', context);
  assert.equal(sent.length, 1, 'A duplicate click cannot queue another edit');
  assert.equal(sent[0].execution.sessionTarget, 'main-other');
  assert.equal(sent[0].execution.editRunId, 'run-2');
  assert.equal(sent[0].text, 'DATE');
  assert.equal(sent[0].attachments[0].uri, 'file:///a.txt');
  assert.equal(sent[0].attachments[0].previewUri, undefined);
  assert.equal(context.state.timeline[0].text, 'BANANA');
});

test('edit protocol requires a valid original session and forbids Goal or new-session combinations', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const message = { type: 'chat.send', id: 'edit-1', text: 'DATE', attachments: [], execution: { taskMode: 'direct', fast: false, goal: false, sessionTarget: 'main-one', editRunId: 'run-2' } };
  assert.deepEqual(parseClientMessage(message), message);
  for (const change of [{ sessionTarget: undefined }, { editRunId: '../run' }, { newSession: true }, { goal: true }, { docsAudit: true }]) {
    assert.equal(parseClientMessage({ ...message, execution: { ...message.execution, ...change } }), undefined);
  }
});

test('rewind acknowledgement removes only undone turns, including grouped answers', () => {
  const body = source.slice(source.indexOf('      case "conversation.edited":'), source.indexOf('      case "notes.draft.accepted":'));
  const context = { message: { agentId: 'main-one', conversationId: 'conversation-new', undoneRuns: ['run-2', 'run-3'] },
    state: { agentId: 'main-one', timeline: [
      { id: 'first', type: 'user', runId: 'run-1', text: 'APPLE' },
      { id: 'second', type: 'user', submission: { runId: 'run-2' }, text: 'BANANA' },
      { id: 'third', type: 'assistant', runId: 'run-3', text: 'CHERRY' },
      { id: 'group', type: 'assistant', presentation: { runs: [{ runId: 'run-1', text: 'keep' }, { runId: 'run-2', text: 'remove' }] } }
    ] }, renderAll() {}, persist() {} };
  runChatInNewContext('switch ("conversation.edited") {' + body + '}', context);
  assert.deepEqual(Array.from(context.state.timeline, item => item.id), ['first', 'group']);
  assert.equal(context.state.timeline[1].text, 'keep');
  assert.equal(context.state.conversationId, 'conversation-new');
});

test('controller refuses an edit while busy and clears stale context only after a successful rewind', async () => {
  const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
  const calls = [];
  const result = { conversationId: 'conversation-new', startedAt: '2026-11-12T00:00:00Z', undoneRuns: ['run-2'] };
  const controller = new ChatSessionController({ rewindConversation: async (...args) => { calls.push(args); return result; } }, {}, 'main-one');
  controller.busy = true;
  await assert.rejects(controller.rewindConversation('main-one', 'run-2', 'edit-1'));
  assert.equal(calls.length, 0);
  controller.busy = false;
  controller.recentTurns.push({ role: 'human', text: 'old future' });
  assert.deepEqual(await controller.rewindConversation('main-one', 'run-2', 'edit-1'), result);
  assert.deepEqual(calls, [['main-one', 'run-2', 'edit-1']]);
  assert.equal(controller.recentTurns.length, 0);
  assert.equal(controller.conversationResetInFlight, undefined);
});
