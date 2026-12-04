import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { importTypeScript } from '../support/import-typescript.mjs';

const { NoteAttachmentStore } = await importTypeScript('src/infrastructure/vscode/attachments/note-attachment-store.ts');
const { NoteStore } = await importTypeScript('src/infrastructure/vscode/settings/note-store.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO2kAAAAASUVORK5CYII=', 'base64');
const plain = value => JSON.parse(JSON.stringify(value));
function storage() {
  const data = new Map();
  return { keys: () => [...data.keys()], get: key => data.get(key), async update(key, value) { data.set(key, value); } };
}
async function temporary(t) {
  const root = await mkdtemp(join(tmpdir(), 'af-note-files-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  return root;
}

test('attachments keep independent binary copies, persist across note reopening and export original bytes', async t => {
  const root = await temporary(t), files = new NoteAttachmentStore(root);
  const original = join(root, '회의 이미지.png');
  await writeFile(original, image);
  const attached = await files.importFile(original);
  const document = join(root, 'meeting.pdf');
  const documentBytes = Buffer.alloc(300_000, 97);
  await writeFile(document, documentBytes);
  const pdf = await files.importFile(document);
  assert.equal(attached.mediaType, 'image/png');
  assert.equal(attached.size, image.length);
  assert.equal(pdf.size, documentBytes.length);
  await unlink(original); await unlink(document);
  const global = storage(), workspace = storage(), notes = new NoteStore(global, workspace);
  const first = await notes.save('workspace', { id: 'one', title: '회의', body: 'Keep the text', revision: 0 });
  const saved = await notes.attach('workspace', first.id, first.revision, [attached, pdf]);
  assert.equal(saved.revision, 2);
  assert.deepEqual((await new NoteStore(global, workspace).list('workspace'))[0], saved);
  assert.equal(await files.preview(attached), 'data:image/png;base64,' + image.toString('base64'));
  assert.equal(await files.preview(pdf), undefined);
  const output = join(root, 'download.pdf');
  await files.export(pdf, output);
  assert.deepEqual(await readFile(output), documentBytes);
  await notes.createFolder('workspace', 'Archive');
  const moved = await notes.save('workspace', { ...saved, folder: 'Archive', title: 'Edited title', body: 'Edited body' });
  assert.deepEqual(moved.attachments, [attached, pdf]);
  const copy = await notes.save('workspace', { ...moved, id: 'copy', revision: 0 });
  await notes.save('workspace', { ...moved, attachments: [] });
  const staleCopy = await notes.save('workspace', { ...moved, id: 'stale-copy', revision: 0 });
  assert.deepEqual(staleCopy.attachments, [attached, pdf], 'A stale editor can save its attachments in a copy after another editor detaches them.');
  assert.deepEqual(copy.attachments, [attached, pdf]);
  assert.deepEqual(await readFile(await files.file(copy.attachments[0])), image);
  assert.deepEqual(await notes.list('global'), []);
});

test('file storage rejects unsafe references, symlinks, directories and missing files without consuming originals', async t => {
  const root = await temporary(t), files = new NoteAttachmentStore(root);
  const source = join(root, 'source.txt');
  await writeFile(source, 'preserve');
  const item = await files.importFile(source);
  for (const patch of [{ id: '../outside' }, { name: '../outside.txt' }, { name: 'bad\\name.txt' }, { size: -1 }]) {
    assert.throws(() => files.path({ ...item, ...patch }), /Invalid/);
  }
  await assert.rejects(files.importFile(root), /regular file/);
  await assert.rejects(files.importFile(join(root, 'missing.txt')));
  const link = join(root, 'source-link.txt');
  await symlink(source, link);
  await assert.rejects(files.importFile(link));
  const stored = files.path(item);
  await unlink(stored); await symlink(source, stored);
  await assert.rejects(files.file(item), /unavailable/);
  assert.equal(await readFile(source, 'utf8'), 'preserve');
});

test('attachment writes protect revisions and scope, and saves use canonical host metadata', async t => {
  const root = await temporary(t), files = new NoteAttachmentStore(root);
  const source = join(root, 'source.txt'); await writeFile(source, 'test');
  const item = await files.importFile(source);
  const notes = new NoteStore(storage(), storage());
  const note = await notes.save('workspace', { id: 'one', title: '', body: '', revision: 0 });
  const saved = await notes.attach('workspace', 'one', note.revision, [item]);
  await assert.rejects(notes.attach('workspace', 'one', note.revision, [item]), /changed/);
  await assert.rejects(notes.save('global', { ...saved, revision: 0 }), /Unknown/);
  const forged = await notes.save('workspace', { ...saved, attachments: [{ ...item, name: 'fake.png', size: 999, mediaType: 'image/png' }] });
  assert.deepEqual(forged.attachments, [item]);
  const preserved = await notes.save('workspace', { id: 'one', title: 'Body-only client', body: 'preserved', revision: forged.revision });
  assert.deepEqual(preserved.attachments, [item]);
});

test('pasted bytes and staged copies join a draft through ordinary saves, survive moving the original and stay scoped', async t => {
  const root = await temporary(t), files = new NoteAttachmentStore(root);
  const global = storage(), workspace = storage(), notes = new NoteStore(global, workspace);
  const draft = await notes.save('workspace', { id: 'draft', title: 'Draft', body: 'Typing continues', revision: 0 });
  const pasted = await files.importBytes('image-20261019-140000.png', image);
  assert.equal(pasted.mediaType, 'image/png');
  assert.equal(pasted.size, image.length);
  const original = join(root, 'dropped.txt'); await writeFile(original, 'dropped original');
  const dropped = await files.importFile(original);
  await rename(original, join(root, 'moved-away.txt'));
  await notes.stage('workspace', [pasted, dropped]);
  assert.equal((await notes.list('workspace'))[0].revision, draft.revision, 'Staging does not change the note revision.');
  assert.deepEqual(await notes.attachment('workspace', dropped.id), dropped);
  assert.equal(await notes.attachment('global', dropped.id), undefined, 'Staged copies stay in their scope.');
  const saved = await notes.save('workspace', { ...draft, body: 'Typing continues, then saves', attachments: [pasted, { ...dropped, name: 'forged.png', size: 1 }] });
  assert.deepEqual(saved.attachments, [pasted, dropped], 'The draft keeps canonical host metadata.');
  assert.equal(await readFile(await files.file(dropped), 'utf8'), 'dropped original', 'The managed copy survives moving the original.');
  assert.equal(await readFile(join(root, 'moved-away.txt'), 'utf8'), 'dropped original', 'The original is never consumed.');
  const reopened = (await new NoteStore(global, workspace).list('workspace'))[0];
  assert.deepEqual(reopened.attachments, [pasted, dropped]);
  assert.equal(reopened.body, 'Typing continues, then saves');
  await assert.rejects(notes.save('global', { id: 'other', title: '', body: '', revision: 0, attachments: [pasted] }), /Unknown/);
  await assert.rejects(notes.stage('workspace', [{ ...pasted, id: '../escape' }]), /Invalid/);
  await assert.rejects(files.importBytes('../escape.txt', Buffer.from('x')), /Invalid/);
  const detached = await notes.save('workspace', { ...saved, attachments: [dropped] });
  assert.deepEqual(detached.attachments, [dropped]);
  assert.deepEqual(await notes.attachment('workspace', pasted.id), pasted, 'A detached copy stays reachable for open editors.');
});

test('attachment protocol validates requests and preserves safe metadata without accepting paths', () => {
  const attachment = { id: '11111111-1111-4111-8111-111111111111', name: 'photo.png', size: 1, mediaType: 'image/png' };
  const add = { type: 'notes.attachment.add', scope: 'workspace', id: 'one', revision: 1, requestId: 'pick-one' };
  assert.deepEqual(parseClientMessage(add), add);
  for (const patch of [{ scope: 'other' }, { revision: -1 }, { revision: 1.5 }, { id: '../x' }, { requestId: '' }]) assert.equal(parseClientMessage({ ...add, ...patch }), undefined);
  for (const action of ['preview', 'open', 'download']) {
    const message = { type: 'notes.attachment.' + action, scope: 'global', id: 'one', attachmentId: attachment.id, requestId: 'file-one' };
    assert.deepEqual(parseClientMessage(message), message);
    assert.equal(parseClientMessage({ ...message, attachmentId: '../outside' }), undefined);
  }
  const message = { type: 'notes.save', scope: 'workspace', note: { id: 'one', title: '', body: '', revision: 0, folder: '', attachments: [attachment] } };
  assert.deepEqual(parseClientMessage(message), message);
  for (const bad of [{ ...attachment, name: '../file.png' }, { ...attachment, size: -1 }, { ...attachment, size: 1.5 }, { ...attachment, name: 'a\0b' }]) {
    assert.equal(parseClientMessage({ ...message, note: { ...message.note, attachments: [bad] } }), undefined);
  }
  assert.equal(parseClientMessage({ ...message, note: { ...message.note, attachments: [attachment, attachment] } }), undefined);
  const imported = { type: 'notes.attachment.import', scope: 'workspace', id: 'one', requestId: 'import-one' };
  for (const valid of [{ uri: 'file:///home/user/a.png' }, { uri: 'vscode-remote://ssh-remote+host/srv/a.txt' }, { uri: 'file:///home/user/a.png', clipboard: true },
    { name: '회의 이미지.png', size: 3, data: Buffer.from('abc').toString('base64') }, { name: 'empty.txt', size: 0, data: '' }]) {
    assert.deepEqual(parseClientMessage({ ...imported, ...valid }), { ...imported, ...valid });
  }
  for (const bad of [{ uri: 'https://example.com/a.png' }, { uri: 'file:///a\nb' }, { uri: 'file:///a', clipboard: 'yes' }, { uri: 'file:///a', data: '' },
    { name: '../a.txt', size: 1, data: 'YQ==' }, { name: 'a.txt', size: 2, data: 'YQ==' }, { name: 'a.txt', size: 1, data: 'Y Q==' }, {}]) {
    assert.equal(parseClientMessage({ ...imported, ...bad }), undefined, JSON.stringify(bad));
  }
  const insert = { type: 'notes.insert', text: 'body', requestId: 'insert-one' };
  assert.deepEqual(parseClientMessage(insert), insert);
  assert.deepEqual(parseClientMessage({ ...insert, scope: 'global', attachmentIds: [attachment.id] }), { ...insert, scope: 'global', attachmentIds: [attachment.id] });
  for (const bad of [{ scope: 'other', attachmentIds: [attachment.id] }, { scope: 'global', attachmentIds: ['../x'] }, { scope: 'global', attachmentIds: [] },
    { scope: 'global', attachmentIds: [attachment.id, attachment.id] }]) assert.equal(parseClientMessage({ ...insert, ...bad }), undefined, JSON.stringify(bad));
});

test('host picker, per-file imports, clipboard limits, lookup and insertion keep notes, originals and scope intact', async t => {
  const root = await temporary(t), attachments = new NoteAttachmentStore(root), store = new NoteStore(storage(), storage());
  const source = join(root, 'image.png'); await writeFile(source, image);
  const initial = await store.save('workspace', { id: 'one', title: 'Note', body: 'Original text', revision: 0 });
  const sourceCode = await readFile(new URL('../../src/modules/control-center/notes.ts', import.meta.url), 'utf8');
  const start = sourceCode.indexOf('export class NotesHost');
  const uri = path => ({ fsPath: path, toString: () => 'file://' + path });
  const context = { join, Buffer, localize: key => key, describeError: error => error.message,
    vscode: { env: {}, window: {}, commands: {}, Uri: { file: uri, parse: value => uri(decodeURIComponent(new URL(value).pathname)) } } };
  runInNewContext(ts.transpileModule(sourceCode.slice(start).replace('export class', 'class') + ' globalThis.NotesHost = NotesHost;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  // The window's notes port (control-center-window.ts notesHost) over the stubbed editor API.
  const { vscode } = context;
  let notes;
  context.center = new context.NotesHost({
    notes: () => notes,
    insert: (root, text, source, files) => notes.insert(root, text, source, files.map(file => ({ uri: vscode.Uri.file(file.path), name: file.name }))),
    pickFiles: async title => (await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFolders: false, canSelectFiles: true, title }))?.map(file => file.toString()),
    remote: () => Boolean(vscode.env.remoteName),
    uriPath: value => vscode.Uri.parse(value, true).fsPath,
    openFile: async path => { await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(path), { preview: true }); },
    saveAs: async path => (await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path) }))?.fsPath,
    notice: async () => {}
  });
  const inserted = [];
  notes = { store, attachments, insert: async (...args) => { inserted.push(args); } };
  const messages = [], center = { panel: { webview: { async postMessage(message) { messages.push(message); } } } };
  const reference = { scope: 'workspace', id: 'one', requestId: 'request-one' };
  context.vscode.window.showOpenDialog = async () => undefined;
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.add', revision: initial.revision });
  assert.deepEqual(plain(messages.at(-1)), { type: 'notes.attachment.result', ...reference }, 'A cancelled picker returns nothing to import.');
  context.vscode.window.showOpenDialog = async () => [uri(source), uri(join(root, 'second.txt'))];
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.add', revision: initial.revision });
  assert.deepEqual(plain(messages.at(-1).uris), ['file://' + source, 'file://' + join(root, 'second.txt')], 'Picked files are imported one by one by the Webview.');
  assert.equal((await store.list('workspace'))[0].revision, initial.revision, 'Picking never changes the note.');

  const before = await readdir(root);
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.import', uri: 'file://' + join(root, 'missing.txt') });
  assert.match(messages.at(-1).error, /ENOENT/);
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.import', uri: 'file://' + root });
  assert.equal(messages.at(-1).error, 'notes.attachment.folder');
  assert.deepEqual(await readdir(root), before, 'Failed imports leave no copies.');
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.import', uri: 'file://' + source });
  const picked = messages.at(-1).attachment;
  assert.equal(picked.mediaType, 'image/png');
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.import', name: 'pasted.txt', size: 5, data: Buffer.from('hello').toString('base64') });
  const pasted = messages.at(-1).attachment;
  assert.equal(await readFile(await attachments.file(pasted), 'utf8'), 'hello');
  await rename(source, join(root, 'moved.png'));
  assert.deepEqual(await readFile(await attachments.file(picked)), image, 'The managed copy outlives moving the original.');
  context.vscode.env.remoteName = 'ssh-remote';
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.import', uri: 'file://' + join(root, 'moved.png'), clipboard: true });
  assert.equal(messages.at(-1).error, 'notes.attachment.clipboard.remote', 'A remote Host never reads clipboard paths of the UI machine.');
  await context.center.noteAttachmentMessage(root, center, { ...reference, type: 'notes.attachment.import', uri: 'file://' + join(root, 'moved.png') });
  assert.ok(messages.at(-1).attachment, 'Dropped and picked URIs still work on a remote Host.');
  delete context.vscode.env.remoteName;

  // Staged copies are previewed and opened before the draft that holds them is saved.
  let opened;
  context.vscode.commands.executeCommand = async (command, target) => { opened = { command, target }; };
  const openRequest = { ...reference, type: 'notes.attachment.open', attachmentId: picked.id };
  await context.center.noteAttachmentMessage(root, center, openRequest);
  assert.equal(opened.command, 'vscode.open');
  assert.equal(opened.target.fsPath, attachments.path(picked));
  await context.center.noteAttachmentMessage(root, center, { ...openRequest, type: 'notes.attachment.preview' });
  assert.equal(messages.at(-1).preview, 'data:image/png;base64,' + image.toString('base64'));
  opened = undefined;
  await context.center.noteAttachmentMessage(root, center, { ...openRequest, scope: 'global' });
  assert.equal(opened, undefined);
  assert.match(messages.at(-1).error, /unavailable/);
  const download = join(root, 'download.png');
  context.vscode.window.showSaveDialog = async () => ({ fsPath: download });
  await context.center.noteAttachmentMessage(root, center, { ...openRequest, type: 'notes.attachment.download' });
  assert.deepEqual(await readFile(download), image);

  // Insert passes the text and each managed copy under its own name to the chat input.
  const saved = await store.save('workspace', { ...initial, attachments: [picked, pasted] });
  await context.center.noteMessage(root, center, { type: 'notes.insert', text: saved.body, requestId: 'insert-one', scope: 'workspace', attachmentIds: [picked.id, pasted.id] });
  assert.deepEqual(plain(messages.at(-1)), { type: 'notes.insert.result', requestId: 'insert-one' });
  assert.equal(inserted.at(-1)[1], 'Original text');
  assert.deepEqual(plain(inserted.at(-1)[3]).map(file => [file.name, file.uri.fsPath]), [['image.png', attachments.path(picked)], ['pasted.txt', attachments.path(pasted)]]);
  await unlink(attachments.path(pasted));
  await context.center.noteMessage(root, center, { type: 'notes.insert', text: 'x', requestId: 'insert-two', scope: 'workspace', attachmentIds: [pasted.id] });
  assert.equal(messages.at(-1).error, 'notes.attachment.missing');
  assert.equal(inserted.length, 1, 'A missing copy stops the insertion instead of inserting part of the note.');
});
