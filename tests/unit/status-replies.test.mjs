import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Performance L (2026-12-09): a chat's 2 s status check of its waiting inputs answered in 2–10 s while the channel to the
// view was busy, one delivery round trip per input; and a refresh asked a run completed on 2026-10-20 every 5 s, one
// `exec.py status` process each time. The answers and how current they are stay the same.
const { ChatQueueHost } = await importTypeScript('src/modules/chat-queue/host.ts');
const { AgentFactoryClient } = await importTypeScript('src/infrastructure/agent-factory/runtime/client/agent-client.ts');

const tick = () => new Promise(resolve => setImmediate(resolve));

/** A view whose deliveries complete only when the test says so; it records each message as the host sends it. */
function view() {
  const posted = [], deliveries = [];
  const post = async (_managed, message) => { posted.push(message); await new Promise((resolve, reject) => deliveries.push({ resolve, reject })); };
  return { posted, deliveries, post };
}

test('a status check sends every waiting input its answer without waiting for the one before to be delivered', async () => {
  const { posted, deliveries, post } = view();
  const host = new ChatQueueHost({ post, storage: () => undefined });
  const started = { type: 'chat.started', id: 'm3', text: 'third', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-3' } };
  const managed = { state: { panelId: 'panel', agentId: 'main-a' }, pendingMessageIds: new Set(['m1', 'm2']), startedMessages: [started] };
  let done = false;
  const handled = host.handle(managed, { type: 'chat.status', ids: ['m1', 'm2', 'm3'] }).then(() => { done = true; });
  await tick();
  assert.deepEqual(posted, [{ type: 'chat.pending', id: 'm1' }, { type: 'chat.pending', id: 'm2' }, started], 'the same answers, in the same order');
  assert.equal(deliveries.length, 3, 'all three were sent before the first was delivered');
  deliveries[2].resolve(); deliveries[0].resolve();
  await tick();
  assert.equal(done, false, 'the check ends only when every answer was delivered');
  deliveries[1].resolve();
  await handled;
  assert.equal(done, true);
});

test('a status check whose answer could not be delivered still reports the failed check, after the others went out', async () => {
  const { posted, deliveries, post } = view();
  const host = new ChatQueueHost({ post, storage: () => undefined });
  const managed = { state: { panelId: 'panel', agentId: 'main-a' }, pendingMessageIds: new Set(['m1', 'm2']) };
  const handled = host.handle(managed, { type: 'chat.status', ids: ['m1', 'm2'] });
  await tick();
  deliveries[0].reject(new Error('view gone'));
  deliveries[1].resolve();
  await tick();
  deliveries[2].resolve();
  await handled;
  assert.deepEqual(posted, [{ type: 'chat.pending', id: 'm1' }, { type: 'chat.pending', id: 'm2' }, { type: 'chat.status.failed' }]);
});

test('a check that arrives while one runs waits for it and sends nothing twice', async () => {
  const { posted, deliveries, post } = view();
  const host = new ChatQueueHost({ post, storage: () => undefined });
  const managed = { state: { panelId: 'panel', agentId: 'main-a' }, pendingMessageIds: new Set(['m1']) };
  const first = host.handle(managed, { type: 'chat.status', ids: ['m1'] });
  await tick();
  const second = host.handle(managed, { type: 'chat.status', ids: ['m1'] });
  await tick();
  assert.equal(posted.length, 1);
  deliveries[0].resolve();
  await Promise.all([first, second]);
  assert.deepEqual(posted, [{ type: 'chat.pending', id: 'm1' }]);
});

/** A client whose snapshot does not show the run, with the given revision and run records; `exec.py` calls are recorded. */
function client(t, { revision = 7, recorded, commandStatus = 'completed' } = {}) {
  const created = new AgentFactoryClient('/unused/exec.py', '/unused-project');
  t.after(() => created.state.observedChildRuns.dispose());
  const commands = [], records = [];
  created.screen.run = async () => undefined;
  // 'waiting': a change mark of the agent waits, so the port names no revision.
  created.screen.agentRevision = async () => revision === 'waiting' ? undefined : revision;
  created.runRecords.run = async (agentId, runId) => { records.push(runId); return recorded ?? { found: true, run: { agentId, runId, status: 'completed' } }; };
  created.command = async args => { commands.push(args[0]); return { run: { status: commandStatus, taskMode: 'direct' } }; };
  return { client: created, commands, records };
}

test('a finished run the snapshot does not show is read from the current run records, not by a process per ask', async t => {
  const { client: runtime, commands, records } = client(t, { recorded: { found: true, run: { agentId: 'main-old', runId: 'run-old', status: 'completed', taskMode: 'direct',
    error: { code: 'x', message: 'kept' } } } });
  for (let index = 0; index < 3; index++) {
    assert.deepEqual(await runtime.status('main-old', 'run-old'), { status: 'completed', error: { code: 'x', message: 'kept' }, taskMode: 'direct' });
  }
  assert.deepEqual(commands, []);
  assert.equal(records.length, 3, 'each ask reads the records, which keep their answer only under the current revision');
});

test('a waiting change, an unfinished status, a missing record or another run keeps the plugin status command', async t => {
  for (const [label, options] of [
    ['a change of the agent waits to be published', { revision: 'waiting' }],
    ['the run is still running', { recorded: { found: true, run: { agentId: 'main-old', runId: 'run-old', status: 'running' } }, commandStatus: 'running' }],
    ['the run waits for a decision', { recorded: { found: true, run: { agentId: 'main-old', runId: 'run-old', status: 'needs-human-decision' } }, commandStatus: 'needs-human-decision' }],
    ['the records lack the run', { recorded: { found: false } }],
    ['the records name another run', { recorded: { found: true, run: { agentId: 'main-old', runId: 'run-other', status: 'completed' } } }]
  ]) {
    const { client: runtime, commands } = client(t, options);
    const status = await runtime.status('main-old', 'run-old');
    assert.deepEqual(commands, ['status'], label);
    assert.equal(status.status, options.commandStatus ?? 'completed', label);
  }
});

test('records that cannot be read fall back to the plugin status command', async t => {
  const { client: runtime, commands } = client(t);
  runtime.runRecords.run = async () => { throw new Error('screen.py failed'); };
  assert.equal((await runtime.status('main-old', 'run-old')).status, 'completed');
  assert.deepEqual(commands, ['status']);
});
