import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';

const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { normalizeGeneralSettings, shouldNotify } = await importTypeScript('src/common/types/general-settings.ts');
const require = createRequire(import.meta.url);
const output = await build({ entryPoints: ['src/infrastructure/vscode/chat/chat-panel-manager.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
function fixture(initial = {}) {
  const notices = [], global = new Map(Object.entries(initial)), workspace = new Map();
  const vscode = { window: { state: { focused: true }, showInformationMessage: (...args) => { notices.push(args); return new Promise(() => {}); }, showErrorMessage: (...args) => { notices.push(args); return new Promise(() => {}); } }, workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) } };
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'vscode' ? vscode : require(name), console, process, Buffer, setTimeout, clearTimeout, global: { Date } });
  const store = map => ({ get: (key, fallback) => map.has(key) ? map.get(key) : fallback, update: async (key, value) => { map.set(key, value); } });
  const context = { globalState: store(global), workspaceState: store(workspace) };
  const manager = new module.exports.ChatPanelManager(context, {}, () => [], async () => ({ available: false }));
  const messages = [];
  const panel = { active: false, webview: { postMessage: async message => { messages.push(message); return true; } } };
  const managed = { panel, state: { panelId: 'main', title: 'Example', role: 'main' } };
  manager.panels.set('main', managed);
  return { manager, managed, messages, context, global, workspace, notices, vscode };
}

test('defaults and strict setting validation preserve permissions boundaries', () => {
  const defaults = normalizeGeneralSettings({ startup: 'invalid', notifySound: 'yes', notifyFailed: false });
  assert.equal(defaults.startup, 'restore');
  assert.equal(defaults.colorTheme, 'auto');
  assert.equal(normalizeGeneralSettings({ colorTheme: 'untrusted' }).colorTheme, 'auto');
  for (const value of ['auto', 'agent-factory-blue', 'dark-modern', 'carbon-gray-100', 'radix-gray-blue']) {
    assert.ok(parseClientMessage({ type: 'general.set', key: 'colorTheme', value }));
  }
  for (const value of ['untrusted', '#000', true, null]) assert.equal(parseClientMessage({ type: 'general.set', key: 'colorTheme', value }), undefined);
  assert.equal(defaults.notifySound, false);
  assert.equal(defaults.notifyFailed, false);
  for (const [key, value] of [['startup', 'new'], ['notifySound', true]]) assert.ok(parseClientMessage({ type: 'general.set', key, value }));
  for (const [key, value] of [['startup', 'bad'], ['notifySound', 'yes'], ['executionMode', 'bypass'], ['__proto__', true]]) assert.equal(parseClientMessage({ type: 'general.set', key, value }), undefined);
  assert.equal(shouldNotify(normalizeGeneralSettings(), 'completed', true), false);
  assert.equal(shouldNotify(normalizeGeneralSettings(), 'completed', false), true);
  assert.equal(shouldNotify(defaults, 'failed', false), false);
});

test('document schedules persist their clock fields and broadcast to the other chats', async () => {
  const f = fixture();
  const other = { ...f.managed, state: { panelId: 'other', role: 'main' } };
  f.manager.panels.set('other', other);
  const setting = { type: 'docsAudit.set', interval: 'weekly', time: '14:45', weekday: 5 };
  await f.manager.handleMessage(f.managed, setting);
  const saved = f.workspace.get('agentFactory.mainChat.docsAudit');
  assert.equal(saved.time, '14:45'); assert.equal(saved.weekday, 5);
  assert.ok(saved.lastRunAt > 0);
  assert.deepEqual(JSON.parse(JSON.stringify(f.manager.docsAudit())), JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(JSON.parse(JSON.stringify(f.messages.at(-1))), { type: 'docsAudit.updated', interval: 'weekly', time: '14:45', weekday: 5 });
  await f.manager.handleMessage(f.managed, { type: 'docsAudit.set', interval: 'off' });
  assert.deepEqual(JSON.parse(JSON.stringify(f.manager.docsAudit())), { interval: 'off' });
});

test('scheduled checks retain project-scoped message identities and read live runtime statuses', async () => {
  const f = fixture();
  f.managed.state.projectRoot = '/project'; f.managed.state.agentId = 'main-a';
  f.workspace.set('agentFactory.mainChat.docsAudit', { interval: 'custom', hours: 3, lastRunAt: 0 });
  const other = { ...f.managed, state: { ...f.managed.state, panelId: 'other' } };
  f.manager.panels.set('other', other);
  f.manager.activePanelId = 'main';
  await f.manager.offerDocsAudit();
  assert.equal(f.manager.docsAuditOfferedTo, 'main');
  f.manager.activePanelId = 'other'; f.manager.docsAuditOfferedAt = 0;
  await f.manager.offerDocsAudit();
  assert.equal(f.manager.docsAuditOfferedTo, 'main', 'a busy chat retains the offer so another chat cannot submit a duplicate');
  await f.manager.recordDocsAudit(other, 'wrong-chat');
  assert.equal(f.workspace.has('agentFactory.mainChat.docsAudit.records'), false);
  await Promise.all([f.manager.recordDocsAudit(f.managed, 'message-a'), f.manager.recordDocsAudit(f.managed, 'message-a')]);
  const saved = f.workspace.get('agentFactory.mainChat.docsAudit.records')['/project'];
  assert.equal(saved.length, 1);
  assert.equal(saved[0].messageId, 'message-a');
  assert.equal(saved[0].runId, undefined, 'a posted request is never described as an accepted run');
  let queries = 0, status = 'running';
  f.manager.controlCenterClient = async () => ({
    messageAcceptances: async (ids, main) => { queries++; assert.deepEqual([...ids], ['message-a']); assert.equal(main, 'main-a'); return { 'message-a': { agentId: 'main-a-c2', runId: 'run-a', preparationGuidance: 'Runtime-owned guidance' } }; },
    status: async (agentId, runId) => { assert.equal(agentId, 'main-a-c2'); assert.equal(runId, 'run-a'); return { status }; }
  });
  const running = await f.manager.docsAuditRecords('/project');
  assert.equal(running[0].status, 'running'); assert.equal(running[0].agentId, 'main-a-c2');
  status = 'failed';
  assert.equal((await f.manager.docsAuditRecords('/project'))[0].status, 'failed', 'refresh reads the actual state');
  assert.equal(queries, 1, 'accepted identities survive subsequent reads without rescanning requests');
  assert.equal(f.workspace.get('agentFactory.mainChat.docsAudit.records')['/project'][0].status, undefined);
  assert.equal(f.workspace.get('agentFactory.mainChat.docsAudit.records')['/project'][0].preparationGuidance, undefined);
  assert.equal((await f.manager.docsAuditRecords('/another-project')).length, 0);
  f.manager.controlCenterClient = async () => { throw new Error('offline'); };
  assert.equal((await f.manager.docsAuditRecords('/project'))[0].status, 'unavailable', 'history remains visible while the runtime is offline');
});

test('automatic document checks keep their Main runtime route when conversation queues are enabled', async () => {
  const f = fixture();
  f.managed.state.projectRoot = '/project'; f.managed.state.agentId = 'main-a';
  f.workspace.set('agentFactory.mainChat.docsAudit', { interval: 'custom', hours: 3, lastRunAt: 0 });
  await f.manager.offerDocsAudit();
  const routes = [];
  f.manager.conductor.conductorQueueEnabled = () => true;
  f.manager.conductor.sendConductorMessage = async () => routes.push('conversation');
  for (const method of ['refreshWorktree', 'warnDirectBranch', 'ensureSudoBroker']) f.manager[method] = async () => {};
  f.manager.chatQueue.outbox = () => undefined;
  f.manager.sendChat = async () => routes.push('runtime');
  const request = { type: 'chat.send', id: 'audit-a', text: 'Check documents', attachments: [], execution: { taskMode: 'orchestrate', businessMode: 'normal', fast: false, goal: false, docsAudit: true } };
  assert.equal(parseClientMessage(request).execution.docsAudit, true);
  assert.equal(parseClientMessage({ ...request, execution: { ...request.execution, docsAudit: 'yes' } }), undefined);
  await f.manager.handleMessage(f.managed, request);
  assert.deepEqual(routes, ['runtime']);
  assert.equal(f.workspace.get('agentFactory.mainChat.docsAudit.records')['/project'][0].messageId, 'audit-a');
  await f.manager.failDocsAudit('/project', 'audit-a');
  f.manager.controlCenterClient = async () => ({ messageAcceptances: async () => ({}) });
  assert.equal((await f.manager.docsAuditRecords('/project'))[0].status, 'failed', 'a rejected submission is not left pending forever');
  const { docsAudit: _docsAudit, ...execution } = request.execution;
  await f.manager.handleMessage(f.managed, { ...request, id: 'normal-a', execution });
  assert.deepEqual(routes, ['runtime', 'conversation'], 'ordinary messages keep the existing queue route');
});

test('concurrent preference updates persist together, broadcast, and survive manager recreation', async () => {
  const f = fixture();
  const second = [];
  f.manager.panels.set('second', { panel: { webview: { postMessage: async m => second.push(m) } } });
  await Promise.all([
    f.manager.handleMessage(f.managed, { type: 'general.set', key: 'startup', value: 'new' }),
    f.manager.handleMessage(f.managed, { type: 'general.set', key: 'notifyCompleted', value: false }),
    f.manager.handleMessage(f.managed, { type: 'general.set', key: 'colorTheme', value: 'agent-factory-blue' })
  ]);
  const saved = f.global.get('agentFactory.general.v1');
  assert.equal(saved.startup, 'new'); assert.equal(saved.notifyCompleted, false);
  assert.equal(second.at(-1).settings.notifyCompleted, false);
  assert.equal(second.at(-1).settings.colorTheme, 'agent-factory-blue');
  assert.equal(fixture({ 'agentFactory.general.v1': saved }).manager.generalSettings().colorTheme, 'agent-factory-blue');
  assert.equal(fixture({ 'agentFactory.general.v1': saved }).manager.generalSettings().startup, 'new');
});

test('failed persistence restores acknowledged settings with an error', async () => {
  const f = fixture();
  f.context.globalState.update = async () => { throw Error('save failed'); };
  await f.manager.handleMessage(f.managed, { type: 'general.set', key: 'notifySound', value: true });
  assert.match(f.messages.at(-1).error, /save failed/);
  assert.equal(f.messages.at(-1).settings.notifySound, false);
  await f.manager.handleMessage(f.managed, { type: 'general.set', key: 'colorTheme', value: 'radix-gray-blue' });
  assert.equal(f.messages.at(-1).settings.colorTheme, 'auto');
  assert.match(f.messages.at(-1).error, /save failed/);
});

test('notifications respect focus, category, deduplication and sound without awaiting dismissal', () => {
  const f = fixture();
  f.manager.notifyRun(f.managed, 'completed', 'run-1');
  f.manager.notifyRun(f.managed, 'completed', 'run-1');
  assert.equal(f.notices.length, 1);
  assert.equal(f.messages.length, 0, 'sound is off by default');
  f.managed.panel.active = true;
  f.manager.notifyRun(f.managed, 'failed', 'run-2');
  assert.equal(f.notices.length, 1);
  f.vscode.window.state.focused = false;
  f.manager.notifyRun(f.managed, 'decision', 'run-3');
  assert.equal(f.notices.length, 2, 'another application counts as background');
  f.global.set('agentFactory.general.v1', { notifySound: true, notifyCompleted: false });
  f.manager.notifyRun(f.managed, 'completed', 'run-4');
  assert.equal(f.notices.length, 2);
  f.manager.notifyRun(f.managed, 'failed', 'run-4');
  assert.equal(f.notices.length, 3);
  assert.equal(f.messages.at(-1).type, 'notification.sound');
  f.managed.disposed = true;
  f.manager.notifyRun(f.managed, 'failed', 'run-5');
  assert.equal(f.notices.length, 3);
});

test('startup restores last selected chat once and leaves saved history intact for new-chat mode', async () => {
  const f = fixture();
  f.manager.panels.clear();
  const saved = [{ panelId: 'one', title: 'One' }, { panelId: 'two', title: 'Two' }];
  f.workspace.set('agentFactory.sidebar.agents', saved);
  f.workspace.set('agentFactory.mainChat.lastPanel', 'one');
  const opened = [];
  f.manager.openSidebarAgent = async state => opened.push(state.panelId);
  await f.manager.openStartup(); await f.manager.openStartup();
  assert.deepEqual(opened, ['one']);
  const fresh = fixture({ 'agentFactory.general.v1': { startup: 'new' } });
  fresh.manager.panels.clear();
  fresh.workspace.set('agentFactory.sidebar.agents', saved);
  fresh.manager.openDraft = async () => opened.push('new');
  await fresh.manager.openStartup();
  assert.deepEqual(opened, ['one', 'new']);
  assert.equal(fresh.workspace.get('agentFactory.sidebar.agents'), saved);
  const manual = fixture(); manual.manager.startupHandled = true;
  manual.manager.openDraft = async () => assert.fail('must not duplicate a manually opened chat');
  await manual.manager.openStartup();
});

test('controller status and decision callbacks deliver the corresponding notifications', async () => {
  const f = fixture();
  f.manager.connectRuntime = async () => ({ available: true, client: {} });
  f.manager.scheduleAgentList = () => {};
  f.manager.bots.broadcastCompanion = () => {};
  await f.manager.createController(f.managed);
  const controller = f.managed.controller;
  controller.currentRunId = 'run-live';
  controller.events.onStatusObserved('running');
  controller.events.onStatusObserved('completed');
  controller.events.onStatusObserved('completed');
  assert.equal(f.notices.length, 1);
  controller.currentRunId = 'run-failed';
  controller.events.onStatusObserved('failed');
  controller.events.onDecision('run-decision', false);
  controller.events.onDecision(null);
  controller.events.onInterviewQuestion({ id: 'q1' }, 'run-question');
  assert.equal(f.notices.length, 4);
  assert.ok(f.messages.some(message => message.type === 'run.observed' && message.status === 'failed'));
  assert.ok(f.messages.some(message => message.type === 'decision.pending' && message.runId === 'run-decision'));
});
