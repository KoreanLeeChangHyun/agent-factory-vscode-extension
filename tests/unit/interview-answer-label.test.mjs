import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { importTypeScript } from '../support/import-typescript.mjs';
import { AgentFactoryRunStatus } from '../support/chat-source.mjs';
import { pluginRules } from '../support/plugin-routing.mjs';

const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');
const { ChatOutbox } = await importTypeScript('src/modules/chat-queue/outbox.ts');
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const context = vm.createContext({ AgentFactoryRunStatus });
// The flow model reads helper runs through the shared run-state adapter (state-mark.js), loaded before it as on the page.
vm.runInContext(await readFile(new URL('../../static/js/shared/components/state-mark.js', import.meta.url), 'utf8'), context);
vm.runInContext(await readFile(new URL('../../static/js/control/flow/model.js', import.meta.url), 'utf8'), context);
const answer = { questionId: 'scope', questionNumber: 2, questionTotal: 3, optionNumber: 1,
  optionLabel: '현재 범위', value: 'current-scope', agentId: 'main-chat-c1' };
const message = () => ({ type: 'chat.send', id: 'answer', text: answer.value, attachments: [], execution: {
  fast: false, goal: false, taskMode: 'direct', sessionTarget: answer.agentId, interviewAnswer: answer } });

test('option display evidence is separate from the stable answer and checked against its target and binding', () => {
  const input = message(), parsed = parseClientMessage(input);
  assert.deepEqual(parsed.execution.interviewAnswer, answer);
  assert.equal(parsed.text, 'current-scope');
  assert.equal(parsed.execution.sessionTarget, 'main-chat-c1');
  for (const patch of [{ value: '1' }, { agentId: 'owner-b' }, { optionNumber: 0 }, { optionNumber: 4 },
    { questionNumber: 4 }, { questionId: '' }, { optionLabel: '' }]) {
    assert.equal(parseClientMessage({ ...input, execution: { ...input.execution, interviewAnswer: { ...answer, ...patch } } }), undefined);
  }
  const intentAnswer = { agentId: 'main-chat-c1', requestId: 'request', questionId: 'scope', revision: 1 };
  assert.ok(parseClientMessage({ ...input, execution: { ...input.execution, intentAnswer } }));
  assert.equal(parseClientMessage({ ...input, execution: { ...input.execution, intentAnswer: { ...intentAnswer, questionId: 'other' } } }), undefined);
  for (const text of ['1', 'free text']) {
    const ordinary = parseClientMessage({ ...input, text, execution: { fast: false, goal: false } });
    assert.equal(ordinary.execution.interviewAnswer, undefined);
  }
});

for (const linked of [false, true]) test(`queued ${linked ? 'bound' : 'marker'} answers survive outbox reopening and controller routes persist through flow restoration`, async () => {
  const disk = new Map();
  const storage = { get: (key, fallback) => structuredClone(disk.get(key) ?? fallback), update: async (key, value) => disk.set(key, structuredClone(value)) };
  const sent = message();
  if (linked) sent.execution.intentAnswer = { agentId: answer.agentId, requestId: 'request', questionId: answer.questionId, revision: 1 };
  await new ChatOutbox(storage, 'test').enqueue(sent, 'workspace-write', false);
  const restored = new ChatOutbox(storage, 'test').get('answer').request;
  assert.deepEqual(restored, sent);
  const flows = new MessageFlowStore([]), runs = [];
  const events = new Proxy({ onRoute: route => flows.record('chat', 'Chat', { route }) }, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (_target, name) => name === 'then' ? undefined : async () => undefined });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { conductorChat: true, maxSessions: 4, router: pluginRules(),
    sessionOwners: () => [{ agentId: 'main-chat-c1', number: '2' }] });
  controller.restoreTopics = async () => {};
  controller.runOnLane = async (lane, item) => { runs.push({ lane, item }); };
  void controller.send(restored.text, [], { ...restored.execution, messageId: restored.id });
  for (let i = 0; i < 200 && !runs.length; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].lane.agentId, 'main-chat-c1');
  assert.equal(runs[0].item.text, 'current-scope');
  const reopened = new MessageFlowStore(JSON.parse(JSON.stringify(flows.snapshot())));
  const route = reopened.snapshot()[0].routes[0];
  assert.deepEqual(route.interviewAnswer, answer);
  assert.equal(route.request, answer.value);
  const graph = context.AgentFactoryConductorFlowModel({ chats: reopened.snapshot() });
  assert.deepEqual(JSON.parse(JSON.stringify(graph.nodes.find(node => node.kind === 'request').interviewAnswer)), answer);
});

test('projection never labels old numeric replies or evidence belonging to another owner/value', () => {
  const routes = [
    { messageId: 'valid', request: answer.value, interviewAnswer: answer },
    { messageId: 'old', request: '1' },
    { messageId: 'free', request: 'free text' },
    { messageId: 'other', request: answer.value, interviewAnswer: { ...answer, agentId: 'owner-b' } },
    { messageId: 'changed', request: '1', interviewAnswer: answer }
  ].map(route => ({ status: 'completed', agentId: 'main-chat-c1', ...route }));
  const graph = context.AgentFactoryConductorFlowModel({ chats: [{ chatId: 'chat', routes, outputs: [] }] });
  assert.deepEqual(Array.from(graph.nodes.filter(node => node.kind === 'request'), node => [node.messageId, Boolean(node.interviewAnswer)]),
    [['valid', true], ['old', false], ['free', false], ['other', false], ['changed', false]]);
});

test('a selected continuation remains linked to the original query and has a visible answer row', () => {
  const routes = [{ messageId: 'initial', request: '범위를 정해 주세요', agentId: answer.agentId },
    { messageId: 'answer', request: answer.value, agentId: answer.agentId, follows: 'first-run', interviewAnswer: answer }];
  const runs = [{ agentId: answer.agentId, runId: 'first-run', messageIds: ['initial'], status: 'needs-human-decision', final: true },
    { agentId: answer.agentId, runId: 'answer-run', messageIds: ['answer'], status: 'completed', final: true, text: '반영했습니다' }];
  const graph = context.AgentFactoryConductorFlowModel({ chats: [{ chatId: 'chat', routes, outputs: [{ id: 'output', runs }] }] });
  const initial = graph.nodes.find(node => node.kind === 'request' && node.messageId === 'initial');
  const selected = graph.nodes.find(node => node.kind === 'request' && node.messageId === 'answer');
  assert.equal(initial.runId, 'answer-run');
  assert.equal(initial.resultText, '반영했습니다');
  assert.equal(selected.interviewAnswer.optionLabel, '현재 범위');
});
