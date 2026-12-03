import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginHelperNumbers } from '../support/plugin-reports.mjs';
const { helperNumbersOf, unnumbered, workflowHelpers } = await importTypeScript('src/modules/helpers/index.ts');
const { ScreenClient } = await importTypeScript('src/infrastructure/agent-factory/screen/screen-client.ts');

// Helper numbers are the plugin's (unit P12, `tasks/helpers.py`); the extension reads the project snapshot's `helpers`
// (unit E7). The numbering rules themselves are pinned by the plugin's tests; here the reading side.
const at = minute => new Date(Date.UTC(2026, 10, 10, 19, minute)).toISOString();

test('the chat shows the numbers the plugin publishes: by first dispatch, a reused helper keeps its number', () => {
  const published = pluginHelperNumbers([
    { owner: 'main-a04', helper: 'explore-b', at: at(5) },
    { owner: 'main-a04', helper: 'work-a', at: at(1) },
    { owner: 'main-a04', helper: 'work-a', at: at(9) },
    { owner: 'main-a02', helper: 'work-c', at: at(3) },
    { owner: 'main-a04', helper: 'scribe-d' }
  ]);
  assert.deepEqual(helperNumbersOf(published), { 'main-a04': { 'work-a': 1, 'explore-b': 2, 'scribe-d': 3 }, 'main-a02': { 'work-c': 1 } });
});

test('a malformed snapshot entry is left out rather than shown under a wrong number', () => {
  assert.deepEqual(helperNumbersOf({ o: { a: 1, b: 0, c: 1.5, d: '2', o: 3 }, '': { x: 1 }, p: [], q: { y: 2 } }), { o: { a: 1 }, q: { y: 2 } });
  assert.deepEqual(helperNumbersOf(undefined), {});
  assert.deepEqual(helperNumbersOf([1]), {});
});

test('the helpers a chat numbers are its loops\' work and verification agents, task by task', () => {
  const workflows = [
    { loopId: 'loop-2', workAgentId: 'explore-b', workflow: { tasks: [{ id: 't' }] } },
    { loopId: 'loop-1', workAgentId: 'work-a', verificationAgentId: 'verify-v', workflow: { tasks: [{ id: 't', workAgentId: 'work-a' }, { workAgentId: 'work-c', verificationAgentId: 7 }] } }
  ];
  assert.deepEqual(workflowHelpers(workflows), ['explore-b', 'work-a', 'verify-v', 'work-c']);
  assert.deepEqual(unnumbered({ o: { 'work-a': 1 } }, ['work-a', 'work-c', 'work-c', '']), ['work-c']);
});

test('a helper the snapshot does not number yet asks the plugin to republish, at most every 30 seconds', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-helper-numbers-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const example = JSON.parse(await readFile(new URL('../../../plugin/tests/contracts/screen_examples/project.json', import.meta.url), 'utf8'));
  const publish = helpers => writeFile(join(root, 'project.json'), JSON.stringify({ ...example, helpers }));
  await mkdir(root, { recursive: true });
  await publish({ 'main-a': { 'work-a': 1 } });
  let now = 100_000;
  const runs = [];
  const client = new ScreenClient({ root: async () => root, run: async args => { runs.push(args); await publish({ 'main-a': { 'work-a': 1, 'work-b': 2 } }); return { exitCode: 0, stdout: '', stderr: '' }; } }, () => now);
  assert.deepEqual(await client.helperNumbers(['work-a']), { 'main-a': { 'work-a': 1 } });
  assert.deepEqual(runs, [], 'every helper asked for is numbered: nothing is refreshed');
  assert.deepEqual(await client.helperNumbers(['work-a', 'work-b']), { 'main-a': { 'work-a': 1, 'work-b': 2 } });
  assert.deepEqual(runs, [['refresh', '--agent', 'work-b', '--force']]);
  await publish({ 'main-a': { 'work-a': 1 } });
  now += 10_000;
  assert.deepEqual(await client.helperNumbers(['work-b']), { 'main-a': { 'work-a': 1 } }, 'within 30 s the snapshot is shown as published');
  assert.equal(runs.length, 1);
  now += 30_000;
  await client.helperNumbers(['work-b']);
  assert.equal(runs.length, 2);
  await writeFile(join(root, 'project.json'), JSON.stringify({ ...example, background: { reports: { lastRunAt: at(1), finishedAt: at(2), extra: 1 }, bad: 3 } }));
  assert.deepEqual(await client.background(), { reports: { lastRunAt: at(1), finishedAt: at(2) } });
  await rm(join(root, 'project.json'));
  assert.deepEqual(await client.helperNumbers([]), {}, 'no snapshot yet: no numbers');
});

const { parseRequestTrackingMessage } = await importTypeScript('src/protocol/features/control-center.ts');

test('a work-tab helper row asks the chat to unfold that helper; a malformed helper is refused', () => {
  const base = { type: 'requests.reveal', chatId: 'chat', messageId: 'm', runIds: ['run-1'] };
  assert.deepEqual(parseRequestTrackingMessage({ ...base, helper: 'worker-a' }), { ...base, helper: 'worker-a' });
  assert.deepEqual(parseRequestTrackingMessage(base), base);
  assert.equal(parseRequestTrackingMessage({ ...base, helper: '' }), undefined);
  assert.equal(parseRequestTrackingMessage({ ...base, helper: 7 }), undefined);
});
