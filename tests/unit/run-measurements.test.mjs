import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';
import { AgentFactoryRunStatus } from '../support/chat-source.mjs';
const { runMeasurement } = await importTypeScript('src/infrastructure/agent-factory/runtime/runs/measurements.ts');
const context = { AgentFactoryRunStatus };
runInNewContext(await readFile(new URL('../../static/js/control/dashboard/usage.js', import.meta.url), 'utf8'), context);
const summary = context.AgentFactoryUsageSummary;
const counters = (inputTokens = 100) => ({ inputTokens, cachedInputTokens: 20, outputTokens: 10, reasoningOutputTokens: 4 });

test('composition uses input plus output once and preserves unknown cache and missing measurements', () => {
  const measured = { agentId: 'a', runId: 'one', measurement: { tokens: counters(100) } };
  const unknownCache = { agentId: 'a', runId: 'two', measurement: { tokens: { inputTokens: 50, outputTokens: 40, cachedInputTokens: null } } };
  const missing = { agentId: 'a', runId: 'three', measurement: { tokens: { inputTokens: 20, outputTokens: null } } };
  const result = context.AgentFactoryUsageData.composition([measured, measured, unknownCache, missing]);
  assert.equal(result.total, 200); assert.equal(result.measured, 2);
  assert.deepEqual({ ...result.parts }, { uncached: 80, cached: 20, unknownCache: 50, output: 50 });
  assert.equal(context.AgentFactoryUsageData.composition([missing]).measured, 0);
});

test('activity rankings count distinct runs, keep reads separate from calls and exclude missing streams from the share base', () => {
  const data = context.AgentFactoryUsageData;
  const runs = ['a', 'b', 'c', 'd'].map(runId => ({ agentId: 'agent', runId, role: 'work' }));
  const rows = [
    { ...runs[0], resourceState: 'observed', resources: [{ kind: 'skill', name: 'design', action: 'read', count: 4 }, { kind: 'skill', name: 'design', action: 'invoke', count: 2 }] },
    { ...runs[1], resourceState: 'partial', resources: [{ kind: 'skill', name: 'design', action: 'read', count: 1 }, { kind: 'document', name: 'docs/design.md', action: 'read', count: 3 }] },
    { ...runs[2], resourceState: 'observed', resources: [] },
    { ...runs[3], resourceState: 'missing', resources: [] }
  ];
  const result = data.activity([...runs, runs[0]], [...rows, rows[0]]);
  assert.equal(result.trackedRuns.length, 3);
  assert.equal(result.referenced.length, 2);
  assert.equal(result.partial, 1);
  assert.equal(result.resources[0].name, 'design');
  assert.equal(result.resources[0].runs.length, 2);
  assert.equal(result.resources[0].read, 5);
  assert.equal(result.resources[0].invoke, 2);
  assert.equal(result.resources[1].runs.length, 1);
  assert.equal(data.activity([runs[3]], rows).trackedRuns.length, 0, 'Missing activity is not zero measured usage');
});

test('question comparison attributes duplicate messages to their first run across periods and preserves unclassified questions', () => {
  const data = context.AgentFactoryUsageData, now = Date.parse('2026-10-18T12:00:00Z');
  const run = (runId, at, extra = {}) => ({ agentId: 'main', runId, role: 'main', at, ...extra });
  const runs = [run('original', '2026-10-09T12:00:00Z'), run('retry', '2026-10-18T09:00:00Z'), run('new', '2026-10-18T10:00:00Z'), run('unclassified', '2026-10-18T11:00:00Z'), run('child', '2026-10-18T10:00:00Z', { parentRunId: 'new' }), run('work', '2026-10-18T10:00:00Z', { role: 'work' })];
  const observations = runs.map((run, index) => ({ ...run, questionState: 'observed', resources: [], question: { id: index < 2 ? 'same-message' : run.runId, category: index === 3 ? 'unclassified' : 'research' } }));
  const selected = data.select(runs, { period: 'week' }, now);
  const current = data.activity(selected.runs, observations, runs), previous = data.activity(selected.previous, observations, runs);
  assert.equal(current.questionCount, 2);
  assert.equal(previous.questionCount, 1);
  assert.equal(current.eligible, 3);
  assert.equal(current.questions.find(group => group.key === 'unclassified').runs.length, 1);
  assert.equal(current.questions.find(group => group.key === 'research').runs[0].runId, 'new');
  assert.equal(previous.questions[0].runs[0].runId, 'original');
  assert.equal(data.activity([], observations, runs).questionCount, 0);
});

test('question attribution reads only candidate timestamps and breaks unknown-time ties by run key', () => {
  let reads = 0;
  const run = (runId, role, at) => ({ agentId: 'a', runId, role, get at() { reads++; return at; } });
  const rows = [run('z', 'main', 'invalid'), run('b', 'main', 'invalid'), run('a', 'main', '2026-10-18T00:00:00Z'),
    ...Array.from({ length: 100 }, (_, i) => run('helper-' + i, 'work', '2026-10-17T00:00:00Z'))];
  const observations = rows.map(row => ({ agentId: row.agentId, runId: row.runId, questionState: 'observed',
    question: { id: row.runId === 'a' ? 'first' : 'shared', category: 'research' } }));
  const result = context.AgentFactoryUsageData.activity(rows, observations);
  assert.deepEqual(Array.from(result.questions[0].runs, row => row.runId), ['a', 'b']);
  assert.equal(reads, 3);
});

test('question comparison attributes first messages once for both windows and never reads resources', () => {
  const data = context.AgentFactoryUsageData, now = Date.parse('2026-10-18T12:00:00Z');
  let times = 0, resourceReads = 0;
  const run = (runId, at, extra = {}) => ({ agentId: 'main', runId, role: 'main', get at() { times++; return at; }, ...extra });
  const runs = [run('original', '2026-10-09T12:00:00Z'), run('retry', '2026-10-18T09:00:00Z'), run('new', '2026-10-18T10:00:00Z'), run('unclassified', '2026-10-18T11:00:00Z'), run('child', '2026-10-18T10:00:00Z', { parentRunId: 'new' }), run('work', '2026-10-18T10:00:00Z', { role: 'work' })];
  const observations = runs.map((row, index) => ({ agentId: row.agentId, runId: row.runId, questionState: 'observed',
    get resourceState() { resourceReads++; return 'observed'; }, get resources() { resourceReads++; return [{ kind: 'skill', name: 's', action: 'read', count: 1 }]; },
    question: { id: index < 2 ? 'same-message' : row.runId, category: index === 3 ? 'unclassified' : 'research' } }));
  const selected = data.select(runs, { period: 'week' }, now);
  const expected = [data.activity(selected.runs, observations, runs), data.activity(selected.previous, observations, runs)];
  const fields = value => JSON.stringify({ eligible: value.eligible, questionObserved: value.questionObserved, questionCount: value.questionCount,
    questions: value.questions.map(group => [group.key, group.runs.map(row => row.runId)]) });
  times = 0; resourceReads = 0;
  const result = data.questionComparison(selected.runs, selected.previous, observations, runs);
  assert.equal(fields(result.current), fields(expected[0]));
  assert.equal(fields(result.previous), fields(expected[1]));
  assert.equal(times, 4, 'Only the four top-level main runs with questions are timed, once for both windows');
  assert.equal(resourceReads, 0);
  assert.equal(result.current.resources, undefined);
  assert.equal(data.questionComparison([], [], observations, runs).current.questionCount, 0);
});

test('resource activity matches the combined activity and skips question attribution', () => {
  const data = context.AgentFactoryUsageData;
  let times = 0, questionReads = 0;
  const runs = ['a', 'b', 'c'].map(runId => ({ agentId: 'agent', runId, role: 'main', get at() { times++; return '2026-10-18T00:00:00Z'; } }));
  const observations = [
    { agentId: 'agent', runId: 'a', resourceState: 'observed', resources: [{ kind: 'skill', name: 'design', action: 'read', count: 2 }, { kind: 'document', name: 'docs/a.md', action: 'read', count: 1 }] },
    { agentId: 'agent', runId: 'b', resourceState: 'partial', resources: [{ kind: 'skill', name: 'design', action: 'invoke', count: 1 }] },
    { agentId: 'agent', runId: 'c', resourceState: 'missing', resources: [] }
  ].map(row => Object.defineProperty(row, 'question', { enumerable: true, get() { questionReads++; return { id: row.runId, category: 'research' }; } }));
  const expected = data.activity([...runs, runs[0]], observations);
  times = 0; questionReads = 0;
  const result = data.resourceActivity([...runs, runs[0]], observations);
  const fields = value => JSON.stringify({ partial: value.partial, trackedRuns: value.trackedRuns.map(row => row.runId), referenced: value.referenced.map(row => row.runId),
    resources: value.resources.map(group => [group.key, group.read, group.invoke, group.runs.map(row => row.runId)]) });
  assert.equal(fields(result), fields(expected));
  assert.equal(times, 0); assert.equal(questionReads, 0);
  assert.equal(result.questionCount, undefined);
});

test('run totals never double count attempts or cache/reasoning subsets', () => {
  const measured = runMeasurement({ attempt: 2, tokenUsage: counters(300), usageAttempts: { 1: counters(100), 2: counters(200) } });
  assert.equal(measured.tokens.inputTokens, 300);
  assert.equal(measured.tokens.outputTokens, 10);
  assert.equal(measured.retries, 1);
  const run = { agentId: 'a', runId: 'r', status: 'completed', measurement: measured };
  const result = summary([run, run]);
  assert.equal(result.runs, 1);
  assert.equal(result.tokens.inputTokens.value, 300);
  assert.equal(result.tokens.inputTokens.complete, 1);
});

test('unknown attempts remain partial and failed or cancelled usage remains included', () => {
  const partial = runMeasurement({ attempt: 2, usageAttempts: { 1: counters() } });
  assert.equal(partial.tokens.inputTokens, 100);
  assert.equal(partial.partial.inputTokens, true);
  const result = summary([
    { agentId: 'a', runId: 'failed', status: 'failed', measurement: partial },
    { agentId: 'a', runId: 'cancelled', status: 'cancelled', measurement: runMeasurement({ attempt: 1, tokenUsage: counters(50) }) },
    { agentId: 'a', runId: 'old', status: 'completed', measurement: runMeasurement({}) }
  ]);
  assert.equal(result.tokens.inputTokens.value, 150);
  assert.equal(result.tokens.inputTokens.observed, 2);
  assert.equal(result.tokens.inputTokens.complete, 1);
  assert.equal(result.failed, 1); assert.equal(result.cancelled, 1);
  assert.equal(result.checksKnown, 0); assert.equal(result.verificationKnown, 0);
  assert.equal(runMeasurement({}).tokens.inputTokens, null);
});

test('invalid counters and incomplete normalized output measurements cannot appear as zero or a full total', () => {
  const measured = runMeasurement({ attempt: 2, usageAttempts: {
    1: { inputTokens: 5, cachedInputTokens: 6, outputTokens: -1, reasoningOutputTokens: '4' },
    2: { inputTokens: Number.MAX_SAFE_INTEGER + 1 }
  }, measurementAttempts: {
    1: { model: 'first', prompt: { version: 'v1', fixedUtf8Bytes: 12 }, toolOutputUtf8Bytes: 50 },
    2: { model: 'second', prompt: { version: 'v2', fixedUtf8Bytes: 12 }, toolOutputUtf8Bytes: null }
  } });
  assert.equal(measured.tokens.cachedInputTokens, null);
  assert.equal(measured.tokens.outputTokens, null);
  assert.equal(measured.metrics.fixedUtf8Bytes, 24);
  assert.equal(measured.metrics.toolOutputUtf8Bytes, null);
  assert.equal(measured.metrics.inferenceCalls, null);
  assert.equal(measured.model, 'first / second');
  assert.deepEqual(measured.promptVersions, ['v1', 'v2']);
});

test('quality indicators require a receipt bound to the exact run and request', () => {
  const state = { role: 'work', runId: 'r', requestHash: 'hash' };
  const receipt = { runId: 'r', requestHash: 'hash', outcome: 'implemented', tests: { run: true } };
  assert.equal(runMeasurement(state, receipt).checksRun, true);
  assert.equal(runMeasurement(state, { ...receipt, runId: 'other' }).checksRun, undefined);
  assert.equal(runMeasurement({ role: 'work', runId: 'r' }, { ...receipt, requestHash: undefined }).checksRun, undefined);
  const verifier = { role: 'verification', runId: 'v', requestHash: 'hash', verifiedWorkRunId: 'r' };
  const verdict = { schemaVersion: '0.1.0', kind: 'verification-receipt', runId: 'v', verifiedRequestHash: 'hash', verifiedWorkRunId: 'r', decision: 'pass', findings: [] };
  assert.equal(runMeasurement(verifier, verdict).verification, 'pass');
  assert.equal(runMeasurement(verifier, { ...verdict, verifiedWorkRunId: 'other' }).verification, undefined);
});

test('usage dashboard filters UTC windows, compares equal elapsed periods and preserves undated records only in all-time totals', () => {
  const data = context.AgentFactoryUsageData, now = Date.parse('2026-10-18T12:00:00Z');
  const row = (id, at, provider = 'codex', model = 'model-a') => ({ agentId: 'a', runId: id, at, measurement: { provider, model } });
  const rows = [row('current', '2026-10-18T10:00:00Z'), row('previous', '2026-10-17T10:00:00Z'), row('later', '2026-10-17T14:00:00Z'), row('other', '2026-10-18T10:00:00Z', 'claude'), row('undated', undefined, '', '')];
  const selected = data.select(rows, { period: 'today', provider: 'codex', model: 'model-a' }, now);
  assert.deepEqual(Array.from(selected.runs, row => row.runId), ['current']);
  assert.deepEqual(Array.from(selected.previous, row => row.runId), ['previous'], 'Previous period uses the same elapsed time, not the entire previous day');
  assert.equal(selected.bounds.from, Date.parse('2026-10-18T00:00:00Z'));
  assert.equal(data.select(rows, { period: 'all' }, now).runs.length, 5);
  assert.deepEqual(Array.from(data.select(rows, { period: 'all', provider: data.UNKNOWN, model: data.UNKNOWN }, now).runs, row => row.runId), ['undated']);
  assert.equal(data.bounds({ period: 'custom', from: '2026-10-19', to: '2026-10-18' }, now).invalid, true);
});

test('usage groups and time buckets retain exact totals, cache subsets, unknowns and duplicate identities', () => {
  const data = context.AgentFactoryUsageData;
  const row = (id, at, input, cached, model = 'one') => ({ agentId: 'agent', runId: id, at, measurement: { provider: 'codex', model,
    tokens: { inputTokens: input, cachedInputTokens: cached, outputTokens: 10 }, partial: { inputTokens: false, cachedInputTokens: false, outputTokens: false } } });
  const a = row('a', '2026-01-31T23:00:00Z', 100, 40), b = row('b', '2026-02-02T01:00:00Z', 200, null, 'two');
  const rows = [a, b, a];
  const total = data.summary(rows);
  assert.equal(total.runs, 2); assert.equal(total.tokens.inputTokens.value, 300, 'Cached input is part of input, not added again');
  assert.equal(total.tokens.cachedInputTokens.value, 40); assert.equal(total.tokens.cachedInputTokens.observed, 1);
  assert.equal(data.groups(rows).length, 2);
  const days = data.series(rows, 'day');
  assert.equal(days.length, 3); assert.equal(days[1].runs.length, 0, 'Days with no runs are preserved in the time axis');
  assert.equal(days[1].summary.tokens.inputTokens.value, null);
  const months = data.series(rows, 'month');
  assert.equal(months.length, 2); assert.equal(months[0].to, Date.parse('2026-02-01T00:00:00Z'));
  assert.equal(months[1].summary.tokens.cachedInputTokens.value, null, 'Unmeasured cache stays unknown');
  assert.equal(data.summary([row('huge', a.at, Number.MAX_SAFE_INTEGER, 0), row('more', a.at, 1, 0)]).tokens.inputTokens.value, null, 'Unsafe sums do not become invented exact totals');
});

test('compact time buckets keep the series axis and occupied buckets while one entry covers each empty period', () => {
  const data = context.AgentFactoryUsageData, json = value => JSON.parse(JSON.stringify(value));
  const row = (id, at, input, extra = {}) => ({ agentId: 'agent', runId: id, at, measurement: { provider: 'codex', model: 'm',
    tokens: { inputTokens: input, outputTokens: 10 }, partial: { inputTokens: false, outputTokens: false }, ...extra } });
  // Expanding the gaps of compactSeries() reproduces series() exactly: range, UTC boundaries, clipping and every occupied bucket.
  const expand = (entries, unit) => entries.flatMap(entry => !entry.gap ? [entry]
    : Array.from({ length: entry.slots }, (_, offset) => { const at = data.advance(entry.at, unit, offset);
      return { from: offset ? at : entry.from, to: offset === entry.slots - 1 ? entry.to : data.advance(at, unit, 1), at, runs: [], summary: entry.summary }; }));
  const strip = entries => json(entries).map(({ index, slots, gap, lastAt, ...rest }) => rest);
  const dense = Array.from({ length: 48 }, (_, hour) => row('d' + hour, new Date(Date.parse('2026-03-01T00:10:00Z') + hour * 3600000).toISOString(), hour));
  const sparse = [row('first', '2025-01-01T00:30:00Z', 1000), row('missing', '2025-03-03T05:00:00Z', null, { tokens: {} }), row('zero', '2025-07-04T12:00:00Z', 0), row('last', '2025-12-31T23:30:00Z', 2000)];
  const now = Date.parse('2026-12-09T12:00:00Z');
  for (const [rows, ranges] of [[dense, [{}, data.bounds({ period: 'custom', from: '2026-02-27', to: '2026-03-04' }, now)]],
    [sparse, [{}, data.bounds({ period: 'custom', from: '2025-01-01', to: '2025-12-31' }, now), data.bounds({ period: 'custom', from: '2024-12-30', to: '2026-01-02' }, now), data.bounds({ period: 'all' }, now)]]]) {
    for (const range of ranges) for (const unit of ['hour', 'day', 'month']) {
      const full = data.series(rows, unit, range), compact = data.compactSeries(rows, unit, range), label = unit + ' ' + JSON.stringify(range);
      assert.deepEqual(strip(expand(compact, unit)), json(full), 'Compact buckets expand to the same series: ' + label);
      assert.equal(compact.at(-1).index + compact.at(-1).slots, full.length, 'Slots cover the whole axis: ' + label);
      compact.forEach((entry, position) => assert.equal(entry.index, position ? compact[position - 1].index + compact[position - 1].slots : 0, 'Entries are contiguous: ' + label));
      assert.equal(compact.some((entry, position) => entry.gap && compact[position + 1]?.gap), false, 'Adjacent empty buckets are one gap: ' + label);
      assert.equal(compact.filter(entry => !entry.gap).length, full.filter(bucket => bucket.runs.length).length, 'Every occupied bucket stays: ' + label);
    }
  }
  const year = data.bounds({ period: 'custom', from: '2025-01-01', to: '2025-12-31' }, now), two = [sparse[0], sparse[3]];
  assert.equal(data.series(two, 'hour', year).length, 8760, 'The unchanged series still materialises every hour');
  const hours = data.compactSeries(two, 'hour', year);
  assert.deepEqual(json(hours).map(({ at, lastAt, slots, gap }) => json({ at, lastAt, slots, gap })), [
    { at: Date.parse('2025-01-01T00:00:00Z'), slots: 1 },
    { at: Date.parse('2025-01-01T01:00:00Z'), lastAt: Date.parse('2025-12-31T22:00:00Z'), slots: 8758, gap: true },
    { at: Date.parse('2025-12-31T23:00:00Z'), slots: 1 }], 'Two records in a year are three entries: run, empty period, run');
  const middle = data.compactSeries(sparse, 'hour', year).filter(entry => !entry.gap);
  assert.deepEqual(Array.from(middle, entry => entry.summary.tokens.inputTokens.value), [1000, null, 0, 2000], 'Missing measurements and zero values keep their buckets');
  assert.equal(data.compactSeries([], 'hour', year).length, 0, 'No dated runs still produce no buckets');
});

test('provider history filtering retains local scope, deduplicates dates, combines providers and preserves missing/unsafe counters',()=>{
  const data=context.AgentFactoryUsageData,now=Date.parse('2026-10-18T12:00:00Z');
  const codex={provider:'codex',history:{daily:[{date:'2026-10-18',tokens:100},{date:'2026-10-18',tokens:100},{date:'2026-02-31',tokens:99}]}},
    claude={provider:'claude',history:{scope:'local',daily:[{date:'2026-10-18',tokens:200},{date:'2026-09-01',tokens:50}]}},
    antigravity={provider:'antigravity',status:'error',history:{scope:'local',partial:true,daily:[{date:'2026-10-18',tokens:300}]}};
  const result=data.accountHistory([claude,codex,antigravity,codex],{accountPeriod:'month'},now);
  assert.equal(result.total,600);
  assert.equal(result.points.length,1);
  assert.deepEqual(Array.from(result.points[0].values,value=>value.provider),['codex','claude','antigravity']);
  assert.equal(result.providers[1].scope,'local');assert.equal(result.providers[2].partial,true);
  assert.equal(data.accountHistory([codex,claude,antigravity],{accountProvider:'claude',accountPeriod:'all'},now).total,250);
  assert.equal(data.accountHistory([codex,claude,antigravity],{accountProviders:['codex','antigravity'],accountPeriod:'all'},now).total,400);
  assert.equal(data.accountHistory([codex,claude,antigravity],{accountProviders:[],accountPeriod:'all'},now).total,null);
  assert.equal(data.accountHistory([{provider:'claude'}],{accountPeriod:'all'},now).total,null);
  assert.equal(data.accountHistory([{provider:'codex',history:{daily:[{date:'2026-10-18',tokens:Number.MAX_SAFE_INTEGER}]}},claude],{accountPeriod:'all'},now).total,null);
});

test('project provider subsets combine aliases without duplicates and preserve explicit empty selection',()=>{
  const data=context.AgentFactoryUsageData;
  const row=(id,provider)=>({agentId:'a',runId:id,at:'2026-10-18T10:00:00Z',measurement:{provider,tokens:{inputTokens:100}}});
  const a=row('a','codex'),rows=[a,a,row('b','openai'),row('c','claude'),row('d','antigravity'),row('e',undefined)];
  const selected=data.select(rows,{period:'all',providers:['codex','claude']}).runs;
  assert.deepEqual(Array.from(selected,run=>run.runId),['a','b','c']);
  assert.equal(data.summary(selected).tokens.inputTokens.value,300);
  assert.equal(data.select(rows,{period:'all',providers:[]}).runs.length,0);
  assert.equal(data.select(rows,{period:'all',providers:null}).runs.length,5);
  assert.deepEqual(Array.from(data.select(rows,{period:'all',providers:[data.UNKNOWN]}).runs,run=>run.runId),['e']);
});
