const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const { setFlowFilter } = require('./control-toolbar.cjs');
const fs = require('node:fs');
const path = require('node:path');

async function checkConductorFlow(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  await emit({ type: 'control.center.project', view: 'flow' });
  assert.equal(await page.locator('#control-flow-view').textContent(), '지휘자');
  const route = id => ({ messageId: id, producer: 'host', revision: 1, observedAt: '2026-10-18T10:00:00Z',
    request: id === 'm1' ? '입력 큐 수정 <script>bad()</script>' : '문서 확인', topic: '채팅', agentId: 'main-a', status: 'completed' });
  const run = id => ({ agentId: 'main-a', runId: 'run-' + id, messageIds: [id], request: id, status: 'completed', final: true, text: '답변' });
  const chats = [{ chatId: 'chat', title: '채팅 UI', routes: [route('m1'), route('m2')], outputs: ['m1', 'm2'].map(id => ({ id: 'output-' + id, producer: 'host', revision: 1, runs: [run(id)] })) }];
  await emit({ type: 'control.flow.snapshot', chats });
  const task = (id, parentRunId, status) => ({ id, title: id, workStatus: status, runs: [{ role: 'work', agentId: 'worker-' + id,
    runId: 'run-' + id, parentRunId, status, result: status === 'completed' ? { availability: 'recorded', summary: '결과 기록됨' } : undefined }] });
  const smallEntries = [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [task('입력 큐', 'run-m1', 'running'), task('문서', 'run-m2', 'completed')] }];
  let entries = smallEntries;
  const postTasks = detail => emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [{ agentId: 'worker-입력 큐',
    latestRun: { runId: 'run-입력 큐', status: 'running', liveActivity: { text: detail } } }] } });
  await postTasks('키보드 탐색 확인 중');
  await emit({ type: 'control.flow.snapshot', chats: [{ ...chats[0], routes: [{ ...route('m1'), revision: 0, agentId: 'wrong-owner' }, route('m2')],
    outputs: ['m1', 'm2'].map(id => ({ id: 'output-' + id, producer: 'host', revision: 0, runs: [{ ...run(id), status: 'running', final: false, text: '' }] })) }] });
  const board = page.locator('#control-flow'), graph = board.locator('.flow-graph');
  const status = page.locator('[data-flow-filter="conductorFlow.filter.status"]');
  assert.equal(await page.locator('#control-tools').getByRole('combobox', { name: '지휘자', exact: true }).count(), 0, 'The conductor dropdown is removed');
  const search = page.locator('#control-tools').getByRole('searchbox', { name: '검색', exact: true });
  await checkFlowControlTheme(page, board);
  assert.equal(await board.locator('.flow-records, .flow-message, .flow-sources').count(), 0);
  assert.equal(await page.locator('#control-tools').getByRole('combobox', { name: '요청', exact: true }).count(), 0, 'The raw request dropdown is removed');
  assert.equal(await board.locator('.flow-node-detail').isVisible(), false);
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2, 'All requests are visible by default');
  await setFlowFilter(page, 'status', 'all');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2);
  assert.equal(await graph.locator('[data-kind="conductor"]').count(), 1);
  assert.equal(await graph.locator('[data-node-id*="wrong-owner"]').count(), 0);
  assert.equal(await graph.locator('[data-kind="conductor"]').getAttribute('data-status'), 'waiting');
  assert.equal(await graph.locator('[data-kind="performer"]').count(), 0, 'Overview summarizes paths without all execution records');
  // Both directions survive live updates, document reload and a newly opened editor without webview state.
  const fold = graph.locator('.flow-fold').first();
  assert.equal(await fold.getAttribute('aria-expanded'), 'true');
  const foldId = await fold.getAttribute('data-fold-id');
  await fold.click();
  assert.equal(await fold.getAttribute('aria-expanded'), 'false');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.saved.flowCollapsed), [foldId]);
  const savedFolds = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'control.flow.collapsed').at(-1).ids);
  assert.deepEqual(savedFolds, [foldId], 'Fold choices reach the host for project storage');
  await emit({ type: 'control.flow.snapshot', chats }); await postTasks('키보드 탐색 확인 중');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false', 'Incoming data preserves a collapsed session');
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats }); await postTasks('키보드 탐색 확인 중');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false', 'Webview state restores folding after reload');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  await page.reload();
  await emit({ type: 'control.center.project', view: 'flow', flowCollapsed: savedFolds });
  await emit({ type: 'control.flow.snapshot', chats }); await postTasks('키보드 탐색 확인 중');
  assert.equal(await fold.getAttribute('aria-expanded'), 'false', 'A new editor restores project folding without webview state');
  const foldingEvidence = artifactDirectory('conductor-folding');
  fs.mkdirSync(foldingEvidence, { recursive: true });
  await page.screenshot({ path: path.join(foldingEvidence, 'restored-collapsed.png') });
  await fold.focus(); await page.keyboard.press('Enter');
  assert.equal(await fold.getAttribute('aria-expanded'), 'true');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2);
  assert.deepEqual(await page.evaluate(() => window.saved.flowCollapsed), []);
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'control.flow.collapsed').at(-1).ids), []);
  await page.reload();
  await emit({ type: 'control.center.project', view: 'flow', flowCollapsed: [] });
  await emit({ type: 'control.flow.snapshot', chats }); await postTasks('키보드 탐색 확인 중');
  assert.equal(await fold.getAttribute('aria-expanded'), 'true', 'Reopening also preserves the expanded choice');
  await page.screenshot({ path: path.join(foldingEvidence, 'restored-expanded.png') });
  await search.fill('文書');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 0);
  await search.fill('문서');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1);
  await setFlowFilter(page, 'status', 'failed');
  assert.match(await graph.textContent(), /조건에 맞는 흐름/);
  await setFlowFilter(page, 'status', 'all'); await search.fill('');
  await setFlowFilter(page, 'period', 'custom');
  await page.locator('[data-flow-filter-field="period"] > .flow-filter-toggle').click();
  await page.locator('#control-tools').getByLabel('시작일', { exact: true }).fill('2026-10-18');
  await page.locator('#control-tools').getByLabel('종료일', { exact: true }).fill('2026-10-18');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2);
  await setFlowFilter(page, 'period', 'all');
  const first = graph.locator('[data-kind="request"]').first();
  await first.focus(); await page.keyboard.press('Enter');
  assert.equal(await graph.getAttribute('data-view'), 'path');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1, 'A chosen path removes unrelated requests');
  assert.equal(await graph.locator('[data-kind="task"]').count(), 1);
  assert.equal(await graph.locator('[data-kind="performer"]').count(), 1);
  assert.equal(await graph.locator('.flow-unrelated').count(), 0);
  assert.equal(await board.locator('.flow-node-detail').isVisible(), false, 'Expanding a path leaves the diagram visible');
  const active = graph.locator('[data-kind="performer"]');
  const position = await active.getAttribute('transform');
  await board.locator('.flow-viewport').evaluate(element => { element.scrollLeft = 140; element.scrollTop = 8; });
  await active.evaluate(element => element.focus({ preventScroll: true }));
  const viewportState = () => board.locator('.flow-viewport').evaluate(element => ({ width: element.clientWidth, height: element.clientHeight,
    left: element.scrollLeft, top: element.scrollTop, svgWidth: element.querySelector('svg').getAttribute('width') }));
  const beforeOpen = await viewportState();
  await page.keyboard.press('Enter');
  assert.deepEqual(await viewportState(), beforeOpen);
  assert.equal(await board.locator('.flow-node-detail').getAttribute('role'), 'dialog');
  assert.equal(await board.locator('.flow-node-detail').getAttribute('aria-modal'), 'false');
  assert.match(await board.locator('.flow-node-detail').innerText(), /키보드 탐색 확인 중/);
  const selectedId = await active.getAttribute('data-node-id');
  await page.keyboard.press('Escape');
  assert.equal(await board.locator('.flow-node-detail').isVisible(), false);
  assert.equal(await active.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.nodeId), selectedId);
  assert.deepEqual(await viewportState(), beforeOpen);
  await page.keyboard.press('Enter');
  await board.locator('.flow-node-detail').getByRole('button', { name: '로그', exact: true }).click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'control.logs.open').at(-1).runId), 'run-입력 큐');
  await active.focus(); await postTasks('완료 보고 정리 중');
  assert.equal(await active.getAttribute('transform'), position);
  assert.equal(await active.evaluate(element => element === document.activeElement), true);
  assert.match(await board.locator('.flow-node-detail').innerText(), /완료 보고 정리 중/);
  await emit({ type: 'project.tasks', entries: [], error: 'runtime unavailable' });
  assert.equal(await graph.locator('[data-kind="performer"]').getAttribute('data-status'), 'unknown');
  await postTasks('키보드 탐색 확인 중');
  await page.keyboard.press('Escape');
  await board.locator('.flow-pathbar button').click();
  assert.equal(await graph.getAttribute('data-view'), 'overview');

  // Same scale as the reported cumulative graph: 43 requests, 48 tasks and 53 attempts, with three owners.
  // These are synthetic records; browser regression checks never use a user's runtime as a fixture.
  const denseRoutes = Array.from({ length: 43 }, (_, i) => ({ ...route('dense-' + i), agentId: 'dense-main-' + i % 3,
    observedAt: new Date(Date.UTC(2026, 9, 18, 10, i)).toISOString(), request: i === 0 ? '긴 제목 요청 '.repeat(30) : '누적 작업 ' + i }));
  const denseChats = [{ chatId: 'dense', title: '누적 흐름', routes: denseRoutes, outputs: denseRoutes.map((r, i) => ({ id: 'dense-output-' + i, producer: 'host', revision: 1,
    runs: [{ ...run('dense-' + i), agentId: r.agentId, request: r.request }] })) }];
  entries = Array.from({ length: 3 }, (_, owner) => ({ id: 'dense-wf-' + owner, mainAgentId: 'dense-main-' + owner, status: 'active', tasks: [] }));
  for (let i = 0; i < 48; i++) {
    const parent = i % 43, owner = parent % 3;
    const item = task('누적 과제 ' + i, 'run-dense-' + parent, i === 0 ? 'running' : 'completed');
    if (i < 5) item.runs.push({ ...item.runs[0], runId: 'older-' + i, status: 'completed', result: { availability: 'recorded', summary: '이전 수행 결과' } });
    entries[owner].tasks.push(item);
  }
  await emit({ type: 'control.flow.snapshot', chats: denseChats }); await postTasks('누적 흐름 확인');
  await setFlowFilter(page, 'status', 'all');
  const limit = page.getByRole('spinbutton', { name: '세션당 질의 수', exact: true });
  assert.equal(await limit.inputValue(), '5');
  const questionIds = () => graph.locator('[data-kind="request"]').evaluateAll(nodes => nodes.map(node => JSON.parse(node.dataset.nodeId)[2]).sort());
  assert.deepEqual(await questionIds(), Array.from({ length: 15 }, (_, i) => 'dense-' + (28 + i)).sort(), 'Each session shows its five most recent matching requests');
  await limit.fill('1');
  assert.deepEqual(await questionIds(), ['dense-40', 'dense-41', 'dense-42']);
  // Filtering happens before the per-session limit; old records and their tasks remain searchable.
  await search.fill('긴 제목 요청');
  assert.deepEqual(await questionIds(), ['dense-0']);
  assert.ok(await graph.locator('[data-kind="assignment"]').count() > 0);
  await search.fill('');
  for (const invalid of ['', '0', '-1', '1.5']) {
    await limit.fill(invalid);
    assert.equal(await graph.locator('[data-kind="request"]').count(), 3, 'Invalid input leaves the last valid limit in effect');
    await search.focus(); assert.equal(await limit.inputValue(), '1', 'Blur restores the valid value');
  }
  await limit.fill('5');
  await emit({ type: 'control.flow.snapshot', chats: denseChats }); await postTasks('표시 제한 유지');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 15, 'Data updates keep the per-session limit');
  await graph.locator('[data-kind="request"]').first().focus(); await page.keyboard.press('Enter');
  await board.locator('.flow-pathbar button').click();
  assert.equal(await limit.inputValue(), '5');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 15, 'Returning from a path retains the limit');
  const limitEvidence = artifactDirectory('conductor-session-limit'); fs.mkdirSync(limitEvidence, { recursive: true });
  for (const width of [1280, 465, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(limitEvidence, 'limit-5-' + width + '.png') });
  }
  // Raising the display limit reveals retained records; the existing full-history navigation checks follow.
  await page.setViewportSize({ width: 1280, height: 820 });
  await limit.fill('100');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 43, 'All history remains available with a larger display limit');
  assert.equal(await graph.locator('[data-kind="conductor"]').count(), 3);
  const evidence = artifactDirectory('conductor-flow-filters');
  fs.mkdirSync(evidence, { recursive: true });

  // Back from a request path restores the list the path was entered from.
  const backButton = board.locator('.flow-pathbar button'), viewportBox = board.locator('.flow-viewport');
  const listState = () => viewportBox.evaluate(element => ({ left: element.scrollLeft, top: element.scrollTop, svgWidth: element.querySelector('svg').getAttribute('width'),
    view: element.querySelector('svg').dataset.view, focus: document.activeElement?.dataset?.nodeId ?? '' }));
  const openBack = async (title, size) => {
    const card = graph.locator('[data-kind="request"]', { hasText: title }).first();
    await card.scrollIntoViewIfNeeded(); await card.focus();
    const id = await card.getAttribute('data-node-id'), before = await listState();
    await page.keyboard.press('Enter');
    assert.equal(await graph.getAttribute('data-view'), 'path');
    assert.equal(await backButton.textContent(), '← 뒤로', 'The back control uses the user language');
    const box = await backButton.boundingBox(), area = await viewportBox.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= size && box.y < area.y, 'Back is visible above the path and inside the screen');
    return { id, before };
  };
  for (const [width, height] of [[1280, 820], [360, 700]]) {
    await page.setViewportSize({ width, height });
    await setFlowFilter(page, 'status', ['running', 'completed']); await search.fill('누적 작업 1');
    const filtered = await graph.locator('[data-kind="request"]').count();
    assert.ok(filtered > 3, 'The search leaves several requests');
    for (const [index, title] of ['누적 작업 10', '누적 작업 13', '누적 작업 10'].entries()) {
      await viewportBox.evaluate((element, top) => { element.scrollTop = top; }, 60 * index);
      const { id, before } = await openBack(title, width);
      await page.screenshot({ path: path.join(evidence, 'back-path-' + width + '.png') });
      await backButton.click();
      const after = await listState();
      assert.deepEqual({ ...after, focus: undefined }, { ...before, focus: undefined, view: 'overview' }, 'Scroll position and diagram dimensions return');
      assert.equal(after.focus, id, 'The entry card regains focus');
      assert.equal(await search.inputValue(), '누적 작업 1');
      assert.deepEqual(await status.locator('[aria-pressed="true"]').evaluateAll(nodes => nodes.map(node => node.dataset.value)), ['running', 'completed'], 'Back preserves both selected statuses');
      assert.equal(await graph.locator('[data-kind="request"]').count(), filtered, 'The filter stays applied');
      assert.equal(await backButton.isVisible(), false, 'Back is for the path only');
    }
    await page.screenshot({ path: path.join(evidence, 'back-restored-' + width + '.png') });
    // Closing the detail panel is a different action: it stays in the path.
    const { id } = await openBack('누적 작업 10', width);
    await graph.locator('[data-kind="performer"]').first().focus(); await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    assert.equal(await graph.getAttribute('data-view'), 'path', 'Closing details does not leave the path');
    await backButton.click(); assert.equal((await listState()).focus, id);
    await search.fill('');
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // A card that disappeared while the path was open: the list returns and focus falls on a card still shown.
  await openBack('누적 작업 10', 1280);
  await emit({ type: 'control.flow.snapshot', chats: [{ ...denseChats[0], chatId: 'dense-moved' }] });
  assert.equal(await graph.getAttribute('data-view'), 'overview');
  assert.equal(await backButton.isVisible(), false);
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.dataset?.nodeId) && document.activeElement.closest('.flow-graph') !== null), true, 'Focus falls back to a card');
  await emit({ type: 'control.flow.snapshot', chats: denseChats });
  assert.equal(await graph.locator('[data-kind="request"]').count(), 43);
  for (const [width, height] of [[1280, 820], [889, 985], [721, 402], [465, 556], [360, 700]]) {
    await page.setViewportSize({ width, height });
    // The overview reflows on the next ResizeObserver frame.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const reading = await graph.evaluate(svg => {
      const viewport = svg.parentElement.getBoundingClientRect(), nodes = [...svg.querySelectorAll('[data-node-id]')];
      const title = svg.querySelector('.flow-node-title');
      return { firstTop: nodes[0].getBoundingClientRect().top - viewport.top,
        titlePixels: parseFloat(getComputedStyle(title).fontSize) * title.getScreenCTM().a,
        horizontalOverflow: svg.parentElement.scrollWidth > svg.parentElement.clientWidth + 1 };
    });
    const density = await graph.evaluate(svg => { const box = svg.parentElement.getBoundingClientRect(), nodes = [...svg.querySelectorAll('[data-kind="request"]')];
      return { total: Number(svg.getAttribute('height')), visibleRequests: nodes.filter(node => { const r = node.getBoundingClientRect(); return r.top >= box.top && r.bottom <= box.bottom; }).length }; });
    // Every card keeps its texts inside itself and apart from each other (a long title is cut, never overlaps), and no
    // card overlaps its neighbour. Shared with the path view below.
    const overlaps = () => graph.evaluate(svg => {
      const cards = [...svg.querySelectorAll('[data-node-id]')].map(card => ({ id: card.dataset.nodeId, box: card.querySelector('rect').getBoundingClientRect(),
        texts: [...card.querySelectorAll(':scope > text')].map(text => text.getBoundingClientRect()).filter(r => r.width > 0) }));
      const cross = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      return cards.flatMap((card, index) => {
        const inside = card.texts.every(r => r.left >= card.box.left - 1 && r.right <= card.box.right + 1 && r.top >= card.box.top - 1 && r.bottom <= card.box.bottom + 1);
        const apart = card.texts.every((r, i) => card.texts.every((other, j) => i >= j || !cross(r, other)));
        const alone = cards.every((other, j) => j === index || !cross(card.box, other.box));
        return inside && apart && alone ? [] : [card.id];
      });
    });
    // FLOW_DENSITY_BASELINE measures an earlier layout for before/after evidence; it skips the new density checks.
    const baseline = Boolean(process.env.FLOW_DENSITY_BASELINE);
    if (!baseline) assert.deepEqual(await overlaps(), [], 'Cards keep their title, state and counts apart and inside');
    const rowHeight = await graph.evaluate(svg => Math.max(...[...svg.querySelectorAll('[data-kind="request"] rect')].map(rect => rect.getBoundingClientRect().height)));
    console.log('flow-row-height', width, rowHeight);
    if (!baseline) assert.ok(rowHeight <= (width >= 889 ? 26 : 42), 'Request cards at the performer list density: ' + rowHeight);
    // Rows include each question's delegated-task lines (Human request f702d635), so the bound is the rows themselves:
    // no row is taller than its density allows and no space is left between them beyond the 4px gaps and group breaks.
    const budget = await graph.evaluate(svg => { const rects = [...svg.querySelectorAll('[data-node-id] > rect')].map(rect => rect.getBoundingClientRect().height);
      return Math.round(rects.reduce((sum, height) => sum + height + 4, 0) + svg.querySelectorAll('[data-kind="conductor"], [data-kind="router"]').length * 8 + 24 + 4); });
    assert.ok(baseline || density.total <= budget && density.visibleRequests >= (width > 1000 ? 7 : 1), 'Compact overview keeps scrolling short: ' + JSON.stringify({ density, budget }));
    console.log('flow-density', width, JSON.stringify(density));
    assert.ok(reading.firstTop < 40, 'The first screen contains nodes, not global edge lanes');
    assert.ok(reading.titlePixels >= 13, 'Cumulative history never shrinks text');
    assert.equal(reading.horizontalOverflow, false, 'Overview fits its viewport');
    assert.equal(await board.evaluate(element => element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1), false);
    await page.screenshot({ path: path.join(evidence, 'overview-' + width + '.png') });
    await graph.locator('[data-kind="request"]').first().focus(); await page.keyboard.press('Enter');
    assert.ok(await graph.locator('[data-node-id]').count() < 12);
    if (!baseline) assert.deepEqual(await overlaps(), [], 'Path cards keep their texts apart and inside');
    await page.screenshot({ path: path.join(evidence, 'path-' + width + '.png') });
    const worker = graph.locator('[data-kind="performer"]').first();
    await worker.focus(); await page.keyboard.press('Enter');
    assert.equal(await board.locator('.flow-node-detail').isVisible(), true);
    const fits = await board.locator('.flow-node-detail').evaluate(element => {
      const panel = element.getBoundingClientRect(), stage = element.parentElement.getBoundingClientRect(), close = element.querySelector('header button').getBoundingClientRect();
      return panel.left >= stage.left - 1 && panel.right <= stage.right + 1 && panel.bottom <= stage.bottom + 1 && close.bottom <= panel.bottom;
    });
    assert.equal(fits, true);
    await page.screenshot({ path: path.join(evidence, 'detail-' + width + '.png') });
    await page.keyboard.press('Escape'); await board.locator('.flow-pathbar button').click();
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  // A chat that observed a performer run closed before the run ended: the host settles that run from its runtime record.
  // The same shape as the reported case (a Work agent chat whose request is the run itself), with synthetic identities.
  entries = []; await postTasks('');
  const decision = { chatId: 'main', title: 'Main', routes: [{ ...route('ask'), request: '전송 버튼 진행', status: 'needs-human-decision' }],
    outputs: [{ id: 'output-ask', producer: 'host', revision: 1, runs: [{ ...run('ask'), status: 'needs-human-decision', text: '확인이 필요합니다' }] }] };
  const workRun = (status, extra = {}) => ({ agentId: 'work-topic', runId: 'run-work-1', messageIds: [], request: '', status, final: false, text: '', conflicts: [], ...extra });
  const workChat = (runs, extra = {}) => ({ chatId: 'worker-chat', title: 'Work agent · work-topic', routes: [], outputs: [{ id: 'output-run-work-1', producer: 'chat', revision: 2, runs, ...extra }] });
  const cardState = async () => graph.evaluate(svg => Object.fromEntries([...svg.querySelectorAll('[data-node-id]:not([data-kind="conductor"])')].map(node =>
    [node.querySelector('.flow-node-title').textContent, node.querySelector('.flow-node-state').textContent])));
  await setFlowFilter(page, 'status', 'all');
  await emit({ type: 'control.flow.snapshot', chats: [decision, workChat([workRun('running')])] });
  assert.deepEqual(await cardState(), { '전송 버튼 진행': '◔ 대기', 'run-work-1': '◌ 진행 중' });
  await page.screenshot({ path: path.join(evidence, 'status-before-settle.png') });
  const settled = workChat([workRun('completed', { settled: true })], { producer: 'runtime-status', revision: 3 });
  await emit({ type: 'control.flow.snapshot', chats: [decision, settled] });
  assert.deepEqual(await cardState(), { '전송 버튼 진행': '◔ 대기', 'run-work-1': '✓ 완료' },
    'The settled run is completed; the open Human decision is untouched');
  await page.screenshot({ path: path.join(evidence, 'status-after-settle.png') });
  await setFlowFilter(page, 'status', 'waiting');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1, 'Waiting includes the Human decision and excludes the completed run');
  // Reopening restores the saved snapshot: a settled run stays completed, an unsettled cached run is unconfirmed, never running.
  await page.reload(); await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats: [{ ...decision, outputs: decision.outputs.map(output => ({ ...output, restored: true })) },
    { ...settled, outputs: settled.outputs.map(output => ({ ...output, restored: true })) },
    { ...workChat([{ ...workRun('running'), runId: 'run-work-2' }], { id: 'output-run-work-2', restored: true }), chatId: 'other-chat', title: 'Work agent · other' },
    { ...workChat([{ ...workRun('failed', { settled: true }), runId: 'run-work-3' }], { id: 'output-run-work-3', restored: true }), chatId: 'failed-chat', title: 'Work agent · failed' }] });
  await setFlowFilter(page, 'status', 'all');
  const reopened = await cardState();
  assert.equal(reopened['run-work-1'], '✓ 완료');
  assert.equal(reopened['run-work-2'], '· 상태 미확인');
  assert.equal(reopened['run-work-3'], '! 실패');
  assert.equal(reopened['전송 버튼 진행'], '· 상태 미확인', 'A cached Human decision is not claimed as current or completed');
  await page.screenshot({ path: path.join(evidence, 'status-reopened.png') });
  await page.reload(); await emit({ type: 'control.center.project', view: 'flow' });
  entries = smallEntries; await emit({ type: 'control.flow.snapshot', chats }); await postTasks('키보드 탐색 확인 중');
  // Isolate SVG click capture from theme serialization, under the same strict style policy.
  const captureContext = await page.context().browser().newContext();
  const capturePage = await captureContext.newPage();
  const captureErrors = [];
  capturePage.on('pageerror', error => captureErrors.push(error.message));
  capturePage.on('console', message => { if (message.type() === 'error') captureErrors.push(message.text()); });
  try {
    await capturePage.setContent(`<meta http-equiv="Content-Security-Policy" content="style-src 'self'">
      <svg width="100" height="50"><g id="capture-svg" role="button" tabindex="0"><rect width="80" height="40" /></g></svg><aside hidden>Details</aside>`);
    await capturePage.addScriptTag({ path: path.resolve(__dirname, '../../static/js/debug-capture.js') });
    await capturePage.evaluate(() => document.querySelector('#capture-svg').addEventListener('click', () => {
      const detail = document.querySelector('aside'); detail.hidden = !detail.hidden;
    }));
    const capture = () => capturePage.evaluate(async () => {
      const snapshot = await globalThis.AgentFactoryDebugCapture({ clicks: ['#capture-svg'] }, document.title);
      const documentCopy = new DOMParser().parseFromString(snapshot.html, 'text/html');
      return { found: snapshot.clicks[0].found, capturedOpen: !documentCopy.querySelector('aside').hidden, restoredClosed: document.querySelector('aside').hidden };
    });
    assert.deepEqual(await capture(), { found: true, capturedOpen: true, restoredClosed: true }, 'Capture selects SVG nodes and restores the view without weakening CSP');
    assert.deepEqual(captureErrors, []);
  } finally { await captureContext.close(); }

  // Snapshot/feed races and stale replays use the runtime versions, including a role update before the snapshot.
  const row = (kind, id, payload, version = 1, eventId = 0) => ({ kind: 'state', key: kind + ':' + id, payload: { id, ...payload }, version, id: eventId });
  const conductor = row('conductor', 'c1', { ordinal: 1, status: 'idle' });
  const request = row('request', 'q1', { conductorId: 'c1', title: '동시 질문', status: 'delegated' });
  const worker = row('worker', 'w1', { requestId: 'q1', title: '대기 작업', status: 'running' });
  await emit({ type: 'conductor.state', enabled: true, role: 'leader' });
  await emit({ type: 'conductor.feed', cursor: 11, entries: [row('worker', 'w1', { ...worker.payload, status: 'completed', result: { summary: '완료' } }, 2, 11)] });
  await emit({ type: 'conductor.state', enabled: true, role: 'follower' });
  await emit({ type: 'conductor.snapshot', snapshot: { cursor: 10, state: [conductor, request, worker] } });
  assert.equal(await page.locator('#conductor-queue-workers').isVisible(), false, 'Queue updates stay inside the conductor diagram');
  assert.ok(await board.locator('.flow-viewport').evaluate(element => element.clientHeight) > 300,
    JSON.stringify(await page.locator('#maestro-center').evaluate(element => ({ view: document.body.dataset.controlView,
      children: [...element.children].map(node => ({ id: node.id || node.tagName, hidden: node.hidden, display: getComputedStyle(node).display, height: node.getBoundingClientRect().height })) }))));
  await graph.locator('[data-kind="request"]').filter({ hasText: '동시 질문' }).click();
  const queued = graph.locator('[data-kind="performer"]').filter({ hasText: '대기 작업' });
  assert.equal(await queued.getAttribute('data-status'), 'completed');
  await emit({ type: 'conductor.feed', cursor: 12, entries: [row('worker', 'w1', worker.payload, 1, 12)] });
  assert.equal(await queued.getAttribute('data-status'), 'completed', 'Lower versions cannot regress the topology');
  await emit({ type: 'conductor.feed', cursor: 13, entries: [row('worker', 'w1', { ...worker.payload, status: 'running' }, 3, 13)] });
  await emit({ type: 'conductor.state', enabled: true, role: 'disconnected' });
  assert.equal(await queued.getAttribute('data-status'), 'unknown');
  await emit({ type: 'conductor.state', enabled: false });
  assert.equal(await queued.count(), 0, 'Disabling the queue removes its projection without affecting managed loops');
  await graph.locator('[data-kind="request"]').first().click();
  assert.equal(await graph.locator('[data-kind="performer"][data-status="running"]').count(), 1);
  // Equal display names and shared ID prefixes still expose the full recorded session identity.
  const sessionIds = ['main-aaaaaaaa-1111-2222-3333-444444444444', 'main-aaaaaaaa-5555-6666-7777-888888888888'];
  const sessionChats = sessionIds.map((agentId, i) => ({ chatId: 'identity-' + i, title: '지휘자',
    routes: [{ ...route('identity-' + i), agentId }], outputs: [] }));
  await emit({ type: 'control.flow.snapshot', chats: sessionChats });
  await emit({ type: 'project.tasks', entries: [], team: { status: 'ok', workers: [] } });
  const sessionCards = graph.locator('[data-kind="conductor"]');
  assert.equal(await sessionCards.count(), 2);
  assert.deepEqual(await sessionCards.locator('.flow-session-id').allTextContents(), sessionIds);
  const sessionEvidence = artifactDirectory('conductor-session-ids'); fs.mkdirSync(sessionEvidence, { recursive: true });
  for (const width of [1280, 465, 320]) {
    await page.setViewportSize({ width, height: 600 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (let i = 0; i < sessionIds.length; i++) {
      const card = sessionCards.nth(i), identity = card.locator('.flow-session-id');
      assert.equal(await identity.textContent(), sessionIds[i]);
      assert.equal(await identity.getAttribute('title'), sessionIds[i]);
      assert.ok((await card.getAttribute('aria-label')).includes(sessionIds[i]));
      assert.ok((await card.locator(':scope > title').textContent()).includes(sessionIds[i]));
      assert.equal(await identity.evaluate(element => {
        element.scrollLeft = element.scrollWidth;
        return element.scrollWidth - element.clientWidth - element.scrollLeft <= 1;
      }), true, 'The complete ID is reachable by scrolling its own area');
    }
    assert.equal(await board.locator('.flow-viewport').evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'Only the ID scrolls; the diagram keeps fitting');
    await page.screenshot({ path: path.join(sessionEvidence, 'session-ids-' + width + '.png') });
  }
  const foldSession = graph.locator('.flow-fold').first();
  await foldSession.click();
  assert.deepEqual(await sessionCards.locator('.flow-session-id').allTextContents(), sessionIds, 'Folding keeps both session IDs visible');
  await foldSession.click();
  await sessionCards.first().focus(); await page.keyboard.press('Enter');
  assert.equal(await board.locator('.flow-node-detail dd.flow-identity').first().textContent(), sessionIds[0], 'Details preserve the copyable full ID');
  assert.deepEqual(errors, []);
}
module.exports = { checkConductorFlow };

// VS Code injects a native WebKit focus outline before the extension's controls.
// Pointer focus must use the same palette as keyboard focus and neighboring toolbars.
async function checkFlowControlTheme(page, _board) {
  const original = await page.evaluate(() => ({ style: document.documentElement.style.cssText, theme: document.documentElement.dataset.afTheme, bodyClass: document.body.className }));
  const hostStyleUrl = new URL('/flow-host-focus.css', page.url()).href;
  const hostFocus = route => route.fulfill({ contentType: 'text/css', body: 'input:focus, select:focus, textarea:focus { outline: 1px solid -webkit-focus-ring-color; outline-offset: -1px; }' });
  await page.route(hostStyleUrl, hostFocus);
  const hostStyle = await page.addStyleTag({ url: hostStyleUrl });
  const evidence = artifactDirectory('conductor-control-theme');
  fs.mkdirSync(evidence, { recursive: true });
  const select = page.locator('[data-flow-filter-field="status"] > .flow-filter-toggle');
  const search = page.locator('#control-tools').getByRole('searchbox', { name: '검색', exact: true });
  const refresh = page.locator('#maestro-refresh');
  const palette = locator => locator.evaluate(node => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, foreground: style.color, border: style.borderTopColor, outline: style.outlineColor,
      outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, focus: style.getPropertyValue('--af-focus-color').trim() };
  });
  try {
    for (const mode of ['dark', 'light', 'high-contrast']) {
      await page.evaluate(mode => {
        const root = document.documentElement; root.dataset.afTheme = 'agent-factory-blue'; document.body.className = 'vscode-' + mode;
        const light = mode === 'light';
        for (const [key, value] of Object.entries({ '--vscode-focusBorder': '#ffb000', '--vscode-editor-background': light ? '#fafafa' : '#181818',
          '--vscode-terminal-background': light ? '#fafafa' : '#181818', '--vscode-foreground': light ? '#333333' : '#cccccc',
          '--vscode-editor-foreground': light ? '#333333' : '#cccccc', '--vscode-panel-border': light ? '#cccccc' : '#454545' })) root.style.setProperty(key, value);
      }, mode);
      await page.mouse.move(1, 1); await page.locator('#control-flow-view').focus();
      const inputStyle = await palette(select), buttonStyle = await palette(refresh);
      assert.equal(buttonStyle.background, 'rgba(0, 0, 0, 0)', 'Refresh remains a quiet icon action');
      const referenceStyle = await palette(page.locator('#maestro-filter-toggle'));
      assert.equal(inputStyle.background, referenceStyle.background, 'filter triggers reuse the existing shared filter-button surface');
      assert.equal(inputStyle.foreground, referenceStyle.foreground);
      await select.click();
      await page.screenshot({ path: path.join(evidence, mode + '-open.png') });
      await select.click();
      const pointer = await palette(select);
      assert.equal(await select.evaluate(node => document.activeElement === node), true,
        'Toggling a filter preserves button focus');
      assert.equal(pointer.outlineWidth, '2px');
      assert.equal(pointer.outlineStyle, 'solid');
      assert.equal(pointer.outline, mode === 'high-contrast' ? 'rgb(255, 176, 0)' : 'rgb(50, 150, 246)');
      await page.screenshot({ path: path.join(evidence, mode + '-pointer-focus.png') });
      await search.focus();
      assert.equal((await palette(search)).outline, pointer.outline, 'Search and select use the same keyboard focus');
      await refresh.focus();
      assert.equal((await palette(refresh)).outline, pointer.outline, 'Buttons use the same keyboard focus');
      await page.screenshot({ path: path.join(evidence, mode + '-focus.png') });
      await refresh.hover();
      assert.equal(await refresh.evaluate(node => getComputedStyle(node).backgroundColor), await refresh.evaluate(node => {
        const probe = document.createElement('span'); probe.style.background = 'var(--af-hover-background)'; node.append(probe);
        const colour = getComputedStyle(probe).backgroundColor; probe.remove(); return colour;
      }));
    }
    await page.emulateMedia({ forcedColors: 'active' });
    await search.focus();
    assert.equal((await palette(search)).outlineStyle, 'solid');
    await page.screenshot({ path: path.join(evidence, 'forced-colors.png') });
  } finally {
    await page.emulateMedia({ forcedColors: 'none' });
    await hostStyle.evaluate(node => node.remove());
    await page.unroute(hostStyleUrl, hostFocus);
    await page.evaluate(original => {
      document.documentElement.style.cssText = original.style; document.body.className = original.bodyClass;
      if (original.theme) document.documentElement.dataset.afTheme = original.theme; else delete document.documentElement.dataset.afTheme;
    }, original);
  }
}
