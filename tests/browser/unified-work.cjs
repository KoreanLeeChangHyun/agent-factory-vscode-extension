const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkUnifiedWork(page, { labelsOnly = false } = {}) {
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const checkColumns = async (rows, minimumGap) => {
    const columns = await rows.locator('.work-query-head').evaluateAll(heads => heads.map(head => [...head.children].map(cell => {
      const box = cell.getBoundingClientRect(); return { left: box.left, right: box.right };
    })));
    for (const cells of columns) for (let i = 1; i < cells.length; i++) {
      assert.ok(cells[i].left - cells[i - 1].right >= minimumGap - 0.5, 'Query, performer and documents retain distinct column gaps');
      assert.ok(Math.abs(cells[i].left - columns[0][i].left) < 1, 'Every query uses the same column alignment');
    }
  };
  await emit({ type: 'control.center.project', view: 'flow' });
  const chats = [{ chatId: 'chat-main', title: 'UI 통합', routes: [{ messageId: 'm1', producer: 'host', revision: 1, request: '작업 화면 통합', agentId: 'main-a', status: 'completed' }],
    outputs: [{ id: 'o1', producer: 'host', revision: 1, runs: [{ agentId: 'main-a', runId: 'main-run', messageIds: ['m1'], request: '작업 화면 통합', status: 'completed', final: true, text: '배정 완료' }] }] }];
  chats[0].routes[0].request += '\n아주 긴 사용자 질의의 원문입니다. '.repeat(100);
  chats[0].sessionRole = 'conductor'; chats[0].outputs[0].runs[0].taskMode = 'direct';
  Object.assign(chats[0].outputs[0].runs[0], { model: 'gpt-6-astra', reasoningEffort: 'high' });
  chats.push({ chatId: 'solo-chat', title: 'UI 통합', sessionRole: 'soloist', routes: [{ messageId: 'solo-message', producer: 'host', revision: 1, request: '단독자 요청', agentId: 'solo-agent', status: 'completed' }], outputs: [] });
  await emit({ type: 'control.flow.snapshot', chats });
  const tasks = { type: 'project.tasks', domains: {domains:[{id:'ui',name:'화면'},{id:'docs',name:'문서'},{id:'empty',name:'빈 도메인'}],assignments:{'worker-a':{domainId:'ui'},'worker-b':{domainId:'docs'}}}, entries: [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [{ id: 't1', title: '목록과 대화 연결', workStatus: 'running', runs: [
    { agentId: 'worker-a', runId: 'attempt-0', parentRunId: 'main-run', role: 'work', status: 'failed' },
    { agentId: 'worker-a', runId: 'attempt-1', parentRunId: 'main-run', role: 'work', status: 'failed', result: { availability: 'recorded', summary: '실패 원인 보고' } },
    { agentId: 'worker-b', runId: 'attempt-2', parentRunId: 'main-run', role: 'work', status: 'running' }
  ] }] }], team: { status: 'ok', workers: [{ agentId: 'unlinked', latestRun: { runId: 'standalone', status: 'completed' } }] } };
  tasks.entries[0].tasks.push({ id: 'legacy-task', title: '질의 연결이 없는 과거 작업', workStatus: 'completed', runs: [
    { agentId: 'legacy-worker', runId: 'legacy-run', role: 'work', status: 'completed' }
  ] });
  tasks.modelAliases = { 'gpt-6-astra': '6-astra', 'gpt-6-sol': '6-sol', 'claude-opus-5-5': 'opus-5.5' };
  Object.assign(tasks.entries[0].tasks[0].runs[1], { model: 'claude-opus-5-5', provider: 'claude', reasoningEffort: 'medium', workProfile: 'work' });
  Object.assign(tasks.entries[0].tasks[0].runs[2], { model: 'gpt-6-sol', provider: 'codex', reasoningEffort: 'low', workProfile: 'explore' });
  await emit(tasks);
  const graph = page.locator('.flow-graph');
  assert.equal(await page.locator('.flow-grouping, [data-flow-grouping]').count(), 0, 'Grouping switches are removed');
  const labelRow = graph.locator('[data-kind="conductor"][data-session-id="main-a"]');
  const labelButton = labelRow.locator('.work-session-label');
  // A conductor session's label is a plain name the Human gives it; work-area domains were removed (2026-11-05).
  await labelButton.click();
  const labelInput = labelRow.locator('.work-label-editor input');
  assert.equal(await labelRow.locator('.work-label-editor select').count(), 0, 'no domain choice remains');
  await labelInput.fill('화면 "<img src=x>"');
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await labelInput.inputValue(), '화면 "<img src=x>"', 'Live updates preserve the label draft');
  assert.ok(await labelInput.evaluate(input => document.activeElement === input));
  const sentLabels = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'work.session.label'));
  const beforeComposition = (await sentLabels()).length;
  await labelInput.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert.equal((await sentLabels()).length, beforeComposition, 'IME confirmation never submits a partial label');
  await labelInput.press('Enter');
  const labelRequest = (await sentLabels()).at(-1);
  assert.deepEqual(labelRequest, { type: 'work.session.label', chatId: 'chat-main', agentId: 'main-a', label: '화면 "<img src=x>"' });
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => String(message.type).startsWith('domain.'))), false, 'no domain is created');
  assert.ok(await labelInput.isDisabled());
  await emit({ ...labelRequest, type: 'work.session.label.result', error: '라벨 저장 실패' });
  assert.equal(await labelRow.locator('[role="alert"]').textContent(), '라벨 저장 실패');
  assert.equal(await labelInput.inputValue(), labelRequest.label);
  assert.equal(await labelInput.isDisabled(), false);
  await labelRow.getByRole('button', { name: '저장', exact: true }).click();
  chats[0].sessionLabels = { 'main-a': labelRequest.label };
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ ...labelRequest, type: 'work.session.label.result' });
  assert.equal(await labelButton.textContent(), labelRequest.label);
  assert.equal(await labelButton.locator('img').count(), 0, 'Labels render as text');
  await labelButton.click(); await labelInput.fill('취소할 이름'); await labelInput.press('Escape');
  assert.equal(await labelButton.textContent(), labelRequest.label, 'Escape keeps the saved label');
  await labelButton.click();
  await page.setViewportSize({ width: 360, height: 650 });
  for (const control of await labelRow.locator('.work-label-editor input, .work-label-editor button').all()) {
    const box = await control.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 360, 'Label controls remain visible on a narrow screen');
  }
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'session-label-editor.png') });
  await labelInput.fill(''); await labelInput.press('Enter');
  assert.equal((await sentLabels()).at(-1).label, '', 'an empty name clears the label');
  chats[0].sessionLabels = {};
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ ...labelRequest, type: 'work.session.label.result', label: '' });
  assert.equal(await labelButton.textContent(), '+ 이름');
  await page.setViewportSize({ width: 1400, height: 950 });
  chats[0].sessionLabels['main-a'] = '화면 담당';
  await emit({ type: 'control.flow.snapshot', chats });
  await page.locator('[data-flow-focus="graph-search"]').fill('화면 담당');
  assert.equal(await labelRow.count(), 1, 'Search finds a session by its label');
  await page.locator('[data-flow-focus="graph-search"]').fill('');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'worker.chat.open')), [], 'Editing labels never opens a session');
  await page.setViewportSize({ width: 1400, height: 950 });
  if (labelsOnly) {
    chats[0].routes.push({ messageId: 'label-internal', agentId: 'main-a-c1', request: '런타임 질문', status: 'completed', producer: 'host', revision: 1 });
    chats[0].sessionLabels['main-a-c1'] = '런타임 담당';
    await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ ...window.saved, flowGrouping: 'domain' })));
    await page.reload();
    await emit({ type: 'control.center.project', view: 'flow' });
    await emit({ type: 'control.flow.snapshot', chats });
    assert.equal(await page.locator('.flow-grouping, [data-kind="domain"]').count(), 0, 'Old grouping preferences cannot restore the removed view');
    assert.deepEqual(await graph.locator('[data-kind="conductor"] .work-session-label').allTextContents(), ['화면 담당', '런타임 담당']);
    await page.locator('[data-flow-focus="graph-search"]').fill('런타임 담당');
    assert.deepEqual(await graph.locator('[data-kind="conductor"]').evaluateAll(rows => rows.map(row => row.dataset.sessionId)), ['main-a-c1']);
    await page.locator('[data-flow-focus="graph-search"]').fill('');
    await graph.locator('[data-session-id="main-a-c1"] .work-session-label').click();
    const internal = graph.locator('[data-kind="conductor"][data-session-id="main-a-c1"]');
    await internal.locator('select').selectOption('new'); await internal.locator('input').fill('화면 담당'); await internal.locator('input').press('Enter');
    assert.equal((await sentLabels()).at(-1).agentId, 'main-a-c1', 'Editing an internal session cannot target the primary');
    chats[0].sessionLabels['main-a-c1'] = '화면 담당';
    await emit({ type: 'control.flow.snapshot', chats });
    await emit({ type: 'work.session.label.result', chatId: 'chat-main', agentId: 'main-a-c1', label: '화면 담당' });
    assert.equal(await graph.locator('[data-kind="conductor"]').count(), 2, 'Duplicate labels never merge session identities');
    assert.deepEqual(await graph.locator('[data-kind="conductor"] .work-session-name').allTextContents(), ['UI 통합', 'UI 통합'], 'Session names do not include internal identifiers');
    assert.ok((await internal.locator('.work-session-name').getAttribute('title')).includes('main-a-c1'), 'The full identity remains available on hover');
    await internal.locator('.work-session-name').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'requests.reveal').at(-1)), { type: 'requests.reveal', chatId: 'chat-main', messageId: 'label-internal', runIds: [] }, 'Matching names still open the correct session query');
    chats[0].title = '지휘자';
    await emit({ type: 'control.flow.snapshot', chats });
    assert.deepEqual(await graph.locator('[data-kind="conductor"] .work-session-name').allTextContents(), ['지휘자', '지휘자'], 'Unnamed sessions show their role without a number');
    assert.equal(await graph.locator('[data-kind="conductor"] .work-session-kind').count(), 0, 'The fallback role is not repeated');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => {
        const light = theme === 'light', root = document.documentElement;
        root.dataset.afTheme = 'auto'; document.body.className = 'vscode-' + theme;
        for (const [key, value] of Object.entries({ foreground: light ? '#333333' : '#d4d4d4', 'editor-foreground': light ? '#333333' : '#d4d4d4',
          'editor-background': light ? '#ffffff' : '#1e1e1e', 'editorWidget-background': light ? '#f3f3f3' : '#252526',
          'input-background': light ? '#ffffff' : '#313131', descriptionForeground: light ? '#666666' : '#999999',
          'panel-border': light ? '#cccccc' : '#454545', 'widget-border': light ? '#cccccc' : '#454545',
          'badge-background': light ? '#c4c4c4' : '#4d4d4d', 'badge-foreground': light ? '#333333' : '#ffffff',
          'textLink-foreground': light ? '#006ab1' : '#3794ff' })) root.style.setProperty('--vscode-' + key, value);
      }, theme);
      await page.setViewportSize({ width: 465, height: 556 });
      await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'session-labels-' + theme + '.png'), animations: 'disabled' });
    }
    await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
    return;
  }
  assert.equal(await graph.getAttribute('role'), 'tree');
  assert.equal(await graph.locator('[data-kind="conductor"]').count(), 1, 'Requests share their recorded conductor session');
  assert.equal(await graph.locator('[data-kind="user"]').count(), 0, 'The overview starts with conductor sessions');
  assert.equal(await graph.locator('[data-session-id="solo-agent"]').count(), 0, 'Soloist chats do not create a separate layer');
  assert.ok(!(await graph.locator('[data-kind="conductor"] .work-session-head').textContent()).includes('단독자'), 'A conductor’s direct reply does not relabel its session');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1, 'Each query is immediately visible under its owning session');
  // Under the queries, the performers this conductor called, one row each with its live run first (Human request
  // 2026-11-07); a roster record with no task of this conductor is not one of them.
  assert.deepEqual(await graph.locator('[role="treeitem"]').evaluateAll(rows => rows.map(row => row.dataset.kind)),
    ['conductor', 'request', 'performer-group', 'performer', 'performer', 'performer'], 'Performers are listed once each, under their conductor');
  assert.deepEqual(await graph.locator('[data-kind="performer-group"] ~ [data-kind="performer"][data-performer-link]').evaluateAll(rows => rows.map(row => row.dataset.runId)),
    ['attempt-2', 'attempt-1', 'legacy-run'], 'The running performer leads; each row shows its latest run');
  assert.equal(await graph.locator('[data-session-id="unlinked"]').count(), 0, 'A roster record outside this conductor adds no row');
  assert.match(await graph.locator('[data-kind="performer-group"]').innerText(), /수행자 3/);
  const confirmed = { chatId: 'confirmed-chat', title: '확인한 세션', sessionRole: 'conductor', acknowledged: { 'confirmed-message': '2026-10-24T01:00:00Z' },
    routes: [{ messageId: 'confirmed-message', producer: 'host', revision: 1, request: '확인한 질의', agentId: 'confirmed-agent', status: 'completed' }],
    outputs: [{ id: 'confirmed-output', producer: 'host', revision: 1, runs: [{ agentId: 'confirmed-agent', runId: 'confirmed-run', messageIds: ['confirmed-message'], request: '확인한 질의', status: 'completed', final: true, text: '확인한 답변' }] }] };
  await emit({ type: 'control.flow.snapshot', chats: [...chats, confirmed] });
  assert.equal(await graph.locator('[data-session-id="confirmed-agent"]').count(), 0, 'Snapshot confirmation metadata hides reviewed history even without a ledger refresh');
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await graph.locator('[data-kind="router"]').count(), 0, 'The tree includes only the user query, conductor and performers');
  const footer = page.locator('.work-pending'), pendingRows = footer.locator('.work-pending-row');
  assert.equal(await footer.isVisible(), false, 'An empty routing footer consumes no work-screen space');
  assert.equal(await page.locator('.work-status-footer').textContent(), '미분배 0', 'The status bar remains available with no pending queries');
  const pending = { chatId: 'unassigned-chat', title: '미배정 질의', routes: ['waiting', 'running', 'failed', 'cancelled'].map(status =>
    ({ messageId: status, request: '분배 상태 ' + status, status, producer: 'host', revision: 1 })), outputs: [] };
  await emit({ type: 'control.flow.snapshot', chats: [...chats, pending] });
  assert.equal(await graph.locator('[data-kind="unassigned"]').count(), 0, 'Before-assignment rows leave the conductor tree');
  assert.deepEqual(await pendingRows.evaluateAll(rows => rows.map(row => row.dataset.status)), ['waiting', 'running', 'failed', 'cancelled'], 'Routing states share one chronological footer without relabeling failures as waiting');
  assert.equal(await footer.getByLabel('미분배 표시 수', { exact: true }).inputValue(), '5');
  const failedQuery = pendingRows.filter({ has: page.getByRole('button', { name: '분배 상태 failed', exact: true }) });
  assert.match(await failedQuery.locator('.work-pending-state').getAttribute('aria-label'), /분배 실패/);
  assert.equal(await failedQuery.locator(':scope > *').count(), 3, 'Failed queries expose recovery controls beside the original query');
  const retry = failedQuery.locator('[data-pending-action="retry"]'), remove = failedQuery.locator('[data-pending-action="remove"]');
  assert.equal(await retry.textContent(), '다시 보내기');
  assert.equal(await remove.textContent(), '삭제');
  assert.equal(await pendingRows.filter({ has: page.getByRole('button', { name: '분배 상태 running', exact: true }) }).locator('[data-pending-action]').count(), 0, 'Routing in progress has no destructive or replay controls');
  await retry.click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(item => item.type === 'work.pending.action' && item.action === 'retry' && item.chatId === 'unassigned-chat' && item.messageId === 'failed')));
  assert.equal(await retry.isDisabled(), true); assert.equal(await remove.isDisabled(), true);
  await emit({ type: 'work.pending.result', chatId: 'unassigned-chat', messageId: 'failed', action: 'retry', error: 'offline' });
  assert.equal(await retry.isEnabled(), true, 'A failed recovery leaves the item available for the next explicit choice');
  assert.equal(await failedQuery.getByRole('alert').textContent(), 'offline');
  assert.equal(await failedQuery.getByRole('alert').isVisible(), true, 'The failure belongs to the visible work row, not the hidden control panel');
  assert.equal(await retry.getAttribute('aria-describedby'), await failedQuery.getByRole('alert').getAttribute('id'));
  await remove.focus(); await page.keyboard.press('Enter');
  assert.equal(await failedQuery.getByRole('alert').count(), 0, 'A new explicit action clears the previous failure');
  assert.ok(await page.evaluate(() => window.sentMessages.some(item => item.type === 'work.pending.action' && item.action === 'remove' && item.chatId === 'unassigned-chat' && item.messageId === 'failed')));
  assert.equal(await failedQuery.count(), 1, 'Deletion waits for host confirmation');
  await emit({ type: 'work.pending.result', chatId: 'unassigned-chat', messageId: 'failed', action: 'remove', error: 'offline' });
  assert.ok((await failedQuery.boundingBox()).height > 22, 'The error is allowed its own line below the compact controls');
  await failedQuery.locator('.work-query-title').click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(item => item.type === 'requests.reveal' && item.chatId === 'unassigned-chat' && item.messageId === 'failed')), 'A pending query opens its exact original conversation');
  await page.setViewportSize({ width: 850, height: 650 });
  const footerBox = await footer.boundingBox(), surfaceBox = await page.locator('.conductor-flow').boundingBox(), statusBox = await page.locator('.work-status-footer').boundingBox();
  assert.equal(statusBox.height, 22, 'The work status bar shares the chat status bar height');
  assert.ok(Math.abs(statusBox.y + statusBox.height - surfaceBox.y - surfaceBox.height) < 2, 'The status bar sits at the screen bottom, outside the tree scroll area');
  assert.equal(statusBox.y - footerBox.y - footerBox.height, 12, 'The pending panel keeps the same bottom gap as the chat composer');
  assert.equal(footerBox.x - surfaceBox.x, 12, 'The pending panel keeps the same side inset as the chat composer');
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'routing-status-groups.png') });
  await remove.click();
  pending.dismissed = { failed: true }; pending.routes = pending.routes.filter(route => route.messageId !== 'failed');
  await emit({ type: 'control.flow.snapshot', chats: [...chats, pending] });
  await emit({ type: 'work.pending.result', chatId: 'unassigned-chat', messageId: 'failed', action: 'remove' });
  assert.equal(await failedQuery.count(), 0, 'Confirmed deletion removes an already-cached failed route');
  assert.equal(await pendingRows.count(), 3, 'Sibling queries remain in the pending list');
  assert.equal(await page.locator('.work-status-footer').textContent(), '미분배 3');
  await page.reload();
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats: [...chats, pending] });
  await emit(tasks);
  assert.equal(await failedQuery.count(), 0, 'Reloading the persisted snapshot cannot resurrect the deleted message');
  const manyPending = { chatId: 'pending-many', title: '분배 전', outputs: [], routes: Array.from({ length: 8 }, (_, index) => ({
    messageId: 'p' + index, request: '배정 전 ' + index + ' 긴 질의 '.repeat(80), status: ['failed', 'waiting', 'running'][index % 3], producer: 'host', revision: 1
  })) };
  await emit({ type: 'control.flow.snapshot', chats: [...chats, manyPending] });
  const pendingIds = () => pendingRows.evaluateAll(rows => rows.map(row => JSON.parse(row.dataset.nodeId).at(-1)));
  assert.deepEqual(await pendingIds(), ['p3', 'p4', 'p5', 'p6', 'p7'], 'The footer defaults to five latest queries with the latest at the bottom');
  const pendingLimit = footer.getByLabel('미분배 표시 수', { exact: true });
  await pendingLimit.fill('2');
  assert.deepEqual(await pendingIds(), ['p6', 'p7']);
  assert.equal(await page.evaluate(() => window.saved.flowPendingLimit), 2, 'The footer limit is persisted independently');
  assert.equal(await page.getByLabel('세션당 질의 수', { exact: true }).inputValue(), '5');
  await footer.getByRole('button', { name: '전체 보기', exact: true }).click();
  assert.equal(await pendingRows.count(), 8, 'All records remain accessible without increasing the preview limit');
  assert.ok((await footer.locator('.work-pending-list').boundingBox()).height <= 44, 'View all scrolls within the configured two-row height');
  assert.ok(await footer.locator('.work-pending-list').evaluate(el => el.scrollHeight > el.clientHeight));
  await pendingRows.last().locator('.work-query-title').focus();
  manyPending.routes[0].status = 'running'; manyPending.routes[0].revision = 2; manyPending.routes[0].observedAt = '2099-01-01T00:00:00Z';
  await emit({ type: 'control.flow.snapshot', chats: [...chats, manyPending] });
  assert.deepEqual(await pendingIds(), Array.from({ length: 8 }, (_, i) => 'p' + i), 'A fresh status on an old query cannot reorder the footer');
  assert.ok(await pendingRows.last().locator('.work-query-title').evaluate(el => el === document.activeElement), 'Live updates preserve query focus');
  assert.equal(await graph.locator('[data-kind="domain"]').count(), 0, 'Session rows are the only grouping');
  await footer.getByRole('button', { name: '최근 보기', exact: true }).click();
  assert.deepEqual(await pendingIds(), ['p6', 'p7']);
  await pendingLimit.fill('5');
  await page.setViewportSize({ width: 360, height: 650 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'The footer stays inside a narrow work screen');
  assert.ok(await pendingRows.evaluateAll(rows => rows.every(row => Math.round(row.getBoundingClientRect().height) === 22)), 'Long pending queries remain one compact line');
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'pending-footer-mobile.png') });
  const previousTheme = await page.evaluate(() => document.documentElement.dataset.afTheme);
  for (const [theme, forcedColors, zoom] of [['agent-factory-blue', 'none', '1'], ['dark-modern', 'none', '1'], ['carbon-gray-100', 'none', '1'], ['radix-gray-blue', 'none', '1'], ['auto', 'active', '1'], ['dark-modern', 'none', '1.25']]) {
    await page.emulateMedia({ forcedColors });
    await page.evaluate(({ theme, zoom }) => { document.documentElement.dataset.afTheme = theme; document.documentElement.style.zoom = zoom; }, { theme, zoom });
    const recovery = pendingRows.locator('.work-pending-actions').last();
    assert.ok(await recovery.evaluate(el => {
      const box = el.getBoundingClientRect(), row = el.closest('.work-pending-row').getBoundingClientRect();
      return box.left >= row.left && box.right <= row.right && box.right <= innerWidth;
    }), 'Recovery choices remain visible in ' + theme + ' at zoom ' + zoom);
    assert.equal(await recovery.locator('button').count(), 2);
    await recovery.locator('button').first().focus();
    await page.keyboard.press('Tab');
    assert.ok(await recovery.locator('[data-pending-action="remove"]').evaluate(el => el === document.activeElement), 'Both choices are reachable in keyboard order');
    if (forcedColors === 'active' || zoom !== '1') await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'pending-actions-' + forcedColors + '-' + zoom + '.png') });
  }
  await page.emulateMedia({ forcedColors: 'none' });
  await page.evaluate(theme => { if (theme) document.documentElement.dataset.afTheme = theme; else delete document.documentElement.dataset.afTheme; document.documentElement.style.zoom = ''; }, previousTheme);
  await page.setViewportSize({ width: 850, height: 650 });
  manyPending.routes[7].agentId = 'main-assigned'; manyPending.routes[7].status = 'completed'; manyPending.routes[7].revision = 2;
  await emit({ type: 'control.flow.snapshot', chats: [...chats, manyPending] });
  assert.ok(!(await pendingIds()).includes('p7'), 'An assigned query leaves the footer');
  assert.equal(await graph.locator('[data-kind="conductor"][data-session-id="main-assigned"]').count(), 1);
  assert.ok(await graph.locator('[data-kind="request"]').evaluateAll(rows => rows.some(row => row._item.messageId === 'p7')), 'It appears under its actual assigned conductor');
  manyPending.routes = manyPending.routes.map(route => ({ ...route, agentId: 'main-assigned', status: 'completed', revision: 3 }));
  await emit({ type: 'control.flow.snapshot', chats: [...chats, manyPending] });
  assert.equal(await footer.isVisible(), false, 'The footer disappears once all remaining queries are assigned');
  await emit({ type: 'control.flow.snapshot', chats });
  await page.setViewportSize({ width: 1400, height: 950 });
  assert.equal(await graph.locator('[data-kind="conductor"]').getAttribute('aria-level'), '1');
  assert.equal(await graph.locator('[data-kind="request"]').getAttribute('aria-level'), '2');
  assert.equal(await page.getByLabel('세션당 질의 수', { exact: true }).inputValue(), '5');
  const conductor = graph.locator('[data-kind="conductor"]');
  const queryRow = graph.locator('[data-kind="request"]');
  assert.equal(await conductor.locator('.work-run-model').evaluate(el => el.firstChild.textContent), '모델 6-astra');
  assert.match(await conductor.locator('.work-run-model').getAttribute('title'), /gpt-6-astra\n추론 수준: 높음/);
  assert.equal(await conductor.locator('.work-session-head > .work-row-menu').count(), 0, 'Conductor rows show no conversation/execution/result buttons');
  assert.match(await queryRow.locator('.work-query-title').getAttribute('title'), /모델: gpt-6-astra\n추론 수준: 높음/);
  assert.equal(Math.round((await queryRow.boundingBox()).height), 22, 'A long query has exactly the same one-line height');
  assert.equal(await queryRow.locator('.work-query-title').evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap');
  assert.equal(await queryRow.locator('.work-query-head > *').count(), 5, 'Status, query, performer, request and report occupy five compact columns');
  await checkColumns(queryRow, 8);
  assert.equal(await queryRow.evaluate(el => getComputedStyle(el, '::before').borderInlineStartWidth), '1px', 'A visible guide connects the query to its parent');
  await queryRow.locator('.work-query-title').click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(item => item.type === 'requests.reveal' && item.chatId === 'chat-main' && item.messageId === 'm1')), 'The original query opens in its existing chat');
  await queryRow.locator('.work-query-performers > .work-cell-menu > button').click();
  const workerLinks = queryRow.locator('.work-query-performers [data-performer-link]');
  assert.deepEqual(await workerLinks.locator('.work-performer-name').allTextContents(), ['전문가', '탐색자'], 'Recorded performer types replace opaque identifiers');
  assert.match(await workerLinks.first().getAttribute('title'), /worker-a · attempt-1/);
  assert.deepEqual(await workerLinks.locator('.work-run-model').allTextContents(), ['opus-5.5', '6-sol']);
  assert.match(await workerLinks.first().getAttribute('title'), /claude-opus-5-5\n추론 수준: 보통/);
  assert.notEqual(await workerLinks.first().locator('.work-run-model').evaluate(el => getComputedStyle(el).color), await workerLinks.last().locator('.work-run-model').evaluate(el => getComputedStyle(el).color), 'Recorded providers use distinct model colors');
  await queryRow.locator('.work-query-performers [data-agent-id="worker-b"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'worker.chat.open').at(-1)), { type: 'worker.chat.open', agentId: 'worker-b', runId: 'attempt-2' }, 'A performer opens its real conversation tab, with the exact run');
  const requestCell = queryRow.locator('.work-query-doc').nth(0), reportCell = queryRow.locator('.work-query-doc').nth(1);
  await requestCell.locator('.work-cell-menu > button').click();
  await requestCell.getByRole('button', { name: '탐색자 · 1회차 · worker-b', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'team.run.open').at(-1)), { type: 'team.run.open', agentId: 'worker-b', runId: 'attempt-2', document: 'request' });
  assert.equal(await reportCell.locator('button').count(), 1, 'Only the performer with a report is listed; the conductor response is excluded');
  assert.equal(await reportCell.textContent(), '보고 1', 'A conductor response cannot create a spurious +1 report');
  await reportCell.getByRole('button', { name: '보고 1', exact: true }).click();
  const reportModal = page.locator('dialog.work-report-view[open]');
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'report-click.png') });
  assert.equal(await reportModal.isVisible(), true, 'The report link opens a modal above the work list');
  assert.equal(await reportModal.evaluate(dialog => dialog.matches(':modal')), true);
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'team.run.result').at(-1)), { type: 'team.run.result', agentId: 'worker-a', runId: 'attempt-1' });
  assert.equal(await page.evaluate(() => window.sentMessages.some(item => item.type === 'team.run.open' && item.document === 'result')), false, 'The report link does not open a file editor');
  assert.equal(await page.locator('.work-detail').isVisible(), false, 'Opening a report does not open the inline detail');
  const reportSize = await reportModal.boundingBox();
  await emit({ type: 'team.run.result', agentId: 'worker-b', runId: 'attempt-2', text: '다른 수행자의 결과' });
  assert.ok(!(await reportModal.textContent()).includes('다른 수행자의 결과'));
  await emit({ type: 'team.run.result', agentId: 'worker-a', runId: 'attempt-1', text: 'Title: 보고서 모달 확인\n\n## Summary\n\n**수정 완료**\n\n## Results\n\n| 항목 | 상태 |\n|---|---|\n| 모달 | 정상 |\n\n## Evidence\n\n<script>window.reportInjected = true</script>\n\n## Follow-up\n\n없음' });
  assert.equal(await reportModal.locator('.work-doc-title').innerText(), '보고서 모달 확인');
  assert.equal(await reportModal.locator('.message-content strong').innerText(), '수정 완료');
  assert.equal(await reportModal.locator('td').last().innerText(), '정상');
  assert.equal(await page.evaluate(() => window.reportInjected), undefined);
  assert.deepEqual(await reportModal.boundingBox(), reportSize, 'Loading and rendered content use the same fixed-size dialog');
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'report-modal.png') });
  await page.keyboard.press('Escape');
  await reportModal.waitFor({ state: 'detached' });
  assert.equal(await reportCell.locator('button').evaluate(button => button === document.activeElement), true);
  await reportCell.locator('button').click();
  await emit({ type: 'team.run.result', agentId: 'worker-a', runId: 'attempt-1', errorCode: 'file_not_found', error: 'missing report' });
  assert.ok((await reportModal.textContent()).includes('원본 실행 기록을 찾을 수 없습니다.'));
  await reportModal.getByRole('button', { name: '다시 조회', exact: true }).click();
  await emit({ type: 'team.run.result', agentId: 'worker-a', runId: 'attempt-1', text: '## 긴 보고서\n\n' + '보고서 본문입니다.\n\n'.repeat(100) });
  await page.setViewportSize({ width: 465, height: 556 });
  assert.equal(await reportModal.evaluate(dialog => { const box = dialog.getBoundingClientRect(); return box.x >= 0 && box.y >= 0 && box.right <= innerWidth && box.bottom <= innerHeight; }), true);
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'report-modal-narrow.png') });
  await reportModal.getByRole('button', { name: '닫기', exact: true }).click();
  await reportModal.waitFor({ state: 'detached' });
  await emit({ type: 'team.run.result', agentId: 'worker-a', runId: 'attempt-1', text: '닫힌 뒤 도착한 결과' });
  assert.equal(await reportModal.count(), 0, 'A late response cannot reopen the report');
  await page.setViewportSize({ width: 1400, height: 950 });

  await conductor.focus(); await page.keyboard.press('ArrowLeft');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 0, 'Collapsing the parent hides its query children');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.kind), 'request');
  await page.setViewportSize({ width: 850, height: 650 });
  await checkColumns(queryRow, 8);
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'session-tree-overview.png') });
  const runningRow = graph.locator('[data-kind="request"][data-state-tone="running"]');
  assert.equal(await runningRow.count(), 1, 'The query with a running performer is marked running');
  assert.ok((await runningRow.evaluate(row => getComputedStyle(row).animationName)).split(', ').includes('work-row-scan'), 'A running query row sweeps left to right');
  for (const frame of [0, 1, 2]) {
    await page.waitForTimeout(600);
    await queryRow.screenshot({ path: path.join(artifactDirectory('unified-work'), 'running-row-scan-' + frame + '.png') });
  }
  await page.setViewportSize({ width: 360, height: 650 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.ok(await graph.locator('.work-session').evaluateAll(rows => rows.every(row => Math.round(row.getBoundingClientRect().height) === 22)), 'Every narrow tree row stays one line');
  await checkColumns(queryRow, 6);
  assert.ok(await queryRow.locator('.work-query-performers > .work-cell-menu > button .work-performer-name').evaluate(label => label.scrollWidth <= label.clientWidth), 'The performer type stays readable on narrow screens');
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'session-tree-mobile.png') });
  await queryRow.locator('.work-query-performers > .work-cell-menu > button').click();
  const cellMenuBox = await queryRow.locator('.work-query-performers .work-session-actions').boundingBox();
  assert.ok(cellMenuBox.x >= 0 && cellMenuBox.x + cellMenuBox.width <= 360 && cellMenuBox.y >= 0 && cellMenuBox.y + cellMenuBox.height <= 650, 'Performer choices fit the narrow viewport');
  await page.keyboard.press('Escape');
  // Missing parent evidence cannot create a sibling performer row or a false query assignment.
  for (const run of tasks.entries[0].tasks[0].runs) delete run.parentRunId;
  await emit(tasks);
  assert.equal(await queryRow.locator('.work-query-performers').textContent(), '직접 처리', 'The query uses its recorded direct mode when no performer is linked');
  assert.deepEqual(await queryRow.locator('.work-query-doc').allTextContents(), ['-', '-'], 'Unlinked performers cannot fall back to conductor documents');
  // They stay in their conductor's performer list, which records who the conductor called, never under the query.
  assert.deepEqual(await graph.locator('[role="treeitem"]').evaluateAll(rows => rows.map(row => row.dataset.kind)),
    ['conductor', 'request', 'performer-group', 'performer', 'performer', 'performer']);
  for (const run of tasks.entries[0].tasks[0].runs) run.parentRunId = 'main-run';
  await emit(tasks);
  // A performer link asks the host for that exact run; the host answers with a work selection.
  const openControls = async agentId => {
    const link = queryRow.locator('.work-query-performers .work-session-actions [data-performer-link][data-agent-id="' + agentId + '"]');
    await queryRow.locator('.work-query-performers .work-cell-menu > button').click(); await link.click();
    const open = await page.evaluate(() => window.sentMessages.filter(x => x.type === 'worker.chat.open').at(-1));
    assert.equal(open.agentId, agentId);
    await emit({ type: 'work.selection', agentId: open.agentId, runId: open.runId });
  };
  assert.equal(await queryRow.locator('.work-query-status .work-cell-menu').count(), 0, 'Query status has no action popup');
  assert.equal(await queryRow.getByRole('button', { name: '제어 · worker-b', exact: true }).count(), 0, 'Query actions offer no separate performer control screen');
  await page.keyboard.press('Escape');
  await openControls('worker-b');
  await page.getByRole('tab', { name: '실행', exact: true }).click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(item => item.type === 'logs.read.request' && item.query?.agentId === 'worker-b' && item.query?.runId === 'attempt-2')), 'Query controls keep the exact selected execution');
  await page.getByRole('button', { name: '접기', exact: true }).click();
  await page.setViewportSize({ width: 1400, height: 950 });
  assert.equal(await queryRow.locator('[data-performer-link]').count(), 2, 'Both assigned performers stay inside the same query row');
  // Performer rows exist only in their conductor's performer list; no roster or unlinked layer is rendered.
  assert.equal(await graph.locator('[data-kind="unlinked"]').count(), 0, 'No independent roster layer is rendered');
  const groupKey = await graph.locator('[data-kind="performer-group"]').getAttribute('data-tree-key');
  assert.deepEqual(await graph.locator('[data-kind="performer"], [data-kind="verification"]').evaluateAll(rows => [...new Set(rows.map(row => row.dataset.parentKey))]), [groupKey]);
  const lastOpen = () => page.evaluate(() => window.sentMessages.filter(x => x.type === 'work.chat.open').at(-1));
  const reply = async (request, chatId, permissions = {}) => {
    const html = await page.evaluate(async ({ chatId, writable }) => {
      let html = await (await fetch('/?lang=ko')).text();
      const bootstrap = JSON.stringify({ chatId, writable, state: { panelId: chatId, timeline: [], title: chatId } });
      return html.replace('<head>', '<head><script nonce="browser-regression" id="work-chat-bootstrap" type="application/json">' + bootstrap + '</script><script nonce="browser-regression" src="/static/js/work-chat-api.js"></script><link rel="stylesheet" href="/static/css/work-chat.css">');
    }, { chatId, writable: request.writable });
    await emit({ type: 'work.chat.view', requestId: request.requestId, chatId, title: chatId, html, writable: request.writable, ...permissions });
  };
  await emit({ type: 'work.selection', agentId: 'worker-a', runId: 'attempt-0', tab: 'execution' });
  await page.getByRole('tab', { name: '실행', exact: true }).click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(x => x.type === 'logs.read.request' && x.query?.agentId === 'worker-a' && x.query?.runId === 'attempt-0')), 'A historical selection still opens its exact run without adding overview rows');
  await openControls('worker-a');
  assert.equal(await graph.locator('[role="treeitem"]').count(), 6, 'The conductor, its query, and its performer list with three performers');
  const listGeometry = await graph.boundingBox(), rowGeometry = await queryRow.boundingBox(), detailGeometry = await page.locator('.work-detail').boundingBox();
  assert.ok(Math.abs(detailGeometry.width - listGeometry.width) < 2 && Math.abs(detailGeometry.y - rowGeometry.y - rowGeometry.height) < 2, 'Detail fills the list width immediately below the selected row');
  assert.equal(rowGeometry.height, 22, 'Wide work rows stay compact');
  await openControls('worker-a'); await page.getByRole('tab',{name:'대화',exact:true}).click(); let openA = await lastOpen();
  assert.ok(openA, JSON.stringify(await page.evaluate(() => ({ messages: window.sentMessages.slice(-6), detail: document.querySelector('.work-detail').textContent }))));
  assert.equal(openA.agentId, 'worker-a'); assert.equal(openA.runId, 'attempt-1'); assert.equal(openA.writable, false);
  await reply(openA, 'chat-a');
  const frameA = page.frameLocator('iframe[title="chat-a"]');
  await frameA.locator('#prompt').waitFor({ state: 'attached' });
  assert.equal(await frameA.locator('.composer-region').isVisible(), false, 'Record selection opens a read-only conversation');
  await page.waitForFunction(() => window.sentMessages.some(x => x.type === 'work.chat.message' && x.chatId === 'chat-a' && x.message.type === 'client.ready'));
  await page.evaluate(() => document.documentElement.style.setProperty('--vscode-editor-background', '#182532'));
  await page.waitForFunction(() => getComputedStyle(document.querySelector('iframe[title="chat-a"]').contentDocument.documentElement).getPropertyValue('--vscode-editor-background').trim() === '#182532');
  await page.getByRole('button', { name: '대화하기', exact: true }).click(); await reply(await lastOpen(), 'chat-a');
  await frameA.locator('#prompt').fill('A 세션 초안');
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await frameA.locator('#prompt').inputValue(), 'A 세션 초안', 'A list refresh preserves the mounted conversation and its draft');
  await openControls('worker-b'); await page.getByRole('tab',{name:'대화',exact:true}).click(); const openB = await lastOpen(); await reply(openB, 'chat-b');
  const frameB = page.frameLocator('iframe[title="chat-b"]'); await frameB.locator('#prompt').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: '대화하기', exact: true }).click(); await reply(await lastOpen(), 'chat-b');
  await frameB.locator('#prompt').fill('B 세션 초안');
  await openControls('worker-a'); await page.getByRole('tab',{name:'대화',exact:true}).click(); const againA = await lastOpen();
  await reply(openB, 'chat-b'); // A late response must never retarget A.
  assert.ok((await page.locator('.work-record code').textContent()).includes('worker-a'));
  await reply(againA, 'chat-a');
  assert.equal(await frameA.locator('#prompt').inputValue(), 'A 세션 초안');
  assert.equal(await frameB.locator('#prompt').inputValue(), 'B 세션 초안');
  assert.equal(await frameA.locator('.composer-region').isVisible(), false, 'Selecting an earlier session does not implicitly enable sending');
  await page.getByRole('tab', { name: '실행', exact: true }).click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(x => x.type === 'logs.read.request' && x.query?.agentId === 'worker-a' && x.query?.runId === 'attempt-1')));
  const logRequest = await page.evaluate(() => window.sentMessages.filter(x=>x.type==='logs.read.request').at(-1));
  await emit({type:'logs.page',requestId:logRequest.requestId,rows:[],issues:[{agentId:'worker-a',runId:'attempt-1',source:'state.json',status:'missing'}]});
  assert.ok((await page.locator('.work-execution .logs-status').textContent()).includes('선택한 실행의 기록 파일을 찾을 수 없습니다.'));
  assert.ok((await page.locator('.work-detail').boundingBox()).height < 270, 'Missing execution records do not leave a tall empty pane');
  await page.getByRole('tab', { name: '결과', exact: true }).click();
  await emit({ type: 'team.run.result', agentId: 'worker-b', runId: 'attempt-2', text: 'B 결과' });
  assert.ok(!(await page.locator('.work-result').textContent()).includes('B 결과'));
  await emit({ type: 'team.run.result', agentId: 'worker-a', runId: 'attempt-1', text: 'A 실행 결과 <script>안전한 원문</script>' });
  assert.ok((await page.locator('.work-result').textContent()).includes('A 실행 결과 <script>'));
  assert.ok((await page.locator('.work-detail').boundingBox()).height < 180, 'A short result does not reserve a tall empty detail pane');
  await emit({type:'team.run.result',agentId:'worker-a',runId:'attempt-1',errorCode:'file_not_found',error:'required file was not found: /example/state.json'});
  assert.ok((await page.locator('.work-result').textContent()).includes('원본 실행 기록을 찾을 수 없습니다.'));
  assert.equal(await page.locator('.work-result details').evaluate(node=>node.open),false);
  await page.getByRole('button',{name:'다시 조회',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.sentMessages.filter(x=>x.type==='team.run.result').at(-1)),{type:'team.run.result',agentId:'worker-a',runId:'attempt-1'});
  await emit({type:'team.run.result',agentId:'worker-a',runId:'attempt-1',text:'A 복구된 실행 결과'});
  assert.equal(await page.getByRole('tab',{name:'결과',exact:true}).getAttribute('aria-selected'),'true');
  assert.ok((await page.locator('.work-record code').textContent()).includes('worker-a'));
  assert.ok(await graph.locator('[data-kind="request"][aria-pressed="true"]').filter({ has: page.locator('[data-agent-id="worker-a"]') }).count(), 'Selected performer detail stays anchored to its query');
  await page.locator('[data-flow-focus="graph-search"]').fill('worker-a');
  assert.equal(await page.locator('[data-flow-focus="graph-search"]').inputValue(),'worker-a');
  assert.ok((await page.locator('.work-result').textContent()).includes('A 복구된 실행 결과'));
  await page.locator('[data-flow-focus="graph-search"]').fill('');
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'unified-work-wide.png') });
  await page.setViewportSize({ width: 620, height: 900 });
  assert.equal(await page.locator('#control-flow').isVisible(), true);
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'unified-work-narrow.png') });
  await page.setViewportSize({ width: 320, height: 700 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'The narrow work screen does not overflow horizontally');
  const narrowSearch = await page.locator('[data-flow-focus="graph-search"]').boundingBox();
  assert.ok(narrowSearch.width > 60 && narrowSearch.x >= 0 && narrowSearch.x + narrowSearch.width <= 320, 'Search stays visible and usable without horizontal toolbar scrolling');
  assert.ok((await queryRow.boundingBox()).height === 22, 'Narrow actions share a horizontal row instead of stretching a work item into an empty vertical column');
  const tabsBox = await page.locator('.work-detail-tabs').boundingBox(), recordBox = await page.locator('.work-record summary').boundingBox();
  assert.ok(tabsBox.x + tabsBox.width <= recordBox.x && recordBox.x + recordBox.width <= 320, 'Detail tabs and the ID control cannot overlap at narrow widths');
  await page.getByRole('button', { name: '접기', exact: true }).click();
  assert.equal(await page.locator('#control-flow').isVisible(), true);
  await page.getByLabel('작업 메뉴',{exact:true}).click();
  const menuBox = await page.locator('.work-menu-body').boundingBox();
  assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 320, 'The narrow work menu stays inside the viewport');
  await page.getByLabel('작업 메뉴',{exact:true}).click();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'A closed action menu cannot overflow the document');
  assert.equal(await page.getByRole('button', { name: '수행자 관리', exact: true }).count(), 0);
  assert.equal(await page.locator('#domain-center, .work-management-toggle').count(), 0);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(x => x.type === 'worker.chat.open').length), 1, 'Only the explicit performer-cell click opens a separate conversation tab');
  await emit({ type: 'project.tasks', entries: [], team: { status: 'error', error: 'roster unavailable' } });
  assert.equal(await graph.locator('[data-kind="performer"], [data-kind="unlinked"]').count(), 0, 'A failed refresh cannot restore independent performer rows');
  assert.ok((await page.locator('.flow-observed').textContent()).includes('roster unavailable'));
  await emit({type:'control.flow.snapshot',chats:[{chatId:'direct-chat',title:'직접 요청',routes:[{messageId:'direct-message',producer:'host',revision:1,request:'직접 처리 요청',agentId:'main-direct',status:'completed'}],outputs:[{id:'direct-output',producer:'host',revision:1,runs:[{agentId:'main-direct',runId:'archived-run',messageIds:['direct-message'],request:'직접 처리 요청',status:'completed',final:true,text:'이전에 저장된 답변 원문'}]}]}]});
  assert.equal(await graph.locator('[data-kind="request"]').locator('.work-query-performers').textContent(), '배정된 수행자 없음', 'Missing mode metadata cannot invent a direct-mode assignment');
  assert.deepEqual(await graph.locator('[data-kind="request"] .work-query-doc').allTextContents(), ['-', '-'], 'A direct conductor answer marks absent performer documents');
  assert.equal(await graph.locator('[data-kind="request"]').getAttribute('data-status'), 'completed', 'A completed answer with no performer stays completed');
  await graph.locator('[data-kind="conductor"]').locator('.work-session-name').click();
  assert.equal(await page.locator('.work-detail:not([hidden])').count(), 0, 'Clicking a conductor row opens no inline session detail');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(x => x.type === 'worker.chat.open').at(-1)), { type: 'worker.chat.open', agentId: 'main-direct', runId: 'archived-run' }, 'Clicking a conductor row opens that session in its own tab');
  assert.equal(await graph.locator('[data-kind="conductor"]').getAttribute('aria-expanded'), 'true', 'Opening the session leaves the query fold unchanged');
  await emit({ type: 'work.selection', agentId: 'main-direct', runId: 'archived-run', tab: 'result' });
  await page.getByRole('tab', { name: '결과', exact: true }).click();
  assert.equal(await page.getByRole('tab',{name:'제어',exact:true}).count(),0,'Direct requests do not expose an empty management tab');
  assert.equal(await page.locator('.work-detail-status').textContent(),'','A hidden conversation load cannot leave a loading label in the result tab');
  await emit({type:'team.run.result',agentId:'main-direct',runId:'archived-run',errorCode:'file_not_found',error:'missing original'});
  assert.ok((await page.locator('.work-result').textContent()).includes('이전에 저장된 답변 · 원본 결과는 확인할 수 없습니다'));
  assert.ok((await page.locator('.work-result').textContent()).includes('이전에 저장된 답변 원문'));
  await page.screenshot({path:path.join(artifactDirectory('unified-work'),'missing-run-result.png')});
  await page.setViewportSize({ width: 850, height: 750 });
  const confirmation = { id: JSON.stringify(['message', 'direct-chat', 'direct-message']), chatId: 'direct-chat', messageId: 'direct-message', text: '직접 처리 요청', stage: 'result-check', next: 'user', runs: [] };
  await emit({ type: 'requests.state', requests: [confirmation] });
  await graph.getByRole('button', { name: '확인 완료', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(x => x.type === 'requests.acknowledge').at(-1)), { type: 'requests.acknowledge', chatId: 'direct-chat', messageId: 'direct-message' });
  assert.equal(await graph.locator('[data-session-id="main-direct"][data-kind="conductor"]').count(), 1, 'Confirmation waits for the host observation');
  await emit({ type: 'requests.state', requests: [{ ...confirmation, stage: 'completed', next: 'none' }] });
  assert.equal(await graph.locator('[data-session-id="main-direct"][data-kind="conductor"]').count(), 0, 'Confirmed history leaves the default tree');
  assert.equal(await page.locator('.work-detail').isVisible(), false, 'Confirming the last result also closes its inspected detail');
  await page.getByLabel('작업 메뉴', { exact: true }).click();
  await page.getByLabel('확인한 기록 표시', { exact: true }).check();
  assert.equal(await graph.locator('[data-session-id="main-direct"][data-kind="conductor"]').count(), 1, 'History remains available by explicit choice');
  await page.getByLabel('확인한 기록 표시', { exact: true }).uncheck();
  await page.getByLabel('작업 메뉴', { exact: true }).click();
  const followupChat = { chatId: 'followup-chat', title: '후속 요청', sessionRole: 'conductor',
    routes: ['first', 'next'].map(messageId => ({ messageId, producer: 'host', revision: 1, request: '같은 내용의 요청', agentId: 'followup-main', status: 'completed' })),
    outputs: ['first', 'next'].map(messageId => ({ id: messageId, producer: 'host', revision: 1, runs: [{ agentId: 'followup-main', runId: 'main-' + messageId,
      messageIds: [messageId], request: '같은 내용의 요청', status: 'completed', final: true, text: '지휘자 응답',
      model: messageId === 'first' ? 'gpt-6-astra' : 'claude-opus-5-5', reasoningEffort: messageId === 'first' ? 'high' : 'medium' }] })) };
  await emit({ type: 'control.flow.snapshot', chats: [followupChat] });
  await emit({ type: 'project.tasks', entries: [{ id: 'followup-flow', mainAgentId: 'followup-main', status: 'completed', tasks: [{
    id: 'same-task', title: '반복 작업', workStatus: 'completed', runs: ['first', 'next'].map(id => ({
      agentId: 'same-performer', runId: 'work-' + id, parentRunId: 'main-first', role: 'work', status: 'completed',
      model: id === 'first' ? 'claude-opus-5-5' : 'gpt-6-sol', reasoningEffort: id === 'first' ? 'medium' : 'low',
      workProfile: id === 'first' ? 'work' : 'explore',
      ...(id === 'next' ? { sourceMessageIds: ['next'] } : {}), result: { availability: 'recorded', summary: '작업 완료' }
    })) }] }], team: { status: 'ok', workers: [] } });
  const followupRows = graph.locator('[data-kind="request"]');
  assert.equal(await graph.locator('[data-kind="query-group"]').count(), 1, 'Matching queries share a display group');
  await graph.locator('[data-kind="query-group"] .work-fold').click();
  assert.equal(await followupRows.count(), 2);
  assert.deepEqual(await followupRows.locator('.work-query-title').allTextContents(), ['같은 내용의 요청', '같은 내용의 요청']);
  assert.equal(await graph.locator('[data-kind="conductor"] .work-run-model').evaluate(el => el.firstChild.textContent), '모델 opus-5.5');
  assert.deepEqual(await followupRows.locator('.work-performer-name').allTextContents(), ['전문가', '탐색자'], 'Each query uses the profile of its own performer execution');
  await checkColumns(followupRows, 8);
  assert.deepEqual(await followupRows.locator('.work-run-model').allTextContents(), ['opus-5.5', '6-sol'], 'Each query uses the model of its own performer run');
  assert.ok(await followupRows.locator('.work-run-model').evaluateAll(labels => labels.every(label => label.scrollWidth <= label.clientWidth)), 'Registered model labels stay readable beside longer performer names');
  assert.match(await followupRows.first().locator('.work-query-title').getAttribute('title'), /gpt-6-astra/);
  assert.match(await followupRows.last().locator('.work-query-title').getAttribute('title'), /claude-opus-5-5/);
  for (const [index, id] of ['first', 'next'].entries()) {
    const row = followupRows.nth(index), runId = 'work-' + id;
    await row.locator('.work-query-performers button').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'worker.chat.open').at(-1)),
      { type: 'worker.chat.open', agentId: 'same-performer', runId });
    for (const [column, document] of ['request', 'result'].entries()) {
      await row.locator('.work-query-doc').nth(column).locator('button').click();
      if (document === 'request') {
        assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'team.run.open').at(-1)),
          { type: 'team.run.open', agentId: 'same-performer', runId, document });
      } else {
        assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'team.run.result').at(-1)),
          { type: 'team.run.result', agentId: 'same-performer', runId });
        await emit({ type: 'team.run.result', agentId: 'same-performer', runId, text: '이번 실행 보고서 ' + id });
        assert.ok((await reportModal.textContent()).includes('이번 실행 보고서 ' + id));
        await page.keyboard.press('Escape'); await reportModal.waitFor({ state: 'detached' });
      }
    }
  }
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'followup-performer-documents.png') });
  const modelTheme = await page.evaluate(() => ({ classes: document.body.className, style: [...document.documentElement.style].map(key => [key, document.documentElement.style.getPropertyValue(key), document.documentElement.style.getPropertyPriority(key)]), theme: document.documentElement.dataset.afTheme }));
  for (const theme of ['vscode-light', 'vscode-high-contrast']) {
    await page.evaluate(theme => {
      document.body.classList.remove('vscode-dark', 'vscode-light', 'vscode-high-contrast'); document.body.classList.add(theme);
      const root = document.documentElement, light = theme === 'vscode-light'; root.dataset.afTheme = 'auto';
      for (const [token, value] of Object.entries({ foreground: light ? '#333333' : '#ffffff', 'editor-foreground': light ? '#333333' : '#ffffff',
        'editor-background': light ? '#ffffff' : '#000000', 'editorWidget-background': light ? '#f3f3f3' : '#000000',
        'input-background': light ? '#ffffff' : '#000000', descriptionForeground: light ? '#666666' : '#ffffff',
        'panel-border': light ? '#cccccc' : '#ffffff', 'textLink-foreground': light ? '#006ab1' : '#ffffff' })) root.style.setProperty('--vscode-' + token, value);
    }, theme);
    const colors = await graph.locator('.work-run-model').evaluateAll(items => items.map(item => getComputedStyle(item).color));
    if (theme === 'vscode-high-contrast') assert.equal(new Set(colors).size, 1, 'High contrast uses the host foreground for every model');
    else assert.ok(new Set(colors).size > 1, 'Light theme keeps readable provider colors');
    await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'run-models-' + theme + '.png') });
  }
  await page.evaluate(saved => {
    document.body.className = saved.classes;
    for (const key of [...document.documentElement.style]) document.documentElement.style.removeProperty(key);
    for (const [key, value, priority] of saved.style) document.documentElement.style.setProperty(key, value, priority);
    if (saved.theme) document.documentElement.dataset.afTheme = saved.theme; else delete document.documentElement.dataset.afTheme;
  }, modelTheme);
  await emit({ type: 'project.tasks', entries: [], team: { status: 'ok', workers: [] } });
  const primary = 'main-d8e4d06a-0000-4000-8000-000000000000';
  const manyChats = [{ chatId: 'shared-chat', title: '같은 세션 이름', sessionRole: 'conductor',
    routes: ['one', 'two'].flatMap((owner, lane) => Array.from({ length: 250 }, (_, index) => ({
      messageId: owner + '-' + index, producer: 'host', revision: 1,
      request: owner + ' 질의 ' + index + ' 긴 원문 '.repeat(100), agentId: primary + (lane ? '-c1' : ''), status: 'completed' }))) }];
  await emit({ type: 'control.flow.snapshot', chats: manyChats });
  assert.equal(await graph.locator('.work-session').count(), 12, 'The default shows the latest five queries below each conductor');
  const manySessions = graph.locator('[data-kind="conductor"]');
  assert.deepEqual(await manySessions.locator('.work-run-model').allTextContents(), ['모델 -', '모델 -'], 'No recorded model uses a dash, never a routing or current setting');
  assert.deepEqual(await manySessions.locator('.work-session-name').allTextContents(), ['같은 세션 이름', '같은 세션 이름'], 'Session names omit internal identifiers');
  assert.deepEqual(await manySessions.evaluateAll(rows => rows.map(row => row.dataset.sessionId)), [primary, primary + '-c1'], 'The same chat keeps a separate branch for each actual conductor session');
  assert.ok((await manySessions.last().locator('.work-session-name').getAttribute('title')).includes(primary + '-c1'), 'The exact session identity remains available in the tooltip');
  const manyQueries = graph.locator('[data-kind="request"]');
  assert.deepEqual(await manyQueries.evaluateAll(rows => rows.map(row => row._item.messageId)), ['one-245', 'one-246', 'one-247', 'one-248', 'one-249', 'two-245', 'two-246', 'two-247', 'two-248', 'two-249'], 'The most recent query is the bottom child of each conductor');
  await page.getByLabel('세션당 질의 수', { exact: true }).fill('10');
  assert.equal(await manyQueries.count(), 20);
  assert.equal(await page.evaluate(() => window.saved.flowPerSession), 10, 'The selected count is persisted');
  await page.getByLabel('세션당 질의 수', { exact: true }).fill('250');
  assert.equal(await manyQueries.count(), 500, 'Changing the display limit exposes the retained query history');
  assert.ok(await manyQueries.evaluateAll(rows => rows.every(row => Math.round(row.getBoundingClientRect().height) === 22)), 'Even expanded long queries cannot grow their row height');
  await manyQueries.last().locator('.work-query-title').click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(item => item.type === 'requests.reveal' && item.chatId === 'shared-chat' && item.messageId === 'two-249')), 'An expanded assignment reveals that conductor’s exact original query');
  await page.getByLabel('세션당 질의 수', { exact: true }).fill('5');
  await page.screenshot({path:path.join(artifactDirectory('unified-work'),'individual-conductor-sessions.png')});
  // A real VS Code webview resource worker resolves the caller by its document URL's id.
  // Exercise the identified-document path too; srcdoc's successful local loads masked host 404s.
  const centerHtml = await (await page.request.get(new URL('/center?lang=ko&view=flow', page.url()).href)).text();
  await page.route('**/webview/index.html?id=*', route => route.fulfill({ contentType: 'text/html', body: centerHtml }));
  await page.route('**/webview/fake.html?id=*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head></head><body></body></html>' }));
  await page.goto(new URL('/webview/index.html?id=work-resource-owner', page.url()).href);
  await emit({ type: 'work.selection', agentId: 'worker-a', runId: 'attempt-1' });
  await reply(await lastOpen(), 'chat-resource');
  const resourceFrame = page.frameLocator('iframe[title="chat-resource"]');
  await resourceFrame.locator('#prompt').waitFor({ state: 'attached' });
  await page.waitForFunction(() => window.sentMessages.some(x => x.type === 'work.chat.message' && x.chatId === 'chat-resource' && x.message.type === 'client.ready'));
  const frameUrl = new URL(await page.locator('iframe[title="chat-resource"]').getAttribute('src'));
  assert.equal(frameUrl.pathname, '/webview/fake.html'); assert.equal(frameUrl.searchParams.get('id'), 'work-resource-owner');
  assert.equal(await page.locator('iframe[title="chat-resource"]').getAttribute('srcdoc'), null);
  assert.equal(await resourceFrame.locator('.composer-region').isVisible(), false, 'The resource fix preserves the read-only session boundary');
  await page.getByRole('button', { name: '대화하기', exact: true }).click(); await reply(await lastOpen(), 'chat-resource');
  await resourceFrame.locator('#prompt').fill('식별자가 유지된 세션 초안');
  assert.equal(await resourceFrame.locator('#prompt').inputValue(), '식별자가 유지된 세션 초안');
  await emit({ type: 'work.selection', agentId: 'worker-a', runId: 'attempt-1' });
  await reply(await lastOpen(), 'chat-resource', { writable: false, canWrite: false });
  assert.equal(await page.getByRole('button', { name: '대화하기', exact: true }).count(), 0, 'Read-only performers cannot advertise an unavailable composer');
  assert.ok((await page.locator('.work-recipient').textContent()).includes('수행자 대화는 읽기 전용입니다.'));
  assert.equal(await resourceFrame.locator('.composer-region').isVisible(), false);
  await checkPendingHostBridge(page);
}

/** Use the production host send path and durable outbox; only VS Code services and the external runtime are fixtures. */
async function checkPendingHostBridge(page) {
  const { build } = require('esbuild'), { runInNewContext } = require('node:vm');
  const output = await build({ stdin: { contents: 'export { ChatPanelManager } from "./src/infrastructure/vscode/chat/chat-panel-manager"; export { MessageFlowStore } from "./src/modules/chat/message-flow"; export { parseClientMessage } from "./src/protocol/validator"; export { setHostLanguage } from "./src/common/localization";', resolveDir: path.join(__dirname, '../..') },
    bundle: true, write: false, platform: 'node', format: 'cjs', target: 'node18', external: ['vscode'] });
  const values = new Map(), sent = [], sourceEvents = [], replies = [], accepted = {};
  const storage = { get: (key, fallback) => structuredClone(values.get(key) ?? fallback), async update(key, value) { values.set(key, structuredClone(value)); } };
  const vscode = { EventEmitter: class { event = () => ({ dispose() {} }); fire() {} dispose() {} }, workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) } };
  const module = { exports: {} };
  runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, Buffer, URL, structuredClone, process, console, setTimeout, clearTimeout,
    global: { Date }, require: name => name === 'vscode' ? vscode : require(name) });
  const { ChatPanelManager, MessageFlowStore, parseClientMessage } = module.exports;
  module.exports.setHostLanguage('ko');
  const root = '/pending-bridge-fixture', chatId = 'pending-bridge-chat', agentId = 'main-pending-bridge';
  const runtime = { async messageAcceptances(ids) { return Object.fromEntries(ids.filter(id => accepted[id]).map(id => [id, accepted[id]])); },
    async send(owner, text, execution, attachments) {
      sent.push(structuredClone({ owner, text, execution, attachments }));
      return { agentId: owner, runId: 'accepted-' + execution.messageId };
    } };
  const manager = new ChatPanelManager({ subscriptions: [], workspaceState: storage, globalState: storage }, {}, () => [], async () => ({ available: true, client: runtime }));
  const store = new MessageFlowStore();
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const snapshot = () => emit({ type: 'control.flow.snapshot', chats: store.snapshot() });
  const center = { webview: { async postMessage(message) { replies.push(structuredClone(message)); await emit(message); return true; } } };
  const managed = { state: { panelId: chatId, title: '재전송 연결 검사', projectRoot: root, agentId, role: 'main' }, imageAttachments: new Map(),
    panel: { webview: { async postMessage(message) { sourceEvents.push(structuredClone(message)); return true; } } } };
  manager.panels.set(chatId, managed);
  manager.refreshWorktree = manager.ensureSudoBroker = manager.ensureController = async () => {};
  manager.providerSwitch = async () => undefined;
  values.set(manager.deliveryStorageKey('agentFactory.background.', managed.state), {});
  manager.controlCenterWindows = () => ({ pendingQuery: (_root, chat, id) => Boolean(store.pending(chat, id)),
    async dismissPendingQuery(_root, chat, id) { const removed = store.dismissPending(chat, id); await snapshot(); return removed; } });
  const outbox = manager.chatQueue.outbox(managed), dispatcher = outbox.wrap(runtime);
  managed.controller = { queueLength: 0, async reconnect() {}, removeQueued() { return false; },
    async send(text, attachments, execution, onStarted) {
      const submission = await dispatcher.send(agentId, text, execution, attachments);
      onStarted({ runId: submission.runId, taskMode: execution.taskMode });
      store.record(chatId, managed.state.title, { route: { producer: 'host', revision: 2, messageId: execution.messageId, request: text, status: 'completed', agentId } });
      await snapshot();
    } };
  for (const id of ['removed', 'failed', 'sibling']) {
    const request = { type: 'chat.send', id, text: '연결 검사 ' + id, attachments: [], execution: { model: 'gpt-6-astra', taskMode: 'orchestrate', businessMode: 'normal', fast: false, goal: false, agentPermissions: { main: 'workspace-write' } } };
    await outbox.enqueue(request, 'workspace-write', true, { agentId });
    await outbox.fail(id, { kind: 'dispatch', message: 'previous routing failure', at: new Date().toISOString() });
    if (id === 'removed') await outbox.remove(id);
    store.record(chatId, managed.state.title, { route: { producer: 'host', revision: 1, messageId: id, request: request.text, status: 'failed' } });
  }
  store.record(chatId, managed.state.title, { route: { producer: 'host', revision: 1, messageId: 'missing', request: '원본 기록 없는 입력', status: 'failed' } });
  await page.exposeFunction('pendingHostMessage', async raw => {
    const request = parseClientMessage(raw);
    if (request?.type === 'work.pending.action') await manager.workChatMessage(root, center, request);
  });
  // Install the host bridge before the page's scripts acquire their VS Code API.
  await page.addInitScript(() => {
    const original = window.acquireVsCodeApi;
    window.acquireVsCodeApi = () => {
      const api = original();
      return { ...api, postMessage(message) { api.postMessage(message); void window.pendingHostMessage(message); } };
    };
  });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  await emit({ type: 'control.center.project', view: 'flow' }); await snapshot();
  const row = id => page.locator('.work-pending-row').filter({ has: page.getByRole('button', { name: '연결 검사 ' + id, exact: true }) });
  const original = outbox.get('removed');
  await row('removed').locator('[data-pending-action="retry"]').click();
  await row('removed').waitFor({ state: 'detached' });
  assert.equal(outbox.get('removed').phase, 'accepted');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, original.request.text);
  assert.equal(sent[0].execution.model, original.request.execution.model);
  assert.equal(sent[0].execution.executionMode, 'workspace-write');
  assert.equal(sent[0].execution.messageId, 'removed');
  assert.ok(sourceEvents.some(item => item.type === 'chat.started' && item.id === 'removed'));
  await row('failed').locator('[data-pending-action="retry"]').click();
  await row('failed').waitFor({ state: 'detached' });
  assert.equal(outbox.get('failed').phase, 'accepted');
  assert.equal(sent.length, 2);
  const missing = page.locator('.work-pending-row').filter({ has: page.getByRole('button', { name: '원본 기록 없는 입력', exact: true }) });
  await missing.locator('[data-pending-action="retry"]').click();
  await missing.getByRole('alert').waitFor({ state: 'visible' });
  assert.equal(await missing.getByRole('alert').textContent(), replies.filter(item => item.type === 'work.pending.result').at(-1).error);
  assert.match(await missing.getByRole('alert').textContent(), /원래 전송 정보를 찾을 수 없습니다/);
  assert.equal(await missing.locator('[data-pending-action="retry"]').isEnabled(), true);
  await page.setViewportSize({ width: 360, height: 650 });
  assert.ok(await missing.getByRole('alert').evaluate(el => { const box = el.getBoundingClientRect(); return box.width > 0 && box.right <= innerWidth && box.bottom <= innerHeight; }), 'The real host refusal is visible in the narrow work screen');
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'pending-host-error-mobile.png') });
  await manager.handleMessage(managed, { type: 'queue.remove', id: 'sibling' });
  await row('sibling').waitFor({ state: 'detached' });
  assert.equal(outbox.get('sibling').phase, 'removed');
  assert.equal(sent.length, 2, 'Removing a sibling creates no runtime send');
  await page.reload(); await snapshot();
  assert.equal(await row('sibling').count(), 0, 'The confirmed deletion remains absent after reloading');
}
async function checkSessionModels(page) {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const agentId = 'main-model-c1';
  const outputs = [
    { id: 'known', runs: [{ agentId, runId: 'run-20261025T080000000000Z-known', messageIds: ['known'], request: '모델이 기록된 질의', model: 'gpt-6-astra', reasoningEffort: 'high', status: 'completed', final: true }] },
    { id: 'unknown', runs: [{ agentId, runId: 'run-20261025T081000000000Z-unknown', messageIds: ['unknown'], request: '모델 정보 없는 후속 실행', status: 'completed', final: true }] }
  ];
  const chat = { chatId: 'model-chat', title: '지휘자', sessionRole: 'conductor', sessionLabels: { [agentId]: '화면 담당' }, routes: [], outputs };
  const snapshot = () => emit({ type: 'control.flow.snapshot', chats: [chat] });
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'project.tasks', entries: [], modelAliases: { 'gpt-6-astra': '6-astra', 'claude-opus-5-5': 'opus-5.5' } });
  await snapshot();
  const row = page.locator('[data-kind="conductor"]');
  const model = row.locator('.work-run-model');
  assert.equal(await model.evaluate(el => el.firstChild.textContent), '모델 6-astra', 'A later execution without metadata keeps the session model visible');
  assert.match(await model.getAttribute('title'), /gpt-6-astra\n추론 수준: 높음/);
  assert.equal(await model.getAttribute('data-unrecorded'), null);
  assert.match(await page.locator('.work-query-title').filter({ hasText: '모델 정보 없는 후속 실행' }).getAttribute('title'), /모델: 미확인/);
  await page.screenshot({ path: path.join(artifactDirectory('unified-work'), 'session-model-retained.png'), animations: 'disabled' });
  chat.outputs.reverse(); await snapshot();
  assert.equal(await model.evaluate(el => el.firstChild.textContent), '모델 6-astra', 'Restored outputs can arrive in reverse order');
  await page.reload();
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'project.tasks', entries: [], modelAliases: { 'gpt-6-astra': '6-astra', 'claude-opus-5-5': 'opus-5.5' } });
  await snapshot();
  assert.equal(await model.evaluate(el => el.firstChild.textContent), '모델 6-astra', 'Restoring the screen preserves the last recorded model');
  Object.assign(outputs.find(output => output.id === 'unknown').runs[0], { model: 'claude-opus-5-5', reasoningEffort: 'medium' });
  await snapshot();
  assert.equal(await model.evaluate(el => el.firstChild.textContent), '모델 opus-5.5', 'A newly recorded model replaces the earlier model');
  assert.match(await model.getAttribute('title'), /claude-opus-5-5\n추론 수준: 보통/);
  for (const output of outputs) delete output.runs[0].model;
  await snapshot();
  assert.equal(await model.evaluate(el => el.firstChild.textContent), '모델 -', 'A session with no model evidence remains unknown');
  console.log('Session model retention, restored ordering, updates and unknown execution details passed.');
}
async function checkOwnerSessionLimit(page) {
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const chats = [{ chatId: 'limit-chat', title: '담당자 표시', sessionRole: 'conductor', routes:
    Array.from({ length: 8 }, (_, owner) => Array.from({ length: 7 }, (_, query) => ({
      messageId: owner + '-' + query, producer: 'host', revision: 1, request: '질의 ' + owner + '-' + query,
      agentId: 'limit-owner-' + owner, status: 'completed'
    }))).flat() }];
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats });
  const owners = page.locator('.flow-graph [data-kind="conductor"]');
  const queries = page.locator('.flow-graph [data-kind="request"]');
  // Every query is listed; "세션당 질의 수" is how many lines each owner shows at once, the rest scrolled to (Human
  // 2026-11-30, message b3bc1ad2).
  const shown = { count: () => page.evaluate(() => [...document.querySelectorAll('.flow-graph [data-kind="request"]')].filter(row => {
    const area = row.closest('.work-owner-scroll')?.getBoundingClientRect(), box = row.getBoundingClientRect();
    return area && box.height > 0 && box.top >= area.top - 0.5 && box.bottom <= area.bottom + 0.5; }).length) };
  const limit = page.getByRole('spinbutton', { name: '담당자 세션 수', exact: true });
  const questions = page.getByRole('spinbutton', { name: '세션당 질의 수', exact: true });
  assert.equal(await limit.inputValue(), '5');
  assert.equal(await owners.count(), 5);
  assert.equal(await queries.count(), 35);
  assert.equal(await shown.count(), 25);
  await limit.fill('2');
  assert.equal(await owners.count(), 2);
  assert.equal(await shown.count(), 10);
  await questions.fill('3');
  assert.equal(await shown.count(), 6);
  for (const invalid of ['', '0', '-1', '1.5']) {
    await limit.fill(invalid);
    assert.equal(await owners.count(), 2);
    await questions.focus();
    assert.equal(await limit.inputValue(), '2');
  }
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await owners.count(), 2);
  const saved = await page.evaluate(() => window.saved);
  assert.equal(saved.flowSessionCount, 2);
  await page.evaluate(saved => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved)), saved);
  await page.reload();
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await limit.inputValue(), '2');
  assert.equal(await owners.count(), 2);
  await limit.fill('8');
  assert.equal(await owners.count(), 8, 'All sessions remain available after raising the display limit');
  assert.equal(await shown.count(), 24);
  await page.screenshot({ animations: 'disabled', path: path.join(artifactDirectory('owner-session-limit'), 'owner-session-limit.png') });
  console.log('Owner session limit, independent query count, invalid input, persistence and restoration passed.');
}
module.exports = { checkUnifiedWork, checkSessionModels, checkOwnerSessionLimit };

async function checkWorkQueueBar(page) {
  await page.setViewportSize({ width: 900, height: 650 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'control.center.project', view: 'flow' });
  const chats = [{ chatId: 'queue-chat', title: '대기 질문', sessionRole: 'conductor', routes: [
    { messageId: 'first', producer: 'host', revision: 1, request: '첫 번째 대기 질문', status: 'queued' },
    { messageId: 'second', producer: 'host', revision: 1, request: '긴 대기 질문 '.repeat(40), status: 'completed', agentId: 'owner-a' }
  ] }];
  await emit({ type: 'control.flow.snapshot', chats });
  const bar = page.locator('.work-queue-bar');
  // The bar holds only queries no owner has taken yet (Human 2026-11-14, message 004468db); an assigned query is in its owner's rows.
  assert.equal(await bar.locator('.work-queue-question').count(), 1, 'An assigned query leaves the bar for its owner');
  assert.equal(await bar.locator('.work-queue-question .work-queue-title').first().textContent(), '첫 번째 대기 질문');
  // The host's request ledger marks a just-sent query "not-started"; it still waits in the bar.
  await emit({ type: 'requests.state', requests: [{ id: JSON.stringify(['message', 'queue-chat', 'first']), chatId: 'queue-chat', messageId: 'first', text: '첫 번째 대기 질문', stage: 'not-started', next: 'router', reason: 'routing' }] });
  assert.equal(await bar.locator('.work-queue-question').count(), 1, 'A not-started query from the ledger stays in the bar');
  assert.equal(await bar.locator('.work-queue-count').textContent(), '대기 1건');
  await bar.locator('button').first().click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(m => m.type === 'requests.reveal' && m.messageId === 'first' && m.chatId === 'queue-chat')));
  const before = await bar.boundingBox();
  assert.equal(before.height, 22);
  assert.ok(Math.abs(before.y + before.height - 650) <= 2, 'Queue stays at the bottom of the pane');
  // Enter: the router's first "waiting" observation puts the query in the bar at once, with a short arrival motion.
  chats[0].routes.push({ messageId: 'third', producer: 'host', revision: 1, request: '방금 보낸 질문', status: 'waiting' });
  await emit({ type: 'control.flow.snapshot', chats });
  const arrived = bar.locator('.work-queue-question', { hasText: '방금 보낸 질문' });
  assert.equal(await arrived.count(), 1, 'A sent query is in the bar before any owner takes it');
  assert.equal(await arrived.getAttribute('data-arrived'), '', 'A new query arrives with a motion');
  assert.equal(await bar.locator('.work-queue-question', { hasText: '첫 번째 대기 질문' }).getAttribute('data-arrived'), null, 'A query already waiting does not replay it');
  // Assignment: no flight from the bar; the owner that took the query shows it plainly (Human 2026-11-15, message e27d540e).
  await page.evaluate(() => {
    window.flights = 0;
    new MutationObserver(records => { for (const record of records) for (const added of record.addedNodes) if (added.nodeType === 1 && added.parentElement === document.body) window.flights++; })
      .observe(document.body, { childList: true });
  });
  chats[0].routes[2] = { ...chats[0].routes[2], revision: 2, status: 'completed', agentId: 'owner-a' };
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await bar.locator('.work-queue-question', { hasText: '방금 보낸 질문' }).count(), 0, 'The assigned query leaves the bar');
  assert.equal(await page.evaluate(() => window.flights), 0, 'Nothing flies from the bar to the owner');
  // Only the query line the owner took is marked; its area and number are not (Human 2026-11-17, message 232644fa).
  assert.equal(await page.locator('[data-assigned]').count(), 0, "The owner's area and number are not marked");
  const landed = page.locator('.work-tree [data-landed]');
  assert.equal(await landed.count(), 1, 'The query line it took is marked'); assert.match(await landed.textContent(), /방금 보낸 질문/);
  assert.equal(await landed.evaluate(el => getComputedStyle(el).animationName), 'work-queue-landed', 'The query line plays the faint fade, not the new row\'s enter animation');
  assert.equal(await landed.evaluate(el => getComputedStyle(el).transform), 'none', 'The query line does not move or scale');
  // Hold the fade at its first frame so the evidence shows the tint at its strongest.
  await landed.evaluate(el => el.getAnimations().forEach(animation => { animation.pause(); animation.currentTime = 0; }));
  assert.ok(!/rgba\(0, 0, 0, 0\)|transparent/.test(await landed.evaluate(el => getComputedStyle(el).backgroundColor)), 'The query line is tinted at the start of the fade');
  await page.screenshot({ path: path.join(artifactDirectory('work-queue-bar'), 'queue-assigned.png') });
  await landed.evaluate(el => el.getAnimations().forEach(animation => animation.play()));
  await page.waitForFunction(() => !document.querySelector('[data-assigned], [data-landed]'), undefined, { timeout: 3000 });
  // Reduced motion: the same faint tint, standing still, then removed.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  chats[0].routes.push({ messageId: 'fourth', producer: 'host', revision: 1, request: '조용히 보낸 질문', status: 'waiting' });
  await emit({ type: 'control.flow.snapshot', chats });
  chats[0].routes[3] = { ...chats[0].routes[3], revision: 2, status: 'completed', agentId: 'owner-a' };
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await landed.count(), 1, 'Reduced motion still marks the query line');
  assert.equal(await landed.evaluate(el => getComputedStyle(el).animationName), 'none', 'Reduced motion plays no animation');
  assert.ok(!/rgba\(0, 0, 0, 0\)|transparent/.test(await landed.evaluate(el => getComputedStyle(el).backgroundColor)), 'Reduced motion shows the tint while it stands');
  await page.waitForFunction(() => !document.querySelector('[data-assigned], [data-landed]'), undefined, { timeout: 3000 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 420, height: 650 });
  chats[0].routes[0] = { ...chats[0].routes[0], request: '긴 대기 질문 '.repeat(40) };
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal((await bar.boundingBox()).height, 22, 'Long text does not wrap the bottom bar');
  await page.screenshot({ animations: 'disabled', path: path.join(artifactDirectory('work-queue-bar'), 'queue-narrow.png') });
  chats[0].outputs = [{ id: 'started', producer: 'host', revision: 1, runs: [{ agentId: 'owner-a', runId: 'run-a', messageIds: ['first'], status: 'running', request: chats[0].routes[0].request }] }];
  await emit({ type: 'control.flow.snapshot', chats });
  assert.equal(await bar.locator('.work-queue-question').count(), 0, 'Started requests leave the queue bar');
  await emit({ type: 'control.flow.snapshot', chats: [] });
  await emit({ type: 'requests.state', requests: [] });
  assert.equal(await bar.locator('.work-queue-question').count(), 0);
  assert.equal((await bar.boundingBox()).height, 22, 'Empty queue keeps the bottom bar');
  console.log('Work queue bar: unassigned queries, ledger not-started, arrival, assignment tint on the query line only, reduced motion, navigation, bottom alignment, narrow width, started removal and empty state passed.');
}
module.exports.checkWorkQueueBar = checkWorkQueueBar;

async function checkSessionDisplaySync(page) {
  const base = new URL(page.url());
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const sessions = Array.from({ length: 17 }, (_, i) => ({ agentId: 'sync-owner-' + (i + 1), number: 'A' + String(i + 1).padStart(2, '0') }));
  const chats = [{ chatId: 'sync-chat', title: '담당자', sessionRole: 'conductor',
    sessionNumbers: Object.fromEntries(sessions.map(s => [s.agentId, s.number])), routes: [] }];
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto(new URL('/center?lang=ko&view=flow', base).href);
  await emit({ type: 'control.center.project', view: 'flow', flowSessionCount: 6 });
  let display = { count: 6, agentIds: sessions.slice(0, 6).map(s => s.agentId) };
  await emit({ type: 'control.flow.snapshot', chats, sessionDisplay: display });
  const ids = () => page.locator('.flow-graph [data-kind="conductor"]').evaluateAll(rows => rows.map(row => JSON.parse(JSON.parse(row.dataset.treeKey)[1])[1]));
  assert.deepEqual(await ids(), display.agentIds, 'Registered sessions without loaded queries still match the tabs');
  await page.getByRole('spinbutton', { name: '담당자 세션 수', exact: true }).fill('17');
  assert.ok(await page.evaluate(() => window.sentMessages.some(m => m.type === 'control.flow.sessionLimit' && m.count === 17)));
  display = { count: 17, agentIds: sessions.map(s => s.agentId) };
  await emit({ type: 'control.flow.snapshot', chats, sessionDisplay: display });
  assert.deepEqual(await ids(), display.agentIds);
  chats[0].closedSessions = { 'sync-owner-2': 'closed' };
  display = { count: 6, agentIds: sessions.filter(s => s.agentId !== 'sync-owner-2').slice(0, 6).map(s => s.agentId) };
  await emit({ type: 'control.flow.snapshot', chats, sessionDisplay: display });
  const right = await ids();
  assert.deepEqual(right, display.agentIds);
  // The closed owners open from the owner bar (Human 2026-11-15); owners past the count have no list (Human 2026-11-25).
  assert.equal(await page.locator('[data-owner-action="group:more"]').count(), 0, 'No hidden-owner toggle');
  await page.locator('[data-owner-action="group:closed"]').click();
  assert.equal(await page.locator('[data-kind="closed-session"]').count(), 1);
  await page.locator('[data-kind="closed-session"]').first().getByRole('button', { name: '기록 보기' }).click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(m => m.type === 'work.chat.open' && m.agentId === 'sync-owner-2')));
  await emit({ type: 'control.flow.snapshot', chats, sessionDisplay: display });
  assert.equal(await page.locator('#work-detail').isVisible(), true, 'Explicit session history survives snapshot refresh');
  assert.equal(await page.locator('[data-kind="more-session"]').count(), 0);
  await page.locator('[data-kind="closed-session"]').getByRole('button', { name: 'A02 다시 열기' }).click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(m => m.type === 'work.session.reopen' && m.agentId === 'sync-owner-2')));

  await page.screenshot({ animations: 'disabled', path: path.join(artifactDirectory('session-display-sync'), 'right.png') });
  // The chat has no session tabs or pickers any more; the owner window is the one place that lists the owners.
  await page.goto(new URL('/?lang=ko', base).href);
  await emit({ type: 'chat.sessions', sessions: sessions.map(s => ({ ...s, visible: display.agentIds.includes(s.agentId), ...(s.agentId === 'sync-owner-2' ? { closed: true } : {}) })) });
  assert.equal(await page.locator('#session-tabs, [data-session-tab], [data-session-picker]').count(), 0, 'The chat lists no sessions of its own');
  console.log('Shared session display: 17 sessions, limit changes, empty sessions, hidden and closed owners from the owner bar passed.');
}
module.exports.checkSessionDisplaySync = checkSessionDisplaySync;
