const assert = require('node:assert/strict');
const path = require('node:path');

// Helper screen A–E (사용자님 2026-12-20, a0aa14e5, answer "3"; design-main-chat 29.5): a helper at work says how far its
// task list is and its step now on its row (A); an ended one says what it changed, "3 files · +52 −3", and pressing that
// opens its detail at its changed files (B); a lead-in the rows repeat is left out of the list, the whole title stays in
// the tip and the detail (C); the detail's documents, sessions and actions are one row of icons on the state line (D,
// helper-dock.cjs); rows and the detail share one time rule — how long so far while at work, when it ended once ended (E).
exports.checkHelperDockRows = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const loop = (id, status, title, run = {}) => {
    const work = { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status: status === 'active' ? 'running' : 'completed', workProfile: 'work',
      startedAt: at(-30), ...(status === 'active' ? {} : { finishedAt: at(-20 + id) }), ...run };
    return { loopId: 'loop-' + id, workAgentId: work.agentId, taskMode: 'work', status, parentAgentId: 'main-rows', parentConversationId: 'conversation-rows',
      dispatchedAt: at(-40 + id), updatedAt: work.finishedAt || at(-1),
      workflow: { id: 'flow-' + id, title, index: 0, tasks: [{ id: 'task-' + id, title, workRunId: work.runId, workStatus: work.status, workRun: work, workProfile: 'work' }] } };
  };
  const todos = [{ text: 'Read', status: 'completed' }, { text: 'Plan', status: 'completed' }, { text: 'Edit', status: 'completed' },
    { text: 'Build', status: 'in_progress', activeForm: 'Building' }, { text: 'Test', status: 'pending' }];
  const flows = [
    loop(1, 'active', 'Owner chat — build the helper rows', { todos, recentActivities: [{ category: 'command', phase: 'started', text: 'npm run build' }] }),
    loop(2, 'active', 'Owner chat — read the records', { activity: 'Reading the records.' }),
    loop(3, 'completed', 'Owner chat — change three files', { card: { result: { availability: 'recorded', summary: 'Changed three files.' },
      receipt: { outcome: 'completed', changedPaths: ['src/a.js', 'src/b.js', 'docs/c.png'], checksRun: true } } }),
    loop(4, 'completed', 'A title of its own', { card: { result: { availability: 'recorded', summary: 'Nothing changed.' } } })];
  const list = () => emit({ type: 'agents.list', agents: [], workflows: flows, workflowsComplete: true,
    helperNumbers: { 'main-rows': Object.fromEntries(flows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  const row = id => page.locator('#helper-dock-list [data-helper-key="helper:loop-' + id + '"]');
  const detail = page.locator('#helper-dock-detail .helper-detail-panel');
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const shots = require('../support/artifact-output.cjs').artifactDirectory('helper-dock-rows', process.env.AF_MODE_ARTIFACT_DIR);

  await page.setViewportSize({ width: 1100, height: 760 });
  await emit({ type: 'host.initialize', panelId: 'rows', agentId: 'main-rows', conversationId: 'conversation-rows', role: 'main', runtimeAvailable: true, messages: [] });
  await list();
  assert.deepEqual(await page.locator('#helper-dock-list .af-list-row').evaluateAll(nodes => nodes.map(node => node.dataset.helperKey)),
    ['helper:loop-2', 'helper:loop-1', 'helper:loop-4', 'helper:loop-3'], 'Helpers at work stay on top');

  // C: the lead-in three rows repeat is left out; the row of its own keeps its title; the whole title is the tip.
  assert.deepEqual(await page.locator('#helper-dock-list .af-list-row-title').allTextContents(),
    ['read the records', 'build the helper rows', 'A title of its own', 'change three files']);
  assert.match(await row(1).getAttribute('title'), /Owner chat — build the helper rows/);

  // A: progress and the step now; a helper without a task list shows its step only.
  assert.match(await row(1).locator('.af-list-row-note').textContent(), /^3\/5 · .*npm run build/);
  assert.equal(await row(2).locator('.af-list-row-note').textContent(), 'Reading the records.');
  flows[0].workflow.tasks[0].workRun.recentActivities = [{ category: 'command', phase: 'completed', text: 'npm run build' }];
  flows[0].workflow.tasks[0].workRun.todos = todos.map((item, index) => index === 3 ? { ...item, status: 'completed' } : index === 4 ? { ...item, status: 'in_progress', activeForm: 'Testing' } : item);
  await list();
  assert.equal(await row(1).locator('.af-list-row-note').textContent(), '4/5 · Testing', 'Between steps, the task in progress');

  // E: at work, how long so far (the shared timer); ended, when it ended with how long it took in the tip.
  assert.ok(await row(1).locator('.af-list-row-meta').getAttribute('data-duration-start'));
  const endedMeta = row(4).locator('.af-list-row-meta');
  assert.equal(await endedMeta.getAttribute('data-duration-start'), null);
  assert.match(await endedMeta.getAttribute('title'), /^Ended .+\nTook /);

  // B: the receipt's files until the run's checkpoint is read, then its files and lines.
  const changes = row(3).locator('.helper-row-changes');
  assert.equal(await changes.textContent(), '3 files');
  assert.equal(await row(4).locator('.helper-row-changes').count(), 0, 'A helper that changed nothing says nothing');
  // A run whose checkpoint cannot be read keeps its receipt's count, and its tip says why there are no lines.
  await emit({ type: 'changes.result', agentId: 'helper-3', runId: 'run-3', available: false, code: 'native', files: [] });
  assert.equal(await changes.textContent(), '3 files');
  assert.match(await changes.getAttribute('title'), /^3 files\nThis run's files were kept only by the provider's own checkpoint/);
  assert.deepEqual((await sent('changes.request')).map(message => message.runId).sort(), ['run-3', 'run-4'], 'Each ended run is read once');
  await emit({ type: 'changes.result', agentId: 'helper-3', runId: 'run-3', available: true,
    files: [{ path: 'src/a.js', status: 'M', additions: 50, deletions: 1 }, { path: 'src/b.js', status: 'M', additions: 2, deletions: 2 }, { path: 'docs/c.png', status: 'A', binary: true }] });
  assert.equal(await changes.textContent(), '3 files · +52 −3');
  assert.equal(await row(3).locator('.af-list-row-meta').isVisible(), true, 'The end time keeps its place after the summary');
  await list();
  assert.equal((await sent('changes.request')).length, 2, 'and is not asked again');
  for (const theme of ['vscode-dark', 'vscode-light']) {
    await page.evaluate(theme => { document.body.className = theme; }, theme);
    await page.locator('#helper-dock').screenshot({ path: path.join(shots, 'helper-dock-rows-' + theme.slice(7) + '.png') });
  }
  await page.evaluate(() => { document.body.className = 'vscode-dark'; });

  // Pressing the summary opens the detail at its changed files, the first focused; each file has the run's own lines.
  await changes.click();
  assert.equal(await page.locator('#helper-dock-detail').isVisible(), true);
  assert.equal(await detail.locator('.helper-detail-title').textContent(), 'Owner chat — change three files', 'The detail keeps the whole title');
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('helper-change') && document.activeElement.dataset.path), 'src/a.js');
  assert.equal(await detail.locator('.helper-change').nth(0).locator('.helper-change-lines').textContent(), '+50−1');
  assert.equal(await detail.locator('.helper-receipt span').first().textContent(), '3 files changed', 'The detail lists what the row counts');
  // E: the detail's time is the row's, in its state line.
  assert.equal(await detail.locator('.helper-detail-state .helper-detail-time').textContent(), await row(3).locator('.af-list-row-meta').textContent());
  await detail.locator('.helper-change').nth(0).click();
  assert.deepEqual((await sent('changes.open')).at(-1), { type: 'changes.open', agentId: 'helper-3', runId: 'run-3', path: 'src/a.js' });
  for (const theme of ['vscode-dark', 'vscode-light']) {
    await page.evaluate(theme => { document.body.className = theme; }, theme);
    await page.locator('#helper-dock').screenshot({ path: path.join(shots, 'helper-dock-rows-detail-' + theme.slice(7) + '.png') });
  }
  // The keyboard reaches the same review: the ended row's quick action.
  await page.locator('#helper-dock-back').click();
  assert.equal(await row(3).locator('xpath=..').locator('.helper-quick').getAttribute('data-quick'), 'changes');
  console.log('Helper dock rows passed');
};
