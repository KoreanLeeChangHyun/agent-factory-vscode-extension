import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { MessageFlowStore, ownerSessions } = await importTypeScript('src/modules/chat/message-flow.ts');

test('session labels persist per exact owner without changing requests, outputs or identities', () => {
  const chat = { chatId: 'chat', title: '담당자', sessionRole: 'owner', routes: [
    { messageId: 'm1', agentId: 'main-a' }, { messageId: 'm2', agentId: 'main-a-c1' }
  ], outputs: [] };
  const store = new MessageFlowStore([chat]);
  assert.equal(store.setSessionLabel('chat', 'main-a', '  화면  '), true);
  assert.equal(store.setSessionLabel('chat', 'main-a-c1', '런타임'), true);
  assert.equal(store.sessionRole('chat', 'main-a'), '화면');
  assert.equal(store.sessionRole('chat', 'main-a-c1'), '런타임');
  assert.equal(store.setSessionLabel('chat', 'other-main', '잘못된 대상'), false);
  assert.equal(store.setSessionLabel('other-chat', 'main-a', '잘못된 채팅'), false);
  assert.equal(store.setSessionLabel('chat', 'main-a', '여러\n줄'), false);
  const restored = new MessageFlowStore(JSON.parse(JSON.stringify(store.snapshot())));
  restored.rename('chat', 'Renamed');
  assert.equal(restored.sessionRole('chat', 'main-a-c1'), '런타임');
  assert.deepEqual(restored.snapshot()[0].routes.map(({ restored, ...route }) => route), chat.routes);
  assert.deepEqual(restored.snapshot()[0].outputs, []);
  assert.equal(restored.setSessionLabel('chat', 'main-a', ''), true);
  assert.equal(restored.sessionRole('chat', 'main-a'), undefined, 'An empty label removes it');
  assert.equal(new MessageFlowStore(restored.snapshot()).sessionRole('chat', 'main-a-c1'), '런타임');
  restored.rename('chat', 'Helper', 'performer');
  assert.equal(restored.setSessionLabel('chat', 'main-a', '보조자 라벨'), false, "a helper's own chat has no owner role");
});

test('owner sessions are numbered S001, … in first-seen order, never reused; archived chats keep the number they had', () => {
  // Saved records keep the words of the removed conductor: `conductor` is an archived chat, `soloist` an owner chat.
  const at = minute => new Date(Date.UTC(2026, 10, 8, 0, minute)).toISOString();
  const route = (messageId, agentId, minute) => ({ messageId, agentId, observedAt: at(minute), producer: 'host', revision: 1, status: 'completed' });
  const store = new MessageFlowStore([
    { chatId: 'late', title: '지휘자', sessionRole: 'conductor', routes: [route('l1', 'main-late', 5)], outputs: [] },
    { chatId: 'early', title: '지휘자', sessionRole: 'conductor', routes: [route('e1', 'main-early', 1), route('e2', 'main-early-c1', 3)], outputs: [], sessionNumbers: { 'main-early': 'A01' } },
    { chatId: 'solo', title: '단독자', sessionRole: 'soloist', routes: [route('s1', 'main-solo', 2)], outputs: [] },
    { chatId: 'work', title: '작업자', sessionRole: 'performer', routes: [route('w1', 'worker', 0)], outputs: [] },
    { chatId: 'unknown', title: '새 채팅', routes: [route('u1', 'main-unknown', 0)], outputs: [] }
  ]);
  assert.deepEqual(['main-early', 'main-early-c1', 'main-late'].map(agentId => store.sessionNumber(agentId === 'main-late' ? 'late' : 'early', agentId)), ['A01', undefined, undefined],
    'An archived chat gets no new number; one it recorded before stays readable');
  assert.equal(store.sessionNumber('solo', 'main-solo'), 'S001');
  assert.equal(store.sessionNumber('work', 'worker'), undefined, 'Performer chats are not addressable sessions');
  assert.equal(store.sessionNumber('unknown', 'main-unknown'), undefined, 'A chat without a known role waits for it');
  store.rename('unknown', '새 채팅', 'owner');
  assert.equal(store.sessionNumber('unknown', 'main-unknown'), 'S002');
  assert.deepEqual(store.snapshot().map(chat => chat.sessionRole), ['archived', 'archived', 'owner', 'performer', 'owner'], 'a saved role is read by its live name');
  // A restored store keeps every number and continues after the highest one, even when a chat is gone.
  const restored = new MessageFlowStore(store.snapshot().filter(chat => chat.chatId !== 'solo'));
  assert.equal(restored.sessionNumber('unknown', 'main-unknown'), 'S002');
  restored.record('fresh', '단독자', { route: route('f1', 'main-fresh', 10) });
  restored.rename('fresh', '단독자', 'owner');
  assert.equal(restored.sessionNumber('fresh', 'main-fresh'), 'S003');
});

test('owner sessions are listed by number, from live and saved records alike', () => {
  const chats = [
    { chatId: 'b', title: '담당자', sessionRole: 'soloist', routes: [], outputs: [], sessionNumbers: { 'main-b': 'S010' } },
    { chatId: 'a', title: '담당자', sessionRole: 'owner', routes: [], outputs: [], sessionNumbers: { 'main-a': 'S002' } },
    { chatId: 'old', title: '지휘자', sessionRole: 'conductor', routes: [], outputs: [], sessionNumbers: { 'main-old': 'A01' } }];
  assert.deepEqual(ownerSessions(chats), [{ agentId: 'main-a', number: 'S002' }, { agentId: 'main-b', number: 'S010' }]);
});
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');

test('historical execution metadata is bound to the exact run and survives older chat replay', () => {
  const run = { agentId: 'main-a', runId: 'run-one', status: 'completed', final: true, text: 'Answer', model: 'gpt-6-astra' };
  const output = { id: 'out', producer: 'chat', revision: 2, runs: [run, { ...run, agentId: 'main-b', model: undefined },
    { ...run, runId: 'run-two', model: 'claude-opus-5-5', reasoningEffort: 'high' }] };
  const store = new MessageFlowStore([{ chatId: 'a', title: 'A', routes: [], outputs: [output] }]);
  assert.deepEqual(store.missingExecution(), [{ agentId: 'main-a', runId: 'run-one' }, { agentId: 'main-b', runId: 'run-one' }]);
  assert.equal(store.fillExecution('main-a', 'run-one', { model: 'gpt-6-astra', reasoningEffort: 'medium' }), true);
  assert.equal(store.fillExecution('main-a', 'run-one', { model: 'gpt-6-astra', reasoningEffort: 'medium' }), false);
  const restored = store.snapshot()[0].outputs[0];
  assert.equal(restored.restored, true, 'Metadata does not claim a cached status is live');
  assert.equal(restored.revision, 2);
  assert.equal(restored.runs[0].reasoningEffort, 'medium');
  assert.equal(restored.runs[1].model, undefined, 'Another agent sharing a run name receives no metadata');
  assert.equal(store.fillExecution('main-b', 'run-one', {}), false, 'Absent runtime metadata stays unknown');
  store.record('a', 'A', { output: { ...output, revision: 3 } });
  assert.equal(store.snapshot()[0].outputs[0].runs[0].reasoningEffort, 'medium');
  assert.equal(store.snapshot()[0].outputs[0].runs[0].text, 'Answer');
  store.record('a', 'A', { output: { ...output, revision: 4, runs: [{ ...run, model: 'gpt-6.1-sol' }] } });
  assert.equal(store.snapshot()[0].outputs[0].runs[0].reasoningEffort, undefined, 'Conflicting model observations never inherit another model effort');
  assert.equal(store.fillExecution('main-a', 'run-one', { model: 'gpt-6-astra', reasoningEffort: 'medium' }), false);
});

test('removing one failed unassigned query persists without hiding running or accepted work', () => {
  const store = new MessageFlowStore();
  const route = (messageId, extra = {}) => ({ messageId, producer: 'host', revision: 1, status: 'failed', request: messageId, ...extra });
  for (const item of [route('failed'), route('cancelled', { status: 'cancelled' }), route('running', { status: 'running' }),
    route('assigned', { agentId: 'main-owner' }), route('accepted')]) store.record('chat', 'Chat', { route: item });
  store.record('chat', 'Chat', { output: { id: 'out', producer: 'host', revision: 1,
    runs: [{ runId: 'run', agentId: 'main-owner', messageIds: ['accepted'], status: 'running', final: false, text: '' }] } });
  for (const id of ['running', 'assigned', 'accepted', 'missing']) assert.equal(store.dismissPending('chat', id), false);
  assert.equal(store.dismissPending('other-chat', 'failed'), false);
  assert.equal(store.dismissPending('chat', 'failed'), true);
  assert.equal(store.dismissPending('chat', 'failed'), false);
  const restored = new MessageFlowStore(store.snapshot());
  restored.record('chat', 'Chat', { route: route('failed', { revision: 10 }) });
  assert.deepEqual(restored.snapshot()[0].routes.map(item => item.messageId), ['cancelled', 'running', 'assigned', 'accepted']);
  assert.equal(restored.snapshot()[0].outputs.length, 1);
  assert.equal(restored.dismissPending('chat', 'cancelled'), true);
});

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
  assert.equal(restored.rename('chat', 'Title', 'owner'), true, 'A known role updates even when the title stays the same');
  restored.record('chat', 'Renamed', { output: output('c') });
  assert.equal(restored.snapshot()[0].sessionRole, 'owner');
  assert.equal(new MessageFlowStore(restored.snapshot()).snapshot()[0].sessionRole, 'owner', 'Role survives cached restoration and later output observations');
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
