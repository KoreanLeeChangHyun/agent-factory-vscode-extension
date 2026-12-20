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
      ownerActions: controls.filter(element => element.closest('.work-owner-bar') && element.dataset.ownerAction?.startsWith('add:')).length,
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
  assert.equal(await page.locator('[data-flow-filter], [data-flow-filter-field]').count(), 0, 'Retired status and period filters do not return to the work toolbar');
  for (const width of [1280, 823, 808, 465, 360, 320]) {
    const flow = results['flow-' + width];
    // The owner actions end the header row in the work view (Human 2026-11-15, message 551c42e1, "한줄로 합치고 디자인도
    // 바꿔"; landed 2026-11-25 in 4d199fc): question limit, owner limit, refresh, then the owner add button.
    assert.equal(flow.controls.length, 4, 'Question limit, owner limit, refresh and the owner add action share the header');
    assert.equal(flow.ownerActions, 1, 'The fourth header control is the owner add action');
    // One row as tall as the single chat's screen row (Human 2026-12-05, message 4ab70783; tab-row-height.cjs).
    assert.equal(flow.header.height, 33, JSON.stringify(flow));
    assert.ok(flow.controls.every(control => control.top >= flow.header.top && control.bottom <= flow.header.bottom + 1));
    assert.ok(flow.contentTop >= flow.header.bottom);
    assert.equal(flow.clipped, 0);
    assert.equal(flow.overflow, false);
  }
  const questions = page.locator('[data-flow-focus="session-question-limit"]');
  const owners = page.locator('[data-flow-focus="owner-session-limit"]');
  await questions.fill('7');
  await owners.fill('3');
  await questions.focus(); await page.keyboard.press('Tab');
  assert.equal(await owners.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('#maestro-refresh').evaluate(node => document.activeElement === node), true);
  await owners.fill('0'); await owners.blur();
  assert.equal(await owners.inputValue(), '3', 'Invalid values preserve the last accepted owner count');
  const sent = await page.evaluate(() => window.sentMessages.length);
  await page.locator('#maestro-refresh').click();
  assert.ok(await page.evaluate(n => window.sentMessages.slice(n).some(message => message.type === 'project.tasks.request'), sent));
  await emit({ type: 'control.center.project', view: 'performers' });
  assert.equal(await page.locator('body').getAttribute('data-control-view'), 'flow', 'Legacy performer links open the unified work editor');

}

module.exports = { checkControlToolbar, setFlowFilter };
