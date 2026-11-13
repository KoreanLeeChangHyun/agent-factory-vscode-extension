import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readChatSourceSync, withChatFeatures } from "../support/chat-source.mjs";

const source = readChatSourceSync();
const indexSource = source.slice(source.indexOf('  function indexedTimeline()'), source.indexOf('  function upsertActivity('));
const body = source.slice(source.indexOf('  function canAnswerInterview('), source.indexOf('  function renderInterviewChoices('));
function setup(timeline) {
  const state = { timeline, runtimeAvailable: true, running: false, pendingRequests: [] };
  const context = vm.createContext(withChatFeatures({ state, timelineIndexes: new WeakMap(), taskFlowParseCache: new WeakMap(), nextTimelineIndex: 0,
    extractTaskFlows: () => ({ flows: [] }) }));
  vm.runInContext(indexSource + body, context);
  return { state, answer: context.canAnswerInterview, decision: context.interviewDecision };
}

test('only the latest unanswered conversation turn permits a choice', () => {
  const old = { type: 'assistant', phase: 'final' };
  const current = { type: 'assistant', phase: 'final' };
  const { state, answer } = setup([old, { type: 'user' }, current, { type: 'activity' }, { type: 'assistant', phase: 'commentary' }]);
  assert.equal(answer(old), false);
  assert.equal(answer(current), true);
  current.choiceAnswer = '1';
  assert.equal(answer(current), false);
  delete current.choiceAnswer;
  for (const [key, value] of [['running', true], ['pendingRequests', [{}]], ['runtimeAvailable', false]]) {
    const previous = state[key];
    state[key] = value;
    assert.equal(answer(current), false);
    state[key] = previous;
  }
  state.timeline.push({ type: 'user' });
  assert.equal(answer(current), false);
  state.timeline = [];
  assert.equal(answer(current), false);
});

test('rendering 200 choices does not inspect 10,000 older turns', () => {
  const current = { type: 'assistant', phase: 'final' };
  const timeline = Array.from({ length: 10000 }, () => ({ type: 'notice' }));
  timeline.push(current);
  const { answer } = setup(timeline);
  assert.equal(answer(current), true);
  Object.defineProperty(timeline, 0, { get() { throw Error('Older history unnecessarily read'); } });
  for (let i = 0; i < 200; i++) assert.equal(answer(current), true);
});

test('structured question remains answerable after its final text and is superseded by a later turn', () => {
  const question = { type: 'interview', id: 'interview-one' };
  const { state, answer } = setup([question, { type: 'assistant', phase: 'final' }]);
  assert.equal(answer(question), true);
  state.timeline.push({ type: 'assistant', phase: 'commentary' });
  assert.equal(answer(question), true);
  state.timeline.push({ type: 'user' });
  assert.equal(answer(question), false);
});

test('presented choices retain their source run and cannot answer a conflicting or unfinished result', () => {
  const parent = { type: 'assistant', id: 'output', phase: 'final', presentation: { runs: [
    { runId: 'a', final: true, conflicts: [] }, { runId: 'b', final: true, conflicts: [] }
  ] } };
  const { state, answer } = setup([parent]);
  state.pendingDecisionRunId = 'b';
  const a = { type: 'assistant', outputParentId: 'output', runId: 'a' };
  const b = { type: 'assistant', outputParentId: 'output', runId: 'b' };
  assert.equal(answer(a), false);
  assert.equal(answer(b), true);
  parent.presentation.runs[1].conflicts.push('conflicting result');
  assert.equal(answer(b), false);
  parent.presentation.runs[1].conflicts = [];
  parent.presentation.runs[1].final = false;
  assert.equal(answer(b), false);
});


test('unlinked later work instructions are not interview decisions', () => {
  const question = { type: 'interview', id: 'q', question: { current: 2, total: 5,
    text: '메모 형식은?', options: [{ value: '1', label: '텍스트' }, { value: '2', label: '서식' }],
    intent: { agentId: 'owner-a', questionId: 'q', requestId: 'request-a' } } };
  const { state, decision } = setup([question, { type: 'user', id: 'other', text: '시나리오 worker-create 작업자에게 맡겨 주세요.' }]);
  assert.equal(decision(question), undefined);
  state.messageRoutes = { other: { agentId: 'owner-b' } };
  assert.equal(decision(question), undefined);
  question.choiceAnswer = '작성한 자유 답변';
  assert.equal(decision(question), '작성한 자유 답변');
});
