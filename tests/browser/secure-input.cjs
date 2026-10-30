const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
  // The host's one-time sealing key; the test opens the ciphertext the way the extension host does.
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const open = sealed => {
    const aesKey = crypto.privateDecrypt({ key: privateKey, oaepHash: 'sha256' }, Buffer.from(sealed.key, 'base64'));
    const data = Buffer.from(sealed.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(sealed.iv, 'base64'));
    decipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString('utf8');
  };
  const demoValue = 'NOT_A_REAL_VALUE_demo_7f3c';

  await post(initialize);
  const prompt = page.locator('#prompt'), toggle = page.locator('#secure-input-toggle');
  const fields = page.locator('#secure-input-fields'), keyInput = page.locator('.secure-input-key').first(), valueInput = page.locator('.secure-input-value').first();
  const row = index => page.locator('.secure-input-row').nth(index);
  const rowCount = () => page.locator('.secure-input-row').count();
  const active = () => toggle.evaluate(node => node.classList.contains('is-active'));
  assert.equal(await active(), false);
  assert.equal(await toggle.getAttribute('aria-pressed'), null, 'the lock adds a value rather than toggling a mode');
  assert.equal(await fields.isVisible(), false);
  assert.equal(await page.locator('#secure-input-hint').count(), 0, 'the screen-masking notice is gone');
  assert.equal(/Screen masking only|화면만 가립니다/.test(await page.locator('body').innerText()), false);
  await page.locator('.composer-region').screenshot({ path: path.join(directory, 'secure-off-v2.png') });

  await toggle.focus();
  await page.keyboard.press('Space');
  assert.equal(await active(), true);
  assert.equal(await rowCount(), 1);
  assert.equal(await fields.isVisible(), true);
  assert.equal(await keyInput.evaluate(node => node === document.activeElement), true, 'turning secure input on focuses the key');
  assert.equal(await valueInput.getAttribute('type'), 'password');
  // The rows read as secure keys: a lock per row and secure placeholders.
  assert.equal(await row(0).locator('.secure-input-lock').isVisible(), true);
  assert.match(await keyInput.getAttribute('placeholder'), /Secure key|보안 키/);
  assert.match(await valueInput.getAttribute('placeholder'), /Secure value|보안 값/);
  await prompt.fill('PUBLIC_REQUEST_TEXT');
  assert.equal(await prompt.evaluate(node => getComputedStyle(node).webkitTextSecurity), 'none', 'the message itself is no longer masked');

  // Validation happens before anything leaves the chat.
  await keyInput.fill('1BAD-KEY');
  await valueInput.fill(demoValue);
  await valueInput.press('Enter');
  assert.match(await page.locator('#input-feedback').innerText(), /GITHUB_TOKEN/);
  await keyInput.fill('DEMO_TOKEN');
  await valueInput.fill('');
  await valueInput.press('Enter');
  assert.match(await page.locator('#input-feedback').innerText(), /value|값/);
  assert.equal((await sent('secret.prepare')).length, 0);

  await valueInput.fill(demoValue);
  await page.locator('.composer-region').screenshot({ path: path.join(directory, 'secure-on-v2.png') });
  // While a run is active, filled secure fields queue a message instead of turning send into stop.
  await post({ type: 'run.state', running: true });
  assert.doesNotMatch(await page.locator('#send-button').getAttribute('aria-label'), /Stop|중지/);
  await post({ type: 'run.state', running: false });

  await valueInput.press('Enter');
  await waitForSent('secret.prepare', 1);
  const [prepare] = await sent('secret.prepare');
  assert.equal((await sent('chat.send')).length, 0, 'the message waits until the host stored the value');
  await post({ type: 'secret.challenge', id: prepare.id, publicKey });
  await waitForSent('secret.store', 1);
  const [store] = await sent('secret.store');
  assert.deepEqual(Object.keys(store).sort(), ['data', 'id', 'iv', 'key', 'name', 'type']);
  assert.equal(store.id, prepare.id);
  assert.equal(store.name, 'DEMO_TOKEN');
  assert.equal(open(store), demoValue);
  await post({ type: 'secret.stored', id: store.id, name: 'DEMO_TOKEN' });
  await waitForSent('chat.send', 1);
  let request = (await sent('chat.send')).at(-1);
  assert.match(request.text, /^PUBLIC_REQUEST_TEXT\n\n\[(Secure value key|보안 값 키): DEMO_TOKEN\]$/);
  assert.equal(request.secureInput, undefined);
  assert.equal(await page.evaluate(value => JSON.stringify(window.sentMessages).includes(value), demoValue), false, 'the value never travels in clear');
  assert.equal(await active(), false);
  assert.equal(await fields.isVisible(), false);
  assert.equal(await keyInput.inputValue(), '');
  assert.equal(await valueInput.inputValue(), '');
  await post({ type: 'chat.started', id: request.id, text: request.text, attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', goal: false, runId: 'run-demo' } });
  await waitForText(`article[data-id="${request.id}"]`, 'DEMO_TOKEN');
  const article = page.locator(`article[data-id="${request.id}"]`);
  assert.match(await article.innerText(), /PUBLIC_REQUEST_TEXT/);
  // The message shows its secure key as a lock chip, not the bracketed reference the agent reads.
  assert.deepEqual(await article.locator('.secure-key-chip').allInnerTexts(), ['DEMO_TOKEN']);
  assert.equal(await article.locator('.secure-key-chip svg').count(), 1);
  assert.match(await article.locator('.secure-key-chip').getAttribute('title'), /Secure key|보안 키/);
  assert.doesNotMatch(await article.innerText(), /\[(Secure value key|보안 값 키)/);
  await page.screenshot({ path: path.join(directory, 'secure-sent-v2.png') });

  // A value alone is a message too: the agent learns the key name.
  await toggle.click();
  await keyInput.fill('SECOND_TOKEN');
  await valueInput.fill(demoValue);
  await keyInput.press('Enter');
  await waitForSent('secret.prepare', 2);
  let next = (await sent('secret.prepare')).at(-1);
  await post({ type: 'secret.challenge', id: next.id, publicKey });
  await waitForSent('secret.store', 2);
  // A failed store keeps the entry for another try and sends nothing.
  await post({ type: 'secret.stored', id: next.id, name: 'SECOND_TOKEN', failed: true });
  await page.waitForFunction(() => !document.getElementById('input-feedback').hidden);
  assert.equal((await sent('chat.send')).length, 1);
  assert.equal(await active(), true);
  assert.equal(await keyInput.inputValue(), 'SECOND_TOKEN');
  await valueInput.press('Enter');
  await waitForSent('secret.prepare', 3);
  next = (await sent('secret.prepare')).at(-1);
  await post({ type: 'secret.challenge', id: next.id, publicKey });
  await waitForSent('secret.store', 3);
  await post({ type: 'secret.stored', id: next.id, name: 'SECOND_TOKEN' });
  await waitForSent('chat.send', 2);
  request = (await sent('chat.send')).at(-1);
  assert.match(request.text, /^\[(Secure value key|보안 값 키): SECOND_TOKEN\]$/);

  // Each lock click adds one row; the composer keeps only an X per row.
  await toggle.click();
  assert.equal(await rowCount(), 1);
  assert.equal(await page.locator('#secure-input-fields button').count(), 1);
  assert.equal(await row(0).locator('.secure-input-remove').isVisible(), true);
  await keyInput.fill('FIRST_KEY');
  await valueInput.fill(demoValue + '_1');
  await toggle.click();
  assert.equal(await rowCount(), 2);
  assert.equal(await row(1).locator('.secure-input-key').evaluate(node => node === document.activeElement), true, 'an added row focuses its key');
  assert.match(await row(1).locator('.secure-input-key').getAttribute('aria-label'), /key|키/i);
  assert.match(await row(1).locator('.secure-input-remove').getAttribute('aria-label'), /Remove|삭제/);
  await toggle.click();
  assert.equal(await rowCount(), 3);
  assert.equal(await page.locator('#secure-input-fields button').count(), 3, 'one X per row and nothing else');
  await row(1).locator('.secure-input-key').fill('FIRST_KEY');
  await row(1).locator('.secure-input-value').fill(demoValue + '_x');
  await row(1).locator('.secure-input-value').press('Enter');
  assert.match(await page.locator('#input-feedback').innerText(), /FIRST_KEY/, 'a repeated key is rejected');
  await row(1).locator('.secure-input-remove').click();
  assert.equal(await rowCount(), 2);
  assert.equal(await row(1).locator('.secure-input-key').evaluate(node => node === document.activeElement), true, 'removal focuses the next row');
  await row(1).locator('.secure-input-key').fill('SECOND_KEY');
  await row(1).locator('.secure-input-value').fill(demoValue + '_2');
  await toggle.click();
  assert.equal(await rowCount(), 3, 'an empty last row is ignored on send');
  await page.locator('.composer-region').screenshot({ path: path.join(directory, 'secure-rows-v2.png') });
  await row(1).locator('.secure-input-value').press('Enter');
  const stored = [];
  for (const [count, name] of [[4, 'FIRST_KEY'], [5, 'SECOND_KEY']]) {
    await waitForSent('secret.prepare', count);
    next = (await sent('secret.prepare')).at(-1);
    await post({ type: 'secret.challenge', id: next.id, publicKey });
    await waitForSent('secret.store', count);
    const message = (await sent('secret.store')).at(-1);
    assert.equal(message.name, name);
    stored.push(open(message));
    assert.equal((await sent('chat.send')).length, 2, 'the message waits for every value');
    await post({ type: 'secret.stored', id: message.id, name });
  }
  assert.deepEqual(stored, [demoValue + '_1', demoValue + '_2']);
  await waitForSent('chat.send', 3);
  request = (await sent('chat.send')).at(-1);
  assert.match(request.text, /^\[(Secure value key|보안 값 키): FIRST_KEY, SECOND_KEY\]$/);
  await post({ type: 'chat.started', id: request.id, text: request.text, attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', goal: false, runId: 'run-keys' } });
  await page.waitForFunction(id => document.querySelectorAll(`article[data-id="${id}"] .secure-key-chip`).length === 2, request.id);
  await page.locator(`article[data-id="${request.id}"]`).scrollIntoViewIfNeeded();
  assert.deepEqual(await page.locator(`article[data-id="${request.id}"] .secure-key-chip`).allInnerTexts(), ['FIRST_KEY', 'SECOND_KEY']);
  await page.locator(`article[data-id="${request.id}"]`).screenshot({ path: path.join(directory, 'secure-key-chips-v2.png') });
  assert.equal(await page.evaluate(value => JSON.stringify(window.sentMessages).includes(value), demoValue), false);
  assert.equal(await active(), false);
  assert.equal(await rowCount(), 1, 'sending resets to one empty row');
  assert.equal(await keyInput.inputValue(), '');

  // Removing every row closes secure input and discards the typed values.
  await toggle.click();
  await keyInput.fill('THIRD_TOKEN');
  await valueInput.fill(demoValue);
  await toggle.click();
  await row(0).locator('.secure-input-remove').click();
  assert.equal(await rowCount(), 1);
  assert.equal(await keyInput.inputValue(), '');
  await row(0).locator('.secure-input-remove').click();
  assert.equal(await active(), false);
  assert.equal(await fields.isVisible(), false);
  assert.equal(await prompt.evaluate(node => node === document.activeElement), true, 'closing returns to the message');
  await toggle.click();
  assert.equal(await rowCount(), 1);
  assert.equal(await keyInput.inputValue(), '');
  assert.equal(await valueInput.inputValue(), '');
  await row(0).locator('.secure-input-remove').click();

  // Messages masked by the earlier screen-only mode stay masked in history.
  await post({ ...initialize, secureMessageIds: ['legacy-masked'] });
  await post({ type: 'conversation.history', agentId: 'main-secure', history: { conversationId: 'conversation-one', messages: [
    { type: 'user', id: 'history-user-run-legacy', runId: 'run-legacy', text: 'HISTORY_DEMO_ONLY', secureInput: true }
  ] } });
  await waitForText('article[data-id="history-user-run-legacy"]', '[Hidden message]');
  assert.equal((await page.locator('#timeline').innerText()).includes('HISTORY_DEMO_ONLY'), false);

  await toggle.click();
  await keyInput.fill('NARROW_TOKEN');
  await valueInput.fill(demoValue);
  await toggle.click();
  await row(1).locator('.secure-input-key').fill('SECOND_NARROW');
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
    const toggleBounds = await toggle.boundingBox();
    assert.ok(toggleBounds.x >= 0 && toggleBounds.x + toggleBounds.width <= 320, 'the toggle remains reachable at narrow widths');
    // The fields share the prompt width and never widen the composer.
    const surface = await page.locator('.prompt-surface').boundingBox();
    for (const [name, locator, minimum] of [['key', keyInput, 80], ['value', valueInput, 80],
      ['remove', row(1).locator('.secure-input-remove'), 24]]) {
      const bounds = await locator.boundingBox();
      assert.ok(bounds.x >= surface.x - 0.5 && bounds.x + bounds.width <= surface.x + surface.width + 0.5 && bounds.width >= minimum,
        `${name} stays inside the prompt width: ${JSON.stringify({ bounds, surface })}`);
    }
    await page.locator('.composer-region').screenshot({ path: path.join(directory, `secure-${theme}-320-v2.png`) });
  }
  // Exercise the real manager dragstart handler, then transfer its public payload to the composer.
  while (await active()) await row(0).locator('.secure-input-remove').click();
  await page.setViewportSize({ width: 925, height: 700 });
  const fs = require('node:fs');
  const manager = await page.context().browser().newPage();
  let managerHtml = fs.readFileSync(path.join(__dirname, '../../templates/secret-manager.html'), 'utf8');
  managerHtml = managerHtml.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');
  await manager.setContent(managerHtml);
  await manager.evaluate(() => { window.acquireVsCodeApi = () => ({ postMessage() {} }); });
  for (const file of ['localization.js', 'secret-manager.js']) {
    await manager.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '../../static/js', file), 'utf8') });
  }
  await manager.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'secret.entries', entries: [{ name: 'SAVED_TOKEN', storedAt: Date.now() }]
  } })));
  await manager.evaluate(() => document.addEventListener('dragstart', event => {
    const transfer = event.dataTransfer;
    window.dragPayload = { draggable: event.target.draggable, effect: transfer.effectAllowed,
      data: Object.fromEntries([...transfer.types].map(type => [type, transfer.getData(type)])) };
  }));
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
  request = (await sent('chat.send')).at(-1);
  assert.match(request.text, /^Use this key\n\n\[(Secure value key|보안 값 키): SECOND_SAVED, SAVED_TOKEN\]$/);
  assert.deepEqual(request.attachments, [], 'key references are not file attachments');
  assert.deepEqual(await referenceNames(), [], 'sending clears the reference chips');
  await dropKey(payload.data);
  await prompt.press('Enter');
  await waitForSent('chat.send', restoredSends + 2);
  assert.match((await sent('chat.send')).at(-1).text, /^\[(Secure value key|보안 값 키): SAVED_TOKEN\]$/, 'a key-only message can be sent');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  assert.deepEqual(errors, []);
  console.log('Secure input: no masking notice, key/value validation, sealed store before send, key-only message, lock adds rows, X-only rows, failure retry, clear on OFF, legacy history masking, 320px themes, manager drag payload, reference drop/deduplication/removal/restoration and key-only sends passed.');
}
module.exports = { checkSecureInput };
