import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Branch collisions, push and merge evidence and the reset distinction are the plugin's since unit P15 (K32, K33):
// plugin tests/runtime/test_conductor_work_units.py runs them on a real repository. The extension picks the plugin's
// evidence for the chat's checkout from `exec.py worktree repositories` and shows the notice.
const { defaultBranchEvidence } = await importTypeScript('src/modules/work-units/index.ts');
const evidence = (branch, operations = []) => ({ key: 'k-' + branch, branch, onDefaultBranch: ['main', 'master'].includes(branch), operations });
const repositories = [
  { path: '/work/app', branches: ['main'], defaultBranch: 'main', defaultBranchEvidence: evidence('main', ['origin/main@{1}\tupdate by push\ta']) },
  { path: '/work/app/vendor/lib', branches: ['dev'], defaultBranch: 'dev', defaultBranchEvidence: evidence('dev') },
  { path: '/work/other', branches: [], defaultBranch: null, defaultBranchEvidence: null }
];

test('the notice reads the plugin evidence of the repository holding the checkout', () => {
  assert.equal(defaultBranchEvidence(repositories, '/work/app').branch, 'main');
  assert.equal(defaultBranchEvidence(repositories, '/work/app/').onDefaultBranch, true);
  assert.equal(defaultBranchEvidence(repositories, '/work/app/src').branch, 'main', 'a folder inside a repository uses its repository');
  assert.equal(defaultBranchEvidence(repositories, '/work/app/vendor/lib/src').branch, 'dev', 'the nearest repository wins');
  assert.deepEqual(defaultBranchEvidence(repositories, '/work/app').operations, ['origin/main@{1}\tupdate by push\ta']);
});

test('without the plugin\'s Git evidence there is no notice', () => {
  assert.equal(defaultBranchEvidence(repositories, '/work/other'), undefined);
  assert.equal(defaultBranchEvidence(repositories, '/elsewhere'), undefined);
  assert.equal(defaultBranchEvidence([{ path: '/old', branches: [], defaultBranch: null }], '/old'), undefined, 'an older plugin sends no evidence');
});
