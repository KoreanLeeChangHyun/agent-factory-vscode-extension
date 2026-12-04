import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginRules } from '../support/plugin-routing.mjs';
import { memoryLedger } from '../support/queue-ledger.mjs';

// Refactoring unit E8 (conductor display): the plugin decides which owner session takes a conductor chat's message and
// queues it in that owner's ledger (`conductor_queue.py route --enqueue`, `reroute`; unit P14). The chat sends the state
// only it holds, follows the decision and shows it. It has no router model, no routing rules and writes no routing log.
const { pluginRouter, routingMessage, routingSelection, routingFallback, RoutingRefusal } = await importTypeScript('src/modules/conductor/index.ts');
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { localize } = await importTypeScript('src/common/localization.ts');

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const quietEvents = (extra = {}) => new Proxy(extra, { get: (target, name) => target[name] ?? (() => {}) });
const idleRuntime = ledger => new Proxy({}, { get: (target, name) => name === 'then' ? undefined : name === 'queueLedger' ? ledger : async () => undefined });
const until = async condition => { for (let wait = 0; wait < 400 && !condition(); wait++) await new Promise(resolve => setTimeout(resolve, 5)); };
const lane = (agentId, extra = {}) => ({ agentId, created: true, busy: false, cancelRequested: false, followUps: [], ...extra });
const state = { owners: [{ agentId: 'main-chat', number: 'A01', busy: false, waiting: 0, messages: [] }], canAdd: true, recent: [], outputs: [] };

test('the plugin router calls conductor_queue.py route and reroute with the chat state and reads their documents', async () => {
  const calls = [];
  const answers = [
    { exitCode: 0, stdout: JSON.stringify({ kind: 'routing-decision', decision: { agentId: 'main-chat-c1', method: 'router', flexible: false, routing: { agentId: 'main-chat-c1' } },
      enqueued: { id: 'dispatch-1', agentId: 'main-chat-c1' } }), stderr: '' },
    { exitCode: 0, stdout: JSON.stringify({ moved: [{ id: 'dispatch-1', messageId: 'm1', from: 'main-chat-c1', to: 'main-chat', reason: 'free' }] }), stderr: '' }
  ];
  const router = pluginRouter(async args => { calls.push(args); return answers.shift(); });
  const message = routingMessage('다음 일', [], { taskMode: 'direct', messageId: 'm1', sessionTarget: 'main-chat-c1', goalMode: false }, 'dispatch-1');
  assert.deepEqual(message, { text: '다음 일', dispatchId: 'dispatch-1', attachments: [], messageId: 'm1', sessionTarget: 'main-chat-c1',
    execution: { taskMode: 'direct', messageId: 'm1', sessionTarget: 'main-chat-c1', goalMode: false } });
  const result = await router.route('main-chat', 'panel-1', message, state);
  assert.deepEqual(calls[0], ['route', '--agent', 'main-chat', '--chat-id', 'panel-1', '--state-json', JSON.stringify(state),
    '--input-json', JSON.stringify(message), '--enqueue']);
  assert.equal(result.decision.agentId, 'main-chat-c1');
  assert.deepEqual(result.enqueued, { id: 'dispatch-1', agentId: 'main-chat-c1' });
  const moves = await router.reroute('main-chat', 'panel-1', state);
  assert.deepEqual(calls[1], ['reroute', '--agent', 'main-chat', '--chat-id', 'panel-1', '--state-json', JSON.stringify(state)]);
  assert.equal(moves[0].to, 'main-chat');
});

test('a plugin refusal keeps its code; a failed process is an error', async () => {
  const refused = pluginRouter(async () => ({ exitCode: 2, stdout: JSON.stringify({ kind: 'error', error: { code: 'owners_all_hidden', message: 'all hidden' } }), stderr: '' }));
  await assert.rejects(refused.route('main-chat', 'panel-1', routingMessage('x', [], {}, 'd'), state),
    error => error instanceof RoutingRefusal && error.code === 'owners_all_hidden');
  const broken = pluginRouter(async () => ({ exitCode: 1, stdout: '', stderr: 'Traceback: boom' }));
  await assert.rejects(broken.reroute('main-chat', 'panel-1', state), /conductor_queue\.py reroute failed: Traceback: boom/);
});

test('the decision is shown as the plugin placed it: an existing or new session and the router fallback', () => {
  assert.equal(routingSelection({ method: 'router' }), 'existing');
  assert.equal(routingSelection({ method: 'addressed' }), 'existing');
  for (const method of ['primary-idle', 'sessionsFull', 'new']) assert.equal(routingSelection({ method }), 'new');
  assert.equal(routingFallback({ method: 'fallback-stalled' }), 'router-stalled');
  assert.equal(routingFallback({ method: 'primary-idle', requested: 'fallback-unavailable' }), 'router-unavailable');
  assert.equal(routingFallback({ method: 'router' }), undefined);
});

/** A conductor chat over the plugin's rules and an in-memory ledger; lanes run nothing and record what they took. */
function chat({ answer, sessionOwners } = {}) {
  const ledger = memoryLedger(), runs = [], failures = [], routes = [];
  const router = pluginRules({ ledger, answer });
  const controller = new ChatSessionController(idleRuntime(ledger), quietEvents({ onRoute: route => routes.push(route) }), 'main-chat', {
    maxSessions: 3, conductorChat: true, router, chatId: 'panel-1',
    sessionOwners: sessionOwners ?? (() => [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }]) });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async (text, attachments, execution, check, onStarted, batch) => {
    runs.push({ agentId: 'main-chat', texts: (batch ?? [{ text }]).map(item => item.text) });
    for (const item of batch ?? []) item.resolve?.();
  };
  controller.runOnLane = async (target, sent, decision, dispatchId) => {
    const items = Array.isArray(sent) ? sent : [sent];
    runs.push({ agentId: target.agentId, texts: items.map(item => item.text), dispatchId });
    for (const item of items) item.resolve?.();
  };
  const send = (text, execution = {}) => controller.send(text, [], { taskMode: 'direct', messageId: text, ...execution }, undefined, error => failures.push(error));
  return { controller, ledger, router, runs, failures, routes, send };
}

test('a decided message waits in its owner ledger and that owner takes it under the ledger dispatch identity', async () => {
  const { controller, ledger, router, runs, send } = chat();
  controller.lanes.push(lane('main-chat-c1'));
  controller.topics.set('main-chat-c1', [{ role: 'user', text: 'earlier work' }]);
  await send('2번에게 이어서 해 주세요');
  await until(() => runs.length);
  assert.equal(router.calls[0].chatId, 'panel-1');
  assert.equal(router.calls[0].state.owners.find(owner => owner.agentId === 'main-chat-c1').number, 'A02', 'the chat sends the numbers it knows');
  const [item] = ledger.items;
  assert.equal(item.agentId, 'main-chat-c1');
  assert.equal(item.status, 'dispatching', 'the owner took it from its ledger');
  assert.deepEqual(runs, [{ agentId: 'main-chat-c1', texts: ['2번에게 이어서 해 주세요'], dispatchId: item.dispatchId }]);
});

test('a new subject gets a new session the plugin names, and an idle first session takes a message without the router', async () => {
  const asked = [];
  const { controller, runs, routes, send } = chat({ answer: message => { asked.push(message.text); return { agentId: null, continuation: false }; } });
  await send('첫 요청');
  await until(() => runs.length);
  assert.deepEqual(asked, [], 'no session has a dialogue yet, so the plugin places it without its router');
  assert.equal(runs[0].agentId, 'main-chat');
  assert.equal(routes.filter(route => route.messageId === '첫 요청').at(-1).selection, 'new');
  controller.busy = true;
  controller.topics.set('main-chat', [{ role: 'user', text: '첫 요청' }]);
  await send('다른 주제');
  await until(() => runs.length === 2);
  assert.deepEqual(asked, ['다른 주제']);
  assert.equal(runs[1].agentId, controller.lanes[0].agentId, 'the new session the plugin created takes it');
  assert.match(runs[1].agentId, /^main-chat-c\d+$/);
});

test('withdrawing a routed message removes it from the ledger of the owner it waits for', async () => {
  const { controller, ledger, send } = chat();
  controller.lanes.push(lane('main-chat-c1', { busy: true }));
  void send('2번에게 나중에');
  await until(() => ledger.items.length);
  await until(() => controller.queueLength === 1);
  assert.equal(await controller.removeQueued('2번에게 나중에'), true);
  assert.equal(ledger.items[0].status, 'withdrawn');
  assert.equal(controller.queueLength, 0);
});

test('an independent message moves off its busy owner when the plugin reroutes it to a free session', async () => {
  const { controller, ledger, router, runs, send } = chat({ answer: () => ({ agentId: 'main-chat-c1', continuation: false }) });
  controller.lanes.push(lane('main-chat-c1', { busy: true }));
  controller.topics.set('main-chat-c1', [{ role: 'user', text: 'busy work' }]);
  controller.topics.set('main-chat', [{ role: 'user', text: 'old' }]);
  void send('독립 질문');
  await until(() => runs.length);
  assert.ok(router.reroutes.length, 'the chat asked the plugin to reroute');
  assert.equal(runs[0].agentId, 'main-chat', 'the idle first session took it');
  assert.equal(ledger.items[0].agentId, 'main-chat');
});

test('a plugin refusal is shown in the chat language and nothing is queued', async () => {
  const hidden = new Set(['main-chat', 'main-chat-c1']);
  const { controller, failures, ledger, send } = chat();
  controller.options.sessionHidden = agentId => hidden.has(agentId);
  controller.options.sessionsFull = () => true;
  controller.topics.set('main-chat', [{ role: 'user', text: 'old' }]);
  await send('숨긴 담당자에게');
  assert.equal(failures.length, 1);
  assert.equal(failures[0].code, 'owners_all_hidden');
  assert.equal(failures[0].message, localize('routing.allOwnersHidden'));
  assert.equal(ledger.items.length, 0);
});

test('the extension keeps no router, routing rules, routing log or conductor-queue harness setting', () => {
  for (const path of ['src/infrastructure/codex/chat-inference.ts', 'src/infrastructure/codex/semantic-sessions.ts',
    'src/infrastructure/agent-factory/runtime/routing-log.ts', 'src/modules/chat/semantic-dialogue.ts', 'src/modules/chat/session-address.ts',
    'src/modules/chat/routing-record.ts', 'src/modules/chat/conductor-chat.ts',
    // The dormant queue harness (unit 30, 사용자님 decision ca53e78c): its webview board, host channel and role-pool controls.
    'static/js/chat/conductor/conductor-queue.js', 'static/css/chat/conductor-queue.css', 'src/infrastructure/vscode/chat/conductor-queue-bridge.ts',
    'src/infrastructure/agent-factory/projects/conductor-queue-client.ts', 'src/protocol/features/role-pools.ts']) assert.equal(existsSync(new URL(path, root)), false, path);
  // The session's routing and owner lanes moved out of the controller (unit 30, lane 6); the same names stay absent there.
  const controller = read('src/modules/chat/session-controller.ts') + read('src/modules/chat-queue/ledger-queue.ts')
    + read('src/modules/conductor/session-routing.ts') + read('src/modules/owners/lanes.ts');
  for (const name of ['sendRouted', 'drainRouted', 'semanticInference', 'routingRecord', 'createRoutingLog', 'selectSession'])
    assert.ok(!controller.includes(name), name);
  const manager = read('src/infrastructure/vscode/chat/panels/chat-panel-manager.ts');
  assert.ok(!/semanticSessions|routingLog\(|conductorQueueEnabled|sendConductorMessage/.test(manager));
  assert.ok(!read('package.json').includes('agentFactory.conductorQueue'), 'the harness settings are no longer contributed (old values stay, ignored)');
  const window = read('src/infrastructure/vscode/windows/control-center-window.ts');
  for (const name of ['rolePoolControl', 'conductorSync', 'forwardConductor', 'ConductorBoardAccess']) assert.ok(!window.includes(name), name);
  assert.ok(!read('src/infrastructure/agent-factory/runtime/client/agent-client.ts').includes('"serve"'), 'the client starts no conductor_queue.py serve');
});

test('composer follow-ups preserve the selected request and reject malformed targets', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const message = { type: 'chat.send', id: 'm', text: 'refine this', attachments: [], execution: { fast: false, goal: false } };
  assert.deepEqual(parseClientMessage({ ...message, conductorTarget: { relation: 'followup', requestId: 'req-one' } }).conductorTarget,
    { relation: 'followup', requestId: 'req-one' });
  assert.deepEqual(parseClientMessage({ ...message, conductorTarget: { relation: 'new' } }).conductorTarget, { relation: 'new' });
  for (const target of [{ relation: 'followup' }, { relation: 'followup', requestId: '../escape' }, { relation: 'new', requestId: 'req-one' }])
    assert.equal(parseClientMessage({ ...message, conductorTarget: target }), undefined);
  for (const type of ['conductor.control', 'conductor.resync', 'role.pool.control'])
    assert.equal(parseClientMessage({ type, action: 'cancel', requestId: 'req-1', expectedVersion: 1, chatId: 'chat-one' }), undefined, type);
});
