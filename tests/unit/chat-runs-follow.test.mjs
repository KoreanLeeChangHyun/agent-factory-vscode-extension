import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

const { followRun, presentEndedRun } = await importTypeScript('src/modules/chat-runs/index.ts');
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');

const outputLog = () => {
  const calls = [];
  const record = name => (...args) => calls.push([name, ...args]);
  return { calls, start: record('start'), delta: record('delta'), progress: record('progress'), activity: record('activity'),
    image: record('image'), outcome: record('outcome'), observed: record('observed'), finish: record('finish') };
};
const events = () => ({ onAssistantText() {}, onProgress() {}, onUsage() {}, onActivity() {}, onError() {}, onOutput() {} });

// Unit E3: following a run is the chat-runs module's; whether the run ended is the plugin's judgement (`ended`, from the
// agent snapshot), and the status list only reads a status that came without it (`exec.py status`).
test('a followed run ends when the plugin judges it ended, whatever its status word', async () => {
  const output = outputLog();
  const statuses = [{ status: 'running', ended: false }, { status: 'runtime-error', ended: true }];
  const runtime = {
    async updates(_agent, _run, cursor) { return { cursor: cursor + 1, updates: [{ kind: 'delta', stream: 'final', id: 'm', text: 'x' }] }; },
    async status() { return statuses.shift(); },
    async result() { return { status: 'failed', text: 'broke' }; }
  };
  const ended = [];
  await followRun({ runtime, events: events(), output, options: { pollIntervalMs: 0 }, agentId: 'main', observations: new Map(),
    disposed: () => false, cancelled: () => false, takeTerminalRefusal: () => false, clearCancellation() {},
    noteTopic() {}, remember() {}, decisionEnded: async run => ended.push(run) }, 'main', 'run-1');
  assert.deepEqual(output.calls.filter(call => call[0] === 'observed'), [['observed', 'run-1']]);
  assert.equal(output.calls.at(-1)[0], 'finish');
  assert.equal(statuses.length, 0);
});

test('a status without the plugin judgement is read with the vocabulary', async () => {
  const output = outputLog();
  const runtime = { async updates(_a, _r, cursor) { return { cursor, updates: [] }; }, async status() { return { status: 'completed' }; },
    async result() { return { status: 'completed', text: 'done' }; } };
  await followRun({ runtime, events: events(), output, options: { pollIntervalMs: 0 }, agentId: 'main', observations: new Map(),
    disposed: () => false, cancelled: () => false, takeTerminalRefusal: () => false, clearCancellation() {},
    noteTopic() {}, remember() {}, decisionEnded: async () => {} }, 'main', 'run-1');
  assert.deepEqual(output.calls.at(-1).slice(0, 4), ['finish', 'run-1', 'completed', 'done']);
  const shown = outputLog();
  presentEndedRun(shown, 'main', 'run-2', { status: 'failed', text: 'no', images: [{ id: 'i', phase: 'failed' }] });
  assert.deepEqual(shown.calls.map(call => call[0]), ['start', 'image', 'finish']);
});

test('reconnection shows an unfollowed run only when the plugin judges it ended, reading its answer then', async () => {
  const results = [];
  const runtime = {
    async activeRun() {}, async send() {}, async updates() { return { cursor: 0, updates: [] }; },
    async status(_agent, runId) { return runId === 'run-going' ? { status: 'running', ended: false } : { status: 'completed', ended: true }; },
    async result(_agent, runId) { results.push(runId); return { status: 'completed', text: 'answer' }; }
  };
  const outputs = [];
  const controller = new ChatSessionController(runtime, { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onUsage() {},
    onError() {}, onActivity() {}, onOutput: output => outputs.push(output) }, 'main', { pollIntervalMs: 0 });
  await controller.reconcileRuns([{ agentId: 'main', runId: 'run-going' }, { agentId: 'main', runId: 'run-ended' }]);
  assert.deepEqual(results, ['run-ended']);
  assert.deepEqual(outputs.at(-1).runs.map(run => [run.runId, run.status]), [['run-ended', 'completed']]);
});
