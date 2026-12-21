import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createTypeScriptBuilder, importTypeScript } from '../support/import-typescript.mjs';

const { waitingRequests, helperRequestChanges, HelpersHost } = await importTypeScript('src/modules/helpers/index.ts');
const { GeneralSettingsHost } = await importTypeScript('src/modules/settings/general-settings.ts');
const { readChildSessions } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/children.ts');

// design-main-chat 26.6: a helper's approvals, plans and questions reach 사용자님 from its owner's chat. Observed 2026-12-20:
// the host projected them from the helper's events but left them out of the helper list, so nothing showed them and the
// helpers waited until they were cancelled.
const tool = { id: 'perm-tool', kind: 'tool', category: 'command', agentId: 'helper-1', runId: 'run-1' };
const plan = { id: 'perm-plan', kind: 'plan', category: 'plan', agentId: 'nested-7', runId: 'run-n' };
const question = { id: 'perm-ask', kind: 'question', category: 'question', agentId: 'helper-1', runId: 'run-1' };

function childClient() {
  const runs = {
    'helper-1/run-1': { status: 'running', runId: 'run-1', pendingPermissions: [tool], parentAgentId: 'main', parentRunId: 'run-main' },
    'nested-7/run-n': { status: 'running', runId: 'run-n', pendingPermissions: [plan], parentAgentId: 'helper-1', parentRunId: 'run-1' },
    'nested-8/run-m': { status: 'completed', runId: 'run-m', pendingPermissions: [question] }
  };
  const file = name => ({ name, isFile: () => true, isDirectory: () => false });
  const folder = name => ({ name, isFile: () => false, isDirectory: () => true });
  // helper-1's run started two helpers: one waiting on a plan, one that ended (its old request no longer waits).
  const entries = { 'helper-1/runs/run-1': [folder('children')], 'helper-1/runs/run-1/children': [file('nested-7.json'), file('nested-8.json')],
    'nested-7/runs/run-n': [], 'nested-8/runs/run-m': [] };
  const references = { 'helper-1/runs/run-1/children/nested-7.json': { parentAgentId: 'helper-1', parentRunId: 'run-1', agentId: 'nested-7', runId: 'run-n' },
    'helper-1/runs/run-1/children/nested-8.json': { parentAgentId: 'helper-1', parentRunId: 'run-1', agentId: 'nested-8', runId: 'run-m' } };
  const asked = [];
  return {
    asked,
    discoverChildAgents: async () => new Map([['helper-1', { agentId: 'helper-1', runId: 'run-1', parentRunId: 'run-main', pending: false }]]),
    runRecords: {
      fetch: async () => ({ sessions: new Map([['main', { session: { agentId: 'main', conversationId: 'c' } }], ['helper-1', { session: { agentId: 'helper-1', role: 'work' } }]]),
        runs: new Map([['main/run-main', { run: { taskMode: 'work', conversationId: 'c' } }]]) }),
      run: async () => ({ run: undefined })
    },
    state: { absentSessions: new Map(), observedChildRuns: { get: () => undefined, observe: () => () => {} } },
    latestRunInfo: async (agentId, runId) => runs[agentId + '/' + runId] ?? { status: 'unknown' },
    managedPath: async (...parts) => parts.join('/'),
    managedDirectoryEntries: async path => entries[path] ?? [],
    cachedRunState: async path => references[path],
    pluginProcess: async (...args) => { asked.push(args); return { exitCode: 1, stdout: '{}', stderr: '' }; }
  };
}

test('the helper list carries a running helper\'s open requests and those of the helpers it started', async () => {
  const client = childClient();
  const [helper] = await readChildSessions(client, 'main');
  assert.equal(helper.agentId, 'helper-1');
  assert.deepEqual(helper.pendingPermissions, [tool, plan], 'its own approval and its nested helper\'s plan; an ended helper\'s request is not waiting');
  assert.deepEqual(client.asked, [], 'a helper run without a child index is not looked up in the older run records');
});

test('the waiting requests of a list come from the helper sessions and the loops\' work runs, each new one told once', () => {
  const workflows = [
    { loopId: 'loop-a', workAgentId: 'helper-1', workflow: { title: 'Older task', tasks: [] } },
    { loopId: 'loop-b', workAgentId: 'helper-1', workflow: { title: 'Count docs', tasks: [{ workRun: { pendingPermissions: [tool] } }] } }
  ];
  const waiting = waitingRequests([{ agentId: 'helper-1', pendingPermissions: [plan, question] }], workflows);
  assert.deepEqual([...waiting.keys()].sort(), ['perm-ask', 'perm-plan', 'perm-tool']);
  const first = helperRequestChanges(undefined, waiting, workflows);
  assert.deepEqual(first.map(change => [change.request.id, change.request.ask, change.helper.loopId, change.helper.title]).sort(),
    [['perm-ask', 'question', 'loop-b', 'Count docs'], ['perm-plan', 'plan', 'loop-b', 'Count docs'], ['perm-tool', 'tool', 'loop-b', 'Count docs']]);
  assert.deepEqual(helperRequestChanges(new Set(waiting.keys()), waiting, workflows), [], 'a request already listed is not new');
  assert.deepEqual(waitingRequests([{ agentId: 'helper-1', pendingPermissions: [{ kind: 'tool' }, null] }], undefined).size, 0, 'a request without an id is ignored');
});

test('a helper list with a new request raises one notification per request', async () => {
  const notified = [];
  const panel = { state: { panelId: 'p', agentId: 'main', role: 'main', projectRoot: '/p' } };
  let agents = [{ agentId: 'helper-1', role: 'work', status: 'running', pendingPermissions: [tool] }];
  const client = { listChildSessions: async () => agents };
  const helpers = new HelpersHost({
    panels: () => [panel], post: async () => {}, internalSession: () => false, sendList: () => {}, scheduleList: () => {},
    connect: async () => ({ available: true, client }), connectProject: async () => ({ available: true, client }), sameProject: () => true,
    historyRevision: () => 0, invalidateHistory: () => {}, identity: state => state.agentId, visible: () => true, refreshLoading: () => {},
    loading: () => false, changed: () => {}, quotaHandoff: async () => {}, providerSwitch: async () => undefined, reservationStarts: () => [],
    notifyHelper: (_panel, change) => notified.push(change)
  });
  await helpers.sendAgentList(panel);
  await helpers.sendAgentList(panel);
  assert.deepEqual(notified.map(change => [change.kind, change.request.id, change.helper.agentId]), [['request', 'perm-tool', 'helper-1']]);
  agents = [{ ...agents[0], pendingPermissions: [tool, question] }];
  await helpers.sendAgentList(panel);
  assert.deepEqual(notified.map(change => change.request.id), ['perm-tool', 'perm-ask']);
});

test('a helper request notification reads as "응답 필요" and its action brings that request up', async () => {
  const store = new Map(), shown = [], posted = [], revealed = [];
  const port = { memory: () => ({ get: key => store.get(key), update: async (key, value) => { store.set(key, value); } }), panels: () => [],
    post: async (_panel, message) => { posted.push(message); }, focused: () => false, reveal: target => revealed.push(target),
    notify: (level, text, action) => { shown.push({ level, text, action }); return Promise.resolve(action); } };
  const panel = { state: { title: 'Chat' } };
  const host = new GeneralSettingsHost(port);
  const helper = { agentId: 'helper-1', loopId: 'loop-b', title: 'Count docs' };
  host.notifyHelper(panel, 'decision', helper, { id: 'perm-tool', ask: 'tool' });
  host.notifyHelper(panel, 'decision', helper, { id: 'perm-tool', ask: 'tool' });
  host.notifyHelper(panel, 'decision', helper, { id: 'perm-ask', ask: 'question' });
  // A helper without a loop is still told: its row is found by its agent.
  host.notifyHelper(panel, 'decision', { agentId: 'helper-9', loopId: '', title: '' }, { id: 'perm-x', ask: 'plan' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(shown.length, 3, 'each request once');
  assert.match(shown[0].text, /Count docs/);
  assert.notEqual(shown[0].text, shown[1].text, 'an approval and a question read differently');
  assert.deepEqual(posted.filter(message => message.type === 'helper.reveal'), [
    { type: 'helper.reveal', agentId: 'helper-1', loopId: 'loop-b', requestId: 'perm-tool' },
    { type: 'helper.reveal', agentId: 'helper-1', loopId: 'loop-b', requestId: 'perm-ask' },
    { type: 'helper.reveal', agentId: 'helper-9', loopId: '', requestId: 'perm-x' }]);
  assert.equal(revealed.length, 3);
});

// The answer goes through the host with the Human's authority only for runs this chat started: by its sessions, directly or
// through the helpers in between (a nested helper). Before, only a direct child of the primary session could be answered.
test('a request is answered from the chat whose sessions started its run, through nested helpers', async () => {
  const require = createRequire(import.meta.url);
  const bundle = await createTypeScriptBuilder({ format: 'cjs', external: ['vscode'] })('src/infrastructure/vscode/chat/permissions/permission-mode.ts');
  const module = { exports: {} };
  runInNewContext(bundle, { module, exports: module.exports, Buffer, console, process, URL, setTimeout, clearTimeout,
    require: name => name === 'vscode' ? { workspace: {}, ConfigurationTarget: {} } : require(name) });
  const { startedByChat } = module.exports;
  const parents = { 'helper-1/run-1': ['main-c2', 'run-main'], 'nested-7/run-n': ['helper-1', 'run-1'], 'stranger/run-s': ['other-main', 'run-o'],
    'loop-a/run-a': ['loop-b', 'run-b'], 'loop-b/run-b': ['loop-a', 'run-a'] };
  const client = { chatSessionIds: async () => ['main', 'main-c2'],
    latestRunInfo: async (agentId, runId) => { const [parentAgentId, parentRunId] = parents[agentId + '/' + runId] ?? []; return { parentAgentId, parentRunId }; } };
  assert.equal(await startedByChat(client, 'main', 'helper-1', 'run-1'), true, 'a helper of an internal session');
  assert.equal(await startedByChat(client, 'main', 'nested-7', 'run-n'), true, 'a nested helper');
  assert.equal(await startedByChat(client, 'main', 'stranger', 'run-s'), false, 'another chat\'s helper');
  assert.equal(await startedByChat(client, 'main', 'loop-a', 'run-a'), false, 'a loop in the records ends the walk');
  assert.equal(await startedByChat({}, 'main', 'helper-1', 'run-1'), false, 'without run records nothing is answered');
});
