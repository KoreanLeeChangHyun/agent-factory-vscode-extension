const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function setFlowFilter(page, key, values) {
  const field = page.locator('[data-flow-filter-field="' + key + '"]');
  const toggle = field.locator('.flow-filter-toggle');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const group = page.locator('[data-flow-filter="conductorFlow.filter.' + key + '"]');
  await group.locator('[data-value="all"]').click();
  for (const value of Array.isArray(values) ? values : [values]) {
    if (value !== 'all') await group.locator('[data-value="' + value + '"]').click();
  }
  await toggle.click();
}

// Browser fixture check (acquireVsCodeApi simulated; fixture fonts differ from VS Code): the conductor tab's tools share
// the header row with the refresh button and the tabs, like the performer tab, instead of a second row below an empty one.
async function checkControlToolbar(page) {
  const evidence = artifactDirectory('control-toolbar', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(evidence, { recursive: true });
  const baseline = Boolean(process.env.CONTROL_TOOLBAR_BASELINE);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  // The performer screen's real fixture, read from its own check without changing that file.
  const source = path.join(__dirname, 'domain-resolver.cjs');
  const loaded = new Module(source, module); loaded.filename = source; loaded.paths = Module._nodeModulePaths(__dirname);
  loaded._compile(fs.readFileSync(source, 'utf8') + '\nmodule.exports.__fixture = fixture;', source);
  const route = (id, request) => ({ messageId: id, producer: 'host', revision: 1, observedAt: new Date().toISOString(), request, agentId: 'main-a', status: 'completed' });
  const run = id => ({ agentId: 'main-a', runId: 'run-' + id, messageIds: [id], request: id, status: 'completed', final: true, text: '답변' });
  const chats = [{ chatId: 'chat', title: '메인 대화', routes: [route('m1', 'PDF 내보내기 기능 추가해 줘'), route('m2', '다크 테마 색상 정리')],
    outputs: ['m1', 'm2'].map(id => ({ id: 'output-' + id, producer: 'host', revision: 1, runs: [run(id)] })) }];
  // Header row and its parts, in page coordinates.
  const measure = () => page.evaluate(() => {
    const box = element => { if (!element || element.hidden || !element.getClientRects().length) return null; const r = element.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) }; };
    const header = document.querySelector('.maestro-header'), tabs = document.querySelector('.maestro-views'), refresh = document.getElementById('maestro-refresh');
    const content = document.querySelector('body[data-control-view="flow"]') ? document.querySelector('#control-flow .flow-stage, #control-flow .flow-viewport') : document.querySelector('#domain-center');
    const controls = [...document.querySelectorAll('#control-tools :is(select, input, button)')].filter(element => element.getClientRects().length && !element.closest('[hidden]'));
    return { width: innerWidth, header: box(header), tabs: box(tabs), refresh: box(refresh), contentTop: box(content)?.top,
      toolbar: box(document.querySelector('.flow-toolbar')),
      statusLabel: box(document.querySelector('[data-flow-filter-field="status"] .flow-filter-toggle')),
      periodLabel: box(document.querySelector('[data-flow-filter-field="period"] .flow-filter-toggle')),
      controls: controls.map(element => ({ name: element.getAttribute('aria-label') || element.textContent.trim(), ...box(element) })),
      clipped: controls.filter(element => { const r = element.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).length,
      overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  const results = {};
  for (const width of [1280, 823, 808, 465, 360, 320]) {
    await page.setViewportSize({ width, height: 600 });
    await page.goto(new URL('/center?lang=ko', page.url()).href);
    await emit(loaded.exports.__fixture());
    results['performers-' + width] = await measure();
    await page.screenshot({ path: path.join(evidence, (baseline ? 'before' : 'after') + '-performers-' + width + '.png'), clip: { x: 0, y: 0, width, height: 120 } });
    await page.goto(new URL('/center?lang=ko', page.url()).href);
    await emit({ type: 'control.center.project', view: 'flow' });
    await emit({ type: 'control.flow.snapshot', chats });
    results['flow-' + width] = await measure();
    await page.screenshot({ path: path.join(evidence, (baseline ? 'before' : 'after') + '-flow-' + width + '.png'), clip: { x: 0, y: 0, width, height: 120 } });
  }
  console.log('control-toolbar', JSON.stringify(Object.fromEntries(Object.entries(results).map(([key, value]) => [key,
    { header: value.header?.height, tabsTop: value.tabs?.top, refreshTop: value.refresh?.top, toolbarTop: value.toolbar?.top, contentTop: value.contentTop, clipped: value.clipped, overflow: value.overflow }]))));
  console.log('control-toolbar-808', JSON.stringify(results['flow-808'].controls.map(c => [c.name, c.left, c.right, c.top])), JSON.stringify(results['flow-808'].tabs), JSON.stringify(results['performers-808'].controls.map(c => [c.name, c.left, c.right])));
  if (baseline) return;
  assert.deepEqual(await page.locator('[data-flow-filter="conductorFlow.filter.status"] button').evaluateAll(buttons => buttons.map(button => button.dataset.value)),
    ['all', 'running', 'waiting', 'failed', 'completed', 'cancelled', 'unknown'], 'Only basic execution states remain');
  for (const width of [1280, 823, 808, 465, 360, 320]) {
    const flow = results['flow-' + width];
    // The conductor tools are in the header's tool area, not in a row of their own under it.
    // (A narrow panel lays the tools out as part of the header row itself, so each control is checked.)
    assert.equal(flow.controls.length, 5, 'status, period, session limit, search and refresh remain on the header at ' + width);
    assert.ok(flow.header.height <= 28, 'the complete header is one row at ' + width + ': ' + JSON.stringify(flow));
    assert.ok(flow.controls.every(control => control.top >= flow.header.top && control.bottom <= flow.header.bottom + 1),
      'every conductor control is in the header at ' + width + ': ' + JSON.stringify(flow));
    assert.ok(flow.contentTop >= flow.header.bottom, 'the diagram starts below the header');
    assert.equal(flow.clipped, 0, 'no conductor control is cut off at ' + width);
    assert.equal(flow.overflow, false, 'no horizontal page scroll at ' + width);
    assert.ok(flow.statusLabel && flow.periodLabel && Math.abs(flow.statusLabel.top - flow.periodLabel.top) <= 1, 'status and period share one row at ' + width);
    const search = flow.controls.find(control => control.name === '검색');
    assert.ok(Math.abs(flow.refresh.top - search.top) <= 1, 'refresh stays beside the search row at ' + width);

  }
  assert.equal(await page.locator('.maestro-views').count(), 0, 'The screen header has no feature tabs');
  // Status, period and search keep working after the zoom controls are removed.
  await page.setViewportSize({ width: 808, height: 600 });
  const graph = page.locator('#control-flow .flow-graph');
  const status = page.locator('[data-flow-filter="conductorFlow.filter.status"]');
  const statusToggle = page.locator('[data-flow-filter-field="status"] > .flow-filter-toggle');
  const periodToggle = page.locator('[data-flow-filter-field="period"] > .flow-filter-toggle');
  await setFlowFilter(page, 'status', 'all');
  await page.setViewportSize({ width: 360, height: 402 });
  const running = status.locator('[data-value="running"]'), waiting = status.locator('[data-value="waiting"]');
  await statusToggle.focus(); await page.keyboard.press('ArrowDown');
  assert.equal(await statusToggle.getAttribute('aria-expanded'), 'true');
  await running.focus(); await page.keyboard.press('Space');
  await waiting.focus(); await page.keyboard.press('Enter');
  assert.equal(await running.getAttribute('aria-pressed'), 'true');
  assert.equal(await waiting.getAttribute('aria-pressed'), 'true', 'multiple buttons stay selected');
  assert.equal(await status.locator('[data-value="all"]').getAttribute('aria-pressed'), 'false');
  assert.equal(await statusToggle.getAttribute('aria-expanded'), 'true', 'multiple choices keep the popup open');
  for (const button of await status.getByRole('button').all()) {
    const bounds = await button.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 360 && bounds.y >= 0 && bounds.y + bounds.height <= 402, 'each button fits a narrow viewport');
  }
  await page.screenshot({ path: path.join(evidence, 'multiselect-status-360.png') });
  await page.keyboard.press('Escape');
  assert.equal(await statusToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await statusToggle.evaluate(node => document.activeElement === node), true, 'Escape restores trigger focus');
  await page.setViewportSize({ width: 808, height: 600 });
  await setFlowFilter(page, 'status', 'all');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2);
  await page.getByRole('searchbox', { name: '검색', exact: true }).fill('다크');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1);
  await page.getByRole('searchbox', { name: '검색', exact: true }).fill('');
  await setFlowFilter(page, 'period', ['today', 'custom']);
  await periodToggle.click();
  assert.equal(await page.getByLabel('시작일', { exact: true }).isVisible(), true);
  assert.equal(await page.locator('[data-flow-filter="conductorFlow.filter.period"]').locator('[aria-pressed="true"]').count(), 2);
  await page.setViewportSize({ width: 320, height: 600 });
  for (const input of await page.locator('.flow-dates input').all()) {
    const bounds = await input.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320, 'custom dates fit a narrow viewport');
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
  await page.screenshot({ path: path.join(evidence, 'custom-period-320.png') });
  await page.setViewportSize({ width: 808, height: 600 });
  await setFlowFilter(page, 'period', 'all');
  await setFlowFilter(page, 'status', ['running', 'completed']);
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2, 'multiple statuses include completed requests');
  assert.equal(await status.locator('[aria-pressed="true"]').count(), 2);
  await statusToggle.click();
  await status.locator('[data-value="completed"]').click();
  assert.equal(await graph.locator('[data-kind="request"]').count(), 0);
  await status.locator('[data-value="running"]').click();
  assert.equal(await status.locator('[data-value="all"]').getAttribute('aria-pressed'), 'true', 'deselecting the last value restores all');
  await setFlowFilter(page, 'status', 'all');
  for (const name of ['확대', '축소', '기본 크기']) {
    assert.equal(await page.locator('#control-tools').getByRole('button', { name, exact: true }).count(), 0, name + ' removed');
  }
  // Keyboard order follows the row: conductor tools, then refresh, then the tabs.
  await statusToggle.focus();
  const order = [];
  for (let i = 0; i < 20; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent.trim())); }
  assert.ok(order.includes('검색'), 'filter buttons remain in keyboard order before search');
  assert.ok(order.indexOf('maestro-refresh') > order.indexOf('검색'), 'refresh follows the conductor tools: ' + JSON.stringify(order));
  const sent = await page.evaluate(() => window.sentMessages.length);
  await page.locator('#maestro-refresh').click();
  assert.ok(await page.evaluate(n => window.sentMessages.slice(n).some(message => message.type === 'project.tasks.request'), sent), 'refresh still asks the host');
  await emit({ type: 'control.center.project', view: 'performers' });
  assert.equal(await page.locator('body').getAttribute('data-control-view'), 'performers', 'the host can bind the performer editor');
}

module.exports = { checkControlToolbar, setFlowFilter };
