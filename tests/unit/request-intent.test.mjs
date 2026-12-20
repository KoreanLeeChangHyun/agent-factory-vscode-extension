import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { importTypeScript } from '../support/import-typescript.mjs';

const { parseInterviewQuestion, parseIntentAnswerBinding } = await importTypeScript('src/common/types/business-mode.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { executionArguments } = await importTypeScript('src/infrastructure/agent-factory/runtime/records/process.ts');
const { mergePendingSends } = await importTypeScript('src/modules/chat/pending-sends.ts');
const { AgentFactoryClient } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/agent-client.ts');
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { progressUpdates } = await importTypeScript('src/infrastructure/agent-factory/runtime/runs/events.ts');
const intent = { agentId: 'main', requestId: 'request-one', questionId: 'audience', revision: 2 };
const question = { id: 'audience', current: 1, total: 1, text: 'Who can use it?', yesNo: false, intent,
  options: [{ value: 'team', label: 'Team', pros: 'Private', cons: 'Restricted' },
    { value: 'public', label: 'Public', pros: 'Reach', cons: 'Exposure' }] };

test('question binding survives runtime parsing, composer validation and CLI arguments', () => {
  assert.deepEqual(parseInterviewQuestion(question)?.intent, intent);
  const message = parseClientMessage({ type: 'chat.send', id: 'answer-one', text: 'team', attachments: [],
    execution: { fast: false, goal: false, intentAnswer: intent } });
  assert.deepEqual(message.execution.intentAnswer, intent);
  const args = executionArguments(message.execution);
  assert.deepEqual(JSON.parse(args[args.indexOf('--intent-answer') + 1]), intent);
  assert.equal(args.includes('--human-approval-policy'), false);
});

test('actual Python question events without a recommendation survive the extension adapter', async () => {
  const normalized = spawnSync('python3', ['-c', 'import json,sys; from execution.interview import normalize_question; print(json.dumps(normalize_question(json.loads(sys.argv[1]))))', JSON.stringify(question)],
    { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1',
      PYTHONPATH: fileURLToPath(new URL('../../../plugin/runtime', import.meta.url)) } });
  assert.equal(normalized.status, 0, normalized.stderr);
  const updates = await progressUpdates(normalized.stdout, '/unused-project', '/unused-result');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].kind, 'interviewQuestion');
  assert.deepEqual(updates[0].question.intent, intent);
  assert.equal(updates[0].question.recommendedValue, undefined);
});

test('malformed, mismatched and ambiguous bindings are rejected', () => {
  for (const bad of [{ ...intent, revision: 0 }, { ...intent, revision: true }, { ...intent, revision: 1.2 },
    { ...intent, requestId: '../other' }, { ...intent, agentId: '' }, { ...intent, extra: 'approval' }]) {
    assert.equal(parseIntentAnswerBinding(bad), undefined);
    assert.equal(parseInterviewQuestion({ ...question, intent: bad }), undefined);
    assert.equal(parseClientMessage({ type: 'chat.send', id: 'one', text: 'team', attachments: [],
      execution: { fast: false, goal: false, intentAnswer: bad } }), undefined);
  }
  assert.equal(parseInterviewQuestion({ ...question, intent: { ...intent, questionId: 'another' } }), undefined);
  const { intent: ignored, ...legacy } = question;
  assert.deepEqual(parseInterviewQuestion(legacy), legacy);
});

test('a linked answer retains an independent dispatch and cannot absorb another message', () => {
  const answer = { text: 'team', attachments: [], execution: { taskMode: 'direct', intentAnswer: intent } };
  assert.deepEqual(mergePendingSends([answer]).execution.intentAnswer, intent);
  assert.throws(() => mergePendingSends([answer, { ...answer, execution: { taskMode: 'direct' } }]), /own request/);
});

test('answer bindings require an explicitly compatible runtime', async () => {
  const client = new AgentFactoryClient('unused', '/unused-project');
  client.capabilities = async () => ({ send: {} });
  await assert.rejects(client.checkedExecution('send', { intentAnswer: intent }, 'main'), /does not support/);
  client.capabilities = async () => ({ send: { intentUnderstanding: true } });
  const args = await client.checkedExecution('send', { intentAnswer: intent }, 'main');
  assert.deepEqual(JSON.parse(args[1]), intent);
});

test('a bound answer keeps its source owner and captured execution mode without semantic rerouting', async () => {
  const observed = [];
  const controller = new ChatSessionController({}, {}, 'main', { maxSessions: 3,
    router: { route: async () => { throw Error('An explicit answer must not be routed again'); }, reroute: async () => [] } });
  controller.sendAndDrainQueue = async (text, attachments, execution) => observed.push({ owner: 'main', execution });
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, execution: item.execution });
  await controller.send('team', [], { taskMode: 'orchestrate', intentAnswer: intent });
  assert.equal(observed[0].owner, 'main');
  assert.equal(observed[0].execution.taskMode, 'orchestrate');
  const otherOwner = { ...intent, agentId: 'main-c1' };
  await controller.send('team', [], { taskMode: 'direct', intentAnswer: otherOwner });
  assert.equal(observed[1].owner, 'main-c1');
  await assert.rejects(controller.send('team', [], { intentAnswer: { ...intent, agentId: 'unrelated-main' } }), /does not belong/);
});

test('structured option click sends stable answer and binding; ordinary reply can use the same question', () => {
  const sent = [];
  function node(tag) {
    return { tag, children: [], dataset: {}, style: {}, classList: { add() {}, toggle() {} },
      before(...siblings) { this.siblings = siblings; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute() {}, addEventListener(name, action) { this[name] = action; } };
  }
  const event = { id: 'question-one', type: 'interview', question };
  const state = { timeline: [event], runtimeAvailable: true, running: false, pendingRequests: [] };
  const context = vm.createContext({ document: { createElement: node, createElementNS: (_namespace, tag) => node(tag), getElementById: () => null } });
  // The page loads the common components and the icon set before the feature scripts (templates/chat.html).
  vm.runInContext(readFileSync(new URL('../../static/js/shared/components/button.js', import.meta.url), 'utf8'), context);
  vm.runInContext(readFileSync(new URL('../../static/js/icon-set.js', import.meta.url), 'utf8'), context);
  for (const file of ['interview-owners.js', 'interview.js']) vm.runInContext(readFileSync(new URL('../../static/js/chat/decisions/' + file, import.meta.url), 'utf8'), context);
  const dock = node('section');
  const api = context.AgentFactoryChat.interview({ state, dock,
    indexedTimeline: () => ({ positions: new Map([[event.id, 0]]) }),
    submit: (...args) => { sent.push(args); return true; }, renderAll() {}, persist() {} });
  api.renderInterviewDock();
  const buttons = [];
  const visit = value => { if (value?.tag === 'button' && value.dataset.answerValue) buttons.push(value); for (const child of value?.children ?? []) visit(child); };
  visit(dock);
  assert.equal(dock.hidden, false);
  // Human 2026-11-11: another session's tab does not show the interview.
  let tabShows = false;
  const hiddenDock = node('section');
  const other = context.AgentFactoryChat.interview({ state, dock: hiddenDock, tabShows: () => tabShows,
    indexedTimeline: () => ({ positions: new Map([[event.id, 0]]) }), submit: () => true, renderAll() {}, persist() {} });
  other.renderInterviewDock();
  assert.equal(hiddenDock.hidden, true);
  tabShows = true;
  other.renderInterviewDock();
  assert.equal(hiddenDock.hidden, false);
  assert.equal(buttons.length, 2);
  // The main composer never answers an interview; replies come from the box's own input (message 8e5591d1).
  assert.equal(api.pendingIntentAnswer(), undefined);
  buttons[1].click();
  assert.equal(sent[0][3], 'public');
  assert.deepEqual(sent[0][5], intent);
  assert.equal(api.pendingIntentAnswer(), undefined);
});
