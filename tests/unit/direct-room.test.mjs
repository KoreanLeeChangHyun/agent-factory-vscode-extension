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

test('the host answers a single chat with its conversations, named by the chats the window knows', async () => {
  const posted = [], asked = [];
  const team = {
    teamDirects: async agentId => { asked.push(['dms', agentId]); return { conversations: [{ with: B, entries: 2, lastText: '네, v2입니다' }] }; },
    teamDirect: async (agentId, other) => { asked.push(['dm', agentId, other]); return { entries }; } };
  let single = true;
  const host = new OwnerRoomHost({ single: () => single, conductor: () => !single, chatNames: () => ({ [A]: '단독 1', [B]: '단독 2' }),
    team: async () => team, post: async (_panel, message) => { posted.push(message); } });
  const panel = { state: { panelId: 'p1', projectRoot: '/project', agentId: A, role: 'main' } };
  assert.equal(host.handles({ type: 'direct.request' }), true);
  await host.handle(panel, { type: 'direct.request' });
  await host.handle(panel, { type: 'direct.request', with: B });
  assert.deepEqual(asked, [['dms', A], ['dm', A, B]]);
  assert.deepEqual(posted[0], { type: 'direct.result', self: A, names: { [A]: '단독 1', [B]: '단독 2' }, conversations: [{ with: B, entries: 2, lastText: '네, v2입니다' }] });
  assert.deepEqual([posted[1].with, posted[1].entries.length], [B, 2]);
  // A conductor chat has no one-to-one conversations; a failure is shown, never thrown.
  single = false;
  await host.handle(panel, { type: 'direct.request' });
  assert.equal(posted.length, 2);
  single = true; team.teamDirects = async () => { throw new Error('message_recipient_unknown'); };
  await host.handle(panel, { type: 'direct.request' });
  assert.match(posted[2].error, /message_recipient_unknown/);
});
