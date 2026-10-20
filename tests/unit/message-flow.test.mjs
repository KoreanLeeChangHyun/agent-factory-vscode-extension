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

test('a closed chat run is settled only by its recorded end state, and a later chat answer still replaces it', () => {
  const store = new MessageFlowStore();
  const output = (runs, revision = 1) => ({ id: 'output-r', producer: 'chat', revision, runs });
  const running = { agentId: 'work-a', runId: 'r', request: '', messageIds: [], status: 'running', text: '', final: false, conflicts: [] };
  const done = { ...running, runId: 'done', status: 'completed', text: 'Answer', final: true };
  store.record('chat', 'Work agent', { output: output([running, done]) });
  assert.deepEqual(store.unfinished(), [{ agentId: 'work-a', runId: 'r' }], 'Final runs are never read again');
  for (const status of ['running', 'queued', 'unknown', '']) assert.equal(store.settle('work-a', 'r', status), false, status + ' does not settle');
  assert.equal(store.settle('other', 'r', 'completed'), false, 'Another agent with the same run name is not this run');
  assert.equal(store.snapshot()[0].outputs[0].runs[0].status, 'running');
  assert.equal(store.settle('work-a', 'r', 'completed'), true);
  const settled = store.snapshot()[0].outputs[0];
  assert.deepEqual([settled.runs[0].status, settled.runs[0].settled, settled.runs[0].final, { ...settled.runs[1], endedAt: undefined }], ['completed', true, false, { ...done, endedAt: undefined }]);
  assert.ok(settled.runs[0].endedAt && settled.runs[1].endedAt, 'The store keeps when it first saw each run end');
  assert.equal(settled.revision, 2);
  assert.notEqual(settled.producer, 'chat', 'The runtime record is a different observer than the chat');
  assert.deepEqual(store.unfinished(), []);
  assert.equal(store.settle('work-a', 'r', 'failed'), false, 'A settled run is not settled again');
  store.record('chat', 'Work agent', { output: output([{ ...running, status: 'completed', text: 'Full answer', final: true }, done], 2) });
  assert.equal(store.snapshot()[0].outputs[0].runs[0].text, 'Full answer', 'The chat answer replaces the status-only record');

  for (const status of ['failed', 'cancelled', 'needs-human-decision']) {
    const other = new MessageFlowStore([{ chatId: 'c', title: 't', routes: [], outputs: [output([running])] }]);
    assert.equal(other.snapshot()[0].outputs[0].restored, true);
    assert.equal(other.settle('work-a', 'r', status), true);
    const value = other.snapshot()[0].outputs[0];
    assert.equal(value.runs[0].status, status, status + ' is kept as itself, never as completed');
    assert.equal(value.restored, undefined, 'A cached output whose runs all have a recorded end is current again');
  }
});
