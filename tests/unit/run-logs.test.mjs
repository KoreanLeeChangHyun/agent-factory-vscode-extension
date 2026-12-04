import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, appendFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginRunLogPorts } from '../support/plugin-run-logs.mjs';
const logs = await importTypeScript('src/infrastructure/agent-factory/runtime/runs/logs.ts');
// The screens read the runs through the plugin (screen.py log-*); here the plugin reads the test's agents directory.
const listLogRuns = (root, ...rest) => logs.listLogRuns(pluginRunLogPorts(root), ...rest);
const readRunLogs = (root, ...rest) => logs.readRunLogs(pluginRunLogPorts(root), ...rest);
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
  assert.equal(catalog.runs[0].profile, undefined, 'A run without a recorded profile names none');
  const page = await readRunLogs(root, { agentId: 'worker-one', runId: 'run-old' });
  assert.ok(page.rows.some(row => row.source === 'request.md' && row.body.includes('<script>')));
  assert.ok(page.issues.some(issue => issue.source === 'events.jsonl' && issue.status === 'missing'));
  assert.equal(page.issues.some(issue => ['provider.jsonl', 'trace-error.json'].includes(issue.source)), false, 'optional files are not reported missing');
  assert.equal(page.issues.some(issue => issue.status === 'error'), false);
  const missing = await readRunLogs(root, { agentId: 'worker-one', runId: 'run-missing' });
  assert.equal(missing.rows.length, 0); assert.ok(missing.issues.every(issue => issue.status === 'missing'));
  assert.equal((await readRunLogs(root, { workflowId: 'another-flow' })).rows.length, 0);
});
test('dashboard excerpts use recorded requests and results, hide runtime guidance and refresh with source changes', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'worker-one', runId: 'run-old', role: 'main', status: 'failed',
    finishedAt: '2026-10-18T06:00:00Z', error: { code: 'agent_reported_failure', message: 'See stored result' } }));
  await writeFile(join(run, 'request.md'), '대시보드의 빈 영역을 줄여 주세요.\n\n[Orchestrator mode]\nThis is ordinary conversation in orchestrator mode, not a Human-selected workflow. Internal routing guidance.\n[End orchestrator mode]');
  await writeFile(join(run, 'result.md'), '# 수행 결과\n\n대시보드 수정은 완료하지 못했습니다.\n\n- 파일 쓰기 권한이 거부되어 중단되었습니다.');
  let value = (await listLogRuns(root)).runs[0];
  assert.equal(value.title, '대시보드의 빈 영역을 줄여 주세요.');
  assert.equal(value.title.includes('Orchestrator'), false);
  assert.match(value.issue, /파일 쓰기 권한이 거부/);
  assert.ok(value.summary); assert.equal(value.resultAvailable, true);
  assert.equal(value.finishedAt, '2026-10-18T06:00:00Z');
  await writeFile(join(run, 'request.md'), '사용량 요약을 간결하게 바꿔 주세요.');
  await writeFile(join(run, 'result.md'), '사용량 설명을 상세 화면으로 옮겼습니다.');
  value = (await listLogRuns(root)).runs[0];
  assert.equal(value.title, '사용량 요약을 간결하게 바꿔 주세요.');
  assert.match(value.summary, /사용량 설명을 상세 화면으로 옮겼습니다/);
  const outside = join(root, 'private.md'); await writeFile(outside, 'PRIVATE CONTENT');
  await rm(join(run, 'result.md')); await symlink(outside, join(run, 'result.md'));
  const unsafe = await listLogRuns(root);
  assert.equal(unsafe.runs[0].resultAvailable, false);
  assert.equal(unsafe.runs[0].summary, undefined, 'Unsafe replacements never retain cached content');
  assert.ok(unsafe.issues.some(issue => issue.source === 'result.md' && issue.status === 'error'));
});
test('search covers later pages, keeps full payloads, filters severity/time/type and includes prompt snapshots', async t => {
  const { root, run } = await fixture(t);
  const rows = Array.from({ length: 205 }, (_, index) => ({ event: 'tool.result', observedAt: new Date(Date.UTC(2026, 9, 15, 10, 0, index)).toISOString(), severity: index === 200 ? 'ERROR' : 'INFO', data: { text: index === 200 ? 'needle ' + 'x'.repeat(50000) : 'normal' } }));
  await writeFile(join(run, 'events.jsonl'), rows.map(JSON.stringify).join('\n') + '\n');
  const first = await readRunLogs(root, { raw: true, event: 'tool.result' });
  assert.equal(first.total, 205); assert.equal(first.rows.length, 100); assert.equal(first.next, 100);
  const second = await readRunLogs(root, { raw: true, event: 'tool.result', offset: first.next });
  assert.equal(new Set([...first.rows, ...second.rows].map(row => row.id)).size, 200);
  const result = await readRunLogs(root, { raw: true, search: 'needle', errorsOnly: true, from: '2026-10-15T10:03:00Z', to: '2026-10-15T10:04:00Z' });
  assert.equal(result.total, 1); assert.ok(result.rows[0].body.length > 50000);
  assert.equal((await readRunLogs(root, { raw: true, event: 'tool.result', to: '2026-10-15T10:00:01Z' })).total, 2);
  const name = 'prompt-' + 'a'.repeat(32) + '.json';
  await writeFile(join(run, name), JSON.stringify({ runId: 'run-old', stage: 'provider.delivery.requested', observedAt: '2026-10-15T10:00:00Z', payload: { prompt: 'delivered prompt' } }));
  assert.equal((await readRunLogs(root, { raw: true, search: 'delivered prompt' })).rows[0].source, name);
});
test('concurrent incomplete lines remain pending; malformed lines and unsafe links report failures', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'trace.jsonl'), '{broken}\n{"event":"next"');
  let page = await readRunLogs(root, { raw: true });
  assert.ok(page.issues.some(issue => issue.status === 'pending'));
  assert.ok(page.rows.some(row => row.event === 'log.parse.error'));
  await appendFile(join(run, 'trace.jsonl'), '}\n');
  page = await readRunLogs(root, { raw: true });
  assert.equal(page.issues.some(issue => issue.status === 'pending'), false);
  assert.ok(page.rows.some(row => row.event === 'next'));
  const outside = join(root, 'private.txt'); await writeFile(outside, 'DO NOT READ');
  await symlink(outside, join(run, 'result.md'));
  page = await readRunLogs(root, { raw: true });
  assert.ok(page.issues.some(issue => issue.source === 'result.md' && issue.status === 'error'));
  assert.equal(page.rows.some(row => row.body.includes('DO NOT READ')), false);
  await assert.rejects(readRunLogs(root, { raw: true, agentId: '../escape' }), /identity/);
});
test('log protocol rejects path traversal, nonfinite cursors and invalid time windows', async () => {
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const request = { type: 'logs.read.request', requestId: 1, query: { agentId: 'worker-one', runId: 'run-old', search: 'needle', offset: 100 } };
  assert.deepEqual(parseClientMessage(request), request);
  assert.deepEqual(parseClientMessage({ ...request, query: { raw: true, all: true } }).query, { raw: true, all: true });
  for (const query of [{ agentId: '../escape' }, { runId: 'run-old' }, { offset: -1 }, { offset: Infinity }, { from: 'invalid' }, { from: '2026-10-16', to: '2026-10-15' }, { raw: 'yes' }, { all: 1 }]) assert.equal(parseClientMessage({ ...request, query }), undefined);
  const link = { type: 'control.logs.open', agentId: 'worker-one', runId: 'run-old' };
  assert.deepEqual(parseClientMessage(link), link);
  assert.equal(parseClientMessage({ ...link, runId: '../../x' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'usage.request', requestId: 5 }), { type: 'usage.request', requestId: 5 });
  assert.equal(parseClientMessage({ type: 'usage.request', requestId: -1 }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'usage.request', requestId: 5, analysis: true }), { type: 'usage.request', requestId: 5, analysis: true });
  assert.equal(parseClientMessage({ type: 'usage.request', requestId: 5, analysis: 'yes' }), undefined);
});
test('analysis is opt-in, distinguishes reads from invocation, deduplicates events and refreshes changed sources', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'worker-one', runId: 'run-old', role: 'main', status: 'completed' }));
  await writeFile(join(run, 'request.md'), '자료조사를 해 주세요.\n\n[Message reference: request-one; receivedAt: 2026-10-28T00:00:00Z]\n');
  const read = { type: 'item.completed', item: { id: 'read', type: 'command_execution', exit_code: 0, command: '/bin/zsh -lc \'cat /project/skills/design/SKILL.md "docs/design notes.md"\'' } };
  const invoke = { type: 'item.completed', item: { id: 'invoke', type: 'mcp_tool_call', tool: 'Skill', arguments: { skill: 'design' } } };
  await writeFile(join(run, 'events.jsonl'), [read, { ...read, type: 'item.started' }, read, invoke,
    { type: 'item.completed', item: { ...read.item, id: 'failed', exit_code: 1 } }].map(JSON.stringify).join('\n') + '\n');
  assert.equal((await listLogRuns(root)).analysis, undefined, 'Opening the overview does not scan activity streams');
  let catalog = await listLogRuns(root, true), analysis = catalog.analysis[0];
  assert.equal(analysis.resourceState, 'observed');
  assert.deepEqual(analysis.resources, [
    { name: 'design', kind: 'skill', action: 'read', count: 1 },
    { name: 'docs/design notes.md', kind: 'document', action: 'read', count: 1 },
    { name: 'design', kind: 'skill', action: 'invoke', count: 1 }
  ]);
  assert.deepEqual(analysis.question, { id: 'request-one', category: 'research' });
  await appendFile(join(run, 'events.jsonl'), JSON.stringify({ type: 'item.completed', item: { id: 'read-two', type: 'mcp_tool_call', tool: 'Read', arguments: { file_path: 'docs/design notes.md' } } }) + '\n{partial');
  await writeFile(join(run, 'request.md'), '감사합니다.');
  analysis = (await listLogRuns(root, true)).analysis[0];
  assert.equal(analysis.resources.find(item => item.kind === 'document').count, 2);
  assert.equal(analysis.resourceState, 'partial');
  assert.equal(analysis.question.category, 'unclassified');
  await rm(join(run, 'events.jsonl'));
  const privateFile = join(root, 'private.jsonl'); await writeFile(privateFile, JSON.stringify(invoke)); await symlink(privateFile, join(run, 'events.jsonl'));
  analysis = (await listLogRuns(root, true)).analysis[0];
  assert.equal(analysis.resourceState, 'missing'); assert.deepEqual(analysis.resources, [], 'An unsafe replacement never reuses cached observations');
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'worker-one', runId: 'run-old', role: 'work' }));
  assert.equal((await listLogRuns(root, true)).analysis[0].question, undefined, 'Delegated requests are not counted as user questions');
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
test('step view summarizes provider events, times them from the trace and hides low-level records unless requested', async t => {
  const { root, run } = await fixture(t);
  const events = [
    { type: 'native.delta', stream: 'final', id: 'm1', text: 'partial' },
    { type: 'item.started', item: { type: 'command_execution', id: 'c1', command: "/usr/bin/zsh -lc 'git status'" } },
    { type: 'item.completed', item: { type: 'command_execution', id: 'c1', command: "/usr/bin/zsh -lc 'git status'", exit_code: 1, durationMs: 40 } },
    { type: 'turn.completed', usage: { input_tokens: 120, output_tokens: 7 } }
  ].map(JSON.stringify);
  await writeFile(join(run, 'events.jsonl'), events.join('\n') + '\n');
  const offset = Buffer.byteLength(events[0]) + 1 + Buffer.byteLength(events[1]) + 1;
  await writeFile(join(run, 'trace.jsonl'), [
    { event: 'provider.event', observedAt: '2026-10-15T10:00:05Z', severity: 'INFO', data: { eventType: 'item.completed', source: { path: run + '/events.jsonl', offsetBytes: offset } } },
    { event: 'attempt.finished', observedAt: '2026-10-15T10:00:09Z', severity: 'INFO', data: { status: 'completed', durationMs: 9000 } }
  ].map(JSON.stringify).join('\n') + '\n');
  await writeFile(join(run, 'provider.jsonl'), JSON.stringify({ event: 'provider.message', observedAt: '2026-10-15T10:00:01Z', severity: 'DEBUG', data: { direction: 'send', body: { id: 1, method: 'initialize' } } }) + '\n');
  const steps = await readRunLogs(root, { agentId: 'worker-one', runId: 'run-old' });
  const command = steps.rows.find(row => row.kind === 'error' && row.event === 'item.completed');
  assert.equal(command.summary, 'Bash · git status · exit 1'); assert.equal(command.at, '2026-10-15T10:00:05Z'); assert.equal(command.durationMs, 40);
  assert.equal(steps.rows.some(row => row.raw), false, 'Fragments, duplicates, mirrors and wire messages stay out of the step view');
  assert.deepEqual(steps.rows.find(row => row.event === 'turn.completed').tokens, { input: 120, output: 7 });
  assert.equal(steps.rows.find(row => row.event === 'attempt.finished').durationMs, 9000);
  const raw = await readRunLogs(root, { agentId: 'worker-one', runId: 'run-old', raw: true });
  assert.deepEqual(['native.delta', 'item.started', 'provider.event', 'provider.message'].every(event => raw.rows.some(row => row.raw && row.event === event)), true);
  assert.equal(raw.rows.find(row => row.event === 'provider.message').summary, 'send · initialize · #1');
  assert.equal((await readRunLogs(root, { search: 'partial' })).rows[0].event, 'native.delta', 'Full-text search still reaches raw records');
  const all = await readRunLogs(root, { raw: true, all: true });
  assert.equal(all.rows.length, all.total); assert.equal(all.next, undefined);
});
test('a request ID (message reference or run ID) reads the conductor run and every run it started', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-log-request-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const add = async (agentId, runId, state, request) => {
    const run = join(root, agentId, 'runs', runId); await mkdir(run, { recursive: true });
    await writeFile(join(run, 'state.json'), JSON.stringify({ agentId, runId, status: 'completed', startedAt: '2026-10-17T10:00:00Z', ...state }));
    if (request) await writeFile(join(run, 'request.md'), request);
  };
  await add('main-a', 'run-main', { role: 'main' }, 'Do it\n[Message reference: 3e9f8dbd-b0b1-49e9-bcd0-8ede232018f9; receivedAt: 2026-10-17T10:00:00Z]');
  await add('work-a', 'run-work', { role: 'work', parentAgentId: 'main-a', parentRunId: 'run-main' }, 'Message reference: 3e9f8dbd-b0b1-49e9-bcd0-8ede232018f9; quoted by the brief');
  await add('verify-a', 'run-verify', { role: 'verification', parentAgentId: 'work-a', parentRunId: 'run-work' });
  await add('main-b', 'run-other', { role: 'main' }, 'Unrelated\n[Message reference: 00000000-0000-0000-0000-000000000000; receivedAt: x]');
  const runs = async request => [...new Set((await readRunLogs(root, { request, all: true, raw: true })).rows.map(row => row.agentId + '/' + row.runId))].sort();
  const whole = ['main-a/run-main', 'verify-a/run-verify', 'work-a/run-work'];
  assert.deepEqual(await runs('3e9f8dbd-b0b1-49e9-bcd0-8ede232018f9'), whole, 'a message reference finds its conductor run and descendants');
  assert.deepEqual(await runs('run-main'), whole, 'a run ID includes the runs it started');
  assert.deepEqual(await runs('run-work'), ['verify-a/run-verify', 'work-a/run-work'], 'a performer run includes only its own descendants');
  assert.deepEqual(await runs('not-a-known-request'), []);
  await assert.rejects(readRunLogs(root, { request: '../escape' }), /Invalid log identity/);
});
test('an empty query shows every run, newest runs first, reading only as far as the page needs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-log-all-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [index, runId] of ['run-old', 'run-mid', 'run-new'].entries()) {
    const run = join(root, 'agent-' + index, 'runs', runId); await mkdir(run, { recursive: true });
    await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'agent-' + index, runId, status: 'completed', role: 'main', startedAt: `2026-10-1${index}T10:00:00Z` }));
    await writeFile(join(run, 'trace.jsonl'), Array.from({ length: 60 }, (_, line) => JSON.stringify({ event: 'step', observedAt: `2026-10-1${index}T10:00:${String(line).padStart(2, '0')}Z` })).join('\n') + '\n');
  }
  const first = await readRunLogs(root, { raw: true });
  assert.equal(first.total, undefined, 'no project-wide total is computed');
  assert.equal(first.rows[0].runId, 'run-new', 'the newest run comes first');
  assert.ok(first.rows.slice(0, 60).every(row => row.runId === 'run-new'), 'a run keeps its own records together');
  assert.equal(first.next, 100);
  const second = await readRunLogs(root, { raw: true, offset: first.next });
  assert.equal(second.rows.at(-1).runId, 'run-old'); assert.equal(second.next, undefined);
});
test('every tool step reads "Tool · main argument"', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-log-tools-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = join(root, 'work-a', 'runs', 'run-a'); await mkdir(run, { recursive: true });
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'work-a', runId: 'run-a', status: 'completed', role: 'work', startedAt: '2026-10-18T02:35:44Z' }));
  const item = fields => JSON.stringify({ type: 'item.completed', item: { id: String(Math.random()), status: 'completed', ...fields } });
  await writeFile(join(run, 'events.jsonl'), [
    item({ type: 'mcp_tool_call', server: 'claude', tool: 'Glob', arguments: { pattern: 'docs/debug-check.md', path: '/repo' } }),
    item({ type: 'mcp_tool_call', server: 'github', tool: 'search', arguments: '{"query":"open issues"}' }),
    item({ type: 'command_execution', command: 'wc -l a.md', exit_code: 0 }),
    item({ type: 'web_search', action: { query: 'agent ui' } })
  ].join('\n') + '\n');
  const tools = (await readRunLogs(root, { runId: 'run-a', agentId: 'work-a' })).rows.filter(row => row.kind === 'tool').map(row => row.summary);
  assert.deepEqual(tools, ['Glob · docs/debug-check.md', 'github/search · open issues', 'Bash · wc -l a.md', 'WebSearch · agent ui']);
});
test('older runs (no trace, double-quoted shell wrapper) read in the same shape', async t => {
  const root = await mkdtemp(join(tmpdir(), 'af-log-old-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const run = join(root, 'work-old', 'runs', 'run-old'); await mkdir(run, { recursive: true });
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'work-old', runId: 'run-old', status: 'completed', role: 'work', startedAt: '2026-09-20T10:00:00Z' }));
  await writeFile(join(run, 'events.jsonl'), [
    JSON.stringify({ type: 'item.completed', item: { id: 'a', type: 'command_execution', command: `/usr/bin/zsh -lc "sed -n '1,40p' a.md"`, exit_code: 0 } }),
    JSON.stringify({ type: 'item.completed', item: { id: 'b', type: 'command_execution', command: "/bin/bash -lc 'pwd'", exit_code: 0 } })
  ].join('\n') + '\n');
  const page = await readRunLogs(root, { agentId: 'work-old', runId: 'run-old' });
  assert.deepEqual(page.rows.filter(row => row.kind === 'tool').map(row => row.summary), ["Bash · sed -n '1,40p' a.md", 'Bash · pwd']);
  assert.equal(page.issues.some(issue => issue.source === 'trace.jsonl'), false, 'an older run without a trace is not reported');
});
test('written text rows show plain text, not Markdown', async () => {
  const { prose } = await importTypeScript('src/infrastructure/agent-factory/runtime/runs/log-steps.ts');
  assert.equal(prose('조사 결과입니다. **2026-10-18 04:02 KST 기준**이며, 시험판은 제외했습니다. | 제품 | 최신 |'), '조사 결과입니다. 2026-10-18 04:02 KST 기준이며, 시험판은 제외했습니다.');
  assert.equal(prose('**Retrieving lesson CLI**'), 'Retrieving lesson CLI');
  assert.equal(prose('Title: Vite·Rspack 비교\n# Goal'), 'Vite·Rspack 비교');
  assert.equal(prose('| 수 | 제곱 |\n|---|---|\n| 1 | 1 |'), '수 · 제곱');
  assert.equal(prose('- `npm test` 통과 [링크](http://x)'), 'npm test 통과 링크');
});

test('dashboard log scope matches provider, model and run start without dropping later event records', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'worker-one', runId: 'run-old', provider: 'codex', model: 'model-a', startedAt: '2026-10-18T10:00:00Z' }));
  await writeFile(join(run, 'events.jsonl'), JSON.stringify({ event: 'late-event', observedAt: '2026-10-19T10:00:00Z' }) + '\n');
  const other = join(root, 'other', 'runs', 'other-run'); await mkdir(other, { recursive: true });
  await writeFile(join(other, 'state.json'), JSON.stringify({ agentId: 'other', runId: 'other-run', provider: 'claude', model: 'model-a', startedAt: '2026-10-18T10:00:00Z' }));
  const scope = { provider: 'codex', model: 'model-a', runFrom: '2026-10-18T00:00:00Z', runTo: '2026-10-19T00:00:00Z', raw: true };
  const page = await readRunLogs(root, scope);
  assert.ok(page.rows.length > 0); assert.ok(page.rows.every(row => row.agentId === 'worker-one'));
  assert.ok(page.rows.some(row => row.event === 'late-event'), 'The dashboard selects runs by start; it still shows their full history');
  assert.equal((await readRunLogs(root, { ...scope, model: 'different' })).rows.length, 0);
  assert.equal((await readRunLogs(root, { ...scope, runTo: '2026-10-18T10:00:00Z' })).rows.length, 0, 'The end of the run window is exclusive');
  assert.equal((await readRunLogs(root, { provider: '', model: '' })).rows.length, 0, 'Unknown provider does not fall through to whole-project logs');
  const multi={providers:['codex','claude'],runFrom:scope.runFrom,runTo:scope.runTo,raw:true};
  assert.deepEqual([...new Set((await readRunLogs(root,multi)).rows.map(row=>row.agentId))].sort(),['other','worker-one']);
  assert.ok((await readRunLogs(root,{...multi,providers:['codex','antigravity']})).rows.every(row=>row.agentId==='worker-one'));
  assert.equal((await readRunLogs(root,{providers:[]})).rows.length,0,'An empty subset cannot become whole-project logs');
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const request = { type: 'control.logs.open', provider: scope.provider, model: scope.model, runFrom: scope.runFrom, runTo: scope.runTo };
  assert.deepEqual(parseClientMessage(request), request);
  assert.deepEqual(parseClientMessage({ type: 'logs.read.request', requestId: 1, query: scope }).query, scope);
  assert.deepEqual(parseClientMessage({type:'control.logs.open',providers:multi.providers}),{type:'control.logs.open',providers:multi.providers});
  assert.deepEqual(parseClientMessage({type:'logs.read.request',requestId:1,query:multi}).query,multi);
  for(const providers of ['codex',[3],['bad\0provider']])assert.equal(parseClientMessage({type:'control.logs.open',providers}),undefined);
  assert.equal(parseClientMessage({type:'control.logs.open',provider:'codex',providers:['claude']}),undefined);
  for (const bad of [{ model: {} }, { provider: 3 }, { runFrom: 'bad' }, { runTo: scope.runFrom }]) {
    assert.equal(parseClientMessage({ ...request, ...bad }), undefined);
    assert.equal(parseClientMessage({ type: 'logs.read.request', requestId: 1, query: { ...scope, ...bad } }), undefined);
  }
});
test('a helper run names its recorded work profile, and its log rows carry it (helper screens L6)', async t => {
  const { root, run } = await fixture(t);
  await writeFile(join(run, 'state.json'), JSON.stringify({ agentId: 'worker-one', runId: 'run-old', status: 'completed', role: 'work', workProfile: 'explore', startedAt: '2026-10-15T10:00:00Z' }));
  await writeFile(join(run, 'request.md'), 'Explore the helper screens');
  assert.equal((await listLogRuns(root)).runs[0].profile, 'explore');
  const page = await readRunLogs(root, { agentId: 'worker-one', runId: 'run-old' });
  assert.ok(page.rows.length && page.rows.every(row => row.profile === 'explore' && row.role === 'work'));
});
