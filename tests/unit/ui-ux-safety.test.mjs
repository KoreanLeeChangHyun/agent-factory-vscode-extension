import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, mkdtemp, writeFile, appendFile, mkdir, symlink, rm } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { importTypeScript } from '../support/import-typescript.mjs';
import { locationOf, usePluginRuns } from '../support/plugin-runs.mjs';
import { eventsHeader, publishRunEvents } from '../support/screen-events.mjs';

const require = createRequire(import.meta.url);
async function load(path, overrides = {}) {
  const output = await build({ entryPoints: [path], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['vscode'] });
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, Buffer, URL, process, console,
    setTimeout, clearTimeout, ...overrides, require: name => name === 'vscode' ? overrides.modules?.vscode ?? {} : overrides.modules?.[name] ?? require(name) });
  return module.exports;
}
test('attachment batches retain every file and deduplicate identities past the former 100-file boundary', async () => {
  const source = await readFile('static/js/chat/composer-settings/attachments.js', 'utf8');
  const section = source.slice(source.indexOf('  function addAttachments('), source.indexOf('  async function addDroppedData('));
  const context = { state: { attachments: [] }, imageUploads: new Map(), vscode: { postMessage() { assert.fail('no files need cleanup'); } },
    URL: { revokeObjectURL() {} }, renderAttachments() {}, updateSendButton() {}, persist() {} };
  runInNewContext(section, context);
  const items = Array.from({ length: 301 }, (_, i) => ({ id: 'file-' + i, uri: 'file:///synthetic/' + i, kind: 'file', name: i + '.txt' }));
  context.addAttachments(items); context.addAttachments(items);
  assert.equal(context.state.attachments.length, 301);
  assert.deepEqual(Array.from(context.state.attachments, x => x.uri), items.map(x => x.uri));
});

test('large logs keep byte positions after body eviction, preserve UTF-8 tails, and still support complete replay', async t => {
  // A run's events come from its `events` snapshot (unit E3); the client no longer pages the run log itself
  // (unit 30 마무리 lane 2), so the positions are the snapshot reader's.
  let bytesRead = 0;
  const trackedFs = { ...fs, async open(...args) {
    const handle = await fs.open(...args), read = handle.read.bind(handle);
    handle.read = async (...args) => { const part = await read(...args); bytesRead += part.bytesRead; return part; };
    return handle;
  } };
  const { ScreenClient } = await load('src/infrastructure/agent-factory/screen/screen-client.ts', { modules: { 'node:fs/promises': trackedFs } });
  const root = await mkdtemp(join(tmpdir(), 'af-log-position-')); t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'events', 'agent'), { recursive: true });
  const path = join(root, 'events', 'agent', 'run.jsonl');
  const client = new ScreenClient({ root: async () => root, run: async () => assert.fail('no plugin call for a published snapshot') });
  const line = seq => JSON.stringify({ seq, type: 'message', text: 'x'.repeat(1024) }) + '\n';
  await writeFile(path, JSON.stringify(eventsHeader('agent', 'run')) + '\n' + Array.from({ length: 17000 }, (_, i) => line(i + 1)).join(''));
  const first = await client.events('agent', 'run', 0);
  assert.equal(first.seq, 17000); assert.equal(first.events.length, 17000);
  bytesRead = 0;
  const same = await client.events('agent', 'run', first.seq);
  assert.equal(same.events.length, 0); assert.equal(bytesRead, 0);
  const tail = Buffer.from(JSON.stringify({ seq: 17001, type: 'message', text: '한글 완료' }) + '\n');
  const split = tail.indexOf(Buffer.from('한')) + 1;
  await appendFile(path, tail.subarray(0, split));
  const partial = await client.events('agent', 'run', first.seq);
  assert.equal(partial.seq, first.seq); assert.equal(partial.events.length, 0);
  await appendFile(path, tail.subarray(split)); bytesRead = 0;
  const next = await client.events('agent', 'run', first.seq);
  assert.equal(next.seq, 17001); assert.equal(next.events[0].text, '한글 완료');
  assert.equal(bytesRead, tail.length, 'only the incomplete byte tail is read');
  assert.equal((await client.events('agent', 'run', 0)).events.length, 17001);
  await writeFile(path, JSON.stringify(eventsHeader('agent', 'run')) + '\n' + line(1));
  assert.equal((await client.events('agent', 'run', 0)).seq, 1, 'a replaced snapshot is read from its start');
});

test('local file links confine canonical targets and allow only explicitly selected external files or folders', async t => {
  const { resolveLocalLinkPath } = await importTypeScript('src/modules/control-center/links.ts');
  const root = await mkdtemp(join(tmpdir(), 'af-safe-links-')); t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace'), outside = join(root, 'outside');
  await mkdir(workspace); await mkdir(outside);
  const file = join(workspace, 'valid.txt'), selected = join(outside, 'selected.txt'), other = join(outside, 'other.txt');
  for (const path of [file, selected, other]) await writeFile(path, 'complete contents');
  await symlink(selected, join(workspace, 'escape.txt'));
  assert.equal(await resolveLocalLinkPath('./valid.txt', [workspace]), file);
  for (const path of ['../outside/selected.txt', './escape.txt', workspace]) await assert.rejects(resolveLocalLinkPath(path, [workspace]));
  assert.equal(await resolveLocalLinkPath(selected, [workspace], [{ path: selected, folder: false }]), selected);
  await assert.rejects(resolveLocalLinkPath(other, [workspace], [{ path: selected, folder: false }]));
  assert.equal(await resolveLocalLinkPath(other, [workspace], [{ path: outside, folder: true }]), other);
});

test('host-selected external paths remain pinned after reopening the chat', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-link-selection-')); t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'selected.txt'), second = join(root, 'second.txt');
  await writeFile(file, 'selected contents'); await writeFile(second, 'other selected contents');
  const values = new Map(), posted = [];
  const { ChatAttachments } = await load('src/infrastructure/vscode/chat/chat-attachments.ts', {
    modules: { vscode: { Uri: { parse: uri => ({ fsPath: new URL(uri).pathname }) } } }
  });
  const storage = { get: key => values.get(key), async update(key, value) { await new Promise(resolve => setImmediate(resolve)); values.set(key, value); } };
  const attachments = new ChatAttachments({ workspaceState: storage }, async (_panel, message) => posted.push(message));
  await Promise.all([file, second].map((path, i) => attachments.postAttachments({ state: { panelId: 'selected-chat' }, panel: {} },
    [{ id: i ? 'second' : 'chosen', kind: 'file', name: 'selected.txt', uri: 'file://' + path }])));
  const { resolveLocalLinkPath, LINK_ATTACHMENTS_PREFIX } = await importTypeScript('src/modules/control-center/links.ts');
  const stored = storage.get(LINK_ATTACHMENTS_PREFIX + 'selected-chat');
  assert.equal(stored.chosen.path, file);
  assert.equal(stored.second.path, second, 'concurrent selections must not overwrite one another');
  assert.equal(await resolveLocalLinkPath(file, [], Object.values(stored)), file);
  assert.equal(posted[0].attachments.length, 1);
});

test('undeliverable snapshots are retried, including when postMessage rejects', async () => {
  const { ControlCenterWindows } = await load('src/infrastructure/vscode/windows/control-center-window.ts');
  for (const failure of ['false', 'reject']) {
    let deliver = false;
    const messages = [];
    const windows = new ControlCenterWindows({}, async () => [], async () => {});
    windows.flowHost.scheduleRequests = () => {};
    const { ProjectTaskTracker } = await load('src/modules/control-center/task-delta.ts');
    const center = { ready: true, closed: false, refreshing: false, tasks: new ProjectTaskTracker(), panel: { webview: { async postMessage(message) {
      messages.push(message.type);
      if (message.type !== 'project.tasks') return true;
      if (!deliver && failure === 'reject') throw new Error('fixture transport disconnected');
      return deliver;
    } } } };
    await windows.refresh('/synthetic', center);
    assert.equal(center.tasks.hasPosted, false, 'an undelivered list is posted whole again');
    deliver = true; await windows.refresh('/synthetic', center);
    assert.equal(messages.at(-1), 'project.tasks');
    await windows.refresh('/synthetic', center);
    assert.equal(messages.at(-1), 'project.tasks.unchanged');
  }
});

test('hidden control views stop polling and visible views resume without duplicating timers', async () => {
  const timers = [], cleared = [];
  const { ControlCenterWindows } = await load('src/infrastructure/vscode/windows/control-center-window.ts', {
    setInterval(callback) { const timer = { callback, unref() {} }; timers.push(timer); return timer; },
    clearInterval(timer) { cleared.push(timer); }
  });
  const windows = new ControlCenterWindows({}, async () => [], async () => {});
  let reads = 0; windows.refresh = async () => { reads++; };
  const center = { view: 'performers', root: '/synthetic', panel: { visible: false }, closed: false };
  windows.updateObservation(center); assert.equal(timers.length, 0);
  center.panel.visible = true; windows.updateObservation(center); windows.updateObservation(center);
  assert.equal(timers.length, 1); timers[0].callback(); assert.equal(reads, 1);
  center.panel.visible = false; windows.updateObservation(center); assert.equal(cleared.length, 1);
  timers[0].callback(); assert.equal(reads, 1);
  center.panel.visible = true; windows.updateObservation(center); assert.equal(timers.length, 2);
  center.closed = true; windows.updateObservation(center); assert.equal(cleared.length, 2);
});

test('expensive streaming previews coalesce new fragments and a full render can flush the latest text', async () => {
  // Previews are timeline entries (chat/timeline/entries.js, moved from chat.js at unit E4).
  const source = await readFile('static/js/chat/timeline/entries.js', 'utf8');
  const code = source.slice(source.indexOf('  function schedulePreviewRender('), source.indexOf('  // Parse the whole document'));
  let clock = 0, pendingTimer, frame;
  const item = { id: 'stream', text: 'one' }, painted = [];
  const context = { pendingPreviews: new Set(), previewFrame: undefined, previewTimer: undefined, previewRenderAfter: 0,
    hasTranscriptSelection: () => false, selectionRenderPending: false,
    performance: { now: () => clock }, document: { hidden: false }, requestAnimationFrame(callback) { frame = callback; return 1; },
    setTimeout(callback) { pendingTimer = callback; return 1; }, state: { timeline: [item], autoScroll: false }, followLatest: false, followingLatest: () => false,
    messageElements: new Map([['stream', { querySelector: () => ({}) }]]), messageRenderKeys: new Map(),
    indexedTimeline: () => ({ positions: new Map([['stream', 0]]) }), eventVersion: () => 1,
    renderPreviewMarkdown(_content, text) { painted.push(text); clock += 30; }, scheduleTimelineRender() { assert.fail('no full render needed'); } };
  context.messageRenderKeys.set(context.messageElements.get('stream'), []);
  runInNewContext(code, context);
  context.schedulePreviewRender(item); frame();
  assert.deepEqual(painted, ['one']);
  item.text = 'one two'; context.schedulePreviewRender(item);
  item.text = 'one two three'; context.schedulePreviewRender(item);
  assert.deepEqual(painted, ['one']);
  clock = 150; pendingTimer(); frame();
  assert.deepEqual(painted, ['one', 'one two three']);
  assert.equal(context.pendingPreviews.size, 0);
});

test('child status shares an incremental projection, retains actions beyond 400 deltas and follows a replaced log', async t => {
  // The projection reads the run's events snapshot from where it stopped (unit E3; the run log itself is the plugin's,
  // unit 30 마무리 lane 2): an unchanged snapshot adds no events, an appended one only its new events.
  const { AgentFactoryClient } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/agent-client.ts');
  const { childLatestActivity, childProgressKey } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/children.ts');
  const root = await mkdtemp(join(tmpdir(), 'af-child-projection-')); t.after(() => rm(root, { recursive: true, force: true }));
  const agents = join(root, 'home', 'projects', 'project-0123456789abcdef0123456789abcdef', 'agents');
  const run = join(agents, 'agent', 'runs', 'run'), path = join(run, 'events.jsonl');
  await mkdir(run, { recursive: true });
  const client = usePluginRuns(new AgentFactoryClient('/unused', root));
  client.location = async () => locationOf(agents);
  const pages = [], events = client.screen.events.bind(client.screen);
  client.screen.events = async (...args) => { const page = await events(...args); pages.push(page?.events.length ?? 0); return page; };
  const publish = () => publishRunEvents(agents, root, 'agent', 'run');
  const event = value => JSON.stringify(value) + '\n';
  const action = (id, type = 'item.started') => event({ type, item: { id, type: 'command_execution', command: 'echo ' + id } });
  const delta = event({ type: 'native.delta', stream: 'final', id: 'answer', text: 'x'.repeat(1024) });
  await writeFile(path, action('oldest') + delta.repeat(17000)); publish();
  const activity = await childLatestActivity(client, 'agent', 'run');
  assert.match(activity.text, /oldest/);
  pages.length = 0;
  assert.equal(await childProgressKey(client, 'agent', 'run'), 'ui.finalizing.response');
  assert.match((await childLatestActivity(client, 'agent', 'run')).text, /oldest/);
  assert.deepEqual(pages, [0, 0], 'an unchanged snapshot adds no events');
  await appendFile(path, action('newest') + action('oldest', 'item.completed')); publish(); pages.length = 0;
  assert.match((await childLatestActivity(client, 'agent', 'run')).text, /newest/, 'completion of an older action does not move its first position');
  assert.equal(await childProgressKey(client, 'agent', 'run'), 'ui.analyzing.results');
  assert.deepEqual(pages, [2, 0], 'only the appended events are read');
  // The snapshot is append-only (unit E3): a replaced log's events follow the earlier ones, so the phase follows them
  // while the actions already shown stay.
  await writeFile(path, event({ type: 'turn.started' })); publish();
  assert.equal(await childProgressKey(client, 'agent', 'run'), 'flow.activity.analyzing');
  assert.match((await childLatestActivity(client, 'agent', 'run')).text, /newest/);
});

test('draft persistence reuses all accepted identities without revisiting historical route properties', async t => {
  // Saving moved to chat/timeline/persistence.js (unit E4).
  const script = await readFile('static/js/chat/timeline/persistence.js', 'utf8');
  const helper = script.slice(script.indexOf('  function persistenceMetadata('), script.indexOf('  // Select the existing restoration window'));
  let visits = 0;
  const ids = Array.from({ length: 20000 }, (_, i) => 'message-' + i);
  const tracked = value => new Proxy(value, { get(target, key) { if (Object.hasOwn(target, key)) visits++; return target[key]; } });
  const routes = tracked(Object.fromEntries(ids.map(id => [id, tracked({ status: 'completed', producer: 'fixture', revision: 1 })])));
  const context = { metadataSnapshots: new WeakMap(), immutableSnapshots: new WeakSet(), ids: tracked(ids), routes };
  runInNewContext(helper, context);
  const snapshot = draft => context.persistenceSnapshot({ draft, startedMessageIds: context.persistenceMetadata(context.ids), messageRoutes: context.persistenceMetadata(context.routes) });
  const before = snapshot('old'); visits = 0;
  const after = snapshot('new');
  assert.equal(visits, 0);
  assert.equal(after.startedMessageIds.length, 20000); assert.equal(Object.keys(after.messageRoutes).length, 20000);
  assert.equal(before.messageRoutes, after.messageRoutes);
  context.routes = { ...routes, 'message-0': { status: 'failed', producer: 'fixture', revision: 2 } };
  const updated = snapshot('newer');
  assert.equal(updated.messageRoutes['message-0'].status, 'failed');
  assert.equal(before.messageRoutes['message-0'].status, 'completed', 'the durable snapshot remains immutable');
  t.diagnostic(JSON.stringify({ retainedIds: after.startedMessageIds.length, retainedRoutes: Object.keys(after.messageRoutes).length, draftOnlyMetadataPropertyVisits: 0 }));
});

test('drop and note request identities survive validation and reject malformed correlations', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const requestId = '12345678-1234-1234-1234-123456789abc';
  for (const message of [
    { type: 'attachments.addUris', uris: ['file:///synthetic.txt'], requestId },
    { type: 'notes.list', scope: 'workspace', requestId },
    { type: 'notes.save', scope: 'workspace', requestId, note: { id: 'note-one', title: '', body: '', folder: '', revision: 0 } }
  ]) {
    assert.equal(parseClientMessage(message).requestId, requestId);
    assert.equal(parseClientMessage({ ...message, requestId: 'unsafe\nidentity' }), undefined);
  }
});

test('Host note reconciliation reads behind in-flight writes and echoes both save and read identities', async () => {
  const { NoteStore } = await importTypeScript('src/infrastructure/vscode/settings/note-store.ts');
  const { ControlCenterWindows } = await load('src/infrastructure/vscode/windows/control-center-window.ts');
  const values = new Map(), posted = [];
  let release; const blocked = new Promise(resolve => { release = resolve; });
  const storage = { keys: () => [...values.keys()], get: key => values.get(key), async update(key, value) { await blocked; values.set(key, value); } };
  const windows = new ControlCenterWindows({}, async () => [], async () => {});
  windows.notes = { store: new NoteStore(storage, storage) };
  const center = { panel: { webview: { async postMessage(message) { posted.push(message); return true; } } } };
  const save = windows.notesHost.noteMessage('/synthetic', center, { type: 'notes.save', requestId: 'save-one', scope: 'workspace', note: { id: 'note-one', title: '', body: 'retained content', folder: '', revision: 0 } });
  const read = windows.notesHost.noteMessage('/synthetic', center, { type: 'notes.list', requestId: 'read-one', scope: 'workspace' });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(posted.length, 0);
  release(); await Promise.all([save, read]);
  const saved = posted.find(message => message.type === 'notes.save.result');
  const listed = posted.find(message => message.type === 'notes.list.result');
  assert.equal(saved.requestId, 'save-one'); assert.equal(listed.requestId, 'read-one');
  assert.equal(listed.notes[0].body, 'retained content'); assert.equal(listed.notes[0].revision, 1);
  await windows.notesHost.noteMessage('/synthetic', center, { type: 'notes.save', requestId: 'conflict-one', scope: 'workspace', note: { ...saved.note, revision: 0 } });
  assert.equal(posted.at(-1).requestId, 'conflict-one'); assert.ok(posted.at(-1).error);
});

test('Host URI drops complete both successful and rejected batches with their original correlation', async () => {
  const posted = [];
  const { ChatAttachments } = await load('src/infrastructure/vscode/chat/chat-attachments.ts', { modules: { vscode: {
    Uri: { parse: value => { const uri = new URL(value); return { scheme: uri.protocol.slice(0, -1), path: uri.pathname, fsPath: uri.pathname, toString: () => value }; } },
    workspace: { fs: { stat: async () => ({ type: 1 }) } }, FileType: { Directory: 2 }
  } } });
  const attachments = new ChatAttachments({ workspaceState: { get() {}, async update() {} } }, async (_panel, message) => posted.push(message));
  const managed = { state: { panelId: 'uri-batches' }, panel: {}, imageAttachments: new Map(), imageMutation: Promise.resolve() };
  await attachments.handleMessage(managed, { type: 'attachments.addUris', requestId: 'uri-one', uris: ['file:///synthetic/report.txt'] });
  const accepted = posted.find(message => message.type === 'attachments.add');
  assert.equal(accepted.requestId, 'uri-one'); assert.equal(accepted.attachments.length, 1);
  await attachments.handleMessage(managed, { type: 'attachments.addUris', requestId: 'uri-invalid', uris: ['https://invalid.example/report.txt'] });
  const rejected = posted.filter(message => message.type === 'attachments.add').at(-1);
  assert.equal(rejected.requestId, 'uri-invalid'); assert.equal(rejected.attachments.length, 0);
});
