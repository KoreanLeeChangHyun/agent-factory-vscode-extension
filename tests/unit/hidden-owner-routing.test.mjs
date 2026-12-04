import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginRules } from '../support/plugin-routing.mjs';
import { memoryLedger } from '../support/queue-ledger.mjs';

// Human 2026-11-25 (message c405bef5): an owner hidden in the owner window ("숨긴 담당자", past the window's owner count)
// must never receive a new message. Showing it again makes it a candidate again; its runs and conversation stay as they are.
// Since unit E8 the plugin decides it (`conductor_queue.py route|reroute`, unit P14, whose test_routing_rules holds the
// rule cases); these tests run the plugin's own rules and check that the chat sends what it knows and follows the decision.
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');

const quietEvents = () => new Proxy({}, { get: (target, name) => target[name] ?? (() => {}) });
const idleRuntime = ledger => new Proxy({}, { get: (target, name) => name === 'then' ? undefined : name === 'queueLedger' ? ledger : async () => undefined });
const until = async condition => { for (let wait = 0; wait < 200 && !condition(); wait++) await new Promise(resolve => setTimeout(resolve, 5)); };
const lane = (agentId, extra = {}) => ({ agentId, created: true, busy: false, cancelRequested: false, followUps: [], ...extra });
const numbers = { A01: 'main-chat', A02: 'main-chat-c1', A03: 'main-chat-c2' };

/** A conductor chat with owners A01-A03; `hidden` holds the owners the owner window hides now. */
function chat(options = {}) {
  const runs = [], hidden = new Set(options.hidden ?? []), seen = [], ledger = memoryLedger();
  // `seen`: the owners the plugin could offer its router (shown and open), as the chat described them for each decision.
  const router = pluginRules({ ledger, answer: options.noRouter ? undefined : async (message, state) => {
    seen.push(state.owners.filter(owner => !owner.hidden && !owner.closed).map(owner => owner.agentId));
    return options.router ? options.router(hidden) : { agentId: 'main-chat-c2', reason: '', newSession: false, continuation: true, unmatchedTarget: '' };
  } });
  const controller = new ChatSessionController(idleRuntime(ledger), quietEvents(), 'main-chat', { maxSessions: 4, conductorChat: true, router,
    sessionIdentity: agentId => { const number = Object.keys(numbers).find(key => numbers[key] === agentId); return number ? { number } : undefined; },
    sessionOwners: () => Object.entries(numbers).map(([number, agentId]) => ({ agentId, number })),
    sessionLabel: agentId => Object.keys(numbers).find(key => numbers[key] === agentId),
    sessionHidden: agentId => hidden.has(agentId),
    ...options.controller });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async (text, attachments, execution, check, onStarted, batch) => { runs.push({ agentId: 'main-chat', text, routing: batch?.[0]?.routing }); };
  controller.runOnLane = async (target, item) => { runs.push({ agentId: target.agentId, text: item.text, routing: item.routing }); };
  controller.lanes.push(lane('main-chat-c1'), lane('main-chat-c2'));
  for (const id of Object.values(numbers)) controller.topics.set(id, [{ role: 'user', text: 'topic of ' + id }]);
  // A decision's moves: what the plugin's reroute returned, in order.
  const moves = () => router.reroutes.length ? ledger.items.filter(item => item.revision > 2 && item.execution?.routing) : [];
  return { controller, runs, hidden, seen, router, ledger, moves };
}

test('the owner window hides open owners past its owner count; a closed owner is not counted', async t => {
  // Unit E9: the plugin's owner set decides (`conductor/owners.display`, unit P13); the window shows its `shown`/`hidden`.
  const { ShownOwnerSet, pluginOwnerSet } = await importTypeScript('src/modules/owners/index.ts');
  const { pluginOwnerCommands } = await import('../support/plugin-owners.mjs');
  const plugin = pluginOwnerCommands();
  t.after(() => plugin.dispose());
  const port = pluginOwnerSet(plugin.command), set = new ShownOwnerSet(port);
  await port.numbers('owners-main-chat', ['A01=main-chat', 'A02=main-chat-c1', 'A03=main-chat-c2', 'A04=main-chat-c3']);
  await set.close('main-chat', 'main-chat-c1', true);
  await set.limit(2);
  const display = set.display();
  assert.deepEqual(JSON.parse(JSON.stringify([display.count, display.agentIds, display.open, display.hidden])), [2, ['main-chat', 'main-chat-c2'], 3, ['main-chat-c3']]);
  await set.limit(3);
  assert.deepEqual([...set.display().hidden], [], 'Raising the count shows the owner again');
});

test('the router never sees a hidden owner and a hidden owner receives no routed message', async () => {
  const { controller, runs, seen, router } = chat({ hidden: ['main-chat-c2'],
    router: () => ({ agentId: 'main-chat-c1', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  void controller.send('다음 일', [], { taskMode: 'direct', messageId: 'm-router' });
  await until(() => runs.length);
  assert.ok(seen.length && !seen[0].includes('main-chat-c2'), 'router candidates: ' + JSON.stringify(seen));
  assert.equal(runs[0].agentId, 'main-chat-c1');
  const sent = router.calls[0].state.owners.find(owner => owner.agentId === 'main-chat-c2');
  assert.equal(sent.hidden, true, 'the chat tells the plugin which owner the window hides');
});

test('an owner hidden while the router decides does not receive the message', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { controller, runs, hidden } = chat({ router: async () => {
    await gate;
    return { agentId: 'main-chat-c2', reason: '', newSession: false, continuation: true, unmatchedTarget: '' };
  } });
  void controller.send('이어서 해줘', [], { taskMode: 'direct', messageId: 'm-async' });
  await new Promise(resolve => setTimeout(resolve, 20));
  hidden.add('main-chat-c2');
  release();
  await until(() => runs.length);
  assert.ok(runs.length, 'the message still runs');
  assert.notEqual(runs[0].agentId, 'main-chat-c2', JSON.stringify(runs));
});

test('a mention, a resend or an interview target naming a hidden owner does not pin the message to it', async () => {
  const { controller, runs } = chat({ hidden: ['main-chat-c2'],
    router: () => ({ agentId: 'main-chat-c1', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  void controller.send('보냄', [], { taskMode: 'direct', sessionTarget: 'main-chat-c2', messageId: 'm-pinned' });
  await until(() => runs.length);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat-c1']);
});

test('a message naming a hidden owner by number goes to a shown owner, which says so', async () => {
  const { controller, runs } = chat({ hidden: ['main-chat-c2'],
    router: () => ({ agentId: 'main-chat-c1', reason: '', newSession: false, continuation: true, unmatchedTarget: '' }) });
  void controller.send('3번에 확인 부탁', [], { taskMode: 'direct', messageId: 'm-number' });
  await until(() => runs.length);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat-c1']);
  assert.equal(runs[0].routing.hiddenTarget, 'A03');
  const { mergePendingSends } = await importTypeScript('src/modules/chat/pending-sends.ts');
  const merged = mergePendingSends([{ text: '3번에 확인 부탁', attachments: [], execution: { taskMode: 'direct', fast: false, goal: false, messageId: 'm' }, routing: runs[0].routing }]);
  assert.match(merged.text, /The user named session "A03", which the user hid/);
});

test('a message waiting for a busy owner moves to a shown owner when that owner is hidden', async () => {
  const { controller, runs, router, hidden } = chat();
  const busy = controller.lanes.find(item => item.agentId === 'main-chat-c2');
  busy.busy = true;
  controller.busy = true;
  void controller.send('이어서', [], { taskMode: 'direct', messageId: 'm-wait' });
  await until(() => controller.assignedSends.length);
  assert.equal(runs.length, 0, 'a continuation waits for its busy owner');
  hidden.add('main-chat-c2');
  controller.ownersChanged();
  await until(() => runs.length);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat-c1']);
  assert.equal(router.reroutes.at(-1).state.owners.find(owner => owner.agentId === 'main-chat-c2').hidden, true, 'the plugin moved it off the hidden owner');
});

test('a free session for an independent message is never a hidden owner', async () => {
  const { controller } = chat({ hidden: ['main-chat-c1'] });
  controller.busy = true;
  // The plugin picks free sessions for routed messages (`rules.free_session`); the chat's own concurrent lanes skip hidden owners too.
  assert.equal(controller.acquireLane().agentId, 'main-chat-c2');
  assert.equal(controller.sessionBusy('main-chat-c1'), true, 'a hidden owner takes no message now');
  assert.equal(controller.sessionInTurn('main-chat-c1'), false);
});

test('showing a hidden owner again makes it a candidate again', async () => {
  const { controller, runs, seen, hidden } = chat({ hidden: ['main-chat-c2'] });
  hidden.delete('main-chat-c2');
  void controller.send('보냄', [], { taskMode: 'direct', sessionTarget: 'main-chat-c2', messageId: 'm-shown' });
  await until(() => runs.length);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat-c2']);
  void controller.send('다음 일', [], { taskMode: 'direct', messageId: 'm-shown-router' });
  await until(() => runs.length > 1);
  assert.ok(seen.at(-1).includes('main-chat-c2'));
  assert.equal(runs[1].agentId, 'main-chat-c2');
});

test('a hidden owner keeps its own work: an answer to its question still reaches it', async () => {
  const { controller, runs } = chat({ hidden: ['main-chat-c2'] });
  void controller.send('네, 진행', [], { taskMode: 'direct', messageId: 'm-answer', intentAnswer: { agentId: 'main-chat-c2', runId: 'run-1', questionId: 'q' } });
  await until(() => runs.length);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat-c2']);
});

// The chat's first owner (its primary session) is hidden like any other owner past the owner count (Human 2026-11-25,
// delta of task-386b35dfe18b): no new message falls back to it.
const shownLane = { agentId: 'main-chat-c1', reason: '', newSession: false, continuation: true, unmatchedTarget: '' };

test('a hidden first owner is not a router candidate, a pinned target or a number target', async () => {
  const { controller, runs, seen } = chat({ hidden: ['main-chat'], router: () => shownLane });
  void controller.send('다음 일', [], { taskMode: 'direct', messageId: 'm-p-router' });
  await until(() => runs.length);
  assert.ok(!seen[0].includes('main-chat'), JSON.stringify(seen));
  void controller.send('보냄', [], { taskMode: 'direct', sessionTarget: 'main-chat', messageId: 'm-p-pinned' });
  void controller.send('1번에 확인', [], { taskMode: 'direct', messageId: 'm-p-number' });
  await until(() => runs.length >= 3);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat-c1', 'main-chat-c1', 'main-chat-c1']);
  assert.equal(runs[2].routing.hiddenTarget, 'A01');
});

test('a router that picks, stalls on or cannot run past a hidden first owner gives the message to a shown owner', async () => {
  // The first case hides the first owner while the router decides, after it was offered as a candidate.
  for (const options of [{ router: hidden => { hidden.add('main-chat'); return { ...shownLane, agentId: 'main-chat' }; } },
    { router: () => { throw Object.assign(new Error('router'), { code: 'stream_stalled' }); }, hidden: ['main-chat'] },
    { noRouter: true, hidden: ['main-chat'] }]) {
    const { controller, runs } = chat(options);
    void controller.send('이어서', [], { taskMode: 'direct', messageId: 'm-p-fallback' });
    await until(() => runs.length);
    assert.equal(runs.length, 1, String(options.router || 'no router'));
    assert.notEqual(runs[0].agentId, 'main-chat', JSON.stringify(options));
  }
});

test('a hidden, idle first owner with no dialogue does not take a new topic', async () => {
  const { controller, runs } = chat({ hidden: ['main-chat'], router: () => ({ ...shownLane, agentId: null, continuation: false }),
    controller: { sessionsFull: () => true } });
  controller.topics.delete('main-chat');
  void controller.send('새 주제', [], { taskMode: 'direct', messageId: 'm-p-idle' });
  await until(() => runs.length);
  assert.notEqual(runs[0].agentId, 'main-chat');
});

test('when every owner of the chat is hidden the message is not assigned and is given back', async () => {
  const failures = [];
  const { controller, runs } = chat({ hidden: ['main-chat', 'main-chat-c1', 'main-chat-c2'], controller: { sessionsFull: () => true },
    router: () => ({ ...shownLane, agentId: null, continuation: false }) });
  void controller.send('다음 일', [], { taskMode: 'direct', messageId: 'm-p-all' }, undefined, error => failures.push(error.message));
  await until(() => failures.length);
  assert.equal(runs.length, 0);
  assert.match(failures[0], /hidden|숨겨/);
});

test('a goal or document message, which runs only on the first owner, is given back while that owner is hidden', async () => {
  for (const extra of [{ goalMode: true, goalObjective: 'x' }, { documentContext: { kind: 'document', paths: ['docs/a.md'] } }]) {
    const failures = [];
    const { controller, runs, hidden } = chat({ hidden: ['main-chat'] });
    void controller.send('목표', [], { taskMode: 'direct', messageId: 'm-p-goal', ...extra }, undefined, error => failures.push(error.message));
    await until(() => failures.length);
    assert.equal(runs.length, 0);
    assert.match(failures[0], /A01/);
    hidden.delete('main-chat');
    void controller.send('목표', [], { taskMode: 'direct', messageId: 'm-p-goal-shown', ...extra });
    await until(() => runs.length);
    assert.deepEqual(runs.map(run => run.agentId), ['main-chat'], 'shown again, the first owner takes it');
  }
});

test('a hidden first owner keeps its own work: its answers, reports and provider move still reach it', async () => {
  const { controller, runs } = chat({ hidden: ['main-chat'] });
  void controller.send('네', [], { taskMode: 'direct', messageId: 'm-p-answer', intentAnswer: { agentId: 'main-chat', runId: 'run-1', questionId: 'q' } });
  await until(() => runs.length);
  void controller.send('이동한 대화를 읽으세요', [], { taskMode: 'direct', sessionTarget: 'main-chat', ownerWork: true, messageId: 'm-p-move' });
  await until(() => runs.length > 1);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat', 'main-chat']);
});

test('hiding the first owner moves a message waiting for it once the shown owners change', async () => {
  const { controller, runs, hidden } = chat({ router: () => ({ ...shownLane, agentId: 'main-chat' }) });
  controller.busy = true;
  void controller.send('이어서', [], { taskMode: 'direct', messageId: 'm-p-wait' });
  await until(() => controller.assignedSends.length);
  assert.equal(runs.length, 0, 'a continuation waits for its busy owner');
  hidden.add('main-chat');
  controller.ownersChanged();
  await until(() => runs.length);
  assert.deepEqual(runs.map(run => run.agentId), ['main-chat-c1']);
});

test('a mention or "@전체" in the chat sends no copy to a hidden owner', async () => {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  // Any DOM node: every property is another node and every call returns one; the composer's text is empty.
  const fake = () => new Proxy(function () {}, { get: (target, key) => key === 'value' || key === 'textContent' ? ''
    : key === Symbol.toPrimitive ? () => '' : key in target && key !== 'call' && key !== 'apply' && key !== 'bind' ? target[key] : fake(),
  apply: () => fake() });
  const context = vm.createContext({ globalThis: {}, document: fake(), ResizeObserver: class { observe() {} }, Node: { TEXT_NODE: 3 },
    HTMLTextAreaElement: class { get value() { return ''; } set value(text) {} }, getComputedStyle: fake, queueMicrotask, setTimeout });
  context.globalThis = context;
  vm.runInContext(await readFile(new URL('../../static/js/chat/owners/session-mentions.js', import.meta.url), 'utf8'), context);
  const sessions = [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' },
    { agentId: 'main-chat-c2', number: 'A03', visible: false }, { agentId: 'main-chat-c3', number: 'A04', closed: true }];
  const mentions = context.AgentFactoryChat.sessionMentions({ t: key => key, prompt: fake(), menu: fake(), sessions: () => sessions,
    isComposing: () => false, onDraftChanged() {} });
  assert.deepEqual([...mentions.everyoneTargets()].map(item => item.number), ['A01', 'A02']);
  assert.deepEqual([...mentions.targets('@A02 @A03 확인')].map(item => item.number), ['A02']);
  assert.equal(mentions.target('@A03 확인'), undefined, 'the host routes it and the answering owner says A03 is hidden');
  sessions[2] = { ...sessions[2], visible: true };
  assert.equal(mentions.target('@A03 확인'), 'main-chat-c2', 'shown again, it is mentioned again');
});

test('the host shows the plugin\'s owner count: another chat\'s first owner past it is hidden and shown again when the count grows', async t => {
  // Unit E9: the window's saved count and recorded numbers are handed to the plugin once; the count is then the
  // project's one value the plugin records, and the window shows the plugin's hidden owners.
  const { build } = await import('esbuild');
  const { runInNewContext } = await import('node:vm');
  const { createRequire } = await import('node:module');
  const { pluginOwnerCommands } = await import('../support/plugin-owners.mjs');
  const { pluginOwnerSet } = await importTypeScript('src/modules/owners/index.ts');
  const nodeRequire = createRequire(import.meta.url);
  const bundle = await build({ entryPoints: ['src/infrastructure/vscode/windows/control-center-window.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, Buffer, console, process, setTimeout, clearTimeout, setInterval: () => ({ unref() {} }), clearInterval() {},
    require: name => name === 'vscode' ? {} : nodeRequire(name) });
  const chat = (chatId, primary, first) => ({ chatId, title: chatId, sessionRole: 'conductor', routes: [], outputs: [],
    sessionNumbers: { [primary]: 'A0' + first, [primary + '-c1']: 'A0' + (first + 1) } });
  const saved = { 'agentFactory.controlCenter.messageFlows': { '/p': [chat('one', 'main-one', 1), chat('two', 'main-two', 3)] },
    'agentFactory.controlCenter.flowSessionLimit': { '/p': 2 } };
  const orderStore = { get: key => saved[key], update: async (key, value) => { saved[key] = value; } };
  const plugin = pluginOwnerCommands();
  t.after(() => plugin.dispose());
  const windows = new module.exports.ControlCenterWindows({ localResourceRoots: [], async render() { return ''; } }, async () => [], async () => {}, undefined, orderStore);
  windows.setOwnerSetPort(async () => pluginOwnerSet(plugin.command));
  await windows.refreshOwners('/p');
  assert.equal(plugin.view().limit.count, 2, 'the window\'s saved count was handed over once');
  assert.deepEqual(JSON.parse(JSON.stringify(windows.sessionDisplay('/p'))), { count: 2, agentIds: ['main-one', 'main-one-c1'], open: 4, canAdd: false });
  assert.equal(windows.sessionHidden('/p', 'main-two'), true, 'the second chat\'s first owner is hidden');
  assert.equal(windows.sessionHidden('/p', 'main-one'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(windows.sessionIdentities('/p', 'two').map(item => item.number))), ['A03', 'A04'], 'the numbers are the plugin\'s record');
  await windows.flowHost.owners.saveLimit('/p', 3);
  assert.equal(windows.sessionHidden('/p', 'main-two'), false, 'a larger owner count shows it again at the next decision');
  assert.equal(windows.sessionHidden('/p', 'main-two-c1'), true);
  assert.equal(saved['agentFactory.controlCenter.flowSessionLimit'], undefined, 'the window\'s old value is removed once the plugin records the limit (unit 30)');
  windows.dispose?.();
});
