import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { BackgroundJobs, BACKGROUND_INTERVALS } = await importTypeScript('src/modules/helpers/index.ts');

// The host's timer for the plugin's background jobs (unit E7; the jobs are the plugin's, P12 `background.py`). It only
// decides when to call; what is healed, swept or reported is the plugin's.
function timers() {
  const handles = [];
  return { handles, setInterval(callback, ms) { const handle = { callback, ms, cleared: false }; handles.push(handle); return handle; }, clearInterval(handle) { handle.cleared = true; } };
}

test('every connected project calls heal every 15 s, reports every 10 s, sweep every 2 minutes and reservations every 30 s', async () => {
  assert.deepEqual({ ...BACKGROUND_INTERVALS }, { heal: 15_000, sweep: 120_000, reports: 10_000, reservations: 30_000 });
  let now = 0;
  const calls = [], outcomes = [], clock = timers();
  const jobs = new BackgroundJobs(async root => ({ async backgroundJob(job) { calls.push(`${root} ${job}`); return { job, status: 'done', ...(job === 'reports' ? { queued: [{ agentId: 'main-a', dispatchId: 'd' }] } : {}) }; } }),
    (root, outcome) => { outcomes.push(`${root} ${outcome.job}`); }, BACKGROUND_INTERVALS, clock, () => now);
  jobs.track('/a');
  jobs.track('/b');
  assert.equal(clock.handles.length, 1, 'one shared timer');
  assert.equal(clock.handles[0].ms, 5_000, 'ticks as often as the closest reservation check');
  await jobs.run();
  assert.deepEqual(calls, ['/a heal', '/a sweep', '/a reports', '/a reservations', '/b heal', '/b sweep', '/b reports', '/b reservations']);
  assert.deepEqual(outcomes, calls, 'every answer is heard (the chat takes the queued reports and reservation starts)');
  calls.length = 0;
  now = 10_000; await jobs.run();
  assert.deepEqual(calls, ['/a reports', '/b reports']);
  calls.length = 0;
  now = 15_000; await jobs.run();
  assert.deepEqual(calls, ['/a heal', '/b heal']);
  calls.length = 0;
  now = 30_000; await jobs.run();
  assert.deepEqual(calls, ['/a heal', '/a reports', '/a reservations', '/b heal', '/b reports', '/b reservations']);
  calls.length = 0;
  now = 120_000; await jobs.run();
  assert.deepEqual(calls, ['/a heal', '/a sweep', '/a reports', '/a reservations', '/b heal', '/b sweep', '/b reports', '/b reservations']);
  calls.length = 0;
  await jobs.run(true);
  assert.equal(calls.length, 8, 'a forced pass calls every job');
  jobs.dispose();
  assert.equal(clock.handles[0].cleared, true);
});

test('the reservations job is called again when the plugin asks (nextCheckSeconds), never sooner than 5 s', async () => {
  // Human 2026-11-10 (message 3c7c9976): an important reservation is checked every 5 s, a normal one every 10 s.
  let now = 0, next = 5;
  const calls = [];
  const jobs = new BackgroundJobs(async () => ({ async backgroundJob(job) { calls.push(`${now} ${job}`); return { job, status: 'done', nextCheckSeconds: next }; } }),
    () => undefined, { reservations: 30_000 }, timers(), () => now);
  jobs.track('/a');
  await jobs.run();
  now = 4_000; await jobs.run();
  now = 5_000; next = 1; await jobs.run();
  now = 9_000; await jobs.run();
  now = 10_000; next = 30; await jobs.run();
  now = 30_000; await jobs.run();
  now = 40_000; await jobs.run();
  assert.deepEqual(calls, ['0 reservations', '5000 reservations', '10000 reservations', '40000 reservations']);
  jobs.dispose();
});

test('a pass running is not repeated; a failing project or job never stops the others; no plugin call without a client', async () => {
  const gate = Promise.withResolvers ? Promise.withResolvers() : (() => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; })();
  const calls = [];
  let first = true;
  const jobs = new BackgroundJobs(async root => {
    if (root === '/broken') throw new Error('offline');
    if (root === '/none') return undefined;
    return { async backgroundJob(job) {
      calls.push(job);
      if (first) { first = false; await gate.promise; }
      if (job === 'sweep') throw new Error('lease lost');
      return { job, status: job === 'reports' ? 'busy' : 'done' };
    } };
  }, () => { throw new Error('listener failed'); }, { heal: 1, sweep: 1, reports: 1 }, timers(), () => 0);
  for (const root of ['/broken', '/none', '/ok']) jobs.track(root);
  const pass = jobs.run();
  assert.deepEqual(await jobs.run(), [], 'a second pass while one runs does nothing');
  gate.resolve();
  await pass;
  assert.deepEqual(calls, ['heal', 'sweep', 'reports']);
});
