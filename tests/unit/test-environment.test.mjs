import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { importTypeScript } from '../support/import-typescript.mjs';

const { parseTestEnvironmentRequest } = await importTypeScript('src/protocol/test-environment.ts');
const valid = { type: 'testing.request', requestId: 'request-one', action: 'start', profile: 'browser-one' };
test('test settings reject traversal, fabricated sessions and CLI human verdicts', () => {
  assert.deepEqual(parseTestEnvironmentRequest(valid), valid);
  for (const change of [{ profile: '../outside' }, { action: 'human-pass' }, { action: 'finish', session: 'test-other' },
    { action: 'check', session: 'test-' + 'a'.repeat(32), scenario: 'save', check: '../x' }, { action: 'save', manifest: [] }]) {
    assert.equal(parseTestEnvironmentRequest({ ...valid, ...change }), undefined);
  }
});

async function hubFixture(call) {
  const output = await build({ entryPoints: ['src/infrastructure/vscode/chat/test-environment-hub.ts'], bundle: true,
    platform: 'node', format: 'cjs', external: ['vscode'], write: false });
  const opened = [], messages = [], module = { exports: {} }, require = createRequire(import.meta.url);
  const vscode = { env: { openExternal: async uri => { opened.push(uri); return true; } }, Uri: { parse: value => value } };
  new Function('require', 'module', 'exports', output.outputFiles[0].text)(name => name === 'vscode' ? vscode : require(name), module, module.exports);
  const hub = new module.exports.TestEnvironmentHub({ post: async (_, message) => { messages.push(message); },
    runtime: async () => ({ available: true, client: { testing: call } }) });
  return { hub, opened, messages, panel: { panel: {} } };
}
test('browser start prepares dependencies before launching; command targets need no browser install', async () => {
  for (const kind of ['browser', 'command']) {
    const calls = [];
    const fixture = await hubFixture(async command => {
      calls.push(command);
      return command === 'environments' ? { profiles: [{ id: 'browser-one', manifest: { environment: { kind } } }] } : {};
    });
    await fixture.hub.handleMessage(fixture.panel, valid);
    assert.equal(calls.includes('setup'), kind === 'browser');
    if (kind === 'browser') assert.ok(calls.indexOf('setup') < calls.indexOf('start'));
    assert.equal(fixture.messages.at(-1).busy, false);
    assert.equal(fixture.messages.at(-1).error, undefined);
  }
});
test('review opens only the runtime loopback capability URL; failures never look successful', async () => {
  const session = 'test-' + 'a'.repeat(32);
  for (const url of ['http://127.0.0.1:12345/review/abc_123-/', 'https://example.com/', 'http://127.0.0.1.evil:12345/review/x/']) {
    const fixture = await hubFixture(async command => command === 'review' ? { reviewUrl: url } : {});
    await fixture.hub.handleMessage(fixture.panel, { type: 'testing.request', requestId: 'review-one', action: 'review', session });
    assert.equal(fixture.opened.length, url.startsWith('http://127.0.0.1:') ? 1 : 0);
    assert.equal(Boolean(fixture.messages.at(-1).error), !fixture.opened.length);
  }
});
test('failed setup preserves the error and never launches the target', async () => {
  const calls = [];
  const fixture = await hubFixture(async command => {
    calls.push(command);
    if (command === 'setup') throw new Error('Chromium launch failed');
    return { profiles: [{ id: 'browser-one', manifest: { environment: { kind: 'browser' } } }] };
  });
  await fixture.hub.handleMessage(fixture.panel, valid);
  assert.deepEqual(calls, ['environments', 'setup']);
  assert.match(fixture.messages.at(-1).error, /Chromium launch failed/);
});
test('failed target startup retains its session and failure cause for recovery', async () => {
  const session = { session: 'test-' + 'b'.repeat(32), executionStatus: 'failed', error: 'Target executable was not found' };
  const fixture = await hubFixture(async command => command === 'environments'
    ? { profiles: [{ id: 'browser-one', manifest: { environment: { kind: 'command' } } }] }
    : command === 'start' ? session : {});
  await fixture.hub.handleMessage(fixture.panel, valid);
  assert.deepEqual(fixture.messages.at(-1).session, session);
  assert.equal(fixture.messages.at(-1).error, session.error);
});
