import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Owners calling each other (Human 2026-11-10, message 7ad508f1): an idle owner another owner names is started once,
// within limits, the way chat platforms and agent frameworks bound bot-to-bot replies.
const { OwnerMentionWaker, ownerMentionMessage, OWNER_MENTION_MARKER } = await importTypeScript('src/modules/owners/mentions.ts');
const { historyPresentation } = await importTypeScript('src/modules/timeline/index.ts');

const owners = new Set(['main-a', 'main-a-c1', 'main-a-c2']);
let sequence = 0;
const post = (from, mentions, extra = {}) => ({ id: 'msg-' + (++sequence), kind: 'room-post', text: '@x 확인', from: { agentId: from }, mentions,
  createdAt: '2026-11-10T15:00:0' + (sequence % 10) + 'Z', ...extra });
const idle = () => false;

test('a named idle owner is started once, with every entry that named it', () => {
  const waker = new OwnerMentionWaker('2026-11-10T14:00:00Z');
  waker.humanMessage();
  const first = post('main-a', ['main-a-c1']), second = post('main-a-c2', ['main-a-c1']);
  const { wakes, stopped } = waker.plan([first, second], owners, idle);
  assert.deepEqual(wakes.map(wake => [wake.owner, wake.entries.map(entry => entry.id)]), [['main-a-c1', [first.id, second.id]]]);
  assert.deepEqual(stopped, []);
  assert.deepEqual(waker.plan([first, second], owners, idle).wakes, [], 'An entry starts no one twice');
});

test('a 1:1 message starts its recipient; working owners, the sender itself, outsiders and old history start no one', () => {
  const waker = new OwnerMentionWaker('2026-11-10T14:00:00Z');
  const direct = { id: 'msg-d1', kind: 'room-direct', text: '확인해 주세요', from: { agentId: 'main-a' }, to: 'main-a-c2', createdAt: '2026-11-10T15:00:00Z' };
  assert.deepEqual(waker.plan([direct], owners, idle).wakes.map(wake => wake.owner), ['main-a-c2']);
  const busy = post('main-a', ['main-a-c1']);
  assert.deepEqual(waker.plan([busy], owners, owner => owner === 'main-a-c1').wakes, [], 'A working owner receives it between tool calls');
  assert.deepEqual(waker.plan([post('main-a', ['main-a'])], owners, idle).wakes, []);
  assert.deepEqual(waker.plan([post('work-x', ['main-a-c1'])], owners, idle).wakes, [], 'Only owners start owners');
  assert.deepEqual(waker.plan([post('main-a', ['main-a-c1'], { createdAt: '2026-11-10T13:00:00Z' })], owners, idle).wakes, []);
  assert.deepEqual(waker.plan([post('main-a', ['main-a-c1'], { from: { actor: 'human' } })], owners, idle).wakes, [], 'The user speaks with their own message, not by waking');
});

test('answering the owner that started you does not start it again', () => {
  const waker = new OwnerMentionWaker('2026-11-10T14:00:00Z');
  waker.humanMessage();
  assert.equal(waker.plan([post('main-a', ['main-a-c1'])], owners, idle).wakes.length, 1);
  assert.deepEqual(waker.plan([post('main-a-c1', ['main-a'])], owners, idle).wakes, [], 'The reply goes back without a new start');
  waker.answered('main-a-c1');
  assert.deepEqual(waker.plan([post('main-a-c1', ['main-a'])], owners, idle).wakes.map(wake => wake.owner), ['main-a'], 'A later, separate call starts it');
});

test('at most 3 owner starts per user message; the held-back owner is marked until it runs', () => {
  const waker = new OwnerMentionWaker('2026-11-10T14:00:00Z');
  waker.humanMessage();
  const plan = entries => waker.plan(entries, owners, idle);
  assert.equal(plan([post('main-a', ['main-a-c1'])]).wakes.length, 1);
  waker.answered('main-a-c1');
  assert.equal(plan([post('main-a-c1', ['main-a-c2'])]).wakes.length, 1);
  waker.answered('main-a-c2');
  assert.equal(plan([post('main-a-c2', ['main-a'])]).wakes.length, 1);
  waker.answered('main-a');
  const held = plan([post('main-a', ['main-a-c1'])]);
  assert.deepEqual([held.wakes, held.stopped], [[], [{ owner: 'main-a-c1', from: 'main-a', reason: 'per-message' }]]);
  assert.deepEqual([...waker.pending()], ['main-a-c1']);
  waker.ran('main-a-c1');
  assert.deepEqual([...waker.pending()], []);
  waker.humanMessage();
  assert.equal(plan([post('main-a', ['main-a-c1'])]).wakes.length, 1, 'The next user message starts a new chain');
});

test('at most 5 starts per owner pair within 10 minutes', () => {
  const waker = new OwnerMentionWaker('2026-11-10T14:00:00Z');
  const now = Date.parse('2026-11-10T15:00:00Z');
  for (let index = 0; index < 5; index++) {
    waker.humanMessage();
    assert.equal(waker.plan([post('main-a', ['main-a-c1'])], owners, idle, now + index * 1000).wakes.length, 1);
    waker.answered('main-a-c1');
  }
  waker.humanMessage();
  assert.equal(waker.plan([post('main-a-c1', ['main-a'])], owners, idle, now + 6000).stopped[0].reason, 'per-pair', 'A→B and B→A count as one pair');
  waker.humanMessage();
  assert.equal(waker.plan([post('main-a', ['main-a-c1'])], owners, idle, now + 11 * 60_000).wakes.length, 1, 'The window passes');
});

test('the start message names senders by number and stays out of the conversation history', () => {
  const text = ownerMentionMessage([post('main-a', ['main-a-c1'])], agentId => ({ 'main-a': 'A01' })[agentId]);
  assert.equal(text.split('\n')[0], OWNER_MENTION_MARKER);
  assert.equal(JSON.parse(text.split('\n')[1]).entries[0].from, 'A01');
  assert.match(text, /Answer it once/);
  const presented = historyPresentation(text, 'direct', false);
  assert.deepEqual([presented.text, presented.submission.backgroundContinuation], ['', true]);
  assert.equal(historyPresentation(OWNER_MENTION_MARKER + '\n이건 그냥 글\n끝', 'direct', false).text.length > 0, true, 'A quoted marker stays visible');
});

test('an owner reservation starts that owner with its note and stays out of the conversation history', async () => {
  // Human 2026-11-10 (messages bb9c0aa1, 9621b2e8): one-time reservations an owner makes of its own later start. The start
  // message is the plugin's (`conductor/owners/reservations.py start_message`, unit P12); the chat keeps it out of history.
  const { OWNER_RESERVATION_MARKER } = await importTypeScript('src/modules/owners/mentions.ts');
  const { spawnSync } = await import('node:child_process');
  const runtime = new URL('../../../plugin/runtime', import.meta.url).pathname;
  const made = spawnSync(process.env.AF_TEST_PYTHON || 'python3', ['-c', `import json, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from conductor.owners import reservations
print(json.dumps(reservations.start_message({"id": "msg-20261110T150000000000Z-0123abcd", "dueAt": "2026-11-10T15:30:00Z", "note": "빌드 결과 확인"})))`, runtime], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const text = JSON.parse(made.stdout);
  assert.equal(text.split('\n')[0], OWNER_RESERVATION_MARKER, 'The plugin starts the owner with the marker the chat knows');
  assert.equal(JSON.parse(text.split('\n')[1]).note, '빌드 결과 확인');
  assert.match(text, /only within work the user already asked of you/);
  assert.deepEqual([historyPresentation(text, 'direct', false).text, historyPresentation(text, 'direct', false).submission.backgroundContinuation], ['', true]);
});

test('owners learn they can reserve their own later start, and the user cancels with a valid id only', async () => {
  const { sessionIdentityGuidance } = await importTypeScript('src/modules/chat/pending-sends.ts');
  assert.match(sessionIdentityGuidance({ number: 'A01' }), /messages reserve --in MINUTES --note TEXT --importance high\|normal\|low; one-time, at most 3 pending.*high within 5 seconds, normal 10, low 30/);
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  assert.deepEqual(parseClientMessage({ type: 'owners.reservation.cancel', id: 'msg-20261110T150000000000Z-0123abcd' }), { type: 'owners.reservation.cancel', id: 'msg-20261110T150000000000Z-0123abcd' });
  assert.equal(parseClientMessage({ type: 'owners.reservation.cancel', id: '../x' }), undefined);
});

test('the chat shows the reservations the plugin holds; when one is due and whether it runs are the plugin\'s', async () => {
  // Unit E9 (K19): `background.py reservations` starts the due ones on their owner's ledger, lets one a day overdue go and
  // says when to call again; the chat only lists the pending ones of its owners' room and takes the started ones.
  const { pendingReservations, startedOwners, skippedReservations, reservationRecheckMs } = await importTypeScript('src/modules/owners/index.ts');
  const outcome = { job: 'reservations', status: 'done', nextCheckSeconds: 5,
    pending: [
      { id: 'msg-2', room: 'owners-main-a', owner: 'main-a-c1', dueAt: '2026-11-10T15:40:00Z', note: '둘째', importance: 'high' },
      { id: 'msg-1', room: 'owners-main-a', owner: 'main-a', dueAt: '2026-11-10T15:30:00Z', note: '첫째' },
      { id: 'msg-3', room: 'owners-main-b', owner: 'main-b', dueAt: '2026-11-10T15:20:00Z', note: '다른 채팅' }],
    fired: [{ id: 'msg-0', room: 'owners-main-a', owner: 'main-a-c2', dispatchId: 'dispatch-reservation-msg-0' }],
    skipped: [{ id: 'msg-9', room: 'owners-main-a', owner: 'main-a', note: '늦음' }] };
  assert.deepEqual(pendingReservations(outcome, 'owners-main-a').map(item => [item.id, item.importance ?? null]), [['msg-1', null], ['msg-2', 'high']],
    'only this room, soonest first');
  assert.deepEqual(startedOwners(outcome), ['main-a-c2']);
  assert.deepEqual(skippedReservations(outcome, 'owners-main-b'), []);
  assert.equal(reservationRecheckMs(outcome), 5_000);
  assert.equal(reservationRecheckMs({}), undefined);
  const source = (await import('node:fs')).readFileSync(new URL('../../src/modules/owners/mentions.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /RESERVATION_LATE_LIMIT|reservationCheckDelay|ownerReservationMessage/, 'no reservation rule stays in the extension');
});

// Human 2026-11-16 ("공지는 필요 없고 전체 멘션이 필요한거라 … 모든 담당자 현재 진행 상태 보고 하라고 하는것들"): "@전체"
// sends one copy to each open owner. An owner in a turn reads its copy between tool calls (the team message of issue #24);
// an idle owner starts with it; a closed owner gets nothing.
test('only an open owner in a turn takes a "@전체" copy between its tool calls', async () => {
  const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const events = new Proxy({}, { get: () => () => {} });
  const closed = new Set(['main-chat-c3']);
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 5, conductorChat: true, sessionClosed: agentId => closed.has(agentId) });
  const lane = (agentId, change = {}) => ({ agentId, created: true, busy: false, cancelRequested: false, followUps: [], ...change });
  controller.lanes.push(lane('main-chat-c1', { busy: true, runId: 'run-7' }), lane('main-chat-c2'), lane('main-chat-c3', { busy: true, runId: 'run-8' }),
    lane('main-chat-c4', { followUps: [{ text: 'waiting' }] }));
  assert.deepEqual(['main-chat', 'main-chat-c1', 'main-chat-c2', 'main-chat-c3', 'main-chat-c4', 'main-chat-c9'].map(agentId => controller.sessionInTurn(agentId)),
    [false, true, false, false, false, false], 'Idle, closed, merely waiting and unknown owners take the ordinary start');
  controller.currentRunId = 'run-9';
  assert.equal(controller.sessionInTurn('main-chat'), true, 'The primary session is in a turn while its run is in flight');
});

test('the "@전체" copy an owner reads mid-turn is the user\'s message once, with the owners it went to', async () => {
  const { everyoneMentionMessage, OWNER_EVERYONE_MARKER } = await importTypeScript('src/modules/owners/mentions.ts');
  const message = everyoneMentionMessage('@전체 현재 진행 상태 보고해 주세요', ['A01', 'A02']);
  const lines = message.split('\n');
  assert.equal(lines[0], OWNER_EVERYONE_MARKER);
  assert.deepEqual(JSON.parse(lines[1]), { message: '@전체 현재 진행 상태 보고해 주세요', owners: ['A01', 'A02'] });
  assert.match(lines[2], /handle it once now, between your current steps/);
  assert.match(lines[2], /It is not repeated later\./);
  assert.doesNotMatch(message, /notice|announcement|later requests/i, 'Nothing stays attached to later requests');
});

const { build } = await import('esbuild');
const { createRequire } = await import('node:module');
const { runInNewContext } = await import('node:vm');
const bundle = await build({ entryPoints: ['src/infrastructure/vscode/chat/panels/chat-panel-manager.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
function managerFixture(inTurn, teamSend) {
  const vscode = { window: { state: { focused: true }, showInformationMessage: async () => undefined, showErrorMessage: async () => undefined }, workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) } };
  const module = { exports: {} }, require = createRequire(import.meta.url);
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: name => name === 'vscode' ? vscode : require(name), console, process, Buffer, setTimeout, clearTimeout, global: { Date } });
  const store = () => { const map = new Map(); return { get: (key, fallback) => map.has(key) ? map.get(key) : fallback, update: async (key, value) => { map.set(key, value); } }; };
  const manager = new module.exports.ChatPanelManager({ globalState: store(), workspaceState: store() }, {}, () => [], async () => ({ available: false }));
  const posted = [], sent = [], recorded = [];
  const managed = { panel: { webview: { postMessage: async message => { posted.push(message); return true; } } },
    state: { panelId: 'chat', title: '지휘자', role: 'main', projectRoot: '/project', agentId: 'main-chat' }, controller: { sessionInTurn: inTurn } };
  manager.conductors.flowSessionRole = () => 'conductor';
  manager.ensureController = async () => {};
  manager.connectPanelRuntime = async () => ({ available: true, client: { teamSend: async (agentId, text) => { if (teamSend) await teamSend(agentId); sent.push([agentId, text]); } } });
  const entries = new Map();
  manager.chatQueue.outbox = () => ({ get: id => entries.get(id), enqueue: async request => { entries.set(request.id, { phase: 'queued' }); recorded.push(['enqueue', request.id]); },
    started: async event => { entries.set(event.id, { phase: 'accepted' }); recorded.push(['started', event.id]); } });
  return { manager, managed, posted, sent, recorded };
}
const copy = (id, sessionTarget, extra = {}) => ({ type: 'chat.send', id, text: '@전체 현재 진행 상태 보고', attachments: [],
  execution: { fast: false, goal: false, taskMode: 'direct', sessionTarget, mentionGroup: ['A01', 'A02', 'A03'], everyone: true, ...extra } });

test('a working owner reads its "@전체" copy at once and exactly once; an idle owner starts with it the ordinary way', async () => {
  const { manager, managed, posted, sent, recorded } = managerFixture(agentId => agentId === 'main-chat-c1');
  assert.equal(await manager.owners.deliverEveryone(managed, copy('msg-a02', 'main-chat-c1')), true);
  assert.deepEqual(sent.map(([agentId]) => agentId), ['main-chat-c1']);
  assert.match(sent[0][1], /"message":"@전체 현재 진행 상태 보고"/);
  assert.deepEqual(recorded, [['enqueue', 'msg-a02'], ['started', 'msg-a02']], 'Recorded as accepted, so a reload never sends it again');
  assert.deepEqual(posted.map(message => [message.type, message.id, message.text]), [['chat.started', 'msg-a02', '@전체 현재 진행 상태 보고']], 'The chat shows the user message as delivered');
  assert.equal(await manager.owners.deliverEveryone(managed, copy('msg-a02', 'main-chat-c1')), true, 'A repeated copy is answered from the record');
  assert.equal(sent.length, 1, 'and never delivered twice');
  for (const [id, target, extra] of [['msg-a01', 'main-chat'], ['msg-a03', 'main-chat-c2'], ['msg-file', 'main-chat-c1', { attachmentsOf: true }]]) {
    const message = copy(id, target);
    if (extra) message.attachments = [{ kind: 'file', id: 'f1', name: 'a.txt' }];
    assert.equal(await manager.owners.deliverEveryone(managed, message), false, id + ' takes the ordinary start or queue');
  }
  assert.equal(sent.length, 1, 'An idle owner and a copy with attachments are not sent as team messages');
  managed.state = { ...managed.state, role: 'performer' };
  assert.equal(await manager.owners.deliverEveryone(managed, copy('msg-b', 'main-chat-c1')), false, 'Only a conductor chat has owners');
});

test('a failed mid-turn delivery falls back to the ordinary path once', async () => {
  const { manager, managed, posted, sent } = managerFixture(() => true, async () => { throw new Error('messages unavailable'); });
  assert.equal(await manager.owners.deliverEveryone(managed, copy('msg-a02', 'main-chat-c1')), false);
  assert.deepEqual([sent, posted], [[], []]);
});

test('the chat sends a "@전체" copy to a working owner before the ordinary send', async () => {
  const { readFileSync } = await import('node:fs');
  // The chat's message switch moved from the chat panel manager to messages.ts (unit 30 lane 3).
  const source = readFileSync(new URL('../../src/infrastructure/vscode/chat/panels/messages.ts', import.meta.url), 'utf8');
  const handler = source.slice(source.indexOf('      case "chat.send": {'), source.indexOf('      case "agent.preset.field": {'));
  const intercept = handler.indexOf('if (message.execution.everyone && await this.host.owners.deliverEveryone(managed, message)) return;');
  assert.ok(intercept > 0 && intercept < handler.indexOf('this.host.chatQueue.accept('));
  assert.ok(!handler.includes('sendConductorMessage'), 'the conductor-queue harness ingest was removed (unit E8)');
  assert.doesNotMatch(source, /owners\.notice|postNotices|announceNotice/, 'No announcement path remains');
  const client = readFileSync(new URL('../../src/infrastructure/agent-factory/runtime/client/agent-client.ts', import.meta.url), 'utf8');
  assert.match(client, /\["send", "--to", agentId, "--message", text, "--actor", "human"\]/, 'The same message a running agent receives between tool calls');
});
