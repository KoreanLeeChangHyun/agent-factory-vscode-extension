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
  assert.equal(await rows.nth(0).getAttribute('title'), 'Helper 5 · Explore\nHelper task 5 title\nInput needed');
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

  // A refresh draws again only what changed (helper-ux HC, H3): a row whose values are the same keeps its node, and so
  // does the detail while its helper's record is the same; a focused row keeps focus when another row changes.
  const tag = () => page.evaluate(() => document.querySelectorAll('#helper-column-list .af-list-row, #helper-column-detail .helper-detail-panel')
    .forEach(node => { node.dataset.drawn = 'before'; }));
  const redrawn = () => page.evaluate(() => [...document.querySelectorAll('#helper-column-list .af-list-row, #helper-column-detail .helper-detail-panel')]
    .filter(node => node.dataset.drawn !== 'before').map(node => node.dataset.helperKey || 'detail'));
  await tag();
  await list();
  assert.deepEqual(await redrawn(), [], 'The same helpers draw nothing again');
  await page.locator('#helper-column-list [data-helper-key="helper:loop-4"]').focus();
  flows[0].workflow.title = 'Helper task 1 renamed';
  await list();
  assert.deepEqual(await redrawn(), ['helper:loop-1'], 'Only the changed row is drawn again');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-4');
  assert.equal(await rows.nth(4).locator('.af-list-row-title').textContent(), 'Helper task 1 renamed');
  await tag();
  await page.locator('#helper-column-list [data-helper-key="helper:loop-4"]').click();
  assert.deepEqual((await redrawn()).sort(), ['detail', 'helper:loop-2', 'helper:loop-4'], 'Choosing redraws the two rows whose selection changed and the detail');
  await page.locator('#helper-column-list [data-helper-key="helper:loop-2"]').click();

  // The place read in a long detail stays through refreshes, also one that arrives before the scroll was saved and one
  // that draws the detail again (H2); after another helper it opens where it was left.
  const report = Array.from({ length: 80 }, (_, index) => 'Paragraph ' + index + ' of the report.').join('\n\n');
  flows[1].workflow.tasks[0].workRun.card = { result: { availability: 'recorded', summary: report } };
  await list();
  const detailBox = page.locator('#helper-column-detail');
  // Scrolls, then the refresh arrives at once (the scroll is saved 200ms later).
  const readThen = message => page.evaluate(message => new Promise(resolve => {
    const box = document.getElementById('helper-column-detail');
    box.scrollTop = 600;
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(box.scrollTop))), { once: true });
    window.postMessage(message, '*');
  }), message);
  const listed = () => ({ type: 'agents.list', agents: [], workflows: flows, workflowsComplete: true,
    helperNumbers: { 'main-column': Object.fromEntries(flows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  assert.ok(await detailBox.evaluate(box => box.scrollHeight - box.clientHeight > 900), 'The report scrolls');
  await tag();
  assert.equal(await readThen(listed()), 600, 'A refresh keeps the place being read');
  assert.deepEqual(await redrawn(), []);
  flows[1].workflow.tasks[0].workRun.card = { result: { availability: 'recorded', summary: report + '\n\nOne more paragraph.' } };
  assert.equal(await readThen(listed()), 600, 'A detail drawn again for the same helper keeps the place being read');
  assert.deepEqual(await redrawn(), ['detail']);
  await page.waitForFunction(() => window.saved.helperColumn?.scroll?.['helper:loop-2'] === 600);
  await page.locator('#helper-column-list [data-helper-key="helper:loop-3"]').click();
  assert.equal(await detailBox.evaluate(box => box.scrollTop), 0);
  await page.locator('#helper-column-list [data-helper-key="helper:loop-2"]').click();
  assert.equal(await detailBox.evaluate(box => box.scrollTop), 600, 'A helper chosen again opens where it was left');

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

// The column's detail and rows after the live audit (helper-ux HC): only this conversation's helpers (L9); the helper's
// name on two-line rows, asking and working helpers by start with a timer, ended ones by end (L11, L12); one Tab stop with
// arrow movement and a visible selection and spinner in high contrast (L14, L15); a question answered in the detail with
// its id and hash (L4); the result's files and checks (L10); its actions as common buttons with a restart for a failure
// the plugin allows (L17); a chat that had helpers keeps their column, loading, until the first list (L19).
exports.checkHelperColumnActions = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const loop = (id, status, extra = {}) => {
    const run = { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status: status === 'active' ? 'running' : status === 'completed' ? 'completed' : 'failed',
      workProfile: 'explore', startedAt: at(-30), ...(status === 'active' ? { activity: 'Reading ' + id + '.' } : { finishedAt: at(-20 + id) }) };
    return { loopId: 'loop-' + id, workAgentId: 'helper-' + id, taskMode: 'work', status, parentAgentId: 'main-actions', parentConversationId: 'conversation-now',
      dispatchedAt: at(-40 + id), updatedAt: run.finishedAt || at(-1),
      workflow: { id: 'flow-' + id, title: 'Helper task ' + id + ' with a long title that needs a second line to be read whole', index: 0,
        tasks: [{ id: 'task-' + id, title: 'Helper task ' + id, workRunId: run.runId, workStatus: run.status, workRun: run, workProfile: 'explore' }] },
      ...extra };
  };
  const flows = [
    loop(1, 'completed'), loop(2, 'completed'), loop(3, 'active'), loop(4, 'active'),
    loop(5, 'failed', { terminalReason: { message: 'Check failed.' }, taskActions: { canRestart: { allowed: true } } }),
    loop(6, 'needs-human-decision', { pendingDecision: { id: 'decision-6', questionHash: 'hash-6', question: 'Which branch?', createdAt: at(-3) } }),
    loop(7, 'completed', { parentConversationId: 'conversation-before' })];
  flows[1].workflow.tasks[0].workRun.card = { result: { availability: 'recorded', summary: 'Changed two files.' },
    receipt: { outcome: 'completed', changedPaths: ['src/a.js', 'src/b.js'], checksRun: true, checks: 'npm test passed' } };
  const list = () => emit({ type: 'agents.list', agents: [], workflows: flows, workflowsComplete: true,
    helperNumbers: { 'main-actions': Object.fromEntries(flows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  const rows = page.locator('#helper-column-list .af-list-row');
  const keys = () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.helperKey));
  const detail = page.locator('#helper-column-detail .helper-detail-panel');
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const init = () => emit({ type: 'host.initialize', panelId: 'actions', agentId: 'main-actions', conversationId: 'conversation-now', role: 'main', runtimeAvailable: true,
    capabilities: { submit: {}, send: {} } });

  await page.setViewportSize({ width: 1400, height: 800 });
  await init();
  await list();
  // L9: the helper started in the earlier conversation is not in this one's column.
  assert.equal(await rows.count(), 6);
  assert.equal(await page.locator('#helper-column-list [data-helper-key="helper:loop-7"]').count(), 0, 'An earlier conversation\'s helper stays out');
  // L12: the question, the failure, then the two at work newest start first, then the ended ones newest end first.
  assert.deepEqual(await keys(), ['helper:loop-6', 'helper:loop-5', 'helper:loop-4', 'helper:loop-3', 'helper:loop-2', 'helper:loop-1']);
  assert.equal(await rows.nth(0).locator('.task-flow-progress').count(), 1, 'A question shows how long it waits');
  assert.equal(await rows.nth(2).locator('.task-flow-progress').count(), 1, 'A helper at work shows how long so far');
  const ended = rows.nth(4).locator('.af-list-row-meta');
  assert.match(await ended.textContent(), /^\d{1,2}:\d{2}/);
  assert.doesNotMatch(await ended.getAttribute('title'), /T\d{2}:|\.\d{3}Z/, 'The tip is a local time, not raw UTC');
  // L11: the row names the helper, not its profile, and its title takes two lines.
  assert.deepEqual(await rows.locator('.af-list-row-label').allTextContents(), ['Helper 6', 'Helper 5', 'Helper 4', 'Helper 3', 'Helper 2', 'Helper 1']);
  assert.equal(await rows.evaluateAll(nodes => nodes.every(node => node.classList.contains('af-list-row--two-lines'))), true);
  assert.equal(await rows.nth(0).locator('.af-list-row-title').evaluate(node => getComputedStyle(node).webkitLineClamp), '2');

  // L14: one Tab stop, the selected row; ↓ ↑ Home End choose and show.
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.tabIndex)), [0, -1, -1, -1, -1, -1]);
  await rows.nth(0).focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-5');
  assert.equal(await detail.getAttribute('data-helper-agent'), 'helper-5', 'The arrow shows the row it moves to');
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.tabIndex)), [-1, 0, -1, -1, -1, -1]);
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-1');
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-6');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-6', 'The first row stays first');

  // L4: the question is answered in the detail with its id and hash; a refresh keeps what is written and its focus.
  const field = detail.locator('.helper-answer-field');
  assert.equal(await field.count(), 1);
  assert.equal(await detail.locator('.helper-answer-send').isDisabled(), true, 'An empty answer is not sent');
  await field.fill('Use main.');
  await field.focus();
  flows[2].workflow.tasks[0].workRun.activity = 'Reading more.';
  await list();
  assert.equal(await field.inputValue(), 'Use main.');
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('helper-answer-field')), true);
  await page.keyboard.press('Control+Enter');
  assert.deepEqual(await sent('workflow.answer'), [{ type: 'workflow.answer', workAgentId: 'helper-6', loopId: 'loop-6', decisionId: 'decision-6', questionHash: 'hash-6', answer: 'Use main.' }]);
  assert.equal(await detail.locator('.helper-answer-send').isDisabled(), true, 'A sent answer is not sent twice');

  // L17: a failure the plugin lets restart has a restart button; its actions are the common buttons.
  await page.locator('#helper-column-list [data-helper-key="helper:loop-5"]').click();
  const restart = detail.locator('.helper-detail-actions .helper-restart');
  assert.equal(await restart.count(), 1);
  assert.match(await restart.getAttribute('class'), /af-button/);
  await restart.click();
  assert.deepEqual(await sent('workflow.restart'), [{ type: 'workflow.restart', workAgentId: 'helper-5', loopId: 'loop-5' }]);
  assert.equal(await restart.isDisabled(), true, 'A restart in flight is not sent twice');
  await page.locator('#helper-column-list [data-helper-key="helper:loop-3"]').click();
  assert.match(await detail.locator('.helper-detail-actions .task-flow-stop').getAttribute('class'), /af-button/);
  assert.equal(await detail.locator('.helper-restart').count(), 0, 'Only a failure restarts');

  // L10: an ended helper's result says how many files it changed and whether it ran checks; the files are the tip.
  await page.locator('#helper-column-list [data-helper-key="helper:loop-2"]').click();
  const receipt = detail.locator('.helper-receipt');
  assert.deepEqual(await receipt.locator('span').allTextContents(), ['2 files changed', '·', 'Checks run']);
  assert.equal(await receipt.locator('span').first().getAttribute('title'), 'src/a.js\nsrc/b.js');
  assert.match(await detail.locator('.helper-detail-actions .task-flow-dismiss').getAttribute('class'), /af-button/);

  // L15: in high contrast the selected row has an outline and the spinner keeps its contrast colours.
  await page.evaluate(() => { document.body.className = 'vscode-high-contrast'; });
  const selected = page.locator('#helper-column-list .af-list-row[aria-selected="true"]');
  assert.notEqual(await selected.evaluate(node => getComputedStyle(node).boxShadow), 'none', 'High contrast outlines the selected row');
  const spinner = await page.evaluate(() => {
    const node = document.createElement('span');
    node.className = 'af-spinner';
    document.body.append(node);
    const style = getComputedStyle(node), result = { width: parseFloat(style.borderTopWidth), top: style.borderTopColor, right: style.borderRightColor };
    node.remove();
    return result;
  });
  assert.ok(spinner.width >= 2 && spinner.top !== spinner.right, JSON.stringify(spinner));
  await page.evaluate(() => { document.body.className = 'vscode-dark'; });

  // L19: a reopened chat that had helpers shows their column, loading, until the host's first list.
  await page.waitForFunction(() => window.saved.helperColumn?.known === 6);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('#helper-column').isVisible(), true, 'The column is kept while the list loads');
  assert.equal(await page.locator('#helper-column-list .helper-column-loading').count(), 1);
  await init();
  await list();
  assert.equal(await page.locator('#helper-column-list .helper-column-loading').count(), 0);
  assert.equal(await rows.count(), 6);
  console.log('Helper column actions passed');
};
