import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { importTypeScript } from '../support/import-typescript.mjs';

const { GeneralSettingsHost } = await importTypeScript('src/modules/settings/general-settings.ts');
const { readConversationUsage, readUsageView } = await importTypeScript('src/protocol/features/chat.ts');
const { refreshConversationUsage } = await importTypeScript('src/infrastructure/vscode/chat/commands/conversation-usage.ts');

// design-main-chat 32.2: a run notification leads to its card, names what is asked and is shown once, also after a restart.
function notifications({ focused = false, choose = true } = {}) {
  const store = new Map();
  const memory = { get: key => store.get(key), update: async (key, value) => { store.set(key, value); } };
  const shown = [], posted = [], revealed = [];
  const panel = { state: { title: 'Example' } };
  const port = {
    memory: () => memory, panels: () => [panel], post: async (_panel, message) => { posted.push(message); },
    focused: () => focused, reveal: target => revealed.push(target),
    notify: (level, text, action) => { shown.push({ level, text, action }); return Promise.resolve(choose ? action : undefined); }
  };
  return { host: () => new GeneralSettingsHost(port), panel, shown, posted, revealed, store };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('a permission notification opens its card and is not repeated, even by a restarted host', async () => {
  const f = notifications();
  const target = { runId: 'run-1', card: 'permission', id: 'request-7', ask: 'plan' };
  f.host().notifyRun(f.panel, 'decision', 'run-1:request-7', target);
  await settle();
  assert.equal(f.shown.length, 1);
  assert.match(f.shown[0].text, /Example/);
  assert.notEqual(f.shown[0].text, f.host().constructor.name);
  assert.deepEqual(f.revealed, [f.panel]);
  assert.deepEqual(f.posted.at(-1), { type: 'notification.focus', ...target });
  // The same event again, in the same host or after a restart (a new host over the same editor memory): no notification.
  const restarted = f.host();
  restarted.notifyRun(f.panel, 'decision', 'run-1:request-7', target);
  f.panel.notificationKeys = undefined;
  restarted.notifyRun({ state: { title: 'Example' } }, 'decision', 'run-1:request-7', target);
  await settle();
  assert.equal(f.shown.length, 1);
  // Another kind of the same run is another event; without a target it leads to the run's answer.
  restarted.notifyRun(f.panel, 'completed', 'run-1');
  await settle();
  assert.equal(f.shown.length, 2);
  assert.deepEqual(f.posted.at(-1), { type: 'notification.focus', runId: 'run-1', card: 'answer' });
});

test('the asked card names the notification; a chat in front records the event without showing it', async () => {
  const f = notifications();
  const host = f.host();
  for (const [index, ask] of ['tool', 'plan', 'question'].entries()) host.notifyRun(f.panel, 'decision', `run-2:q${index}`, { runId: 'run-2', card: 'permission', id: `q${index}`, ask });
  await settle();
  assert.equal(new Set(f.shown.map(item => item.text)).size, 3, 'approval, plan and question read differently');
  const front = notifications({ focused: true });
  front.host().notifyRun(front.panel, 'failed', 'run-3');
  assert.equal(front.shown.length, 0);
  assert.deepEqual(front.store.get('agentFactory.notified.v1'), ['run:run-3:failed']);
  // Dismissed: the chat is not opened.
  const dismissed = notifications({ choose: false });
  dismissed.host().notifyRun(dismissed.panel, 'failed', 'run-4');
  await settle();
  assert.deepEqual(dismissed.revealed, []);
});

test('helper notifications are kept across restarts too and the kept list is bounded', async () => {
  const f = notifications();
  const helper = { agentId: 'work-1', loopId: 'loop-1', title: 'Fix' };
  f.host().notifyHelper(f.panel, 'completed', helper);
  f.host().notifyHelper({ state: { title: 'Example' } }, 'completed', helper);
  await settle();
  assert.equal(f.shown.length, 1);
  const host = f.host();
  for (let index = 0; index < 520; index += 1) host.notifyRun({ state: { title: 'x' } }, 'completed', `run-${index}`);
  assert.equal(f.store.get('agentFactory.notified.v1').length, 500);
});

// design-main-chat 32.4: the plugin's conversation usage, read strictly; unknown stays null, never zero.
test('conversation usage keeps reported numbers and drops malformed entries', () => {
  const message = readConversationUsage({ kind: 'conversation-usage', agentId: 'main-1', conversationId: 'c1',
    answers: { 'run-1': { inputTokens: 100, cachedInputTokens: 80, cacheWriteInputTokens: 5, outputTokens: 10, costUsd: 0.25, provider: 'claude' },
      'run-2': { inputTokens: 50, outputTokens: 5, costUsd: null, costReports: 1, provider: 'claude' },
      'run-3': { inputTokens: -1, outputTokens: 'x' }, '../bad': { inputTokens: 1, outputTokens: 1 } },
    helpers: { 'work-1/loop-1': { inputTokens: 10, outputTokens: 1, costUsd: null, runs: 2, unreportedRuns: 1, costUnknownRuns: 2 } },
    total: { inputTokens: 160, outputTokens: 16, costUsd: 0.25, runs: 4, costUnknownRuns: 3 } }, 'main-1');
  assert.deepEqual(Object.keys(message.answers), ['run-1', 'run-2']);
  assert.equal(message.answers['run-1'].costUsd, 0.25);
  assert.equal(message.answers['run-2'].costReported, true);
  assert.equal(message.answers['run-2'].cachedInputTokens, null);
  assert.equal(message.helpers['work-1/loop-1'].unreportedRuns, 1);
  assert.equal(readConversationUsage({ kind: 'conversation-usage', agentId: 'other' }, 'main-1'), undefined);
  assert.equal(readUsageView({ inputTokens: null, outputTokens: null, costUsd: null }), undefined);
  assert.equal(readUsageView({ inputTokens: 1, outputTokens: 1, costUsd: Number.NaN }).costUsd, null);
});

test('usage reads coalesce: a request during a read reads once more, a former conductor chat reads nothing', async () => {
  let calls = 0, release;
  const client = { conversationUsage: async agentId => { calls += 1; await new Promise(resolve => { release = resolve; });
    return { kind: 'conversation-usage', agentId, conversationId: 'c', answers: {}, helpers: {}, total: { inputTokens: calls, outputTokens: 1 } }; } };
  const posted = [];
  const host = { post: async (_panel, message) => { posted.push(message); }, connectPanelRuntime: async () => ({ available: true, client }), isFormerConductorChat: state => state.conductor === true };
  const managed = { panel: {}, state: { agentId: 'main-1', role: 'main' } };
  const first = refreshConversationUsage(host, managed);
  await settle();
  refreshConversationUsage(host, managed);
  refreshConversationUsage(host, managed);
  release(); await settle(); await settle();
  release(); await first;
  assert.equal(calls, 2);
  assert.deepEqual(posted.map(message => message.total.inputTokens), [1, 2]);
  await refreshConversationUsage(host, { panel: {}, state: { agentId: 'main-2', role: 'main', conductor: true } });
  assert.equal(calls, 2);
});

// The screen's formatting (static/js/chat/runs/run-usage.js): Claude Code's /cost order and compact counts.
function usageScript() {
  const context = { globalThis: {} };
  context.globalThis = context;
  runInNewContext(readFileSync(new URL('../../static/js/chat/runs/run-usage.js', import.meta.url), 'utf8'), context);
  return context.AgentFactoryRunUsage;
}
const t = (key, ...values) => key + (values.length ? '(' + values.join(',') + ')' : '');

test('answer usage reads like /cost and says why cost is missing', () => {
  const usage = usageScript();
  assert.deepEqual([999, 1000, 12_345, 1_234_567, 12_345_678, -1].map(usage.compact), ['999', '1k', '12k', '1.2M', '12M', '—']);
  assert.deepEqual([1.234, 0.0421, 0.00084, -1].map(usage.money), ['$1.23', '$0.042', '$0.0008', undefined]);
  const claude = { inputTokens: 27_523, cachedInputTokens: 24_656, cacheWriteInputTokens: 2_865, outputTokens: 46, costUsd: 0.00084, provider: 'claude' };
  // Input shown is the fresh part, as Claude Code shows it.
  assert.deepEqual([...usage.parts(claude, t)], ['usage.run.input(2)', 'usage.run.output(46)', 'usage.run.cacheRead(25k)', 'usage.run.cacheWrite(2.9k)', '$0.0008']);
  assert.equal(usage.reason(claude, t), 'usage.run.cost.estimate');
  const codex = { inputTokens: 5_000, cachedInputTokens: 0, cacheWriteInputTokens: null, outputTokens: 300, costUsd: null, provider: 'codex' };
  assert.deepEqual([...usage.parts(codex, t)], ['usage.run.input(5k)', 'usage.run.output(300)']);
  assert.equal(usage.reason(codex, t), 'usage.run.cost.none(Codex)');
  assert.equal(usage.reason({ ...claude, costUsd: null, costReported: true }, t), 'usage.run.cost.unseparated');
  const total = { inputTokens: 100, outputTokens: 10, costUsd: 0.5, runs: 3, costUnknownRuns: 1, unreportedRuns: 2 };
  assert.equal(usage.reason(total, t), 'usage.run.cost.estimate usage.run.cost.partial(1) usage.run.unreported(2)');
  assert.equal(usage.reason({ inputTokens: 1, outputTokens: 1, costUsd: null, runs: 1, costUnknownRuns: 1 }, t), 'usage.run.cost.noneAll');
  assert.equal(usage.totalLabel(total, t), 'usage.status.cost($0.500)');
  assert.equal(usage.totalLabel(codex, t), 'usage.status.tokens(5.3k)');
});

test('the chat shows only its own agent and conversation, and a running helper its own loop status', () => {
  const usage = usageScript();
  const record = { agentId: 'main-1', conversationId: 'c2', answers: { 'run-1': { inputTokens: 1, outputTokens: 1 } },
    helpers: { 'work-1/loop-1': { inputTokens: 5, outputTokens: 1 } }, total: { inputTokens: 6, outputTokens: 2, costUsd: null } };
  const state = { agentId: 'main-1', conversationId: 'c2', conversationUsage: record };
  assert.ok(usage.answer(state, 'run-1'));
  assert.ok(usage.total(state));
  assert.equal(usage.answer({ ...state, conversationId: 'c3' }, 'run-1'), undefined, 'a cleared conversation shows nothing old');
  assert.equal(usage.total({ ...state, agentId: 'main-2' }), undefined);
  assert.equal(usage.helper(state, { workAgentId: 'work-1', loopId: 'loop-1' }).inputTokens, 5);
  assert.equal(usage.helper(state, { workAgentId: 'work-1', loopId: 'loop-1', runUsage: { inputTokens: 9, outputTokens: 2 } }).inputTokens, 9);
  assert.equal(usage.total({ agentId: 'main-1', conversationUsage: { ...record, total: { inputTokens: null, outputTokens: null, costUsd: null } } }), undefined);
});
