import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

const source = 'src/infrastructure/vscode/windows/developer-apply.ts';

/** A workspace with the three markers of the Agent Factory source checkout; `release` is its release.py body. */
async function workspace(release, manifest = { name: 'agent-factory-main-chat' }) {
  const root = await mkdtemp(join(tmpdir(), 'af-developer-'));
  await mkdir(join(root, 'extension'));
  await mkdir(join(root, 'plugin', 'distribution'), { recursive: true });
  await writeFile(join(root, 'extension', 'package.json'), JSON.stringify(manifest));
  await writeFile(join(root, 'plugin', 'distribution', 'port.py'), '');
  if (release !== undefined) await writeFile(join(root, 'release.py'), release);
  return root;
}

test('only the Agent Factory source workspace shows the developer tab', async () => {
  const { isDeveloperWorkspace } = await importTypeScript(source);
  const roots = [await workspace(''), await workspace(undefined), await workspace('', { name: 'another-extension' }), await mkdtemp(join(tmpdir(), 'af-developer-'))];
  try {
    assert.deepEqual(await Promise.all(roots.map(isDeveloperWorkspace)), [true, false, false, false]);
  } finally { await Promise.all(roots.map(root => rm(root, { recursive: true, force: true }))); }
});

test('an apply reports the release tool steps in order and joins a run in progress', async () => {
  const { applyWorkingTrees, developerApplyRunning } = await importTypeScript(source);
  const root = await workspace([
    'import os, sys, time',
    'assert sys.argv[1:] == ["apply"], sys.argv',
    'assert os.environ.get("AGENT_FACTORY_VSCODE_CLI"), "the window\'s server CLI is passed on"',
    'for title in ("Extension: VSIX of the working tree", "Plugin: working tree", "Extension: VSIX installed"):',
    '    print("\\n== " + title, flush=True); time.sleep(0.05)',
    'print("Applied the working trees")'].join('\n'));
  const appRoot = await mkdtemp(join(tmpdir(), 'af-developer-app-'));
  try {
    await mkdir(join(appRoot, 'bin'));
    await writeFile(join(appRoot, 'bin', 'code-server'), '');
    const stages = [];
    const first = applyWorkingTrees(root, appRoot, stage => stages.push(stage));
    assert.equal(developerApplyRunning(), true);
    const second = applyWorkingTrees(root, appRoot, () => assert.fail('a joined request starts no second run'));
    assert.deepEqual(await Promise.all([first, second]), [{}, {}]);
    assert.deepEqual(stages, ['package', 'plugin', 'install']);
    assert.equal(developerApplyRunning(), false);
  } finally { await rm(root, { recursive: true, force: true }); await rm(appRoot, { recursive: true, force: true }); }
});

test('a failed apply reports the release tool error', async () => {
  const { applyWorkingTrees, developerApplyRunning } = await importTypeScript(source);
  const root = await workspace('import sys\nprint("\\n== Extension: VSIX of the working tree", flush=True)\nsys.exit("error: no released VSIX to restore afterwards: x.vsix")');
  try {
    const stages = [];
    assert.deepEqual(await applyWorkingTrees(root, root, stage => stages.push(stage)), { error: 'no released VSIX to restore afterwards: x.vsix' });
    assert.deepEqual(stages, ['package']);
    assert.equal(developerApplyRunning(), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
