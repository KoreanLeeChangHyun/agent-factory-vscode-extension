import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';

// A session moves between single and owner (사용자님 2026-12-05, messages 54b69f92 and 27b4de82: "담당자는 지휘자에게 통제 받는
// 단독자"). The plugin records the move (`conductor_queue.py owner-detach|owner-join`, plugin tests OwnerTransitionTests);
// these cases pin what the extension does with it: the CLI call, which chat a session belongs to, where the owner window
// draws its queries, the host's detach and join, and the single chat's join button.
const conductor = await importTypeScript('src/modules/conductor/index.ts');
const owners = await importTypeScript('src/modules/owners/index.ts');
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { localize } = await importTypeScript('src/common/localization.ts');

const OWNERS = [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }, { agentId: 'main-chat-c2', number: 'A03' }];
const view = (chat = {}) => ({ owners: { limit: { count: 5, recorded: true }, open: 3, shown: [], hidden: [], actions: { canAddOwner: { allowed: true } },
  chats: [{ room: 'owners-main-chat', primary: 'main-chat', owners: [], target: null, ...chat }] } });

test('the plugin router moves a session through conductor_queue.py owner-detach and owner-join and keeps a refusal code', async () => {
  const calls = [];
  const answers = [
    { exitCode: 0, stdout: JSON.stringify({ kind: 'owner-transition', transition: 'detach', number: 'A02', targetCleared: true }), stderr: '' },
    { exitCode: 0, stdout: JSON.stringify({ kind: 'owner-transition', transition: 'join', number: 'A04' }), stderr: '' },
    { exitCode: 2, stdout: JSON.stringify({ kind: 'error', error: { code: 'owner_busy', message: 'working' } }), stderr: '' }
  ];
  const router = conductor.pluginRouter(async args => { calls.push(args); return answers.shift(); });
  assert.deepEqual(await router.move('detach', 'main-chat', 'main-chat-c1'), { number: 'A02', targetCleared: true });
  assert.deepEqual(calls[0], ['owner-detach', '--agent', 'main-chat', '--session', 'main-chat-c1', '--actor', 'human']);
  assert.deepEqual(await router.move('join', 'main-chat', 'main-solo'), { number: 'A04' });
  assert.deepEqual(calls[1], ['owner-join', '--agent', 'main-chat', '--session', 'main-solo', '--actor', 'human']);
  await assert.rejects(router.move('join', 'main-chat', 'main-solo'), error => error instanceof conductor.RoutingRefusal && error.code === 'owner_busy');
});

test('a moved session belongs to the chat the plugin records: a detached owner is a single, a joined single an owner', () => {
  assert.equal(conductor.internalSessionPrimary('main-chat-c1'), 'main-chat');
  assert.equal(conductor.isInternalMainSession('main-chat-c1', new Set(['main-chat'])), true);
  conductor.recordMovedSessions('/p', [{ primary: 'main-chat', joined: ['main-solo'], detached: ['main-chat-c1'] }]);
  try {
    assert.equal(conductor.internalSessionPrimary('main-chat-c1'), undefined, 'its own chat now');
    assert.equal(conductor.isInternalMainSession('main-chat-c1', new Set(['main-chat'])), false, 'listed as a chat of its own');
    assert.equal(conductor.internalSessionPrimary('main-solo'), 'main-chat');
    assert.equal(conductor.isInternalMainSession('main-solo'), true, 'no longer listed as a chat');
    assert.deepEqual(conductor.joinedSessions('main-chat'), ['main-solo']);
    assert.equal(conductor.internalSessionPrimary('main-chat-c2'), 'main-chat', 'the other owners stay');
  } finally {
    conductor.recordMovedSessions('/p', []);
  }
  assert.equal(conductor.internalSessionPrimary('main-solo'), undefined);
});

test('the owner set carries each chat\'s joined and detached sessions', () => {
  const read = owners.readOwnerSetView(view({ joined: ['main-solo'], detached: ['main-chat-c1'] }));
  assert.deepEqual([read.chats[0].joined, read.chats[0].detached], [['main-solo'], ['main-chat-c1']]);
  assert.equal(owners.readOwnerSetView(view()).chats[0].joined, undefined);
});

/** A project's owner set read from a plugin port answering `view`, as the window holds it. */
async function projectOwners(answer, chats = []) {
  const changed = [];
  const project = new owners.ProjectOwners({ chats: () => chats, kept: () => undefined, changed: root => changed.push(root),
    unavailable: () => new Error('unavailable'), warn() {} });
  project.setPort(async () => ({ read: async () => owners.readOwnerSetView(answer()), add: async () => 'A09', close: async () => {}, label: async () => {},
    limit: async () => {}, numbers: async () => {} }));
  await project.refresh('/p');
  return { project, changed };
}

test('the owner window draws a moved session\'s queries under the chat it belongs to now, in time order', async () => {
  const route = (agentId, messageId, at) => ({ agentId, messageId, request: messageId, observedAt: at });
  const output = (agentId, runId, at) => ({ id: 'o-' + runId, observedAt: at, runs: [{ agentId, runId }] });
  const conductorChat = { chatId: 'panel-c', title: '지휘자', sessionRole: 'conductor', routes: [route('main-chat', 'q1', '2026-12-05T01:00:00Z'),
    route('main-chat-c1', 'q2', '2026-12-05T02:00:00Z')], outputs: [output('main-chat', 'r1', '2026-12-05T01:01:00Z'), output('main-chat-c1', 'r2', '2026-12-05T02:01:00Z')] };
  const soloChat = { chatId: 'panel-s', title: '단독', sessionRole: 'soloist', routes: [route('main-solo', 's1', '2026-12-05T01:30:00Z')],
    outputs: [output('main-solo', 'rs', '2026-12-05T01:31:00Z')] };
  const detachedChat = { chatId: 'panel-d', title: 'A02', sessionRole: 'soloist', routes: [], outputs: [] };
  let moved = {};
  const { project } = await projectOwners(() => view(moved), [conductorChat, soloChat]);
  assert.deepEqual(project.regroup([conductorChat, soloChat]), [conductorChat, soloChat], 'nothing moved: the records as they are');
  moved = { joined: ['main-solo'], detached: ['main-chat-c1'] };
  await project.refresh('/p');
  const [shownConductor, shownSolo, shownDetached] = project.regroup([conductorChat, soloChat, { ...detachedChat, routes: [route('main-chat-c1', 'd1', '2026-12-05T03:00:00Z')] }]);
  // The joined single's earlier question shows under the conductor chat, between the chat's own, by time.
  assert.deepEqual(shownConductor.routes.map(item => item.messageId), ['q1', 's1']);
  assert.deepEqual(shownConductor.outputs.map(item => item.runs[0].runId), ['r1', 'rs']);
  assert.deepEqual([shownSolo.routes, shownSolo.outputs], [[], []]);
  // The detached owner's question shows in its single chat, no longer under the owners.
  assert.deepEqual(shownDetached.routes.map(item => item.messageId), ['q2', 'd1']);
  assert.deepEqual(shownDetached.outputs.map(item => item.runs[0].runId), ['r2']);
  assert.equal(owners.chatPrimary(shownDetached), 'main-chat-c1', 'a detached owner is the first session of its own chat');
  assert.equal(owners.chatPrimary({ ...conductorChat, sessionNumbers: { 'main-chat-c1': 'A02', 'main-chat': 'A01' } }), 'main-chat');
  // Without a single chat of its own yet, the detached owner's queries simply leave the owners.
  const [alone] = project.regroup([conductorChat]);
  assert.deepEqual(alone.routes.map(item => item.messageId), ['q1']);
  moved = {};
  await project.refresh('/p');
});

function actions({ running = false, queued = 0, move, conductorPanels = 1, picked } = {}) {
  const posts = [], opened = [], closed = [], restored = [], refreshed = [], picks = [], moves = [];
  const controller = (agentId) => ({ sessionRunning: id => running === true ? id === agentId : running === id, queueLength: queued,
    moveSession: async (transition, session) => { moves.push([agentId, transition, session]); return move ? move(transition, session) : { number: transition === 'join' ? 'A04' : 'A02' }; } });
  const conductorPanel = (index) => ({ state: { projectRoot: '/p', panelId: 'panel-c' + index, agentId: 'main-chat' + (index ? '-x' + index : ''), title: '지휘자' + index,
    sessionModels: { 'main-chat-c1': { model: 'opus-5.5', reasoningEffort: 'high' } } }, controller: controller('main-chat' + (index ? '-x' + index : '')) });
  const conductors = Array.from({ length: conductorPanels }, (_, index) => conductorPanel(index));
  const single = { state: { projectRoot: '/p', panelId: 'panel-s', agentId: 'main-solo', title: '단독', model: 'gpt-6', reasoning: 'medium' }, controller: controller('main-solo') };
  const center = { sessionIdentities: () => OWNERS, sessionDisplay: () => ({ count: 5, agentIds: OWNERS.map(owner => owner.agentId), canAdd: true }),
    sessionTarget: () => undefined, refreshOwners: async root => { refreshed.push(root); }, ownersChanged() {} };
  const port = { panels: () => [...conductors, single], conductor: state => state.panelId.startsWith('panel-c'), center: () => center, removed: () => false,
    deleting: () => false, savedAgents: () => [], binding: state => state, ensureController: async () => {}, remember: async () => {}, reveal() {},
    post: async (panel, message) => { posts.push([panel.state.panelId, message]); },
    pick: async (placeholder, items) => { picks.push([placeholder, items.map(item => item.label)]); return picked ? items.find(item => item.label === picked)?.value : undefined; },
    openSingle: async (...args) => { opened.push(args); }, restoreHistory: async panel => { restored.push(panel.state.panelId); },
    sessionRuns: async () => ['run-2', 'run-1'], closePanel: panel => closed.push(panel.state.panelId) };
  return { actions: new owners.OwnerSessionActions(port), conductors, single, posts, opened, closed, restored, refreshed, picks, moves };
}

test('detaching an owner moves it through the plugin, drops its runs from the chat and opens its single chat on its model', async () => {
  const flow = actions();
  await flow.actions.windowRequest('/p', { type: 'work.session.detach', chatId: 'panel-c0', agentId: 'main-chat-c1' });
  assert.deepEqual(flow.moves, [['main-chat', 'detach', 'main-chat-c1']]);
  assert.deepEqual(flow.refreshed, ['/p']);
  assert.deepEqual(flow.posts.find(([, message]) => message.type === 'timeline.forget'),
    ['panel-c0', { type: 'timeline.forget', agentId: 'main-chat-c1', runIds: ['run-2', 'run-1'] }]);
  assert.deepEqual(flow.opened, [['/p', 'main-chat-c1', 'A02', { model: 'opus-5.5', reasoningEffort: 'high' }]]);
  assert.ok(flow.posts.some(([, message]) => message.type === 'chat.sessions'), 'the chat shows its sessions again');
});

test('a working owner, the chat\'s first session and a plugin refusal do not detach, with a short reason', async () => {
  const working = actions({ running: 'main-chat-c1' });
  await assert.rejects(working.actions.windowRequest('/p', { type: 'work.session.detach', chatId: 'panel-c0', agentId: 'main-chat-c1' }),
    { message: localize('ownerMove.busy', 'A02') });
  assert.deepEqual([working.moves, working.opened], [[], []]);
  await assert.rejects(working.actions.windowRequest('/p', { type: 'work.session.detach', chatId: 'panel-c0', agentId: 'main-chat' }),
    { message: localize('ownerMove.unavailable') });
  const refused = actions({ move: () => { throw new conductor.RoutingRefusal('owner_busy', 'waiting inputs'); } });
  await assert.rejects(refused.actions.windowRequest('/p', { type: 'work.session.detach', chatId: 'panel-c0', agentId: 'main-chat-c2' }),
    error => error.code === 'owner_busy' && error.message === localize('ownerMove.busy', 'A03'));
  assert.deepEqual([refused.opened, refused.posts.filter(([, message]) => message.type === 'timeline.forget')], [[], []]);
});

test('a single joins the one open conductor chat, keeps its model there and its chat closes', async () => {
  const flow = actions();
  assert.ok(flow.actions.handles({ type: 'session.join' }));
  await flow.actions.handle(flow.single, { type: 'session.join' });
  assert.deepEqual(flow.moves, [['main-chat', 'join', 'main-solo']]);
  assert.deepEqual(flow.picks, [], 'one conductor chat: no choice to make');
  assert.deepEqual(flow.conductors[0].state.sessionModels['main-solo'], { model: 'gpt-6', reasoningEffort: 'medium' });
  assert.deepEqual(flow.posts.find(([, message]) => message.type === 'session.join.result'), ['panel-s', { type: 'session.join.result', joined: true }]);
  assert.deepEqual([flow.closed, flow.restored], [['panel-s'], ['panel-c0']]);
  assert.ok(flow.posts.some(([panel, message]) => panel === 'panel-c0' && message.type === 'host.notice' && message.text === localize('ownerMove.joined', 'A04')));
});

test('with several conductor chats the Human picks one; a dismissed choice, a busy single or none open joins nothing', async () => {
  const flow = actions({ conductorPanels: 2, picked: '지휘자1' });
  await flow.actions.handle(flow.single, { type: 'session.join' });
  assert.deepEqual(flow.picks, [[localize('ownerMove.pick'), ['지휘자0', '지휘자1']]]);
  assert.deepEqual(flow.moves, [['main-chat-x1', 'join', 'main-solo']]);
  const dismissed = actions({ conductorPanels: 2 });
  await dismissed.actions.handle(dismissed.single, { type: 'session.join' });
  assert.deepEqual([dismissed.moves, dismissed.closed], [[], []]);
  assert.deepEqual(dismissed.posts.at(-1), ['panel-s', { type: 'session.join.result', joined: false }]);
  const busy = actions({ queued: 1 });
  await assert.rejects(busy.actions.handle(busy.single, { type: 'session.join' }), { message: localize('ownerMove.busy', '단독') });
  assert.deepEqual(busy.posts.at(-1), ['panel-s', { type: 'session.join.result', joined: false, error: localize('ownerMove.busy', '단독') }]);
  const none = actions({ conductorPanels: 0 });
  await assert.rejects(none.actions.handle(none.single, { type: 'session.join' }), { message: localize('ownerMove.noConductor') });
  assert.deepEqual(none.closed, []);
});

test('a controller lets go of a detached owner\'s lane and takes a joined single\'s', async () => {
  const calls = [];
  const router = { move: async (transition, primary, session) => { calls.push([transition, primary, session]); return { number: 'A04' }; } };
  const controller = new ChatSessionController(new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined }),
    new Proxy({}, { get: () => () => {} }), 'main-chat', { maxSessions: 4, conductorChat: true, router, chatId: 'panel-c' });
  controller.lanes.push({ agentId: 'main-chat-c1', created: true, busy: false, cancelRequested: false, followUps: [] });
  controller.topics.set('main-chat-c1', [{ role: 'user', text: '질의' }]);
  await controller.moveSession('detach', 'main-chat-c1');
  assert.deepEqual([controller.lanes.map(lane => lane.agentId), controller.topics.has('main-chat-c1')], [[], false]);
  await controller.moveSession('join', 'main-solo');
  assert.deepEqual(controller.lanes.map(lane => lane.agentId), ['main-solo']);
  assert.deepEqual(calls, [['detach', 'main-chat', 'main-chat-c1'], ['join', 'main-chat', 'main-solo']]);
  const single = new ChatSessionController(new Proxy({}, { get: (target, name) => name === 'then' ? undefined : async () => undefined }),
    new Proxy({}, { get: () => () => {} }), 'main-solo', { router });
  await assert.rejects(single.moveSession('join', 'main-x'), error => error.code === 'owner_unavailable');
});

test('a single chat with a session shows the join button beside its one-to-one button; a conductor chat does not', async () => {
  const context = { globalThis: undefined, setTimeout: callback => callback(), listeners: [] };
  context.globalThis = context;
  context.addEventListener = (type, listener) => context.listeners.push(listener);
  const element = tag => ({ tag, children: [], attributes: {}, hidden: false, disabled: false, listeners: {},
    append(...items) { this.children.push(...items); }, setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, listener) { this.listeners[type] = listener; } });
  context.document = { createElement: element, createElementNS: (space, tag) => element(tag) };
  runInNewContext(await readFile(new URL('../../static/js/chat/owners/join-chat.js', import.meta.url), 'utf8'), context);
  const sent = [], placed = [];
  const state = { role: 'main', conductorChat: false };
  const anchor = { after: item => placed.push(item) };
  const join = context.AgentFactoryChat.joinChat({ state, t: key => key, vscode: { postMessage: message => sent.push(message) }, anchor });
  const [button] = placed;
  assert.equal(button.hidden, true, 'no session yet');
  state.agentId = 'main-solo';
  context.listeners.forEach(listener => listener({ data: { type: 'session.bound' } }));
  assert.equal(button.hidden, false);
  assert.equal(button.attributes['aria-label'], 'ownerMove.join');
  assert.equal(button.children[0].attributes['aria-hidden'], 'true', 'the icon is hidden from screen readers; the button is named');
  button.listeners.click();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ type: 'session.join' }]);
  assert.equal(button.disabled, true, 'one request at a time');
  context.listeners.forEach(listener => listener({ data: { type: 'session.join.result', joined: false } }));
  assert.equal(button.disabled, false);
  state.conductorChat = true;
  join.render();
  assert.equal(button.hidden, true);
});
