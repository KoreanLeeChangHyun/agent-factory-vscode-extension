import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { memoryLedger } from '../support/queue-ledger.mjs';

// A chat without the plugin router (unit E8 report item 6): an independent message that waited in the first session's
// ledger while every session was busy is taken by the session that frees first. It must leave the first session's ledger
// then, or that session's next ledger batch delivers it a second time (merged with the message that really waited there).
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(condition, what) {
  for (let i = 0; i < 400; i += 1) { if (condition()) return; await settle(); }
  throw new Error('timed out waiting for ' + what);
}

function runtime() {
  const runs = new Map(), log = [], agents = new Set(['main-chat']);
  let seq = 0;
  const start = (op, agentId, text, execution) => {
    const runId = `run-${++seq}`;
    runs.set(runId, { agentId, text, execution, status: /^SLOW/.test(text) ? 'running' : 'completed' });
    log.push({ op, agentId, runId, text, execution });
    return { agentId, runId };
  };
  return {
    log, runs, queueLedger: memoryLedger(),
    release(runId) { runs.get(runId).status = 'completed'; },
    async activeRun(agentId) { for (const [runId, run] of runs) if (run.agentId === agentId && run.status === 'running') return { agentId, runId }; return undefined; },
    async submit(agentId, text, execution) { agents.add(agentId); return start('submit', agentId, text, execution); },
    async send(agentId, text, execution) { return start('send', agentId, text, execution); },
    async updates() { return { cursor: 0, updates: [] }; },
    async status(_agentId, runId) { return { status: runs.get(runId).status }; },
    async result(_agentId, runId) { const run = runs.get(runId); return { status: run.status, text: 'answer to ' + run.text.split('\n')[0] }; },
    async cancel() {}
  };
}

test('a waiting message a freed session takes leaves the first session ledger and runs once', async () => {
  const fake = runtime();
  const events = new Proxy({ onError: error => { throw new Error(String(error)); } }, { get: (target, name) => target[name] ?? (() => {}) });
  const controller = new ChatSessionController(fake, events, 'main-chat', { pollIntervalMs: 0, maxSessions: 2 });
  const send = (text, execution = {}) => controller.send(text, [], { messageId: text, taskMode: 'orchestrate', ...execution });
  const delivered = text => fake.log.filter(entry => (entry.execution?.composerMessageIds ?? [entry.execution?.messageId]).includes(text));
  const runOf = text => delivered(text)[0];
  try {
    const a = send('SLOW A');
    await until(() => runOf('SLOW A'), 'A');
    const fix = send('change A', { conversationTarget: 'current' });
    const b = send('SLOW B', { conversationTarget: 'new' });
    await until(() => runOf('SLOW B'), 'B on a second session');
    const c = send('C independent', { conversationTarget: 'new' });
    await until(() => fake.queueLedger.items.some(item => item.messageId === 'C independent'), 'C recorded while both sessions work');
    fake.release(runOf('SLOW B').runId);
    await b;
    await until(() => runOf('C independent'), 'C on the freed session');
    assert.equal(runOf('C independent').agentId, 'main-chat-c1');
    await c;
    fake.release(runOf('SLOW A').runId);
    await Promise.all([a, fix]);
    assert.equal(delivered('C independent').length, 1, 'the first session does not deliver it again');
    assert.equal(runOf('change A').agentId, 'main-chat');
    assert.match(runOf('change A').text, /^change A/, 'the follow-up runs alone, not merged with a message another session answered');
    assert.equal(fake.queueLedger.items.find(item => item.messageId === 'C independent').status, 'withdrawn');
  } finally { controller.dispose(); }
});
