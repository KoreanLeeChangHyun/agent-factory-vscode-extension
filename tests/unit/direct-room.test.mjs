import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Singles talk one to one (Human 2026-12-05, message 54b69f92): the plugin keeps each pair's conversation
// (`messages.py dms|dm`); a single chat reads the list of them and one of them for display.
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
const { OwnerRoomHost } = await importTypeScript('src/modules/owners/host.ts');
const rooms = await importTypeScript('src/infrastructure/agent-factory/runtime/client/team-rooms.ts');

const A = 'main-0775bfe4-fca2-43cd-8c7c-ac8725c06554', B = 'main-205e403e-17b9-4e84-ad9a-4647d7a75fbd';
const entries = [
  { id: 'msg-20261205T010000000000Z-0a1b2c3d', kind: 'room-direct', from: { agentId: A, role: 'main', provider: 'claude' }, to: B, text: '저장 형식 바꾸셨나요?', createdAt: '2026-12-05T01:00:00Z' },
  { id: 'msg-20261205T010100000000Z-0a1b2c3e', kind: 'room-direct', from: { agentId: B, role: 'main', provider: 'codex' }, to: A, text: '네, v2입니다', replyTo: 'msg-20261205T010000000000Z-0a1b2c3d', createdAt: '2026-12-05T01:01:00Z' }];

test('a single chat asks for its one-to-one conversations, or one of them by the other session', () => {
  assert.deepEqual(parseClientMessage({ type: 'direct.request' }), { type: 'direct.request' });
  assert.deepEqual(parseClientMessage({ type: 'direct.request', with: B }), { type: 'direct.request', with: B });
  assert.equal(parseClientMessage({ type: 'direct.request', with: '../etc' }), undefined);
  assert.equal(parseClientMessage({ type: 'direct.request', with: 3 }), undefined);
});

test('the client reads the plugin\'s dms and dm answers', async () => {
  const calls = [];
  const answers = {
    dms: { kind: 'team-messages-result', command: 'dms', agentId: A,
      conversations: [{ room: 'dm-0123456789abcdef01234567', with: B, entries: 2, lastAt: '2026-12-05T01:01:00Z', lastFrom: B, lastText: '네, v2입니다' },
        { room: 'dm-x', with: '../bad', entries: 1 }],
      profiles: { [B]: { role: 'main', provider: 'codex', model: 'gpt' } } },
    dm: { kind: 'team-messages-result', command: 'dm', room: 'dm-0123456789abcdef01234567', roomKind: 'direct', members: [A, B], with: B, entries, profiles: {} } };
  const client = { pluginCommand: async (script, args) => { calls.push([script, ...args]); return answers[args[0]]; } };
  const listed = await rooms.teamDirects(client, A);
  assert.deepEqual(listed.conversations.map(item => [item.with, item.entries, item.lastText]), [[B, 2, '네, v2입니다']], 'An invalid session id is dropped');
  assert.equal(listed.profiles[B].provider, 'codex');
  const read = await rooms.teamDirect(client, A, B);
  assert.deepEqual(read.entries.map(entry => [entry.kind, entry.from.agentId, entry.to]), [['room-direct', A, B], ['room-direct', B, A]]);
  assert.deepEqual(calls, [['messages.py', 'dms', '--agent', A], ['messages.py', 'dm', '--agent', A, '--with', B, '--limit', '0']]);
});

test('the host answers an owner chat with its conversations, named by the chats the window knows', async () => {
  const posted = [], asked = [];
  const team = {
    teamDirects: async agentId => { asked.push(['dms', agentId]); return { conversations: [{ with: B, entries: 2, lastText: '네, v2입니다' }] }; },
    teamDirect: async (agentId, other) => { asked.push(['dm', agentId, other]); return { entries }; } };
  let owner = true;
  const host = new OwnerRoomHost({ owner: () => owner, chatNames: () => ({ [A]: 'S001', [B]: 'S002' }), owners: () => [], questions: async () => ({}),
    team: async () => team, post: async (_panel, message) => { posted.push(message); }, delivered: async () => {} });
  const panel = { state: { panelId: 'p1', projectRoot: '/project', agentId: A, role: 'main' } };
  assert.equal(host.handles({ type: 'direct.request' }), true);
  await host.handle(panel, { type: 'direct.request' });
  await host.handle(panel, { type: 'direct.request', with: B });
  assert.deepEqual(asked, [['dms', A], ['dm', A, B]]);
  assert.deepEqual(posted[0], { type: 'direct.result', self: A, names: { [A]: 'S001', [B]: 'S002' }, conversations: [{ with: B, entries: 2, lastText: '네, v2입니다' }] });
  assert.deepEqual([posted[1].with, posted[1].entries.length], [B, 2]);
  // An archived chat (read-only history) has no one-to-one conversations; a failure is shown, never thrown.
  owner = false;
  await host.handle(panel, { type: 'direct.request' });
  assert.equal(posted.length, 2);
  owner = true; team.teamDirects = async () => { throw new Error('message_recipient_unknown'); };
  await host.handle(panel, { type: 'direct.request' });
  assert.match(posted[2].error, /message_recipient_unknown/);
});

// "@S003" in the composer mentions the owner with that number (사용자님 2026-12-22): the composer asks for the other owners,
// and a sent mention is recorded by the plugin (`messages.py mention`) and handed to that owner's chat, opened when closed.
test('the composer asks for the other owners and sends one mention by number; both are validated', () => {
  assert.deepEqual(parseClientMessage({ type: 'owners.list.request' }), { type: 'owners.list.request' });
  assert.deepEqual(parseClientMessage({ type: 'owner.mention', to: 'S002', text: '@S002 확인해 주세요', messageId: 'm1' }),
    { type: 'owner.mention', to: 'S002', text: '@S002 확인해 주세요', messageId: 'm1' });
  for (const to of ['../x', B, 's002', 'A01', undefined]) assert.equal(parseClientMessage({ type: 'owner.mention', to, text: 'a' }), undefined);
  assert.equal(parseClientMessage({ type: 'owner.mention', to: 'S002', text: '' }), undefined);
  assert.equal(parseClientMessage({ type: 'owner.mention', to: 'S002' }), undefined);
});

test('the host lists the other owners, open chats first, and records a mention once, then hands it to that chat, also a closed one', async () => {
  const posted = [], mentions = [], delivered = [];
  const team = { teamMention: async (from, to, text, id) => { mentions.push({ from, to, text, id }); } };
  const owners = [{ agentId: A, number: 'S001', open: true }, { agentId: 'main-closed', number: 'S002', open: false },
    { agentId: B, number: 'S003', open: true }];
  const host = new OwnerRoomHost({ owner: () => true, chatNames: () => ({}), owners: () => owners, questions: async () => ({ [A]: '검색 화면', [B]: '문서 정리' }),
    team: async () => team, post: async (_panel, message) => { posted.push(message); },
    delivered: async (root, agentId) => { delivered.push([root, agentId]); } });
  const panel = { state: { panelId: 'p1', projectRoot: '/project', agentId: A, role: 'main' } };
  await host.handle(panel, { type: 'owners.list.request' });
  assert.deepEqual(posted.shift(), { type: 'owners.list', owners: [{ number: 'S003', question: '문서 정리' }, { number: 'S002', question: '' }] },
    'open owners come first, closed ones follow, the chat itself is not listed');
  await host.handle(panel, { type: 'owner.mention', to: 'S003', text: '@S003 봐 주세요', messageId: 'm1' });
  assert.deepEqual([mentions[0].from, mentions[0].to, mentions[0].text], [A, B, '@S003 봐 주세요']);
  assert.match(mentions[0].id, /^msg-[0-9]{8}T[0-9]{12}Z-[0-9a-f]{8}$/, 'the plugin entry ID has the plugin form');
  assert.deepEqual(posted.shift(), { type: 'owner.mention.result', messageId: 'm1', to: 'S003', text: '@S003 봐 주세요' });
  assert.deepEqual(delivered, [['/project', B]]);
  await host.handle(panel, { type: 'owner.mention', to: 'S002', text: '@S002 닫힌 채팅', messageId: 'm2' });
  assert.equal(posted.shift().error, undefined);
  assert.equal(mentions[1].to, 'main-closed', 'a closed owner takes a mention too');
  assert.deepEqual(delivered.at(-1), ['/project', 'main-closed']);
  // An unknown number and the chat's own number are refused, each with its reason, and nothing is recorded.
  for (const [to, reason] of [['S009', 'ownerMention.unknown'], ['S001', 'ownerMention.self']]) {
    await host.handle(panel, { type: 'owner.mention', to, text: `@${to} 봐 주세요`, messageId: to });
    const { error, ...reply } = posted.shift();
    assert.deepEqual(reply, { type: 'owner.mention.result', messageId: to, to, text: `@${to} 봐 주세요` });
    assert.ok(error.includes(reason) || error.includes(to), error);
  }
  assert.equal(mentions.length, 2);
  team.teamMention = async () => { throw new Error('message_recipient_unknown'); };
  await host.handle(panel, { type: 'owner.mention', to: 'S002', text: '다시', messageId: 'm3' });
  assert.match(posted.shift().error, /message_recipient_unknown/);
  assert.equal(delivered.length, 2, 'a refused mention is not delivered');
});
