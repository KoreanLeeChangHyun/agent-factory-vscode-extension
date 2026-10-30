import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { importTypeScript } from '../support/import-typescript.mjs';

const { NoteBroker, noteHandoffEnvironment } = await importTypeScript('src/infrastructure/vscode/chat/note-broker.ts');
const { NoteStore } = await importTypeScript('src/infrastructure/vscode/settings/note-store.ts');
const { NoteAttachmentStore } = await importTypeScript('src/infrastructure/vscode/attachments/note-attachment-store.ts');
const { historyPresentation, sharedNotesGuidance, secureValuesGuidance } = await importTypeScript('src/infrastructure/agent-factory/runtime/history-presentation.ts');
const execute = promisify(execFile);
const helper = resolve('static/note-read.py');
function memory() {
  const values = new Map();
  return { keys: () => [...values.keys()], get: key => values.get(key), update: async (key, value) => { values.set(key, value); } };
}

test('real note helper lists, searches, reads and downloads only currently shared notes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'af-notes-test-'));
  const store = new NoteStore(memory(), memory()), files = new NoteAttachmentStore(directory);
  const broker = new NoteBroker(() => store, () => files);
  try {
    const attachment = await files.importBytes('sample.txt', Buffer.from('Shared attachment 한국어'));
    await store.stage('workspace', [attachment]);
    let shared = await store.save('workspace', { id: 'shared', title: 'Shared title', body: 'Reference needle', revision: 0, shared: true, attachments: [attachment] });
    await store.save('workspace', { id: 'private', title: 'Hidden title', body: 'Private needle', revision: 0, attachments: [attachment] });
    await store.save('global', { id: 'global', title: 'Global note', body: 'Global reference', revision: 0, shared: true });
    await Promise.all([broker.start(helper), broker.start(helper)]);
    const env = { ...process.env, ...noteHandoffEnvironment() };
    const call = async (...args) => (await execute('python3', [helper, ...args], { env })).stdout;
    const list = JSON.parse(await call('list', '--scope', 'workspace', '--query', 'needle'));
    assert.deepEqual(list.notes.map(note => note.id), ['shared']);
    assert.ok(!JSON.stringify(list).includes('Hidden'));
    assert.equal(list.notes[0].body, undefined, 'Discovery returns metadata without eagerly loading every body.');
    assert.deepEqual(JSON.parse(await call('list', '--scope', 'workspace', '--query', 'Private')).notes, []);
    assert.deepEqual(JSON.parse(await call('list', '--scope', 'global')).notes.map(note => note.id), ['global']);
    assert.equal(JSON.parse(await call('read', '--scope', 'workspace', '--id', 'shared')).note.body, 'Reference needle');
    for (const id of ['private', 'missing']) await assert.rejects(call('read', '--scope', 'workspace', '--id', id), /Shared note not found/);
    await assert.rejects(call('read', '--scope', 'global', '--id', 'shared'), /Shared note not found/);
    const destination = join(directory, 'download.txt');
    await call('attachment', '--scope', 'workspace', '--id', 'shared', '--attachment-id', attachment.id, '--output', destination);
    assert.equal(await readFile(destination, 'utf8'), 'Shared attachment 한국어');
    await assert.rejects(call('attachment', '--scope', 'workspace', '--id', 'private', '--attachment-id', attachment.id, '--output', join(directory, 'private.txt')), /Shared note not found/);
    await assert.rejects(call('attachment', '--scope', 'workspace', '--id', 'shared', '--attachment-id', attachment.id, '--output', destination), /File exists/);
    shared = await store.save('workspace', { ...shared, shared: false });
    assert.deepEqual(JSON.parse(await call('list', '--scope', 'workspace')).notes, []);
    await assert.rejects(call('read', '--scope', 'workspace', '--id', shared.id), /Shared note not found/);
    await assert.rejects(call('attachment', '--scope', 'workspace', '--id', shared.id, '--attachment-id', attachment.id, '--output', join(directory, 'revoked.txt')), /Shared note not found/);
    const endpoint = env.AGENT_FACTORY_NOTES_URL + '/list?scope=workspace';
    assert.equal((await fetch(endpoint)).status, 403);
    assert.equal((await fetch(endpoint, { headers: { Authorization: 'Bearer ' + '0'.repeat(64) } })).status, 403);
    assert.equal((await fetch(endpoint, { headers: { Authorization: 'Bearer ' + env.AGENT_FACTORY_NOTES_TOKEN, Origin: 'http://example.com' } })).status, 403);
    assert.equal((await fetch(endpoint, { method: 'POST', headers: { Authorization: 'Bearer ' + env.AGENT_FACTORY_NOTES_TOKEN } })).status, 403);
  } finally { broker.dispose(); await rm(directory, { recursive: true, force: true }); }
  assert.deepEqual(noteHandoffEnvironment(), {});
});

test('shared-note access guidance is captured separately from the visible user message', () => {
  const guidance = secureValuesGuidance('/tools/secure.py', ['DEMO']) + sharedNotesGuidance('/tools/notes "copy".py');
  const restored = historyPresentation('사용자 요청' + guidance, 'direct', false);
  assert.equal(restored.text, '사용자 요청');
  assert.equal(restored.submission.guidance, guidance);
  const quoted = 'Example:\n```text' + sharedNotesGuidance(helper) + '```';
  assert.equal(historyPresentation(quoted, 'direct', false).text, quoted);
});
