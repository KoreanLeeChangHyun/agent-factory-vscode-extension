import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');

test('message flow keeps conversation ownership, canonical output groups and cached observation provenance', () => {
  const store = new MessageFlowStore();
  const route = { messageId: 'm', producer: 'p', revision: 2, status: 'completed', request: 'question', agentId: 'a' };
  store.record('chat', 'Title', { route });
  store.record('chat', 'Title', { route: { ...route, revision: 1, status: 'running' } });
  const output = id => ({ id, producer: 'p', revision: 1, runs: [{ runId: id, final: true, status: 'completed', text: id }] });
  store.record('chat', 'Title', { output: output('a') });
  store.record('chat', 'Title', { output: output('b') });
  store.record('other', 'Other', { route });
  store.record('chat', 'Title', { output: { ...output('b'), revision: 2, runs: [...output('b').runs, ...output('a').runs] } });
  assert.equal(store.snapshot()[0].routes[0].status, 'completed');
  assert.equal(store.snapshot()[0].outputs.length, 1);
  assert.equal(store.snapshot().length, 2);
  const restored = new MessageFlowStore(store.snapshot());
  assert.equal(restored.snapshot()[0].outputs[0].restored, true);
  restored.record('chat', 'Title', { route });
  assert.equal(restored.snapshot()[0].routes[0].restored, undefined);
  assert.equal(restored.snapshot()[1].routes[0].restored, true);
});

test('flow navigation accepts message identity and cannot carry unrelated task or notes mutations', () => {
  assert.deepEqual(parseClientMessage({ type: 'control.center.open', view: 'flow', messageId: 'id' }),
    { type: 'control.center.open', view: 'flow', messageId: 'id' });
  for (const extra of [{ draft: {} }, { workflowId: 'workflow' }, { taskId: 'task' }, { messageId: '' }]) {
    assert.equal(parseClientMessage({ type: 'control.center.open', view: 'flow', ...extra }), undefined);
  }
});
