import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

// Conductor session tabs (Human 2026-11-08, proposal "지휘자 세션 탭"): a message sent from a session tab goes to exactly
// that Main session of the chat without asking the router.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');

test('a session tab pins its message to that session and tells it its number and role', async () => {
  const observed = [];
  const events = new Proxy({ onRoute: route => observed.push({ route }) }, { get: (target, name) => target[name] ?? (() => {}) });
  // The runtime is not reached: the pinned message stops at the owner's run, which this test replaces.
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3,
    sessionIdentity: agentId => agentId === 'main-chat-c2' ? { number: 'A03', role: '작업 탭 화면' } : undefined,
    semanticInference: async () => { throw Error('A session tab message must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async (text, attachments, execution, ...rest) => { observed.push({ owner: 'main-chat', items: rest[2] }); };
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, routing: item.routing });
  // The send settles only when its run ends; this test stops at the start of that run.
  void controller.send('작업 탭 정리', [], { taskMode: 'orchestrate', sessionTarget: 'main-chat-c2', messageId: 'tab-message' });
  for (let wait = 0; wait < 100 && !observed.some(item => item.owner); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const run = observed.find(item => item.owner);
  assert.equal(run?.owner, 'main-chat-c2', JSON.stringify(observed));
  assert.equal(run.routing.agentId, 'main-chat-c2');
  assert.deepEqual(run.routing.identity, { number: 'A03', role: '작업 탭 화면' });
});

test('only a plain session identifier is accepted as a session tab target', () => {
  const send = sessionTarget => parseClientMessage({ type: 'chat.send', id: 'one', text: '확인', attachments: [], execution: { fast: false, goal: false, sessionTarget } });
  assert.equal(send('main-97c47c01-a1f6-45b3-8025-fa6fbef99f92-c2').execution.sessionTarget, 'main-97c47c01-a1f6-45b3-8025-fa6fbef99f92-c2');
  for (const bad of ['', '../main', 'main chat', 7, 'x'.repeat(201)]) assert.equal(send(bad), undefined, String(bad));
});

test('a session tab may ask for its newest history page; the chat-wide page always has a cursor', () => {
  const request = value => parseClientMessage({ type: 'history.request', ...value });
  assert.deepEqual(request({ session: 'main-chat-c1' }), { type: 'history.request', session: 'main-chat-c1' });
  assert.deepEqual(request({ before: 'run-20261108T120000000000Z-abcd1234', session: 'main-chat-c1' }),
    { type: 'history.request', before: 'run-20261108T120000000000Z-abcd1234', session: 'main-chat-c1' });
  assert.deepEqual(request({ before: 'run-20261108T120000000000Z-abcd1234', session: undefined }), { type: 'history.request', before: 'run-20261108T120000000000Z-abcd1234' });
  assert.equal(request({}), undefined);
  assert.equal(request({ session: '../main' }), undefined);
  assert.equal(request({ before: '', session: 'main-chat-c1' }), undefined);
});

test('the "+" session tab hires a new session of the chat for its message without routing', async () => {
  const observed = [];
  const events = new Proxy({ onRoute: route => observed.push({ route }) }, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3,
    semanticInference: async () => { throw Error('A new-session tab message must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async () => { observed.push({ owner: 'main-chat' }); };
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, routing: item.routing });
  void controller.send('새 일 시작', [], { taskMode: 'orchestrate', newSession: true, messageId: 'new-session-message' });
  for (let wait = 0; wait < 100 && !observed.some(item => item.owner); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const run = observed.find(item => item.owner);
  assert.equal(run?.owner, 'main-chat-c1', JSON.stringify(observed));
  const assigned = observed.map(item => item.route).filter(route => route?.agentId).at(-1);
  assert.equal(assigned.agentId, 'main-chat-c1');
  assert.equal(assigned.selection, 'new');
});

test('a new-session request is plain and never names a session at the same time', () => {
  const send = execution => parseClientMessage({ type: 'chat.send', id: 'one', text: '새 일', attachments: [], execution: { fast: false, goal: false, ...execution } });
  assert.equal(send({ newSession: true }).execution.newSession, true);
  assert.equal(send({ newSession: false }), undefined);
  assert.equal(send({ newSession: true, sessionTarget: 'main-chat-c1' }), undefined);
});

test('a message mentioning several owners carries its group only with one exact session', () => {
  // Human 2026-11-10, message 18de6733: several mentions each receive the message and answer together in the owners' room.
  const send = execution => parseClientMessage({ type: 'chat.send', id: 'one', text: '@A01 @A02 비교', attachments: [], execution: { fast: false, goal: false, ...execution } });
  assert.deepEqual(send({ sessionTarget: 'main-chat', mentionGroup: ['A01', 'A02'] }).execution.mentionGroup, ['A01', 'A02']);
  assert.equal(send({ mentionGroup: ['A01', 'A02'] }), undefined, 'A group names the session of this copy');
  assert.equal(send({ sessionTarget: 'main-chat', mentionGroup: ['A01'] }), undefined, 'A group has two or more owners');
  assert.equal(send({ sessionTarget: 'main-chat', mentionGroup: ['A01', 'x'] }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'owners.room.post', text: '@A01 @A02 비교' }), { type: 'owners.room.post', text: '@A01 @A02 비교' });
  assert.equal(parseClientMessage({ type: 'owners.room.post', text: ' ' }), undefined);
});

test('each mentioned owner is told to read and answer in the owners\' room once', async () => {
  const { mergePendingSends } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const merged = mergePendingSends([{ text: '@A01 @A02 비교', attachments: [], execution: { taskMode: 'direct', sessionTarget: 'main-chat', mentionGroup: ['A01', 'A02'] }, routing: { agentId: 'main-chat' } }]);
  assert.match(merged.text, /mentioned the owners A01, A02 together/);
  assert.match(merged.text, /messages post --room owners/);
  const single = mergePendingSends([{ text: '@A01 비교', attachments: [], execution: { taskMode: 'direct', sessionTarget: 'main-chat' }, routing: { agentId: 'main-chat' } }]);
  assert.doesNotMatch(single.text, /mentioned the owners/);
});

const { addressedSessionNumber } = await importTypeScript('src/modules/chat/session-address.ts');

test('a message addresses a session only by a number with an addressing particle', () => {
  for (const [text, expected] of [
    ['4번에 보내셈', 'A04'], ['4번 세션에게 맡겨', 'A04'], ['4번한테 물어봐', 'A04'], ['A04에게 전달해: 화면 고쳐', 'A04'], ['a4로 보내', 'A04'],
    ['A12 세션으로 넘겨', 'A12'], ['4번에게도 알려줘', 'A04'], ['4번에게 3번 문항 고쳐 달라고 해', 'A04'], ['4번에 보내고 4번 세션에게 확인', 'A04'],
    ['4번 문항 고쳐줘', undefined], ['4번에서 오류가 났어', undefined], ['4번째 줄', undefined], ['A04의 결과 정리', undefined],
    ['4번에 보내고 2번에게도 보내', undefined], ['0번에 보내', undefined], ['', undefined], ['BA04에게', undefined],
    ['@A04 화면 고쳐줘', 'A04'], ['화면 고쳐 @a4', 'A04'], ['@4 확인', 'A04'], ['@A04 와 @A02 비교', undefined], ['me@A04', undefined], ['@A04x', undefined], ['@4한테 보내', 'A04']
  ]) assert.equal(addressedSessionNumber(text), expected, text);
});

test('a message that names a session number goes there without asking the router', async () => {
  const observed = [];
  const events = new Proxy({ onRoute: route => observed.push({ route }) }, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3,
    sessionByNumber: number => ({ A01: 'main-chat', A04: 'main-chat-c3' })[number],
    semanticInference: async () => { throw Error('A message addressed by number must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async () => { observed.push({ owner: 'main-chat' }); };
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, routing: item.routing });
  void controller.send('4번에 보내셈', [], { taskMode: 'orchestrate', messageId: 'addressed-message' });
  for (let wait = 0; wait < 100 && !observed.some(item => item.owner); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(observed.find(item => item.owner)?.owner, 'main-chat-c3', JSON.stringify(observed));
  assert.match(observed.map(item => item.route).filter(route => route?.agentId).at(-1).explanation, /A04/);
});

test('a conductor chat owner learns the other owners and their shared room with each routed message', async () => {
  // Human decision 2026-11-10 (message e5114790): the owners of one conductor chat coordinate in its owners' room.
  const observed = [];
  const events = new Proxy({ onRoute: route => observed.push({ route }) }, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const owners = [{ agentId: 'main-chat', number: 'A01', role: '문서' }, { agentId: 'main-chat-c1', number: 'A02' }, { agentId: 'main-chat-c2', number: 'A03', role: '작업 탭 화면' }];
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3, conductorChat: true,
    sessionIdentity: agentId => { const owner = owners.find(item => item.agentId === agentId); return owner && { number: owner.number, ...(owner.role ? { role: owner.role } : {}) }; },
    sessionOwners: () => owners,
    semanticInference: async () => { throw Error('A session tab message must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, routing: item.routing });
  void controller.send('작업 탭 정리', [], { taskMode: 'direct', sessionTarget: 'main-chat-c2', messageId: 'owners-message' });
  for (let wait = 0; wait < 100 && !observed.some(item => item.owner); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const run = observed.find(item => item.owner);
  assert.deepEqual(run.routing.identity, { number: 'A03', role: '작업 탭 화면', owners: owners.slice(0, 2) });
  const { sessionIdentityGuidance } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const guidance = sessionIdentityGuidance(run.routing.identity);
  assert.match(guidance, /Other owners of this conductor chat work in the same project at the same time: A01 `main-chat` \("문서"\), A02 `main-chat-c1`\./);
  assert.match(guidance, /claim them \(messages claim/);
  assert.match(guidance, /messages post --room owners/);
  assert.match(guidance, /ask the user instead of settling it among yourselves/);
  assert.doesNotMatch(sessionIdentityGuidance({ number: 'A01' }), /Other owners/, 'a chat with one owner has no room guidance');
});

test('the Human reads the owners room and speaks there only through announcements', () => {
  // Human 2026-11-10, messages 3900075d and 59bae57b: no chat posts from the Human, only announcements to every owner.
  assert.deepEqual(parseClientMessage({ type: 'owners.room.request' }), { type: 'owners.room.request' });
  // Since Human 2026-11-10 (message 18de6733) a message mentioning several owners is also posted in the room; see the mention test.
  assert.deepEqual(parseClientMessage({ type: 'owners.notice.add', text: '오늘은 chat.js를 건드리지 마세요' }), { type: 'owners.notice.add', text: '오늘은 chat.js를 건드리지 마세요' });
  for (const text of ['', '   ', 7, 'x'.repeat(2_001)]) assert.equal(parseClientMessage({ type: 'owners.notice.add', text }), undefined, String(text).slice(0, 10));
  const id = 'notice-0b1e7d2c-8f3a-4c51-9d6e-2a7f4b8c1e90';
  assert.deepEqual(parseClientMessage({ type: 'owners.notice.remove', id }), { type: 'owners.notice.remove', id });
  for (const bad of ['', 'msg-1', '../notice', 7]) assert.equal(parseClientMessage({ type: 'owners.notice.remove', id: bad }), undefined, String(bad));
});

test('a conductor chat keeps its announcements and every routed owner message carries them in the Human\'s words', async () => {
  const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');
  const store = new MessageFlowStore([{ chatId: 'chat', title: '지휘자', sessionRole: 'conductor', routes: [], outputs: [] },
    { chatId: 'solo', title: '단독자', sessionRole: 'soloist', routes: [], outputs: [] }]);
  const notice = { id: 'notice-0b1e7d2c-8f3a-4c51-9d6e-2a7f4b8c1e90', text: '  오늘은 chat.js를 건드리지 마세요  ', createdAt: '2026-11-10T05:20:00.000Z' };
  assert.equal(store.addNotice('solo', notice), false, 'A soloist chat has no owners to announce to');
  assert.equal(store.addNotice('chat', notice), true);
  assert.equal(store.addNotice('chat', notice), false, 'The same announcement is kept once');
  assert.deepEqual(store.notices('chat'), [{ ...notice, text: '오늘은 chat.js를 건드리지 마세요' }]);
  const restored = new MessageFlowStore(JSON.parse(JSON.stringify(store.snapshot())));
  assert.equal(restored.notices('chat').length, 1, 'Announcements survive a restart');
  const { sessionIdentityGuidance } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const guidance = sessionIdentityGuidance({ number: 'A02', notices: restored.notices('chat') });
  assert.match(guidance, /The user's standing announcements to every owner of this conductor chat, in the user's own words; follow them in this and later turns until the user removes them: 1\. "오늘은 chat\.js를 건드리지 마세요"/);
  assert.equal(restored.removeNotice('chat', notice.id), true);
  assert.deepEqual(restored.notices('chat'), []);
  assert.doesNotMatch(sessionIdentityGuidance({ number: 'A02', notices: [] }), /announcements/);
});

// Human request 2026-11-09 (message 9cc70399): each owner session may run on its own model.
test('an owner session runs on the model chosen for it, not the composer model', async () => {
  const observed = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const chosen = { 'main-chat-c2': { model: 'claude-opus-5-5', reasoningEffort: 'high' } };
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3, sessionModel: agentId => chosen[agentId],
    semanticInference: async () => { throw Error('A session tab message must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async () => { observed.push({ owner: 'main-chat' }); };
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, execution: item.execution });
  void controller.send('모델 확인', [], { taskMode: 'orchestrate', sessionTarget: 'main-chat-c2', messageId: 'model-message', model: 'claude-sonnet-5-5', reasoningEffort: 'low' });
  for (let wait = 0; wait < 100 && !observed.some(item => item.owner); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const run = observed.find(item => item.owner);
  assert.equal(run?.owner, 'main-chat-c2', JSON.stringify(observed));
  assert.equal(run.execution.model, 'claude-opus-5-5');
  assert.equal(run.execution.reasoningEffort, 'high');
  // A session without its own model keeps the composer's.
  assert.equal(controller.withSessionModel('main-chat-c1', { model: 'gpt-6-astra' }).model, 'gpt-6-astra');
});

// Human 2026-11-12 (proposal "전체 탭을 지휘자 기준으로"): Work isolation is set per owner session on its numbered tab,
// and every message assigned to that session runs with the session's value, however it was assigned.
test('a message assigned to an owner session runs with that session\'s own Work isolation', async () => {
  const observed = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const own = { 'main-chat-c2': true, 'main-chat-c3': false };
  const numbers = { A03: 'main-chat-c2', A04: 'main-chat-c3' };
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 5, conductorChat: true,
    sessionByNumber: number => numbers[number], sessionWorkIsolation: agentId => own[agentId],
    semanticInference: async () => { throw Error('These messages are assigned without inference'); } });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async () => { observed.push({ owner: 'main-chat' }); };
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, workIsolation: item.execution.workIsolation });
  const send = (text, extra) => void controller.send(text, [], { taskMode: 'direct', messageId: text, ...extra });
  send('3번에 확인 부탁', { workIsolation: false });
  send('4번에 확인 부탁', { workIsolation: true });
  // A session without its own value keeps the value the message was sent with (the project's).
  send('새 세션 확인', { workIsolation: true, sessionTarget: 'main-chat-c4' });
  for (let wait = 0; wait < 200 && observed.length < 3; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(observed.map(run => [run.owner, run.workIsolation]),
    [['main-chat-c2', true], ['main-chat-c3', false], ['main-chat-c4', true]], JSON.stringify(observed));
});

test('the tab bar has no session model box; stored session models stay readable', async () => {
  // Human 2026-11-09 (message 437aefb0): an owner's model is the composer menu's 담당자 row, not a separate tab-bar box.
  const { readSessionModels } = await importTypeScript('src/modules/chat/chat-state.ts');
  assert.equal(parseClientMessage({ type: 'session.model', agentId: 'main-chat-c2', model: 'gpt-6-astra' }), undefined);
  assert.deepEqual(readSessionModels({ 'main-chat-c2': { model: 'gpt-6-astra', reasoningEffort: 'bad' }, '../x': { model: 'm' }, 'main-chat': { model: '' } }),
    { 'main-chat-c2': { model: 'gpt-6-astra' } });
});

test('in a conductor chat, numbered messages sent while one session works each reach their own session in order', async () => {
  // Human report 2026-11-09: "4번에", then "5번에", "2번에", "3번에" sent during A04's turn all ran in A04, because a
  // message sent while a request runs was marked "continue the current request" and skipped the distributor queue.
  const runs = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const numbers = { A01: 'main-chat', A02: 'main-chat-c1', A03: 'main-chat-c2', A04: 'main-chat-c3', A05: 'main-chat-c4' };
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 5, conductorChat: true,
    sessionByNumber: number => numbers[number],
    semanticInference: async () => { throw Error('A message addressed by number must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async (text) => { runs.push({ owner: 'main-chat', text }); };
  // Each session stays busy with its message, as A04 was while the next messages arrived.
  controller.runOnLane = async (lane, item) => { lane.busy = true; runs.push({ owner: lane.agentId, text: item.text }); await new Promise(() => {}); };
  const send = (text, extra = {}) => void controller.send(text, [], { taskMode: 'direct', messageId: text, ...extra });
  send('4번에 메세지 보내기');
  for (let wait = 0; wait < 100 && !runs.length; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  // The chat is running now; an older screen still marks these "current".
  for (const text of ['5번에 메세지 보내기', '2번에 메세지 보내기', '3번에 메세지 보내기']) send(text, { conversationTarget: 'current' });
  for (let wait = 0; wait < 200 && runs.length < 4; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(runs.map(run => [run.text.slice(0, 2), run.owner]), [
    ['4번', 'main-chat-c3'], ['5번', 'main-chat-c4'], ['2번', 'main-chat-c1'], ['3번', 'main-chat-c2']], JSON.stringify(runs));
});

test('the routed owner hears the chat announcements with its message', async () => {
  const observed = [];
  const events = new Proxy({ onRoute: route => observed.push({ route }) }, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const notices = [{ id: 'notice-0b1e7d2c-8f3a-4c51-9d6e-2a7f4b8c1e90', text: '오늘은 chat.js를 건드리지 마세요', createdAt: '2026-11-10T05:20:00.000Z' }];
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3, conductorChat: true,
    sessionIdentity: agentId => agentId === 'main-chat-c1' ? { number: 'A02' } : undefined, sessionNotices: () => notices,
    semanticInference: async () => { throw Error('A session tab message must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, routing: item.routing });
  void controller.send('세션 탭 정리', [], { taskMode: 'direct', sessionTarget: 'main-chat-c1', messageId: 'notice-message' });
  for (let wait = 0; wait < 100 && !observed.some(item => item.owner); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const run = observed.find(item => item.owner);
  assert.deepEqual(run.routing.identity, { number: 'A02', notices: [{ text: notices[0].text, createdAt: notices[0].createdAt }] });
});

test('a closed owner session takes no message, keeps its number and can be reopened', async () => {
  // Human 2026-11-10, message 79079e3b: closing a session removes it from distribution and the tabs, keeping its records.
  const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');
  const store = new MessageFlowStore([{ chatId: 'chat', title: '지휘자', sessionRole: 'conductor', routes: [], outputs: [],
    sessionNumbers: { 'main-chat': 'A01', 'main-chat-c1': 'A02', 'main-chat-c2': 'A03' } }]);
  assert.equal(store.setSessionClosed('chat', 'main-chat', true), false, 'The chat\'s first session stays open');
  assert.equal(store.setSessionClosed('chat', 'main-chat-c9', true), false, 'Only a numbered session of the chat can close');
  assert.equal(store.setSessionClosed('chat', 'main-chat-c1', true), true);
  assert.equal(store.setSessionClosed('chat', 'main-chat-c1', true), false, 'Closing twice changes nothing');
  const restored = new MessageFlowStore(JSON.parse(JSON.stringify(store.snapshot())));
  assert.equal(restored.sessionClosed('chat', 'main-chat-c1'), true, 'A closed session stays closed after a restart');

  const runs = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const closed = new Set(['main-chat-c1']);
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4, conductorChat: true,
    sessionByNumber: number => ({ A01: 'main-chat', A02: 'main-chat-c1', A03: 'main-chat-c2' })[number],
    sessionClosed: agentId => closed.has(agentId),
    sessionLabel: agentId => ({ 'main-chat-c1': 'A02', 'main-chat-c2': 'A03' })[agentId],
    semanticInference: async (prompt) => {
      const sessions = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)).sessions.map(session => session.agentId);
      assert.ok(!sessions.includes('main-chat-c1'), 'The router never sees a closed session: ' + sessions.join(','));
      return { agentId: 'main-chat-c2', reason: 'open', newSession: false, continuation: true, unmatchedTarget: '' };
    } });
  controller.restoreTopics = async () => {};
  controller.lanes.push({ agentId: 'main-chat-c1', created: true, busy: false, cancelRequested: false, followUps: [] },
    { agentId: 'main-chat-c2', created: true, busy: false, cancelRequested: false, followUps: [] });
  controller.sendAndDrainQueue = async (text, attachments, execution, ...rest) => { runs.push({ owner: 'main-chat', text, routing: rest[2] }); };
  controller.runOnLane = async (lane, item) => { runs.push({ owner: lane.agentId, text: item.text, routing: item.routing }); };
  for (const text of ['2번에게 확인해 주세요', '다음 일 부탁합니다']) void controller.send(text, [], { taskMode: 'direct', messageId: text });
  for (let wait = 0; wait < 100 && runs.length < 2; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(runs.map(run => run.owner), ['main-chat-c2', 'main-chat-c2'], JSON.stringify(runs.map(run => [run.owner, run.text])));
  assert.equal(runs[0].routing.closedTarget, 'A02', 'The session that answers is told the named session is closed');
  const { mergePendingSends } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const merged = mergePendingSends([{ text: '2번에게 확인해 주세요', attachments: [], execution: { taskMode: 'direct', fast: false, goal: false, messageId: 'm' }, routing: runs[0].routing }]);
  assert.match(merged.text, /The user named session "A02", which the user closed/);
  // A new session never takes a closed session's number.
  assert.equal(controller.nextLaneId(), 'main-chat-c3');
  closed.add('main-chat-c3');
  assert.equal(controller.nextLaneId(), 'main-chat-c4');
  assert.equal(restored.setSessionClosed('chat', 'main-chat-c1', false), true, 'A closed session can be reopened');
  assert.equal(restored.sessionClosed('chat', 'main-chat-c1'), false);
});

test('closing and reopening a session are plain requests for one session', () => {
  assert.deepEqual(parseClientMessage({ type: 'session.close', agentId: 'main-chat-c1' }), { type: 'session.close', agentId: 'main-chat-c1' });
  assert.equal(parseClientMessage({ type: 'session.close', agentId: '../main' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'work.session.reopen', chatId: 'chat-1', agentId: 'main-chat-c1' }), { type: 'work.session.reopen', chatId: 'chat-1', agentId: 'main-chat-c1' });
  assert.equal(parseClientMessage({ type: 'work.session.reopen', chatId: 'chat-1' }), undefined);
});

test('a reply during an open interview is pinned to the interviewing session', async () => {
  // Human 2026-11-11: while an interview is open, the router must not choose another session for the reply.
  const observed = [];
  const events = new Proxy({ onRoute: route => observed.push({ route }) }, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3,
    semanticInference: async () => { throw Error('An interview reply must not be routed by inference'); } });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async () => { observed.push({ owner: 'main-chat' }); };
  controller.runOnLane = async (lane, item) => observed.push({ owner: lane.agentId, routing: item.routing });
  controller.lanes.push({ agentId: 'main-chat-c2', created: true, busy: false, cancelRequested: false, followUps: [] });
  void controller.send('모바일로 할게요', [], { taskMode: 'direct', sessionTarget: 'main-chat-c2', interviewTarget: true, messageId: 'interview-reply' });
  for (let wait = 0; wait < 100 && !observed.some(item => item.owner); wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(observed.find(item => item.owner)?.owner, 'main-chat-c2', JSON.stringify(observed));
});

test('the interview mark is accepted only with the session it names', () => {
  const send = execution => parseClientMessage({ type: 'chat.send', id: 'one', text: '1', attachments: [], execution: { fast: false, goal: false, ...execution } });
  assert.equal(send({ sessionTarget: 'main-chat-c2', interviewTarget: true }).execution.interviewTarget, true);
  assert.equal(send({ interviewTarget: true }), undefined);
  assert.equal(send({ sessionTarget: 'main-chat-c2', interviewTarget: false }), undefined);
});

test('shared session display count only accepts positive safe integers', () => {
  assert.deepEqual(parseClientMessage({ type: 'control.flow.sessionLimit', count: 6 }), { type: 'control.flow.sessionLimit', count: 6 });
  for (const count of [0, -1, 1.5, '6', null, Number.MAX_SAFE_INTEGER + 1]) assert.equal(parseClientMessage({ type: 'control.flow.sessionLimit', count }), undefined);
});
