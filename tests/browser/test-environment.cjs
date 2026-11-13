const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { settleSettings } = require('./settings-fit.cjs');

async function checkTestEnvironment(page) {
  const out = artifactDirectory('test-environment');
  fs.mkdirSync(out, { recursive: true });
  await page.setViewportSize({ width: 917, height: 979 });
  await page.goto(new URL('/center?view=home&lang=ko', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const initialize = { type: 'host.initialize', panelId: 'configuration', role: 'main', runtimeAvailable: true, running: false, statusItems: [], queueCount: 0 };
  const removed = async () => {
    assert.equal(await page.locator('#settings-tab-testing, #settings-panel-testing, #test-environment-settings').count(), 0, 'test records have no entry or panel in configuration');
    assert.equal(await page.evaluate(() => window.sentMessages.some(message => message.type === 'testing.request')), false, 'configuration does not load test records');
  };
  await emit(initialize);
  await removed();
  await page.locator('#settings-tab-providers').click();
  const nextTab = await page.locator('#settings-tab-providers').evaluate(tab => tab.nextElementSibling.id);
  await page.locator('#settings-tab-providers').press('ArrowRight');
  assert.notEqual(nextTab, 'settings-tab-testing');
  assert.equal(await page.locator('#' + nextTab).getAttribute('aria-selected'), 'true', 'keyboard navigation skips the removed category');
  await emit({ type: 'settings.open', section: 'testing' });
  assert.equal(await page.locator('#settings-panel-general').isVisible(), true, 'old links fall back to an available settings category');
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({
    ...window.saved,
    homeSettingsSection: 'testing',
    settingsTabOrder: ['testing', ...window.saved.settingsTabOrder]
  })));
  await page.reload();
  await settleSettings(page);
  assert.equal(await page.locator('#settings-panel-general').isVisible(), true, 'an old selected testing tab restores to settings before host initialization');
  await emit(initialize);
  await removed();
  assert.equal(await page.locator('#settings-panel-general').isVisible(), true);
  assert.equal(await page.evaluate(() => window.saved.homeSettingsSection), 'general');
  assert.equal(await page.evaluate(() => window.saved.settingsTabOrder.includes('testing')), false, 'saved category order drops the removed entry');
  await page.screenshot({ path: path.join(out, 'configuration-without-testing.png') });
  await page.setViewportSize({ width: 465, height: 556 });
  await settleSettings(page);
  await page.screenshot({ path: path.join(out, 'configuration-without-testing-narrow.png') });
}
module.exports = { checkTestEnvironment };
