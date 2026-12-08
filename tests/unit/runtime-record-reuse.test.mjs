import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importTypeScript } from '../support/import-typescript.mjs';

const { RunRecords } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/run-records.ts');
const { ScreenClient, ABSENT_AGENT } = await importTypeScript('src/infrastructure/agent-factory/screen/screen-client.ts');
const { SCREEN_SCHEMA_VERSIONS } = await importTypeScript('src/common/types/screen-snapshot.ts');
const { AgentFactoryClient } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/agent-client.ts');
const { FlowRecordsHost } = await importTypeScript('src/modules/control-center/flow-records.ts');

/** A plugin stand-in for `screen.py runs`: answers every asked item from `known` and records each call's arguments. */
function plugin(known, revisions) {
  const calls = [];
  const run = async args => {
    calls.push(args);
    const pairs = [], latest = {}, sessions = {}, named = new Set();
    for (let index = 1; index < args.length; index++) {
      if (args[index] === '--run') { const [agentId, runId] = args[++index].split('/'); named.add(agentId); pairs.push({ agentId, runId, ...(known[`${agentId}/${runId}`] ?? { found: false }) }); }
      else if (args[index] === '--session') { const agentId = args[++index]; named.add(agentId); sessions[agentId] = known[agentId] ?? { found: false }; }
      else if (args[index] === '--latest') { const agentId = args[++index]; named.add(agentId); latest[agentId] = known[`${agentId}/latest`] ?? { found: false }; }
    }
    if ([...named].some(agentId => agentId.startsWith('broken'))) return { exitCode: 2, stdout: JSON.stringify({ kind: 'error', error: { code: 'bad', message: 'broken agent' } }), stderr: '' };
    return { exitCode: 0, stderr: '', stdout: JSON.stringify({ kind: 'screen-runs', schemaVersion: 1, runs: pairs, latest, sessions, loops: [],
      revisions: Object.fromEntries([...named].map(agentId => [agentId, typeof revisions[agentId] === 'number' && revisions[agentId] > 0 ? revisions[agentId] : null])) }) };
  };
  return { calls, run };
}

test('a deleted agent is not asked again until a snapshot or change mark appears, or a minute passes', async () => {
  const revisions = { 'main-gone-c1': ABSENT_AGENT };
  const fake = plugin({}, revisions);
  let now = 0;
  const records = new RunRecords({ run: fake.run, revision: async agentId => revisions[agentId] }, () => now);
  assert.equal((await records.run('main-gone-c1', 'run-old')).found, false);
  assert.equal((await records.session('main-gone-c1')).found, false);
  assert.equal(fake.calls.length, 2);
  for (const step of [1_000, 5_000, 30_000]) {
    now = step;
    assert.equal((await records.run('main-gone-c1', 'run-old')).found, false);
    assert.equal((await records.session('main-gone-c1')).found, false);
  }
  assert.equal(fake.calls.length, 2, 'an absent agent is answered from the cache');
  now = 61_000;
  await records.run('main-gone-c1', 'run-old');
  assert.equal(fake.calls.length, 3, 'the slow recheck asks once a minute');
  revisions['main-gone-c1'] = undefined; // A state write of the agent left its change mark.
  now = 62_500;
  await records.run('main-gone-c1', 'run-old');
  assert.equal(fake.calls.length, 4, 'a change mark ends the absent answer');
});

test('a live agent revision change is read at once and an unchanged one never', async () => {
  const revisions = { 'work-live': 5 };
  const known = { 'work-live/run-a': { found: true, run: { status: 'running' } } };
  const fake = plugin(known, revisions);
  let now = 0;
  const records = new RunRecords({ run: fake.run, revision: async agentId => revisions[agentId] }, () => now);
  assert.equal((await records.run('work-live', 'run-a')).run.status, 'running');
  now = 100_000;
  await records.run('work-live', 'run-a');
  assert.equal(fake.calls.length, 1);
  known['work-live/run-a'] = { found: true, run: { status: 'completed' } };
  revisions['work-live'] = 6;
  assert.equal((await records.run('work-live', 'run-a')).run.status, 'completed', 'no wait after a published change');
  assert.equal(fake.calls.length, 2);
  revisions['work-live'] = undefined; // A progress write waits to be published.
  now += 999;
  await records.run('work-live', 'run-a');
  assert.equal(fake.calls.length, 2);
  now += 1;
  await records.run('work-live', 'run-a');
  assert.equal(fake.calls.length, 3, 'a waiting change is read again each second, as before');
});

test('runs and sessions asked side by side are read in one call with repeated items', async () => {
  const revisions = { 'work-a': 1, 'work-b': 2, 'main-x': 3 };
  const known = { 'work-a/run-1': { found: true, run: { status: 'running' } }, 'work-b/run-2': { found: true, run: { status: 'completed' } },
    'main-x': { found: true, session: { conversationId: 'c-1' } }, 'work-b/latest': { found: true, runId: 'run-2', run: { status: 'completed' } } };
  const fake = plugin(known, revisions);
  const records = new RunRecords({ run: fake.run, revision: async agentId => revisions[agentId] });
  const [a, b, session, latest, again] = await Promise.all([records.run('work-a', 'run-1'), records.run('work-b', 'run-2'),
    records.session('main-x'), records.latest('work-b'), records.run('work-a', 'run-1')]);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(fake.calls[0].filter(arg => arg.startsWith('--')).sort(), ['--card', '--latest', '--run', '--run', '--session']);
  assert.equal(a.run.status, 'running');
  assert.equal(again.run.status, 'running');
  assert.equal(b.run.status, 'completed');
  assert.equal(session.session.conversationId, 'c-1');
  assert.equal(latest.runId, 'run-2');
});

test('a failed joined call is retried per caller, so one caller failure stays its own', async () => {
  const revisions = { 'work-a': 1, 'broken-b': 1 };
  const fake = plugin({ 'work-a/run-1': { found: true, run: { status: 'running' } } }, revisions);
  const records = new RunRecords({ run: fake.run, revision: async agentId => revisions[agentId] });
  const [good, bad] = await Promise.allSettled([records.run('work-a', 'run-1'), records.run('broken-b', 'run-2')]);
  assert.equal(good.status, 'fulfilled');
  assert.equal(good.value.run.status, 'running');
  assert.equal(bad.status, 'rejected');
  assert.match(bad.reason.message, /broken agent/);
  assert.equal(fake.calls.length, 3, 'one joined call, then each caller alone');
});

test('a call in flight answers a later ask only under the same revision', async () => {
  const revisions = { 'work-a': 1 };
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const fake = plugin({ 'work-a/run-1': { found: true, run: { status: 'running' } } }, revisions);
  const records = new RunRecords({ run: async args => { await gate; return fake.run(args); }, revision: async agentId => revisions[agentId] });
  const first = records.run('work-a', 'run-1');
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  const shared = records.run('work-a', 'run-1');
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  revisions['work-a'] = 2;
  const newer = records.run('work-a', 'run-1');
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  release();
  await Promise.all([first, shared, newer]);
  assert.equal(fake.calls.length, 2, 'the same-revision ask shared the first call; the changed one read anew');
});

test('the agent revision is absent only without both a snapshot and a change mark', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-agent-revision-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'agents'), { recursive: true });
  const screen = new ScreenClient({ root: async () => root, run: async () => { throw new Error('no process expected'); } });
  assert.equal(await screen.agentRevision('main-gone'), ABSENT_AGENT);
  await mkdir(join(root, '.changes'));
  await writeFile(join(root, '.changes', 'agent.main-gone'), '');
  assert.equal(await screen.agentRevision('main-gone'), undefined);
  await rm(join(root, '.changes', 'agent.main-gone'));
  await writeFile(join(root, 'agents', 'main-gone.json'), JSON.stringify({ kind: 'agent', agentId: 'main-gone', schemaVersion: SCREEN_SCHEMA_VERSIONS.agent, revision: 3 }));
  assert.equal(await screen.agentRevision('main-gone'), 3);
  await writeFile(join(root, 'agents', 'main-gone.json'), '{');
  assert.equal(await screen.agentRevision('main-gone'), undefined, 'an unreadable snapshot is not absence');
});

async function listFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'af-agent-list-'));
  const agentsRoot = join(root, 'projects', 'p', 'agents');
  await mkdir(agentsRoot, { recursive: true });
  const client = new AgentFactoryClient('/unused/exec.py', root);
  t.after(async () => { client.state.observedChildRuns.dispose(); await rm(root, { recursive: true, force: true }); });
  client.state.locationPromise = Promise.resolve({ home: root, projectId: 'p', agentsRoot });
  let now = 0;
  client.now = () => now;
  const lists = [];
  client.command = async args => {
    assert.equal(args[0], 'list');
    const document = { kind: 'agent-list', agents: [{ agentId: `listed-${lists.length}` }] };
    lists.push(document);
    return document;
  };
  const session = async (agentId, value) => {
    await mkdir(join(agentsRoot, agentId), { recursive: true });
    const temporary = join(agentsRoot, agentId, '.session.json.tmp');
    await writeFile(temporary, JSON.stringify(value));
    await rename(temporary, join(agentsRoot, agentId, 'session.json'));
  };
  return { client, lists, session, agentsRoot, advance: ms => { now += ms; } };
}

test('the agent list is read again only when a session file changes', async t => {
  const { client, lists, session, agentsRoot, advance } = await listFixture(t);
  await session('main-a', { agentId: 'main-a' });
  await session('work-b', { agentId: 'work-b' });
  const first = await client.listAgentsDocument();
  assert.equal(lists.length, 1);
  await Promise.all([client.listAgentsDocument(), client.listAgentsDocument()]);
  advance(5_000);
  assert.equal(await client.listAgentsDocument(), first, 'unchanged session files keep the last list');
  assert.equal(lists.length, 1);
  await session('work-b', { agentId: 'work-b', status: 'changed' });
  advance(1_000);
  assert.notEqual(await client.listAgentsDocument(), first);
  assert.equal(lists.length, 2, 'a rewritten session file reads the list again');
  await session('work-c', { agentId: 'work-c' });
  advance(1_000);
  await client.listAgentsDocument();
  assert.equal(lists.length, 3, 'a new agent reads the list again');
  await rm(join(agentsRoot, 'work-c'), { recursive: true });
  advance(1_000);
  await client.listAgentsDocument();
  assert.equal(lists.length, 4, 'a deleted agent reads the list again');
  client.state.invalidateDeletedHistory();
  await client.listAgentsDocument();
  assert.equal(lists.length, 5, 'a deletion through the window forgets the list');
});

test('a folder listing read well after its last change is kept until its signature changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-stable-folder-'));
  const client = new AgentFactoryClient('/unused', root);
  t.after(async () => { client.state.observedChildRuns.dispose(); await rm(root, { recursive: true, force: true }); });
  let now = 0;
  client.now = () => now;
  const old = join(root, 'old'), fresh = join(root, 'fresh');
  await mkdir(join(old, 'a'), { recursive: true });
  await mkdir(join(fresh, 'a'), { recursive: true });
  await client.managedDirectoryEntries(fresh);
  // Listed a minute after both folders last changed.
  const clock = Date.now;
  t.mock.method(Date, 'now', () => clock() + 60_000);
  const listed = await client.managedDirectoryEntries(old);
  assert.equal(client.state.directorySnapshots.get(old).stable, true);
  assert.equal(client.state.directorySnapshots.get(fresh).stable, false);
  now += 60_000;
  assert.equal(await client.managedDirectoryEntries(old), listed, 'a stable listing is reused past ten seconds');
  await mkdir(join(old, 'b'));
  assert.deepEqual((await client.managedDirectoryEntries(old)).map(entry => entry.name).sort(), ['a', 'b']);
});

test('chat sessions keep their number order and exclusions from a reused folder listing', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-chat-sessions-'));
  const agentsRoot = join(root, 'agents');
  const client = new AgentFactoryClient('/unused', root);
  t.after(async () => { client.state.observedChildRuns.dispose(); await rm(root, { recursive: true, force: true }); });
  client.location = async () => ({ home: root, projectId: 'p', agentsRoot });
  for (const name of ['main-a', 'main-a-c10', 'main-a-c2', 'main-a-cx', 'main-b-c1']) await mkdir(join(agentsRoot, name), { recursive: true });
  assert.deepEqual(await client.chatSessionIds('main-a'), ['main-a', 'main-a-c2', 'main-a-c10']);
  assert.deepEqual(await client.chatSessionIds('main-a'), ['main-a', 'main-a-c2', 'main-a-c10']);
  assert.deepEqual(await client.chatSessionIds('main-b'), ['main-b', 'main-b-c1']);
  await mkdir(join(agentsRoot, 'main-a-c3'));
  assert.deepEqual(await client.chatSessionIds('main-a'), ['main-a', 'main-a-c2', 'main-a-c3', 'main-a-c10']);
});

test('a deleted run settles its execution lookup once; an unreadable one is asked again later', async t => {
  const root = '/project';
  const saved = { [root]: [{ chatId: 'chat', title: 'chat', sessionRole: 'conductor', routes: [], outputs: [{ id: 'o', observedAt: 0, runs: [
    { agentId: 'main-gone-c1', runId: 'run-deleted', request: '', messageIds: [], status: 'completed', text: '', final: true },
    { agentId: 'main-live', runId: 'run-unreadable', request: '', messageIds: [], status: 'completed', text: '', final: true }] }] }] };
  const asked = [];
  const flows = new FlowRecordsHost({
    screen: () => undefined,
    storage: () => ({ get: key => key === 'agentFactory.controlCenter.messageFlows' ? saved : undefined, update: async () => {} }),
    runs: () => ({
      runStatus: async () => 'completed',
      runExecution: async (_root, agentId, runId) => {
        asked.push(runId);
        throw runId === 'run-deleted' ? Object.assign(new Error('Run state not found'), { code: 'file_not_found' }) : new Error('unreadable');
      }
    }),
    readTasks: async () => [], ownerMarks: () => undefined, sessionsChanged: () => {}
  });
  t.after(() => flows.dispose());
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await flows.settleFlows(root);
  assert.deepEqual(asked.sort(), ['run-deleted', 'run-unreadable']);
  now += 60 * 60_000;
  await flows.settleFlows(root);
  assert.deepEqual(asked.sort(), ['run-deleted', 'run-unreadable', 'run-unreadable']);
});

test('a run the plugin has no state of fails its execution lookup as a missing file', async t => {
  const client = new AgentFactoryClient('/unused/exec.py', '/unused-project');
  t.after(() => client.state.observedChildRuns.dispose());
  client.runRecords.run = async () => ({ found: false });
  await assert.rejects(client.runExecution('main-gone-c1', 'run-old'), error => error.code === 'file_not_found');
  client.runRecords.run = async () => ({ found: true, run: { agentId: 'other', runId: 'run-old' } });
  await assert.rejects(client.runExecution('main-gone-c1', 'run-old'), /Invalid execution metadata binding/);
  client.runRecords.run = async () => ({ found: true, run: { agentId: 'main-gone-c1', runId: 'run-old', executionOptions: { model: 'm', reasoningEffort: 'high' } } });
  assert.deepEqual(await client.runExecution('main-gone-c1', 'run-old'), { model: 'm', reasoningEffort: 'high' });
});
