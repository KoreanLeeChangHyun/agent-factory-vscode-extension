import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import output from '../support/artifact-output.cjs';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'artifact-output-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const domain of output.domains) mkdirSync(path.join(root, 'docs/artifact', domain), { recursive: true });
  return root;
}

test('browser bundle preserves relative paths and bytes without creating artifact subdirectories', t => {
  const root = fixture(t);
  const publisher = output.createArtifactOutput(root);
  const directory = publisher.artifactDirectory('topic');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  assert.ok(!directory.startsWith(root));
  mkdirSync(path.join(directory, 'assets'));
  writeFileSync(path.join(directory, 'index.html'), '<img src="assets/a.bin">');
  writeFileSync(path.join(directory, 'assets/a.bin'), Buffer.from([0, 255, 12]));
  assert.equal(publisher.artifactDirectory('topic'), directory);
  const [archive] = publisher.publishArtifacts();
  const entries = JSON.parse(execFileSync('python3', ['-c',
    'import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n:list(z.read(n)) for n in z.namelist() if not n.endswith("/")}))', archive], { encoding: 'utf8' }));
  assert.deepEqual(entries['assets/a.bin'], [0, 255, 12]);
  assert.equal(Buffer.from(entries['index.html']).toString(), '<img src="assets/a.bin">');
  assert.equal(existsSync(directory), false);
  assert.equal(path.dirname(archive), path.join(root, 'docs/artifact/evidence'));
  assert.deepEqual(readdirSync(path.dirname(archive)), [path.basename(archive)]);
  assert.deepEqual(publisher.publishArtifacts(), []);
});

test('named scratch stays caller-owned and invalid artifact paths fail before mkdir', t => {
  const root = fixture(t);
  const publisher = output.createArtifactOutput(root);
  const scratch = path.join(root, 'named-scratch');
  assert.equal(publisher.artifactDirectory('topic', scratch), scratch);
  assert.equal(existsSync(scratch), false);
  for (const suffix of ['document', 'evidence/topic', 'preview', '', 'evidence/../media']) {
    const value = path.join(root, 'docs/artifact') + '/' + suffix;
    assert.throws(() => publisher.artifactDirectory('topic', value));
  }
  assert.equal(existsSync(path.join(root, 'docs/artifact/evidence/topic')), false);
});

test('symlinked outputs and unsafe bundle content are rejected without losing staging', t => {
  const root = fixture(t);
  const publisher = output.createArtifactOutput(root);
  const alias = path.join(root, 'alias');
  symlinkSync(path.join(root, 'docs/artifact/evidence'), alias);
  assert.throws(() => publisher.artifactDirectory('topic', alias), /symlink/);
  const directory = publisher.artifactDirectory('topic');
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(path.join(directory, 'kept.txt'), 'retained');
  symlinkSync(path.join(directory, 'kept.txt'), path.join(directory, 'alias'));
  assert.throws(() => publisher.publishArtifacts(), /Unsupported entry/);
  assert.equal(readFileSync(path.join(directory, 'kept.txt'), 'utf8'), 'retained');
  assert.deepEqual(readdirSync(path.join(root, 'docs/artifact/evidence')), []);
});

test('file overrides reject nested artifact output and boolean screenshot flags remain flags', t => {
  const root = fixture(t);
  const env = { STATUS_PLACEMENT_SCREENSHOTS: '1', AF_BROWSER_EVIDENCE_DIR: root };
  output.prepareArtifactEnvironment(env);
  assert.equal(env.STATUS_PLACEMENT_SCREENSHOTS, '1');
  assert.equal(env.AF_BROWSER_EVIDENCE_DIR, root);
  assert.throws(() => output.prepareArtifactEnvironment({ CONVERSATION_SCALE_OUTPUT: path.join(root, 'docs/artifact/evidence/topic/report.json') }));
  assert.equal(output.validateArtifactPath(path.join(root, 'docs/artifact/evidence/report.json'), true), path.join(root, 'docs/artifact/evidence/report.json'));
  assert.equal(output.validateArtifactPath(path.join(root, 'docs/artifact/output/report.pdf'), true), path.join(root, 'docs/artifact/output/report.pdf'));
});

test('published bundles keep the newest five per topic plus the last week and leave other files alone', t => {
  const root = fixture(t), evidence = path.join(root, 'docs/artifact/evidence'), now = Date.UTC(2026, 9, 28), day = 86400000;
  const name = (topic, at) => `${topic}__${at}-00000000-0000-4000-8000-000000000000.zip`.replace('000000000000.zip', String(at).slice(-12) + '.zip');
  const old = Array.from({ length: 8 }, (_, index) => name('old', now - (30 + index) * day));
  const recent = Array.from({ length: 8 }, (_, index) => name('recent', now - index * 3600000));
  for (const file of [...old, ...recent, 'note.png', 'other__1.zip']) writeFileSync(path.join(evidence, file), '');
  const removed = output.pruneBundles(evidence, now);
  assert.deepEqual(removed.sort(), old.slice(5).sort());
  const left = readdirSync(evidence);
  for (const file of [...old.slice(0, 5), ...recent, 'note.png', 'other__1.zip']) assert.ok(left.includes(file), file);
});
