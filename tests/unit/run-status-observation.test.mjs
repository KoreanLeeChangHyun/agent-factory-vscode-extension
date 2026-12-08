import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Performance J (2026-12-09): a followed run's status is read every 750 ms, and every reading logged `run.status`, told
// the companion bot, scheduled a helper list refresh and posted `run.observed` (134–151 times per run in 2 minutes, all
// `running`). The screen still gets every reading; a reading that repeats the chat's last status of the same run is not
// logged or acted on again.
const require = createRequire(import.meta.url);
const output = await build({ stdin: { contents: `export { ChatPanelManager } from './src/infrastructure/vscode/chat/panels/chat-panel-manager';
export { createDiagnostics, setDiagnostics } from './src/common/diagnostics';`, resolveDir: new URL('../..', import.meta.url).pathname, loader: 'ts' },
bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });

function fixture() {
  const vscode = { window: { state: { focused: true }, showInformationMessage: () => new Promise(() => {}), showErrorMessage: () => new Promise(() => {}) },
    workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) } };
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'vscode' ? vscode : require(name), console, process, Buffer, setTimeout, clearTimeout, global: { Date } });
  const logged = [];
  module.exports.setDiagnostics(module.exports.createDiagnostics(event => logged.push(event)));
  const store = map => ({ get: (key, fallback) => map.has(key) ? map.get(key) : fallback, update: async (key, value) => { map.set(key, value); } });
  const manager = new module.exports.ChatPanelManager({ globalState: store(new Map()), workspaceState: store(new Map()) }, {}, () => [], async () => ({ available: false }));
  const messages = [];
  const managed = { panel: { active: false, webview: { postMessage: async message => { messages.push(message); return true; } } },
    state: { panelId: 'main', title: 'Example', role: 'main' } };
  manager.panels.set('main', managed);
  const calls = { list: 0, companion: 0 };
  manager.connectRuntime = async () => ({ available: true, client: {} });
  manager.scheduleAgentList = () => { calls.list += 1; };
  manager.bots.broadcastCompanion = () => { calls.companion += 1; };
  return { manager, managed, messages, calls, statuses: () => logged.filter(event => event.event === 'run.status').map(event => [event.data.runId, event.data.status]) };
}

test('a repeated status of the same run reaches the screen without being logged or acted on again', async () => {
  const f = fixture();
  await f.manager.sessions.createController(f.managed);
  const controller = f.managed.controller;
  controller.currentRunId = 'run-a';
  for (let reading = 0; reading < 5; reading += 1) controller.events.onStatusObserved('running');
  assert.deepEqual(f.statuses(), [['run-a', 'running']]);
  assert.deepEqual(f.calls, { list: 1, companion: 1 });
  assert.equal(f.messages.filter(message => message.type === 'run.observed' && message.status === 'running').length, 5, 'the screen gets every reading');
  controller.events.onStatusObserved('completed');
  controller.currentRunId = 'run-b';
  controller.events.onStatusObserved('running');
  controller.events.onStatusObserved('running');
  assert.deepEqual(f.statuses(), [['run-a', 'running'], ['run-a', 'completed'], ['run-b', 'running']], 'a new status or a new run is logged');
  assert.deepEqual(f.calls, { list: 3, companion: 3 });
  assert.equal(f.messages.filter(message => message.type === 'run.observed').length, 8);
});
