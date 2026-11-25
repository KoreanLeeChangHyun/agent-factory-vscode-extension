const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkSecureInput(page) {
  const directory = artifactDirectory('secure-input');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const post = data => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const waitForSent = (type, count) => page.waitForFunction(({ type, count }) =>
    window.sentMessages.filter(message => message.type === type).length >= count, { type, count });
  const waitForText = (selector, text) => page.waitForFunction(({ selector, text }) =>
    document.querySelector(selector)?.innerText.includes(text), { selector, text });
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const initialize = { type: 'host.initialize', panelId: 'secure-fixture', agentId: 'main-secure', conversationId: 'conversation-one', role: 'main', runtimeAvailable: true,
    botsEnabled: false, botsAvailable: false, companionAvailable: false, capabilities: { submit: capability, send: capability } };
  await post(initialize);
  const prompt = page.locator('#prompt');
  assert.equal(await page.locator('#secure-input-fields').count(), 0, 'the composer has no key and value rows');
  assert.equal(await page.locator('#secure-input-hint').count(), 0, 'the screen-masking notice is gone');
  assert.equal(/Screen masking only|화면만 가립니다/.test(await page.locator('body').innerText()), false);
  // No key buttons: "$" attaches keys and its list opens the key window (Human 2026-11-15, message 477ea529).
  assert.equal(await page.locator('#secure-input-toggle').count(), 0, 'the separate lock button is gone');
  assert.equal(await page.locator('#secure-key-button').count(), 0, 'the key attach button is gone');
  await page.locator('.composer-region').screenshot({ path: path.join(directory, 'secure-off-v2.png') });

  // The chat itself never takes a value; values are added in the secure key window.
  assert.equal(await page.locator('#composer input[type="password"], .composer input[type="password"]').count(), 0);
  assert.equal((await sent('secret.prepare')).length, 0);

  // A sent message shows its secure keys as lock chips, not the bracketed reference the agent reads.
  await post({ type: 'chat.started', id: 'keys-message', text: 'PUBLIC_REQUEST_TEXT\n\n[Secure value key: FIRST_KEY, SECOND_KEY]', attachments: [],
    submission: { taskMode: 'direct', businessMode: 'normal', goal: false, runId: 'run-keys' } });
  await page.waitForFunction(() => document.querySelectorAll('article[data-id="keys-message"] .secure-key-chip').length === 2);
  const article = page.locator('article[data-id="keys-message"]');
  // A message outside the view skips rendering (content-visibility), so its rendered text is read once it is drawn.
  await waitForText('article[data-id="keys-message"]', 'PUBLIC_REQUEST_TEXT');
  assert.match(await article.innerText(), /PUBLIC_REQUEST_TEXT/);
  assert.deepEqual(await article.locator('.secure-key-chip').allInnerTexts(), ['FIRST_KEY', 'SECOND_KEY']);
  assert.match(await article.locator('.secure-key-chip').first().getAttribute('title'), /Secure key|보안 키/);
  assert.doesNotMatch(await article.innerText(), /\[(Secure value key|보안 값 키)/);
  await article.screenshot({ path: path.join(directory, 'secure-key-chips-v2.png') });

  // Messages masked by the earlier screen-only mode stay masked in history.
  await post({ ...initialize, secureMessageIds: ['legacy-masked'] });
  await post({ type: 'conversation.history', agentId: 'main-secure', history: { conversationId: 'conversation-one', messages: [
    { type: 'user', id: 'history-user-run-legacy', runId: 'run-legacy', text: 'HISTORY_DEMO_ONLY', secureInput: true }
  ] } });
  await waitForText('article[data-id="history-user-run-legacy"]', '[Hidden message]');
  assert.equal((await page.locator('#timeline').innerText()).includes('HISTORY_DEMO_ONLY'), false);

  for (const [theme, background, foreground] of [['light', '#ffffff', '#222222'], ['dark', '#1e1e1e', '#d4d4d4']]) {
    await page.evaluate(({ background, foreground }) => {
      document.body.className = background === '#ffffff' ? 'vscode-light' : 'vscode-dark';
      for (const [token, value] of Object.entries({
        '--vscode-editor-background': background, '--vscode-foreground': foreground,
        '--vscode-input-background': background === '#ffffff' ? '#f2f2f2' : '#313131',
        '--vscode-input-foreground': foreground, '--vscode-editor-foreground': foreground,
        '--vscode-editorWidget-background': background,
        '--vscode-descriptionForeground': background === '#ffffff' ? '#555555' : '#aaaaaa',
        '--vscode-input-border': background === '#ffffff' ? '#888888' : '#555555'
      })) document.documentElement.style.setProperty(token, value);
    }, { background, foreground });
    await page.setViewportSize({ width: 320, height: 900 });
    await page.locator('.composer-region').screenshot({ path: path.join(directory, `secure-${theme}-320-v2.png`) });
  }
  // Exercise the real manager dragstart handler, then transfer its public payload to the composer.
  await page.setViewportSize({ width: 925, height: 700 });
  const fs = require('node:fs');
  const manager = await page.context().browser().newPage();
  let managerHtml = fs.readFileSync(path.join(__dirname, '../../templates/secret-manager.html'), 'utf8');
  managerHtml = managerHtml.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
  await manager.setContent(managerHtml);
  await manager.evaluate(() => { window.acquireVsCodeApi = () => ({ postMessage() {}, getState() {}, setState() {} }); });
  for (const file of ['localization.js', 'secret-manager.js']) {
    await manager.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../../static/js', file), 'utf8') });
  }
  await manager.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'secret.entries', entries: [{ name: 'SAVED_TOKEN', storedAt: Date.now() }]
  } })));
  // The keys are the Variables window's "$" tab (Human 2026-11-15, message c06d8830).
  await manager.locator('#variables-tab-secrets').click();
  await manager.evaluate(() => document.addEventListener('dragstart', event => {
    const transfer = event.dataTransfer;
    window.dragPayload = { draggable: event.target.draggable, effect: transfer.effectAllowed,
      data: Object.fromEntries([...transfer.types].map(type => [type, transfer.getData(type)])) };
  }));
  // The key field keeps only what a key may contain, so the window needs no format notice.
  const addName = manager.locator('#secret-add-name');
  await addName.pressSequentially('12my-key.한 X_1');
  assert.equal(await addName.inputValue(), 'mykeyX_1');
  await manager.locator('#secret-add-submit').click();
  assert.equal(await manager.locator('#secret-add-value').evaluate(node => node === document.activeElement), true, 'an empty value only takes focus');
  assert.equal(await manager.locator('#secret-feedback').isHidden(), true, 'no notice is shown for an empty value');
  assert.doesNotMatch(await manager.locator('body').innerText(), /GITHUB_TOKEN|영문자|letters, digits/);
  await addName.fill('');
  await manager.locator('#secret-add-submit').click();
  assert.equal(await addName.evaluate(node => node === document.activeElement), true, 'an empty key only takes focus');
  assert.equal(await manager.locator('#secret-feedback').isHidden(), true);
  await manager.locator('.secret-name').dragTo(manager.locator('#secret-add-name'));
  const payload = await manager.evaluate(() => window.dragPayload);
  assert.equal(payload.draggable, true);
  assert.equal(payload.effect, 'copy');
  assert.deepEqual(JSON.parse(payload.data['application/x-agent-factory-secure-key']), { name: 'SAVED_TOKEN' });
  assert.match(payload.data['text/plain'], /SAVED_TOKEN/);
  await manager.close();
  const dropKey = async data => page.evaluate(data => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
    const target = document.getElementById('prompt');
    target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, data);
  const referenceNames = () => page.locator('#secure-key-attachments .attachment-chip-name').allTextContents();
  const sendsBeforeDrop = (await sent('chat.send')).length;
  const storesBeforeDrop = (await sent('secret.store')).length;
  await prompt.fill('Use this key');
  await dropKey(payload.data);
  await dropKey(payload.data);
  assert.deepEqual(await referenceNames(), ['SAVED_TOKEN'], 'repeat drops do not duplicate a key');
  assert.equal(await prompt.inputValue(), 'Use this key', 'dragging preserves the typed message');
  assert.equal((await sent('chat.send')).length, sendsBeforeDrop, 'dropping never sends automatically');
  assert.equal((await sent('secret.store')).length, storesBeforeDrop, 'a saved reference never asks for the value again');
  assert.equal(await page.locator('#drop-overlay').isVisible(), false);
  for (const invalid of ['not json', JSON.stringify({ name: 'BAD\\KEY' }), JSON.stringify({ name: 'x'.repeat(129) }), JSON.stringify({ value: 'dummy' })]) {
    await dropKey({ 'application/x-agent-factory-secure-key': invalid });
  }
  assert.deepEqual(await referenceNames(), ['SAVED_TOKEN'], 'malformed payloads add no keys or prompt text');
  await dropKey({ 'application/x-agent-factory-secure-key': JSON.stringify({ name: 'SECOND_SAVED' }) });
  await page.locator('#secure-key-attachments button').first().click();
  assert.deepEqual(await referenceNames(), ['SECOND_SAVED'], 'a reference can be removed before sending');
  await dropKey(payload.data);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await post(initialize);
  assert.deepEqual(await referenceNames(), ['SECOND_SAVED', 'SAVED_TOKEN'], 'draft references survive a reload');
  assert.equal(await prompt.inputValue(), 'Use this key');
  for (const width of [320, 925]) {
    await page.setViewportSize({ width, height: 700 });
    assert.equal(await page.locator('#secure-key-attachments').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    const composerBounds = await page.locator('.composer-region').boundingBox();
    assert.ok(composerBounds.x >= 0 && composerBounds.x + composerBounds.width <= width, 'references do not widen the composer');
    assert.equal(await page.locator('#secure-key-attachments button').evaluateAll(buttons => buttons.every(button => {
      const r = button.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth;
    })), true, 'every remove button stays on screen');
    await page.locator('.composer-region').screenshot({ path: path.join(directory, `secure-drop-${width}.png`) });
  }
  const restoredSends = (await sent('chat.send')).length;
  await prompt.press('Enter');
  await waitForSent('chat.send', restoredSends + 1);
  const request = (await sent('chat.send')).at(-1);
  assert.match(request.text, /^Use this key\n\n\[(Secure value key|보안 값 키): SECOND_SAVED, SAVED_TOKEN\]$/);
  assert.deepEqual(request.attachments, [], 'key references are not file attachments');
  assert.deepEqual(await referenceNames(), [], 'sending clears the reference chips');
  await dropKey(payload.data);
  await prompt.press('Enter');
  await waitForSent('chat.send', restoredSends + 2);
  assert.match((await sent('chat.send')).at(-1).text, /^\[(Secure value key|보안 값 키): SAVED_TOKEN\]$/, 'a key-only message can be sent');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));

  // Registered keys attach from the composer: "$" lists them and completes their names.
  const keyMenu = page.locator('#secure-key-menu');
  const optionNames = () => keyMenu.locator('.secure-key-option strong').allTextContents();
  const entries = { type: 'secret.entries', entries: [{ name: 'GITHUB_TOKEN', storedAt: 1 }, { name: 'NPM_TOKEN' }, { name: 'SAVED_TOKEN' }] };
  await page.setViewportSize({ width: 465, height: 556 });
  const listRequests = (await sent('secret.list')).length;
  await prompt.fill('');
  await prompt.pressSequentially('$');
  await waitForSent('secret.list', listRequests + 1);
  await post(entries);
  await keyMenu.waitFor();
  assert.deepEqual(await optionNames(), ['GITHUB_TOKEN', 'NPM_TOKEN', 'SAVED_TOKEN'], 'a bare "$" lists every key');
  assert.equal(/NOT_A_REAL|value/i.test(await keyMenu.innerText()), false, 'the list shows key names only');
  await page.locator('.composer-region').screenshot({ path: path.join(directory, 'secure-key-bare-dollar-menu.png') });
  await keyMenu.locator('.secure-key-option', { hasText: 'NPM_TOKEN' }).click();
  assert.equal(await keyMenu.isVisible(), false);
  assert.deepEqual(await referenceNames(), ['NPM_TOKEN']);
  assert.equal(await prompt.inputValue(), '', 'choosing removes only the "$"');
  await prompt.pressSequentially('$');
  await keyMenu.waitFor();
  assert.deepEqual(await optionNames(), ['GITHUB_TOKEN', 'SAVED_TOKEN'], 'attached keys are not offered again');
  await page.keyboard.press('Escape');
  assert.equal(await keyMenu.isVisible(), false);

  await prompt.fill('');
  await prompt.pressSequentially('Deploy with $git');
  assert.equal(await keyMenu.isVisible(), true);
  assert.deepEqual(await optionNames(), ['GITHUB_TOKEN']);
  await prompt.evaluate(node => { node.blur(); node.focus(); });
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  assert.equal(await keyMenu.isVisible(), true, 'A deferred blur does not close a picker after the prompt regains focus');
  await page.locator('.composer-region').screenshot({ path: path.join(directory, 'secure-key-dollar-menu.png') });
  await prompt.press('Enter');
  assert.deepEqual(await referenceNames(), ['NPM_TOKEN', 'GITHUB_TOKEN']);
  assert.equal(await prompt.inputValue(), 'Deploy with ', 'only the "$query" text is removed');
  await prompt.pressSequentially('$HOME');
  assert.equal(await keyMenu.isVisible(), false, 'a "$" word without a matching key stays plain text');
  const dollarSends = (await sent('chat.send')).length;
  await prompt.press('Enter');
  await waitForSent('chat.send', dollarSends + 1);
  assert.match((await sent('chat.send')).at(-1).text, /^Deploy with \$HOME\n\n\[(Secure value key|보안 값 키): NPM_TOKEN, GITHUB_TOKEN\]$/);

  await post({ type: 'secret.entries', entries: [] });
  await prompt.fill('');
  await prompt.pressSequentially('$');
  await keyMenu.waitFor();
  assert.match(await keyMenu.innerText(), /No secure keys are registered|등록된 보안 키가 없습니다/);
  const opens = (await sent('control.view.open')).length;
  await keyMenu.locator('.prompt-shortcut-heading button').click();
  await waitForSent('control.view.open', opens + 1);
  assert.equal((await sent('control.view.open')).at(-1).view, 'secrets');
  assert.equal((await sent('control.view.open')).at(-1).section, 'secrets', '"관리" opens the Variables window on its key tab');
  assert.equal(await keyMenu.isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('Secure input: no masking notice, lock opens the secure key window, no composer value rows, sent key chips, legacy history masking, 320px themes, manager key filtering without notices, manager drag payload, reference drop/deduplication/removal/restoration, key-only sends and the $ key picker (bare "$" lists all keys and opens the key window) passed.');
}
module.exports = { checkSecureInput };
