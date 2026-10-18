const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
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
  const status = board.getByRole('combobox', { name: '상태', exact: true });
  assert.equal(await board.getByRole('combobox', { name: '지휘자', exact: true }).count(), 0, 'The conductor dropdown is removed');
  const period = board.getByRole('combobox', { name: '기간', exact: true });
  const search = board.getByRole('searchbox', { name: '검색', exact: true });
  await checkFlowControlTheme(page, board);
  assert.equal(await board.locator('.flow-records, .flow-message, .flow-sources').count(), 0);
  assert.equal(await board.getByRole('combobox', { name: '요청', exact: true }).count(), 0, 'The raw request dropdown is removed');
  assert.equal(await board.locator('.flow-node-detail').isVisible(), false);
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1);
  await status.selectOption('all');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2);
  assert.equal(await graph.locator('[data-kind="conductor"]').count(), 1);
  assert.equal(await graph.locator('[data-node-id*="wrong-owner"]').count(), 0);
  assert.equal(await graph.locator('[data-kind="conductor"]').getAttribute('data-status'), 'waiting-worker');
  assert.equal(await graph.locator('[data-kind="performer"]').count(), 0, 'Overview summarizes paths without all execution records');
  await search.fill('文書');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 0);
  await search.fill('문서');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1);
  await status.selectOption('failed');
  assert.match(await graph.textContent(), /조건에 맞는 흐름/);
  await status.selectOption('all'); await search.fill('');
  await period.selectOption('custom');
  await board.getByLabel('시작일', { exact: true }).fill('2026-10-18');
  await board.getByLabel('종료일', { exact: true }).fill('2026-10-18');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2);
  await period.selectOption('all');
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
  await board.getByRole('button', { name: '확대', exact: true }).click();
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
  await board.getByRole('button', { name: '전체 흐름', exact: true }).click();
  assert.equal(await graph.getAttribute('data-view'), 'overview');

  // Same scale as the reported cumulative graph: 43 requests, 48 tasks and 53 attempts, with three owners.
  // These are synthetic records; browser regression checks never use a user's runtime as a fixture.
  const denseRoutes = Array.from({ length: 43 }, (_, i) => ({ ...route('dense-' + i), agentId: 'dense-main-' + i % 3, request: '누적 작업 ' + i }));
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
  await status.selectOption('all');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 43, 'No history cap');
  assert.equal(await graph.locator('[data-kind="conductor"]').count(), 3);
  const evidence = artifactDirectory('conductor-flow-filters');
  fs.mkdirSync(evidence, { recursive: true });
  for (const [width, height] of [[1280, 820], [721, 402], [465, 556]]) {
    await page.setViewportSize({ width, height }); await board.getByRole('button', { name: '기본 크기', exact: true }).click();
    const reading = await graph.evaluate(svg => {
      const viewport = svg.parentElement.getBoundingClientRect(), nodes = [...svg.querySelectorAll('[data-node-id]')];
      const title = svg.querySelector('.flow-node-title');
      return { firstTop: nodes[0].getBoundingClientRect().top - viewport.top,
        titlePixels: parseFloat(getComputedStyle(title).fontSize) * title.getScreenCTM().a,
        horizontalOverflow: svg.parentElement.scrollWidth > svg.parentElement.clientWidth + 1 };
    });
    assert.ok(reading.firstTop < 40, 'The first screen contains nodes, not global edge lanes');
    assert.ok(reading.titlePixels >= 13, 'Cumulative history never shrinks text');
    assert.equal(reading.horizontalOverflow, false, 'Overview fits its viewport');
    assert.equal(await board.evaluate(element => element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1), false);
    await page.screenshot({ path: path.join(evidence, 'overview-' + width + '.png') });
    await graph.locator('[data-kind="request"]').first().focus(); await page.keyboard.press('Enter');
    assert.ok(await graph.locator('[data-node-id]').count() < 12);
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
    await page.keyboard.press('Escape'); await board.getByRole('button', { name: '전체 흐름', exact: true }).click();
  }
  await page.setViewportSize({ width: 1280, height: 820 });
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
  assert.deepEqual(errors, []);
}
module.exports = { checkConductorFlow };

// VS Code injects a native WebKit focus outline before the extension's controls.
// Pointer focus must use the same palette as keyboard focus and neighboring toolbars.
async function checkFlowControlTheme(page, board) {
  const original = await page.evaluate(() => ({ style: document.documentElement.style.cssText, theme: document.documentElement.dataset.afTheme, bodyClass: document.body.className }));
  const hostStyleUrl = new URL('/flow-host-focus.css', page.url()).href;
  const hostFocus = route => route.fulfill({ contentType: 'text/css', body: 'input:focus, select:focus, textarea:focus { outline: 1px solid -webkit-focus-ring-color; outline-offset: -1px; }' });
  await page.route(hostStyleUrl, hostFocus);
  const hostStyle = await page.addStyleTag({ url: hostStyleUrl });
  const evidence = artifactDirectory('conductor-control-theme');
  fs.mkdirSync(evidence, { recursive: true });
  const select = board.getByRole('combobox', { name: '상태', exact: true });
  const search = board.getByRole('searchbox', { name: '검색', exact: true });
  const reset = board.getByRole('button', { name: '기본 크기', exact: true });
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
      const inputStyle = await palette(select), buttonStyle = await palette(reset);
      assert.equal(buttonStyle.background, inputStyle.background, 'Toolbar fields and secondary actions share the common surface');
      assert.equal((await palette(search)).background, inputStyle.background);
      assert.equal(buttonStyle.foreground, inputStyle.foreground);
      assert.equal(buttonStyle.border, inputStyle.border);
      await select.click();
      await page.screenshot({ path: path.join(evidence, mode + '-open.png') });
      await select.locator('option:checked').click();
      const pointer = await palette(select);
      assert.equal(await select.evaluate(node => document.activeElement === node && !node.matches(':focus-visible')), true,
        'The native select retains pointer focus without switching to keyboard focus');
      assert.equal(pointer.outlineWidth, '2px');
      assert.equal(pointer.outlineStyle, 'solid');
      assert.equal(pointer.outline, mode === 'high-contrast' ? 'rgb(255, 176, 0)' : 'rgb(50, 150, 246)');
      await page.screenshot({ path: path.join(evidence, mode + '-pointer-focus.png') });
      await search.focus();
      assert.equal((await palette(search)).outline, pointer.outline, 'Search and select use the same keyboard focus');
      await reset.focus();
      assert.equal((await palette(reset)).outline, pointer.outline, 'Buttons use the same keyboard focus');
      await page.screenshot({ path: path.join(evidence, mode + '-focus.png') });
      assert.equal(await board.getByRole('button', { name: '축소', exact: true }).evaluate(node => getComputedStyle(node).opacity), '0.5');
      await reset.hover();
      assert.equal(await reset.evaluate(node => getComputedStyle(node).backgroundColor), await reset.evaluate(node => {
        const probe = document.createElement('span'); probe.style.background = 'var(--af-button-hover)'; node.append(probe);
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
