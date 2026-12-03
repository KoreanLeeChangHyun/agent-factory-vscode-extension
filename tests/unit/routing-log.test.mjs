import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, main, readRecords, timeline } from '../../scripts/routing-report.mjs';

// Distributor records (Human 2026-11-15, message 10a88815): every assignment step of a conductor chat message is kept
// durably for later analysis. Since unit E8 the plugin's routing writes them (`conductor/routing/log.py`, unit P14);
// this development report still reads the same daily files.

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
