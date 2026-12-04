const assert = require('node:assert/strict');

// Task cards in the conversation (helper screens HF, H5 and H8): each task Main announced shows its loop's state now, read
// once for every helper screen (shared/components/state-mark.js runState, the plugin's `judgement` first), with the common state
// mark and list row. The card row of a loop and the helper dock's row of the same loop have the same mark — kind, tone,
// shape and size — the same name, and the same gap after the mark; no state colours a card's border.
exports.checkTaskFlowCards = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const loop = (id, status, runStatus, extra = {}) => {
    const run = { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status: runStatus, workProfile: 'work', startedAt: at(-30),
      ...(['completed', 'failed', 'cancelled'].includes(runStatus) ? { finishedAt: at(-5) } : {}) };
    return { loop: { loopId: 'loop-' + id, workAgentId: 'helper-' + id, taskMode: 'work', status, parentAgentId: 'main-cards', dispatchedAt: at(-40 + id),
      updatedAt: run.finishedAt || at(-1), workflow: { id: 'flow-' + id, title: 'Card task ' + id, index: 0, tasks: [{ id: 'task-' + id, title: 'Card task ' + id,
        workRunId: run.runId, workStatus: runStatus === 'needs-human-decision' ? 'running' : runStatus === 'starting' ? 'pending' : runStatus, workProfile: 'work' }] }, ...extra }, run };
  };
  const cases = [
    ['working', loop(1, 'active', 'running')],
    ['starting', loop(2, 'active', 'starting')],
    ['question', loop(3, 'needs-human-decision', 'needs-human-decision', { pendingDecision: { status: 'pending', question: 'Which file?' } })],
    ['failed', loop(4, 'failed', 'failed', { terminalReason: { message: 'Check failed.' } })],
    ['stopped', loop(5, 'cancelled', 'cancelled')],
    ['done', loop(6, 'completed', 'completed')],
    // The plugin's judgement wins over the recorded status: the question of a loop that ended can no longer be answered.
    ['stopped', loop(7, 'needs-human-decision', 'needs-human-decision', { judgement: { active: false, ended: true, decisionOpen: false } })]
  ];
  const workflows = cases.map(([, item]) => item.loop), agents = cases.map(([, item]) => item.run);
  const announcement = '```task-flow\n' + JSON.stringify({ id: 'flow-plan', title: 'Announced plan', tasks: [
    { id: 'plan-1', title: 'Write the parser', status: 'completed' }, { id: 'plan-2', title: 'Write the report', status: 'running' },
    { id: 'plan-3', title: 'Write the tests', status: 'pending' }] }) + '\n```\n\n'
    + workflows.map(flow => '```task-flow\n' + JSON.stringify({ id: flow.workflow.id, title: flow.workflow.title,
      tasks: [{ id: flow.workflow.tasks[0].id, title: flow.workflow.tasks[0].title, status: 'pending' }] }) + '\n```').join('\n\n');

  await page.setViewportSize({ width: 1200, height: 1100 });
  await emit({ type: 'chat.init', agentId: 'main-cards', role: 'main', runtimeAvailable: true });
  await emit({ type: 'chat.assistant', runId: 'run-main-cards', phase: 'commentary', text: announcement });
  const card = id => page.locator('.task-flow[data-flow-id="' + id + '"]');
  // Before the chat knows the loops, each card shows what Main announced.
  assert.deepEqual(await card('flow-1').locator('.af-state-mark').evaluateAll(marks => marks.map(mark => mark.dataset.kind)), ['waiting']);
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true,
    helperNumbers: { 'main-cards': Object.fromEntries(workflows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  await page.waitForFunction(() => document.querySelector('.task-flow[data-flow-id="flow-1"] .af-state-mark')?.dataset.kind === 'working');

  // Every card row and the helper dock row of the same loop draw one mark with one name, at one size and gap.
  const look = (selector) => page.locator(selector).evaluate(row => {
    const mark = row.querySelector('.af-state-mark'), next = mark.nextElementSibling;
    const markBox = mark.getBoundingClientRect(), rowBox = row.getBoundingClientRect(), style = getComputedStyle(mark);
    return { kind: mark.dataset.kind, tone: mark.dataset.tone, label: mark.getAttribute('aria-label'), tip: mark.title, role: mark.getAttribute('role'),
      shape: [...mark.children].map(child => child.tagName.toLowerCase() + '.' + (child.getAttribute('class') || '') + ':' +
        [...child.querySelectorAll('path, circle')].map(shape => shape.getAttribute('d') || shape.getAttribute('r')).join('|')),
      color: style.color, size: [Math.round(markBox.width), Math.round(markBox.height)], rowHeight: Math.round(rowBox.height),
      gap: Math.round(next.getBoundingClientRect().left - markBox.right) };
  });
  for (const [index, [kind, { loop: flow }]] of cases.entries()) {
    const fromCard = await look('.task-flow[data-flow-id="' + flow.workflow.id + '"] .task-flow-task');
    const fromDock = await look('#helper-dock-list .af-list-row[data-helper-key="helper:' + flow.loopId + '"]');
    assert.equal(fromCard.kind, kind, 'case ' + (index + 1) + ' reads ' + kind);
    assert.deepEqual(fromCard, fromDock, 'case ' + (index + 1) + ': the card and the helper dock show ' + kind + ' alike');
  }
  assert.equal(await card('flow-7').locator('.af-state-mark').getAttribute('aria-label'), 'Ended unanswered');
  // The row's name says the task and its state; the whole title and state are its tip.
  assert.equal(await card('flow-3').locator('.task-flow-task').getAttribute('aria-label'), 'Card task 3, Input needed');
  assert.equal(await card('flow-3').locator('.task-flow-task').getAttribute('title'), 'Card task 3\nInput needed');

  // A card of one task shows the task alone; a list of several has its title, counts and numbered rows.
  assert.equal(await card('flow-1').locator('.task-flow-header').count(), 0);
  assert.equal(await card('flow-1').locator('.af-list-row-label').count(), 0, 'One task needs no number');
  assert.deepEqual(await card('flow-plan').locator('.task-flow-header .af-badge').allTextContents(), ['3 tasks', 'Completed: 1', 'In progress: 1', 'Waiting: 1']);
  assert.deepEqual(await card('flow-plan').locator('.af-list-row-label').allTextContents(), ['1', '2', '3']);
  assert.equal(await card('flow-plan').locator('.task-flow-task[aria-disabled="true"]').count(), 3, 'Tasks with no helper or run have nothing to open');
  assert.equal(await card('flow-plan').locator('[role="listbox"] > [role="option"]').count(), 3);
  assert.equal(await card('flow-plan').locator('details, summary').count(), 0, 'Nothing folds inside a card');

  // No state colours a border or an outline: every card and row keeps the theme's border.
  const borders = await page.locator('.task-flow').evaluateAll(cards => [...new Set(cards.map(node => getComputedStyle(node).borderTopColor))]);
  assert.equal(borders.length, 1, 'One border colour for every card: ' + borders.join(', '));
  const rowEdges = await page.locator('.task-flow-task').evaluateAll(rows => [...new Set(rows.map(row => {
    const style = getComputedStyle(row);
    return style.borderTopStyle + ' ' + style.outlineStyle;
  }))]);
  assert.deepEqual(rowEdges, ['none none']);

  // Pressing a task opens its helper in the helper dock.
  await card('flow-4').locator('.task-flow-task').click();
  assert.equal(await page.locator('#helper-dock-list .af-list-row[aria-selected="true"]').getAttribute('data-helper-key'), 'helper:loop-4');
  assert.equal(await page.locator('#helper-dock-detail .helper-detail-panel').getAttribute('data-kind'), 'failed');
  // Back to the dock's list, where the rows are compared again.
  await page.locator('#helper-dock-back').click();

  // A loop that moves on redraws its card.
  workflows[0] = { ...workflows[0], status: 'completed', workflow: { ...workflows[0].workflow, tasks: [{ ...workflows[0].workflow.tasks[0], workStatus: 'completed' }] } };
  agents[0] = { ...agents[0], status: 'completed', finishedAt: at(0) };
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true });
  await page.waitForFunction(() => document.querySelector('.task-flow[data-flow-id="flow-1"] .af-state-mark')?.dataset.kind === 'done');
  assert.deepEqual(await look('.task-flow[data-flow-id="flow-1"] .task-flow-task'), await look('#helper-dock-list .af-list-row[data-helper-key="helper:loop-1"]'));
};
