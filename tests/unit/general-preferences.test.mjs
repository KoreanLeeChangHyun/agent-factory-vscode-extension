import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { normalizeGeneralSettings, shouldNotify } = await importTypeScript('src/common/types/general-settings.ts');
const require = createRequire(import.meta.url);
const output = await build({ entryPoints: ['src/infrastructure/vscode/chat/panels/chat-panel-manager.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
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

// The documents check's schedule, due rule and records are the plugin's (`experience.py docs-audit*`, unit P16, K26).
// These cases drive the real plugin through a client that runs its CLI in a scratch project and runtime home.
function pluginAudit(t) {
  const folder = mkdtempSync(join(tmpdir(), 'af-docs-audit-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const plugin = fileURLToPath(new URL('../../../plugin/', import.meta.url));
  const environment = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
  delete environment.AGENT_FACTORY_CODEX_POOL;
  const calls = [], project = join(folder, 'project'), home = join(folder, 'runtime');
  mkdirSync(project, { recursive: true });
  const binding = JSON.parse(execFileSync('python3', ['-c', 'from storage import paths; from pathlib import Path; import sys,json; print(json.dumps(paths.resolve(Path(sys.argv[1]),create=True,home=Path(sys.argv[2]))))',
    project, home], { env: { ...environment, PYTHONPATH: join(plugin, 'runtime') }, encoding: 'utf8' }));
  const docsAudit = async (action, payload) => {
    calls.push([action, payload]);
    return JSON.parse(execFileSync('python3', [join(plugin, 'scripts/experience.py'), action, '--project-root', project,
      '--runtime-home', home, '--project-id', binding.projectId, '--input-json', JSON.stringify(payload)], { env: environment, encoding: 'utf8' }));
  };
  return { docsAudit, calls };
}

test('document schedules are the plugin\'s and broadcast to the other chats of the project', async t => {
  const f = fixture();
  const plugin = pluginAudit(t);
  f.managed.state.projectRoot = '/project';
  f.manager.centers.client = async () => ({ docsAudit: plugin.docsAudit });
  const other = { ...f.managed, state: { panelId: 'other', role: 'main', projectRoot: '/project' } };
  f.manager.panels.set('other', other);
  await f.manager.handleMessage(f.managed, { type: 'docsAudit.set', interval: 'weekly', time: '14:45', weekday: 5 });
  const schedule = f.manager.docsAudits.schedule('/project');
  assert.equal(schedule.time, '14:45'); assert.equal(schedule.weekday, 5);
  assert.ok(schedule.lastRunAt > 0, 'the plugin starts the first period');
  assert.equal(f.workspace.has('agentFactory.mainChat.docsAudit'), false, 'nothing is stored in the extension');
  assert.deepEqual(JSON.parse(JSON.stringify(f.messages.at(-1))), { type: 'docsAudit.updated', interval: 'weekly', time: '14:45', weekday: 5 });
  await f.manager.handleMessage(f.managed, { type: 'docsAudit.set', interval: 'off' });
  assert.deepEqual(JSON.parse(JSON.stringify(f.manager.docsAudits.schedule('/project'))), { interval: 'off' });
});

test('scheduled checks are offered by the plugin\'s due verdict and recorded once in the plugin', async t => {
  const f = fixture();
  const plugin = pluginAudit(t);
  f.managed.state.projectRoot = '/project'; f.managed.state.agentId = 'main-a';
  // The extension's earlier schedule (due: three hours from 1970) is handed to the plugin once.
  f.workspace.set('agentFactory.mainChat.docsAudit', { interval: 'custom', hours: 3, lastRunAt: 0 });
  let queries = 0, status = 'running';
  f.manager.centers.client = async () => ({ docsAudit: plugin.docsAudit,
    messageAcceptances: async (ids, main) => { queries++; assert.deepEqual([...ids], ['message-a']); assert.equal(main, 'main-a'); return { 'message-a': { agentId: 'main-a-c2', runId: 'run-a' } }; },
    status: async (agentId, runId) => { assert.equal(agentId, 'main-a-c2'); assert.equal(runId, 'run-a'); return { status }; } });
  const other = { ...f.managed, state: { ...f.managed.state, panelId: 'other' } };
  f.manager.panels.set('other', other);
  f.manager.activePanelId = 'main';
  await f.manager.views.offerDocsAudit();
  const due = f.messages.filter(message => message.type === 'docsAudit.due');
  assert.equal(due.length, 1);
  assert.match(due[0].requests.en, /Periodic documents check/); assert.match(due[0].requests.ko, /정기 문서 점검/);
  assert.equal(plugin.calls[0][0], 'docs-audit-import');
  assert.equal(f.workspace.get('agentFactory.mainChat.docsAudit'), undefined, 'the old schedule is removed once every known project has its record (unit 30)');
  f.manager.activePanelId = 'other';
  await f.manager.views.offerDocsAudit();
  assert.equal(f.messages.filter(message => message.type === 'docsAudit.due').length, 1, 'one offer per check interval');
  assert.equal(await f.manager.views.recordDocsAudit(other, 'wrong-chat'), false, 'only the chat it was offered to records the check');
  assert.deepEqual(await Promise.all([f.manager.views.recordDocsAudit(f.managed, 'message-a'), f.manager.views.recordDocsAudit(f.managed, 'message-a')]), [true, true]);
  const running = await f.manager.docsAudits.records('/project');
  assert.equal(running.length, 1);
  assert.equal(running[0].status, 'running'); assert.equal(running[0].agentId, 'main-a-c2');
  status = 'failed';
  assert.equal((await f.manager.docsAudits.records('/project'))[0].status, 'failed', 'refresh reads the actual state');
  assert.equal(queries, 1, 'the plugin keeps accepted identities, so later reads do not ask again');
  f.manager.centers.client = async () => { throw new Error('offline'); };
  assert.equal((await f.manager.docsAudits.records('/project'))[0].status, 'unavailable', 'history remains visible while the runtime is offline');
});

// Unit 30 (사용자님 2026-12-03, message 8a5f46ba): the extension's old documents check keys go once the plugin holds the
// records. The schedule was one for the whole workspace, so it stays while another project of the workspace has not
// confirmed its own record yet; a project's records go with its confirmation, and nothing changes the second time.
test('the old documents check schedule stays while another project has not taken it', async t => {
  const f = fixture();
  const plugin = pluginAudit(t);
  f.managed.state.projectRoot = '/project'; f.managed.state.agentId = 'main-a';
  const record = { messageId: 'old', requestedAt: 1, agentId: 'main-a' };
  f.workspace.set('agentFactory.sidebar.agents', [{ panelId: 'elsewhere', title: 'Elsewhere', role: 'main', projectRoot: '/elsewhere' }]);
  f.workspace.set('agentFactory.mainChat.docsAudit', { interval: 'custom', hours: 3, lastRunAt: 0 });
  f.workspace.set('agentFactory.mainChat.docsAudit.records', { '/project': [record], '/elsewhere': [record] });
  f.manager.centers.client = async () => ({ docsAudit: plugin.docsAudit, messageAcceptances: async () => ({}), status: async () => ({ status: 'unknown' }) });
  await f.manager.docsAudits.view('/project');
  assert.deepEqual(JSON.parse(JSON.stringify(f.workspace.get('agentFactory.mainChat.docsAudit.records'))), { '/elsewhere': [record] });
  assert.deepEqual(JSON.parse(JSON.stringify(f.workspace.get('agentFactory.mainChat.docsAudit'))), { interval: 'custom', hours: 3, lastRunAt: 0 }, 'the other project still needs it');
  await f.manager.docsAudits.view('/project');
  assert.equal(plugin.calls.filter(call => call[0] === 'docs-audit-import').length, 1, 'imported once');
  assert.deepEqual(JSON.parse(JSON.stringify(f.workspace.get('agentFactory.mainChat.docsAudit.records'))), { '/elsewhere': [record] });
});

test('automatic document checks keep their Main runtime route', async t => {
  const f = fixture();
  const plugin = pluginAudit(t);
  f.managed.state.projectRoot = '/project'; f.managed.state.agentId = 'main-a';
  f.workspace.set('agentFactory.mainChat.docsAudit', { interval: 'custom', hours: 3, lastRunAt: 0 });
  f.manager.centers.client = async () => ({ docsAudit: plugin.docsAudit, messageAcceptances: async () => ({}), status: async () => ({ status: 'unknown' }) });
  await f.manager.views.offerDocsAudit();
  const routes = [];
  f.manager.workUnits.refresh = f.manager.workUnits.warnDirectBranch = f.manager.ensureSudoBroker = async () => {};
  f.manager.chatQueue.outbox = () => undefined;
  f.manager.sendChat = async () => routes.push('runtime');
  const request = { type: 'chat.send', id: 'audit-a', text: 'Check documents', attachments: [], execution: { taskMode: 'orchestrate', businessMode: 'normal', fast: false, goal: false, docsAudit: true } };
  assert.equal(parseClientMessage(request).execution.docsAudit, true);
  assert.equal(parseClientMessage({ ...request, execution: { ...request.execution, docsAudit: 'yes' } }), undefined);
  await f.manager.handleMessage(f.managed, request);
  assert.deepEqual(routes, ['runtime']);
  assert.equal((await f.manager.docsAudits.records('/project'))[0].messageId, 'audit-a');
  await f.manager.docsAudits.fail('/project', 'audit-a');
  assert.equal((await f.manager.docsAudits.records('/project'))[0].status, 'failed', 'a rejected submission is not left pending forever');
  const { docsAudit: _docsAudit, ...execution } = request.execution;
  await f.manager.handleMessage(f.managed, { ...request, id: 'normal-a', execution });
  assert.deepEqual(routes, ['runtime', 'runtime'], 'ordinary conductor-mode messages take the same Main runtime route (no harness queue since unit E8)');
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
  assert.equal(fixture({ 'agentFactory.general.v1': saved }).manager.general.current().colorTheme, 'agent-factory-blue');
  assert.equal(fixture({ 'agentFactory.general.v1': saved }).manager.general.current().startup, 'new');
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
  f.manager.general.notifyRun(f.managed, 'completed', 'run-1');
  f.manager.general.notifyRun(f.managed, 'completed', 'run-1');
  assert.equal(f.notices.length, 1);
  assert.equal(f.messages.length, 0, 'sound is off by default');
  f.managed.panel.active = true;
  f.manager.general.notifyRun(f.managed, 'failed', 'run-2');
  assert.equal(f.notices.length, 1);
  f.vscode.window.state.focused = false;
  f.manager.general.notifyRun(f.managed, 'decision', 'run-3');
  assert.equal(f.notices.length, 2, 'another application counts as background');
  f.global.set('agentFactory.general.v1', { notifySound: true, notifyCompleted: false });
  f.manager.general.notifyRun(f.managed, 'completed', 'run-4');
  assert.equal(f.notices.length, 2);
  f.manager.general.notifyRun(f.managed, 'failed', 'run-4');
  assert.equal(f.notices.length, 3);
  assert.equal(f.messages.at(-1).type, 'notification.sound');
  f.managed.disposed = true;
  f.manager.general.notifyRun(f.managed, 'failed', 'run-5');
  assert.equal(f.notices.length, 3);
});

test('a helper notification is told once per loop and kind, and its action selects the helper in the chat', async () => {
  const f = fixture();
  f.vscode.window.state.focused = false;
  let answer;
  f.vscode.window.showInformationMessage = (...args) => { f.notices.push(args); return new Promise(resolve => { answer = () => resolve(args[1]); }); };
  const helper = { agentId: 'helper-a', loopId: 'loop-a', title: 'Read the tests' };
  f.manager.general.notifyHelper(f.managed, 'completed', helper);
  f.manager.general.notifyHelper(f.managed, 'completed', helper);
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0][0], /Read the tests/);
  const revealed = [];
  f.managed.panel.reveal = () => revealed.push('panel');
  answer();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual({ ...f.messages.at(-1) }, { type: 'helper.reveal', agentId: 'helper-a', loopId: 'loop-a' });
  f.manager.general.notifyHelper(f.managed, 'failed', helper);
  assert.equal(f.notices.length, 2, 'Another kind of the same loop is told again');
  f.managed.disposed = true;
  f.manager.general.notifyHelper(f.managed, 'decision', { ...helper, loopId: 'loop-b' });
  assert.equal(f.notices.length, 2, 'A closed chat tells nothing');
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
  await f.manager.sessions.createController(f.managed);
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
