import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { helperNumbers, workflowHelperCalls, taskEntryHelperCalls } = await importTypeScript('src/modules/chat/helper-numbers.ts');

const at = minute => new Date(Date.UTC(2026, 10, 10, 19, minute)).toISOString();

test('each owner numbers its helpers by first dispatch; a reused helper keeps its number', () => {
  const numbers = helperNumbers([
    { owner: 'main-a04', helper: 'explore-b', at: at(5) },
    { owner: 'main-a04', helper: 'work-a', at: at(1) },
    { owner: 'main-a04', helper: 'work-a', at: at(9) },
    { owner: 'main-a02', helper: 'work-c', at: at(3) },
    { owner: 'main-a04', helper: 'scribe-d' }
  ]);
  assert.deepEqual(numbers, { 'main-a04': { 'work-a': 1, 'explore-b': 2, 'scribe-d': 3 }, 'main-a02': { 'work-c': 1 } });
});

test('equal dispatch times break ties by helper ID, the same on every screen', () => {
  assert.deepEqual(helperNumbers([{ owner: 'o', helper: 'z', at: at(1) }, { owner: 'o', helper: 'a', at: at(1) }]), { o: { a: 1, z: 2 } });
});

test('the chat loops and the project task entries give the same numbers for the same loops', () => {
  const workflows = [
    { loopId: 'loop-2', parentAgentId: 'main-a04', workAgentId: 'explore-b', dispatchedAt: at(5), workflow: { tasks: [{ id: 't' }] } },
    { loopId: 'loop-1', parentAgentId: 'main-a04', workAgentId: 'work-a', verificationAgentId: 'verify-v', createdAt: at(1), workflow: { tasks: [{ id: 't', workAgentId: 'work-a' }] } }
  ];
  const entries = [
    { id: 'wf-2', title: 'b', status: 'running', mainAgentId: 'main-a04', workAgentId: 'explore-b', createdAt: at(5), tasks: [{ id: 't', title: 'b', workAgentId: 'explore-b' }] },
    { id: 'wf-1', title: 'a', status: 'completed', mainAgentId: 'main-a04', workAgentId: 'work-a', createdAt: at(1), tasks: [{ id: 't', title: 'a', workAgentId: 'work-a', verificationAgentId: 'verify-v' }] }
  ];
  const fromChat = helperNumbers(workflowHelperCalls(workflows));
  assert.deepEqual(fromChat, helperNumbers(taskEntryHelperCalls(entries)));
  assert.deepEqual(fromChat, { 'main-a04': { 'work-a': 1, 'verify-v': 2, 'explore-b': 3 } });
});

test('a loop without a recorded owner names no helper', () => {
  assert.deepEqual(helperNumbers(workflowHelperCalls([{ loopId: 'l', workAgentId: 'w', workflow: { tasks: [] } }])), {});
});

const { parseRequestTrackingMessage } = await importTypeScript('src/protocol/request-tracking.ts');

test('a work-tab helper row asks the chat to unfold that helper; a malformed helper is refused', () => {
  const base = { type: 'requests.reveal', chatId: 'chat', messageId: 'm', runIds: ['run-1'] };
  assert.deepEqual(parseRequestTrackingMessage({ ...base, helper: 'worker-a' }), { ...base, helper: 'worker-a' });
  assert.deepEqual(parseRequestTrackingMessage(base), base);
  assert.equal(parseRequestTrackingMessage({ ...base, helper: '' }), undefined);
  assert.equal(parseRequestTrackingMessage({ ...base, helper: 7 }), undefined);
});
