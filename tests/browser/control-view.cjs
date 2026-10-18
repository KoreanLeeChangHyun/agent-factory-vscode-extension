const assert = require('node:assert/strict');

// Each control-center screen is its own editor tab. A tab button asks the host to open that editor;
// the fixture page then plays that editor by receiving the host's project message for the screen.
const TABS = { performers: '#domain-center-view', dashboard: '#control-dashboard-view', flow: '#control-flow-view', logs: '#control-logs-view', docs: '#control-docs-view' };
async function openControlView(page, view) {
  const tab = page.locator(TABS[view]);
  if (await tab.getAttribute('aria-current') === 'page') { await tab.click(); return; }
  const before = await page.evaluate(() => (window.sentMessages || []).length);
  await tab.click();
  const sent = await page.evaluate(count => (window.sentMessages || []).slice(count).filter(m => m.type === 'control.view.open'), before);
  assert.deepEqual(sent.map(m => m.view), [view], 'the tab asks the host to open its own editor');
  await page.evaluate(next => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.center.project', view: next } })), view);
}
module.exports = { openControlView };
