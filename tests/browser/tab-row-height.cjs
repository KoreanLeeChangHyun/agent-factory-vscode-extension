const assert = require('node:assert/strict');
const path = require('node:path');
const { openControlView } = require('./control-view.cjs');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// The row under the editor tabs has one height in every screen, so a single chat beside the owner or dashboard screen
// lines up horizontally (Human 2026-12-05, message 4ab70783: "탭 높이를 통일해서 가로 정렬을 맞추도록").
exports.checkTabRowHeight = async function (page) {
  const artifact = artifactDirectory('tab-row-height');
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  const box = selector => page.locator(selector).first().evaluate(element => { const r = element.getBoundingClientRect(); return { top: r.top, height: r.height, bottom: r.bottom }; });
  const rows = {};
  for (const width of [1280, 795, 360]) {
    await page.setViewportSize({ width, height: 600 });
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await emit({ type: 'host.initialize', panelId: 'row', agentId: 'main-chat', conversationId: 'row', role: 'main', title: '단독자', model: 'main-model', reasoning: 'medium',
      runtimeAvailable: true, capabilities: { submit: capability, send: capability }, conductorChat: false });
    rows['single-' + width] = await box('#conductor-panel-bar');
    await page.screenshot({ path: path.join(artifact, 'single-' + width + '.png'), clip: { x: 0, y: 0, width, height: 80 } });
    for (const view of ['flow', 'dashboard', 'memory']) {
      await page.goto(new URL('/center?lang=ko', page.url()).href);
      await openControlView(page, view);
      if (view === 'flow') await emit({ type: 'control.flow.snapshot', chats: [] });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      rows[view + '-' + width] = await box('.maestro-header');
      if (view === 'dashboard') {
        const tabs = await page.locator('.dashboard-tabs > button, .dashboard-refresh').evaluateAll(items => items.map(item => { const r = item.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
        assert.ok(tabs.every(tab => tab.top >= 0 && tab.bottom <= rows[view + '-' + width].bottom - 1 && Math.abs(tab.top - tabs[0].top) <= 1), 'the dashboard tabs and refresh share one row inside the header at ' + width + ': ' + JSON.stringify(tabs));
      }
      await page.screenshot({ path: path.join(artifact, view + '-' + width + '.png'), clip: { x: 0, y: 0, width, height: 80 } });
    }
  }
  console.log('tab-row-height', JSON.stringify(rows));
  const expected = rows['single-1280'];
  for (const [name, row] of Object.entries(rows)) {
    assert.ok(Math.abs(row.top) <= 0.5, name + ' starts at the top: ' + JSON.stringify(row));
    assert.ok(Math.abs(row.bottom - expected.bottom) <= 0.5, name + ' ends where the single chat row ends: ' + JSON.stringify({ row, expected }));
  }
};
