const assert = require('node:assert/strict');
const { installStandaloneFlow } = require('./standalone-flow.cjs');

// Helper screens H1 (사용자님's first priority: "작업 트리 상태 불일치"): the same helper records show the same state in the
// chat's helper column, the control center's work tree and the flow graph. Each surface reads it through the shared
// adapter (static/js/shared/components/state-mark.js runState) from the plugin's judgement, so a question the ended loop left
// behind is over on every surface, never "input needed" on one and done on another (observed in the real records
// 2026-12-04: main-0d8a7afb's runs left at needs-human-decision under completed loops read "입력 필요" in the graph).
const CASES = [
  // [helper, loop status, run status, plugin judgement, the state every surface shows, its label]
  ['working', 'active', 'running', { active: true, ended: false, decisionOpen: false }, 'working', 'In progress'],
  ['starting', 'active', 'accepted', { active: true, ended: false, decisionOpen: false }, 'starting', 'Starting'],
  ['asking', 'needs-human-decision', 'needs-human-decision', { active: false, ended: false, decisionOpen: true }, 'question', 'Input needed'],
  ['broke', 'failed', 'failed', { active: false, ended: true, decisionOpen: false }, 'failed', 'Failed'],
  ['finished', 'completed', 'completed', { active: false, ended: true, decisionOpen: false }, 'done', 'Completed'],
  ['released', 'cancelled', 'needs-human-decision', { active: false, ended: true, decisionOpen: false }, 'stopped', 'Ended unanswered']
];
const OWNER = 'main-parity';
const at = minutes => new Date(Date.now() + minutes * 60000).toISOString();
const number = id => CASES.findIndex(([name]) => name === id) + 1;

// The chat's helper column reads the loops as `agents.list` carries them.
function chatLoops() {
  return CASES.map(([id, loop, status], index) => {
    const run = { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status, workProfile: 'explore', startedAt: at(-30),
      ...(loop === 'active' ? { activity: 'Reading.' } : { finishedAt: at(-20) }) };
    return { loopId: 'loop-' + id, workAgentId: 'helper-' + id, taskMode: 'work', status: loop, parentAgentId: OWNER, dispatchedAt: at(-40 + index), updatedAt: run.finishedAt || at(-1),
      workflow: { id: 'flow-' + id, title: 'Task ' + id, index: 0, tasks: [{ id: 'task-' + id, title: 'Task ' + id, workRunId: run.runId, workStatus: status, workRun: run, workProfile: 'explore' }] },
      ...(loop === 'needs-human-decision' ? { pendingDecision: { question: 'Which file?' } } : {}), ...(loop === 'failed' ? { terminalReason: { message: 'Check failed.' } } : {}) };
  });
}
// The control center reads the same runs from the plugin's task list (`tasks` snapshot runs carry `judgement`).
function projectTasks(statusOf = status => status, parentOf = () => 'run-owner') {
  return { type: 'project.tasks', helperNumbers: { [OWNER]: Object.fromEntries(CASES.map(([id]) => ['helper-' + id, number(id)])) }, team: { status: 'ok', workers: [] },
    entries: CASES.map(([id, loop, status, judgement]) => ({ id: 'flow-' + id, mainAgentId: OWNER, status: loop, tasks: [{ id: 'task-' + id, title: 'Task ' + id, workStatus: status,
      runs: [{ role: 'work', agentId: 'helper-' + id, runId: 'run-' + id, parentRunId: parentOf(id), workProfile: 'explore', startedAt: at(-30), ...statusOf(id, status, judgement) }] }] })) };
}
const ownerChat = { chatId: 'chat-parity', title: 'Parity', sessionRole: 'conductor', sessionNumbers: { [OWNER]: 'A01' },
  routes: [{ messageId: 'm-owner', agentId: OWNER, request: 'Parity request', status: 'completed', producer: 'host', revision: 1 }],
  outputs: [{ id: 'out-owner', producer: 'host', revision: 1, runs: [{ agentId: OWNER, runId: 'run-owner', messageIds: ['m-owner'], request: 'Parity request', status: 'completed', final: true, text: 'Answer' }] }] };

// The same owner as a soloist chat's session (live audit L1: the tree left soloist sessions out), with eight older queries
// before the one its helpers work for; the failed helper belongs to the oldest, past the seven lines shown (live audit L3).
const SOLO_RUNS = ['old', ...Array.from({ length: 7 }, (_, index) => 'middle' + index), 'owner'];
const soloChat = { chatId: 'chat-solo', title: 'Solo', sessionRole: 'soloist', sessionNumbers: { [OWNER]: 'S001' },
  routes: SOLO_RUNS.map((id, index) => ({ messageId: 'm-' + id, agentId: OWNER, request: 'Solo request ' + index, status: 'completed', producer: 'host', revision: 1, observedAt: at(-50 + index) })),
  outputs: [{ id: 'out-solo', producer: 'host', revision: 1, runs: SOLO_RUNS.map((id, index) => ({ agentId: OWNER, runId: 'run-' + id, messageIds: ['m-' + id],
    request: 'Solo request ' + index, status: 'completed', final: true, text: 'Answer', startedAt: at(-50 + index) })) }] };
const treeStates = page => page.locator('.work-owner [data-kind="helper"]').evaluateAll(rows => Object.fromEntries(rows.map(row => {
  const icon = row.querySelector('.work-query-icon');
  return [/Task (\w+)/.exec(row.getAttribute('aria-label'))[1], icon.dataset.working === 'helper' ? 'working' : icon.querySelector('.af-state-mark')?.dataset.kind];
})));

async function emitAll(page, messages) {
  await page.evaluate(messages => { for (const data of messages) window.dispatchEvent(new MessageEvent('message', { data })); }, messages);
  await page.waitForTimeout(120);
}

exports.checkHelperStateParity = async function (page) {
  const expected = Object.fromEntries(CASES.map(([id, , , , kind]) => [id, kind]));
  const labels = Object.fromEntries(CASES.map(([id, , , , , label]) => [id, label]));

  // 1. The chat's helper column.
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.evaluate(() => window.postMessage({ type: 'chat.init', agentId: 'main-parity', role: 'main', runtimeAvailable: true }, '*'));
  await page.evaluate(([loops, numbers]) => window.postMessage({ type: 'agents.list', agents: [], workflows: loops, workflowsComplete: true, helperNumbers: numbers }, '*'),
    [chatLoops(), { [OWNER]: Object.fromEntries(CASES.map(([id]) => ['helper-' + id, number(id)])) }]);
  await page.locator('#helper-column-list .af-list-row').nth(CASES.length - 1).waitFor();
  const chat = Object.fromEntries(await page.locator('#helper-column-list .af-list-row').evaluateAll(rows => rows.map(row => [row.dataset.helperKey.replace('helper:loop-', ''), row.querySelector('.af-state-mark').dataset.kind])));
  assert.deepEqual(chat, expected, 'The chat helper column shows each helper in its judged state');

  // 2. The control center's work tree: the helpers at work, asking or ended badly stay beside the owner's queries; a helper
  // seen finishing shows its end for a moment, so the finished one is first seen running.
  await page.goto(new URL('/center?lang=en&view=flow', page.url()).href);
  // Six helpers: the owner shows as many lines as the per-session setting before "+N", so it shows ten here.
  await page.locator('[data-flow-focus="session-question-limit"]').fill('10');
  const running = { active: true, ended: false, decisionOpen: false };
  await emitAll(page, [{ type: 'control.center.project', view: 'flow' },
    { type: 'control.flow.snapshot', chats: [ownerChat], sessionDisplay: { count: 1, agentIds: [OWNER], open: 1 } },
    projectTasks((id, status, judgement) => id === 'finished' ? { status: 'running', judgement: running } : { status, judgement })]);
  await emitAll(page, [projectTasks((id, status, judgement) => ({ status, judgement }))]);
  const tree = Object.fromEntries(await page.locator('.work-owner [data-kind="helper"]').evaluateAll(rows => rows.map(row => {
    const id = /Task (\w+)/.exec(row.getAttribute('aria-label'))[1];
    const icon = row.querySelector('.work-query-icon');
    return [id, { kind: icon.dataset.working === 'helper' ? 'working' : icon.querySelector('.af-state-mark')?.dataset.kind, label: icon.getAttribute('aria-label') }];
  })));
  assert.deepEqual(Object.fromEntries(Object.entries(tree).map(([id, value]) => [id, value.kind])), expected, 'The work tree shows the same states: ' + JSON.stringify(tree));
  for (const [id, value] of Object.entries(tree)) if (value.kind !== 'working') assert.equal(value.label, labels[id], id + ': the work tree names the state as the adapter does');
  // H7: the owner's rows are one sibling set at level 2 (queries, activity line, helpers), and a helper's change of state
  // is said through the status message outside the tree.
  const siblings = await page.locator('.work-owner [role="treeitem"][aria-level="2"]').evaluateAll(rows => rows.map(row => [row.getAttribute('aria-posinset'), row.getAttribute('aria-setsize')]));
  assert.deepEqual(siblings, siblings.map((_, index) => [String(index + 1), String(siblings.length)]), 'One sibling set in reading order: ' + JSON.stringify(siblings));
  assert.equal(await page.locator('.work-owner [role="treeitem"][aria-level="1"]').getAttribute('aria-setsize'), '1');
  assert.match(await page.locator('.work-activity-live').textContent(), /A01 · A01-5 · Completed/, 'The finished helper is announced');

  // Live audit L14: the tree is one Tab stop with the focused row's own buttons after it (its fold first), and ↓, Home move
  // from a row or from its button.
  const items = page.locator('.work-tree [role="treeitem"]');
  await items.first().focus();
  assert.equal(await page.locator('.work-tree .work-fold[tabindex="0"]').count(), 1, 'Only the focused header\'s fold is a Tab stop');
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('work-fold')), 'Tab reaches the focused header\'s fold');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.treeKey), await items.nth(1).getAttribute('data-tree-key'), '↓ moves from the fold to the next row');
  const helperRow = page.locator('.work-owner [data-kind="helper"]').first();
  await helperRow.focus(); await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('work-helper-doc')), 'Tab reaches the focused row\'s own button');
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.treeKey), await items.first().getAttribute('data-tree-key'), 'Home moves from a row\'s button to the first row');

  // L1 and L3: the same helpers under a soloist's session show the same states with the session's number, the failed one
  // although its query is older than the seven lines shown, and the soloist header offers no owner-only action.
  await page.locator('[data-flow-focus="session-question-limit"]').fill('7');
  const parentOf = id => id === 'broke' ? 'run-old' : 'run-owner';
  await emitAll(page, [{ type: 'control.flow.snapshot', chats: [soloChat], sessionDisplay: { count: 1, agentIds: [], open: 0 } },
    projectTasks((id, status, judgement) => id === 'finished' ? { status: 'running', judgement: running } : { status, judgement }, parentOf)]);
  await emitAll(page, [projectTasks((id, status, judgement) => ({ status, judgement }), parentOf)]);
  assert.equal(await page.locator('.work-owner .work-session-name').first().textContent(), 'S001', 'The soloist session is listed by its number');
  assert.deepEqual(await treeStates(page), expected, 'A soloist session shows the same helper states');
  assert.match(await page.locator('.work-owner [data-kind="helper"]').first().getAttribute('aria-label'), /S001-\d/, 'Its helpers are named after it');
  assert.equal(await page.locator('.work-owner .work-session-role, .work-owner .work-owner-model, .work-owner .work-owner-stop').count(), 0, 'No owner-only action on a soloist');

  // 3. The flow graph over the same records.
  await installStandaloneFlow(page);
  await page.goto(new URL('/center?lang=en&view=flow', page.url()).href);
  await emitAll(page, [{ type: 'control.center.project', view: 'flow' },
    { type: 'control.flow.snapshot', chats: [ownerChat] }, projectTasks((id, status, judgement) => ({ status, judgement }))]);
  const graph = Object.fromEntries(await page.locator('.flow-node[data-kind="performer"]').evaluateAll(nodes => nodes.map(node => {
    const label = node.getAttribute('aria-label');
    return [/helper-(\w+)/.exec(label)[1], label.split(' · ').at(-1)];
  })));
  assert.deepEqual(graph, labels, 'The flow graph names the same states');
};
