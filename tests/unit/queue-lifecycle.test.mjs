import assert from 'node:assert/strict';
import { runUiInNewContext as runInNewContext } from '../support/ui-localization.mjs';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { readChatSource } from "../support/chat-source.mjs";
import { withLedger } from '../support/queue-ledger.mjs';

const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function recoveryClock(t) {
  const timers = new Set();
  t.mock.method(globalThis, 'setTimeout', callback => {
    const timer = { callback, unref() {} };
    timers.add(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', timer => timers.delete(timer));
  return {
    get pending() { return timers.size; },
    async advance() {
      const due = [...timers];
      timers.clear();
      for (const timer of due) timer.callback();
      await tick();
    }
  };
}
function events(extra = {}) {
  return { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError() {}, ...extra };
}
function runtime(extra = {}) {
  return withLedger({
    async activeRun() {},
    async send(agentId, text) { return { agentId, runId: text }; },
    async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: 'completed' }; },
    async result() { return { status: 'completed', text: 'done' }; },
    ...extra
  });
}

test('inference occupancy reaches the experiment callback separately from display usage', async () => {
  const observed = [], displayed = [];
  const observation = { usedTokens: 80, contextWindowTokens: 100, observedAt: '2026-10-07T18:00:00Z',
    sessionId: 'a', turnId: 'turn', source: 'thread/tokenUsage/updated', estimated: true, providerVersion: null };
  let delivered = false;
  const controller = new ChatSessionController(runtime({
    async updates() {
      if (delivered) return { cursor: 2, updates: [] };
      delivered = true;
      return { cursor: 2, updates: [{ kind: 'contextObservation', observation },
        { kind: 'usage', usedTokens: 70, contextWindowTokens: 100 }] };
    }
  }), events({ onContextObservation: (...args) => observed.push(args), onUsage: (...args) => displayed.push(args) }),
  'main-existing', { pollIntervalMs: 0 });
  await controller.send('message', [], {});
  assert.deepEqual(observed, [[observation, 'message']]);
  assert.equal(displayed[0][0], 70);
});

test('opt-in handoff switches only at a send boundary and preserves the stable queue owner', async () => {
  const calls = [], prepared = [];
  const controller = new ChatSessionController(runtime({
    async handoff(agent, action, payload) {
      calls.push({ agent, action, payload });
      return { state: { owner: 'A', epoch: 2, preparation: { status: 'ready', slot: 'B' } }, preparationSnapshot: { cursor: 4 } };
    },
    async send(agent, text) { calls.push({ agent, action: 'send', text }); return { agentId: agent, runId: 'next' }; }
  }), events({ onHandoffPreparation: status => prepared.push(status) }), 'main-experiment',
  { pollIntervalMs: 0, handoffExperiment: true });
  await controller.send('exact next input', [], { model: 'fixed-model', fast: false });
  assert.deepEqual(calls.map(call => call.action), ['status', 'event', 'status', 'switch', 'send', 'status', 'event']);
  assert.ok(calls.every(call => call.agent === 'main-experiment'));
  assert.deepEqual(calls[3].payload, { slot: 'A', epoch: 2 });
  assert.deepEqual(calls[1].payload.original, { text: 'exact next input', attachments: [], execution: { model: 'fixed-model', fast: false } });
  assert.equal(calls[6].payload.id, calls[1].payload.id);
  assert.equal(calls[6].payload.operation, 'processed');
  assert.equal(prepared.length, 1);
});

test('stale preparation leaves A in charge and ordinary chats never call the handoff API', async () => {
  for (const enabled of [true, false]) {
    const calls = [];
    const controller = new ChatSessionController(runtime({
      async handoff(_agent, action) {
        calls.push(action);
        if (action === 'switch') throw new Error('handoff_invalid: stale cursor');
        return { state: { owner: 'A', epoch: 0, preparation: { status: 'ready', slot: 'B' } }, preparationSnapshot: {} };
      },
      async send(agentId) { calls.push('send'); return { agentId, runId: 'next' }; }
    }), events(), 'main-experiment', { pollIntervalMs: 0, handoffExperiment: enabled });
    await controller.send('preserved input', [], {});
    assert.deepEqual(calls, enabled ? ['status', 'event', 'status', 'switch', 'send', 'status', 'event'] : ['send']);
  }
});

test('experiment persists queued originals while A is active and acknowledges the same ID after delivery', async () => {
  const terminal = deferred(), recorded = [], sent = [];
  const controller = new ChatSessionController(runtime({
    async handoff(_agent, action, payload) {
      if (action === 'event') recorded.push(payload);
      return { state: { owner: 'A', epoch: 0, preparation: null }, preparationSnapshot: {} };
    },
    async send(agentId, text) { sent.push(text); return { agentId, runId: text }; },
    async status(_agent, runId) { if (runId === 'first') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-experiment', { pollIntervalMs: 0, handoffExperiment: true });
  const first = controller.send('first', [], {});
  await tick();
  const second = controller.send('queued approval change', [], { fast: false });
  await tick();
  const original = recorded.find(item => item.original?.text === 'queued approval change');
  assert.ok(original);
  assert.deepEqual(sent, ['first']);
  terminal.resolve();
  await Promise.all([first, second]);
  assert.equal(recorded.filter(item => item.kind === 'pending-input' && item.id === original.id).length, 1);
  assert.equal(recorded.filter(item => item.operation === 'processed' && item.id === original.id).length, 1);
  assert.deepEqual(sent, ['first', 'queued approval change']);
});

test('queue promotes only accepted requests and batches snapshots and active identity', async () => {
  const terminal = deferred(), acceptance = deferred();
  const calls = [], promoted = [], cancelled = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options, images) {
      calls.push({ text, options, images });
      if (text.includes('second')) await acceptance.promise;
      return { agentId, runId: text.includes('second') ? 'second' : text };
    },
    async status(_agentId, runId) { if (runId === 'first') await terminal.promise; return { status: 'completed' }; },
    async cancel(...args) { cancelled.push(args); }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('first', [], {}, () => promoted.push('first'));
  await tick();
  const options = { taskMode: 'work-verification', model: 'original', reasoningEffort: 'high', fast: true, goalMode: true, goalObjective: 'objective', executionMode: 'workspace-write' };
  const image = { id: 'image', kind: 'image', name: 'input.png', uri: 'file:///tmp/original.png', mediaType: 'image/png' };
  const second = controller.send('second', [image], options, () => promoted.push('second'));
  const third = controller.send('third', [], { taskMode: 'direct', executionMode: 'bypass' }, () => promoted.push('third'));
  options.model = 'changed'; image.uri = 'file:///tmp/changed.png';
  assert.equal(controller.runId, 'first');
  assert.equal(controller.queueLength, 2);
  assert.deepEqual(promoted, ['first']);
  assert.deepEqual(cancelled, []);
  terminal.resolve(); await tick();
  assert.deepEqual(promoted, ['first']);
  const fourth = controller.send('fourth', [], { executionMode: 'bypass' }, () => promoted.push('fourth'));
  assert.equal(controller.queueLength, 2);
  acceptance.resolve(); await Promise.all([first, second, third, fourth]);
  assert.deepEqual(promoted, ['first', 'second', 'third', 'fourth']);
  assert.equal(calls.length, 3);
  assert.match(calls[1].text, /^second\n/);
  assert.match(calls[2].text, /third/);
  assert.match(calls[2].text, /fourth/);
  assert.equal(calls[1].options.goalMode, true);
  assert.equal(calls[1].options.model, 'original');
  assert.equal(calls[1].options.taskMode, 'work-verification');
  assert.equal(calls[1].options.executionMode, 'workspace-write');
  assert.equal(calls[1].images[0].path, '/tmp/original.png');
  assert.equal(controller.queueLength, 0);
});

test('decision-required pauses batching until an explicit answer is accepted', async () => {
  const terminal = deferred(), sent = [], promoted = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { sent.push(text); return { agentId, runId: text.startsWith('proposal') ? 'proposal' : 'next' }; },
    async status(_agentId, runId) { if (runId === 'proposal') await terminal.promise; return { status: 'completed' }; },
    async result(_agentId, runId) { return { status: runId === 'proposal' ? 'needs-human-decision' : 'completed', text: 'result', decisionKind: runId === 'proposal' ? 'approval' : undefined }; },
    // The plugin's verdict (agent snapshot openDecision, unit E2): the approval decision is open.
    async pendingDecision() { return { runId: 'proposal', canApprove: true }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('proposal', [], { taskMode: 'work' });
  await tick();
  const second = controller.send('queued', [], {}, () => promoted.push('queued'));
  const third = controller.send('also queued', [], {}, () => promoted.push('also queued'));
  terminal.resolve(); await first;
  assert.equal(controller.queueLength, 2);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^proposal\n/);
  assert.deepEqual(promoted, []);
  assert.equal(controller.approveDecision('proposal', {}, 'ko'), true);
  await Promise.all([second, third]);
  assert.equal(sent.length, 3);
  assert.match(sent[1], /제안한 범위/);
  assert.match(sent[2], /대기 메시지 1 시작 ---\nqueued/);
  assert.match(sent[2], /대기 메시지 2 시작 ---\nalso queued/);
  assert.deepEqual(promoted, ['queued', 'also queued']);
});

test('queued messages can be sent as the answer to a pending decision from the queue panel', async () => {
  const terminal = deferred(), sent = [], promoted = [], queueCounts = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { sent.push(text); return { agentId, runId: text.startsWith('proposal') ? 'proposal' : 'next' }; },
    async status(_agentId, runId) { if (runId === 'proposal') await terminal.promise; return { status: 'completed' }; },
    async result(_agentId, runId) { return { status: runId === 'proposal' ? 'needs-human-decision' : 'completed', text: 'result', decisionKind: runId === 'proposal' ? 'clarification' : undefined }; }
  }), events({ onQueueChanged: count => queueCounts.push(count) }), 'main-existing', { pollIntervalMs: 0 });
  assert.equal(controller.answerDecisionWithQueued(), false, 'nothing pending, nothing queued');
  const first = controller.send('proposal', [], {});
  await tick();
  const second = controller.send('yes, that one', [], {}, () => promoted.push('yes'));
  const third = controller.send('and keep the rest', [], {}, () => promoted.push('rest'));
  terminal.resolve(); await first;
  assert.equal(controller.queueLength, 2, 'a Human question still holds the queue');
  assert.equal(controller.answerDecisionWithQueued(), true);
  assert.equal(controller.answerDecisionWithQueued(), false, 'the batch is already on its way');
  await Promise.all([second, third]);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /대기 메시지 1 시작 ---\nyes, that one/);
  assert.match(sent[1], /대기 메시지 2 시작 ---\nand keep the rest/);
  assert.deepEqual(promoted, ['yes', 'rest']);
  assert.equal(queueCounts.at(-1), 0);
});

test('a background report that ends in a question does not lock the Human\'s queued messages behind it', async () => {
  const terminal = deferred(), sent = [], promoted = [], decisions = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { sent.push(text); return { agentId, runId: text.startsWith('[Engine') ? 'report' : 'answer' }; },
    async status(_agentId, runId) { if (runId === 'report') await terminal.promise; return { status: 'completed' }; },
    async result(_agentId, runId) { return { status: runId === 'report' ? 'needs-human-decision' : 'completed', text: 'Is the outer border the reference?', decisionKind: runId === 'report' ? 'clarification' : undefined }; }
  }), events({ onDecision: (...args) => decisions.push(args) }), 'main-existing', { pollIntervalMs: 0 });
  const report = controller.send('[Engine workflow result]', [], { deliveryId: 'delivery-1', actor: 'main' });
  await tick();
  const human = controller.send('test', [], {}, () => promoted.push('test'));
  terminal.resolve(); await report; await human;
  assert.equal(sent.length, 2, 'the Human message follows the report without a manual answer');
  assert.match(sent[1], /^test/);
  assert.deepEqual(promoted, ['test']);
  assert.ok(decisions.some(args => args[0] === 'report'), 'the question was shown');
  assert.equal(decisions.at(-1)[0], null, 'and cleared once the queued message answered it');
  assert.equal(controller.queueLength, 0);
});

test('conversation reset clears a restored pending decision', async () => {
  const decisions = [];
  const controller = new ChatSessionController(runtime({
    async pendingDecision() { return { runId: 'question' }; },
    async resetConversation() { return { conversationId: 'conversation-new', startedAt: 'now' }; }
  }), { ...events(), onDecision: (...args) => decisions.push(args) }, 'main-existing', { pollIntervalMs: 0 });
  await controller.reconnect();
  assert.deepEqual(decisions, [['question', false]]);
  await controller.resetConversation();
  assert.deepEqual(decisions.at(-1), [null]);
  assert.equal(controller.approveDecision('question', {}), false);
});

test("the primary session's open question holds only its own reports, not another session's", async () => {
  // Observed 2026-11-07 (provider-switch): the primary's question held a -c7 session's workflow report indefinitely.
  const controller = new ChatSessionController(runtime({
    async pendingDecision() { return { runId: 'question' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  await controller.reconnect();
  assert.ok(controller.reportBlockedReason(), 'a report to the asking session waits for the answer');
  assert.equal(controller.reportBlockedReason('main-existing-c7'), undefined, 'another session reports meanwhile');
  assert.equal(controller.conversationResetBlockedReason, undefined);
});

test('polling loss preserves the current run and cannot dispatch queued input before reconnect completes', async () => {
  const broken = deferred(), recovered = deferred(), calls = [], promoted = [];
  let disconnected = true;
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { calls.push(text); return { agentId, runId: text }; },
    async updates(_agentId, runId) {
      if (runId === 'first') {
        if (disconnected) { await broken.promise; throw new Error('connection lost'); }
        await recovered.promise;
      }
      return { cursor: 0, updates: [] };
    }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('first', [], {});
  await tick();
  const second = controller.send('second', [], {}, () => promoted.push('second'));
  broken.resolve(); await first;
  assert.equal(controller.runId, 'first');
  assert.equal(controller.queueLength, 1);
  assert.deepEqual(calls, ['first']);
  disconnected = false;
  await controller.reconnect();
  assert.deepEqual(promoted, []);
  recovered.resolve(); await second;
  assert.deepEqual(calls, ['first', 'second']);
  assert.deepEqual(promoted, ['second']);
});

test('queued input automatically recovers observation loss without replaying the accepted run', async t => {
  const clock = recoveryClock(t);
  for (const failure of ['updates', 'status', 'result']) {
    const observed = deferred(), lost = deferred(), terminal = deferred();
    const calls = [], promoted = [], finals = [], errors = [], deltas = [], cursors = [], activities = [];
    let offline = true, observing = 0, peak = 0;
    const controller = new ChatSessionController(runtime({
      async send(agentId, text, execution, images) {
        calls.push({ text, execution, images });
        return { agentId, runId: calls.length === 1 ? 'active' : 'next' };
      },
      async updates(_agent, runId, cursor) {
        if (runId === 'active') cursors.push(cursor);
        return { cursor: 1, updates: cursor ? [] : [
          { kind: 'delta', stream: 'final', id: 'partial', text: 'partial' },
          { kind: 'activity', id: 'compaction', category: 'tool', phase: 'started', text: 'compacting' }
        ] };
      },
      async result() { return { status: 'failed', text: '' }; },
      async [failure](_agent, runId) {
        if (runId === 'active') {
          observed.resolve();
          if (offline) { await lost.promise; throw new Error(`${failure} unavailable`); }
          observing++; peak = Math.max(peak, observing);
          await terminal.promise;
          observing--;
        }
        return failure === 'updates' ? { cursor: 0, updates: [] } : { status: 'completed', text: 'done' };
      }
    }), events({ onAssistantText: text => finals.push(text), onError: error => errors.push(error),
      onAssistantDelta: delta => deltas.push(delta.text), onActivity: activity => activities.push(activity) }),
    'main-existing', { pollIntervalMs: 1000 });
    t.after(() => controller.dispose());
    const active = controller.send('active', [], {});
    await observed.promise;
    const image = { id: 'photo', name: 'photo.png', kind: 'image', uri: 'file:///tmp/photo.png', mediaType: 'image/png' };
    const queued = controller.send('next', [image], { messageId: 'original-id', taskMode: 'work', executionMode: 'workspace-write', fast: false }, () => promoted.push('next'));
    lost.resolve(); await active;
    assert.equal(controller.runId, 'active');
    assert.equal(controller.queueLength, 1);
    assert.equal(clock.pending, 1, 'one recovery owner is scheduled');
    // A failed recovery also retains the queue and arranges another observation.
    await clock.advance();
    assert.equal(clock.pending, 1);
    offline = false;
    await clock.advance();
    assert.equal(calls.length, 1, 'a still-unobserved run must not be bypassed');
    assert.deepEqual(promoted, []);
    await controller.reconnect();
    assert.equal(peak, 1, 'manual reconnect cannot create a second observer');
    terminal.resolve(); await queued; await tick();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].execution.messageId, 'original-id');
    assert.equal(calls[1].execution.taskMode, 'work');
    assert.equal(calls[1].execution.executionMode, 'workspace-write');
    assert.equal(calls[1].execution.fast, false);
    assert.equal(calls[1].images[0].path, '/tmp/photo.png');
    assert.deepEqual(promoted, ['next']);
    if (failure !== 'updates') {
      assert.equal(cursors[0], 0);
      assert.ok(cursors.slice(1).every(cursor => cursor === 1), 'recovery resumes after displayed events');
      assert.deepEqual(deltas, ['partial', 'partial'], 'one delta per run, even after reconnection');
    }
    if (failure !== 'result') {
      assert.equal(activities.filter(activity => activity.phase === 'failed').length, failure === 'updates' ? 0 : 2,
        'terminal failure settles activities preserved across observation loss');
    }
    assert.equal(finals.length, 2);
    assert.ok(errors.length >= 1);
    assert.equal(controller.queueLength, 0);
    assert.equal(controller.runId, undefined);
    assert.equal(controller.running, false);
    assert.equal(clock.pending, 0);
  }
});

test('failed acceptance does not strand the next action or replay an ambiguously accepted batch', async t => {
  const clock = recoveryClock(t);
  for (const accepted of [false, true]) {
    const terminal = deferred(), recovery = deferred(), calls = [], promoted = [], failures = [];
    let attempted = false, lookupUnavailable = false;
    const controller = new ChatSessionController(runtime({
      async activeRun() {
        if (lookupUnavailable) { lookupUnavailable = false; throw new Error('lookup unavailable'); }
        return attempted && accepted ? { agentId: 'main-existing', runId: 'lost-ack' } : undefined;
      },
      async send(agentId, text, execution) {
        calls.push({ text, execution });
        if (text.includes('lost-ack')) { attempted = true; throw new Error('acceptance response lost'); }
        return { agentId, runId: calls.length === 1 ? 'first' : 'next' };
      },
      async status(_agent, runId) {
        if (runId === 'first') await terminal.promise;
        if (runId === 'lost-ack') { await recovery.promise; attempted = false; }
        return { status: 'completed' };
      }
    }), events(), 'main-existing', { pollIntervalMs: 1000 });
    t.after(() => controller.dispose());
    const first = controller.send('first', [], {}); await tick();
    const failed = controller.send('lost-ack', [], { taskMode: 'work' }, () => promoted.push('lost-ack'), error => failures.push(error));
    const next = controller.send('next', [], { taskMode: 'direct' }, () => promoted.push('next'));
    terminal.resolve(); await first; await failed;
    assert.equal(controller.queueLength, 1);
    assert.equal(clock.pending, 1);
    lookupUnavailable = true;
    await clock.advance();
    assert.equal(clock.pending, 1, 'a failed discovery also arranges recovery');
    assert.equal(calls.length, 2);
    await clock.advance();
    if (accepted) {
      assert.equal(calls.length, 2, 'recover acceptance before dispatching the next action');
      recovery.resolve();
    }
    await next; await tick();
    assert.equal(calls.length, 3);
    assert.match(calls[1].text, /^lost-ack/);
    assert.equal(calls[2].text, 'next');
    assert.deepEqual(promoted, ['next']);
    assert.equal(failures.length, 1);
    assert.equal(controller.queueLength, 0);
    assert.equal(controller.running, false);
  }
});

test('queued input recovers observation of an accepted Goal reopen before running once', async t => {
  const clock = recoveryClock(t), observed = deferred(), disconnected = deferred(), calls = [];
  let broken = true;
  const controller = new ChatSessionController(runtime({
    async goal() { return { accepted: { agentId: 'main-existing', runId: 'goal-run' } }; },
    async updates(_agent, runId) {
      if (runId === 'goal-run' && broken) { observed.resolve(); await disconnected.promise; throw new Error('updates unavailable'); }
      return { cursor: 0, updates: [] };
    },
    async send(agentId, text) { calls.push(text); return { agentId, runId: 'next' }; }
  }), events(), 'main-existing', { pollIntervalMs: 1000 });
  t.after(() => controller.dispose());
  const goal = controller.controlGoal('reopen');
  await observed.promise;
  const queued = controller.send('after-goal', [], {});
  disconnected.resolve(); await goal;
  assert.equal(controller.runId, 'goal-run');
  assert.equal(clock.pending, 1);
  assert.deepEqual(calls, []);
  broken = false;
  await clock.advance(); await queued;
  assert.deepEqual(calls, ['after-goal']);
  assert.equal(controller.queueLength, 0);
});

test('explicit stop targets only the current run and preserves queued requests', async () => {
  const stopped = deferred(), cancelled = [], sent = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { sent.push(text); return { agentId, runId: text }; },
    async status(_agentId, runId) { if (runId === 'first') await stopped.promise; return { status: 'completed' }; },
    async result(_agentId, runId) { return { status: runId === 'first' ? 'cancelled' : 'completed', text: '' }; },
    async cancel(...args) { cancelled.push(args); stopped.resolve(); }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('first', [], {}); await tick();
  const second = controller.send('second', [], {});
  assert.deepEqual(cancelled, []);
  await controller.cancel(); await Promise.all([first, second]);
  assert.deepEqual(cancelled, [['main-existing', 'first']]);
  assert.deepEqual(sent, ['first', 'second']);
});

test('late cancellation rejection cannot reset or block the next queued run cancellation', async () => {
  const firstTerminal = deferred(), secondUpdates = deferred(), secondReading = deferred();
  const firstCancel = deferred(), secondCancel = deferred();
  const cancelled = [], errors = [], output = [];
  const controller = new ChatSessionController(runtime({
    async updates(_agent, runId) {
      if (runId === 'second') { secondReading.resolve(); return secondUpdates.promise; }
      return { cursor: 0, updates: [] };
    },
    async status(_agent, runId) { if (runId === 'first') await firstTerminal.promise; return { status: 'cancelled' }; },
    async result() { return { status: 'cancelled', text: 'late answer' }; },
    async cancel(_agent, runId) {
      cancelled.push(runId);
      const gate = runId === 'first' ? firstCancel : secondCancel;
      const error = await gate.promise;
      if (error) throw error;
    }
  }), events({ onError: text => errors.push(text), onAssistantText: text => output.push(text),
    onAssistantDelta: delta => output.push(delta.text) }), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('first', [], {}); await tick();
  const second = controller.send('second', [], {});
  const stopFirst = controller.cancel();
  const duplicateStop = controller.cancel();
  assert.deepEqual(cancelled, ['first']);
  firstTerminal.resolve();
  await secondReading.promise;
  const stopSecond = controller.cancel();
  assert.deepEqual(cancelled, ['first', 'second']);
  firstCancel.resolve(new Error('old stop transport failed'));
  await Promise.all([stopFirst, duplicateStop]);
  secondUpdates.resolve({ cursor: 1, updates: [{ kind: 'delta', stream: 'final', id: 'late', text: 'late second delta' }] });
  await Promise.all([first, second]);
  secondCancel.resolve(); await stopSecond;
  assert.equal(errors.some(text => text.includes('old stop')), false);
  assert.deepEqual(output, []);
  assert.equal(errors.length, 2);
  assert.equal(controller.running, false);
});

test('repeated stop retries cancellation and a terminal refusal still drains the queue', async () => {
  const stopped = deferred(), cancelled = [], sent = [], errors = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { sent.push(text); return { agentId, runId: text }; },
    async status(_agentId, runId) { if (runId === 'first') await stopped.promise; return { status: 'completed' }; },
    async result(_agentId, runId) { return { status: runId === 'first' ? 'cancelled' : 'completed', text: '' }; },
    async cancel(...args) {
      cancelled.push(args);
      if (cancelled.length === 2) { stopped.resolve(); throw new Error('run_terminal: run is already terminal'); }
    }
  }), events({ onError(text) { errors.push(text); } }), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('first', [], {}); await tick();
  const second = controller.send('second', [], {});
  await controller.cancel();
  assert.equal(controller.queueLength, 1);
  await controller.cancel(); await Promise.all([first, second]);
  assert.deepEqual(cancelled, [['main-existing', 'first'], ['main-existing', 'first']]);
  assert.deepEqual(sent, ['first', 'second']);
  assert.equal(errors.some(text => /terminal/.test(text)), false);
});

test('completed run refuses cancellation without losing its final answer or the next queued input', async () => {
  const terminal = deferred(), output = [], sent = [];
  const controller = new ChatSessionController(runtime({
    async send(agent, text) { sent.push(text); return { agentId: agent, runId: text }; },
    async status(_agent, run) { if (run === 'already-complete') await terminal.promise; return { status: 'completed' }; },
    async result(_agent, run) { return { status: 'completed', text: run + ' result' }; },
    async cancel() { terminal.resolve(); throw new Error('run_terminal: already terminal'); }
  }), events({ onAssistantText: text => output.push(text) }), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('already-complete', [], {}); await tick();
  const second = controller.send('queued-next', [], {});
  await controller.cancel(); await Promise.all([first, second]);
  assert.deepEqual(sent, ['already-complete', 'queued-next']);
  assert.deepEqual(output, ['already-complete result', 'queued-next result']);
});

test('conversation reset accepts a running controller and preserves the Agent binding', async () => {
  const resets = [];
  const controller = new ChatSessionController(runtime({
    async resetConversation(agentId) {
      resets.push(agentId);
      return { conversationId: 'conversation-new', startedAt: '2026-09-19T00:00:00Z' };
    }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  assert.equal(controller.conversationResetBlockedReason, undefined);
  assert.deepEqual(await controller.resetConversation(), {
    conversationId: 'conversation-new', startedAt: '2026-09-19T00:00:00Z'
  });
  assert.deepEqual(resets, ['main-existing']);

  const terminal = deferred();
  const busy = new ChatSessionController(runtime({
    async send(agentId) { return { agentId, runId: 'active-run' }; },
    async status() { await terminal.promise; return { status: 'completed' }; },
    async resetConversation() { return { conversationId: 'conversation-reset', startedAt: 'now' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const active = busy.send('active', [], {});
  await tick();
  assert.equal((await busy.resetConversation()).conversationId, 'conversation-reset');
  terminal.resolve();
  await active;
});

test('conversation reset serializes later sends and accepts an in-flight submission', async () => {
  const reset = deferred(), calls = [];
  const controller = new ChatSessionController(runtime({
    async resetConversation() { calls.push('reset'); return reset.promise; },
    async send(agentId, text) { calls.push(`send:${text}`); return { agentId, runId: text }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const resetting = controller.resetConversation();
  const afterReset = controller.send('after-reset', [], {});
  await tick();
  assert.deepEqual(calls, ['reset']);
  reset.resolve({ conversationId: 'conversation-next', startedAt: '2026-09-19T00:00:00Z' });
  await Promise.all([resetting, afterReset]);
  assert.deepEqual(calls, ['reset', 'send:after-reset']);

  const acceptance = deferred();
  const accepting = new ChatSessionController(runtime({
    async send(agentId) { return acceptance.promise.then(() => ({ agentId, runId: 'accepted' })); },
    async resetConversation() { return { conversationId: 'conversation-reset', startedAt: 'now' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const sending = accepting.send('accepting', [], {});
  assert.equal((await accepting.resetConversation()).conversationId, 'conversation-reset');
  acceptance.resolve();
  await sending;
});

test('webview acceptance replay promotes exactly once and preserves queued image previews', async () => {
  const script = await readChatSource();
  const handler = script.slice(script.indexOf('      case "chat.started":'), script.indexOf('      case "queue.updated":'));
  const submissionHelper = script.slice(script.indexOf('  function submissionFromExecution('), script.indexOf('  function renderSubmission('));
  const context = {
    state: { pendingRequests: [{ id: 'one', execution: { taskMode: 'plan-work', businessMode: 'design', goal: false }, attachments: [{ name: 'input.png', previewUri: 'safe-preview' }] }], timeline: [] },
    message: { type: 'chat.started', id: 'one', text: 'request', attachments: [] },
    openSettingId: undefined,
    summarizeChildAgents: () => ({}), renderAll() {}, persist() {},
    // Acceptance anchors already published answer blocks under the message; the presenter is a fixture here.
    chatOutputPresenter: { anchorMessage() { return false; } },
    timeline: { scrollTop: 0, scrollHeight: 1000 }, updateAutoScrollControl() {}, updateJumpToBottom() {}
  };
  const replay = () => runInNewContext(`${submissionHelper}
switch (message.type) { ${handler} }`, context);
  replay();
  assert.equal(context.state.timeline[0].submission.taskMode, 'plan-work');
  assert.equal(context.state.timeline[0].submission.businessMode, 'design');
  assert.equal(context.state.timeline[0].submission.goal, false);
  assert.equal(context.state.timeline[0].submission.guidance, undefined);
  const submission = { taskMode: 'plan-work', businessMode: 'design', goal: false, guidance: 'Actual dispatched guidance' };
  context.message.submission = submission;
  replay();
  replay();
  assert.deepEqual(context.state.timeline[0].submission, submission);
  assert.equal(context.state.timeline[0].text, 'request');
  assert.equal(context.state.timeline.length, 1);
  assert.equal(context.state.timeline[0].attachments[0].previewUri, 'safe-preview');
  assert.equal(context.state.pendingRequests.length, 0);
});

test('known failure drains a batch while an unacknowledged dispatch is never automatically repeated', async () => {
  const terminal = deferred(), sent = [], promoted = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) {
      sent.push(text);
      if (text.includes('unacknowledged')) throw new Error('acceptance response lost');
      return { agentId, runId: text };
    },
    async status(_agentId, runId) { if (runId === 'failed') await terminal.promise; return { status: 'completed' }; },
    async result(_agentId, runId) { return { status: runId === 'failed' ? 'failed' : 'completed', text: '' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('failed', [], {}); await tick();
  const second = controller.send('unacknowledged', [], {}, () => promoted.push('unacknowledged'));
  const third = controller.send('third', [], {}, () => promoted.push('third'));
  terminal.resolve(); await Promise.all([first, second, third]);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /unacknowledged/);
  assert.match(sent[1], /third/);
  assert.equal(controller.queueLength, 0);
  assert.deepEqual(promoted, []);
  await controller.reconnect();
  assert.equal(sent.length, 2);
  assert.deepEqual(promoted, []);
});

test('input during Goal reopen acceptance waits for the accepted Goal run to finish', async () => {
  const acceptance = deferred(), terminal = deferred(), sent = [];
  const controller = new ChatSessionController(runtime({
    async goal() { return acceptance.promise; },
    async send(agentId, text) { sent.push(text); return { agentId, runId: text }; },
    async status(_agentId, runId) { if (runId === 'goal-run') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const goal = controller.controlGoal('reopen');
  const queued = controller.send('queued', [], {});
  assert.equal(controller.queueLength, 1);
  assert.deepEqual(sent, []);
  acceptance.resolve({ accepted: { agentId: 'main-existing', runId: 'goal-run' } }); await tick();
  assert.equal(controller.runId, 'goal-run');
  assert.deepEqual(sent, []);
  terminal.resolve(); await Promise.all([goal, queued]);
  assert.deepEqual(sent, ['queued']);
});

test('batch permissions intersect explicit policies and never combine unknown inheritance with explicit authority', async () => {
  for (const [modes, expected] of [
    [['bypass', 'danger-full-access'], 'danger-full-access'],
    [['bypass', 'workspace-write'], 'workspace-write'],
    [['workspace-write', 'bypass'], 'workspace-write'],
    [[undefined, 'cli-default'], undefined],
    [[undefined, 'workspace-write'], 'rejected'],
    [['bypass', 'cli-default'], 'rejected']
  ]) {
    const terminal = deferred(), calls = [], promoted = [], errors = [];
    const controller = new ChatSessionController(runtime({
      async send(agentId, text, options) { calls.push({ text, options }); return { agentId, runId: calls.length === 1 ? 'active' : 'batch' }; },
      async status(_agentId, runId) { if (runId === 'active') await terminal.promise; return { status: 'completed' }; }
    }), events({ onError(error) { errors.push(error); } }), 'main-existing', { pollIntervalMs: 0 });
    const active = controller.send('active', [], {}); await tick();
    const first = controller.send('first', [], { executionMode: modes[0] }, () => promoted.push('first'));
    const second = controller.send('second', [], { executionMode: modes[1] }, () => promoted.push('second'));
    terminal.resolve(); await Promise.all([active, first, second]);
    if (expected === 'rejected') {
      assert.equal(calls.length, 1);
      assert.deepEqual(promoted, []);
      assert.match(errors[0], /inherited and explicit permissions/);
    } else {
      assert.equal(calls.length, 2);
      assert.equal(calls[1].options.executionMode, expected);
      assert.deepEqual(promoted, ['first', 'second']);
      assert.deepEqual(errors, []);
    }
    assert.equal(controller.queueLength, 0);
  }
});

test('batching cannot transfer a human actor or verification target between original requests', async () => {
  for (const field of ['actor', 'verifiedWorkRunId']) {
    const terminal = deferred(), calls = [], promoted = [], errors = [];
    const controller = new ChatSessionController(runtime({
      async send(agentId, text) { calls.push(text); return { agentId, runId: 'active' }; },
      async status() { await terminal.promise; return { status: 'completed' }; }
    }), events({ onError(error) { errors.push(error); } }), 'main-existing', { pollIntervalMs: 0 });
    const active = controller.send('active', [], {}); await tick();
    const first = controller.send('first', [], {}, () => promoted.push('first'));
    const second = controller.send('second', [], { [field]: field === 'actor' ? 'human' : 'verified-other' }, () => promoted.push('second'));
    terminal.resolve(); await Promise.all([active, first, second]);
    assert.deepEqual(calls, ['active']);
    assert.deepEqual(promoted, []);
    assert.match(errors[0], /execution owners or verification targets/);
  }
});

test('batch includes all prepared images and preserves attachment-only message boundaries', async () => {
  const terminal = deferred(), calls = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options, images) { calls.push({ text, options, images }); return { agentId, runId: calls.length === 1 ? 'active' : 'batch' }; },
    async status(_agentId, runId) { if (runId === 'active') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const active = controller.send('active', [], {}); await tick();
  const image = name => ({ id: name, name, kind: 'image', uri: `file:///tmp/${name}`, mediaType: 'image/png' });
  const options = { model: 'first-model', reasoningEffort: 'high', fast: true, goalMode: true, goalObjective: 'shared' };
  const first = controller.send('', [image('one.png')], options);
  // Same captured settings, so both inputs share one dispatch (a different model runs apart, tested above).
  const second = controller.send('second text', [image('two.png'), { id: 'file', kind: 'file', name: 'notes.md', uri: 'file:///tmp/notes.md' }], { ...options });
  terminal.resolve(); await Promise.all([active, first, second]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].images.map(image => image.path), ['/tmp/one.png', '/tmp/two.png']);
  assert.match(calls[1].text, /대기 메시지 1 시작 ---[\s\S]*one\.png[\s\S]*대기 메시지 1 끝/);
  assert.match(calls[1].text, /대기 메시지 2 시작 ---\nsecond text[\s\S]*notes\.md/);
  assert.equal(calls[1].options.model, 'first-model');
  assert.equal(calls[1].options.goalMode, true);
  assert.equal(calls[1].options.goalObjective, 'shared');
});

test('discovery failure automatically recovers original batch members for a single later dispatch', async t => {
  const clock = recoveryClock(t);
  const discovery = deferred(), calls = [], promoted = [];
  let firstDiscovery = true;
  const controller = new ChatSessionController(runtime({
    async activeRun() { if (firstDiscovery) { firstDiscovery = false; await discovery.promise; throw new Error('offline'); } },
    async send(agentId, text) { calls.push(text); return { agentId, runId: 'batch' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  const first = controller.send('first', [], {}, () => promoted.push('first'));
  const second = controller.send('second', [], {}, () => promoted.push('second'));
  discovery.resolve(); await tick();
  assert.equal(controller.queueLength, 2);
  assert.deepEqual(calls, []);
  assert.deepEqual(promoted, []);
  assert.equal(clock.pending, 1);
  await clock.advance(); await Promise.all([first, second]);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].indexOf('first') < calls[0].indexOf('second'));
  assert.deepEqual(promoted, ['first', 'second']);
});

test('automatic recovery preserves decision holds and disposal cancels pending queue observation', async t => {
  const clock = recoveryClock(t);
  for (const dispose of [false, true]) {
    const terminal = deferred(), calls = [], decisions = [];
    let broken = true, discoveries = 0;
    const controller = new ChatSessionController(runtime({
      async activeRun() { discoveries++; },
      async send(agentId, text) { calls.push(text); return { agentId, runId: text }; },
      async updates(_agent, runId) {
        if (runId === 'proposal' && broken) { await terminal.promise; throw new Error('disconnected'); }
        return { cursor: 0, updates: [] };
      },
      async result(_agent, runId) { return { status: runId === 'proposal' ? 'needs-human-decision' : 'completed', text: 'result', decisionKind: 'clarification' }; }
    }), events({ onDecision: runId => decisions.push(runId) }), 'main-existing', { pollIntervalMs: 1000 });
    t.after(() => controller.dispose());
    const first = controller.send('proposal', [], {}); await tick();
    const queued = controller.send('waiting', [], {});
    terminal.resolve(); await first;
    assert.equal(clock.pending, 1);
    broken = false;
    if (dispose) {
      const before = discoveries;
      controller.dispose();
      await clock.advance(); await queued;
      assert.equal(discoveries, before);
      assert.deepEqual(calls, ['proposal']);
    } else {
      await clock.advance();
      assert.equal(controller.queueLength, 1);
      assert.equal(clock.pending, 0, 'an explicit decision is a real pause');
      assert.equal(decisions.at(-1), 'proposal');
      assert.deepEqual(calls, ['proposal']);
      await controller.send('answer', [], {}); await queued;
      assert.deepEqual(calls, ['proposal', 'answer', 'waiting']);
    }
  }
});

test('batch drain waits for already received attachment preparation before taking its snapshot', async () => {
  const terminal = deferred(), preparation = deferred(), calls = [];
  let preparing = false;
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { calls.push(text); return { agentId, runId: calls.length === 1 ? 'active' : 'batch' }; },
    async status(_agentId, runId) { if (runId === 'active') await terminal.promise; return { status: 'completed' }; }
  }), events({ async onBeforeQueueDrain() { if (preparing) await preparation.promise; } }), 'main-existing', { pollIntervalMs: 0 });
  const active = controller.send('active', [], {}); await tick();
  const first = controller.send('ready', [], {});
  preparing = true;
  terminal.resolve(); await tick();
  assert.deepEqual(calls, ['active']);
  const second = controller.send('prepared image', [{ id: 'image', name: 'image.png', kind: 'image', uri: 'file:///tmp/image.png', mediaType: 'image/png' }], {});
  preparation.resolve(); await Promise.all([active, first, second]);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /ready[\s\S]*prepared image/);
});


test('workflow guidance follows each queued snapshot and Normal preserves ordinary requests', async () => {
  const terminal = deferred(), calls = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, execution) {
      calls.push({ text, execution });
      return { agentId, runId: calls.length === 1 ? 'first' : 'batch' };
    },
    async status(_agentId, runId) {
      if (runId === 'first') await terminal.promise;
      return { status: 'completed' };
    }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('ordinary', [], { taskMode: 'work', businessMode: 'normal' });
  await tick();
  const options = { taskMode: 'work', businessMode: 'interview' };
  const interview = controller.send('Interview text', [], options);
  const design = controller.send('Design text', [], { taskMode: 'work', businessMode: 'design' });
  options.businessMode = 'planning';
  terminal.resolve();
  await Promise.all([first, interview, design]);
  assert.match(calls[0].text, /^ordinary(?:\n|$)/);
  assert.equal(calls[1].execution.taskMode, 'work');
  assert.equal(calls[1].execution.businessMode, 'normal');
  assert.equal((calls[1].text.match(/Workflow guidance for this message only:/g) || []).length, 2);
  assert.match(calls[1].text, /Interview text[\s\S]*message only: interview[\s\S]*Design text[\s\S]*message only: design/);
  assert.doesNotMatch(calls[1].text, /message only: planning/);
  assert.match(calls[1].text, /Document skill's current document contract/);
  assert.match(calls[1].text, /non-authoritative Refined documents/);
  assert.match(calls[1].text, /canonical paths and package format/);
  assert.match(calls[1].text, /docs\/skills\//);
  assert.doesNotMatch(calls[1].text, /docs\/specification\/|index\.html|Write BOTH/);
  assert.match(calls[1].text, /SKILL\.md/);
});

test('new sessions receive Planning guidance while retaining original promotion callbacks', async () => {
  const calls = [], promoted = [];
  const controller = new ChatSessionController(runtime({
    async submit(agentId, text, execution) {
      calls.push({ text, execution });
      return { agentId, runId: 'new-run' };
    }
  }), events(), undefined, { pollIntervalMs: 0 });
  await controller.send('Plan this feature', [], { taskMode: 'work', businessMode: 'planning' }, () => promoted.push('Plan this feature'));
  assert.match(calls[0].text, /^Plan this feature[\s\S]*\[Workflow guidance for this message only: planning\]/);
  assert.equal(calls[0].execution.taskMode, 'work');
  assert.deepEqual(promoted, ['Plan this feature']);
});


test('inspection snapshots are dispatched separately from queued implementation', async () => {
  const terminal = deferred(), calls = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, execution) {
      calls.push({ text, execution });
      return { agentId, runId: calls.length === 1 ? 'first' : `run-${calls.length}` };
    },
    async status(_agentId, runId) {
      if (runId === 'first') await terminal.promise;
      return { status: 'completed' };
    }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('first', [], { taskMode: 'work' });
  await tick();
  const inspection = { taskMode: 'direct', inspectionOnly: true, businessMode: 'design' };
  const second = controller.send('Inspect existing changes', [], inspection);
  const third = controller.send('Implement later', [], { taskMode: 'work' });
  inspection.inspectionOnly = false;
  terminal.resolve();
  await Promise.all([first, second, third]);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].execution.taskMode, 'direct');
  assert.match(calls[1].text, /^Inspect existing changes/);
  assert.match(calls[1].text, /standalone inspection by Main/);
  assert.match(calls[1].text, /Do not implement repairs/);
  assert.doesNotMatch(calls[1].text, /Workflow guidance|Implement later/);
  assert.equal(calls[2].execution.taskMode, 'work');
  assert.match(calls[2].text, /^Implement later\n/);
});

test('inspection decision continuation retains its captured settings over current composer settings', async () => {
  const calls = [], resumed = deferred();
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, execution) {
      calls.push({ text, execution });
      if (calls.length === 2) resumed.resolve();
      return { agentId, runId: calls.length === 1 ? 'inspection' : 'answer' };
    },
    async result(_agentId, runId) {
      return { status: runId === 'inspection' ? 'needs-human-decision' : 'completed', text: 'Approve inspection proposal', decisionKind: runId === 'inspection' ? 'approval' : undefined };
    },
    // The plugin's verdict (agent snapshot openDecision, unit E2): the approval decision is open.
    async pendingDecision() { return { runId: 'inspection', canApprove: true }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const original = { taskMode: 'direct', inspectionOnly: true, businessMode: 'design',
    agentModels: { work: { model: 'captured-worker' } }, agentPermissions: { work: 'workspace-write' } };
  await controller.send('Inspect', [], original);
  assert.equal(controller.approveDecision('inspection', { taskMode: 'work', inspectionOnly: false, businessMode: 'planning',
    agentModels: { work: { model: 'composer-worker' } }, agentPermissions: { work: 'danger-full-access' },
    goalMode: true, goalObjective: 'Implement from UI', model: 'current-main' }), true);
  await resumed.promise;
  assert.equal(calls[1].execution.taskMode, 'direct');
  assert.equal(calls[1].execution.inspectionOnly, true);
  assert.equal(calls[1].execution.businessMode, 'design');
  assert.deepEqual(calls[1].execution.agentModels, original.agentModels);
  assert.deepEqual(calls[1].execution.agentPermissions, original.agentPermissions);
  assert.equal(calls[1].execution.model, 'current-main');
  assert.equal(calls[1].execution.goalMode, false);
  assert.equal(Object.hasOwn(calls[1].execution, 'goalObjective'), false);
  assert.match(calls[1].text, /Do not implement repairs/);
});


test('inspection dispatch suppresses Goal for both new and existing sessions without mutating input', async () => {
  for (const agentId of [undefined, 'main-existing']) {
    const calls = [];
    const accept = async (id, text, execution) => {
      calls.push({ text, execution });
      return { agentId: id, runId: 'inspection' };
    };
    const controller = new ChatSessionController(runtime({ submit: accept, send: accept }), events(), agentId, { pollIntervalMs: 0 });
    const execution = { taskMode: 'direct', inspectionOnly: true, goalMode: true, goalObjective: 'Old implementation objective' };
    await controller.send('Inspect existing changes', [], execution);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].execution.goalMode, false);
    assert.equal(Object.hasOwn(calls[0].execution, 'goalObjective'), false);
    assert.equal(calls[0].execution.taskMode, 'direct');
    assert.equal(execution.goalMode, true);
    assert.equal(execution.goalObjective, 'Old implementation objective');
  }
});


test('controller forwards the composer objective independently of workflow and attachments', async () => {
  for (const agentId of [undefined, 'main-existing']) {
    const calls = [];
    const accept = async (id, text, execution) => {
      calls.push({ text, execution });
      return { agentId: id, runId: 'composer-goal' };
    };
    const controller = new ChatSessionController(runtime({ send: accept, submit: accept }), events(), agentId, { pollIntervalMs: 0 });
    await controller.send('Current composer goal', [{ kind: 'file', name: 'notes.txt', uri: 'file:///tmp/notes.txt' }], {
      goalMode: true, goalObjective: 'Current composer goal', businessMode: 'design'
    });
    assert.equal(calls[0].execution.goalObjective, 'Current composer goal');
    assert.equal(calls[0].execution.goalMode, true);
    assert.ok(calls[0].text.includes('Current composer goal'));
    assert.notEqual(calls[0].text, calls[0].execution.goalObjective);
    controller.dispose();
  }
});


test('all message actions retain queue identity and cannot merge across routes', async () => {
  const terminal = deferred(), calls = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, execution) { calls.push({ text, execution }); return { agentId, runId: text }; },
    async status(_agentId, runId) { if (runId === 'holding') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const holding = controller.send('holding', [], {});
  await tick();
  const actions = ['work', 'plan', 'verification', 'plan-work', 'work-verification', 'plan-work-verification', 'direct'];
  const pending = actions.map(taskMode => controller.send(taskMode, [], { taskMode }));
  terminal.resolve();
  await Promise.all([holding, ...pending]);
  assert.deepEqual(calls.slice(1).map(call => call.execution.taskMode), actions);
  assert.deepEqual(calls.slice(1).map(call => call.text.split('\n')[0]), actions);
});

test('direct requests get the expert settings without conductor guidance while managed routes retain model overrides', async () => {
  const calls = [], accepted = [];
  const agentModels = { work: { model: 'worker-one' }, verification: { model: 'review-two' } };
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options) { calls.push({ text, options }); return { agentId, runId: String(calls.length) }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const modes = [undefined, 'direct', 'work', 'plan', 'verification', 'plan-work', 'work-verification', 'plan-work-verification'];
  for (const taskMode of modes) {
    await controller.send('Hello', [], { taskMode, agentModels }, value => accepted.push(value));
    const call = calls.at(-1), submission = accepted.at(-1);
    assert.deepEqual(call.options.agentModels, agentModels);
    if (!taskMode || taskMode === 'direct') {
      // A direct session may start expert helpers (Human decision 2026-11-10), so it learns their settings only.
      assert.match(call.text, /^Hello\n\n\[Delegated agent model settings for this request\]/);
      assert.ok(call.text.includes(JSON.stringify(agentModels)));
      assert.doesNotMatch(call.text, /\[Orchestrator mode\]|\[Conversation-based background workflow\]/);
      assert.equal(call.text, 'Hello' + submission.guidance);
    } else {
      assert.match(call.text, /\[Delegated agent model settings for this request\]/);
      assert.ok(call.text.includes(JSON.stringify(agentModels)));
      assert.equal(call.text, 'Hello' + submission.guidance);
    }
  }
});

test('delegated role settings stay separate across queued dispatches and reach Main guidance', async () => {
  const calls = [], terminal = deferred();
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options) { calls.push({ text, options }); return { agentId, runId: String(calls.length) }; },
    async status(_agentId, runId) { if (runId === '1') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('active', [], {});
  await tick();
  const one = { work: { model: 'worker-one', reasoningEffort: 'high' } };
  const two = { verification: { model: 'review-two', reasoningEffort: 'low' } };
  const second = controller.send('second', [], { taskMode: 'work', agentModels: one });
  const third = controller.send('third', [], { taskMode: 'work', agentModels: two });
  terminal.resolve();
  await Promise.all([first, second, third]);
  assert.equal(calls.length, 3);
  assert.match(calls[1].text, /worker-one/);
  assert.doesNotMatch(calls[1].text, /review-two/);
  assert.match(calls[2].text, /review-two/);
  assert.match(calls[1].text, /--work-reasoning-effort/);
});


// Each sent message keeps the model, effort and Fast captured when it was sent: queued inputs of the same action with
// different settings run separately, while inputs with identical settings still merge (Human request 2026-10-19).
test('queued inputs keep their captured model, effort and Fast; identical settings still merge', async () => {
  const calls = [], terminal = deferred();
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options) { calls.push({ text, options }); return { agentId, runId: String(calls.length) }; },
    async status(_agentId, runId) { if (runId === '1') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const active = controller.send('active', [], {});
  await tick();
  const a = { taskMode: 'direct', model: 'gpt-6-astra', reasoningEffort: 'medium', fast: false };
  const b = { taskMode: 'direct', model: 'gpt-6.1-sol', reasoningEffort: 'high', fast: true };
  const sent = [controller.send('A one', [], { ...a }), controller.send('A two', [], { ...a }), controller.send('B', [], { ...b }),
    controller.send('B fast off', [], { ...b, fast: false }), controller.send('B effort', [], { ...b, fast: false, reasoningEffort: 'low' })];
  terminal.resolve();
  await Promise.all([active, ...sent]);
  assert.equal(calls.length, 5, 'A one and A two merge; each different setting runs apart');
  assert.match(calls[1].text, /A one/);
  assert.match(calls[1].text, /A two/);
  const settings = call => [call.options.model, call.options.reasoningEffort, call.options.fast];
  assert.deepEqual(settings(calls[1]), ['gpt-6-astra', 'medium', false]);
  assert.deepEqual(settings(calls[2]), ['gpt-6.1-sol', 'high', true], 'B keeps its own model, effort and Fast');
  assert.doesNotMatch(calls[2].text, /A one|A two/);
  assert.deepEqual(settings(calls[3]), ['gpt-6.1-sol', 'high', false]);
  assert.deepEqual(settings(calls[4]), ['gpt-6.1-sol', 'low', false]);
});

test('queued one-shot goals stay separate from ordinary sends and different goals', async () => {
  const terminal = deferred(), calls = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options) { calls.push({ text, options }); return { agentId, runId: calls.length === 1 ? 'active' : text }; },
    async status(_agentId, runId) { if (runId === 'active') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const active = controller.send('active', [], {}); await tick();
  const first = controller.send('goal one', [], { goalMode: true, goalObjective: 'one' });
  const second = controller.send('goal two', [], { goalMode: true, goalObjective: 'two' });
  const normal = controller.send('ordinary', [], { goalMode: false });
  terminal.resolve(); await Promise.all([active, first, second, normal]);
  assert.deepEqual(calls.map(call => call.text), ['active', 'goal one', 'goal two', 'ordinary']);
  assert.equal(calls[1].options.goalObjective, 'one');
  assert.equal(calls[2].options.goalObjective, 'two');
  assert.equal(calls[1].options.goalMode, true);
  assert.equal(calls[2].options.goalMode, true);
  assert.equal(calls[3].options.goalMode, false);
  assert.equal(calls[3].options.goalObjective, undefined);
});


test('accepted submission captures exact guidance and original per-message intent across a queued batch', async () => {
  const terminal = deferred(), calls = [], accepted = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { calls.push(text); return { agentId, runId: calls.length === 1 ? 'first' : 'batch' }; },
    async status(_agentId, runId) { if (runId === 'first') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('ordinary', [], {}, value => accepted.push(value));
  await tick();
  const settings = { work: { model: 'worker-exact', reasoningEffort: 'high', fast: true } };
  const options = { taskMode: 'plan-work', businessMode: 'interview', agentModels: settings };
  const second = controller.send('Original interview', [{ id: 'file', kind: 'file', name: 'notes.md', uri: 'file:///tmp/notes.md' }], options, value => accepted.push(value));
  const third = controller.send('Original design', [], { taskMode: 'plan-work', businessMode: 'design', agentModels: settings }, value => accepted.push(value));
  options.businessMode = 'normal';
  terminal.resolve();
  await Promise.all([first, second, third]);
  const { runId, acceptedAt, ...firstIntent } = accepted[0];
  assert.deepEqual(firstIntent, { taskMode: 'direct', businessMode: 'normal', goal: false, guidance: '' });
  assert.equal(runId, 'first');
  assert.ok(Number.isFinite(Date.parse(acceptedAt)));
  assert.equal(accepted[1].businessMode, 'interview');
  assert.equal(accepted[2].businessMode, 'design');
  assert.equal(accepted[1].taskMode, 'plan-work');
  for (const submission of accepted.slice(1)) {
    assert.equal(submission.runId, 'batch', 'Every queued input keeps the accepted batch identity');
    assert.ok(Number.isFinite(Date.parse(submission.acceptedAt)));
    assert.match(submission.guidance, /worker-exact/);
    const common = submission.guidance.indexOf('\n\n[Conversation-based background workflow]');
    assert.ok(common > 0);
    assert.ok(calls[1].includes(submission.guidance.slice(0, common)));
    assert.ok(calls[1].startsWith(submission.guidance.slice(common)));
  }
  assert.equal(calls[1].split('[Delegated agent model settings for this request]').length - 1, 1);
  assert.equal(calls[1].split('worker-exact').length - 1, 1);
  assert.equal(calls[1].split('file:///tmp/notes.md').length - 1, 1);
  assert.equal(calls[1].split('[Workflow guidance for this message only:').length - 1, 2);
});

test('single dispatch acknowledges exact application suffix and effective Goal/Verification metadata', async () => {
  const calls = [], accepted = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { calls.push(text); return { agentId, runId: 'run' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  await controller.send('  Original goal  ', [], { goalMode: true, goalObjective: 'Original goal', businessMode: 'planning', agentModels: { work: { model: 'test-model' } } }, value => accepted.push(value));
  assert.equal(calls[0], '  Original goal  ' + accepted[0].guidance);
  assert.equal(accepted[0].goal, true);
  await controller.send('Inspect', [], { taskMode: 'verification', businessMode: 'design', goalMode: true }, value => accepted.push(value));
  assert.equal(accepted[1].taskMode, 'verification');
  assert.equal(accepted[1].businessMode, 'normal');
  assert.equal(accepted[1].goal, false);
  assert.equal(calls[1], 'Inspect' + accepted[1].guidance);
});

test('role permissions stay captured and prevent queue merging', async () => {
  const calls = [], terminal = deferred();
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options) { calls.push({ text, options }); return { agentId, runId: String(calls.length) }; },
    async status(_agentId, runId) { if (runId === '1') await terminal.promise; return { status: 'completed' }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('active', [], {});
  await tick();
  const one = { work: 'workspace-write' };
  const two = { work: 'bypass' };
  const second = controller.send('second', [], { taskMode: 'work', agentPermissions: one });
  const third = controller.send('third', [], { taskMode: 'work', agentPermissions: two });
  terminal.resolve();
  await Promise.all([first, second, third]);
  assert.equal(calls.length, 3);
  assert.match(calls[1].text, /workspace-write/);
  assert.deepEqual(calls[1].options.agentPermissions, one);
  assert.deepEqual(calls[2].options.agentPermissions, two);
  assert.match(calls[2].text, /bypass/);
  assert.match(calls[1].text, /--work-execution-mode/);
});


test('Main answers a new question with background identities after workflow acceptance', async () => {
  const calls = [];
  const children = [{ agentId: 'work-background', runId: 'work-run', role: 'work', status: 'running' },
    ...['completed', 'cancelled', 'failed'].map(status => ({ agentId: `past-${status}`, runId: 'past-run', role: 'work', status })),
    { agentId: 'old-decision', runId: 'old-run', role: 'work', status: 'needs-human-decision', currentConversation: false },
    { agentId: 'current-decision', runId: 'decision-run', role: 'work', status: 'needs-human-decision', currentConversation: true }];
  const controller = new ChatSessionController(runtime({
    async listChildSessions() { return children; },
    async send(agentId, text, execution) { calls.push({ text, execution }); return { agentId, runId: `main-${calls.length}` }; }
  }), events(), 'main-existing', { pollIntervalMs: 0 });
  await controller.send('Execute the agreed workflow', [], { taskMode: 'work' });
  assert.match(calls[0].text, /finish this Main turn promptly/);
  assert.equal(controller.running, false);
  await controller.send('What does this setting mean?', [], { taskMode: 'orchestrate' });
  assert.equal(calls[1].execution.taskMode, 'orchestrate');
  assert.match(calls[1].text, /work-background/);
  assert.match(calls[1].text, /without cancelling/);
  assert.match(calls[1].text, /current-decision/);
  assert.doesNotMatch(calls[1].text, /past-|old-decision/);
  await controller.send('Another question', [], { taskMode: 'direct' });
  assert.doesNotMatch(calls[2].text, /Background workflow status|work-background/, 'performer mode omits task-assignment context');
});

for (const decisionKind of [undefined, 'clarification']) {
  test(`non-approval decision ${decisionKind} rejects approve and accepts direct answer`, async () => {
    const sent = [], decisions = [];
    const controller = new ChatSessionController(runtime({
      async send(agentId, text) { sent.push(text); return { agentId, runId: sent.length === 1 ? 'question' : 'answer' }; },
      async result(_agentId, runId) { return { status: runId === 'question' ? 'needs-human-decision' : 'completed', text: 'Which target?', decisionKind: runId === 'question' ? decisionKind : undefined }; }
    }), { ...events(), onDecision: (...args) => decisions.push(args) }, 'main-existing', { pollIntervalMs: 0 });
    await controller.send('Investigate', [], {});
    assert.equal(controller.approveDecision('question', {}), false);
    assert.equal(sent.length, 1);
    assert.deepEqual(decisions.at(-1), ['question', false]);
    await controller.send('Target A', [], {});
    assert.equal(sent.length, 2);
  });
}

test('overlapping resets share one operation and transport failures are not retried', async () => {
  const pending = deferred();
  let calls = 0;
  const controller = new ChatSessionController(runtime({
    async resetConversation() { calls++; return pending.promise; }
  }), events(), 'main-existing');
  const first = controller.resetConversation();
  const second = controller.resetConversation();
  pending.resolve({ conversationId: 'conversation-new', startedAt: 'now' });
  assert.deepEqual(await first, await second);
  assert.equal(calls, 1);
  const broken = new ChatSessionController(runtime({
    async resetConversation() { calls++; throw new Error('transport disconnected'); }
  }), events(), 'main-existing');
  await assert.rejects(broken.resetConversation(), /transport disconnected/);
  assert.equal(calls, 2);
});

test('confirmation protocol validates request identities and retains legacy ready messages', async () => {
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  for (const message of [{ type: 'client.ready' }, { type: 'client.ready', pendingMessageIds: ['first', 'second'] }, { type: 'chat.status', ids: ['first', 'second'] }]) {
    assert.deepEqual(parseClientMessage(message), message);
  }
  for (const value of [null, [null], [''], ['x'.repeat(129)], 'first']) {
    assert.equal(parseClientMessage({ type: 'chat.status', ids: value }), undefined);
    assert.equal(parseClientMessage({ type: 'client.ready', pendingMessageIds: value }), undefined);
  }
});

test('restored composer rows normalize only transport metadata and empty model controls', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const row = { id: 'original', text: 'preserved', attachments: [{ id: 'file', name: 'original.md', kind: 'file', uri: 'file:///original.md' }],
    execution: { fast: false, goal: false, taskMode: 'work', conversationTarget: 'current',
      agentPermissions: { main: 'workspace-write' }, agentModels: { router: { model: '', reasoningEffort: '', fast: false } } },
    submittedAt: '2026-10-16T19:00:00Z', rejected: true };
  for (const request of [{ type: 'client.ready', pendingMessageIds: [row.id] }, { type: 'chat.status', ids: [row.id], retry: true }]) {
    const parsed = parseClientMessage({ ...request, pendingRequests: [row] });
    assert.ok(parsed);
    assert.deepEqual(parsed.pendingRequests[0], { type: 'chat.send', id: row.id, text: row.text, attachments: row.attachments,
      execution: { ...row.execution, agentModels: { router: { fast: false } } } });
    for (const invalid of [
      { ...row, type: 'sudo.reply' },
      { ...row, execution: { ...row.execution, fast: 'false' } },
      { ...row, execution: { ...row.execution, agentPermissions: { main: 'grant-everything' } } },
      { ...row, execution: { ...row.execution, agentModels: { router: { model: '../invalid' } } } }
    ]) assert.equal(parseClientMessage({ ...request, pendingRequests: [invalid] }), undefined);
  }
});


test('Maestro selection preserves originals and separates normal queued inputs without changing execution authority', async () => {
  const terminal = deferred(), calls = [], accepted = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text, options) { calls.push({agentId, text, options}); return {agentId, runId: String(calls.length)}; },
    async status(_agent, runId) { if (runId === '1') await terminal.promise; return {status: 'completed'}; }
  }), events(), 'same-main', {pollIntervalMs: 0});
  const first = controller.send('running original', [], {}); await tick();
  const settings = {taskMode: 'orchestrate', businessMode: 'maestro', model: 'designated-model', fast: false, executionMode: 'workspace-write', messageId: 'message-exact', receivedAt: '2026-10-07T20:00:00Z'};
  const second = controller.send('Maestro exact original', [], settings, value => accepted.push(value));
  const third = controller.send('normal later original', [], {...settings, businessMode: 'normal', messageId: 'message-next'}, value => accepted.push(value));
  settings.businessMode = 'normal'; terminal.resolve(); await Promise.all([first,second,third]);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(value => value.agentId === 'same-main'));
  assert.match(calls[1].text, /Maestro exact original/);
  assert.match(calls[1].text, /Message reference: message-exact/);
  assert.equal(calls[1].options.taskMode, 'orchestrate');
  assert.equal(calls[1].options.model, 'designated-model');
  assert.equal(calls[1].options.executionMode, 'workspace-write');
  assert.equal(calls[1].options.fast, false);
  assert.equal(accepted[0].businessMode, 'maestro');
  assert.equal(accepted[1].businessMode, 'normal');
  assert.equal(controller.queueLength, 0);
});

test('a waiting queued message can be withdrawn before dispatch without touching the running run', async () => {
  // Human request 2026-10-13 (chat UX): queued input can be removed or edited before it runs.
  const terminal = deferred(), sent = [], queueSizes = [];
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { sent.push(text); return { agentId, runId: text.split('\n')[0] }; },
    async status(_agentId, runId) { if (runId === 'first') await terminal.promise; return { status: 'completed' }; }
  }), events({ onQueueChanged: size => queueSizes.push(size) }), 'main-existing', { pollIntervalMs: 0 });
  const first = controller.send('first', [], { messageId: 'm1' });
  await tick();
  const second = controller.send('second', [], { messageId: 'm2' });
  const third = controller.send('third', [], { messageId: 'm3' });
  assert.equal(controller.queueLength, 2);
  // The plugin ledger judges the withdrawal (unit E11).
  assert.equal(await controller.removeQueued('m2'), true);
  assert.equal(await controller.removeQueued('m2'), false, 'a message is withdrawn once');
  assert.equal(await controller.removeQueued('m1'), false, 'the running message is not in the queue');
  assert.equal(controller.queueLength, 1);
  await second; // The withdrawn send settles instead of hanging.
  terminal.resolve();
  await Promise.all([first, third]);
  assert.deepEqual(sent.map(text => text.split('\n')[0]), ['first', 'third']);
  assert.ok(!sent.some(text => text.includes('second')));
  assert.equal(controller.queueLength, 0);
  assert.ok(queueSizes.includes(1));
});

test('queue.remove is validated before it reaches the host', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  assert.deepEqual(parseClientMessage({ type: 'queue.remove', id: 'm1', restore: true }), { type: 'queue.remove', id: 'm1', restore: true });
  assert.deepEqual(parseClientMessage({ type: 'queue.remove', id: 'm1', extra: 1 }), { type: 'queue.remove', id: 'm1' });
  assert.equal(parseClientMessage({ type: 'queue.remove', id: '' }), undefined);
  assert.equal(parseClientMessage({ type: 'queue.remove', id: 'm1', restore: 'yes' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'queue.remove', id: 'm1', dismiss: true, restore: true }), { type: 'queue.remove', id: 'm1', restore: true, dismiss: true });
  assert.equal(parseClientMessage({ type: 'queue.remove', id: 'm1', dismiss: 1 }), undefined);
});

test('a delivered background report shows as a short label, not its runtime notification, and is not the Human\'s turn', async () => {
  // 2026-10-18: the running report's request title showed the whole "[Engine workflow result …]" JSON record.
  const outputs = [], sent = [];
  const notification = '[Engine workflow result — not a new Human request]\n{"loopId":"loop-1","status":"completed"}\nReference index only.';
  const controller = new ChatSessionController(runtime({
    async send(agentId, text) { sent.push(text); return { agentId, runId: `run-${sent.length}` }; }
  }), events({ onOutput: output => outputs.push(output) }), 'main-existing', { pollIntervalMs: 0 });
  await controller.send(notification, [], { deliveryId: 'delivery-1', actor: 'main' });
  await controller.send('다음 질문', [], {});
  const requests = new Map(outputs.flatMap(output => output.runs.map(run => [run.runId, run.request])));
  const { localize } = await importTypeScript('src/common/localization.ts');
  assert.equal(requests.get('run-1'), localize('output.deliveryRequest'));
  assert.ok(['Work result report', '작업 결과 보고'].includes(requests.get('run-1')));
  assert.equal(requests.get('run-2'), '다음 질문');
  assert.ok(sent[0].startsWith('[Engine workflow result'), 'the runtime still receives the exact notification');
  assert.ok(![...requests.values()].some(text => text.includes('loopId')));
});

test('the reports the plugin put on the ledger are taken when the session is free, as one run under the batch identity', async t => {
  // Unit E7: `background.py reports` queues a finished task's report on the session's ledger; the chat takes it.
  const calls = [];
  const fake = runtime({ async send(agentId, text, execution) { calls.push({ agentId, text, execution }); return { agentId, runId: 'run-' + calls.length }; } });
  const controller = new ChatSessionController(fake, events(), 'main-existing', { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  assert.equal(await controller.collectLedger(), 'empty', 'nothing waits');
  await fake.queueLedger.enqueue('main-existing', { dispatchId: 'dispatch-report-a-1', text: '[report]', attachments: [], execution: { taskMode: 'direct', deliveryId: 'dispatch-report-a-1' } });
  assert.equal(await controller.collectLedger({ model: 'fallback-model' }), 'taken');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].text, '[report]');
  assert.equal(calls[0].execution.deliveryId, 'dispatch-report-a-1');
  assert.equal(calls[0].execution.model, 'fallback-model', 'a provider switched for quota applies to the report');
  assert.match(calls[0].execution.composerDispatchId, /^dispatch-queue-/, 'the run carries the batch identity, so the ledger sees it start');
  await fake.queueLedger.enqueue('main-existing', { dispatchId: 'dispatch-child-b', text: '[lane report]', attachments: [], execution: { taskMode: 'direct', deliveryId: 'dispatch-child-b' } });
  const human = controller.send('human', [], {});
  assert.equal(await controller.collectLedger(), 'busy', 'a session sending takes nothing more');
  await human;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(calls.map(call => call.text), ['[report]', '[lane report]', 'human'], 'the waiting report leaves first, alone, then the Human input');
  assert.equal(fake.queueLedger.enqueueTakes, 1, 'the Human input is recorded with the first take; the next batch only takes');
});

test("another owner's mention the plugin queued is shown in this chat as the message its run answers", async t => {
  // Observed 2026-12-22: `@S003` reached S003, which answered, but S003's chat showed the answer without the message.
  const received = [], calls = [];
  const fake = runtime({ async send(agentId, text, execution) { calls.push({ text, execution }); return { agentId, runId: 'run-' + calls.length }; } });
  const controller = new ChatSessionController(fake, { ...events(), onReceived: (id, text, _attachments, submission) => received.push([id, text, submission.runId]) }, 'main-existing', { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  await fake.queueLedger.enqueue('main-existing', { dispatchId: 'dispatch-mention-msg-1', messageId: 'msg-1', text: '@S003 확인해 주세요', attachments: [], execution: {} });
  assert.equal(await controller.collectLedger(), 'taken');
  await fake.queueLedger.enqueue('main-existing', { dispatchId: 'dispatch-report-c-1', text: '[report]', attachments: [], execution: { taskMode: 'direct', deliveryId: 'dispatch-report-c-1' } });
  await new Promise(resolve => setTimeout(resolve, 20));
  await controller.collectLedger();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(calls.map(call => call.text.split('\n')[0]), ['@S003 확인해 주세요', '[report]']);
  assert.deepEqual(received, [['msg-1', '@S003 확인해 주세요', 'run-1']], 'the mention is shown once; a report is not a message');
});

test('a report queued behind an older ledger input starts as soon as that input\'s run ends, with no other trigger', async t => {
  // Observed 2026-12-05 (main-c2146e4d…): `background.py reports` queued a finished helper's report at 15:51:02; the
  // collect took the older Human input waiting in the same ledger, answered "taken", and after that run ended at
  // 15:51:15 nothing took the report until the next report was queued at 15:54:02 (and that one waited for the Human's
  // next message at 15:56:45). The drain now takes again what the ledger still holds once a ledger batch's run ended.
  const order = [];
  const fake = runtime({
    async send(agentId, text, execution) { order.push(`send:${text.split('\n')[0]}`); return { agentId, runId: `run-${order.filter(item => item.startsWith('send:')).length}`, execution }; },
    async result(agentId, runId) { order.push(`ended:${runId}`); return { status: 'completed', text: 'done' }; }
  });
  const controller = new ChatSessionController(fake, events(), 'main-existing', { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  await fake.queueLedger.enqueue('main-existing', { dispatchId: 'dispatch-input-older', messageId: 'older', text: 'older input', attachments: [], execution: { taskMode: 'direct', messageId: 'older' } });
  await fake.queueLedger.enqueue('main-existing', { dispatchId: 'dispatch-report-b-1', text: '[report]', attachments: [], execution: { taskMode: 'direct', deliveryId: 'dispatch-report-b-1' } });
  assert.equal(await controller.collectLedger(), 'taken', 'the take gives the older input first, alone');
  for (let index = 0; index < 50 && (controller.running || order.length < 4); index++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(order, ['send:older input', 'ended:run-1', 'send:[report]', 'ended:run-2'],
    'the report leaves right after the older input\'s run ended, from the same collect');
  assert.deepEqual(fake.queueLedger.items.map(item => item.status), ['dispatching', 'dispatching'], 'the ledger has nothing left waiting');
  assert.equal(controller.running, false);
});
