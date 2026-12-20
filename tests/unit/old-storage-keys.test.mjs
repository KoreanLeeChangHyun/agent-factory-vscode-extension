import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginDesignationCommand } from '../support/plugin-designation.mjs';
import { pluginOwnerCommands } from '../support/plugin-owners.mjs';

// Unit 30 (사용자님 2026-12-03, message 8a5f46ba, "2"): the storage keys the extension kept after units E8, E9 and E10
// moved their values into the plugin are removed now, each one only after the plugin confirmed it holds the project's
// value. Without that confirmation the key stays for the next start; running the removal again changes nothing.
const { forgetProjectEntries } = await importTypeScript('src/common/old-keys.ts');
const { ConductorDesignations, CONDUCTOR_CHATS_KEY, CONDUCTOR_ENABLED_KEY } = await importTypeScript('src/modules/conductor/index.ts');
const { OLD_OWNER_COUNT_KEY, ProjectOwners, pluginOwnerSet } = await importTypeScript('src/modules/owners/index.ts');
const { DocsAudit } = await importTypeScript('src/modules/control-center/index.ts');

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function memento(initial) {
  const map = new Map(Object.entries(structuredClone(initial)));
  const writes = [];
  return { map, writes, get: key => map.get(key), async update(key, value) { writes.push(key); if (value === undefined) map.delete(key); else map.set(key, value); } };
}

test('a project entry leaves its old key, other projects keep theirs, and the empty key goes; again changes nothing', async () => {
  const store = memento({ a: { '/p': 1, '/q': 2 }, b: { '/p': true }, c: 'not a map' });
  assert.equal(await forgetProjectEntries(store, ['a', 'b', 'c', 'missing'], '/p'), true);
  assert.deepEqual(plain(store.map.get('a')), { '/q': 2 });
  assert.equal(store.map.has('b'), false, 'an emptied map is removed');
  assert.equal(store.map.get('c'), 'not a map', 'a value of another shape is left alone');
  const writes = store.writes.length;
  assert.equal(await forgetProjectEntries(store, ['a', 'b', 'c', 'missing'], '/p'), false);
  assert.equal(store.writes.length, writes, 'nothing is written the second time');
  assert.equal(await forgetProjectEntries(undefined, ['a'], '/p'), false, 'no store, nothing to do');
});

// E8: `agentFactory.mainChat.conductorChats` / `conductorEnabled` (workspaceState) → plugin `conductor.json`.
function designations(workspace, command) {
  const store = memento(workspace);
  const host = {
    command: async () => command, flows: () => [], kept: () => store,
    agentOf: () => 'main-0775', listed: () => true, removed: () => false, deleted: () => [], demote: async () => {}
  };
  return { store, designations: new ConductorDesignations(host) };
}

test('E8: the kept designation is imported, then its project entries are removed; a second start finds nothing to remove', async t => {
  const plugin = pluginDesignationCommand(() => ['main-0775']);
  t.after(() => plugin.dispose());
  const workspace = { [CONDUCTOR_CHATS_KEY]: { '/p': 'chat-1', '/other': 'chat-9' }, [CONDUCTOR_ENABLED_KEY]: { '/p': false } };
  const first = designations(workspace, plugin.command);
  // The plugin binds the project from its own fixture; the window asks for '/p'.
  await first.designations.read('/p');
  assert.deepEqual([plugin.record().chatId, plugin.record().enabled], ['chat-1', false], 'imported OFF as it was');
  assert.deepEqual(plain(first.store.map.get(CONDUCTOR_CHATS_KEY)), { '/other': 'chat-9' }, 'another project keeps its entry');
  assert.equal(first.store.map.has(CONDUCTOR_ENABLED_KEY), false);
  assert.equal(first.designations.chatId('/p'), 'chat-1', 'the plugin record answers');
  // A later start with what is left: the plugin already holds the record, nothing is imported or written again.
  const ons = plugin.calls.filter(call => call[0] === 'conductor-on').length;
  const second = designations(Object.fromEntries(first.store.map), plugin.command);
  await second.designations.read('/p');
  assert.equal(plugin.calls.filter(call => call[0] === 'conductor-on').length, ons);
  assert.deepEqual(second.store.writes, []);
});

test('E8: while the runtime cannot be reached nothing is imported and the old keys stay', async () => {
  const workspace = { [CONDUCTOR_CHATS_KEY]: { '/p': 'chat-1' }, [CONDUCTOR_ENABLED_KEY]: { '/p': true } };
  const { store, designations: shown } = designations(workspace, undefined);
  assert.equal(await shown.read('/p'), undefined);
  assert.equal(await shown.read('/p'), undefined);
  assert.deepEqual(plain(Object.fromEntries(store.map)), workspace);
  assert.equal(shown.chatId('/p'), 'chat-1', 'the kept value is still shown until the plugin answers');
});

// E9: `agentFactory.controlCenter.flowSessionLimit` (globalState) → plugin `owners.json` limit.
function owners(saved, port) {
  const store = memento(saved);
  const warnings = [];
  const project = new ProjectOwners({
    chats: () => [], kept: () => store,
    changed: () => {}, unavailable: () => new Error('unavailable'), warn: (event, fields) => warnings.push([event, fields])
  });
  project.setPort(port);
  return { store, project, warnings };
}

test('E9: the saved owner count is handed over, then removed once the plugin records a limit; again changes nothing', async t => {
  const plugin = pluginOwnerCommands();
  t.after(() => plugin.dispose());
  const first = owners({ [OLD_OWNER_COUNT_KEY]: { '/p': 2, '/q': 4 } }, async () => pluginOwnerSet(plugin.command));
  await first.project.refresh('/p');
  assert.equal(plugin.view().limit.count, 2);
  assert.deepEqual(plain(first.store.map.get(OLD_OWNER_COUNT_KEY)), { '/q': 4 });
  const second = owners(Object.fromEntries(first.store.map), async () => pluginOwnerSet(plugin.command));
  await second.project.refresh('/p');
  assert.equal(plugin.view().limit.count, 2, 'the plugin keeps its limit');
  assert.deepEqual(second.store.writes, []);
});

test('E9: when the plugin cannot be reached the saved owner count stays', async () => {
  const saved = { [OLD_OWNER_COUNT_KEY]: { '/p': 2 } };
  const { store, project, warnings } = owners(saved, async () => undefined);
  await project.refresh('/p');
  await project.refresh('/p');
  assert.deepEqual(plain(Object.fromEntries(store.map)), saved);
  assert.equal(warnings[0][0], 'owners.adopt.failed');
});

test('E9: a chat whose numbers the plugin refuses (its sessions were deleted) does not stop the other chats\' hand-over', async t => {
  // 사용자님 2026-12-05, message 7e505fb8: a deleted conductor chat is no longer in the plugin's view, so the window offers
  // its numbers again; the plugin refuses them (`owner_number_unknown`) and the live chat must still be handed over.
  const plugin = pluginOwnerCommands({ started: ['main-live', 'main-live-c1'] });
  t.after(() => plugin.dispose());
  const chat = (chatId, primary, numbers) => ({ chatId, sessionRole: 'conductor', sessionNumbers: numbers, routes: [{ agentId: primary }], outputs: [] });
  const warnings = [];
  const project = new ProjectOwners({
    chats: () => [chat('gone', 'main-gone', { 'main-gone': 'A01' }), chat('live', 'main-live', { 'main-live': 'A02', 'main-live-c1': 'A03' })],
    kept: () => memento({}), changed: () => {}, unavailable: () => new Error('unavailable'), warn: (event, fields) => warnings.push([event, fields])
  });
  project.setPort(async () => pluginOwnerSet(async args => {
    if (args[0] === 'numbers' && args.includes('owners-main-gone')) throw Object.assign(new Error('not an owner'), { code: 'owner_number_unknown' });
    return plugin.command(args);
  }));
  await project.refresh('/p');
  const live = plugin.view().chats.find(item => item.room === 'owners-main-live');
  assert.deepEqual(live.owners.map(owner => [owner.agentId, owner.number]), [['main-live', 'A02'], ['main-live-c1', 'A03']]);
  assert.deepEqual(warnings.filter(([event]) => event === 'owners.adopt.failed'), []);
});

// E10: `agentFactory.mainChat.docsAudit.records` (workspaceState, per project) → plugin `docs-audit.json`.
function audits(answer, records, projects = []) {
  const store = memento({ 'agentFactory.mainChat.docsAudit.records': records });
  const calls = [];
  const view = { schedule: { interval: 'off' }, due: false, checkIntervalMs: 60_000, request: '', records: [] };
  const client = { docsAudit: async action => { calls.push(action); if (action === 'docs-audit-import') return answer(view); return view; }, status: async () => ({ status: 'unknown' }) };
  const audit = new DocsAudit({
    client: async () => client, documentsChanged: () => {},
    kept: () => store, projects: () => projects
  });
  return { store, calls, audit, view };
}

test('E10: the kept check records are removed after the plugin answers the import, taken now or held before', async () => {
  const record = { messageId: 'm', requestedAt: 1, agentId: 'main-a' };
  for (const imported of [true, false]) {
    const { store, calls, audit } = audits(async view => ({ ...view, imported }), { '/p': [record], '/q': [record] });
    await audit.view('/p');
    assert.deepEqual(calls, ['docs-audit-import', 'docs-audit']);
    assert.deepEqual(plain(store.map.get('agentFactory.mainChat.docsAudit.records')), { '/q': [record] }, `imported: ${imported}`);
    await audit.view('/p');
    assert.deepEqual(calls, ['docs-audit-import', 'docs-audit', 'docs-audit'], 'imported once per host session');
  }
});

test('E10: a failed or unconfirmed import keeps the records for the next start', async () => {
  const record = { messageId: 'm', requestedAt: 1, agentId: 'main-a' };
  const failed = audits(async () => { throw new Error('plugin refused'); }, { '/p': [record] });
  await assert.rejects(failed.audit.view('/p'), /plugin refused/);
  assert.deepEqual(plain(failed.store.map.get('agentFactory.mainChat.docsAudit.records')), { '/p': [record] });
  const unconfirmed = audits(async () => ({ schedule: { interval: 'off' }, due: false, checkIntervalMs: 1, request: '', records: [] }), { '/p': [record] });
  await unconfirmed.audit.view('/p');
  assert.deepEqual(plain(unconfirmed.store.map.get('agentFactory.mainChat.docsAudit.records')), { '/p': [record] }, 'an answer without `imported` is not taken as confirmation');
  assert.deepEqual(unconfirmed.store.writes, []);
});

test('E10: the workspace schedule goes when every known project has its record, and stays while one has not', async () => {
  const schedule = { interval: 'custom', hours: 3, lastRunAt: 0 };
  const answer = async view => ({ ...view, imported: true });
  const two = audits(answer, { '/p': [] }, ['/p', '/q']);
  two.store.map.set('agentFactory.mainChat.docsAudit', schedule);
  await two.audit.view('/p');
  assert.deepEqual(plain(two.store.map.get('agentFactory.mainChat.docsAudit')), schedule, '/q has not taken it yet');
  await two.audit.view('/q');
  assert.equal(two.store.map.has('agentFactory.mainChat.docsAudit'), false, 'both projects hold it now');
  assert.equal(two.store.map.has('agentFactory.mainChat.docsAudit.records'), false);
  const writes = two.store.writes.length;
  await two.audit.view('/p'); await two.audit.view('/q');
  assert.equal(two.store.writes.length, writes, 'nothing is written again');
});
