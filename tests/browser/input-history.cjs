const assert = require('node:assert/strict');

// Composer input history: Up/Down at the first/last line of an empty composer recall this chat's earlier messages like
// a terminal, never replace typed text, skip secure inputs, leave caret movement inside multi-line text alone and are listed
// (rebindable) in the shortcut settings.
async function checkInputHistory(page) {
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  await post({ type: 'host.initialize', panelId: 'input-history', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  await post({ type: 'chat.started', id: 'history-1', text: 'first message', attachments: [] });
  await post({ type: 'chat.started', id: 'history-2', text: 'second line one\nsecond line two', attachments: [] });
  await post({ type: 'chat.started', id: 'history-secure', text: 'API_KEY', secureInput: true, attachments: [] });
  await post({ type: 'chat.started', id: 'history-3', text: 'third message', attachments: [] });

  const prompt = page.locator('#prompt');
  const value = () => prompt.inputValue();
  const caret = () => prompt.evaluate(node => [node.selectionStart, node.selectionEnd]);
  await prompt.click();
  // Typed text is never replaced by a recalled message (Human 2026-11-13, message 160718e0).
  await prompt.fill('unsent draft');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'unsent draft', 'Up with typed text keeps the text');
  await page.keyboard.press('ArrowDown');
  assert.equal(await value(), 'unsent draft', 'Down with typed text keeps the text');
  await prompt.fill('');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'third message', 'Up recalls the latest message; the secure input after it is skipped');
  assert.deepEqual(await caret(), [13, 13], 'the caret goes to the end like a terminal');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'second line one\nsecond line two');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'second line one\nsecond line two', 'Up inside a multi-line entry moves the caret first');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'first message');
  await page.keyboard.press('ArrowDown');
  assert.equal(await value(), 'second line one\nsecond line two');
  await page.keyboard.press('ArrowDown');
  assert.equal(await value(), 'third message');
  await page.keyboard.press('ArrowDown');
  assert.equal(await value(), '', 'Down past the newest entry returns to the empty composer');
  await page.keyboard.press('ArrowDown');
  assert.equal(await value(), '');

  // Caret movement inside a multi-line draft is unchanged.
  await prompt.fill('line a\nline b');
  await prompt.evaluate(node => node.setSelectionRange(9, 9));
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'line a\nline b', 'Up on a lower line only moves the caret');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'line a\nline b', 'Up on the first line of typed text does not recall either');

  // An edited recall is typed text: the keys leave it alone, and it is sent as typed and becomes the newest entry.
  await prompt.fill('');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'third message');
  await page.keyboard.type(' edited');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'third message edited', 'Up after editing a recalled entry keeps the edit');
  await page.keyboard.press('Enter');
  const send = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1));
  assert.equal(send.text, 'third message edited');
  assert.equal(await value(), '');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'third message edited', 'a queued message is recalled before it starts');
  await page.keyboard.press('ArrowUp');
  assert.equal(await value(), 'third message');

  // The keys are listed with the composer shortcuts and accept unmodified arrows.
  // Provider recovery retains the chat preferences entry after the model shortcut is removed.
  await post({ type: 'providers.status', busy: false, errors: {}, providers: [{ id: 'codex', detected: false }] });
  await page.locator('#settings-tab-keyboard').click();
  assert.equal(await page.locator('#shortcut-row-inputPrevious').isVisible(), true);
  if (process.env.AF_RENDERING_ARTIFACT_DIR) await page.locator('#settings-panel-keyboard').screenshot({ path: require('node:path').join(process.env.AF_RENDERING_ARTIFACT_DIR, 'input-history-shortcuts.png') });
  assert.equal(await page.locator('#shortcut-inputPrevious').getAttribute('data-binding'), 'ArrowUp');
  assert.equal(await page.locator('#shortcut-inputNext').getAttribute('data-binding'), 'ArrowDown');
}

module.exports = { checkInputHistory };
