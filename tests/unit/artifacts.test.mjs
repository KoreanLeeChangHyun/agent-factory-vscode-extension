import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { ArtifactsHost, listArguments } = await importTypeScript('src/modules/artifacts/index.ts');

const ID = 'art-20261221T010203123456Z-0123abcd';
const call = (op, args = {}) => ({ type: 'artifact.call', requestId: 'r1', op, args });

test('artifact calls are validated before the host sees them', () => {
  assert.deepEqual(parseClientMessage(call('show', { id: ID, version: 2 })), call('show', { id: ID, version: 2 }));
  assert.deepEqual(parseClientMessage(call('list', { query: 'erd', kind: 'html', domain: 'interactive' })).args, { query: 'erd', kind: 'html', domain: 'interactive' });
  assert.equal(parseClientMessage(call('show', { id: 'file:output/report__v1.md' })).args.id, 'file:output/report__v1.md');
  assert.equal(parseClientMessage(call('reveal', { id: ID, ownerAgentId: 'main-a' })).op, 'reveal');
  for (const bad of [call('delete', { id: ID }), call('show', { id: '../../etc/passwd' }), call('show', { id: 'file:output/../x' }),
    call('show', { id: ID, version: 0 }), call('list', { kind: 'exe' }), call('export', { id: ID, format: 'png', dataUrl: 'data:text/html,<x>' }),
    call('comment', { id: ID, text: 'x'.repeat(8001) }), { type: 'artifact.call', requestId: 'r 1', op: 'list', args: {} }]) {
    assert.equal(parseClientMessage(bad), undefined, JSON.stringify(bad).slice(0, 80));
  }
  assert.deepEqual(parseClientMessage(call('show', { id: ID, extra: 'dropped' })).args, { id: ID }, 'Unknown arguments never reach the host');
  assert.deepEqual(listArguments({ query: '  erd ', kind: 'html', domain: 'interactive' }).slice(0, 7), ['list', '--query', 'erd', '--type', 'html', '--domain', 'interactive']);
});

/** Chats and an `artifact.py` double: each command is recorded and answered from `answers`. */
function fixture(runtimeRoot, answers = {}) {
  const posted = [], commands = [], revealed = [];
  const panels = [{ id: 'owner', agent: 'main-a' }, { id: 'other', agent: 'main-b' }, { id: 'elsewhere', agent: 'main-a', project: '/other' }];
  const client = {
    runtimeRoot: async () => runtimeRoot,
    command: async items => { commands.push(items); const answer = answers[items[0]]; return typeof answer === 'function' ? answer(items) : answer ?? {}; }
  };
  const host = new ArtifactsHost({
    panels: () => panels, agentOf: panel => panel.agent, projectOf: panel => panel.project ?? '/project', disposed: () => false,
    post: async (panel, message) => { posted.push([panel.id, message]); }, connect: async () => ({ client, projectRoot: '/project' }),
    diagram: async () => ({ svg: '<svg/>', styles: '' }), saveDialog: async () => undefined, open: async () => undefined,
    browser: async () => undefined, reveal: panel => revealed.push(panel.id)
  });
  return { host, panels, posted, commands, revealed };
}

test('host operations run artifact.py as the Human and reply with the request id', async () => {
  const root = await mkdtemp(join(tmpdir(), 'af-artifacts-unit-'));
  try {
    const image = join(root, 'shot.png');
    await writeFile(image, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const shows = { [ID]: { artifact: { id: ID, type: 'image', versions: [{ version: 1 }] }, absolutePath: image } };
    const { host, posted, commands, panels } = fixture(root, { show: items => shows[items[2]], update: () => ({ version: { version: 2 } }) });
    await host.handle(panels[0], call('show', { id: ID }));
    const reply = posted.at(-1)[1];
    assert.equal(reply.type, 'artifact.reply');
    assert.equal(reply.ok, true);
    assert.match(reply.data.dataUrl, /^data:image\/png;base64,/);
    await host.handle(panels[0], call('save', { id: ID, content: '# edited' }));
    const update = commands.find(items => items[0] === 'update');
    assert.deepEqual([update[1], update[2], update.at(-2), update.at(-1)], ['--id', ID, '--actor', 'human']);
    assert.ok(update.includes('--content-file'), 'Edited text goes through a file, never the command line');
    await host.handle(panels[0], call('forward', { ownerAgentId: 'main-b', text: '아티팩트 의견' }));
    assert.deepEqual(posted.find(([panel, message]) => panel === 'other' && message.type === 'artifact.request')[1], { type: 'artifact.request', text: '아티팩트 의견' });
    assert.equal(posted.at(-1)[1].data.delivered, true);
    await host.handle(panels[0], call('forward', { ownerAgentId: 'main-z', text: 'x' }));
    assert.equal(posted.at(-1)[1].data.delivered, false, 'A closed owner chat leaves the comment to the sending chat');
    const failing = fixture(root, { show: () => { throw new Error('artifact_not_found'); } });
    await failing.host.handle(failing.panels[0], call('show', { id: ID }));
    assert.deepEqual([failing.posted.at(-1)[1].ok, failing.posted.at(-1)[1].error], [false, 'artifact_not_found']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a new version opens in the owner chat only; a Human edit and other chats only refresh', async () => {
  const root = await mkdtemp(join(tmpdir(), 'af-artifacts-unit-'));
  try {
    const folder = join(root, 'artifacts');
    await mkdir(folder);
    let versions = [{ version: 1, author: { kind: 'owner' } }];
    const show = () => ({ artifact: { id: ID, title: '설계', source: { agentId: 'work-x', ownerAgentId: 'main-a' }, versions } });
    const { host, posted, panels } = fixture(root, { list: () => ({ artifacts: [{ id: ID, latest: { version: 1 } }] }), show });
    await host.handle(panels[0], call('watch'));
    const changed = () => posted.filter(([, message]) => message.type === 'artifact.changed');
    versions = [...versions, { version: 2, author: { kind: 'helper' } }];
    await writeFile(join(folder, ID + '.json'), '{}');
    for (let wait = 0; wait < 50 && changed().length < 2; wait++) await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(changed().map(([panel, message]) => [panel, message.version, message.open]), [['owner', 2, true], ['other', 2, false]]);
    versions = [...versions, { version: 3, author: { kind: 'user' } }];
    await writeFile(join(folder, ID + '.json'), '{ }');
    for (let wait = 0; wait < 50 && changed().length < 4; wait++) await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(changed().slice(2).map(([panel, message]) => [panel, message.version, message.open]), [['owner', 3, false], ['other', 3, false]]);
    host.dispose();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a reveal for a closed owner chat waits for that chat to start watching', async () => {
  const root = await mkdtemp(join(tmpdir(), 'af-artifacts-unit-'));
  try {
    const { host, panels, posted, revealed } = fixture(root, { list: () => ({ artifacts: [] }) });
    assert.equal(await host.reveal('/project', ID, 'main-a', 2), true);
    assert.deepEqual([revealed.at(-1), posted.at(-1)], ['owner', ['owner', { type: 'artifact.reveal', id: ID, version: 2 }]]);
    assert.equal(await host.reveal('/project', ID, 'main-new'), false);
    panels.push({ id: 'opened', agent: 'main-new' });
    await host.handle(panels.at(-1), call('watch'));
    assert.deepEqual(posted.find(([panel]) => panel === 'opened'), ['opened', { type: 'artifact.reveal', id: ID }]);
    assert.equal(await host.reveal('/nowhere', ID), false, 'No chat of that project');
    host.dispose();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('the panel diff lists changed lines with context in unified form', async () => {
  const context = { globalThis: {} };
  context.globalThis.AgentFactoryChat = {};
  vm.runInNewContext(await readFile('static/js/chat/artifacts/diff.js', 'utf8'), context);
  const diff = context.globalThis.AgentFactoryChat.artifactDiff();
  const before = Array.from({ length: 12 }, (_, index) => 'line ' + index).join('\n');
  const after = before.replace('line 5', 'line five').replace('line 11', 'line 11\nline 12');
  const text = diff.unified(before, after, 'docs/artifact/output/a__v2.md');
  assert.match(text, /^diff --git a\/docs\/artifact\/output\/a__v2\.md b\/docs\/artifact\/output\/a__v2\.md/);
  assert.match(text, /\n-line 5\n\+line five\n/);
  assert.match(text, /\n\+line 12/);
  assert.match(text, /\n line 2\n/, 'Three lines of context before a change');
  assert.equal(diff.unified('same', 'same', 'x.md').includes('@@'), false, 'Equal versions have no hunk');
});
