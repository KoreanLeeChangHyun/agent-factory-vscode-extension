import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, writeFile, rm, symlink, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { importTypeScript } from '../support/import-typescript.mjs';
import { publishRunEvents } from '../support/screen-events.mjs';

const { imageOf } = await importTypeScript('src/infrastructure/agent-factory/runtime/runs/events.ts');
const { ChatOutputPresenter } = await importTypeScript('src/modules/chat/output-presenter.ts');
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { AgentFactoryClient } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/agent-client.ts');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const event = (item, type = 'item.completed') => ({ type, item: { id: 'image-one', type: 'imageGeneration', status: 'completed', ...item } });

// Which provider events are images is the plugin's rule (runtime/screen/images.py, unit E3): the run's events snapshot
// carries `image` events, and the live display shows them. These checks go through both, as a running run does.
const home = await mkdtemp(join(tmpdir(), 'af-image-home-'));
process.env.AGENT_FACTORY_HOME = home;
test.after(() => rm(home, { recursive: true, force: true }));
const agentsRoot = root => join(home, 'projects', 'project-' + createHash('sha256').update(root).digest('hex').slice(0, 32), 'agents');
let runs = 0;

/** The images a running run's display shows for these provider events, with `project` as the run's working directory. */
async function shown(project, ...events) {
  const runId = `run-image-${++runs}`;
  const log = join(agentsRoot(project), 'main-images', 'runs', runId, 'events.jsonl');
  await mkdir(dirname(log), { recursive: true });
  await writeFile(log, events.map(value => JSON.stringify(value) + '\n').join(''));
  publishRunEvents(agentsRoot(project), project, 'main-images', runId);
  const client = new AgentFactoryClient(new URL('../fixtures/fake-exec.py', import.meta.url).pathname, project);
  const { updates } = await client.updates('main-images', runId, 0);
  return updates.filter(update => update.kind === 'generatedImage').map(update => update.image);
}
const workspace = await mkdtemp(join(tmpdir(), 'af-image-workspace-'));
test.after(() => rm(workspace, { recursive: true, force: true }));
const parse = item => shown(workspace, event(item));

test('native image events preserve bytes and identity; empty and failed results are not completion', async () => {
  const [image] = await parse({ result: png });
  assert.equal(image.phase, 'ready');
  assert.equal(image.src, 'data:image/png;base64,' + png);
  assert.equal(image.digest, createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex'));
  for (const item of [{ result: '' }, { result: 'not an image' }, { result: png, status: 'failed' }]) {
    assert.deepEqual(await parse(item), [{ id: 'image-one', phase: 'failed' }]);
  }
  assert.deepEqual(await shown(workspace, event({}, 'item.started')), [{ id: 'image-one', phase: 'generating' }]);
  assert.deepEqual(await parse({ type: 'agent_message', text: 'Image generated and displayed' }), []);
  // The display shows only an inline image data URL with its SHA-256 digest (the display acknowledgement names it).
  assert.deepEqual(imageOf({ seq: 1, type: 'image', id: 'x', phase: 'ready', src: 'data:image/png;base64,' + png, digest: 'not-a-digest' }),
    { id: 'x', phase: 'failed' });
  assert.deepEqual(imageOf({ seq: 1, type: 'image', id: 'x', phase: 'ready', src: 'https://example.invalid/a.png', digest: image.digest }),
    { id: 'x', phase: 'failed' });
});

test('MCP image generation keeps every image; read-image calls and error payloads are not successful generation', async () => {
  const result = { content: [{ type: 'image', data: png, mimeType: 'image/png' }, { type: 'image', data: png, mimeType: 'image/png' }] };
  const images = await parse({ type: 'mcp_tool_call', server: 'image_gen', tool: 'imagegen', result });
  assert.deepEqual(images.map(image => image.id), ['image-one', 'image-one:1']);
  assert.equal(images[1].phase, 'ready');
  assert.deepEqual(await parse({ type: 'mcp_tool_call', server: 'filesystem', tool: 'view_image', result }), []);
  assert.equal((await parse({ type: 'mcp_tool_call', server: 'image_gen', tool: 'imagegen', result: { ...result, isError: true } }))[0].phase, 'failed');
});

test('savedPath loads generated files within output roots and rejects symlink escapes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-generated-image-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'workspace'); await mkdir(project);
  await writeFile(join(project, 'image.png'), Buffer.from(png, 'base64'));
  await writeFile(join(root, 'outside.png'), Buffer.from(png, 'base64'));
  await symlink(join(root, 'outside.png'), join(project, 'escape.png'));
  const read = savedPath => shown(project, event({ savedPath }));
  assert.equal((await read('image.png'))[0].phase, 'ready');
  assert.equal((await read('escape.png'))[0].phase, 'failed');
  assert.equal((await read('../outside.png'))[0].phase, 'failed');
});

test('output delivery requires acknowledgements for exact run/image bytes; retry and replay preserve evidence', async () => {
  const snapshots = [], output = new ChatOutputPresenter(value => snapshots.push(value));
  const latest = () => snapshots.at(-1);
  const [image] = await parse({ result: png });
  output.start('main', 'run-one', 'Draw an image', [], { taskMode: 'direct' });
  output.image('run-one', image);
  output.finish('run-one', 'completed', 'Generated and displayed');
  assert.equal(latest().delivery, 'pending');
  assert.equal(latest().runs[0].status, 'completed', 'provider state is preserved separately');
  output.imageDisplayed('wrong-run', image.id, image.digest, true);
  output.imageDisplayed('run-one', image.id, '0'.repeat(64), true);
  assert.equal(latest().delivery, 'pending');
  output.imageDisplayed('run-one', image.id, image.digest, false);
  assert.equal(latest().runs[0].imageDelivery, 'failed');
  output.imageDisplayed('run-one', image.id, image.digest, true);
  assert.equal(latest().delivery, 'ready');
  const count = snapshots.length;
  output.imageDisplayed('run-one', image.id, image.digest, true);
  output.image('run-one', image);
  assert.equal(snapshots.length, count, 'duplicate events and acknowledgements are idempotent');
  output.replay();
  assert.equal(latest().delivery, 'pending', 'a new page has to confirm display again');
  output.imageDisplayed('run-one', image.id, image.digest, true);
  output.image('run-one', { id: 'second', phase: 'failed' });
  assert.equal(latest().delivery, 'pending');
  assert.equal(latest().runs[0].imageDelivery, 'failed');
});

test('terminal event scan fills polling gaps before final delivery; validated UI ack completes delivery', async () => {
  const [image] = await parse({ result: png });
  const snapshots = [];
  const controller = new ChatSessionController({
    async activeRun() {}, async send(agentId) { return { agentId, runId: 'run-final' }; },
    async updates() { return { cursor: 1, updates: [] }; },
    async status() { return { status: 'completed' }; },
    async result() { return { status: 'completed', text: 'Done', images: [image] }; }
  }, { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onUsage() {}, onError() {}, onActivity() {},
    onOutput: output => snapshots.push(output) }, 'main', { pollIntervalMs: 0 });
  await controller.send('Draw an image', [], { taskMode: 'direct' });
  assert.equal(snapshots.at(-1).delivery, 'pending');
  const ack = { type: 'image.displayed', runId: 'run-final', imageId: image.id, digest: image.digest, displayed: true };
  assert.deepEqual(parseClientMessage(ack), ack);
  assert.equal(parseClientMessage({ ...ack, displayed: 'true' }), undefined);
  controller.imageDisplayed(ack.runId, ack.imageId, ack.digest, ack.displayed);
  assert.equal(snapshots.at(-1).delivery, 'ready');
});

test('durable events restore image results and unfinished generations in both result and history', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-image-history-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runRoot = join(agentsRoot(root), 'main-images', 'runs', 'run-images');
  await mkdir(runRoot, { recursive: true });
  await writeFile(join(runRoot, 'state.json'), JSON.stringify({ agentId: 'main-images', runId: 'run-images', status: 'completed', workingDirectory: root }));
  await writeFile(join(runRoot, 'result.md'), 'Done');
  await writeFile(join(runRoot, 'events.jsonl'), [event({ result: png }), event({ id: 'interrupted' }, 'item.started')].map(JSON.stringify).join('\n') + '\n');
  publishRunEvents(agentsRoot(root), root, 'main-images', 'run-images');
  const client = new AgentFactoryClient(new URL('../fixtures/fake-exec.py', import.meta.url).pathname, root);
  const command = client.command.bind(client);
  client.command = async args => args[0] === 'result' ? { run: { status: 'completed', resultPath: join(runRoot, 'result.md') } } : command(args);
  const result = await client.result('main-images', 'run-images');
  assert.deepEqual(result.images.map(image => image.phase), ['ready', 'failed']);
  // History reads the plugin's history snapshot (refactoring unit E4); the plugin reads the run's images by the same
  // rules (plugin runtime/screen/images.py). The timeline shows them as given.
  const screen = join(dirname(agentsRoot(root)), 'screen');
  client.pluginProcess = async (script, args) => {
    assert.equal(script, 'screen.py');
    assert.deepEqual(args, ['history', '--agent', 'main-images', '--conversation', 'current', '--all']);
    const path = join(screen, 'history', 'main-images', 'b'.repeat(24), 'page.json');
    await mkdir(join(screen, 'history', 'main-images', 'b'.repeat(24)), { recursive: true });
    await writeFile(path, JSON.stringify({ kind: 'history', schemaVersion: 1, revision: 1, generatedAt: '2026-12-01T09:00:00.000Z', freshUntil: null,
      pluginVersion: '1.0.32', projectId: 'project-0123456789abcdef0123456789abcdef', agentId: 'main-images',
      entries: [{ runId: 'run-images', status: 'completed', request: 'Draw images', result: 'Done', images: result.images, interviewQuestions: [] }],
      page: { before: null, limit: null, next: null, total: 1 }, conversation: { id: null, current: null }, conversations: [], fork: null }));
    return { exitCode: 0, stdout: JSON.stringify({ schemaVersion: 1, kind: 'screen-history', path, revision: 1 }), stderr: '' };
  };
  const history = await client.history('main-images');
  assert.deepEqual(history.messages.find(message => message.type === 'assistant').images, result.images);
});
