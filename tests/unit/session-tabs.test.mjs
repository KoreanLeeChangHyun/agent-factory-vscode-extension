import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginOwnerCommands } from '../support/plugin-owners.mjs';
import { pluginRules } from '../support/plugin-routing.mjs';

/** The owners' fixed numbers as the owner window gives them (`sessionIdentity`, `sessionOwners`); the plugin's routing reads them. */
const numbered = numbers => ({
  sessionIdentity: agentId => { const number = Object.keys(numbers).find(key => numbers[key] === agentId); return number ? { number } : undefined; },
  sessionOwners: () => Object.entries(numbers).map(([number, agentId]) => ({ agentId, number })) });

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
    router: pluginRules({ answer: () => { throw Error('A session tab message must not be routed by inference'); } }) });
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
    router: pluginRules({ answer: () => { throw Error('A new-session tab message must not be routed by inference'); } }) });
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

// The rule is the plugin's since unit E8 (`rules.addressed_number`, unit P14); the cases stay the same.
const { addressedNumbers } = await import('../support/plugin-routing.mjs');
const addressedSessionNumber = text => addressedNumbers([text])[0];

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
    ...numbered({ A01: 'main-chat', A04: 'main-chat-c3' }),
    router: pluginRules({ answer: () => { throw Error('A message addressed by number must not be routed by inference'); } }) });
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
    router: pluginRules({ answer: () => { throw Error('A session tab message must not be routed by inference'); } }) });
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

test('the owners room has no announcements: the Human speaks there with a "@전체" mention', async () => {
  // Human 2026-11-16 ("공지는 필요 없고 전체 멘션이 필요한거라"): the standing announcement is gone; saved ones stay unread.
  assert.deepEqual(parseClientMessage({ type: 'owners.room.request' }), { type: 'owners.room.request' });
  assert.equal(parseClientMessage({ type: 'owners.notice.add', text: '오늘은 chat.js를 건드리지 마세요' }), undefined);
  assert.equal(parseClientMessage({ type: 'owners.notice.remove', id: 'notice-0b1e7d2c-8f3a-4c51-9d6e-2a7f4b8c1e90' }), undefined);
  const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');
  const saved = [{ id: 'notice-0b1e7d2c-8f3a-4c51-9d6e-2a7f4b8c1e90', text: '오늘은 chat.js를 건드리지 마세요', createdAt: '2026-11-10T05:20:00.000Z' }];
  const store = new MessageFlowStore([{ chatId: 'chat', title: '지휘자', sessionRole: 'conductor', routes: [], outputs: [], notices: saved }]);
  assert.equal(typeof store.addNotice, 'undefined');
  assert.equal(typeof store.notices, 'undefined');
  assert.deepEqual(new MessageFlowStore(JSON.parse(JSON.stringify(store.snapshot()))).snapshot()[0].notices, saved, 'A saved announcement is kept in the record, never deleted');
  const { sessionIdentityGuidance } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const guidance = sessionIdentityGuidance({ number: 'A02', notices: saved, owners: [{ agentId: 'main-chat', number: 'A01' }] });
  assert.doesNotMatch(guidance, /announcement|chat\.js를 건드리지/, 'No announcement is sent with an owner message');
  assert.match(guidance, /"@전체" is the user's one-time mention of every open owner, not yours/);
});

test('a "@전체" copy names its own session; its group needs two owners', async () => {
  const send = execution => parseClientMessage({ type: 'chat.send', id: 'one', text: '@전체 진행 상태 보고', attachments: [], execution: { fast: false, goal: false, ...execution } });
  assert.deepEqual(send({ sessionTarget: 'main-chat', mentionGroup: ['A01', 'A02'], everyone: true }).execution, { sessionTarget: 'main-chat', mentionGroup: ['A01', 'A02'], everyone: true, fast: false, goal: false });
  assert.equal(send({ sessionTarget: 'main-chat', everyone: true }).execution.everyone, true, 'A chat with one open owner sends one copy without a group');
  assert.equal(send({ everyone: true }), undefined, 'Every copy names its session');
  assert.equal(send({ sessionTarget: 'main-chat', everyone: 'yes' }), undefined);
  const { mergePendingSends } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const routed = execution => mergePendingSends([{ text: '@전체 진행 상태 보고', attachments: [], execution: { taskMode: 'direct', sessionTarget: 'main-chat', ...execution }, routing: { agentId: 'main-chat' } }]).text;
  assert.match(routed({ mentionGroup: ['A01', 'A02', 'A03'], everyone: true }), /mentioned every open owner of this conductor chat \(A01, A02, A03\) with "@전체"/);
  assert.match(routed({ mentionGroup: ['A01', 'A02', 'A03'], everyone: true }), /messages post --room owners/);
  assert.match(routed({ everyone: true }), /you are the only open owner, so answer the user here once/);
  assert.doesNotMatch(routed({}), /mentioned every open owner|only open owner/);
});

// Human request 2026-11-09 (message 9cc70399): each owner session may run on its own model.
test('an owner session runs on the model chosen for it, not the composer model', async () => {
  const observed = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const chosen = { 'main-chat-c2': { model: 'claude-opus-5-5', reasoningEffort: 'high' } };
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3, sessionModel: agentId => chosen[agentId],
    router: pluginRules({ answer: () => { throw Error('A session tab message must not be routed by inference'); } }) });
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

// Human 2026-11-18 (messages fa92db87 and f5f79959): the owner window sets one owner's model. That owner's next query runs
// on it; another owner keeps the composer's model. The runtime's submission is the run's recorded model.
test('an owner\'s chosen model reaches the runtime for that owner only; another owner runs the composer model', async () => {
  const submitted = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const capture = (agentId, request, execution) => { submitted.push({ agentId, model: execution.model, reasoningEffort: execution.reasoningEffort }); return new Promise(() => {}); };
  const runtime = new Proxy({ submit: capture, send: capture }, { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const chosen = { 'main-chat-c2': { model: 'claude-opus-5-5', reasoningEffort: 'high' } };
  const numbers = { A03: 'main-chat-c2', A04: 'main-chat-c3' };
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 5, conductorChat: true,
    ...numbered(numbers), sessionModel: agentId => chosen[agentId],
    router: pluginRules({ answer: () => { throw Error('These messages are assigned without inference'); } }) });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async () => { submitted.push({ agentId: 'main-chat' }); };
  const send = text => void controller.send(text, [], { taskMode: 'direct', messageId: text, model: 'claude-sonnet-5-5', reasoningEffort: 'low' });
  send('3번에 모델 확인');
  send('4번에 모델 확인');
  for (let wait = 0; wait < 200 && submitted.length < 2; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(submitted.sort((a, b) => a.agentId.localeCompare(b.agentId)), [
    { agentId: 'main-chat-c2', model: 'claude-opus-5-5', reasoningEffort: 'high' },
    { agentId: 'main-chat-c3', model: 'claude-sonnet-5-5', reasoningEffort: 'low' }
  ]);
});

// Human 2026-11-18 (message 85bae0d8): each owner also chooses the models of the helpers it starts. Owner A's request carries
// its own work/workLight models in the delegated settings (the execution and the guidance Main reads); owner B keeps the chat's.
test('an owner\'s helper models replace the delegated work settings in that owner\'s request only', async () => {
  const submitted = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const capture = (agentId, request, execution) => { submitted.push({ agentId, request, agentModels: execution.agentModels, model: execution.model }); return new Promise(() => {}); };
  const runtime = new Proxy({ submit: capture, send: capture }, { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const chosen = { 'main-chat-c2': { helpers: { work: { model: 'claude-sonnet-5-5', reasoningEffort: 'high' }, workLight: { model: 'gpt-6-luna' } } } };
  const numbers = { A03: 'main-chat-c2', A04: 'main-chat-c3' };
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 5, conductorChat: true,
    ...numbered(numbers), sessionModel: agentId => chosen[agentId],
    router: pluginRules({ answer: () => { throw Error('These messages are assigned without inference'); } }) });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async () => { submitted.push({ agentId: 'main-chat' }); };
  const chatModels = { work: { model: 'gpt-6-astra', reasoningEffort: 'medium', fast: true, candidates: [{ model: 'gpt-6-astra' }, { model: 'claude-opus-5-5' }], selection: 'conductor' },
    workLight: { model: 'gpt-6-astra', reasoningEffort: 'low' }, explore: { model: 'claude-haiku-5-5' } };
  const send = text => void controller.send(text, [], { taskMode: 'orchestrate', messageId: text, model: 'claude-sonnet-5-5', agentModels: structuredClone(chatModels) });
  send('3번에 보조자 확인');
  send('4번에 보조자 확인');
  for (let wait = 0; wait < 200 && submitted.length < 2; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  const byOwner = Object.fromEntries(submitted.map(run => [run.agentId, run]));
  assert.deepEqual(byOwner['main-chat-c2'].agentModels, {
    work: { model: 'claude-sonnet-5-5', reasoningEffort: 'high' },
    workLight: { model: 'gpt-6-luna', reasoningEffort: 'low' },
    explore: { model: 'claude-haiku-5-5' } }, 'A\'s helpers use A\'s models; the other helper kinds keep the chat settings');
  assert.match(byOwner['main-chat-c2'].request, /\[Delegated agent model settings for this request\]\n\{"work":\{"model":"claude-sonnet-5-5","reasoningEffort":"high"\},"workLight":\{"model":"gpt-6-luna","reasoningEffort":"low"\}/);
  assert.deepEqual(byOwner['main-chat-c3'].agentModels, chatModels, 'B keeps the chat\'s delegated settings');
  assert.match(byOwner['main-chat-c3'].request, /"work":\{"model":"gpt-6-astra","reasoningEffort":"medium","fast":true/);
  assert.equal(byOwner['main-chat-c2'].model, 'claude-sonnet-5-5', 'An owner without its own model keeps the composer model');
});

test('the chat\'s first owner session also sends its own helper models', async () => {
  const submitted = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const capture = (agentId, request, execution) => { submitted.push({ agentId, request, agentModels: execution.agentModels }); return new Promise(() => {}); };
  const runtime = new Proxy({ submit: capture, send: capture }, { get: (target, name) => name === 'then' ? undefined : target[name] ?? (async () => undefined) });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 1,
    sessionModel: agentId => agentId === 'main-chat' ? { helpers: { workLight: { model: 'claude-haiku-5-5', reasoningEffort: 'low' } } } : undefined });
  controller.restoreTopics = async () => {};
  void controller.send('첫 담당자 보조자 확인', [], { taskMode: 'direct', messageId: 'primary-helper', model: 'claude-sonnet-5-5',
    agentModels: { work: { model: 'gpt-6-astra' }, workLight: { model: 'gpt-6-luna', reasoningEffort: 'medium' } } });
  for (let wait = 0; wait < 200 && !submitted.length; wait++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(submitted[0]?.agentId, 'main-chat', JSON.stringify(submitted));
  assert.deepEqual(submitted[0].agentModels, { work: { model: 'gpt-6-astra' }, workLight: { model: 'claude-haiku-5-5', reasoningEffort: 'low' } });
  assert.match(submitted[0].request, /"workLight":\{"model":"claude-haiku-5-5","reasoningEffort":"low"\}/);
});

test('an owner model whose session moved to another provider falls back to the composer model and is let go', () => {
  const reset = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3,
    sessionModel: () => ({ model: 'claude-opus-5-5', reasoningEffort: 'high' }), sessionModelReset: agentId => reset.push(agentId) });
  assert.equal(controller.withSessionModel('main-chat-c2', { model: 'gpt-6-astra' }).model, 'claude-opus-5-5', 'A session on an unknown provider takes the choice');
  controller.sessionProviders.set('main-chat-c2', 'codex');
  assert.deepEqual(controller.withSessionModel('main-chat-c2', { model: 'gpt-6-astra', reasoningEffort: 'low' }), { model: 'gpt-6-astra', reasoningEffort: 'low' });
  assert.deepEqual(reset, ['main-chat-c2']);
  // A chat that can move its sessions between providers moves the session back to the chosen model's provider instead.
  const moving = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 3, migrateSession: async () => {},
    sessionModel: () => ({ model: 'claude-opus-5-5' }), sessionModelReset: () => reset.push('moving') });
  moving.sessionProviders.set('main-chat-c2', 'codex');
  assert.equal(moving.withSessionModel('main-chat-c2', { model: 'gpt-6-astra' }).model, 'claude-opus-5-5');
  assert.deepEqual(reset, ['main-chat-c2']);
});

test('an owner\'s chosen model survives reopening the chat; the owner window\'s request is validated', async () => {
  const { restoreChatState } = await importTypeScript('src/modules/chat/chat-state.ts');
  const saved = restoreChatState({ agentSettingsVersion: 1, panelId: 'chat-1', title: '지휘자', agentId: 'main-chat', model: 'claude-sonnet-5-5',
    sessionModels: { 'main-chat-c2': { model: 'claude-opus-5-5', reasoningEffort: 'high' }, 'main-chat-c3': { model: 'claude-haiku-5-5' } } });
  const reopened = restoreChatState(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened.sessionModels, { 'main-chat-c2': { model: 'claude-opus-5-5', reasoningEffort: 'high' }, 'main-chat-c3': { model: 'claude-haiku-5-5' } });
  assert.equal(reopened.model, 'claude-sonnet-5-5', 'The composer model stays the chat default');
  const helpers = restoreChatState(JSON.parse(JSON.stringify({ ...saved, sessionModels: { 'main-chat-c2': { helpers: { work: { model: 'claude-sonnet-5-5', reasoningEffort: 'high' },
    workLight: { model: 'gpt-6-luna', reasoningEffort: 'bad' }, explore: { model: 'claude-haiku-5-5' } } }, 'main-chat-c3': { helpers: { work: { model: '' } } } } })));
  assert.deepEqual(helpers.sessionModels, { 'main-chat-c2': { helpers: { work: { model: 'claude-sonnet-5-5', reasoningEffort: 'high' }, workLight: { model: 'gpt-6-luna' } } } },
    'Helper models survive reopening; only the Development and Fix helpers are kept');
  assert.deepEqual(parseClientMessage({ type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', role: 'work', model: 'claude-sonnet-5-5' }),
    { type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', role: 'work', model: 'claude-sonnet-5-5' });
  assert.deepEqual(parseClientMessage({ type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', role: 'workLight' }),
    { type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', role: 'workLight' });
  assert.equal(parseClientMessage({ type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', role: 'explore', model: 'claude-haiku-5-5' }), undefined);
  assert.deepEqual(parseClientMessage({ type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', model: 'claude-opus-5-5', reasoningEffort: 'high' }),
    { type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', model: 'claude-opus-5-5', reasoningEffort: 'high' });
  assert.deepEqual(parseClientMessage({ type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2' }),
    { type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2' }, 'Without a model the owner returns to the default');
  assert.equal(parseClientMessage({ type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', model: 'x y' }), undefined);
  assert.equal(parseClientMessage({ type: 'work.session.model', chatId: 'chat-1', agentId: 'main-chat-c2', model: 'claude-opus-5-5', reasoningEffort: 'huge' }), undefined);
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
    ...numbered(numbers), sessionWorkIsolation: agentId => own[agentId],
    router: pluginRules({ answer: () => { throw Error('These messages are assigned without inference'); } }) });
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
    ...numbered(numbers),
    router: pluginRules({ answer: () => { throw Error('A message addressed by number must not be routed by inference'); } }) });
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

test('a closed owner session takes no message, keeps its number and can be reopened', async t => {
  // Human 2026-11-10, message 79079e3b: closing a session removes it from distribution and the tabs, keeping its records.
  // Since unit E9 the plugin's owner set (`messages.py owner-close|owner-open`) decides; the window shows its record.
  const plugin = pluginOwnerCommands(); t.after(() => plugin.dispose());
  const { ShownOwnerSet, pluginOwnerSet } = await importTypeScript('src/modules/owners/index.ts');
  const store = new ShownOwnerSet(pluginOwnerSet(plugin.command));
  for (const agentId of ['main-chat', 'main-chat-c1', 'main-chat-c2']) await store.number('main-chat', agentId);
  const refused = async (agentId, closed) => store.close('main-chat', agentId, closed).then(() => '', error => error.code);
  assert.equal(await refused('main-chat', true), 'owner_primary', 'The chat\'s first session stays open');
  assert.equal(await refused('main-chat-c9', true), 'owner_unknown', 'Only a numbered session of the chat can close');
  assert.equal(await refused('main-chat-c1', true), '');
  assert.equal(store.owner('main-chat-c1').closed, true);
  assert.equal(await refused('main-chat-c1', true), 'owner_closed', 'Closing twice changes nothing');
  const restored = new ShownOwnerSet(pluginOwnerSet(plugin.command));
  await restored.refresh();
  assert.equal(restored.owner('main-chat-c1').closed, true, 'A closed session stays closed after a restart');
  assert.equal(restored.owner('main-chat-c1').number, 'A02', 'It keeps its number');

  const runs = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const closed = new Set(['main-chat-c1']);
  const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4, conductorChat: true,
    ...numbered({ A01: 'main-chat', A02: 'main-chat-c1', A03: 'main-chat-c2' }),
    sessionClosed: agentId => closed.has(agentId),
    sessionLabel: agentId => ({ 'main-chat-c1': 'A02', 'main-chat-c2': 'A03' })[agentId],
    router: pluginRules({ answer: (message, state) => {
      assert.equal(state.owners.find(owner => owner.agentId === 'main-chat-c1').closed, true, 'The plugin learns the session is closed');
      return { agentId: 'main-chat-c2', reason: 'open', newSession: false, continuation: true, unmatchedTarget: '' };
    } }) });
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
  await restored.close('main-chat', 'main-chat-c1', false);
  assert.equal(restored.owner('main-chat-c1').closed, false, 'A closed session can be reopened');
});

test('"+" numbers a new owner session at once; its first message creates that session', async t => {
  // Human 2026-11-13, message b2566df0: "+" gives the next number immediately, before any message. Since unit E9 the
  // plugin's owner set numbers it (`messages.py owner-add`); a number is never given twice.
  const plugin = pluginOwnerCommands({ started: ['main-chat', 'main-chat-c1'] }); t.after(() => plugin.dispose());
  const { ShownOwnerSet, pluginOwnerSet } = await importTypeScript('src/modules/owners/index.ts');
  const store = new ShownOwnerSet(pluginOwnerSet(plugin.command));
  assert.equal(await store.number('main-chat', 'main-chat'), 'A01');
  assert.equal(await store.number('main-chat', 'main-chat-c1'), 'A02');
  const calls = [];
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async (...args) => { calls.push([name, args[0]]); return { runId: 'run-1' }; } });
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const options = { maxSessions: 4, conductorChat: true,
    sessionIdentity: agentId => store.owner(agentId)?.number ? { number: store.owner(agentId).number } : undefined,
    sessionStarted: agentId => store.owner(agentId)?.started === true };
  const controller = new ChatSessionController(runtime, events, 'main-chat', options);
  const added = controller.addSession();
  assert.equal(added, 'main-chat-c2', 'A numbered session that has no lane yet keeps its identity');
  assert.equal(await store.number('main-chat', added), 'A03');
  assert.equal(await store.number('main-chat', added), 'A03', 'Adding again keeps the number');
  assert.equal(store.owner(added).started, false);
  const restored = new ShownOwnerSet(pluginOwnerSet(plugin.command));
  await restored.refresh();
  assert.equal(restored.owner(added).number, 'A03', 'The number survives a restart');
  assert.equal(controller.addSession(), 'main-chat-c3', 'The next "+" takes the next session');
  assert.equal(new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4 }).addSession(), undefined, 'Only a conductor chat adds sessions');
  // After a restart the controller knows no lane for it; the added session still starts with its first message.
  const restarted = new ChatSessionController(runtime, events, 'main-chat', options);
  assert.equal(restarted.deliveryLane(added).created, false, 'A session added with "+" and never run is created by its first message');
  assert.equal(restarted.deliveryLane('main-chat-c1').created, true, 'A session that already ran is continued');
});

test('at the owner-session count the router adds no session and gives the message to an open one', async () => {
  // Human 2026-11-14, message fe40fb3e: with every owner session open, the distributor still made a new chat.
  for (const full of [true, false]) {
    const runs = [];
    const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
    const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
    const controller = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 4, conductorChat: true, sessionsFull: () => full,
      sessionLabel: agentId => ({ 'main-chat': 'A01', 'main-chat-c1': 'A02' })[agentId],
      router: pluginRules({ answer: { agentId: null, reason: 'new topic', newSession: true, continuation: false, unmatchedTarget: '' } }) });
    controller.restoreTopics = async () => {};
    controller.busy = true;
    controller.lanes.push({ agentId: 'main-chat-c1', created: true, busy: false, cancelRequested: false, followUps: [] });
    controller.sendAndDrainQueue = async () => { runs.push('main-chat'); };
    controller.runOnLane = async lane => { runs.push(lane.agentId); };
    void controller.send('새 주제 시작', [], { taskMode: 'direct', messageId: 'full-' + full });
    for (let wait = 0; wait < 100 && !runs.length; wait++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(runs, [full ? 'main-chat-c1' : 'main-chat-c2'], full ? 'The idle open session takes it' : 'Below the count a new session starts');
    assert.equal(controller.lanes.some(lane => lane.agentId === 'main-chat-c2'), !full);
  }
});

test('adding a session is a plain request', () => {
  assert.deepEqual(parseClientMessage({ type: 'session.add', agentId: 'main-chat-c1' }), { type: 'session.add' });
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
    router: pluginRules({ answer: () => { throw Error('An interview reply must not be routed by inference'); } }) });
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

test('a conductor chat owner starts its message while other owners work, whatever the concurrent-session setting', async () => {
  // Human report 2026-11-13 (messages ef85fbf7, b67c8cf8): with the default of 2 concurrent sessions, "@A02 진행 상황
  // 보고좀" waited 2 minutes behind A03 and A04 although A02 was idle; "그러한 제한은 필요 없음".
  const runs = [];
  const events = new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
  const runtime = new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined });
  const numbers = { A01: 'main-chat', A02: 'main-chat-c1', A03: 'main-chat-c2', A04: 'main-chat-c3' };
  const options = { conductorChat: true, ...numbered(numbers),
    router: pluginRules({ answer: () => { throw Error('A message addressed by number must not be routed by inference'); } }) };
  for (const maxSessions of [1, 2]) {
    runs.length = 0;
    const controller = new ChatSessionController(runtime, events, 'main-chat', { ...options, maxSessions });
    controller.restoreTopics = async () => {};
    controller.runOnLane = async (lane, item) => { lane.busy = true; runs.push({ owner: lane.agentId, text: item.text }); await new Promise(() => {}); };
    for (const text of ['4번에 작업', '3번에 작업', '2번에 진행 상황 보고']) void controller.send(text, [], { taskMode: 'direct', messageId: text + maxSessions });
    for (let wait = 0; wait < 200 && runs.length < 3; wait++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(runs.map(run => run.owner).sort(), ['main-chat-c1', 'main-chat-c2', 'main-chat-c3'], `maxSessions ${maxSessions}: ${JSON.stringify(runs)}`);
  }
  // An ordinary chat keeps its setting: with 1 session a second independent message waits for the first.
  const plain = new ChatSessionController(runtime, events, 'main-chat', { maxSessions: 1 });
  assert.equal(plain.sessionLimit, 1);
});
