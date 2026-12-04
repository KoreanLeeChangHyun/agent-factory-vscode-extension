import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';
import { pluginRules } from '../support/plugin-routing.mjs';
import { memoryLedger } from '../support/queue-ledger.mjs';

// The conductor chat's held target (사용자님 2026-12-05, messages 4d4c56fe and a37eb250): "#N" sends this and later messages
// to owner AN until "#0" or another "#N"; "@A03" sends one message elsewhere; the composer shows the target as one chip.
// The plugin reads "#N", holds the target and routes on it (`conductor_queue.py target`, plugin tests HeldTargetTests);
// these cases pin what the extension does with it: the CLI call, the host's answer, the composer and the chip.
const { pluginRouter, RoutingRefusal } = await importTypeScript('src/modules/conductor/index.ts');
const { ChatSessionController } = await importTypeScript('src/modules/chat/session-controller.ts');
const { OwnerSessionActions, readOwnerSetView } = await importTypeScript('src/modules/owners/index.ts');
const { localize } = await importTypeScript('src/common/localization.ts');

const until = async condition => { for (let wait = 0; wait < 400 && !condition(); wait++) await new Promise(resolve => setTimeout(resolve, 5)); };
const quietEvents = (extra = {}) => new Proxy(extra, { get: (target, name) => target[name] ?? (() => {}) });
const idleRuntime = ledger => new Proxy({}, { get: (target, name) => name === 'then' ? undefined : name === 'queueLedger' ? ledger : async () => undefined });
const OWNERS = [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }, { agentId: 'main-chat-c2', number: 'A03' }];

test('the plugin router holds a target through conductor_queue.py target and keeps a refusal code', async () => {
  const calls = [];
  const answers = [
    { exitCode: 0, stdout: JSON.stringify({ kind: 'routing-target', directive: true, target: { agentId: 'main-chat-c1', number: 'A02' }, body: '확인해 줘' }), stderr: '' },
    { exitCode: 0, stdout: JSON.stringify({ kind: 'routing-target', directive: true, target: null, body: '' }), stderr: '' },
    { exitCode: 2, stdout: JSON.stringify({ kind: 'error', error: { code: 'target_unknown', message: 'no owner A09' } }), stderr: '' }
  ];
  const router = pluginRouter(async args => { calls.push(args); return answers.shift(); });
  assert.deepEqual(await router.target('main-chat', 'panel-1', { text: '#2 확인해 줘', messageId: 'm1' }),
    { directive: true, body: '확인해 줘', target: { agentId: 'main-chat-c1', number: 'A02' } });
  assert.deepEqual(calls[0], ['target', '--agent', 'main-chat', '--chat-id', 'panel-1', '--text', '#2 확인해 줘', '--message-id', 'm1']);
  assert.deepEqual(await router.target('main-chat', 'panel-1', { number: 0 }), { directive: true, body: '' });
  assert.deepEqual(calls[1], ['target', '--agent', 'main-chat', '--chat-id', 'panel-1', '--number', '0']);
  await assert.rejects(router.target('main-chat', 'panel-1', { text: '#9' }), error => error instanceof RoutingRefusal && error.code === 'target_unknown');
});

function conductorChat({ owners = OWNERS, answer = () => ({ agentId: 'main-chat-c2', continuation: false }) } = {}) {
  const ledger = memoryLedger(), runs = [];
  const router = pluginRules({ ledger, answer, owners });
  const controller = new ChatSessionController(idleRuntime(ledger), quietEvents(), 'main-chat', {
    maxSessions: 4, conductorChat: true, router, chatId: 'panel-1', sessionOwners: () => owners });
  controller.restoreTopics = async () => {};
  controller.sendAndDrainQueue = async (text, attachments, execution, check, onStarted, batch) => {
    runs.push({ agentId: 'main-chat', texts: (batch ?? [{ text }]).map(item => item.text) });
    for (const item of batch ?? []) item.resolve?.();
  };
  controller.runOnLane = async (target, sent) => {
    const items = Array.isArray(sent) ? sent : [sent];
    runs.push({ agentId: target.agentId, texts: items.map(item => item.text) });
    for (const item of items) item.resolve?.();
  };
  // Every owner has dialogue, so without a target the plugin asks its router (which here names A03).
  for (const owner of owners) controller.topics.set(owner.agentId, [{ role: 'user', text: 'work of ' + owner.number }]);
  for (const owner of owners.slice(1)) controller.lanes.push({ agentId: owner.agentId, created: true, busy: false, cancelRequested: false, followUps: [] });
  // Real message ids are unique; the ledger derives its dispatch id from them.
  let sent = 0;
  const send = (text, execution = {}) => controller.send(text, [], { taskMode: 'direct', messageId: 'm-' + (++sent), ...execution });
  const last = () => runs.at(-1)?.agentId;
  return { controller, router, runs, send, last };
}

test('#N holds a target that takes every later message until #0; @ sends one message elsewhere and keeps the target', async () => {
  const { controller, router, runs, send, last } = conductorChat();
  const held = await controller.holdTarget({ text: '#2' });
  assert.deepEqual(held, { directive: true, body: '', target: { agentId: 'main-chat-c1', number: 'A02' } });
  assert.equal(runs.length, 0, '"#2" alone sends nothing');
  await send('첫 작업');
  await until(() => runs.length === 1);
  assert.equal(last(), 'main-chat-c1');
  await send('둘째 작업');
  await until(() => runs.length === 2);
  assert.equal(last(), 'main-chat-c1', 'the target stays until it is changed');
  await send('@A01 이것만', { sessionTarget: 'main-chat' });
  await until(() => runs.length === 3);
  assert.equal(last(), 'main-chat', 'a mention sends that one message elsewhere');
  assert.equal(router.held.number, 'A02', 'the mention does not change the target');
  await send('셋째 작업');
  await until(() => runs.length === 4);
  assert.equal(last(), 'main-chat-c1');
  await controller.holdTarget({ text: '#0' });
  await send('넷째 작업');
  await until(() => runs.length === 5);
  assert.equal(last(), 'main-chat-c2', '#0 returns to automatic assignment: the router chooses again');
});

test('#N with a body returns the body to send; an unknown or closed owner is refused and the target stays', async () => {
  const owners = [...OWNERS, { agentId: 'main-chat-c3', number: 'A04', closed: true }];
  const { controller, router } = conductorChat({ owners });
  assert.deepEqual(await controller.holdTarget({ text: '#3 이 일 맡아 줘' }), { directive: true, body: '이 일 맡아 줘', target: { agentId: 'main-chat-c2', number: 'A03' } });
  await assert.rejects(controller.holdTarget({ text: '#9 보내' }), error => error.code === 'target_unknown');
  await assert.rejects(controller.holdTarget({ text: '#4' }), error => error.code === 'target_closed');
  assert.equal(router.held.number, 'A03');
  assert.deepEqual(await controller.holdTarget({ text: '# 제목' }), { directive: false, body: '# 제목', target: { agentId: 'main-chat-c2', number: 'A03' } });
});

test('closing the held owner returns the chat to automatic assignment', async () => {
  const { controller, router, runs, send, last } = conductorChat({ answer: () => ({ agentId: 'main-chat', continuation: false }) });
  await controller.holdTarget({ number: 3 });
  router.closeTarget();
  await send('닫힌 뒤');
  await until(() => runs.length === 1);
  assert.equal(last(), 'main-chat');
});

test('the owner set carries each chat\'s held target; a chat without one assigns automatically', () => {
  const view = readOwnerSetView({ owners: { limit: { count: 5, recorded: true }, open: 2, shown: [], hidden: [], actions: { canAddOwner: { allowed: true } },
    chats: [{ room: 'owners-main-chat', primary: 'main-chat', owners: [], target: { agentId: 'main-chat-c1', number: 'A02' } },
      { room: 'owners-main-other', primary: 'main-other', owners: [], target: null }] } });
  assert.deepEqual(view.chats.map(chat => chat.target), [{ agentId: 'main-chat-c1', number: 'A02' }, undefined]);
});

function ownerActions({ hold, target }) {
  const posts = [], refreshed = [];
  const managed = { state: { projectRoot: '/p', panelId: 'panel-1', agentId: 'main-chat' }, controller: { holdTarget: hold } };
  const center = { sessionIdentities: () => OWNERS, sessionDisplay: () => ({ count: 5, agentIds: OWNERS.map(owner => owner.agentId), canAdd: true }),
    sessionTarget: () => target(), refreshOwners: async root => { refreshed.push(root); }, ownersChanged() {} };
  const actions = new OwnerSessionActions({ conductor: () => true, center: () => center, ensureController: async () => {},
    post: async (panel, message) => { posts.push(message); } });
  return { actions, managed, posts, refreshed };
}

test('the host answers #N with the held target and the body, refreshes the owner set and shows the target with the sessions', async () => {
  let held;
  const { actions, managed, posts, refreshed } = ownerActions({ target: () => held,
    hold: async request => { held = { agentId: 'main-chat-c1', number: 'A02' }; return { directive: true, body: request.text.slice(3), target: held }; } });
  assert.ok(actions.handles({ type: 'conductor.target' }));
  await actions.handle(managed, { type: 'conductor.target', requestId: 'r1', text: '#2 확인' });
  assert.deepEqual(refreshed, ['/p']);
  assert.deepEqual(posts.find(message => message.type === 'conductor.target.result'),
    { type: 'conductor.target.result', requestId: 'r1', directive: true, body: '확인', target: { agentId: 'main-chat-c1', number: 'A02' } });
  assert.deepEqual(posts.filter(message => message.type === 'chat.sessions').at(-1).target, { agentId: 'main-chat-c1', number: 'A02' });
  held = undefined;  // The owner was closed: the plugin's view holds no target any more.
  actions.postSessions(managed);
  assert.equal(posts.filter(message => message.type === 'chat.sessions').at(-1).target, null, 'the composer shows automatic assignment again');
});

test('a refused #N reaches the composer in the chat language with its code', async () => {
  const { actions, managed, posts, refreshed } = ownerActions({ target: () => undefined,
    hold: async () => { throw new RoutingRefusal('target_unknown', 'This chat has no owner A09'); } });
  await actions.handle(managed, { type: 'conductor.target', requestId: 'r2', text: '#9 보내' });
  assert.deepEqual(posts, [{ type: 'conductor.target.result', requestId: 'r2', code: 'target_unknown', error: localize('ownerTarget.unknown', 'A09') }]);
  assert.deepEqual(refreshed, []);
});

// -- the composer and its chip (webview) ---------------------------------------------------------------------------------

async function composerWithTarget({ conductor = true, pending, interview } = {}) {
  const context = { globalThis: undefined, setTimeout, clearTimeout, Date };
  context.globalThis = context;
  for (const file of ['static/js/chat/owners/owner-target.js', 'static/js/chat/queue/composer.js']) {
    runInNewContext(await readFile(new URL('../../' + file, import.meta.url), 'utf8'), context);
  }
  const sent = [];
  const t = (key, ...values) => values.length ? `${key}:${values.join(',')}` : key;
  const state = { role: 'main', conductorChat: conductor, attachments: [], capabilities: {}, runtimeAvailable: true, timeline: [], messageRoutes: {} };
  const vscode = { postMessage: message => sent.push(message) };
  const label = { textContent: '' };
  const attributes = {};
  const chip = { hidden: false, title: '', dataset: {}, classList: { add() {} }, querySelector: () => label,
    setAttribute: (name, value) => { attributes[name] = value; }, press: undefined };
  const components = { chip: options => { chip.press = options.onPress; return chip; } };
  const target = context.AgentFactoryChat.ownerTarget({ state, t, vscode, components, toolbar: { prepend() {} }, onChanged() {} });
  const prompt = { value: '', focus() {} };
  const inputFeedback = { hidden: true, textContent: '' };
  const mentions = { '@A03': { agentId: 'main-chat-c2', number: 'A03' } };
  const mentioned = text => Object.entries(mentions).filter(([token]) => text.includes(token)).map(([, session]) => session);
  const composer = context.AgentFactoryChat.composer({
    state, t, vscode, prompt, inputFeedback, chatOwnerTarget: target,
    chatBlockComments: { count: () => 0, compose: text => text, clear() {} },
    chatSessionTabs: { room: () => false, target: () => undefined, newSession: () => false },
    chatSessionMentions: { target: text => mentioned(text).length === 1 ? mentioned(text)[0].agentId : undefined, targets: mentioned,
      everyone: () => false, everyoneTargets: () => [], withoutEveryone: text => text },
    chatUserShell: { takeShellResults: () => [] },
    chatInterview: { pendingIntentAnswer: () => pending, activeInterviewOwner: () => interview, recordSubmission() {} },
    chatWorkUnits: {}, chatConductorUi: { submissionTarget: () => undefined, submissionError: () => '' },
    chatEvidence: { context: () => undefined, clear() {} },
    chatAgentSettings: { effectiveChatModels: () => ({}), sessionAgentValue: () => undefined, sessionSupports: () => false },
    chatSecureInput: {}, taskModeNames: () => ({ direct: 'direct' }), enterAction: () => 'direct', currentCapabilities: () => ({}),
    singleSettings: () => false, workIsolationActive: () => false, appendNotice() {}, secureMessage: () => false,
    createId: () => 'm' + sent.length, saveComposerSettings() {}, renderAll() {}, resizePrompt() {}, persist() {}
  });
  const type = text => { prompt.value = text; return composer.submit(); };
  const answer = async fields => {
    const request = sent.filter(message => message.type === 'conductor.target').at(-1);
    target.result({ type: 'conductor.target.result', requestId: request.requestId, ...fields });
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  const sends = () => sent.filter(message => message.type === 'chat.send');
  return { target, chip, label, attributes, sent, sends, prompt, inputFeedback, type, answer, state };
}

test('the composer hands "#N" to the plugin first: alone it sends nothing, with a body it sends the body', async () => {
  const chat = await composerWithTarget();
  chat.type('#2');
  assert.deepEqual(chat.sent.map(message => message.type), ['conductor.target']);
  assert.equal(chat.sent[0].text, '#2');
  await chat.answer({ directive: true, body: '', target: { agentId: 'main-chat-c1', number: 'A02' } });
  assert.equal(chat.sends().length, 0, '"#2" alone sends nothing, to the conductor either');
  assert.equal(chat.prompt.value, '');
  assert.equal(chat.label.textContent, 'A02', 'the chip shows the held target');
  chat.type('#3 이 일 맡아 줘');
  await chat.answer({ directive: true, body: '이 일 맡아 줘', target: { agentId: 'main-chat-c2', number: 'A03' } });
  assert.equal(chat.sends().length, 1);
  assert.equal(chat.sends()[0].text, '이 일 맡아 줘');
  assert.equal(chat.sends()[0].execution.sessionTarget, undefined, 'the plugin routes it to its held target');
  assert.equal(chat.label.textContent, 'A03');
});

test('a refused "#N" keeps the draft and says why at the composer; "# 제목" and a single chat send as written', async () => {
  const chat = await composerWithTarget();
  chat.type('#9 보내');
  await chat.answer({ code: 'target_unknown', error: '이 대화에 A09 담당자가 없습니다.' });
  assert.equal(chat.sends().length, 0);
  assert.equal(chat.prompt.value, '#9 보내');
  assert.equal(chat.inputFeedback.hidden, false);
  assert.equal(chat.inputFeedback.textContent, '이 대화에 A09 담당자가 없습니다.');
  chat.type('# 제목');
  assert.deepEqual(chat.sent.map(message => message.type), ['conductor.target', 'chat.send']);
  assert.equal(chat.sends()[0].text, '# 제목');
  const single = await composerWithTarget({ conductor: false });
  single.type('#2 확인');
  assert.deepEqual(single.sent.map(message => message.type), ['chat.send']);
  assert.equal(single.sends()[0].text, '#2 확인');
  assert.equal(single.chip.hidden, true, 'a single chat shows no target chip');
});

test('a mention goes to its owner for that message; a held target comes before another owner\'s open interview', async () => {
  const mention = await composerWithTarget();
  mention.target.receive({ agentId: 'main-chat-c1', number: 'A02' });
  mention.type('@A03 이것만');
  assert.equal(mention.sends()[0].execution.sessionTarget, 'main-chat-c2', 'the mention takes this message');
  assert.equal(mention.target.current().number, 'A02', 'and leaves the target');
  const chat = await composerWithTarget({ pending: { agentId: 'main-chat-c2', runId: 'run-1' }, interview: 'main-chat-c2' });
  chat.target.receive({ agentId: 'main-chat-c1', number: 'A02' });
  chat.type('@A03 답변');
  assert.equal(chat.sends()[0].execution.intentAnswer.agentId, 'main-chat-c2', 'mentioning the interviewing owner answers it');
  chat.type('답변');
  const answer = chat.sends()[1].execution;
  assert.equal(answer.intentAnswer, undefined, 'the held target A02 takes it, not the interview of A03');
  assert.equal(answer.interviewTarget, true, 'the plugin decides: its held target comes before the interview owner');
  const same = await composerWithTarget({ pending: { agentId: 'main-chat-c1', runId: 'run-2' } });
  same.target.receive({ agentId: 'main-chat-c1', number: 'A02' });
  same.type('답변');
  assert.equal(same.sends()[0].execution.intentAnswer.agentId, 'main-chat-c1', 'the held owner\'s own interview is answered');
});

test('the chip shows the target or automatic assignment and returns to #0 when pressed', async () => {
  const chat = await composerWithTarget();
  assert.equal(chat.label.textContent, 'ownerTarget.auto');
  assert.equal(chat.attributes['aria-label'], 'ownerTarget.tip.auto');
  assert.equal(chat.attributes['aria-disabled'], 'true');
  chat.chip.press();
  assert.equal(chat.sent.length, 0, 'automatic assignment has nothing to return from');
  chat.target.receive({ agentId: 'main-chat-c1', number: 'A02' });
  assert.equal(chat.label.textContent, 'A02');
  assert.equal(chat.attributes['aria-label'], 'ownerTarget.tip.owner:A02,2');
  chat.chip.press();
  assert.deepEqual(chat.sent.map(({ type, number }) => ({ type, number })), [{ type: 'conductor.target', number: 0 }]);
  await chat.answer({ directive: true, body: '' });
  assert.equal(chat.label.textContent, 'ownerTarget.auto');
  chat.target.receive(null);
  assert.equal(chat.target.current(), undefined);
});
