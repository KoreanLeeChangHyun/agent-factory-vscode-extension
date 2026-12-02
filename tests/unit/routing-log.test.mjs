import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importTypeScript } from '../support/import-typescript.mjs';
import { analyze, main, readRecords, timeline } from '../../scripts/routing-report.mjs';

// Distributor records (Human 2026-11-15, message 10a88815): every assignment step of a conductor chat message is kept
// durably for later analysis, without ever changing or blocking the assignment.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { createRoutingLog } = await importTypeScript('src/infrastructure/agent-factory/runtime/routing-log.ts');

const quietEvents = () => new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
const idleRuntime = () => new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
const until = async condition => { for (let wait = 0; wait < 200 && !condition(); wait++) await new Promise(resolve => setTimeout(resolve, 5)); };

/** A conductor chat whose runs stop at their start; `records` collects what the controller reports. */
function chat(options = {}, runtime = idleRuntime()) {
  const records = [], runs = [];
  const controller = new ChatSessionController(runtime, quietEvents(), 'main-chat', { maxSessions: 4, conductorChat: true,
    routingRecord: record => records.push(record), ...options });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async (text, attachments, execution, check, onStarted, batch) => { runs.push({ agentId: 'main-chat', batch }); };
  controller.runOnLane = async (lane, item) => { runs.push({ agentId: lane.agentId, item }); };
  return { controller, records, runs };
}

const decided = records => records.find(record => record.event === 'decided');

test('a session-tab message records its receipt and a pinned decision with the candidates as they were', async () => {
  const { controller, records, runs } = chat({ sessionIdentity: agentId => ({ 'main-chat': { number: 'A01' }, 'main-chat-c2': { number: 'A03', role: 'UI' } })[agentId],
    semanticInference: async () => { throw Error('not routed'); } });
  controller.topics.set('main-chat', [{ role: 'user', text: '로그 화면 정리\n세부' }]);
  void controller.send('탭에서 보냄', [{ id: 'a' }], { taskMode: 'orchestrate', sessionTarget: 'main-chat-c2', messageId: 'm-pinned' });
  await until(() => runs.length);
  const received = records.find(record => record.event === 'received');
  assert.deepEqual({ ...received, at: undefined }, { event: 'received', messageId: 'm-pinned', text: '탭에서 보냄', attachments: 1, routed: true,
    sessionTarget: 'main-chat-c2', at: undefined });
  const decision = decided(records);
  assert.equal(decision.method, 'pinned');
  assert.equal(decision.agentId, 'main-chat-c2');
  assert.equal(decision.number, 'A03');
  assert.equal(decision.router, undefined, 'the router was not asked');
  assert.equal(decision.durationMs, undefined);
  const primary = decision.candidates.find(candidate => candidate.agentId === 'main-chat');
  assert.deepEqual(primary, { agentId: 'main-chat', number: 'A01', busy: false, waiting: 0, topic: '로그 화면 정리', closed: false });
  for (const record of records) assert.match(record.at, /^\d{4}-\d{2}-\d{2}T/);
});

test('a message naming a session number records an addressed decision', async () => {
  const { controller, records, runs } = chat({ sessionByNumber: number => ({ A01: 'main-chat', A04: 'main-chat-c3' })[number],
    sessionIdentity: agentId => agentId === 'main-chat-c3' ? { number: 'A04' } : undefined,
    semanticInference: async () => { throw Error('not routed'); } });
  void controller.send('4번에 보내셈', [], { taskMode: 'orchestrate', messageId: 'm-addressed' });
  await until(() => runs.length);
  assert.equal(records.find(record => record.event === 'received').addressedNumber, 'A04');
  assert.deepEqual([decided(records).method, decided(records).agentId, decided(records).number, decided(records).addressedNumber],
    ['addressed', 'main-chat-c3', 'A04', 'A04']);
});

test('a router decision records the model, its whole answer, the time it took and each candidate state', async () => {
  const { controller, records, runs } = chat({ semanticInference: async () => {
    await new Promise(resolve => setTimeout(resolve, 15));
    return { agentId: 'main-chat-c1', reason: '같은 로그 주제', newSession: false, continuation: false, unmatchedTarget: '테스트9' };
  } });
  controller.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
  controller.topics.set('main-chat-c1', [{ role: 'user', text: '로그 정리' }]);
  controller.lanes.push({ agentId: 'main-chat-c1', created: true, busy: true, cancelRequested: false, followUps: [] });
  controller.lanes.push({ agentId: 'main-chat-c2', created: true, busy: false, cancelRequested: false, followUps: [] });
  void controller.send('로그 더 정리', [], { taskMode: 'orchestrate', messageId: 'm-router', model: 'gpt-router-test' });
  await until(() => decided(records));
  const decision = decided(records);
  assert.equal(decision.method, 'router');
  assert.equal(decision.routerModel, 'gpt-router-test');
  assert.deepEqual(decision.router, { agentId: 'main-chat-c1', continuation: false, newSession: false, reason: '같은 로그 주제', unmatchedTarget: '테스트9' });
  assert.ok(decision.durationMs >= 10, String(decision.durationMs));
  assert.deepEqual(decision.candidates.map(candidate => [candidate.agentId, candidate.busy]), [['main-chat', false], ['main-chat-c1', true], ['main-chat-c2', false]]);
  assert.equal(decision.flexible, true);
  // The busy topical owner gives this independent message to a free session.
  await until(() => records.some(record => record.event === 'redistributed'));
  const moved = records.find(record => record.event === 'redistributed');
  assert.deepEqual([moved.from, moved.reason], ['main-chat-c1', 'free']);
  assert.ok(['main-chat', 'main-chat-c2'].includes(moved.to));
  assert.equal(runs[0].agentId, moved.to);
});

test('a stalled or unavailable router records its fallback', async () => {
  for (const [code, method] of [['stream_stalled', 'fallback-stalled'], ['semantic_unavailable', 'fallback-unavailable']]) {
    const { controller, records, runs } = chat({ semanticInference: async () => { throw Object.assign(new Error('router'), { code }); } });
    controller.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
    void controller.send('다음 일', [], { taskMode: 'orchestrate', messageId: 'm-' + code });
    await until(() => runs.length);
    assert.deepEqual([decided(records).method, decided(records).agentId], [method, 'main-chat']);
    assert.equal(decided(records).router, undefined, 'a failed router gave no answer');
    assert.equal(typeof decided(records).durationMs, 'number');
  }
  const { controller, records, runs } = chat({ semanticInference: undefined });
  controller.busy = true;
  void controller.send('모델 없음', [], { taskMode: 'orchestrate', sessionTarget: undefined, messageId: 'm-none' });
  await until(() => runs.length || records.some(record => record.event === 'received'));
  assert.deepEqual(records.map(record => [record.event, record.routed, record.skipped]), [['received', false, 'unavailable']]);
});

test('at the owner-session count the decision records where a message for a new session went', async () => {
  for (const full of [true, false]) {
    const { controller, records, runs } = chat({ sessionsFull: () => full,
      sessionLabel: agentId => ({ 'main-chat': 'A01', 'main-chat-c1': 'A02' })[agentId],
      semanticInference: async () => ({ agentId: null, reason: 'new topic', newSession: true, continuation: false, unmatchedTarget: '' }) });
    controller.busy = true;
    controller.lanes.push({ agentId: 'main-chat-c1', created: true, busy: false, cancelRequested: false, followUps: [] });
    void controller.send('새 주제 시작', [], { taskMode: 'direct', messageId: 'full-' + full });
    await until(() => runs.length);
    const decision = decided(records);
    assert.deepEqual([decision.method, decision.requested, decision.agentId], full ? ['sessionsFull', 'router', 'main-chat-c1'] : ['new', 'router', 'main-chat-c2']);
    assert.deepEqual(decision.router, { agentId: null, continuation: false, newSession: true, reason: 'new topic' });
  }
  const { controller, records, runs } = chat({ semanticInference: async () => { throw Error('not routed'); } });
  void controller.send('새 탭', [], { taskMode: 'orchestrate', newSession: true, messageId: 'm-tab' });
  await until(() => runs.length);
  assert.deepEqual([decided(records).method, decided(records).requested], ['new', 'newSessionTab']);
  const idle = chat({ semanticInference: async () => ({ agentId: null, reason: '', newSession: false, continuation: false, unmatchedTarget: '' }),
    sessionLabel: agentId => agentId === 'main-chat' ? 'A01' : undefined });
  void idle.controller.send('첫 주제', [], { taskMode: 'orchestrate', messageId: 'm-idle' });
  await until(() => idle.runs.length);
  assert.deepEqual([decided(idle.records).method, decided(idle.records).agentId], ['primary-idle', 'main-chat']);
});

test('a message moved off a closed owner records the closed redistribution', async () => {
  let closed = false;
  const { controller, records, runs } = chat({ sessionClosed: agentId => closed && agentId === 'main-chat-c1',
    semanticInference: async () => ({ agentId: 'main-chat-c1', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  controller.topics.set('main-chat-c1', [{ role: 'user', text: '로그' }]);
  const owner = { agentId: 'main-chat-c1', created: true, busy: true, cancelRequested: false, followUps: [] };
  controller.lanes.push(owner);
  void controller.send('이어서', [], { taskMode: 'orchestrate', messageId: 'm-closed' });
  await until(() => decided(records));
  assert.equal(records.some(record => record.event === 'redistributed'), false, 'a continuation waits for its busy owner');
  closed = true;
  controller.drainRouted();
  await until(() => runs.length);
  const moved = records.find(record => record.event === 'redistributed');
  assert.deepEqual([moved.from, moved.to, moved.reason], ['main-chat-c1', 'main-chat', 'closed']);
});

test('a provider-mismatched owner records the provider-mismatch redistribution', async () => {
  const { controller, records, runs } = chat({ semanticInference: async () => ({ agentId: 'main-chat-c1', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  controller.topics.set('main-chat-c1', [{ role: 'user', text: '로그' }]);
  controller.lanes.push({ agentId: 'main-chat-c1', created: true, busy: false, cancelRequested: false, followUps: [] });
  controller.sessionProviders.set('main-chat-c1', 'claude');
  void controller.send('이어서', [], { taskMode: 'orchestrate', messageId: 'm-provider', model: 'gpt-5.5' });
  await until(() => runs.length);
  const moved = records.find(record => record.event === 'redistributed');
  assert.deepEqual([moved.from, moved.to, moved.reason], ['main-chat-c1', 'main-chat', 'provider-mismatch']);
});

test('a run that really starts records its session, run and the wait since receipt', async () => {
  const runtime = new Proxy({ submit: async () => ({ runId: 'run-lane' }), send: async () => ({ runId: 'run-lane' }) },
    { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const records = [];
  // Not a conductor chat: there a numbered identity reserves its slot, which this test does not model.
  const controller = new ChatSessionController(runtime, quietEvents(), 'main-chat', { maxSessions: 4,
    sessionIdentity: agentId => agentId === 'main-chat-c1' ? { number: 'A02' } : undefined, routingRecord: record => records.push(record),
    semanticInference: async () => { throw Error('not routed'); } });
  controller.restoreTopics = async () => {};
  controller.delegationCapabilities = async () => ({});
  controller.backgroundWorkflowStatus = async () => '';
  controller.pollUntilTerminal = async () => {};
  await controller.send('새 탭 실행', [], { taskMode: 'orchestrate', newSession: true, messageId: 'm-start' });
  const started = records.find(record => record.event === 'started');
  assert.deepEqual([started.agentId, started.number, started.runId], ['main-chat-c1', 'A02', 'run-lane']);
  assert.ok(started.waitMs >= 0);
  assert.deepEqual(records.map(record => record.event), ['received', 'decided', 'started']);
  // The primary session's batch dispatch records the start of each message it carries.
  const primary = [];
  const main = new ChatSessionController(runtime, quietEvents(), 'main-chat', { maxSessions: 4, routingRecord: record => primary.push(record),
    semanticInference: async () => ({ agentId: 'main-chat', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  main.restoreTopics = async () => {};
  main.delegationCapabilities = async () => ({});
  main.pollUntilTerminal = async () => {};
  main.sendOne = async (text, attachments, execution, onStarted) => { main.currentRunId = 'run-primary'; main.currentRunAgentId = 'main-chat'; onStarted(); };
  main.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
  await main.send('주 세션 실행', [], { taskMode: 'orchestrate', messageId: 'm-primary' });
  await until(() => primary.some(record => record.event === 'started'));
  const begun = primary.find(record => record.event === 'started');
  assert.deepEqual([begun.agentId, begun.runId], ['main-chat', 'run-primary']);
});

test('a removed waiting message and a failed routing are recorded with their reasons', async () => {
  let release;
  const { controller, records } = chat({ semanticInference: () => new Promise(resolve => { release = resolve; }) });
  controller.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
  void controller.send('취소할 메시지', [], { taskMode: 'orchestrate', messageId: 'm-removed' });
  await until(() => release);
  assert.equal(await controller.removeQueued('m-removed'), true);
  release({ agentId: 'main-chat', reason: '', newSession: false, continuation: true, unmatchedTarget: '' });
  assert.deepEqual(records.filter(record => record.event === 'cancelled').map(record => record.reason), ['removed']);
  const failing = chat({ semanticInference: async () => { throw new Error('router broke'); } });
  failing.controller.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
  await failing.controller.send('실패할 메시지', [], { taskMode: 'orchestrate', messageId: 'm-failed' });
  assert.match(failing.records.find(record => record.event === 'failed').reason, /router broke/);
});

test('a failing record never blocks the assignment', async () => {
  const { runs, controller } = chat({ routingRecord: () => { throw new Error('disk full'); },
    semanticInference: async () => ({ agentId: 'main-chat', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  controller.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
  void controller.send('그래도 실행', [], { taskMode: 'orchestrate', messageId: 'm-throw' });
  await until(() => runs.length);
  assert.equal(runs[0].agentId, 'main-chat');
  // The host log writes in the background: a rejected write is only a warning.
  const warnings = [];
  const log = createRoutingLog({ chatId: 'chat', directory: async () => '/routing', makeDirectory: async () => {},
    append: async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }, warn: (event, detail) => warnings.push({ event, detail }) });
  const hosted = chat({ routingRecord: log.record,
    semanticInference: async () => ({ agentId: 'main-chat', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  hosted.controller.topics.set('main-chat', [{ role: 'user', text: '빌드' }]);
  void hosted.controller.send('쓰기 실패', [], { taskMode: 'orchestrate', messageId: 'm-eacces' });
  await until(() => hosted.runs.length);
  assert.equal(hosted.runs[0].agentId, 'main-chat');
  await log.flushed();
  assert.equal(warnings.length, 1, 'one warning line until a write succeeds again');
  assert.equal(warnings[0].event, 'routing.record.failed');
  const unreachable = createRoutingLog({ chatId: 'chat', directory: async () => { throw new Error('no runtime'); }, warn: () => { throw new Error('log closed'); } });
  assert.doesNotThrow(() => unreachable.record({ event: 'cancelled', messageId: 'x', reason: 'removed', at: new Date().toISOString() }));
  await unreachable.flushed();
});

test('records are appended per day; a secure-input message keeps no text and long text is cut at 300 characters', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'af-routing-log-'));
  try {
    const log = createRoutingLog({ chatId: 'chat-1', directory: async () => join(directory, 'routing'), hidden: messageId => messageId === 'secret' });
    log.record({ event: 'received', messageId: 'secret', text: 'API_KEY=sk-12345', attachments: 0, routed: true, at: '2026-11-15T01:00:00.000Z' });
    log.record({ event: 'received', messageId: 'long', text: '가'.repeat(400), attachments: 2, routed: true, at: '2026-11-15T01:00:01.000Z' });
    log.record({ event: 'started', messageId: 'long', agentId: 'main-chat', runId: 'run-1', waitMs: 5, at: '2026-11-16T00:00:00.000Z' });
    await log.flushed();
    assert.deepEqual((await readdir(join(directory, 'routing'))).sort(), ['2026-11-15.jsonl', '2026-11-16.jsonl']);
    const day = await readFile(join(directory, 'routing', '2026-11-15.jsonl'), 'utf8');
    assert.equal(day.includes('sk-12345'), false, 'secure-input text is never written');
    const [secret, long] = day.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(secret, { at: '2026-11-15T01:00:00.000Z', chatId: 'chat-1', messageId: 'secret', event: 'received', attachments: 0, routed: true, excerpt: '[hidden]' });
    assert.equal(long.excerpt, '가'.repeat(300));
    assert.equal('text' in long, false);
    const next = JSON.parse(await readFile(join(directory, 'routing', '2026-11-16.jsonl'), 'utf8'));
    assert.deepEqual(Object.keys(next).slice(0, 4), ['at', 'chatId', 'messageId', 'event']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

const at = seconds => new Date(Date.UTC(2026, 10, 15, 1, 0, seconds)).toISOString();
const candidates = [{ agentId: 'main', number: 'A01', busy: true, waiting: 0, closed: false, topic: '빌드' },
  { agentId: 'main-c1', number: 'A02', busy: false, waiting: 0, closed: false, topic: '로그' }];
const fixture = [
  // m1: router put it behind busy A01 while A02 was idle; it waited 120 s.
  { at: at(0), chatId: 'c', messageId: 'm1', event: 'received', excerpt: '빌드 오류 고쳐줘', attachments: 0, routed: true },
  { at: at(1), chatId: 'c', messageId: 'm1', event: 'decided', method: 'router', candidates, routerModel: 'gpt', durationMs: 900,
    router: { agentId: 'main', continuation: true, reason: '빌드' }, agentId: 'main', number: 'A01' },
  { at: at(120), chatId: 'c', messageId: 'm1', event: 'started', agentId: 'main', number: 'A01', runId: 'r1', waitMs: 120_000 },
  // m2: same topic, router chose A01 but it ran on A02 after redistribution.
  { at: at(130), chatId: 'c', messageId: 'm2', event: 'received', excerpt: '빌드 오류 로그도 확인', attachments: 0, routed: true },
  { at: at(131), chatId: 'c', messageId: 'm2', event: 'decided', method: 'router', candidates, router: { agentId: 'main', continuation: false }, agentId: 'main', number: 'A01', flexible: true },
  { at: at(131), chatId: 'c', messageId: 'm2', event: 'redistributed', from: 'main', to: 'main-c1', number: 'A02', reason: 'free' },
  { at: at(132), chatId: 'c', messageId: 'm2', event: 'started', agentId: 'main-c1', number: 'A02', runId: 'r2', waitMs: 2_000 },
  // m3: addressed A03 that does not exist; the router picked A02 with an unmatched target.
  { at: at(200), chatId: 'c', messageId: 'm3', event: 'received', excerpt: '3번에게 전달', attachments: 1, routed: true, addressedNumber: 'A03' },
  { at: at(201), chatId: 'c', messageId: 'm3', event: 'decided', method: 'router', candidates, router: { agentId: 'main-c1', unmatchedTarget: '3번' }, agentId: 'main-c1', number: 'A02' },
  { at: at(204), chatId: 'c', messageId: 'm3', event: 'started', agentId: 'main-c1', number: 'A02', runId: 'r3', waitMs: 4_000 },
  // m4: router stalled.
  { at: at(300), chatId: 'c', messageId: 'm4', event: 'received', excerpt: '전혀 다른 일', attachments: 0, routed: true },
  { at: at(330), chatId: 'c', messageId: 'm4', event: 'decided', method: 'fallback-stalled', candidates, durationMs: 30_000, agentId: 'main', number: 'A01' },
  { at: at(331), chatId: 'c', messageId: 'm4', event: 'failed', agentId: 'main', reason: 'submit failed' },
  // m5: router asked for a new session while sessions existed.
  { at: at(400), chatId: 'c', messageId: 'm5', event: 'received', excerpt: '새 주제', attachments: 0, routed: true },
  { at: at(401), chatId: 'c', messageId: 'm5', event: 'decided', method: 'new', requested: 'router', candidates, router: { agentId: null, newSession: false, reason: '맞는 세션 없음' }, agentId: 'main-c2' },
  { at: at(402), chatId: 'c', messageId: 'm5', event: 'cancelled', reason: 'removed' },
  // Another chat's message, outside the --chat filter.
  { at: at(500), chatId: 'other', messageId: 'o1', event: 'received', excerpt: '다른 채팅', attachments: 0, routed: true }
];

test('the routing report summarizes decisions and finds each kind of suspicious assignment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'af-routing-report-'));
  try {
    await writeFile(join(directory, '2026-11-15.jsonl'), fixture.map(record => JSON.stringify(record)).join('\n') + '\nnot json\n');
    const { records, invalid } = readRecords(directory, { chat: 'c', since: '2026-11-15', until: '2026-11-15' });
    assert.equal(invalid, 1);
    assert.equal(records.length, fixture.length - 1);
    assert.equal(readRecords(directory, { since: '2026-11-16' }).records.length, 0);
    const { summary, suspicious } = analyze(records, { waitMs: 60_000, splitMinutes: 10 });
    assert.equal(summary.messages, 5);
    assert.deepEqual(summary.methods, { router: 3, 'fallback-stalled': 1, new: 1 });
    assert.deepEqual(summary.sessions, { 'A01 (main)': 2, 'A02 (main-c1)': 2, 'main-c2': 1 });
    assert.deepEqual(summary.wait, { count: 3, medianMs: 4_000, p90Ms: 120_000, maxMs: 120_000 });
    assert.deepEqual([summary.redistributed, summary.failed, summary.cancelled, summary.fallback], [1, 1, 1, 1]);
    const kinds = suspicious.map(item => [item.kind, item.messageId]);
    assert.deepEqual(kinds, [['busy-while-idle', 'm1'], ['topic-split', 'm2'], ['addressed-elsewhere', 'm3'], ['fallback', 'm4'], ['router-new-session', 'm5']]);
    assert.match(suspicious[0].evidence, /A02 \(main-c1\)/);
    assert.equal(suspicious[0].excerpt, '빌드 오류 고쳐줘');
    assert.deepEqual(timeline(records, 'm2').map(event => [event.event, event.offsetMs]), [['received', 0], ['decided', 1000], ['redistributed', 1000], ['started', 2000]]);
    // CLI: JSON for AI readers and the human report.
    const output = [];
    assert.equal(main(['--dir', directory, '--chat', 'c', '--json'], line => output.push(line)), 0);
    const parsed = JSON.parse(output[0]);
    assert.equal(parsed.summary.messages, 5);
    assert.equal(parsed.suspicious.length, 5);
    const script = fileURLToPath(new URL('../../scripts/routing-report.mjs', import.meta.url));
    const text = spawnSync(process.execPath, [script, '--dir', directory, '--chat', 'c'], { encoding: 'utf8' });
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /메시지 5개/);
    assert.match(text.stdout, /의심 사례 5건/);
    const one = spawnSync(process.execPath, [script, '--dir', directory, '--message', 'm2'], { encoding: 'utf8' });
    assert.match(one.stdout, /재배정: main → A02 \(main-c1\) \(free\)/);
    assert.equal(spawnSync(process.execPath, [script, '--dir', directory, '--bogus'], { encoding: 'utf8' }).status, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
