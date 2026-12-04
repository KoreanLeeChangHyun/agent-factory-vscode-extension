import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginRules } from '../support/plugin-routing.mjs';

// Human 2026-11-30 ("지휘자만 선택하게 바꾸고 세션의 모델은 다르게 설정이 되야 하는데 지좆대로 바뀌면 심각한 결함"): a
// conductor chat's composer chooses the Conductor only. Each owner session keeps its own model: the one chosen in the owner
// window, else the one it last ran with. The composer's model never moves an existing owner to another model or provider.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');
const bundle = await build({ entryPoints: ['src/infrastructure/vscode/chat/panels/chat-panel-manager.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });

const run = (agentId, runId, model, reasoningEffort) => ({ agentId, runId, request: 'q', messageIds: [], status: 'completed', text: '', model, ...(reasoningEffort ? { reasoningEffort } : {}) });
// Saved flows, as a restarted host restores them: A01 (the chat's first session) last ran on Claude, A02 on Codex.
const savedFlows = () => [{ chatId: 'chat', title: '지휘자', sessionRole: 'conductor', sessionNumbers: { 'main-chat': 'A01', 'main-chat-c1': 'A02', 'main-chat-c2': 'A03' }, routes: [],
  outputs: [{ id: 'o1', producer: 'chat', revision: 1, runs: [run('main-chat', 'run-20261130T100000000000Z-aaaa0001', 'claude-sonnet-5-5', 'medium'),
    run('main-chat', 'run-20261130T120000000000Z-aaaa0002', 'claude-opus-5-5', 'high')] },
  { id: 'o2', producer: 'chat', revision: 1, runs: [run('main-chat-c1', 'run-20261130T110000000000Z-bbbb0001', 'gpt-6-astra', 'medium')] },
  // A late-recorded older run never replaces the session's latest model.
  { id: 'o3', producer: 'chat', revision: 1, runs: [run('main-chat', 'run-20261130T090000000000Z-aaaa0000', 'gpt-6-luna', 'low')] }] }];

function fixture({ role = 'conductor', unusable = () => undefined, sessionModels } = {}) {
  const vscode = { window: { state: { focused: true }, showInformationMessage: async () => undefined, showErrorMessage: async () => undefined }, workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) } };
  const module = { exports: {} }, require = createRequire(import.meta.url);
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'vscode' ? vscode : require(name), console, process, Buffer, setTimeout, clearTimeout, global: { Date } });
  const store = () => { const map = new Map(); return { get: (key, fallback) => map.has(key) ? map.get(key) : fallback, update: async (key, value) => { map.set(key, value); } }; };
  const manager = new module.exports.ChatPanelManager({ globalState: store(), workspaceState: store() }, {}, () => [], async () => ({ available: false }));
  const flows = new MessageFlowStore(savedFlows());
  const notices = [];
  const managed = { panel: { webview: { postMessage: async message => { notices.push(message); return true; } } },
    state: { panelId: 'chat', title: '지휘자', role: 'main', projectRoot: '/project', agentId: 'main-chat', model: 'claude-sonnet-5-5', ...(sessionModels ? { sessionModels } : {}) } };
  manager.conductors.flowSessionRole = () => role;
  manager.ownerModels.ownerModelUnusable = unusable;
  manager.rememberAgent = async () => {};
  manager.controlCenterWindows = () => ({ sessionModel: (root, chatId, agentId) => flows.sessionModel(chatId, agentId), ownersChanged() {},
    sessionIdentity: () => undefined, sessionIdentities: () => [] });
  return { manager, managed, flows, notices };
}

function controllerFor(manager, managed) {
  const calls = [], migrations = [];
  const providers = { 'main-chat': 'claude', 'main-chat-c1': 'codex' };
  let runs = 0;
  const capture = op => async (agentId, text, execution) => {
    calls.push({ op, agentId, model: execution.model, reasoningEffort: execution.reasoningEffort });
    return { agentId, runId: `run-test-${++runs}` };
  };
  const runtime = { submit: capture('submit'), send: capture('send'), async activeRun() {}, async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: 'completed' }; }, async result() { return { status: 'completed', text: 'done' }; } };
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const numbers = { A01: 'main-chat', A02: 'main-chat-c1', A03: 'main-chat-c2' };
  const controller = new ChatSessionController(runtime, events, 'main-chat', { pollIntervalMs: 0, maxSessions: 5, conductorChat: true,
    sessionIdentity: agentId => { const number = Object.keys(numbers).find(key => numbers[key] === agentId); return number ? { number } : undefined; },
    sessionOwners: () => Object.entries(numbers).map(([number, agentId]) => ({ agentId, number })),
    sessionModel: agentId => manager.ownerModels.ownerSessionModel(managed, agentId),
    router: pluginRules({ answer: () => { throw Error('Pinned and numbered messages are assigned without inference'); } }),
    sessionProvider: async agentId => providers[agentId],
    migrateSession: async (agentId, model) => { migrations.push([agentId, model]); providers[agentId] = /^claude-/.test(model) ? 'claude' : 'codex'; } });
  controller.restoreTopics = async () => {};
  return { controller, calls, migrations };
}

// The composer's owner model the old popup set; the new popup no longer shows it, but a saved chat may still hold any value.
const composer = { taskMode: 'direct', model: 'gpt-6-luna', reasoningEffort: 'low' };
const plain = value => JSON.parse(JSON.stringify(value));
const settle = async (calls, count) => { for (let wait = 0; wait < 400 && calls.length < count; wait++) await new Promise(resolve => setTimeout(resolve, 5)); };

test('the flow store names the model a session last started a run with', () => {
  const flows = new MessageFlowStore(savedFlows());
  assert.deepEqual(flows.sessionModel('chat', 'main-chat'), { model: 'claude-opus-5-5', reasoningEffort: 'high' });
  assert.deepEqual(flows.sessionModel('chat', 'main-chat-c1'), { model: 'gpt-6-astra', reasoningEffort: 'medium' });
  assert.equal(flows.sessionModel('chat', 'main-chat-c2'), undefined, 'A session with no run has no recorded model');
  assert.equal(flows.sessionModel('other', 'main-chat'), undefined);
});

test('two owners on different models keep them after the composer model changes and messages are sent', async () => {
  const { manager, managed } = fixture();
  const { controller, calls, migrations } = controllerFor(manager, managed);
  // A message pinned to an owner (its "@" mention or tab) reaches that owner.
  void controller.send('A01 확인', [], { ...composer, messageId: 'm1', sessionTarget: 'main-chat' });
  await settle(calls, 1);
  void controller.send('A02 확인', [], { ...composer, messageId: 'm2', sessionTarget: 'main-chat-c1' });
  await settle(calls, 2);
  const byOwner = Object.fromEntries(calls.map(call => [call.agentId, [call.model, call.reasoningEffort]]));
  assert.deepEqual(byOwner, { 'main-chat': ['claude-opus-5-5', 'high'], 'main-chat-c1': ['gpt-6-astra', 'medium'] }, JSON.stringify(calls));
  assert.deepEqual(migrations, [], 'No owner moves to the composer model\'s provider');
  // A follow-up on the same owners still keeps each owner's model.
  void controller.send('A02 다음', [], { ...composer, model: 'claude-haiku-5-5', messageId: 'm3', sessionTarget: 'main-chat-c1' });
  await settle(calls, 3);
  assert.deepEqual([calls[2].agentId, calls[2].model], ['main-chat-c1', 'gpt-6-astra']);
  assert.deepEqual(migrations, []);
});

test('an owner the Human set in its own menu runs on that model, and a new owner starts on the composer model', async () => {
  const { manager, managed } = fixture({ sessionModels: { 'main-chat-c1': { model: 'claude-opus-5-5', reasoningEffort: 'xhigh' } } });
  const { controller, calls, migrations } = controllerFor(manager, managed);
  void controller.send('A02 확인', [], { ...composer, messageId: 'm1', sessionTarget: 'main-chat-c1' });
  await settle(calls, 1);
  assert.deepEqual([calls[0].agentId, calls[0].model, calls[0].reasoningEffort], ['main-chat-c1', 'claude-opus-5-5', 'xhigh']);
  assert.deepEqual(migrations, [['main-chat-c1', 'claude-opus-5-5']], 'The explicit choice moves that owner to its provider');
  void controller.send('A03 시작', [], { ...composer, messageId: 'm2', sessionTarget: 'main-chat-c2' });
  await settle(calls, 2);
  assert.deepEqual([calls[1].agentId, calls[1].model, calls[1].reasoningEffort], ['main-chat-c2', 'gpt-6-luna', 'low'], 'A session with no run yet starts on the composer model');
  // The new owner's own menu choice applies from its next query.
  managed.state = { ...managed.state, sessionModels: { ...managed.state.sessionModels, 'main-chat-c2': { model: 'claude-sonnet-5-5' } } };
  assert.deepEqual(plain(manager.ownerModels.ownerSessionModel(managed, 'main-chat-c2')), { model: 'claude-sonnet-5-5' });
});

test('an owner whose model cannot run now keeps it and the chat says so once; a soloist chat follows its composer', async () => {
  const unusable = model => /^claude-/.test(model) ? 'exhausted' : undefined;
  const exhausted = fixture({ unusable, sessionModels: { 'main-chat-c1': { model: 'claude-haiku-5-5', reasoningEffort: 'low' } } });
  assert.deepEqual(plain(exhausted.manager.ownerModels.ownerSessionModel(exhausted.managed, 'main-chat')), { model: 'claude-opus-5-5', reasoningEffort: 'high' },
    'The recorded model stays: no move to another model without the Human\'s change');
  assert.deepEqual(plain(exhausted.manager.ownerModels.ownerSessionModel(exhausted.managed, 'main-chat-c1')), { model: 'claude-haiku-5-5', reasoningEffort: 'low' },
    'The chosen model stays');
  assert.deepEqual(plain(exhausted.managed.state.sessionModels), { 'main-chat-c1': { model: 'claude-haiku-5-5', reasoningEffort: 'low' } }, 'The choice is not reset');
  exhausted.manager.ownerModels.ownerSessionModel(exhausted.managed, 'main-chat');
  await new Promise(resolve => setTimeout(resolve, 0));
  const warnings = exhausted.notices.filter(message => message.type === 'host.notice' && message.level === 'warning').map(message => message.text);
  assert.equal(warnings.length, 2, JSON.stringify(warnings));
  assert.match(warnings[0], /claude-opus-5-5/);
  assert.match(warnings[1], /claude-haiku-5-5/);
  const soloist = fixture({ role: 'soloist' });
  assert.equal(soloist.manager.ownerModels.ownerSessionModel(soloist.managed, 'main-chat'), undefined, 'A single chat keeps following its composer');
  // Helper choices stay with the recorded owner model.
  const helpers = fixture({ sessionModels: { 'main-chat-c1': { helpers: { work: { model: 'claude-opus-5-5' } } } } });
  assert.deepEqual(plain(helpers.manager.ownerModels.ownerSessionModel(helpers.managed, 'main-chat-c1')),
    { helpers: { work: { model: 'claude-opus-5-5' } }, model: 'gpt-6-astra', reasoningEffort: 'medium' });
});

test('a numbered assignment runs on that owner\'s model and is recorded with it', async () => {
  const { manager, managed } = fixture();
  const { controller, calls, migrations } = controllerFor(manager, managed);
  void controller.send('2번에 확인', [], { ...composer, messageId: 'n1' });
  await settle(calls, 1);
  assert.deepEqual(calls.map(call => [call.agentId, call.model, call.reasoningEffort]), [['main-chat-c1', 'gpt-6-astra', 'medium']], JSON.stringify(calls));
  assert.deepEqual(migrations, []);
  for (let wait = 0; wait < 100 && !controller.output.get('run-test-1'); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(controller.output.get('run-test-1')?.model, 'gpt-6-astra', 'The run is recorded with the owner\'s model, not the composer\'s');
  void controller.send('1번에 확인', [], { ...composer, messageId: 'n2' });
  await settle(calls, 2);
  assert.deepEqual([calls[1].agentId, calls[1].model], ['main-chat', 'claude-opus-5-5']);
});

test('an existing owner with no own or recorded model keeps its provider; the composer model is left out of its run', async () => {
  const { manager, managed, flows } = fixture();
  managed.state = { ...managed.state, projectRoot: undefined };
  const { controller, calls, migrations } = controllerFor(manager, managed);
  void controller.send('A02 확인', [], { ...composer, model: 'claude-sonnet-5-5', messageId: 'k1', sessionTarget: 'main-chat-c1' });
  await settle(calls, 1);
  assert.deepEqual(calls.map(call => [call.agentId, call.model, call.reasoningEffort]), [['main-chat-c1', undefined, undefined]], JSON.stringify(calls));
  assert.deepEqual(migrations, [], 'The codex owner is not moved to the composer\'s Claude model');
  assert.ok(flows);
});

test('a conductor chat ignores a composer request to move its first owner', async () => {
  const { manager, managed } = fixture();
  let moved = false;
  manager.sessions.migrateNow = async () => { moved = true; };
  manager.ensureController = async () => {};
  await manager.handleMessage(managed, { type: 'session.migrate', model: 'gpt-6-astra' });
  assert.equal(moved, false);
});
