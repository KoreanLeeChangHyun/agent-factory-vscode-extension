import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Owners calling each other (Human 2026-11-10, message 7ad508f1): an idle owner another owner names is started once,
// within limits, the way chat platforms and agent frameworks bound bot-to-bot replies.
const { OwnerMentionWaker, ownerMentionMessage, OWNER_MENTION_MARKER } = await importTypeScript('src/modules/chat/owner-mentions.ts');
const { historyPresentation } = await importTypeScript('src/infrastructure/agent-factory/runtime/history-presentation.ts');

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
  // Human 2026-11-10 (messages bb9c0aa1, 9621b2e8): one-time reservations an owner makes of its own later start.
  const { ownerReservationMessage, OWNER_RESERVATION_MARKER } = await importTypeScript('src/modules/chat/owner-mentions.ts');
  const text = ownerReservationMessage({ id: 'msg-20261110T150000000000Z-0123abcd', owner: 'main-a', dueAt: '2026-11-10T15:30:00Z', note: '빌드 결과 확인' });
  assert.equal(text.split('\n')[0], OWNER_RESERVATION_MARKER);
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

test('the chat checks reservations as closely as the most important pending one asks', async () => {
  // Human 2026-11-10 (message 3c7c9976): 5, 10 or 30 seconds by importance, not a fixed 30.
  const { reservationCheckDelay } = await importTypeScript('src/modules/chat/owner-mentions.ts');
  const item = importance => ({ id: 'msg-1', owner: 'main-a', dueAt: '2026-11-10T15:30:00Z', note: 'x', ...(importance ? { importance } : {}) });
  assert.equal(reservationCheckDelay([]), 30_000);
  assert.equal(reservationCheckDelay([item('low')]), 30_000);
  assert.equal(reservationCheckDelay([item('low'), item()]), 10_000, 'Without an importance a reservation is normal');
  assert.equal(reservationCheckDelay([item('low'), item('high')]), 5_000);
});
