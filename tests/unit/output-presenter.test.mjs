import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { importTypeScript } from '../support/import-typescript.mjs';

const { ChatOutputPresenter } = await importTypeScript('src/modules/chat/output-presenter.ts');
const source = await readFile(new URL('../../static/js/chat/timeline/output-presenter.js', import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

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
  const outputSourceKey = runs => JSON.stringify(runs.map(run => [run.agentId, run.runId, run.request, run.status, run.final, run.final ? run.text : '', run.conflicts]));
  view.receive({ id: 'output-b', producer: 'new', revision: 1, runs,
    editor: { status: 'completed', model: 'editor' },
    synthesis: { status: 'ready', sourceKey: outputSourceKey(runs), text: 'B [1] explains A [2]' } });
  assert.equal(state.timeline.length, 1);
  assert.equal(state.timeline[0].id, 'output-b');
  assert.equal(state.timeline[0].presentation.editor.status, 'skipped');
  assert.equal(state.timeline[0].text, 'b answer\n\na answer');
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


test('layout delivery preserves related answers immediately, including unfinished context and decision wording', () => {
  const snapshots = [];
  const output = new ChatOutputPresenter(value => snapshots.push(value));
  const latest = id => snapshots.filter(item => item.id === 'output-' + id).at(-1);
  for (const mode of ['direct', 'orchestrate']) {
    output.start('main', mode + '-context', 'Context still running', [], { taskMode: mode });
    output.relate('message-' + mode, ['output-' + mode + '-context']);
    output.start('peer', mode, 'Follow-up', ['message-' + mode], { taskMode: mode });
    const original = '**Exact answer**\n\n- /path/a.ts\n  코드 \`x\` <tag>\n'.repeat(1000);
    output.finish(mode, 'needs-human-decision', original);
    assert.equal(latest(mode).runs[0].text, original);
    assert.equal(latest(mode).runs[0].status, 'needs-human-decision');
    assert.equal(latest(mode).synthesis, undefined);
    assert.equal(latest(mode).editor.reason, 'layout-only');
    if (mode === 'orchestrate') assert.equal(latest(mode).delivery, 'ready');
    assert.equal(latest(mode + '-context').runs[0].final, false);
    output.replay();
    assert.equal(latest(mode).runs[0].text, original);
  }
});

test('cached rewrite is retained as history but source text is used on restoration and stale pending delivery is visible', () => {
  const run = { agentId: 'main', runId: 'old', text: 'Original source', final: true, status: 'completed', conflicts: [] };
  const item = { type: 'assistant', id: 'old-output', text: 'Rewritten', presentation: { runs: [run], delivery: 'pending',
    editor: { status: 'running' }, synthesis: { status: 'ready', text: 'Rewritten' } } };
  const { state, view } = fixture([item]);
  assert.equal(state.timeline[0].text, run.text);
  assert.equal(state.timeline[0].presentation.synthesis.text, 'Rewritten');
  assert.equal(state.timeline[0].presentation.editor.status, 'skipped');
  assert.equal(view.visible(item), true);
  assert.equal(view.visible({ presentation: { runs: [{ ...run, text: '', final: false }] } }), false);
});
