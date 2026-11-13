const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function checkGeneralPreferences(page) {
  const settings = { startup: 'restore', notifyCompleted: true, notifyFailed: true, notifyDecision: true, notifyBackgroundOnly: true, notifySound: false };
  const emit = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  await emit({ type: 'general.updated', settings });
  await require('./settings-fit.cjs').openRecoveryPreferences(page);
  await page.locator('#ui-language').selectOption('ko');
  assert.equal(await page.locator('#general-startup').inputValue(), 'restore');
  await page.locator('#general-startup').selectOption('new');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'general.set').at(-1)), { type: 'general.set', key: 'startup', value: 'new' });
  for (const key of ['notifyCompleted', 'notifyFailed', 'notifyDecision', 'notifyBackgroundOnly', 'notifySound']) {
    const control = page.locator(`[data-general-setting="${key}"]`);
    assert.equal(await control.isChecked(), settings[key]);
    await control.focus(); await page.keyboard.press('Space');
    assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'general.set').at(-1)), { type: 'general.set', key, value: !settings[key] });
  }
  await emit({ type: 'general.updated', settings, error: 'Save failed' });
  assert.equal(await page.locator('#general-startup').inputValue(), 'restore');
  assert.equal(await page.locator('[data-general-setting="notifySound"]').isChecked(), false);
  assert.equal(await page.locator('#general-settings-status').textContent(), 'Save failed');
  await emit({ type: 'general.updated', settings });
  assert.equal(await page.locator('#general-settings-status').isVisible(), false);
  assert.equal(await page.locator('#docs-audit-description').count(), 0, 'The documents check has no description line');
  assert.deepEqual(await page.locator('#settings-panel-general .general-section-title').allTextContents(), ['화면', '실행', '알림']);
  const artifact = artifactDirectory('general-settings', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifact, { recursive: true });
  for (const size of [{ width: 595, height: 637 }, { width: 360, height: 640 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(size);
    const panel = page.locator('#settings-panel-general');
    assert.equal(await panel.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
    const first = await page.locator('#ui-language').boundingBox();
    const startup = await page.locator('#general-startup').boundingBox();
    const permissions = await page.locator('[data-setting="permissions"]').boundingBox();
    assert.ok(first.y < startup.y && startup.y < permissions.y);
    assert.ok(Math.abs(first.x - startup.x) < 1 && Math.abs(first.x - permissions.x) < 1);
    const sound = page.locator('[data-general-setting="notifySound"]');
    await sound.focus();
    assert.equal(await sound.evaluate(el => el === document.activeElement), true);
    await panel.evaluate(el => { el.scrollTop = 0; });
    await page.locator('#status-settings').screenshot({ path: path.join(artifact, `general-${size.width}x${size.height}.png`) });
  }
  await page.locator('#ui-language').selectOption('en');
  assert.equal(await page.locator('#general-notifications-title').textContent(), 'Notifications');
  const boxes = await page.locator('.general-notify-row').evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(), input = node.querySelector('.general-switch').getBoundingClientRect(); return { left: box.left, right: box.right, top: box.top, switch: input.left }; }));
  const select = await page.locator('#ui-language').boundingBox();
  const language = await page.locator('label[for="ui-language"] > span').boundingBox();
  assert.equal(boxes.length, 5);
  assert.ok(boxes.slice(0, 3).every(box => Math.abs(box.top - boxes[0].top) < 1) && boxes.slice(3).every(box => Math.abs(box.top - boxes[3].top) < 1), 'Notifications fill three columns: events, then delivery options');
  assert.ok([0, 3].every(index => Math.abs(boxes[index].switch - language.x) < 1) && [1, 4].every(index => Math.abs(boxes[index].switch - select.x) < 1), 'Columns 1 and 2 start at the label edge and the select edge');
  assert.ok(Math.abs(boxes[2].right - (select.x + select.width)) < 1, 'Column 3 ends at the select edge');
  const titles = await page.locator('#settings-panel-general .general-section-title').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left));
  assert.ok(titles.every(left => Math.abs(left - language.x) < 1), 'Group headers share the left edge');
  // Every group keeps one vertical rhythm: header → first row and row → row use the same spacing as the selects.
  const pitch = await page.locator('#ui-language, #general-color-theme').evaluateAll(nodes => nodes[1].getBoundingClientRect().top - nodes[0].getBoundingClientRect().top);
  const rows = await page.locator('.general-notify-row').evaluateAll(nodes => [nodes[0], nodes[3]].map(node => node.getBoundingClientRect().top));
  assert.ok(rows.slice(1).every((top, index) => Math.abs(top - rows[index] - pitch) < 1), 'Notification rows use the select row pitch');
  const gaps = await page.locator('#settings-panel-general .general-section-title').evaluateAll(nodes => nodes.map(node => {
    const next = node.nextElementSibling; const first = next.matches('.general-notify-columns') ? next.querySelector('.general-notify-row') : next;
    return Math.round(first.getBoundingClientRect().top - node.getBoundingClientRect().bottom);
  }));
  assert.equal(new Set(gaps).size, 1, 'Every header sits the same distance above its first row');
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'general-restored', role: 'main', runtimeAvailable: false, generalSettings: { ...settings, startup: 'new', notifyFailed: false } });
  await require('./settings-fit.cjs').openRecoveryPreferences(page);
  assert.equal(await page.locator('#general-startup').inputValue(), 'new');
  assert.equal(await page.locator('[data-general-setting="notifyFailed"]').isChecked(), false);
}
module.exports = { checkGeneralPreferences };
