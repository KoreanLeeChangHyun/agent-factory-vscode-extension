import assert from 'node:assert/strict';
import test from 'node:test';
import { access } from 'node:fs/promises';
import { importTypeScript } from '../support/import-typescript.mjs';

const { ChatSemanticSessions } = await importTypeScript('src/infrastructure/codex/semantic-sessions.ts');
const tick = () => new Promise(resolve => setImmediate(resolve));
// run() first creates its session directory on disk, so the number of event-loop turns before the model call
// depends on system load; wait for the expected calls instead of counting turns.
async function until(condition, limit = 5000) {
  const end = Date.now() + limit;
  while (!condition()) { if (Date.now() > end) return; await tick(); }
}
const settings = { model: 'gpt-test', reasoningEffort: 'low', fast: false };

test('router and output each own two sessions; compaction never blocks the peer or couples the two roles', async () => {
  const events = [], calls = [], maintenance = [];
  const sessions = new ChatSemanticSessions(event => events.push(event), async (prompt, schema, execution, signal, observe, retained) => {
    const before = retained.session.id;
    retained.session.id ??= 'native-' + calls.length;
    retained.session.context = { usedTokens: 800, contextWindowTokens: 1000 };
    calls.push({ prompt, before, id: retained.session.id, directory: retained.directory });
    return { prompt };
  }, (provider, prompt, schema, model, cwd, signal, publish, options) => new Promise((resolve, reject) => {
    maintenance.push({ signal, id: options.session.id, resolve });
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  const signal = new AbortController().signal;
  assert.deepEqual(await sessions.run('router', 'one', {}, settings, signal), { prompt: 'one' });
  assert.equal(maintenance.length, 1);
  await sessions.run('router', 'two', {}, settings, signal);
  assert.equal(calls[1].before, undefined, 'B has a distinct native conversation, not A waiting for compression');
  assert.notEqual(calls[0].id, calls[1].id);
  assert.equal(maintenance[0].signal.aborted, false, 'A continues compressing while B processes');
  await sessions.run('editor', 'output', {}, settings, signal);
  assert.notEqual(calls[2].id, calls[0].id, 'Output never uses Router context');
  maintenance[0].resolve('');
  await tick();
  // B is still compacting; the next router request resumes the compacted A session.
  await sessions.run('router', 'three', {}, settings, signal);
  assert.equal(calls[3].before, calls[0].id);
  assert.deepEqual(events.filter(event => event.role === 'router' && event.phase === 'started').map(event => event.slot), ['A', 'B', 'A']);
  await sessions.dispose();
  await assert.rejects(access(calls[0].directory), { code: 'ENOENT' });
});

test('requests serialize inside a role while the other role continues; settings changes do not inherit old model context', async () => {
  const pending = [], calls = [];
  const sessions = new ChatSemanticSessions(() => {}, (prompt, schema, execution, signal, observe, retained) => {
    calls.push({ prompt, model: execution.model, previous: retained.session.id });
    retained.session.id ??= prompt;
    return new Promise((resolve, reject) => {
      pending.push(resolve);
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  });
  const signal = new AbortController().signal;
  const a = sessions.run('router', 'A', {}, settings, signal);
  const b = sessions.run('router', 'B', {}, settings, signal);
  const output = sessions.run('editor', 'O', {}, settings, signal);
  await until(() => calls.length >= 2);
  assert.deepEqual(calls.map(call => call.prompt), ['A', 'O']);
  pending[0]({ ok: true }); await a; await until(() => calls.length >= 3);
  assert.equal(calls[2].prompt, 'B'); assert.equal(calls[2].previous, 'A');
  pending[2]({ ok: true }); pending[1]({ ok: true });
  await Promise.all([b, output]);
  const changed = sessions.run('router', 'new-model', {}, { model: 'claude-test' }, signal);
  await until(() => calls.length >= 4);
  assert.equal(calls[3].previous, undefined);
  pending[3]({ ok: true }); await changed;
  sessions.dispose();
});

test('two compressing slots retire only maintenance, and cancelled/disposed work never consumes a new input', async () => {
  const compact = [], calls = [];
  const sessions = new ChatSemanticSessions(() => {}, async (prompt, schema, execution, signal, observe, retained) => {
    calls.push(retained.session.id);
    retained.session.id = prompt;
    retained.session.context = { usedTokens: 900, contextWindowTokens: 1000 };
    return prompt;
  }, (provider, prompt, schema, model, cwd, signal) => new Promise((resolve, reject) => {
    compact.push(signal);
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  const signal = new AbortController().signal;
  for (const prompt of ['one', 'two', 'three']) await sessions.run('router', prompt, {}, settings, signal);
  assert.equal(compact[0].aborted || compact[1].aborted, true);
  assert.equal(calls[2], undefined, 'a fresh generation cannot be changed by its retired compaction');
  const cancelled = new AbortController(); cancelled.abort();
  await assert.rejects(sessions.run('router', 'cancelled', {}, settings, cancelled.signal), /cancelled/);
  sessions.dispose();
  await assert.rejects(sessions.run('router', 'disposed', {}, settings, signal), /cancelled/);
  assert.equal(calls.length, 3);
});
