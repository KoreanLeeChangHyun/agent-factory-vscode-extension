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
