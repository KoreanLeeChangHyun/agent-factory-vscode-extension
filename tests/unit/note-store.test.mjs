import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { importTypeScript } from '../support/import-typescript.mjs';
const { NoteStore } = await importTypeScript('src/infrastructure/vscode/settings/note-store.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
function storage() {
  const data = new Map();
  return { keys: () => [...data.keys()], get: key => data.get(key), async update(key, value) { data.set(key, value); } };
}
test('AI access is opt-in, searches only shared notes, and rechecks revocation', async () => {
  const global = storage(), workspace = storage();
  await workspace.update('agentFactory.notes.v1.legacy', { id: 'legacy', title: 'Private legacy', body: 'hidden', revision: 1, updatedAt: '2026-01-01' });
  const store = new NoteStore(global, workspace);
  const privateNote = await store.save('workspace', { id: 'private', title: 'Private title', body: 'hidden', revision: 0 });
  let shared = await store.save('workspace', { id: 'shared', title: 'Shared title', body: 'Relevant 한국어', revision: 0, shared: true });
  assert.equal(privateNote.shared, false);
  assert.deepEqual((await store.sharedNotes('workspace')).map(note => note.id), ['shared']);
  assert.deepEqual(await store.sharedNotes('workspace', 'hidden'), []);
  assert.equal((await store.sharedNotes('workspace', '한국어'))[0].id, 'shared');
  assert.equal(await store.sharedNote('workspace', 'legacy'), undefined);
  assert.equal(await store.sharedNote('global', 'shared'), undefined);
  const { shared: omitted, ...oldEditor } = shared;
  assert.equal(omitted, true);
  shared = await store.save('workspace', { ...oldEditor, body: 'Updated' });
  assert.equal(shared.shared, true, 'An older editor does not silently change sharing.');
  await store.save('workspace', { ...shared, shared: false });
  assert.equal(await store.sharedNote('workspace', 'shared'), undefined);
  await assert.rejects(store.save('workspace', { ...shared, shared: true }), /changed in another chat/);
  assert.equal(await store.sharedNote('workspace', 'shared'), undefined);
});
test('note sharing protocol accepts only booleans and preserves explicit unsharing', () => {
  const message = { type: 'notes.save', scope: 'workspace', note: { id: 'one', title: '', body: '', revision: 0 } };
  for (const shared of [true, false]) assert.equal(parseClientMessage({ ...message, note: { ...message.note, shared } }).note.shared, shared);
  for (const shared of ['true', 1, null, {}]) assert.equal(parseClientMessage({ ...message, note: { ...message.note, shared } }), undefined);
});
test('notes center navigation accepts recoverable drafts and rejects malformed or mixed routes', () => {
  const draft = { scope: 'workspace', id: 'draft-one', title: 'Draft', body: 'Unsaved text', revision: 2, folder: 'Notes' };
  const open = { type: 'control.center.open', view: 'notes', draft };
  assert.deepEqual(parseClientMessage(open), open);
  assert.deepEqual(parseClientMessage({ type: 'control.center.open', view: 'notes' }), { type: 'control.center.open', view: 'notes' });
  for (const patch of [{ view: 'unknown' }, { taskId: 'task' }, { draft: {} }, { draft: { ...draft, scope: 'other' } }, { draft: { ...draft, revision: -1 } }]) {
    assert.equal(parseClientMessage({ ...open, ...patch }), undefined);
  }
  assert.equal(parseClientMessage({ type: 'control.center.open', draft }), undefined);
  const insert = { type: 'notes.insert', text: 'All text\n한글', requestId: 'insert-one' };
  assert.deepEqual(parseClientMessage(insert), insert);
  assert.equal(parseClientMessage({ ...insert, text: 3 }), undefined);
  assert.equal(parseClientMessage({ ...insert, requestId: '../x' }), undefined);
  assert.equal(parseClientMessage({ type: 'notes.draft.accepted', id: '../x', scope: 'global' }), undefined);
});
test('notes persist across chats, separate scopes and reject conflicting edits without loss', async () => {
  const global = storage(), workspace = storage();
  const store = new NoteStore(global, workspace);
  const note = { id: 'one', title: 'Prompt', body: 'Keep all text\n한글', revision: 0 };
  const first = await store.save('global', note);
  assert.equal(first.revision, 1);
  assert.deepEqual(await store.list('workspace'), []);
  const reopened = new NoteStore(global, workspace);
  assert.equal((await reopened.list('global'))[0].body, note.body);
  await store.save('workspace', { ...note, body: 'Workspace only' });
  const results = await Promise.allSettled([
    store.save('global', { ...note, revision: 1, body: 'Changed' }),
    store.save('global', { ...note, revision: 1, body: 'Stale' })
  ]);
  assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected']);
  assert.equal((await store.list('global'))[0].body, 'Changed');
  assert.equal((await store.list('workspace'))[0].body, 'Workspace only');
});
test('notes protocol validates storage scope, identifiers and revision', () => {
  const message = { type: 'notes.save', scope: 'global', note: { id: 'one', title: '', body: '', revision: 0 } };
  assert.deepEqual(parseClientMessage(message), {...message, note: {...message.note, folder: ''}});
  assert.equal(parseClientMessage({ ...message, scope: 'other' }), undefined);
  for (const patch of [{ id: '../escape' }, { body: 1 }, { revision: -1 }]) {
    assert.equal(parseClientMessage({ ...message, note: { ...message.note, ...patch } }), undefined);
  }
});

test('folders and moves persist with note content and revision protection', async () => {
 const g=storage(), w=storage(), store=new NoteStore(g,w);
 await store.createFolder('workspace','Projects/Sub');
 assert.deepEqual(await store.folders('workspace'), ['Projects','Projects/Sub']);
 await assert.rejects(store.createFolder('workspace','../escape'));
 await assert.rejects(store.createFolder('workspace','Projects'));
 const note=await store.save('workspace',{id:'n', title:'Title', body:'Keep text', revision:0});
 const moved=await store.save('workspace',{...note,folder:'Projects/Sub'});
 await assert.rejects(store.save('workspace',{...note,folder:''}));
 const restored=new NoteStore(g,w);
 assert.equal((await restored.list('workspace'))[0].folder,'Projects/Sub');
 assert.equal((await restored.list('workspace'))[0].body,'Keep text');
 assert.deepEqual(await restored.folders('global'),[]);
 await restored.save('workspace',{...moved,folder:''});
 assert.equal((await restored.list('workspace'))[0].folder,'');
 assert.equal(parseClientMessage({type:'notes.folder',scope:'workspace',folder:'../x'}),undefined);
});

test('folder moves persist entire subtrees and revisions without touching other scopes or similar prefixes', async () => {
  const global = storage(), workspace = storage(), store = new NoteStore(global, workspace);
  await store.createFolder('workspace', 'Projects/Nested/Empty');
  await store.createFolder('workspace', 'Projects-other');
  await store.createFolder('workspace', 'Archive');
  await store.createFolder('global', 'Projects');
  const original = await store.save('workspace', { id: 'nested', title: '제목', body: 'Keep\nall content', revision: 0, folder: 'Projects/Nested' });
  const sibling = await store.save('workspace', { id: 'sibling', title: 'Other', body: 'Unchanged', revision: 0, folder: 'Projects-other' });
  assert.equal(await store.moveFolder('workspace', 'Projects', 'Archive'), 'Archive/Projects');
  const restored = new NoteStore(global, workspace);
  assert.deepEqual(await restored.folders('workspace'), ['Archive/Projects', 'Archive/Projects/Nested', 'Archive/Projects/Nested/Empty', 'Projects-other', 'Archive']);
  const moved = (await restored.list('workspace')).find(note => note.id === original.id);
  assert.deepEqual(moved, { ...original, folder: 'Archive/Projects/Nested', revision: original.revision + 1 });
  assert.deepEqual((await restored.list('workspace')).find(note => note.id === sibling.id), sibling);
  assert.deepEqual(await restored.folders('global'), ['Projects']);
  await assert.rejects(restored.save('workspace', { ...original, folder: moved.folder }), /changed in another chat/);
  assert.equal(await restored.moveFolder('workspace', 'Archive/Projects', ''), 'Projects');
  assert.equal((await restored.list('workspace')).find(note => note.id === original.id).folder, 'Projects/Nested');
});

test('folder moves reject cycles, collisions and missing paths, and serialize competing moves', async () => {
  const store = new NoteStore(storage(), storage());
  await store.createFolder('workspace', 'Source/Child');
  await store.createFolder('workspace', 'Target/Source');
  const before = await store.folders('workspace');
  for (const [folder, parent] of [['Source', 'Source'], ['Source', 'Source/Child'], ['Source', 'Target'], ['Source', 'missing'], ['missing', ''], ['', 'Target'], ['Source', '../bad']]) {
    await assert.rejects(store.moveFolder('workspace', folder, parent));
    assert.deepEqual(await store.folders('workspace'), before);
  }
  assert.equal(await store.moveFolder('workspace', 'Source/Child', 'Source'), 'Source/Child');
  const results = await Promise.allSettled([store.moveFolder('workspace', 'Source/Child', ''), store.moveFolder('workspace', 'Source/Child', 'Target')]);
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected']);
  assert.deepEqual(await store.folders('workspace'), ['Source', 'Child', 'Target', 'Target/Source']);
});

test('partial folder moves roll back, retain a recovery record on storage outage, and recover after reopening', async () => {
  const global = storage(), workspace = storage(), store = new NoteStore(global, workspace);
  await store.createFolder('workspace', 'Source/Child');
  await store.createFolder('workspace', 'Target');
  await store.save('workspace', { id: 'first', title: 'First', body: 'First body', folder: 'Source', revision: 0 });
  await store.save('workspace', { id: 'second', title: 'Second', body: 'Second body', folder: 'Source/Child', revision: 0 });
  const notes = await store.list('workspace'), folders = await store.folders('workspace');
  const update = workspace.update;
  for (const failAt of [1, 2, 3, 4, 5]) {
    let writes = 0;
    workspace.update = async (key, value) => { if (++writes === failAt) throw new Error('Write failed'); await update(key, value); };
    await assert.rejects(store.moveFolder('workspace', 'Source', 'Target'), /Write failed/);
    assert.deepEqual(await store.list('workspace'), notes);
    assert.deepEqual(await store.folders('workspace'), folders);
  }
  // Memento-like caches can already contain the value when persistence rejects.
  let cachedWrites = 0;
  workspace.update = async (key, value) => { await update(key, value); if (++cachedWrites === 5) throw new Error('Flush failed'); };
  await assert.rejects(store.moveFolder('workspace', 'Source', 'Target'), /Flush failed/);
  assert.deepEqual(await store.list('workspace'), notes);
  assert.deepEqual(await store.folders('workspace'), folders);
  let writes = 0;
  workspace.update = async (key, value) => { if (++writes >= 3) throw new Error('Storage offline'); await update(key, value); };
  await assert.rejects(store.moveFolder('workspace', 'Source', 'Target'), /Storage offline/);
  await assert.rejects(store.list('workspace'), /Storage offline/, 'Partial state is not exposed during failed recovery.');
  workspace.update = update;
  const reopened = new NoteStore(global, workspace);
  assert.deepEqual(await reopened.list('workspace'), notes);
  assert.deepEqual(await reopened.folders('workspace'), folders);
  assert.equal(await reopened.moveFolder('workspace', 'Source', 'Target'), 'Target/Source');
});

test('folder move protocol validates scope, paths and correlation', () => {
  const move = { type: 'notes.folder.move', scope: 'workspace', folder: 'Source/Child', parent: '', requestId: 'move-one' };
  assert.deepEqual(parseClientMessage(move), move);
  for (const patch of [{ scope: 'other' }, { folder: '' }, { folder: '../x' }, { parent: 'a/../b' }, { parent: 1 }, { requestId: '' }]) {
    assert.equal(parseClientMessage({ ...move, ...patch }), undefined);
  }
});

test('control center routes folder moves through the store and correlates success and failure', async () => {
  const source = await readFile(new URL('../../src/modules/control-center/notes.ts', import.meta.url), 'utf8');
  const start = source.indexOf('export class NotesHost');
  const context = {};
  let notes;
  runInNewContext(ts.transpileModule(source.slice(start).replace('export class', 'class') + ' globalThis.NotesHost = NotesHost;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  context.center = new context.NotesHost({ notes: () => notes });
  const store = new NoteStore(storage(), storage()), messages = [];
  await store.createFolder('workspace', 'Source/Child');
  await store.createFolder('workspace', 'Target');
  notes = { store };
  const panel = { panel: { webview: { async postMessage(message) { messages.push(message); } } } };
  const message = { type: 'notes.folder.move', scope: 'workspace', folder: 'Source', parent: 'Target', requestId: 'move-one' };
  await context.center.noteMessage('/project', panel, message);
  assert.equal(messages[0].requestId, message.requestId);
  assert.equal(messages[0].folder, 'Target/Source');
  assert.deepEqual(messages[0].folders, ['Target/Source', 'Target/Source/Child', 'Target']);
  await context.center.noteMessage('/project', panel, { ...message, requestId: 'move-two', folder: 'Target', parent: 'Target/Source' });
  assert.equal(messages[1].requestId, 'move-two');
  assert.match(messages[1].error, /descendants/);
});

test('default folders persist immediately and choose unique sibling names under concurrent requests', async () => {
  const global = storage(), workspace = storage(), store = new NoteStore(global, workspace);
  assert.deepEqual(await Promise.all([
    store.createFolder('workspace', '새 폴더', true),
    store.createFolder('workspace', '새 폴더', true)
  ]), ['새 폴더', '새 폴더 (2)']);
  assert.deepEqual(await new NoteStore(global, workspace).folders('workspace'), ['새 폴더', '새 폴더 (2)']);
  assert.equal(await store.renameEmptyFolder('workspace', '새 폴더 (2)', '프로젝트'), '프로젝트');
  assert.equal(await store.createFolder('workspace', '프로젝트/새 폴더', true), '프로젝트/새 폴더');
  assert.equal(await store.renameEmptyFolder('workspace', '프로젝트/새 폴더', '자료'), '프로젝트/자료');
  assert.equal(await store.createFolder('global', '새 폴더', true), '새 폴더');
  await assert.rejects(store.createFolder('workspace', 'missing/새 폴더', true), /Parent folder/);
});

test('creation-time rename rejects collisions, invalid names and folders populated by another chat without losing data', async () => {
  const store = new NoteStore(storage(), storage());
  await store.createFolder('workspace', 'New folder');
  await store.createFolder('workspace', 'Existing');
  for (const name of ['', ' ', '.', '..', 'nested/path', 'bad\\name', ' bad', 'bad\u0000']) {
    await assert.rejects(store.renameEmptyFolder('workspace', 'New folder', name), /Invalid/);
  }
  await assert.rejects(store.renameEmptyFolder('workspace', 'New folder', 'Existing'), /already exists/);
  await assert.rejects(store.renameEmptyFolder('workspace', 'missing', 'Renamed'), /does not exist/);
  assert.equal(await store.renameEmptyFolder('workspace', 'New folder', 'New folder'), 'New folder');
  const note = await store.save('workspace', { id: 'one', title: 'Keep', body: 'Keep all content', revision: 0, folder: 'New folder' });
  await assert.rejects(store.renameEmptyFolder('workspace', 'New folder', 'Renamed'), /no longer empty/);
  assert.deepEqual(await store.list('workspace'), [note]);
  await store.createFolder('workspace', 'Existing/Child');
  await assert.rejects(store.renameEmptyFolder('workspace', 'Existing', 'Renamed'), /no longer empty/);
  assert.deepEqual(await store.folders('workspace'), ['New folder', 'Existing', 'Existing/Child']);
  assert.deepEqual(await store.folders('global'), []);
});

test('failed folder-name writes preserve the saved default and allow retry', async () => {
  const workspace = storage();
  const store = new NoteStore(storage(), workspace);
  await store.createFolder('workspace', 'New folder');
  const update = workspace.update;
  workspace.update = async () => { throw new Error('Write failed'); };
  await assert.rejects(store.renameEmptyFolder('workspace', 'New folder', 'Renamed'), /Write failed/);
  assert.deepEqual(await store.folders('workspace'), ['New folder']);
  workspace.update = update;
  assert.equal(await store.renameEmptyFolder('workspace', 'New folder', 'Renamed'), 'Renamed');
  assert.deepEqual(await store.folders('workspace'), ['Renamed']);
});

test('folder creation and rename messages validate names, scope and request correlation', () => {
  const create = { type: 'notes.folder.create', scope: 'workspace', parent: '', name: '새 폴더', requestId: 'create-one' };
  const rename = { type: 'notes.folder.rename', scope: 'workspace', folder: '새 폴더', name: '자료', requestId: 'rename-one' };
  for (const message of [create, rename]) {
    assert.deepEqual(parseClientMessage(message), message);
    for (const patch of [{ scope: 'other' }, { requestId: '' }, { name: '..' }, { name: 'a/b' }, { name: ' bad' }, { name: '' }]) {
      assert.equal(parseClientMessage({ ...message, ...patch }), undefined);
    }
  }
  assert.equal(parseClientMessage({ ...create, parent: '../bad' }), undefined);
  assert.equal(parseClientMessage({ ...rename, folder: '' }), undefined);
});

test('note insertion uses the originating chat or an explicit project-local choice without sending a message', async () => {
  // The owner window's creation moved from the chat panel manager to its control-center part (unit 30 lane 3).
  const source = await readFile(new URL('../../src/infrastructure/vscode/chat/panels/control-center.ts', import.meta.url), 'utf8');
  const method = source.slice(source.indexOf('  public windows():'), source.indexOf('  public async workChatMessage('));
  let access, choice, pickerCalls = 0;
  const panels = new Map();
  const makePanel = (panelId, projectRoot) => {
    const messages = [];
    const panel = { disposed: false, state: { panelId, projectRoot, title: panelId }, messages, panel: { reveal() {}, webview: { async postMessage(message) { messages.push(message); return true; } } } };
    panels.set(panelId, panel); return panel;
  };
  const a = makePanel('chat-a', '/projects/A'), b = makePanel('chat-b', '/projects/A'), other = makePanel('chat-other', '/projects/B');
  const context = { NoteStore, NoteAttachmentStore: class {}, localize: key => key, modelAliasReader: () => async () => ({}), ControlCenterWindows: class { constructor(...args) { access = args.find(arg => typeof arg?.insert === 'function');
      // Bridges wired after construction (work chat, request tracking, ...) are not under test here.
      return new Proxy(this, { get: (target, key) => key in target ? target[key] : () => undefined }); } }, DocumentLibrary: class {}, ArchifyEditor: {}, pluginScriptsDirectory: async () => '', dirname: path => path,
    vscode: { workspace: { workspaceFolders: [{ uri: { fsPath: '/projects/A' } }] }, window: { async showQuickPick(items) { pickerCalls++; assert.deepEqual([...items.map(item => item.label)], ['chat-a', 'chat-b']); return items.find(item => item.label === choice); } } } };
  runInNewContext(ts.transpileModule('class Manager { ' + method + ' } globalThis.manager = new Manager();', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  Object.assign(context.manager, { panels, context: { globalState: storage(), workspaceState: storage(), globalStorageUri: { fsPath: '/test-storage' } }, async post(panel, message) { await panel.webview.postMessage(message); },
    // Creating the windows names each chat's flow; these chats have no saved state to rename.
    savedAgents: () => [], conductors: { renameFlowChat() {} } });
  context.manager.host = context.manager;
  context.manager.windows();
  await access.insert('/projects/A', 'Keep all text\n한글', 'chat-a');
  assert.equal(a.messages[0].type, 'composer.reference');
  assert.equal(a.messages[0].text, 'Keep all text\n한글');
  assert.equal(pickerCalls, 0);
  await assert.rejects(access.insert('/projects/A', 'wrong project', 'chat-other'), /notes.chat.closed/);
  a.disposed = true;
  await assert.rejects(access.insert('/projects/A', 'closed source', 'chat-a'), /notes.chat.closed/);
  a.disposed = false;
  choice = 'chat-b'; await access.insert('/projects/A', 'Explicit choice');
  assert.equal(b.messages[0].text, 'Explicit choice');
  choice = undefined; await access.insert('/projects/A', 'Cancelled choice');
  assert.equal(b.messages.length, 1);
  assert.equal(other.messages.length, 0);
  assert.equal([...panels.values()].flatMap(panel => panel.messages).some(message => message.type === 'chat.send'), false);
});
