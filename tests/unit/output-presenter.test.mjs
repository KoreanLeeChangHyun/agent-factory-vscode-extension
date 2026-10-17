import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { importTypeScript } from '../support/import-typescript.mjs';

const { ChatOutputPresenter } = await importTypeScript('src/modules/chat/output-presenter.ts');
const source = await readFile(new URL('../../static/js/chat/output-presenter.js', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));

test('semantic output integrates source meanings and rejects stale asynchronous summaries', async () => {
  const snapshots = [], pending = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value), (prompt, schema, execution, signal) =>
    new Promise(resolve => pending.push({ prompt, schema, execution, signal, resolve })));
  output.start('main', 'a', 'Storage findings', [], { model: 'chosen-model', fast: false });
  output.relate('mb', ['output-a']);
  output.start('main-c1', 'b', 'Related latency findings', ['mb']);
  output.finish('a', 'completed', 'The queue waits on storage.');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].execution.model, 'chosen-model');
  assert.match(pending[0].prompt, /The queue waits on storage/);
  assert.match(pending[0].prompt, /"status":"running"/);
  output.finish('b', 'failed', 'Storage timing could not be measured.');
  assert.equal(pending.length, 2);
  assert.equal(pending[0].signal.aborted, true);
  pending[0].resolve({ reply: 'Stale answer', sources: ['a', 'b'] });
  await tick();
  assert.notEqual(snapshots.at(-1).synthesis?.status, 'ready');
  pending[1].resolve({ reply: 'The queue depends on storage [1]; timing is still unconfirmed because measurement failed [2].', sources: ['a', 'b'] });
  await tick();
  assert.equal(snapshots.at(-1).synthesis.status, 'ready');
  assert.match(snapshots.at(-1).synthesis.text, /timing is still unconfirmed/);
  assert.deepEqual(snapshots.at(-1).runs.map(run => run.status), ['completed', 'failed']);
  output.finish('a', 'completed', 'Contradictory source replay');
  assert.equal(snapshots.at(-1).synthesis.status, 'pending');
  assert.match(pending.at(-1).prompt, /Contradictory source replay/);
  output.clear();
  assert.equal(pending.at(-1).signal.aborted, true);
});

test('summary inference failure or omitted evidence preserves originals and never changes decision state', async () => {
  const snapshots = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value), async () => ({ reply: 'Everything done', sources: ['a'] }));
  output.start('main', 'a', 'A'); output.relate('mb', ['output-a']); output.start('lane', 'b', 'B', ['mb']);
  output.finish('a', 'completed', 'Actual A'); output.finish('b', 'needs-human-decision', 'Choose B');
  await tick();
  const latest = snapshots.at(-1);
  assert.equal(latest.synthesis.status, 'failed');
  assert.deepEqual(latest.runs.map(run => [run.status, run.text]), [['completed', 'Actual A'], ['needs-human-decision', 'Choose B']]);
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

test('out of order sessions share one output with request identities, unfinished work and original responses', () => {
  const { state, output } = fixture();
  output.start('main', 'a', 'Fix A', ['message-a']);
  output.relate('message-b', ['output-a']);
  output.start('main-c1', 'b', 'Explain B', ['message-b']);
  output.finish('b', 'completed', 'B answer');
  assert.equal(state.timeline.length, 1);
  assert.deepEqual(plain(state.timeline[0].presentation.runs.map(run => [run.runId, run.status, run.text])), [['a', 'running', ''], ['b', 'completed', 'B answer']]);
  output.finish('a', 'failed', 'A could not finish');
  assert.equal(state.timeline.length, 1);
  assert.deepEqual(plain(state.timeline[0].presentation.runs.map(run => run.status)), ['failed', 'completed']);
  assert.equal(state.timeline[0].presentation.runs[0].messageIds[0], 'message-a');
  output.start('main', 'c', 'Independent next request');
  assert.equal(state.timeline.length, 2, 'finished batches are not conflated with later conversations');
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

test('restore merges reattached sessions without losing finished peers or granting a pending decision', () => {
  const first = fixture();
  first.output.start('main', 'a', 'A');
  first.output.relate('mb', ['output-a']); first.output.start('lane', 'b', 'B', ['mb']);
  first.output.finish('b', 'needs-human-decision', 'Choose a target');
  const resumed = fixture(JSON.parse(JSON.stringify(first.state.timeline)));
  resumed.output.start('main', 'a');
  resumed.output.finish('a', 'completed', 'A answer');
  assert.equal(resumed.state.timeline.length, 1);
  assert.deepEqual(plain(resumed.state.timeline[0].presentation.runs.map(run => run.status)), ['completed', 'needs-human-decision']);
  assert.equal(resumed.state.timeline[0].presentation.runs[0].request, 'A');
  assert.equal(resumed.state.timeline[0].presentation.runs[1].text, 'Choose a target');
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
  output.start('main', 'a', 'A', ['ma'], { model: 'gpt-main', agentModels: { editor: { model: 'gpt-editor' } } });
  assert.deepEqual(snapshots.at(-1).editor, { status: 'skipped', reason: 'single-source' });
  output.relate('mb', ['output-a']); output.start('lane', 'b', 'B', ['mb']);
  assert.deepEqual(snapshots.at(-1).editor, { status: 'waiting' });
  output.finish('a', 'completed', 'A result');
  assert.deepEqual(snapshots.at(-1).editor, { status: 'running', model: 'gpt-editor' });
  pending[0].resolve({ reply: 'A done, B pending', sources: pending[0].sources });
  await tick();
  assert.equal(snapshots.at(-1).editor.status, 'completed');
  assert.equal(snapshots.at(-1).runs[1].final, false);
  output.finish('b', 'failed', 'B failed');
  pending[1].reject(new Error('provider error'));
  await tick();
  assert.equal(snapshots.at(-1).editor.status, 'failed');
  assert.equal(snapshots.at(-1).runs[0].text, 'A result');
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

test('overlap never joins independent requests; explicit relations join sequential results and preserve live updates', () => {
  const { state, output } = fixture();
  output.start('main', 'a', 'A'); output.start('lane', 'b', 'Unrelated B');
  assert.equal(state.timeline.length, 2);
  output.finish('a', 'completed', 'A done');
  output.relate('mc', ['output-a']); output.start('main', 'c', 'A correction', ['mc']);
  assert.equal(state.timeline.length, 2);
  output.finish('c', 'completed', 'A corrected');
  output.relate('md', ['output-b', 'output-a']); output.start('main', 'd', 'Combine A and B', ['md']);
  assert.equal(state.timeline.length, 1);
  assert.equal(state.timeline[0].id, 'output-b', 'the rendered identity matches the chosen group after merging');
  output.finish('b', 'failed', 'B failed');
  assert.equal(state.timeline[0].presentation.runs.find(run => run.runId === 'b').status, 'failed');
  output.relate('me', ['output-a']); output.start('lane', 'e', 'A additional detail', ['me']);
  assert.equal(state.timeline.length, 1, 'a relation selected before a group merge resolves to the same owner');
  assert.equal(state.timeline[0].presentation.runs.length, 5);
});
