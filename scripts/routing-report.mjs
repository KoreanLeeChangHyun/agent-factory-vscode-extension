#!/usr/bin/env node
// Distributor (router) record analysis (Human 2026-11-15, message 10a88815: "분배자 제대로 하는지 로그로 기록하고 사후 분석").
// Reads the append-only `routing/YYYY-MM-DD.jsonl` records the extension writes and prints a summary, suspicious
// assignments and one message's timeline. `--json` prints the same analysis for AI readers.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `node scripts/routing-report.mjs [options]
  --dir DIR            routing record directory (default: the project's runtime storage routing/ directory)
  --project-root PATH  project whose runtime records to read (default: the registered project containing cwd)
  --home PATH          Agent Factory home (default: AGENT_FACTORY_HOME or ~/.agent-factory)
  --since DATE|ISO     first day or time to include
  --until DATE|ISO     last day (inclusive) or time to include
  --chat ID            only this chat
  --message ID         one message's timeline
  --wait-ms N          wait that counts as long for a busy assignment (default 60000)
  --split-minutes N    window for consecutive messages of one topic (default 10)
  --json               machine-readable output`;

export function parseArguments(argv) {
  const options = { waitMs: 60_000, splitMinutes: 10, json: false };
  const value = (index, name) => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) throw new Error(`${name} needs a value`);
    return next;
  };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    switch (argument) {
      case '--dir': options.dir = value(index++, argument); break;
      case '--project-root': options.projectRoot = value(index++, argument); break;
      case '--home': options.home = value(index++, argument); break;
      case '--since': options.since = value(index++, argument); break;
      case '--until': options.until = value(index++, argument); break;
      case '--chat': options.chat = value(index++, argument); break;
      case '--message': options.message = value(index++, argument); break;
      case '--wait-ms': options.waitMs = positive(value(index++, argument), argument); break;
      case '--split-minutes': options.splitMinutes = positive(value(index++, argument), argument); break;
      case '--json': options.json = true; break;
      case '--help': case '-h': options.help = true; break;
      default: throw new Error(`Unknown option ${argument}`);
    }
  }
  return options;
}

function positive(text, name) {
  const number = Number(text);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${name} must be a positive number`);
  return number;
}

/** The runtime storage routing directory of the registered project that holds `projectRoot`. */
export function defaultDirectory({ home, projectRoot } = {}) {
  const root = resolve(home || process.env.AGENT_FACTORY_HOME || join(homedir(), '.agent-factory'));
  const registry = JSON.parse(readFileSync(join(root, 'registry.json'), 'utf8')).projects ?? {};
  for (let path = resolve(projectRoot ?? process.cwd()); ; path = dirname(path)) {
    const id = Object.keys(registry).find(key => registry[key] === path);
    if (id) return join(root, 'projects', id, 'routing');
    if (dirname(path) === path) break;
  }
  throw new Error(`No registered Agent Factory project contains ${resolve(projectRoot ?? process.cwd())}; use --project-root or --dir`);
}

function bound(text, end) {
  if (!text) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return Date.parse(`${text}T${end ? '23:59:59.999' : '00:00:00.000'}Z`);
  const time = Date.parse(text);
  if (Number.isNaN(time)) throw new Error(`Invalid date ${text}`);
  return time;
}

/** Records of the selected period and chat, oldest first. Lines that are not records are counted, not fatal. */
export function readRecords(directory, { since, until, chat } = {}) {
  const from = bound(since, false), to = bound(until, true);
  const records = [];
  let invalid = 0;
  const files = existsSync(directory) ? readdirSync(directory).filter(name => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)).sort() : [];
  for (const name of files) {
    const day = Date.parse(`${name.slice(0, 10)}T00:00:00Z`);
    if ((from !== undefined && day + 86_400_000 <= from) || (to !== undefined && day > to)) continue;
    for (const line of readFileSync(join(directory, name), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let record;
      try { record = JSON.parse(line); } catch { invalid++; continue; }
      const time = Date.parse(record?.at);
      if (!record || typeof record.messageId !== 'string' || typeof record.event !== 'string' || Number.isNaN(time)) { invalid++; continue; }
      if ((from !== undefined && time < from) || (to !== undefined && time > to) || (chat && record.chatId !== chat)) continue;
      records.push(record);
    }
  }
  records.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { records, files: files.length, invalid };
}

function percentile(sorted, fraction) {
  if (!sorted.length) return undefined;
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

function words(text) {
  return new Set(String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 1));
}

function similarity(a, b) {
  const left = words(a), right = words(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}

const USER_CHOSEN = new Set(['pinned', 'addressed']);

/** One message's events and where it finally went. */
function messages(records) {
  const byId = new Map();
  for (const record of records) {
    const message = byId.get(record.messageId) ?? { messageId: record.messageId, chatId: record.chatId, events: [] };
    message.events.push(record);
    byId.set(record.messageId, message);
  }
  for (const message of byId.values()) {
    message.received = message.events.find(event => event.event === 'received');
    message.decided = message.events.findLast(event => event.event === 'decided');
    message.redistributed = message.events.filter(event => event.event === 'redistributed');
    message.started = message.events.find(event => event.event === 'started');
    message.failed = message.events.find(event => event.event === 'failed');
    message.cancelled = message.events.find(event => event.event === 'cancelled');
    message.excerpt = message.received?.excerpt ?? '';
    message.final = message.started?.agentId ?? message.redistributed.at(-1)?.to ?? message.decided?.agentId;
    message.finalNumber = message.started?.number ?? message.redistributed.at(-1)?.number ?? message.decided?.number;
  }
  return [...byId.values()];
}

function label(agentId, number) {
  return number ? `${number} (${agentId})` : agentId ?? '-';
}

export function analyze(records, { waitMs = 60_000, splitMinutes = 10 } = {}) {
  const all = messages(records);
  const summary = { messages: all.length, methods: {}, sessions: {}, wait: {}, redistributed: 0, failed: 0, cancelled: 0, fallback: 0, notStarted: 0 };
  const waits = [];
  for (const message of all) {
    const method = message.decided?.method ?? (message.received?.routed === false ? `skipped:${message.received.skipped ?? 'unknown'}` : 'undecided');
    summary.methods[method] = (summary.methods[method] ?? 0) + 1;
    if (message.final) {
      const key = label(message.final, message.finalNumber);
      summary.sessions[key] = (summary.sessions[key] ?? 0) + 1;
    }
    if (typeof message.started?.waitMs === 'number') waits.push(message.started.waitMs);
    if (message.redistributed.length) summary.redistributed++;
    if (message.failed) summary.failed++;
    if (message.cancelled) summary.cancelled++;
    if (/^fallback-/.test(message.decided?.method ?? '') || /^fallback-/.test(message.decided?.requested ?? '')) summary.fallback++;
    if (!message.started && !message.failed && !message.cancelled) summary.notStarted++;
  }
  waits.sort((a, b) => a - b);
  summary.wait = { count: waits.length, medianMs: percentile(waits, 0.5), p90Ms: percentile(waits, 0.9), maxMs: waits.at(-1) };

  const suspicious = [];
  const flag = (message, kind, evidence) => suspicious.push({ kind, messageId: message.messageId, chatId: message.chatId, at: message.received?.at ?? message.events[0].at,
    excerpt: message.excerpt, evidence });
  for (const message of all) {
    const decided = message.decided;
    if (!decided) continue;
    const method = decided.method;
    // An idle session was free, yet the message waited long behind a busy one.
    const target = decided.candidates?.find(candidate => candidate.agentId === decided.agentId);
    const idle = (decided.candidates ?? []).filter(candidate => candidate.agentId !== decided.agentId && !candidate.busy && !candidate.closed && !candidate.waiting);
    const wait = message.started?.waitMs;
    if (!USER_CHOSEN.has(method) && target && (target.busy || target.waiting > 0) && idle.length && typeof wait === 'number' && wait >= waitMs) {
      flag(message, 'busy-while-idle', `${label(decided.agentId, decided.number)}가 바쁜데 배정되어 ${Math.round(wait / 1000)}초 기다렸습니다. 쉬는 담당자: ${idle.map(candidate => label(candidate.agentId, candidate.number)).join(', ')}`
        + (decided.router?.continuation === true ? ' (분배자는 이어지는 요청으로 판단)' : ''));
    }
    // The user named a session by number, tab or a name that matched none, and the message ran elsewhere.
    const wanted = message.received?.sessionTarget;
    const number = message.received?.addressedNumber ?? decided.addressedNumber;
    if (wanted && message.final && message.final !== wanted) flag(message, 'addressed-elsewhere', `지정 세션 ${wanted} 대신 ${label(message.final, message.finalNumber)}에서 처리했습니다.`);
    else if (number && message.finalNumber !== number) {
      flag(message, 'addressed-elsewhere', `${number}을 지정했지만 ${label(message.final, message.finalNumber)}로 갔습니다.` + (decided.closedTarget ? ` (${decided.closedTarget}은 닫힌 세션)` : decided.hiddenTarget ? ` (${decided.hiddenTarget}은 숨긴 담당자)` : ''));
    } else if (decided.router?.unmatchedTarget) flag(message, 'addressed-elsewhere', `사용자가 지정한 "${decided.router.unmatchedTarget}"에 맞는 세션이 없어 ${label(message.final, message.finalNumber)}로 갔습니다.`);
    if (/^fallback-/.test(method) || /^fallback-/.test(decided.requested ?? '')) {
      flag(message, 'fallback', `분배자 폴백(${/^fallback-/.test(method) ? method : decided.requested})으로 ${label(message.final, message.finalNumber)}에 배정했습니다.`);
    }
    if (decided.router && decided.router.agentId === null && (decided.candidates ?? []).some(candidate => !candidate.closed)) {
      flag(message, 'router-new-session', `분배자가 기존 세션 ${(decided.candidates ?? []).filter(candidate => !candidate.closed).length}개 중 맞는 곳이 없다며 새 세션을 요청했습니다`
        + `${decided.router.reason ? `: ${decided.router.reason}` : ''}. 결과: ${method} → ${label(message.final, message.finalNumber)}`);
    }
  }
  // Consecutive messages of one topic that went to different owners.
  const byChat = new Map();
  for (const message of all.filter(value => value.decided && value.final)) {
    const list = byChat.get(message.chatId) ?? [];
    list.push(message);
    byChat.set(message.chatId, list);
  }
  for (const list of byChat.values()) {
    list.sort((a, b) => Date.parse(a.decided.at) - Date.parse(b.decided.at));
    for (let index = 1; index < list.length; index++) {
      const previous = list[index - 1], message = list[index];
      if (USER_CHOSEN.has(message.decided.method) || message.final === previous.final) continue;
      if (Date.parse(message.decided.at) - Date.parse(previous.decided.at) > splitMinutes * 60_000) continue;
      const topical = message.decided.router?.agentId && message.decided.router.agentId === previous.final;
      const score = similarity(previous.excerpt, message.excerpt);
      if (!topical && score < 0.5) continue;
      flag(message, 'topic-split', `직전 메시지 ${previous.messageId}는 ${label(previous.final, previous.finalNumber)}로 갔는데 이 메시지는 ${label(message.final, message.finalNumber)}로 갔습니다`
        + (topical ? ' (분배자는 같은 담당자를 골랐으나 다른 세션에서 실행)' : ` (문장 유사도 ${score.toFixed(2)})`) + '.');
    }
  }
  suspicious.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { summary, suspicious };
}

/** One message's events in time order, each with its offset from the first. */
export function timeline(records, messageId) {
  const events = records.filter(record => record.messageId === messageId);
  const first = events.length ? Date.parse(events[0].at) : 0;
  return events.map(record => ({ offsetMs: Date.parse(record.at) - first, ...record }));
}

const KIND_LABELS = { 'busy-while-idle': '쉬는 담당자가 있는데 바쁜 담당자에게 배정', 'topic-split': '같은 주제 연속 메시지 분리',
  'addressed-elsewhere': '지정과 다른 세션으로 배정', fallback: '분배자 폴백', 'router-new-session': '분배자의 새 세션 요청' };

function seconds(ms) {
  return ms === undefined ? '-' : `${(ms / 1000).toFixed(1)}s`;
}

function describeEvent(record) {
  switch (record.event) {
    case 'received': return `받음: "${record.excerpt ?? ''}" 첨부 ${record.attachments ?? 0}` + (record.sessionTarget ? ` 탭 ${record.sessionTarget}` : '')
      + (record.addressedNumber ? ` 번호 ${record.addressedNumber}` : '') + (record.newSession ? ' 새 세션 탭' : '') + (record.mentions?.length ? ` 멘션 ${record.mentions.join(',')}` : '')
      + (record.routed === false ? ` (분배 없이 ${record.skipped})` : '');
    case 'decided': return `결정: ${record.method}${record.requested ? ` (요청 ${record.requested})` : ''} → ${label(record.agentId, record.number)}`
      + (record.routerModel ? ` 모델 ${record.routerModel}` : '') + (record.durationMs !== undefined ? ` ${record.durationMs}ms` : '')
      + (record.router ? ` 분배자 답 ${JSON.stringify(record.router)}` : record.reason ? ` 이유 ${record.reason}` : '')
      + `\n      후보: ${(record.candidates ?? []).map(candidate => `${label(candidate.agentId, candidate.number)}${candidate.busy ? ' 바쁨' : ' 쉼'}${candidate.waiting ? ` 대기${candidate.waiting}` : ''}${candidate.closed ? ' 닫힘' : ''}${candidate.topic ? ` "${candidate.topic}"` : ''}`).join(' | ') || '없음'}`;
    case 'redistributed': return `재배정: ${record.from} → ${label(record.to, record.number)} (${record.reason})`;
    case 'started': return `시작: ${label(record.agentId, record.number)} run ${record.runId ?? '-'} 대기 ${seconds(record.waitMs)}`;
    default: return `${record.event === 'failed' ? '실패' : '취소'}: ${record.reason}${record.agentId ? ` (${record.agentId})` : ''}`;
  }
}

export function formatReport({ summary, suspicious }, meta = {}) {
  const lines = [`분배자 기록 분석${meta.directory ? ` — ${meta.directory}` : ''}`, ''];
  lines.push(`메시지 ${summary.messages}개 · 재배정 ${summary.redistributed} · 실패 ${summary.failed} · 취소 ${summary.cancelled} · 폴백 ${summary.fallback} · 시작 기록 없음 ${summary.notStarted}`);
  if (meta.invalid) lines.push(`읽지 못한 줄 ${meta.invalid}개`);
  lines.push(`대기 시간(받은 뒤 시작까지, ${summary.wait.count}건): 중앙값 ${seconds(summary.wait.medianMs)} · p90 ${seconds(summary.wait.p90Ms)} · 최대 ${seconds(summary.wait.maxMs)}`, '');
  lines.push('결정 방식별:');
  for (const [method, count] of Object.entries(summary.methods).sort((a, b) => b[1] - a[1])) lines.push(`  ${method}: ${count}`);
  lines.push('세션별 배정:');
  for (const [session, count] of Object.entries(summary.sessions).sort((a, b) => b[1] - a[1])) lines.push(`  ${session}: ${count}`);
  lines.push('', `의심 사례 ${suspicious.length}건:`);
  for (const item of suspicious) lines.push(`  [${KIND_LABELS[item.kind] ?? item.kind}] ${item.at} ${item.messageId}`, `    "${item.excerpt}"`, `    ${item.evidence}`);
  return lines.join('\n');
}

export function formatTimeline(events, messageId) {
  if (!events.length) return `메시지 ${messageId}의 기록이 없습니다.`;
  return [`메시지 ${messageId} 경과 (채팅 ${events[0].chatId})`, ...events.map(event => `  +${seconds(event.offsetMs)} ${event.at} ${describeEvent(event)}`)].join('\n');
}

export function main(argv = process.argv.slice(2), out = console.log) {
  const options = parseArguments(argv);
  if (options.help) { out(USAGE); return 0; }
  const directory = resolve(options.dir ?? defaultDirectory(options));
  const { records, files, invalid } = readRecords(directory, options);
  if (options.message) {
    const events = timeline(records, options.message);
    out(options.json ? JSON.stringify({ directory, messageId: options.message, events }, null, 2) : formatTimeline(events, options.message));
    return events.length ? 0 : 1;
  }
  const analysis = analyze(records, options);
  if (options.json) out(JSON.stringify({ directory, files, invalid, ...analysis }, null, 2));
  else out(files ? formatReport(analysis, { directory, invalid }) : `기록 파일이 없습니다: ${directory}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { process.exitCode = main(); }
  catch (error) { console.error(error.message); process.exitCode = 2; }
}
