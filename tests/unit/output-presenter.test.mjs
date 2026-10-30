import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { importTypeScript } from '../support/import-typescript.mjs';

const { ChatOutputPresenter } = await importTypeScript('src/modules/chat/output-presenter.ts');
const source = await readFile(new URL('../../static/js/chat/output-presenter.js', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

test('controller publishes tool observations to the output consumed by the conductor screen', async () => {
  const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
  const snapshots = [], rows = [];
  let delivered = false;
  const controller = new ChatSessionController({
    async activeRun() {},
    async send(agentId) { return { agentId, runId: 'tool-run' }; },
    async updates() {
      if (delivered) return { cursor: 1, updates: [] };
      delivered = true;
      return { cursor: 1, updates: [{ kind: 'activity', id: 'read', category: 'file', phase: 'started', title: 'Read app.ts', text: 'app.ts' }] };
    },
    async status() { return { status: 'completed' }; },
    async result() { return { status: 'completed', text: 'Done' }; }
  }, { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onUsage() {}, onError() {},
    onActivity: row => rows.push(row), onOutput: output => snapshots.push(output) }, 'main', { pollIntervalMs: 0 });
  await controller.send('Inspect the file', [], { messageId: 'message' });
  assert.equal(rows[0].id, 'tool-run:read');
  assert.ok(snapshots.some(output => output.runs.some(run => run.runId === 'tool-run' && run.activity?.text === 'Read app.ts')));
});

test('runtime activity follows only its own unfinished run and keeps assistant commentary intact', () => {
  const snapshots = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value));
  output.start('main', 'active', 'A', ['a']);
  output.start('main-c1', 'other', 'B', ['b']);
  output.progress('active', 'Inspecting files');
  output.activity('active', { id: 'read', phase: 'started', text: 'Read app.ts' });
  const latest = id => snapshots.filter(item => item.runs.some(run => run.runId === id)).at(-1).runs.find(run => run.runId === id);
  assert.equal(latest('active').activity.text, 'Read app.ts');
  assert.equal(latest('active').commentary, 'Inspecting files');
  assert.equal(latest('other').activity, undefined);
  output.finish('active', 'completed', 'Done');
  const count = snapshots.length;
  output.activity('active', { id: 'late', phase: 'started', text: 'Stale activity' });
  assert.equal(snapshots.length, count);
  output.clear();
});

test('output snapshots keep the captured session mode through streaming, completion and replay', () => {
  const snapshots = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value));
  output.start('main', 'direct', 'Tool test', ['m-direct'], { taskMode: 'direct', model: 'gpt-6-astra', reasoningEffort: 'high' });
  output.delta('direct', 'answer', 'Result');
  output.finish('direct', 'completed', 'Result');
  output.replay();
  assert.ok(snapshots.every(item => item.runs[0].taskMode === 'direct'));
  assert.ok(snapshots.every(item => item.runs[0].model === 'gpt-6-astra' && item.runs[0].reasoningEffort === 'high'));
  output.start('main', 'conductor', 'Delegated work', ['m-conductor'], { taskMode: 'orchestrate' });
  assert.equal(snapshots.at(-1).runs[0].taskMode, 'orchestrate');
  assert.equal(snapshots.at(-1).runs[0].model, undefined);
  assert.equal(snapshots.at(-1).runs[0].reasoningEffort, undefined, 'Missing settings never inherit the previous execution model or effort');
});

test('the editor reads a related earlier answer only once it has finished, cites only its own output and drops stale edits', async () => {
  // Human decision 2026-10-18 (message 08676610): one queue; the editor takes finished answers one at a time.
  const snapshots = [], pending = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value), (prompt, schema, execution, signal) =>
    new Promise(resolve => pending.push({ prompt, schema, execution, signal, resolve })));
  const latest = id => snapshots.filter(item => item.id === id).at(-1);
  output.start('main', 'a', 'Storage findings', ['ma'], { model: 'chosen-model', fast: false });
  output.relate('mb', ['output-a']);
  output.start('main-c1', 'b', 'Related latency findings', ['mb'], { model: 'chosen-model', fast: false });
  output.finish('b', 'completed', 'Latency follows storage.');
  assert.equal(pending.length, 0, 'the editor never reads an answer that is still running');
  assert.deepEqual(plain(latest('output-b').editor), { status: 'waiting' });
  output.finish('a', 'completed', 'The queue waits on storage.');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].execution.model, 'chosen-model');
  assert.match(pending[0].prompt, /Earlier answers \(context only\).*The queue waits on storage/s);
  assert.deepEqual(plain(pending[0].schema.properties.sources.items.enum), ['b'], 'only this output is numbered and cited');
  assert.equal(latest('output-a').synthesis, undefined, 'the earlier answer is never edited or moved');
  assert.deepEqual(plain(latest('output-a').runs.map(run => run.runId)), ['a']);
  output.finish('b', 'completed', 'Contradictory source replay');
  assert.equal(pending.length, 1, 'the replacement waits for the aborted provider call to settle');
  assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve({ reply: 'Stale answer', sources: ['b'] });
  await tick();
  assert.equal(pending.length, 2, 'a changed answer is edited again after the previous call settles');
  assert.notEqual(latest('output-b').synthesis?.status, 'ready');
  pending[1].resolve({ reply: 'Latency follows storage [1].', sources: ['b'] });
  await tick();
  assert.equal(latest('output-b').synthesis.status, 'ready');
  assert.match(latest('output-b').synthesis.text, /Latency follows storage/);
  output.clear();
});

test('summary inference failure or omitted evidence preserves originals and never changes decision state', async () => {
  const snapshots = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value), async () => ({ reply: 'Everything done', sources: [] }));
  output.start('main', 'a', 'A', ['ma']); output.relate('mb', ['output-a']); output.start('lane', 'b', 'B', ['mb']);
  output.finish('a', 'completed', 'Actual A'); output.finish('b', 'needs-human-decision', 'Choose B');
  await tick();
  const latest = id => snapshots.filter(item => item.id === id).at(-1);
  assert.equal(latest('output-b').synthesis.status, 'failed');
  assert.deepEqual(plain(latest('output-b').runs.map(run => [run.status, run.text])), [['needs-human-decision', 'Choose B']]);
  assert.deepEqual(plain(latest('output-a').runs.map(run => [run.status, run.text])), [['completed', 'Actual A']]);
});

function fixture(timeline = []) {
  const state = { timeline };
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const view = context.AgentFactoryChat.outputPresenter({ state, t: key => key });
  const snapshots = [];
  const output = new ChatOutputPresenter(value => { snapshots.push(value); view.receive(value); });
  return { state, view, output, snapshots };
}

test('merged cached outputs keep host citation order and refreshed request metadata for synthesis', async () => {
  const { view, state } = fixture();
  const run = id => ({ agentId: id, runId: id, request: id, messageIds: ['m-' + id], text: id + ' answer', status: 'completed', final: true, conflicts: [] });
  const a = run('a'), b = run('b');
  view.receive({ id: 'output-a', producer: 'old', revision: 1, runs: [a] });
  view.receive({ id: 'output-b', producer: 'old', revision: 1, runs: [b] });
  const runs = [{ ...b, request: 'Restored full B request' }, a];
  const { outputSourceKey } = await importTypeScript('src/modules/chat/semantic-dialogue.ts');
  view.receive({ id: 'output-b', producer: 'new', revision: 1, runs,
    editor: { status: 'completed', model: 'editor' },
    synthesis: { status: 'ready', sourceKey: outputSourceKey(runs), text: 'B [1] explains A [2]' } });
  assert.equal(state.timeline.length, 1);
  assert.equal(state.timeline[0].id, 'output-b');
  assert.equal(state.timeline[0].presentation.editor.status, 'completed');
  assert.equal(state.timeline[0].text, 'B [1] explains A [2]');
  assert.deepEqual(plain(state.timeline[0].presentation.runs.map(item => item.runId)), ['b', 'a']);
});

test('related answers keep their own blocks in any finishing order, with request identities and unfinished work', () => {
  const { state, output } = fixture();
  output.start('main', 'a', 'Fix A', ['message-a']);
  output.relate('message-b', ['output-a']);
  output.start('main-c1', 'b', 'Explain B', ['message-b']);
  output.finish('b', 'completed', 'B answer');
  assert.deepEqual(plain(state.timeline.map(item => [item.id, item.presentation.runs.map(run => [run.runId, run.status, run.text])])),
    [['output-a', [['a', 'running', '']]], ['output-b', [['b', 'completed', 'B answer']]]]);
  output.finish('a', 'failed', 'A could not finish');
  assert.equal(state.timeline.length, 2);
  assert.equal(state.timeline[0].presentation.runs[0].status, 'failed');
  assert.equal(state.timeline[0].presentation.runs[0].messageIds[0], 'message-a');
  output.start('main', 'c', 'Independent next request');
  assert.equal(state.timeline.length, 3);
});

test('duplicate replay is idempotent, conflicting terminal evidence is retained, and drafts cannot overwrite final', () => {
  const { output, snapshots, state, view } = fixture();
  output.start('main', 'a', 'Request');
  output.delta('a', 'block', 'first');
  output.delta('a', 'progress-block', 'Investigating', 'commentary');
  output.progress('a', 'Investigation finished');
  output.delta('a', 'block', ' draft');
  assert.equal(state.timeline[0].text, 'first draft');
  assert.equal(state.timeline[0].presentation.runs[0].commentary, 'Investigation finished');
  output.finish('a', 'completed', 'original');
  const count = snapshots.length;
  output.finish('a', 'completed', 'original');
  output.delta('a', 'block', 'late');
  assert.equal(snapshots.length, count);
  output.finish('a', 'failed', 'different');
  const run = state.timeline[0].presentation.runs[0];
  assert.equal(run.text, 'original');
  assert.deepEqual(JSON.parse(run.conflicts[0]), { status: 'failed', text: 'different' });
  assert.equal(view.receive(snapshots[0]), false);
  assert.equal(state.timeline[0].presentation.runs[0].text, 'original');
});

test('restore keeps each reattached output without losing a finished peer or granting a pending decision', () => {
  const first = fixture();
  first.output.start('main', 'a', 'A', ['ma']);
  first.output.relate('mb', ['output-a']); first.output.start('lane', 'b', 'B', ['mb']);
  first.output.finish('b', 'needs-human-decision', 'Choose a target');
  const resumed = fixture(JSON.parse(JSON.stringify(first.state.timeline)));
  resumed.output.start('main', 'a', 'A', ['ma']);
  resumed.output.finish('a', 'completed', 'A answer');
  assert.deepEqual(plain(resumed.state.timeline.map(item => item.id)), ['output-a', 'output-b']);
  assert.deepEqual(plain(resumed.state.timeline[0].presentation.runs.map(run => [run.request, run.status])), [['A', 'completed']]);
  assert.deepEqual(plain(resumed.state.timeline[1].presentation.runs.map(run => [run.status, run.text])), [['needs-human-decision', 'Choose a target']]);
});

test('observation errors are unknown, cancellation is terminal, and clearing starts a new presentation', () => {
  const { output, snapshots } = fixture();
  output.start('main', 'a', 'A');
  output.uncertain('a');
  assert.equal(snapshots.at(-1).runs[0].status, 'unknown');
  assert.equal(snapshots.at(-1).runs[0].final, false);
  output.observed('a');
  assert.equal(snapshots.at(-1).runs[0].status, 'running');
  output.finish('a', 'cancelled', 'Cancelled');
  output.clear();
  output.start('main', 'b', 'B');
  assert.equal(snapshots.at(-1).runs.length, 1);
  assert.equal(snapshots.at(-1).runs[0].runId, 'b');
});

test('a different historical final is preserved as conflicting evidence when the presenter attaches', () => {
  const { output, state } = fixture([{ type: 'assistant', id: 'history-a', runId: 'a', phase: 'final', text: 'Historical final' }]);
  output.start('main', 'a');
  assert.equal(state.timeline.length, 2, 'a running observation cannot erase recorded final evidence');
  output.finish('a', 'completed', 'New final');
  assert.equal(state.timeline.length, 1);
  assert.equal(state.timeline[0].presentation.runs[0].text, 'New final');
  assert.equal(JSON.parse(state.timeline[0].presentation.runs[0].conflicts[0]).text, 'Historical final');
});

test('editor observation distinguishes no call, waiting, invoked model, completion and failure', async () => {
  const snapshots = [], pending = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value), (prompt, schema) =>
    new Promise((resolve, reject) => pending.push({ resolve, reject, sources: schema.properties.sources.items.enum })));
  const latest = id => snapshots.filter(item => item.id === id).at(-1);
  const execution = { model: 'gpt-main', agentModels: { editor: { model: 'gpt-editor' } } };
  output.start('main', 'a', 'A', ['ma'], execution);
  assert.deepEqual(plain(latest('output-a').editor), { status: 'skipped', reason: 'single-source' });
  output.relate('mb', ['output-a']); output.start('lane', 'b', 'B', ['mb'], execution);
  assert.deepEqual(plain(latest('output-b').editor), { status: 'waiting' });
  output.finish('a', 'completed', 'A result');
  assert.deepEqual(plain(latest('output-b').editor), { status: 'waiting' }, 'B is still running');
  output.finish('b', 'completed', 'B result');
  assert.deepEqual(plain(latest('output-b').editor), { status: 'running', model: 'gpt-editor', startedAt: latest('output-b').editor.startedAt });
  assert.ok(Number.isFinite(Date.parse(latest('output-b').editor.startedAt)));
  pending[0].resolve({ reply: 'B builds on A', sources: pending[0].sources });
  await tick();
  assert.equal(latest('output-b').editor.status, 'completed');
  output.relate('mc', ['output-a']); output.start('lane', 'c', 'C', ['mc'], execution);
  output.finish('c', 'failed', 'C failed');
  pending[1].reject(new Error('provider error'));
  await tick();
  assert.equal(latest('output-c').editor.status, 'failed');
  assert.equal(latest('output-c').runs[0].text, 'C failed');
});

test('the editor takes one finished output at a time, in the order they finished', async () => {
  const snapshots = [], pending = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value), (prompt, schema) =>
    new Promise(resolve => pending.push({ resolve, sources: schema.properties.sources.items.enum })));
  const latest = id => snapshots.filter(item => item.id === id).at(-1);
  output.start('main', 'a', 'A', ['ma']); output.finish('a', 'completed', 'A');
  for (const id of ['b', 'c']) { output.relate('m' + id, ['output-a']); output.start('lane-' + id, id, id.toUpperCase(), ['m' + id]); }
  output.finish('c', 'completed', 'C'); output.finish('b', 'completed', 'B');
  assert.equal(pending.length, 1, 'one edit at a time');
  assert.deepEqual(plain(pending[0].sources), ['c'], 'the first to finish is edited first');
  assert.equal(latest('output-b').editor.status, 'waiting');
  pending[0].resolve({ reply: 'C edited', sources: ['c'] });
  await tick();
  assert.equal(pending.length, 2);
  assert.deepEqual(plain(pending[1].sources), ['b']);
  pending[1].resolve({ reply: 'B edited', sources: ['b'] });
  await tick();
  assert.deepEqual([latest('output-c').synthesis.text, latest('output-b').synthesis.text], ['C edited', 'B edited']);
});

test('all final conductor answers pass through one output queue; unprepared sources never occupy its worker', async () => {
  const snapshots = [], pending = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value), (prompt, schema) => new Promise(resolve => pending.push({ resolve, schema })));
  const latest = id => snapshots.filter(item => item.id === 'output-' + id).at(-1);
  const execution = { taskMode: 'orchestrate' };
  output.start('owner', 'base', 'Base', ['base'], execution);
  output.finish('base', 'completed', 'Base');
  assert.equal(latest('base').delivery, 'ready');
  output.relate('slow', ['output-base']); output.start('owner', 'slow', 'Slow edit', ['slow'], execution);
  output.finish('slow', 'completed', 'Slow');
  output.start('peer', 'plain', 'No synthesis', ['plain'], execution);
  output.finish('plain', 'completed', 'Plain answer');
  assert.equal(latest('plain').delivery, 'pending', 'passthrough cannot overtake the answer Output is processing');
  pending[0].resolve({ reply: 'Edited slow', sources: ['slow'] }); await tick();
  assert.equal(latest('plain').delivery, 'ready');
  const ready = snapshots.filter(item => item.delivery === 'ready').map(item => item.id);
  assert.ok(ready.indexOf('output-slow') < ready.indexOf('output-plain'));
  // A future result that still needs a running source is outside the ready queue, not a waiting output worker.
  output.start('owner', 'unfinished', 'Still executing', ['unfinished'], execution);
  output.relate('dependent', ['output-unfinished']); output.start('peer', 'dependent', 'Needs source', ['dependent'], execution);
  output.finish('dependent', 'completed', 'Dependent');
  output.start('peer', 'independent', 'Ready now', ['independent'], execution); output.finish('independent', 'completed', 'Independent');
  assert.equal(latest('dependent').delivery, 'pending');
  assert.equal(latest('independent').delivery, 'ready', 'Output takes a ready result immediately');
  assert.equal(pending.length, 1, 'no inference starts against an unfinished source');
  output.clear();
});

test('routing snapshot rejects older events and restores unknown activity without inventing completion', () => {
  const { state, view } = fixture();
  const route = { messageId: 'm', producer: 'host', revision: 2, status: 'running', model: 'gpt-router' };
  assert.equal(view.receiveRoute(route), true);
  assert.equal(view.receiveRoute({ ...route, revision: 1, status: 'completed' }), false);
  const restoredState = { timeline: [], messageRoutes: plain(state.messageRoutes) };
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const restored = context.AgentFactoryChat.outputPresenter({ state: restoredState, t: key => key });
  assert.equal(restoredState.messageRoutes.m.status, 'unknown');
  assert.equal(restored.receiveRoute({ ...route, revision: 3, status: 'completed', agentId: 'actual-owner' }), true);
  assert.equal(restoredState.messageRoutes.m.agentId, 'actual-owner');
});

test('relations never move or merge earlier answers; every output keeps its own block and live updates', () => {
  const { state, output } = fixture();
  output.start('main', 'a', 'A'); output.start('lane', 'b', 'Unrelated B');
  assert.equal(state.timeline.length, 2);
  output.finish('a', 'completed', 'A done');
  output.relate('mc', ['output-a']); output.start('main', 'c', 'A correction', ['mc']);
  output.finish('c', 'completed', 'A corrected');
  output.relate('md', ['output-b', 'output-a']); output.start('main', 'd', 'Combine A and B', ['md']);
  output.finish('b', 'failed', 'B failed');
  output.relate('me', ['output-a']); output.start('lane', 'e', 'A additional detail', ['me']);
  assert.deepEqual(plain(state.timeline.map(item => item.id)), ['output-a', 'output-b', 'output-c', 'output-d', 'output-e']);
  assert.ok(state.timeline.every(item => item.presentation.runs.length === 1));
  assert.equal(state.timeline[0].presentation.runs[0].text, 'A done', 'the earlier answer is unchanged');
  assert.equal(state.timeline[1].presentation.runs[0].status, 'failed');
});

test('with no editor model on this host the original answers are shown without a failure notice or retries', async () => {
  const snapshots = [];
  let calls = 0;
  const output = new ChatOutputPresenter(value => snapshots.push(value), async () => {
    calls++;
    throw Object.assign(new Error('Semantic routing/presentation requires a selected Codex or Claude model'), { code: 'semantic_unavailable' });
  });
  output.start('main', 'a', 'A', ['ma']);
  output.relate('mb', ['output-a']);
  output.start('main-c1', 'b', 'B', ['mb']);
  output.finish('a', 'completed', 'first answer');
  output.finish('b', 'completed', 'second answer');
  await tick();
  output.finish('b', 'completed', 'a conflicting replay');
  await tick();
  const last = plain(snapshots.filter(item => item.id === 'output-b').at(-1));
  assert.equal(last.synthesis, undefined, 'no failed synthesis is recorded');
  assert.deepEqual(last.editor, { status: 'skipped', reason: 'unavailable' });
  assert.deepEqual(last.runs.map(run => run.text), ['second answer']);
  assert.equal(calls, 1, 'an unavailable editor is not asked again for the same output');
});
