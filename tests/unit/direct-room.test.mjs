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
  const host = new OwnerRoomHost({ owner: () => owner, chatNames: () => ({ [A]: '담당 1', [B]: '담당 2' }),
    team: async () => team, post: async (_panel, message) => { posted.push(message); }, delivered: async () => {} });
  const panel = { state: { panelId: 'p1', projectRoot: '/project', agentId: A, role: 'main' } };
  assert.equal(host.handles({ type: 'direct.request' }), true);
  await host.handle(panel, { type: 'direct.request' });
  await host.handle(panel, { type: 'direct.request', with: B });
  assert.deepEqual(asked, [['dms', A], ['dm', A, B]]);
  assert.deepEqual(posted[0], { type: 'direct.result', self: A, names: { [A]: '담당 1', [B]: '담당 2' }, conversations: [{ with: B, entries: 2, lastText: '네, v2입니다' }] });
  assert.deepEqual([posted[1].with, posted[1].entries.length], [B, 2]);
  // A former conductor chat (read-only history) has no one-to-one conversations; a failure is shown, never thrown.
  owner = false;
  await host.handle(panel, { type: 'direct.request' });
  assert.equal(posted.length, 2);
  owner = true; team.teamDirects = async () => { throw new Error('message_recipient_unknown'); };
  await host.handle(panel, { type: 'direct.request' });
  assert.match(posted[2].error, /message_recipient_unknown/);
});

// "@이름" in the composer mentions another owner (사용자님 2026-12-20, answer "3"): the composer asks for the other owners,
// and a sent mention is recorded by the plugin (`messages.py mention`) and handed to the mentioned owner's open chat.
test('the composer asks for the other owners and sends one mention; both are validated', () => {
  assert.deepEqual(parseClientMessage({ type: 'owners.list.request' }), { type: 'owners.list.request' });
  assert.deepEqual(parseClientMessage({ type: 'owner.mention', to: B, text: '@담당 2 확인해 주세요', messageId: 'm1' }),
    { type: 'owner.mention', to: B, text: '@담당 2 확인해 주세요', messageId: 'm1' });
  assert.equal(parseClientMessage({ type: 'owner.mention', to: '../x', text: 'a' }), undefined);
  assert.equal(parseClientMessage({ type: 'owner.mention', to: B, text: '' }), undefined);
  assert.equal(parseClientMessage({ type: 'owner.mention', to: B }), undefined);
});

test('the host lists the other owners and records a mention once, then hands it to the mentioned chat', async () => {
  const posted = [], mentions = [], delivered = [];
  const team = { teamMention: async (from, to, text, id) => { mentions.push({ from, to, text, id }); } };
  const host = new OwnerRoomHost({ owner: () => true, chatNames: () => ({ [A]: '담당 1', [B]: ' 담당 2 ', 'main-x': '' }),
    team: async () => team, post: async (_panel, message) => { posted.push(message); },
    delivered: async (root, agentId) => { delivered.push([root, agentId]); } });
  const panel = { state: { panelId: 'p1', projectRoot: '/project', agentId: A, role: 'main' } };
  await host.handle(panel, { type: 'owners.list.request' });
  assert.deepEqual(posted[0], { type: 'owners.list', owners: [{ agentId: B, name: '담당 2' }] }, 'itself and nameless sessions are not listed');
  await host.handle(panel, { type: 'owner.mention', to: B, text: '@담당 2 봐 주세요', messageId: 'm1' });
  assert.equal(mentions.length, 1);
  assert.deepEqual([mentions[0].from, mentions[0].to, mentions[0].text], [A, B, '@담당 2 봐 주세요']);
  assert.match(mentions[0].id, /^msg-[0-9]{8}T[0-9]{12}Z-[0-9a-f]{8}$/, 'the plugin entry ID has the plugin form');
  assert.deepEqual(posted[1], { type: 'owner.mention.result', messageId: 'm1', to: B, text: '@담당 2 봐 주세요' });
  assert.deepEqual(delivered, [['/project', B]]);
  // A mention to itself, or without a runtime, is refused with a reason and nothing is recorded.
  await host.handle(panel, { type: 'owner.mention', to: A, text: '나에게', messageId: 'm2' });
  assert.ok(posted[2].error);
  team.teamMention = async () => { throw new Error('message_recipient_unknown'); };
  await host.handle(panel, { type: 'owner.mention', to: B, text: '다시', messageId: 'm3' });
  assert.match(posted[3].error, /message_recipient_unknown/);
  assert.equal(delivered.length, 1, 'a refused mention is not delivered');
});
