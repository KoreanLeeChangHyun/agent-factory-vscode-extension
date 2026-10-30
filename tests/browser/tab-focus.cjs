const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const { openControlView } = require('./control-view.cjs');
const fs = require('node:fs'), path = require('node:path');

// Tabs mark selection with the underline and surface only; a mouse click leaves no focus box and keyboard focus is a
// thin neutral line. Notes scope tabs share the settings tabs' size (Human request 2026-10-28, message 8bdd03fd).
async function checkTabFocus(page) {
  const artifactDir = artifactDirectory('tab-focus', process.env.AF_TAB_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const look = locator => locator.evaluate(node => {
    const style = getComputedStyle(node);
    return { outline: style.outlineStyle === 'none' ? 'none' : style.outlineWidth, height: node.getBoundingClientRect().height, fontSize: style.fontSize };
  });
  await page.setViewportSize({ width: 893, height: 943 });
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await openControlView(page, 'notes');
  const notesTab = page.locator('#notes-tab-workspace');
  await notesTab.waitFor();
  await notesTab.click();
  const notesClicked = await look(page.locator('#notes-scope [aria-selected="true"]'));
  await page.locator('.notes-header').screenshot({ path: path.join(artifactDir, 'notes-tabs-clicked.png') });
  await page.locator('#notes-scope [aria-selected="true"]').focus();
  await page.keyboard.press('ArrowLeft');
  const notesKeyboard = await look(page.locator('#notes-scope [aria-selected="true"]'));
  await page.locator('.notes-header').screenshot({ path: path.join(artifactDir, 'notes-tabs-keyboard.png') });

  await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
  await emit({ type: 'control.center.project', projectRoot: '/home/deus/workspace/agent-factory', view: 'home' });
  await page.locator('#settings-tab-status').click();
  const settingsClicked = await look(page.locator('#settings-tab-status'));
  await page.locator('#status-settings .settings-tabs').screenshot({ path: path.join(artifactDir, 'settings-tabs-clicked.png') });

  assert.equal(notesClicked.outline, 'none', 'a clicked notes tab shows no focus box: ' + JSON.stringify(notesClicked));
  assert.equal(settingsClicked.outline, 'none', 'a clicked settings tab shows no focus box: ' + JSON.stringify(settingsClicked));
  assert.equal(notesKeyboard.outline, '1px', 'keyboard focus is a thin line: ' + JSON.stringify(notesKeyboard));
  assert.equal(notesClicked.height, settingsClicked.height, 'notes and settings tabs share one height');
  assert.equal(notesClicked.fontSize, settingsClicked.fontSize, 'notes and settings tabs share one text size');
}
module.exports = { checkTabFocus };
