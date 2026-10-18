import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';
const { runMeasurement } = await importTypeScript('src/infrastructure/agent-factory/runtime/run-measurements.ts');
const context = {};
runInNewContext(await readFile(new URL('../../static/js/control-usage.js', import.meta.url), 'utf8'), context);
const summary = context.AgentFactoryUsageSummary;
const counters = (inputTokens = 100) => ({ inputTokens, cachedInputTokens: 20, outputTokens: 10, reasoningOutputTokens: 4 });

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
