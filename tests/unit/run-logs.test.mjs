import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, appendFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importTypeScript } from '../support/import-typescript.mjs';
const { listLogRuns, readRunLogs } = await importTypeScript('src/infrastructure/agent-factory/runtime/run-logs.ts');
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'af-log-reader-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = join(root, 'worker-one', 'runs', 'run-old'); await mkdir(run, { recursive: true });
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'worker-one', runId: 'run-old', status: 'completed', role: 'work', startedAt: '2026-10-15T10:00:00Z', taskBinding: { workflowId: 'flow-one', taskId: 'task-one', title: 'Bound task' } }));
  return { root, run };
}
test('log catalogue preserves exact historical identity and source availability', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'request.md'), 'Original **request** <script>never execute</script>');
  await writeFile(join(run, 'trace.jsonl'), JSON.stringify({ observedAt: '2026-10-15T10:01:00Z', event: 'delivery.failed', data: { error: 'denied' } }) + '\n');
  const catalog = await listLogRuns(root);
  assert.equal(catalog.runs[0].taskId, 'task-one');
  const page = await readRunLogs(root, { agentId: 'worker-one', runId: 'run-old' });
  assert.ok(page.rows.some(row => row.source === 'request.md' && row.body.includes('<script>')));
  assert.ok(page.issues.some(issue => issue.source === 'provider.jsonl' && issue.status === 'missing'));
  assert.equal(page.issues.some(issue => issue.status === 'error'), false);
  const missing = await readRunLogs(root, { agentId: 'worker-one', runId: 'run-missing' });
  assert.equal(missing.rows.length, 0); assert.ok(missing.issues.every(issue => issue.status === 'missing'));
  assert.equal((await readRunLogs(root, { workflowId: 'another-flow' })).rows.length, 0);
});
test('search covers later pages, keeps full payloads, filters severity/time/type and includes prompt snapshots', async t => {
  const { root, run } = await fixture(t);
  const rows = Array.from({ length: 205 }, (_, index) => ({ event: 'tool.result', observedAt: new Date(Date.UTC(2026, 9, 15, 10, 0, index)).toISOString(), severity: index === 200 ? 'ERROR' : 'INFO', data: { text: index === 200 ? 'needle ' + 'x'.repeat(50000) : 'normal' } }));
  await writeFile(join(run, 'events.jsonl'), rows.map(JSON.stringify).join('\n') + '\n');
  const first = await readRunLogs(root, { event: 'tool.result' });
  assert.equal(first.total, 205); assert.equal(first.rows.length, 100); assert.equal(first.next, 100);
  const second = await readRunLogs(root, { event: 'tool.result', offset: first.next });
  assert.equal(new Set([...first.rows, ...second.rows].map(row => row.id)).size, 200);
  const result = await readRunLogs(root, { search: 'needle', errorsOnly: true, from: '2026-10-15T10:03:00Z', to: '2026-10-15T10:04:00Z' });
  assert.equal(result.total, 1); assert.ok(result.rows[0].body.length > 50000);
  assert.equal((await readRunLogs(root, { event: 'tool.result', to: '2026-10-15T10:00:01Z' })).total, 2);
  const name = 'prompt-' + 'a'.repeat(32) + '.json';
  await writeFile(join(run, name), JSON.stringify({ runId: 'run-old', stage: 'provider.delivery.requested', observedAt: '2026-10-15T10:00:00Z', payload: { prompt: 'delivered prompt' } }));
  assert.equal((await readRunLogs(root, { search: 'delivered prompt' })).rows[0].source, name);
});
test('concurrent incomplete lines remain pending; malformed lines and unsafe links report failures', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'trace.jsonl'), '{broken}\n{"event":"next"');
  let page = await readRunLogs(root, {});
  assert.ok(page.issues.some(issue => issue.status === 'pending'));
  assert.ok(page.rows.some(row => row.event === 'log.parse.error'));
  await appendFile(join(run, 'trace.jsonl'), '}\n');
  page = await readRunLogs(root, {});
  assert.equal(page.issues.some(issue => issue.status === 'pending'), false);
  assert.ok(page.rows.some(row => row.event === 'next'));
  const outside = join(root, 'private.txt'); await writeFile(outside, 'DO NOT READ');
  await symlink(outside, join(run, 'result.md'));
  page = await readRunLogs(root, {});
  assert.ok(page.issues.some(issue => issue.source === 'result.md' && issue.status === 'error'));
  assert.equal(page.rows.some(row => row.body.includes('DO NOT READ')), false);
  await assert.rejects(readRunLogs(root, { agentId: '../escape' }), /identity/);
});
test('log protocol rejects path traversal, nonfinite cursors and invalid time windows', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const request = { type: 'logs.read.request', requestId: 1, query: { agentId: 'worker-one', runId: 'run-old', search: 'needle', offset: 100 } };
  assert.deepEqual(parseClientMessage(request), request);
  for (const query of [{ agentId: '../escape' }, { runId: 'run-old' }, { offset: -1 }, { offset: Infinity }, { from: 'invalid' }, { from: '2026-10-16', to: '2026-10-15' }]) assert.equal(parseClientMessage({ ...request, query }), undefined);
  const link = { type: 'control.logs.open', agentId: 'worker-one', runId: 'run-old' };
  assert.deepEqual(parseClientMessage(link), link);
  assert.equal(parseClientMessage({ ...link, runId: '../../x' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'usage.request', requestId: 5 }), { type: 'usage.request', requestId: 5 });
  assert.equal(parseClientMessage({ type: 'usage.request', requestId: -1 }), undefined);
});
test('usage catalogue observes updated attempts without adding the run total twice', async t => {
  const { root, run } = await fixture(t);
  const state = { agentId: 'worker-one', runId: 'run-old', attempt: 1, usageAttempts: { 1: { inputTokens: 100, outputTokens: 10 } },
    measurementAttempts: { 1: { prompt: { version: 'fixed-hash', fixedUtf8Bytes: 123 }, model: 'test-model' } } };
  await writeFile(join(run, 'state.json'), JSON.stringify(state));
  assert.equal((await listLogRuns(root)).runs[0].measurement.tokens.inputTokens, 100);
  state.attempt = 2; state.usageAttempts[2] = { inputTokens: 50, outputTokens: 5 };
  state.tokenUsage = { inputTokens: 150, outputTokens: 15 };
  await writeFile(join(run, 'state.json'), JSON.stringify(state));
  const measured = (await listLogRuns(root)).runs[0].measurement;
  assert.equal(measured.tokens.inputTokens, 150);
  assert.equal(measured.retries, 1);
  assert.deepEqual(measured.promptVersions, ['fixed-hash']);
  assert.equal(measured.metrics.fixedUtf8Bytes, null, 'Missing second-attempt metadata stays unknown');
});
test('task trace includes the recorded parent conductor and recognizes failed provider commands', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'worker-one', runId: 'run-old', parentAgentId: 'main-one', parentRunId: 'run-parent', taskBinding: { workflowId: 'flow-one', taskId: 'task-one' } }));
  const parent = join(root, 'main-one', 'runs', 'run-parent'); await mkdir(parent, { recursive: true });
  await writeFile(join(parent, 'state.json'), JSON.stringify({ agentId: 'main-one', runId: 'run-parent', role: 'main' }));
  await writeFile(join(parent, 'events.jsonl'), JSON.stringify({ type: 'item.completed', item: { status: 'failed', exit_code: 2, output: 'not found' } }) + '\n');
  const result = await readRunLogs(root, { workflowId: 'flow-one', taskId: 'task-one', errorsOnly: true });
  assert.equal(result.rows.length, 1); assert.equal(result.rows[0].agentId, 'main-one'); assert.equal(result.rows[0].severity, 'ERROR');
  assert.equal(result.rows[0].at, undefined, 'Do not invent timestamps for legacy provider events');
  assert.equal((await readRunLogs(root, { agentId: 'worker-one', runId: 'run-old' })).rows.some(row => row.agentId === 'main-one'), false, 'Exact run links retain their scope');
});
