const assert = require('node:assert/strict');

// The helper column (single-uiux L; Human 2026-12-04, message 20ec37ed, the Orca layout): from 720px a soloist chat with
// helpers lists them on the right — a question first, then a failure, an unread end, the ones at work, the rest (pattern 1)
// — with the selected helper's detail below; a change to a question, failure or end is said in the conversation with a way
// to it (pattern 3); the selection, its scroll and the width survive a reload (pattern 5); an unread end stays marked until
// it is chosen (pattern 8); the quick jump finds helpers the timeline did not draw (G1); below 720px a strip above the
// composer opens a helper over the conversation (pattern 10).
exports.checkHelperColumn = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const loop = (id, status, extra = {}) => {
    const run = { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status: status === 'active' ? 'running' : status === 'completed' ? 'completed' : 'failed',
      workProfile: 'explore', startedAt: at(-30), ...(status === 'active' ? { activity: 'Reading ' + id + '.' } : { finishedAt: at(-20) }) };
    return { loopId: 'loop-' + id, workAgentId: 'helper-' + id, taskMode: 'work', status, parentAgentId: 'main-column', dispatchedAt: at(-40 + id), updatedAt: run.finishedAt || at(-1),
      workflow: { id: 'flow-' + id, title: 'Helper task ' + id + ' title', index: 0, tasks: [{ id: 'task-' + id, title: 'Helper task ' + id + ' title', workRunId: run.runId, workStatus: run.status, workRun: run, workProfile: 'explore' }] },
      ...extra };
  };
  const flows = [loop(1, 'completed'), loop(2, 'active'), loop(3, 'failed', { terminalReason: { message: 'Check failed.' } }),
    loop(4, 'needs-human-decision', { pendingDecision: { question: 'Which file?' } }), loop(5, 'needs-human-decision', { pendingDecision: { question: 'Which branch?' } })];
  const list = () => emit({ type: 'agents.list', agents: [], workflows: flows, workflowsComplete: true,
    helperNumbers: { 'main-column': Object.fromEntries(flows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  const rows = page.locator('#helper-column-list .af-list-row');
  const keys = () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.helperKey));
  const detail = page.locator('#helper-column-detail .helper-detail-panel');
  const selected = () => page.locator('#helper-column-list .af-list-row[aria-selected="true"]').getAttribute('data-helper-key');

  await page.setViewportSize({ width: 1200, height: 800 });
  await emit({ type: 'chat.init', agentId: 'main-column', role: 'main', runtimeAvailable: true });
  await emit({ type: 'agents.list', agents: [], workflows: [], workflowsComplete: true });
  assert.equal(await page.locator('#helper-column').isHidden(), true, 'A chat without helpers has no column');
  await list();
  assert.equal(await page.locator('#helper-column').isVisible(), true);
  assert.equal(await page.locator('#helper-strip').isVisible(), false, 'Wide chats show the column, not the strip');
  // Questions first (newest first), then the failure, the one at work and the ended one; several questions are counted.
  assert.deepEqual(await keys(), ['helper:loop-5', 'helper:loop-4', 'helper:loop-3', 'helper:loop-2', 'helper:loop-1']);
  assert.deepEqual(await page.locator('#helper-column-counts .af-badge').allTextContents(), ['Question 2', 'Failed 1', 'Working 1']);
  assert.deepEqual(await rows.locator('.af-state-mark').evaluateAll(marks => marks.map(mark => mark.dataset.kind)), ['question', 'question', 'failed', 'working', 'done']);
  assert.equal(await rows.nth(0).getAttribute('title'), 'Helper 5 · Explore\nHelper task 5 title\nUser decision required');
  // The column sits beside the conversation, and the conversation keeps its own width.
  const geometry = await page.evaluate(() => {
    const column = document.querySelector('#helper-column').getBoundingClientRect(), timeline = document.querySelector('.timeline-region').getBoundingClientRect();
    return { columnLeft: column.left, timelineRight: timeline.right, width: column.width, top: column.top };
  });
  assert.ok(geometry.timelineRight <= geometry.columnLeft + 1 && geometry.width >= 240 && geometry.top < 40, JSON.stringify(geometry));
  // The first is shown until one is chosen; its question is the report.
  assert.equal(await detail.getAttribute('data-helper-agent'), 'helper-5');
  assert.equal((await detail.locator('.helper-result.helper-question').textContent()).trim(), 'Which branch?');
  // Choosing a failure shows its reason; arrow keys move along the list.
  await rows.nth(2).click();
  assert.equal(await selected(), 'helper:loop-3');
  assert.equal(await detail.locator('.helper-result.helper-failure').textContent(), 'Check failed.');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-2');
  await page.keyboard.press('Enter');
  assert.equal(await detail.locator('.helper-result').textContent(), 'Reading 2.');
  assert.equal(await detail.locator('.helper-detail-actions .task-flow-stop').count(), 1, 'A helper at work can be stopped from its detail');

  // The helper at work ends: it moves up as unread, the conversation says so, and choosing it clears the mark.
  flows[1] = loop(2, 'completed');
  // It ends after the column was first shown (an end before that was not missed).
  flows[1].workflow.tasks[0].workRun.finishedAt = flows[1].updatedAt = new Date(Date.now() + 1000).toISOString();
  flows[1].workflow.tasks[0].workRun.card = { result: { availability: 'recorded', summary: '**Done:** read 2.' } };
  await rows.nth(0).click();
  await list();
  assert.deepEqual(await keys(), ['helper:loop-5', 'helper:loop-4', 'helper:loop-3', 'helper:loop-2', 'helper:loop-1']);
  const unread = page.locator('#helper-column-list .af-list-row[data-helper-key="helper:loop-2"]');
  assert.equal(await unread.getAttribute('data-unread'), 'true');
  assert.equal(await unread.locator('.af-list-row-unread').count(), 1);
  assert.equal(await unread.evaluate(row => getComputedStyle(row.querySelector('.af-list-row-title')).fontWeight), '600');
  const notice = page.locator('#timeline .notice-text', { hasText: 'Helper 2 · Explore finished — Helper task 2 title' });
  assert.equal(await notice.count(), 1);
  assert.equal(await page.locator('#timeline .notice-helper-show').count(), 1);
  await page.locator('#timeline .notice-helper-show').click();
  assert.equal(await selected(), 'helper:loop-2');
  assert.equal(await unread.getAttribute('data-unread'), null, 'Choosing a helper reads its result');
  assert.equal(await detail.locator('.helper-result strong').textContent(), 'Done:');
  await list();
  assert.equal(await notice.count(), 1, 'A change is said once');

  // The width 사용자님 set with the handle, the selection and its scroll survive a reload.
  const handle = page.locator('#helper-column .af-splitter');
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  const widened = await page.locator('#helper-column').evaluate(node => node.getBoundingClientRect().width);
  assert.ok(widened > geometry.width + 8, 'ArrowLeft widens a column on the right: ' + widened);
  await rows.nth(2).click();
  await page.waitForFunction(() => window.saved.helperColumn?.selected === 'helper:loop-3' && window.saved.helperColumn.width > 340);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await emit({ type: 'chat.init', agentId: 'main-column', role: 'main', runtimeAvailable: true });
  await list();
  assert.equal(await selected(), 'helper:loop-3', 'The last selection survives reopening');
  assert.equal(Math.round(await page.locator('#helper-column').evaluate(node => node.getBoundingClientRect().width)), Math.round(widened));
  assert.equal(await page.locator('#timeline .notice-helper-show').count(), 1, 'Reopening keeps the saved notice and does not say it again');

  // The quick jump finds a helper the timeline never drew and selects it in the column.
  assert.equal(await page.locator('#timeline .helper-row').count(), 0);
  await page.locator('#prompt').focus();
  await page.keyboard.press('Alt+Shift+KeyJ');
  await page.keyboard.type('Helper task 4');
  assert.deepEqual(await page.locator('#question-list [data-jump-key]').evaluateAll(nodes => nodes.map(node => node.dataset.jumpKind)), ['helper']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await selected(), 'helper:loop-4');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-4');

  // Narrow: no column; the strip names what needs 사용자님 and counts the rest, and a chip opens the detail over the
  // conversation; Escape closes it and gives focus back to the chip.
  await page.setViewportSize({ width: 560, height: 800 });
  assert.equal(await page.locator('#helper-column').isVisible(), false);
  const chips = page.locator('#helper-strip .af-chip');
  assert.deepEqual(await chips.locator('.af-chip-label').allTextContents(), ['Question 2', 'Helper task 3 title', 'Done 2']);
  assert.equal(await page.locator('#helper-strip').evaluate(strip => strip.scrollWidth <= strip.clientWidth + 1), true);
  await chips.nth(1).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#helper-column').getAttribute('data-overlay'), 'detail');
  assert.equal(await page.locator('#helper-column-detail').isVisible(), true);
  assert.equal(await page.locator('#helper-column-list').isVisible(), false);
  const over = await page.evaluate(() => {
    const column = document.querySelector('#helper-column').getBoundingClientRect(), timeline = document.querySelector('.timeline-region').getBoundingClientRect();
    return Math.abs(column.top - timeline.top) < 2 && Math.abs(column.width - timeline.width) < 2;
  });
  assert.equal(over, true, 'The detail covers the conversation');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#helper-column').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('af-chip')), true);
  // Several questions open the list over the conversation.
  await chips.nth(0).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#helper-column').getAttribute('data-overlay'), 'list');
  assert.equal(await page.locator('#helper-column-list').isVisible(), true);
  await page.locator('#helper-column-close').click();
  assert.equal(await page.locator('#helper-column').isVisible(), false);
  // Back to wide: the overlay is gone and the column is back beside the conversation.
  await page.setViewportSize({ width: 1200, height: 800 });
  assert.equal(await page.locator('#helper-column').getAttribute('data-overlay'), null);
  assert.equal(await page.locator('#helper-column').isVisible(), true);
  for (const theme of ['vscode-light', 'vscode-high-contrast', 'vscode-dark']) {
    await page.evaluate(theme => { document.body.className = theme; }, theme);
    assert.equal(await rows.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), true, theme + ': rows fit');
  }
  console.log('Helper column passed');
};
