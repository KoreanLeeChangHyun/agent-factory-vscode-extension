import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

async function offerFixture(answers) {
  const output = await build({ entryPoints: ['src/infrastructure/vscode/chat/docs-git-offer.ts'], bundle: true,
    platform: 'node', format: 'cjs', external: ['vscode'], write: false });
  const shown = [], memory = new Map(), module = { exports: {} }, require = createRequire(import.meta.url);
  const ask = async (text, ...items) => { shown.push({ text, items }); const answer = answers.shift(); return typeof answer === 'number' ? items[answer] : answer; };
  const vscode = { window: { showInformationMessage: ask, showWarningMessage: ask } };
  new Function('require', 'module', 'exports', output.outputFiles[0].text)(name => name === 'vscode' ? vscode : require(name), module, module.exports);
  const memento = { get: key => memory.get(key), update: async (key, value) => { memory.set(key, value); } };
  return { offer: new module.exports.DocsGitOffer(memento, () => {}), shown, memory };
}

test('a project without Git is offered a repository, then a mode; tracked bundles are untracked only on request', async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'docs-git-offer-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = [];
  // The fake plugin (exec.py docs-git, K27) runs Git; the offer only asks and names the action.
  const status = { repository: false, docsRepository: false, mode: null, suggestedMode: 'project', managed: false, trackedIgnored: [], conflict: null };
  const client = { docsGit: async (action, mode) => {
    calls.push([action, mode]);
    if (action === 'status') return status;
    if (action === 'init') { execFileSync('git', ['init', '-q'], { cwd: root }); return { ...status, repository: true }; }
    if (action === 'untrack') {
      execFileSync('git', ['rm', '--cached', '-q', 'docs/artifact/evidence/run.zip'], { cwd: root });
      return { ...status, repository: true, mode: 'project', managed: true, untracked: ['artifact/evidence/run.zip'] };
    }
    mkdirSync(path.join(root, 'docs/artifact/evidence'), { recursive: true });
    writeFileSync(path.join(root, 'docs/artifact/evidence/run.zip'), '');
    execFileSync('git', ['add', 'docs/artifact/evidence/run.zip'], { cwd: root });
    return { repository: true, docsRepository: false, mode, suggestedMode: 'project', managed: true, trackedIgnored: ['artifact/evidence/run.zip'], conflict: null };
  } };
  const { offer, shown } = await offerFixture([0, 0, 0]);
  await offer.check(root, client);
  assert.deepEqual(calls, [['status', undefined], ['init', undefined], ['apply', 'project'], ['untrack', undefined]]);
  assert.equal(shown[1].items.length, 4, 'three modes, suggested first, then later');
  assert.equal(shown.length, 3);
  assert.equal(execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }), '', 'the bundle left the index');
  await offer.check(root, client);
  assert.equal(calls.length, 4, 'a project is asked once per session');
});

test('untracking is the plugin\'s: declining leaves the index alone', async () => {
  const calls = [];
  const client = { docsGit: async (action, mode) => { calls.push(action);
    return { repository: true, docsRepository: false, mode: action === 'status' ? null : mode, suggestedMode: 'project', managed: true,
      trackedIgnored: action === 'apply' ? ['a.zip'] : [], conflict: null }; } };
  const { offer } = await offerFixture([0, 1]);
  await offer.check('/project/decline', client);
  assert.deepEqual(calls, ['status', 'apply']);
});

test('later is remembered and a recorded mode asks nothing', async () => {
  const { offer, shown, memory } = await offerFixture([3]);
  const status = { repository: true, docsRepository: false, mode: null, suggestedMode: 'separate', managed: false, trackedIgnored: [], conflict: null };
  await offer.check('/project/a', { docsGit: async () => status });
  assert.equal(shown[0].items.length, 4);
  assert.equal(memory.get('agentFactory.docsGit.later./project/a'), true);
  const recorded = await offerFixture([]);
  await recorded.offer.check('/project/b', { docsGit: async () => ({ ...status, mode: 'project' }) });
  assert.equal(recorded.shown.length, 0);
});

test('a recorded project mode with a conflicting rule warns: remove line, keep local, or remember later', async () => {
  const conflict = { file: '.gitignore', line: 5, pattern: 'docs/', removable: true };
  const status = { repository: true, docsRepository: false, mode: 'project', suggestedMode: 'local', managed: true, trackedIgnored: [], conflict };
  for (const [answer, expected] of [[0, ['unignore', undefined]], [1, ['apply', 'local']]]) {
    const calls = [], { offer, shown } = await offerFixture([answer]);
    await offer.check('/project/' + answer, { docsGit: async (action, mode) => { calls.push([action, mode]); return status; } });
    assert.deepEqual(shown[0].items.length, 3);
    assert.match(shown[0].text, /line 5 of \.gitignore/);
    assert.deepEqual(calls.at(-1), expected);
  }
  const external = await offerFixture([1]);
  const calls = [];
  await external.offer.check('/project/x', { docsGit: async (action, mode) => { calls.push([action, mode]); return { ...status, conflict: { ...conflict, removable: false, file: '/home/u/.config/git/ignore' } }; } });
  assert.equal(external.shown[0].items.length, 2, 'an outside rule cannot be removed from here');
  const later = await offerFixture([2]);
  await later.offer.check('/project/l', { docsGit: async () => status });
  assert.equal(later.memory.get('agentFactory.docsGit.conflictLater./project/l'), true);
});
