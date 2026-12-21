const assert = require('node:assert/strict');

// The helper dock (Human 2026-12-05: "클로드 코드 처럼 인터뷰 위치에 있는게 맞을거 같음"; it replaced the right-hand column of
// single-uiux L): at every width a soloist chat with helpers lists them in one bounded box directly above the composer — a
// question first, then a failure, an unread end, the ones at work, the rest (pattern 1); choosing a row shows its detail in
// the same box in place of the list, and the back button or Esc returns to the list and that row. A change to a question,
// failure or end is said in the conversation with a way to it (pattern 3); the selection and its scroll survive a reload
// (pattern 5) and the old column width is dropped; an unread end stays marked until it is opened (pattern 8); the quick jump
// finds helpers the timeline did not draw (G1); narrow widths show the same dock (pattern 10).
exports.checkHelperDock = async function (page) {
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
  const dock = page.locator('#helper-dock');
  const rows = page.locator('#helper-dock-list .af-list-row');
  const keys = () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.helperKey));
  const detail = page.locator('#helper-dock-detail .helper-detail-panel');
  const selected = () => page.locator('#helper-dock-list .af-list-row[aria-selected="true"]').getAttribute('data-helper-key');
  const focusedKey = () => page.evaluate(() => document.activeElement.dataset.helperKey);
  const showing = () => page.evaluate(() => ({ list: !document.getElementById('helper-dock-list').hidden, detail: !document.getElementById('helper-dock-detail').hidden,
    back: !document.getElementById('helper-dock-back').hidden }));
  const back = () => page.locator('#helper-dock-back').click();
  // The dock is directly above the composer, inside the composer region; the conversation keeps the whole width.
  const placement = () => page.evaluate(() => {
    const box = node => node.getBoundingClientRect();
    const dock = box(document.getElementById('helper-dock')), composer = box(document.querySelector('.composer')), timeline = box(document.querySelector('.timeline-region'));
    return { inRegion: document.querySelector('.composer-region').contains(document.getElementById('helper-dock')), dockTop: dock.top, dockBottom: dock.bottom, dockHeight: dock.height,
      dockLeft: dock.left, dockRight: dock.right, composerTop: composer.top, composerLeft: composer.left, composerRight: composer.right, timelineBottom: timeline.bottom,
      timelineWidth: timeline.width, viewport: { width: innerWidth, height: innerHeight }, column: document.getElementById('helper-column') !== null,
      strip: document.getElementById('helper-strip') !== null };
  });
  const checkPlacement = async label => {
    const geometry = await placement();
    assert.ok(geometry.inRegion && !geometry.column && !geometry.strip, label + ': one dock and no column or strip ' + JSON.stringify(geometry));
    assert.ok(geometry.dockTop >= geometry.timelineBottom - 1 && geometry.dockBottom <= geometry.composerTop + 1, label + ': above the composer ' + JSON.stringify(geometry));
    assert.ok(Math.abs(geometry.dockLeft - geometry.composerLeft) <= 1 && Math.abs(geometry.dockRight - geometry.composerRight) <= 1, label + ': as wide as the composer ' + JSON.stringify(geometry));
    assert.ok(geometry.timelineWidth >= geometry.viewport.width - 1, label + ': nothing beside the conversation ' + JSON.stringify(geometry));
    assert.ok(geometry.dockHeight <= geometry.viewport.height * 0.45, label + ': the dock keeps its height bounded ' + JSON.stringify(geometry));
    return geometry;
  };

  await page.setViewportSize({ width: 1200, height: 800 });
  await emit({ type: 'chat.init', agentId: 'main-column', role: 'main', runtimeAvailable: true });
  await emit({ type: 'agents.list', agents: [], workflows: [], workflowsComplete: true });
  assert.equal(await dock.isHidden(), true, 'A chat without helpers has no dock');
  assert.equal(await dock.evaluate(node => node.getBoundingClientRect().height), 0, 'and it takes no room');
  const toggle = page.locator('#helper-dock-button');
  assert.equal(await toggle.isHidden(), true, 'and no dock button');
  await list();
  assert.equal(await dock.isVisible(), true);
  // The composer button opens and closes the dock and shows how many helpers there are (Human 2026-12-05, message 7b1af38f).
  assert.equal(await toggle.isVisible(), true);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#helper-dock-button-count').textContent(), '5');
  await toggle.click();
  assert.equal(await dock.isHidden(), true, 'The button closes the dock');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await list();
  assert.equal(await dock.isHidden(), true, 'and it stays closed when the list comes again');
  await page.screenshot({ path: require('node:path').join(require('../support/artifact-output.cjs').artifactDirectory('helper-dock', process.env.AF_MODE_ARTIFACT_DIR), 'helper-dock-closed.png') });
  await toggle.click();
  assert.equal(await dock.isVisible(), true, 'The button opens it again');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await checkPlacement('1200px');
  // The one at work leads (사용자님 2026-12-20), then questions (newest first), the failure and the ended one; several
  // questions are counted.
  assert.deepEqual(await keys(), ['helper:loop-2', 'helper:loop-5', 'helper:loop-4', 'helper:loop-3', 'helper:loop-1']);
  assert.deepEqual(await page.locator('#helper-dock-counts .af-badge').allTextContents(), ['Question 2', 'Failed 1', 'Working 1']);
  assert.deepEqual(await rows.locator('.af-state-mark').evaluateAll(marks => marks.map(mark => mark.dataset.kind)), ['working', 'question', 'question', 'failed', 'done']);
  assert.equal(await rows.nth(1).getAttribute('title'), 'Helper 5 · Explore\nHelper task 5 title\nInput needed');
  // The list shows until a helper is chosen; nothing is marked chosen yet.
  assert.deepEqual(await showing(), { list: true, detail: false, back: false });
  assert.equal(await page.locator('#helper-dock-list .af-list-row[aria-selected="true"]').count(), 0);
  // Choosing a failure shows its reason in place of the list; Esc returns to the list and to that row.
  await rows.nth(3).click();
  assert.deepEqual(await showing(), { list: false, detail: true, back: true });
  assert.equal(await selected(), 'helper:loop-3');
  assert.equal(await detail.locator('.helper-result.helper-failure').textContent(), 'Check failed.');
  await checkPlacement('detail');
  await page.keyboard.press('Escape');
  assert.deepEqual(await showing(), { list: true, detail: false, back: false });
  assert.equal(await focusedKey(), 'helper:loop-3', 'Esc gives focus back to the row');
  // The arrow keys move along the list; Enter opens the row; the back button returns.
  await page.keyboard.press('ArrowDown');
  assert.equal(await focusedKey(), 'helper:loop-1');
  for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowUp');
  assert.equal(await focusedKey(), 'helper:loop-2', 'The helper at work leads the list');
  assert.equal((await showing()).detail, false, 'Moving along the list does not open a helper');
  await page.keyboard.press('Enter');
  assert.equal(await detail.locator('.helper-result').textContent(), 'Reading 2.');
  assert.equal(await detail.locator('.helper-detail-actions .task-flow-stop').count(), 1, 'A helper at work can be stopped from its detail');
  await back();
  assert.equal(await focusedKey(), 'helper:loop-2', 'Back gives focus to the row');

  // The helper at work ends: it moves up as unread, the conversation says so, and opening it clears the mark.
  flows[1] = loop(2, 'completed');
  // It ends after the dock was first shown (an end before that was not missed).
  flows[1].workflow.tasks[0].workRun.finishedAt = flows[1].updatedAt = new Date(Date.now() + 1000).toISOString();
  flows[1].workflow.tasks[0].workRun.card = { result: { availability: 'recorded', summary: '**Done:** read 2.' } };
  await rows.nth(1).click();
  await list();
  assert.deepEqual(await keys(), ['helper:loop-5', 'helper:loop-4', 'helper:loop-3', 'helper:loop-2', 'helper:loop-1']);
  const unread = page.locator('#helper-dock-list .af-list-row[data-helper-key="helper:loop-2"]');
  assert.equal(await unread.getAttribute('data-unread'), 'true');
  assert.equal(await unread.locator('.af-list-row-unread').count(), 1);
  assert.equal(await unread.evaluate(row => getComputedStyle(row.querySelector('.af-list-row-title')).fontWeight), '600');
  const notice = page.locator('#timeline .notice-text', { hasText: 'Helper 2 · Explore finished — Helper task 2 title' });
  assert.equal(await notice.count(), 1);
  assert.equal(await page.locator('#timeline .notice-helper-show').count(), 1);
  await page.locator('#timeline .notice-helper-show').click();
  assert.equal(await selected(), 'helper:loop-2');
  assert.equal((await showing()).detail, true, 'A notice opens its helper in the dock');
  assert.equal(await unread.getAttribute('data-unread'), null, 'Opening a helper reads its result');
  assert.equal(await detail.locator('.helper-result strong').textContent(), 'Done:');
  await list();
  assert.equal(await notice.count(), 1, 'A change is said once');

  // A refresh draws again only what changed (helper-ux HC, H3): a row whose values are the same keeps its node, and so
  // does the detail while its helper's record is the same; a focused row keeps focus when another row changes.
  const tag = () => page.evaluate(() => document.querySelectorAll('#helper-dock-list .af-list-row, #helper-dock-detail .helper-detail-panel')
    .forEach(node => { node.dataset.drawn = 'before'; }));
  const redrawn = () => page.evaluate(() => [...document.querySelectorAll('#helper-dock-list .af-list-row, #helper-dock-detail .helper-detail-panel')]
    .filter(node => node.dataset.drawn !== 'before').map(node => node.dataset.helperKey || 'detail'));
  await tag();
  await list();
  assert.deepEqual(await redrawn(), [], 'The same helpers draw nothing again');
  await back();
  await page.locator('#helper-dock-list [data-helper-key="helper:loop-4"]').focus();
  await tag();
  flows[0].workflow.title = 'Helper task 1 renamed';
  await list();
  assert.deepEqual(await redrawn(), ['helper:loop-1'], 'Only the changed row is drawn again');
  assert.equal(await focusedKey(), 'helper:loop-4');
  assert.equal(await rows.nth(4).locator('.af-list-row-title').textContent(), 'Helper task 1 renamed');
  await tag();
  await page.locator('#helper-dock-list [data-helper-key="helper:loop-4"]').click();
  assert.deepEqual((await redrawn()).sort(), ['detail', 'helper:loop-2', 'helper:loop-4'], 'Choosing redraws the two rows whose selection changed and the detail');
  await back();
  await page.locator('#helper-dock-list [data-helper-key="helper:loop-2"]').click();

  // The place read in a long detail stays through refreshes, also one that arrives before the scroll was saved and one
  // that draws the detail again (H2); after another helper it opens where it was left.
  const report = Array.from({ length: 80 }, (_, index) => 'Paragraph ' + index + ' of the report.').join('\n\n');
  flows[1].workflow.tasks[0].workRun.card = { result: { availability: 'recorded', summary: report } };
  await list();
  const detailBox = page.locator('#helper-dock-detail');
  // Scrolls, then the refresh arrives at once (the scroll is saved 200ms later).
  const readThen = message => page.evaluate(message => new Promise(resolve => {
    const box = document.getElementById('helper-dock-detail');
    box.scrollTop = 600;
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(box.scrollTop))), { once: true });
    window.postMessage(message, '*');
  }), message);
  const listed = () => ({ type: 'agents.list', agents: [], workflows: flows, workflowsComplete: true,
    helperNumbers: { 'main-column': Object.fromEntries(flows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  assert.ok(await detailBox.evaluate(box => box.scrollHeight - box.clientHeight > 900), 'The report scrolls inside the bounded dock');
  await checkPlacement('long report');
  await tag();
  assert.equal(await readThen(listed()), 600, 'A refresh keeps the place being read');
  assert.deepEqual(await redrawn(), []);
  flows[1].workflow.tasks[0].workRun.card = { result: { availability: 'recorded', summary: report + '\n\nOne more paragraph.' } };
  assert.equal(await readThen(listed()), 600, 'A detail drawn again for the same helper keeps the place being read');
  assert.deepEqual(await redrawn(), ['detail']);
  await page.waitForFunction(() => window.saved.helperColumn?.scroll?.['helper:loop-2'] === 600);
  await back();
  await page.locator('#helper-dock-list [data-helper-key="helper:loop-3"]').click();
  assert.equal(await detailBox.evaluate(box => box.scrollTop), 0);
  await back();
  await page.locator('#helper-dock-list [data-helper-key="helper:loop-2"]').click();
  assert.equal(await detailBox.evaluate(box => box.scrollTop), 600, 'A helper opened again opens where it was left');

  // The selection and its scroll survive a reload; the column width an earlier version saved is dropped.
  await back();
  await rows.nth(2).click();
  await page.waitForFunction(() => window.saved.helperColumn?.selected === 'helper:loop-3');
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ ...window.saved, helperColumn: { ...window.saved.helperColumn, width: 420 } })));
  await page.reload();
  await emit({ type: 'chat.init', agentId: 'main-column', role: 'main', runtimeAvailable: true });
  await list();
  assert.equal(await selected(), 'helper:loop-3', 'The last selection survives reopening');
  assert.deepEqual(await showing(), { list: true, detail: false, back: false }, 'A reopened chat starts at the list');
  assert.equal(await page.locator('#timeline .notice-helper-show').count(), 1, 'Reopening keeps the saved notice and does not say it again');
  await rows.nth(1).click();
  await page.waitForFunction(() => window.saved.helperColumn?.selected === 'helper:loop-4');
  assert.equal(await page.evaluate(() => 'width' in window.saved.helperColumn), false, 'The old column width is not kept');

  // The quick jump finds a helper the timeline never drew and opens it in the dock.
  await back();
  assert.equal(await page.locator('#timeline .helper-row').count(), 0);
  await page.locator('#prompt').focus();
  await page.keyboard.press('Alt+Shift+KeyJ');
  await page.keyboard.type('Helper task 1');
  assert.deepEqual(await page.locator('#question-list [data-jump-key]').evaluateAll(nodes => nodes.map(node => node.dataset.jumpKind)), ['helper']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await selected(), 'helper:loop-1');
  assert.equal((await showing()).detail, true);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'helper-dock-detail');
  await page.keyboard.press('Escape');
  assert.equal(await focusedKey(), 'helper:loop-1');

  // Narrow: the same dock above the composer, with nothing beside or over the conversation.
  for (const width of [560, 400]) {
    await page.setViewportSize({ width, height: 800 });
    await checkPlacement(width + 'px');
    await rows.nth(2).click();
    await checkPlacement(width + 'px detail');
    assert.equal(await detail.getAttribute('data-helper-agent'), 'helper-3');
    await page.keyboard.press('Escape');
    assert.equal(await focusedKey(), 'helper:loop-3');
    for (const theme of ['vscode-light', 'vscode-high-contrast', 'vscode-dark']) {
      await page.evaluate(theme => { document.body.className = theme; }, theme);
      assert.equal(await rows.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1)), true, width + 'px ' + theme + ': rows fit');
    }
  }
  console.log('Helper dock passed');
};

// The dock's detail and rows after the live audit (helper-ux HC): only this conversation's helpers (L9); the helper's
// name on compact one-line rows, asking and working helpers by start with a timer, ended ones by end (L11, L12); one Tab
// stop with arrow movement and a visible selection and spinner in high contrast (L14, L15); a question answered in the
// detail with its id and hash (L4); the result's files and checks (L10); its actions as common buttons with a restart for a
// failure the plugin allows (L17); a chat that had helpers keeps its dock, loading, until the first list (L19); an open
// interview question stays closest to the composer with the dock right above it (Human 2026-12-05).
exports.checkHelperDockActions = async function (page) {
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
  // The host's last actions of the helper at work (helper UI 2026-12-06): the first page's backlog has no time.
  flows[2].workflow.tasks[0].workRun.recentActivities = [
    { category: 'command', phase: 'completed', text: 'cat src/a.js', at: at(-6) },
    { category: 'command', phase: 'failed', text: 'npm test', exitCode: 1, at: at(-5) },
    { category: 'command', phase: 'started', text: 'npm run build' }];
  const list = () => emit({ type: 'agents.list', agents: [], workflows: flows, workflowsComplete: true,
    helperNumbers: { 'main-actions': Object.fromEntries(flows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  const rows = page.locator('#helper-dock-list .af-list-row');
  const keys = () => rows.evaluateAll(nodes => nodes.map(node => node.dataset.helperKey));
  const detail = page.locator('#helper-dock-detail .helper-detail-panel');
  // Opens a helper from the list, going back to the list first when a detail is open.
  const open = async key => {
    if (await page.locator('#helper-dock-back').isVisible()) await page.locator('#helper-dock-back').click();
    await page.locator('#helper-dock-list [data-helper-key="' + key + '"]').click();
  };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const init = () => emit({ type: 'host.initialize', panelId: 'actions', agentId: 'main-actions', conversationId: 'conversation-now', role: 'main', runtimeAvailable: true,
    capabilities: { submit: { model: true, taskModes: ['direct'] }, send: { model: true, taskModes: ['direct'] } } });

  await page.setViewportSize({ width: 1400, height: 800 });
  await init();
  await list();
  // L9: the helper started in the earlier conversation is not in this one's dock.
  assert.equal(await rows.count(), 6);
  assert.equal(await page.locator('#helper-dock-list [data-helper-key="helper:loop-7"]').count(), 0, 'An earlier conversation\'s helper stays out');
  // L12 with the ones at work leading (사용자님 2026-12-20): the two at work newest start first, the question, the failure,
  // then the ended ones newest end first.
  assert.deepEqual(await keys(), ['helper:loop-4', 'helper:loop-3', 'helper:loop-6', 'helper:loop-5', 'helper:loop-2', 'helper:loop-1']);
  assert.equal(await rows.nth(2).locator('.task-flow-progress').count(), 1, 'A question shows how long it waits');
  assert.equal(await rows.nth(0).locator('.task-flow-progress').count(), 1, 'A helper at work shows how long so far');
  const ended = rows.nth(4).locator('.af-list-row-meta');
  // One time pattern on the screen (research 2026-12-08 #3): the dock's end time is the chat's 24-hour stamp, in Korean too.
  assert.match(await ended.textContent(), /^(\d{1,2}\/\d{1,2},? )?\d{2}:\d{2}$/, 'A 24-hour time without AM/PM');
  assert.deepEqual(await page.evaluate(() => ['ko', 'en'].map(locale => globalThis.agentFactoryActivityRows.timeText(Date.UTC(2026, 11, 8, 14, 20), locale).short)),
    await page.evaluate(() => ['ko', 'en'].map(locale => new Date(Date.UTC(2026, 11, 8, 14, 20)).toLocaleString(locale,
      new Date(Date.UTC(2026, 11, 8, 14, 20)).toDateString() === new Date().toDateString() ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
        : { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }))));
  assert.doesNotMatch(await page.evaluate(() => globalThis.agentFactoryActivityRows.timeText(Date.now(), 'ko').short), /오전|오후/);
  assert.doesNotMatch(await ended.getAttribute('title'), /T\d{2}:|\.\d{3}Z/, 'The tip is a local time, not raw UTC');
  // L11: the row names the helper, not its profile; rows are compact, one line whose title ends in an ellipsis and whose
  // tip has the whole title.
  assert.deepEqual(await rows.locator('.af-list-row-label').allTextContents(), ['Helper 4', 'Helper 3', 'Helper 6', 'Helper 5', 'Helper 2', 'Helper 1']);
  assert.equal(await rows.evaluateAll(nodes => nodes.some(node => node.classList.contains('af-list-row--two-lines'))), false);
  assert.deepEqual(await rows.nth(0).locator('.af-list-row-title').evaluate(node => [getComputedStyle(node).whiteSpace, getComputedStyle(node).textOverflow]), ['nowrap', 'ellipsis']);
  assert.match(await rows.nth(2).getAttribute('title'), /Helper task 6 with a long title that needs a second line to be read whole/);

  // L14: one Tab stop, the chosen row or the first; ↓ ↑ Home End move the selection; Enter opens the row.
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.tabIndex)), [0, -1, -1, -1, -1, -1]);
  await rows.nth(0).focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-3');
  assert.equal(await page.locator('#helper-dock-detail').isHidden(), true, 'The arrow moves the selection without opening the row');
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.tabIndex)), [-1, 0, -1, -1, -1, -1]);
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-1');
  await page.keyboard.press('Home');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-4');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-4', 'The first row stays first');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-6');
  await page.keyboard.press('Enter');
  assert.equal(await detail.getAttribute('data-helper-agent'), 'helper-6', 'Enter opens the row');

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

  // L17: a failure the plugin lets restart has a restart button; its actions are the common icon buttons, in one row at the
  // end of the state line beside the state and time (helper screen D), each named in its tip.
  await open('helper:loop-5');
  const restart = detail.locator('.helper-detail-state .helper-detail-tools .helper-restart');
  assert.equal(await restart.count(), 1);
  assert.match(await restart.getAttribute('class'), /af-icon-button/);
  assert.match(await restart.getAttribute('title'), /Restart$/);
  await restart.click();
  assert.deepEqual(await sent('workflow.restart'), [{ type: 'workflow.restart', workAgentId: 'helper-5', loopId: 'loop-5' }]);
  assert.equal(await restart.isDisabled(), true, 'A restart in flight is not sent twice');
  await open('helper:loop-3');
  assert.match(await detail.locator('.helper-detail-tools .task-flow-stop').getAttribute('class'), /af-icon-button/);
  assert.deepEqual(await detail.locator('.helper-detail-tools .af-icon-button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label').replace(/^.* · /, ''))),
    ['Request', 'View logs', 'Open chat', 'Stop'], 'Its documents and sessions, then stop, as one row of icons');
  assert.equal(await detail.locator('.helper-links, .helper-detail-link').count(), 0, 'No second row of text buttons');
  const toolRow = await detail.evaluate(panel => {
    const box = node => node.getBoundingClientRect(), state = panel.querySelector('.helper-detail-state'), tools = panel.querySelector('.helper-detail-tools');
    return { state: box(panel.querySelector('.helper-detail-label')).top, time: box(state.querySelector('.helper-detail-time')).top, tools: box(tools).top,
      toolsHeight: box(tools).height, buttons: [...tools.querySelectorAll('.af-icon-button')].map(node => box(node).top) };
  });
  assert.ok(Math.abs(toolRow.state - toolRow.time) < 4 && toolRow.toolsHeight < 40 && new Set(toolRow.buttons.map(Math.round)).size === 1, 'state, time and tools share one line ' + JSON.stringify(toolRow));
  await detail.locator('.helper-detail-tool[data-link="logs"]').click();
  assert.deepEqual((await sent('control.logs.open')).at(-1), { type: 'control.logs.open', agentId: 'helper-3', runId: 'run-3' });
  assert.equal(await detail.locator('.helper-restart').count(), 0, 'Only a failure restarts');
  // Recent steps (helper UI 2026-12-06): oldest first above what it says now, one line each with a state mark and the
  // time the host saw it; the newest one at work turns; nothing folds.
  const steps = detail.locator('.helper-steps .helper-step');
  assert.equal(await detail.locator('.helper-steps').getAttribute('aria-label'), 'Recent steps');
  assert.equal(await steps.count(), 3);
  assert.deepEqual(await steps.locator('.af-state-mark').evaluateAll(marks => marks.map(mark => mark.dataset.kind)), ['done', 'failed', 'working']);
  assert.deepEqual(await steps.evaluateAll(items => items.map(item => Boolean(item.querySelector('time')))), [true, true, false], 'A step from the backlog has no time');
  assert.match(await steps.nth(0).locator('.helper-step-text').textContent(), /a\.js/);
  assert.ok(await detail.evaluate(panel => Boolean(panel.querySelector('.helper-steps').compareDocumentPosition(panel.querySelector('.helper-result')) & Node.DOCUMENT_POSITION_FOLLOWING)),
    'The steps come before what it says now');
  assert.equal(await detail.locator('details').count(), 0, 'Nothing folds in the detail');

  // L10: an ended helper's result says how many files it changed and whether it ran checks, with its words on them; each
  // file is listed with its added and removed lines (the host's reading, asked once) and opens its diff (helper UI 2026-12-06).
  await open('helper:loop-2');
  const receipt = detail.locator('.helper-receipt');
  assert.deepEqual(await receipt.locator('span').allTextContents(), ['2 files changed', '·', 'Checks: run']);
  assert.equal(await detail.locator('.helper-checks-reason').textContent(), 'npm test passed');
  assert.deepEqual(await sent('helper.changes.request'), [{ type: 'helper.changes.request', key: 'helper-2/run-2', paths: ['src/a.js', 'src/b.js'] }]);
  const changed = detail.locator('.helper-change');
  assert.deepEqual(await changed.evaluateAll(nodes => nodes.map(node => [node.querySelector('.helper-change-name').textContent, node.querySelector('.helper-change-folder').textContent])),
    [['a.js', 'src'], ['b.js', 'src']]);
  assert.equal(await changed.nth(0).locator('.helper-change-lines').textContent(), '', 'No counts until the host answers');
  await emit({ type: 'helper.changes', key: 'helper-2/run-2', files: [{ path: 'src/a.js', added: 12, removed: 3 }, { path: 'src/b.js' }] });
  assert.equal(await changed.nth(0).locator('.helper-change-lines').textContent(), '+12−3');
  assert.equal(await changed.nth(0).getAttribute('aria-label'), 'Show the changes of src/a.js, 12 lines added, 3 removed');
  assert.equal(await changed.nth(1).locator('.helper-change-lines').textContent(), '', 'A file the working tree no longer shows changed has no counts');
  await changed.nth(0).click();
  assert.deepEqual(await sent('helper.change.open'), [{ type: 'helper.change.open', path: 'src/a.js' }]);
  await list();
  assert.equal(await changed.nth(0).locator('.helper-change-lines').textContent(), '+12−3', 'A refresh keeps the counts');
  assert.equal((await sent('helper.changes.request')).length, 1, 'and asks no more');
  assert.match(await detail.locator('.helper-detail-tools .task-flow-dismiss').getAttribute('class'), /af-icon-button/);

  // L15: in high contrast the selected row has an outline and the spinner keeps its contrast colours.
  await page.locator('#helper-dock-back').click();
  await page.evaluate(() => { document.body.className = 'vscode-high-contrast'; });
  const selected = page.locator('#helper-dock-list .af-list-row[aria-selected="true"]');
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

  // L19: a reopened chat that had helpers shows its dock, loading, until the host's first list.
  await page.waitForFunction(() => window.saved.helperColumn?.known === 6);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('#helper-dock').isVisible(), true, 'The dock is kept while the list loads');
  assert.equal(await page.locator('#helper-dock-list .helper-dock-loading').count(), 1);
  await init();
  await list();
  assert.equal(await page.locator('#helper-dock-list .helper-dock-loading').count(), 0);
  assert.equal(await rows.count(), 6);

  // Quick actions (helper UI 2026-12-06): a row pointed at or focused shows one icon button for what its state asks next —
  // answer a question, restart a failure the plugin allows, stop one at work, review an ended one's changed files (helper
  // screen B) or else show its result. Tab reaches the focused row's button; each is named for the helper and the action.
  const items = page.locator('#helper-dock-list .helper-dock-item');
  assert.deepEqual(await items.evaluateAll(nodes => nodes.map(node => node.querySelector('.helper-quick')?.dataset.quick || '')),
    ['stop', 'stop', 'answer', 'restart', 'changes', 'result']);
  const quick = index => items.nth(index).locator('.helper-quick');
  const opacity = index => quick(index).evaluate(node => getComputedStyle(node).opacity);
  await page.mouse.move(0, 0);
  assert.equal(await opacity(3), '0', 'Hidden until the row is pointed at or focused');
  await rows.nth(3).hover();
  assert.equal(await opacity(3), '1', 'Pointing at the row shows it');
  assert.equal(await items.nth(3).locator('.af-list-row-meta').evaluate(node => getComputedStyle(node).visibility), 'hidden', 'in place of the time');
  assert.equal(await quick(3).getAttribute('aria-label'), 'Restart Helper 5 · Explore · Helper task 5 with a long title that needs a second line to be read whole');
  await quick(3).click();
  assert.deepEqual((await sent('workflow.restart')).at(-1), { type: 'workflow.restart', workAgentId: 'helper-5', loopId: 'loop-5' });
  assert.equal(await quick(3).isDisabled(), true, 'A restart in flight is not sent twice');
  await rows.nth(0).hover();
  assert.match(await quick(0).getAttribute('aria-label'), /^Stop Helper 4 · Explore/);
  await quick(0).click();
  assert.deepEqual((await sent('task.stop')).at(-1), { type: 'task.stop', workflowId: 'flow-4', taskId: 'task-4', workAgentId: 'helper-4', loopId: 'loop-4' });
  assert.equal(await quick(0).isDisabled(), true, 'The stop in flight is the task\'s own');
  assert.equal(await page.locator('#helper-dock-detail').isHidden(), true, 'A quick action does not open the row');
  // Keyboard: Tab from the focused row reaches its button; Enter on an answer opens the question with its box focused.
  const stop = await rows.evaluateAll(nodes => nodes.findIndex(node => node.tabIndex === 0));
  await rows.nth(stop).focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('helper-quick')), true, 'Tab reaches the focused row\'s button');
  assert.equal(await opacity(stop), '1', 'Focus shows it');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.helperKey), 'helper:loop-6');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Answer Helper 6 · Explore · Helper task 6 with a long title that needs a second line to be read whole');
  await page.keyboard.press('Enter');
  assert.equal(await detail.getAttribute('data-helper-agent'), 'helper-6');
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('helper-answer-field')), true, 'Answering focuses the answer box');
  await page.keyboard.press('Escape');
  await rows.nth(4).hover();
  // The fixture's companion sprite sits over this corner; the click goes to the button itself.
  await quick(4).dispatchEvent('click');
  assert.equal(await detail.getAttribute('data-helper-agent'), 'helper-2', 'Result opens the ended helper');
  await page.locator('#helper-dock-back').click();

  // Each state's row (pointed at, with its quick action) and detail in the dark and light themes, for the visual review.
  const path = require('node:path');
  const shots = require('../support/artifact-output.cjs').artifactDirectory('helper-dock', process.env.AF_MODE_ARTIFACT_DIR);
  const shoot = name => page.locator('.composer-region').screenshot({ path: path.join(shots, name + '.png') });
  // The fixture's companion sprite sits over the rows' end, where the quick action shows; it is left out of the captures.
  await page.evaluate(() => { const layer = document.getElementById('companion-layer'); if (layer) layer.hidden = true; });
  for (const theme of ['dark', 'light']) {
    // The VS Code Modern theme colours the real-records renderer uses, so the light capture is light.
    await page.evaluate(({ theme, values }) => {
      document.body.className = 'vscode-' + theme;
      for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
    }, { theme, values: require('./real-helpers.cjs').THEMES[theme] });
    for (const [kind, index] of [['working', 1], ['question', 2], ['failed', 3], ['done', 4]]) {
      if (await page.locator('#helper-dock-back').isVisible()) await page.locator('#helper-dock-back').click();
      await rows.nth(index).hover();
      await shoot('helper-dock-list-' + kind + '-' + theme);
      await rows.nth(index).dispatchEvent('click');
      if (kind === 'done') await emit({ type: 'helper.changes', key: 'helper-2/run-2', files: [{ path: 'src/a.js', added: 12, removed: 3 }, { path: 'src/b.js', added: 40, removed: 0 }] });
      await page.mouse.move(0, 0);
      await shoot('helper-dock-detail-' + kind + '-' + theme);
    }
  }
  await page.locator('#helper-dock-back').click();
  await page.evaluate(values => {
    document.body.className = 'vscode-dark';
    for (const key of Object.keys(values)) document.documentElement.style.removeProperty(key);
  }, require('./real-helpers.cjs').THEMES.light);

  // An interview question and the helpers together: the question stays closest to the composer, the dock right above it.
  const table = '| 선택지 | 결정 | 장점 | 단점 |\n|---|---|---|---|\n| 1 | 집 | 조용함 | 고립 |\n| 2 | 사무실 | 협업 | 소음 |';
  await emit({ type: 'chat.assistant', text: '**질문 [1/3]:** 어디에서 일하시겠습니까?\n\n' + table, phase: 'final', runId: 'interview-with-helpers' });
  for (const width of [1400, 400]) {
    await page.setViewportSize({ width, height: 800 });
    const order = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const dock = box('#helper-dock'), interview = box('#interview-dock'), composer = box('.composer'), timeline = box('.timeline-region');
      return { dockTop: dock.top, dockBottom: dock.bottom, interviewTop: interview.top, interviewBottom: interview.bottom, interviewHeight: interview.height,
        composerTop: composer.top, timelineBottom: timeline.bottom, timelineHeight: timeline.height,
        next: document.getElementById('helper-dock').nextElementSibling?.id };
    });
    assert.ok(order.interviewHeight > 0 && order.next === 'interview-dock', width + 'px: the interview is open next to the dock ' + JSON.stringify(order));
    assert.ok(order.dockTop >= order.timelineBottom - 1 && order.dockBottom <= order.interviewTop + 1 && order.interviewBottom <= order.composerTop + 1,
      width + 'px: conversation, helpers, question, composer ' + JSON.stringify(order));
    assert.ok(order.timelineHeight >= 120, width + 'px: the conversation keeps room ' + JSON.stringify(order));
  }
  console.log('Helper dock actions passed');
};

// A failed helper whose task Main gave to another helper (single chat 2026-12-08, 사용자님's answer "1"): the plugin links
// them (`retriedBy`, from `loop.py start --retry-of`). The failed row keeps its failure and says "Retried → Helper N"; it
// is not counted as failed in the dock or in the status bar's "Helpers failed". A failure nobody took over, or one whose
// taker is not one of this chat's helpers, still counts; nothing is linked by the same title alone.
exports.checkHelperDockRetry = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const loop = (id, status, extra = {}) => {
    const run = { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status: status === 'active' ? 'running' : status === 'completed' ? 'completed' : 'failed',
      workProfile: 'explore', startedAt: at(-30), ...(status === 'active' ? { activity: 'Reading ' + id + '.' } : { finishedAt: at(-20 + id) }) };
    return { loopId: 'loop-' + id, workAgentId: 'helper-' + id, taskMode: 'work', status, parentAgentId: 'main-retry', dispatchedAt: at(-40 + id), updatedAt: run.finishedAt || at(-1),
      workflow: { id: 'flow-' + id, title: extra.title || 'Helper task ' + id, index: 0, tasks: [{ id: 'task-' + id, title: extra.title || 'Helper task ' + id, workRunId: run.runId,
        workStatus: run.status, workRun: run, workProfile: 'explore' }] }, ...extra };
  };
  const link = id => ({ workAgentId: 'helper-' + id, loopId: 'loop-' + id });
  // 1 failed and 2 took it over; 3 failed with the same title as 4 but no link; 5 failed and names a loop of no helper here.
  const flows = [loop(1, 'runtime-error', { terminalReason: { message: 'Check failed.' }, retriedBy: [link(2)], taskActions: { canRestart: { allowed: true } } }),
    loop(2, 'active', { retryOf: link(1) }), loop(3, 'runtime-error', { title: 'Same title' }), loop(4, 'completed', { title: 'Same title' }),
    loop(5, 'runtime-error', { retriedBy: [{ workAgentId: 'helper-elsewhere', loopId: 'loop-elsewhere' }] })];
  const list = shown => emit({ type: 'agents.list', agents: [], workflows: shown, workflowsComplete: true,
    helperNumbers: { 'main-retry': Object.fromEntries(flows.map((flow, index) => [flow.workAgentId, index + 1])) } });
  const rows = page.locator('#helper-dock-list .af-list-row');
  const row = id => page.locator('#helper-dock-list .af-list-row[data-helper-key="helper:loop-' + id + '"]');
  const status = () => page.locator('#status-bar [data-item-id="status"]').innerText();
  const badges = () => page.locator('#helper-dock-counts .af-badge').allTextContents();

  await page.setViewportSize({ width: 1200, height: 800 });
  await emit({ type: 'chat.init', agentId: 'main-retry', role: 'main', runtimeAvailable: true });
  await list(flows);
  // The one at work first, then failures not taken over, then the ended ones with the handed-over failure among them.
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.dataset.helperKey)),
    ['helper:loop-2', 'helper:loop-5', 'helper:loop-3', 'helper:loop-4', 'helper:loop-1']);
  assert.deepEqual(await badges(), ['Failed 2', 'Working 1']);
  assert.match(await status(), /Helpers failed: 2/);
  // The handed-over row keeps its failure mark and says which helper took it over, with the reason and time in the tip.
  assert.equal(await row(1).locator('.af-state-mark').getAttribute('data-kind'), 'failed');
  assert.equal(await row(1).locator('.af-list-row-meta').textContent(), 'Retried → Helper 2');
  assert.match(await row(1).locator('.af-list-row-meta').getAttribute('title'), /^This task was handed to Helper 2, so it is not counted as failed\nEnded /);
  assert.match(await row(1).getAttribute('title'), /\nRetried → Helper 2$/);
  for (const id of [3, 5]) assert.doesNotMatch(await row(id).innerText(), /Retried/, 'helper ' + id + ' is not linked');
  // Its record stays: the detail still shows the failure.
  await row(1).click();
  assert.equal(await page.locator('#helper-dock-detail .helper-result.helper-failure').textContent(), 'Check failed.');
  await page.locator('#helper-dock-back').click();
  // Once every failure is taken over or gone, nothing is counted as failed.
  await list([flows[0], flows[1], flows[3]]);
  assert.deepEqual(await badges(), ['Working 1']);
  assert.doesNotMatch(await status(), /failed/i);
  // In Korean, as 사용자님 reads it.
  const language = async value => {
    const settings = require('./settings-fit.cjs');
    if (!await page.locator('#status-settings').isVisible()) await settings.openRecoveryPreferences(page);
    await page.locator('#settings-tab-general').click();
    await page.locator('#ui-language').selectOption(value);
    await settings.openRecoveryPreferences(page);
  };
  await language('ko');
  await list(flows);
  assert.equal(await row(1).locator('.af-list-row-meta').textContent(), '다시 시도 → 보조자 2');
  assert.match(await status(), /보조자 실패 2명/);
  await language('en');
  console.log('Helper dock retry passed');
};
