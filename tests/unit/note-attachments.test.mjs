import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { importTypeScript } from '../support/import-typescript.mjs';

const { NoteAttachmentStore } = await importTypeScript('src/infrastructure/vscode/attachments/note-attachment-store.ts');
const { NoteStore } = await importTypeScript('src/infrastructure/vscode/settings/note-store.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jO2kAAAAASUVORK5CYII=', 'base64');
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
});

test('host picker cancellation, concurrent edits, partial copy failure and attachment lookup preserve notes and scope', async t => {
  const root = await temporary(t), attachments = new NoteAttachmentStore(root), store = new NoteStore(storage(), storage());
  const source = join(root, 'image.png'); await writeFile(source, image);
  const initial = await store.save('workspace', { id: 'one', title: 'Note', body: 'Original text', revision: 0 });
  const sourceCode = await readFile(new URL('../../src/infrastructure/vscode/windows/control-center-window.ts', import.meta.url), 'utf8');
  const start = sourceCode.indexOf('  private async noteAttachmentMessage('), end = sourceCode.indexOf('\n  public ', start);
  const context = { join, describeError: error => error.message, vscode: { window: {}, commands: {}, Uri: { file: fsPath => ({ fsPath }) } } };
  runInNewContext(ts.transpileModule('class Center {' + sourceCode.slice(start, end) + '} globalThis.center = new Center();', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  context.center.notes = { store, attachments };
  const messages = [], center = { panel: { webview: { async postMessage(message) { messages.push(message); } } } };
  const request = { type: 'notes.attachment.add', scope: 'workspace', id: 'one', revision: initial.revision, requestId: 'add-one' };
  context.vscode.window.showOpenDialog = async () => undefined;
  await context.center.noteAttachmentMessage(root, center, request);
  assert.equal(messages.at(-1).error, undefined);
  assert.equal((await store.list('workspace'))[0].revision, 1);
  const before = await readdir(root);
  context.vscode.window.showOpenDialog = async () => [{ fsPath: source }, { fsPath: join(root, 'missing') }];
  await context.center.noteAttachmentMessage(root, center, request);
  assert.ok(messages.at(-1).error);
  assert.deepEqual(await readdir(root), before, 'Partial import failure removes only newly copied files.');
  context.vscode.window.showOpenDialog = async () => {
    await store.save('workspace', { ...initial, body: 'Another editor' });
    return [{ fsPath: source }];
  };
  await context.center.noteAttachmentMessage(root, center, request);
  assert.match(messages.at(-1).error, /changed/);
  assert.deepEqual(await readdir(root), before);
  assert.equal((await store.list('workspace'))[0].body, 'Another editor');
  context.vscode.window.showOpenDialog = async () => [{ fsPath: source }];
  await context.center.noteAttachmentMessage(root, center, { ...request, revision: 2 });
  const saved = messages.at(-1).note;
  assert.equal(saved.attachments.length, 1);
  let opened;
  context.vscode.commands.executeCommand = async (command, uri) => { opened = { command, uri }; };
  const openRequest = { type: 'notes.attachment.open', scope: 'workspace', id: 'one', attachmentId: saved.attachments[0].id, requestId: 'open-one' };
  await context.center.noteAttachmentMessage(root, center, openRequest);
  assert.equal(opened.command, 'vscode.open');
  assert.equal(opened.uri.fsPath, attachments.path(saved.attachments[0]));
  opened = undefined;
  await store.save('global', { id: 'one', title: 'Global', body: '', revision: 0 });
  await context.center.noteAttachmentMessage(root, center, { ...openRequest, scope: 'global' });
  assert.equal(opened, undefined);
  assert.match(messages.at(-1).error, /unavailable/);
  const download = join(root, 'download.png');
  context.vscode.window.showSaveDialog = async () => ({ fsPath: download });
  await context.center.noteAttachmentMessage(root, center, { ...openRequest, type: 'notes.attachment.download' });
  assert.deepEqual(await readFile(download), image);
});
