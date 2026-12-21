const assert = require('node:assert/strict');
const path = require('node:path');

// Chat UX: a queued message can be removed or edited before it runs, a late removal is reported, a Hangul
// composition Enter commits and sends once, and new entries are counted while the reader is above the latest one.
async function checkQueueEdit(page) {
  const screenshot = name => process.env.AF_RENDERING_ARTIFACT_DIR
    ? page.screenshot({ path: path.join(process.env.AF_RENDERING_ARTIFACT_DIR, name + '.png') }) : Promise.resolve();
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  await post({ type: 'host.initialize', panelId: 'queue-edit', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  // Background settings refresh keeps the user's selected control, including candidate rows.
  const modelControl = page.locator('#model-menu button[data-role="direct"][data-field="model"]');
  await page.locator('#model-button').click();
  await modelControl.focus();
  await post({ type: 'capabilities.updated', capabilities: { submit: capability, send: capability } });
  assert.equal(await modelControl.evaluate(node => node === document.activeElement), true, 'Capability refresh preserves model-settings focus');
  await post({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6'] });
  assert.equal(await modelControl.evaluate(node => node === document.activeElement), true, 'Model catalogue refresh preserves the selected control');
  await page.keyboard.press('Enter');
  const pickerFocus = await page.evaluate(() => ({ value: document.activeElement.dataset.value,
    open: Boolean(document.activeElement.closest('.model-picker-popup:not([hidden])')) }));
  assert.equal(pickerFocus.open, true, 'Keyboard activation enters the model picker');
  await post({ type: 'capabilities.updated', capabilities: { submit: capability, send: capability } });
  assert.deepEqual(await page.evaluate(() => ({ value: document.activeElement.dataset.value,
    open: Boolean(document.activeElement.closest('.model-picker-popup:not([hidden])')) })), pickerFocus, 'Background refresh preserves the open picker and focused option');
  await screenshot('focus-model-picker-after');
  await page.keyboard.press('Escape');
  assert.equal(await modelControl.evaluate(node => node === document.activeElement), true, 'Picker Escape returns to its own trigger');
  assert.equal(await page.locator('.agent-candidate-add').count(), 0, 'The current per-role menu has one selected model per role');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#model-button').evaluate(node => node === document.activeElement), true, 'Escape returns to the menu trigger');
  await page.locator('#prompt').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.matches('button, input, select, textarea, a[href], summary')), true, 'Tab reaches an actual control');
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'), true, 'Keyboard control has a visible focus indicator');
  await screenshot('focus-keyboard-control-after');
  await page.locator('#prompt').fill('dialog caret');
  await page.locator('#prompt').evaluate(node => node.setSelectionRange(2, 5));
  await post({ type: 'host.dialog', id: 'focus-confirmation', kind: 'confirm', title: '확인', message: '포커스 복귀 확인', confirmLabel: '확인', cancelLabel: '취소' });
  assert.equal(await page.locator('.host-dialog button').first().evaluate(node => node === document.activeElement), true);
  await screenshot('focus-dialog-after');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement === document.getElementById('prompt'));
  assert.deepEqual(await page.locator('#prompt').evaluate(node => [node.selectionStart, node.selectionEnd]), [2, 5]);
  assert.equal(await page.locator('#agent-progress').getAttribute('tabindex'), null, 'Passive progress is outside the tab order');
  assert.equal(await page.locator('.status-icon[tabindex="0"], .run-status-label[tabindex="0"]').count(), 0, 'Decorative icons and labels are outside the tab order');
  await page.locator('#prompt').fill('running');
  await page.locator('#send-button').click();
  const [running] = await sent('chat.send');
  await post({ ...running, type: 'chat.started' });
  await post({ type: 'run.state', running: true });
  for (const text of ['first queued', 'second queued', 'third queued', 'delayed queued']) {
    await page.locator('#prompt').fill(text);
    await page.locator('#send-button').click();
  }
  const queued = (await sent('chat.send')).slice(1);
  for (const request of queued) await post({ type: 'chat.pending', id: request.id });
  // Waiting messages appear in the conversation at once, after the running turn, instead of in a folded list.
  const waitingRows = page.locator('#timeline > article.message-pending');
  assert.deepEqual(await waitingRows.evaluateAll(rows => rows.map(row => row.dataset.pendingId)), queued.map(request => request.id));
  assert.deepEqual(await waitingRows.evaluateAll(rows => rows.map(row => row.querySelector('.pending-request-feedback').textContent)), ['Queued', 'Queued', 'Queued', 'Queued']);
  assert.equal(await page.locator('#timeline > article.message').last().evaluate(node => node.dataset.pendingId), queued.at(-1).id, 'waiting messages follow the latest output');
  assert.equal(await page.locator('#pending-queue-toggle').isHidden(), true, 'nothing to recover: the list above the composer stays hidden');
  await screenshot('queue-waiting-in-transcript');
  assert.equal(await page.locator('[data-queue-remove]').count(), 4);
  // Remove: the host confirms, the row disappears and focus moves to the next queued item.
  await page.getByRole('button', { name: 'Remove queued message: first queued' }).or(page.getByRole('button', { name: '대기 메시지 제거: first queued' })).click();
  const removal = (await sent('queue.remove')).at(-1);
  assert.deepEqual(removal, { type: 'queue.remove', id: queued[0].id });
  await post({ type: 'chat.removed', id: queued[0].id, removed: true });
  await page.waitForFunction(id => !window.saved.pendingRequests.some(item => item.id === id), queued[0].id);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.queueRemove), queued[1].id);
  // A delayed acknowledgement must not pull focus back from a new draft.
  await page.locator(`[data-queue-remove="${queued[3].id}"]`).click();
  await page.locator('#prompt').fill('새 입력 유지');
  await page.locator('#prompt').evaluate(node => node.setSelectionRange(2, 4));
  await post({ type: 'branch.updated', branch: 'focus-preservation' });
  await post({ type: 'run.observed', status: 'running' });
  await post({ type: 'chat.removed', id: queued[3].id, removed: true });
  assert.equal(await page.locator('#prompt').evaluate(node => node === document.activeElement), true, 'Delayed queue response preserves the current input focus');
  assert.deepEqual(await page.locator('#prompt').evaluate(node => [node.value, node.selectionStart, node.selectionEnd]), ['새 입력 유지', 2, 4]);
  await screenshot('focus-delayed-queue-after');
  await page.locator('#prompt').fill('');
  // Edit: the original text and captured execution return to an empty composer.
  await page.locator(`[data-queue-edit="${queued[1].id}"]`).click();
  assert.deepEqual((await sent('queue.remove')).at(-1), { type: 'queue.remove', id: queued[1].id, restore: true });
  await post({ type: 'chat.removed', id: queued[1].id, removed: true, restore: true });
  assert.equal(await page.locator('#prompt').inputValue(), 'second queued');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'prompt');
  assert.equal(await page.locator(`[data-queue-edit="${queued[2].id}"]`).isDisabled(), true, 'editing needs an empty composer');
  // A message that already started is reported, not hidden.
  await page.locator('#prompt').fill('');
  await page.locator(`[data-queue-remove="${queued[2].id}"]`).click();
  await post({ type: 'chat.removed', id: queued[2].id, removed: false });
  assert.equal(await page.evaluate(id => window.saved.pendingRequests.some(item => item.id === id), queued[2].id), true);
  assert.match(await page.locator('#run-status-label').textContent(), /제거하지 못했습니다|could not be removed/);
  assert.equal((await sent('chat.send')).length, 5, 'removal and editing never resend');
  // Chromium's composition engine exposes the native newline and late commit that
  // synthetic composition events alone cannot exercise.
  await post({ type: 'run.state', running: false });
  const prompt = page.locator('#prompt');
  const cdp = await page.context().newCDPSession(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluate(() => {
    window.imeEvents = [];
    const prompt = document.getElementById('prompt');
    for (const type of ['keydown', 'beforeinput', 'input', 'compositionstart', 'compositionend']) {
      prompt.addEventListener(type, event => window.imeEvents.push({ type, key: event.key,
        isComposing: event.isComposing, inputType: event.inputType, data: event.data, value: prompt.value }), true);
    }
  });
  for (const text of ['ㄱ', 'ㅋㅋ', '한글']) {
    await prompt.fill('');
    await prompt.focus();
    const before = (await sent('chat.send')).length;
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    assert.equal(await prompt.inputValue(), text);
    await prompt.press('Enter');
    await page.waitForFunction(count => window.sentMessages.filter(m => m.type === 'chat.send').length === count + 1, before, { timeout: 1500 });
    assert.equal((await sent('chat.send')).at(-1).text, text, 'the committed Hangul is sent once without a newline');
    assert.equal(await prompt.inputValue(), '', 'a late IME commit must not restore the submitted draft');
    assert.equal(await prompt.evaluate(node => document.activeElement === node), true);
  }
  // Some IMEs end composition before the Enter keydown, within the same task.
  await prompt.fill('완성');
  let before = (await sent('chat.send')).length;
  await page.evaluate(() => {
    const prompt = document.getElementById('prompt');
    prompt.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    prompt.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '성' }));
    for (let i = 0; i < 2; i++) prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(count => window.sentMessages.filter(m => m.type === 'chat.send').length === count + 1, before);
  assert.equal((await sent('chat.send')).at(-1).text, '완성');
  // Composition ending by itself does not submit. Shift+Enter keeps its native newline.
  await prompt.fill('');
  before = (await sent('chat.send')).length;
  await cdp.send('Input.imeSetComposition', { text: 'ㄴ', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '나' });
  assert.equal((await sent('chat.send')).length, before);
  await prompt.press('Shift+Enter');
  assert.equal(await prompt.inputValue(), '나\n');
  assert.equal((await sent('chat.send')).length, before);
  await prompt.fill('일반 입력');
  await prompt.press('Enter');
  assert.equal((await sent('chat.send')).length, before + 1);
  assert.equal((await sent('chat.send')).at(-1).text, '일반 입력');
  await prompt.fill('');
  await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  before = (await sent('chat.send')).length;
  await prompt.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', repeat: true, isComposing: true, bubbles: true, cancelable: true });
  assert.equal((await sent('chat.send')).length, before, 'a held Enter never submits');
  await prompt.press('Shift+Enter');
  assert.equal((await sent('chat.send')).length, before, 'Shift+Enter during composition never submits');
  assert.equal(await prompt.inputValue(), 'ㅎ\n');
  await prompt.evaluate(node => node.blur());
  assert.equal(await prompt.inputValue(), 'ㅎ\n', 'committing after Shift+Enter keeps exactly one newline');
  await prompt.fill('');
  assert.deepEqual(errors, []);
  console.log('Native Chromium IME event flow: ' + JSON.stringify(await page.evaluate(() => window.imeEvents)));
  await cdp.detach();
  // Unseen entries: counted on the jump button while the reader is above the latest entry, cleared at the bottom.
  // The reader scrolls up with the wheel, as a person would; that pauses following the latest entry.
  for (let index = 0; index < 30; index++) await post({ type: 'chat.started', id: 'filler-' + index, text: 'filler message ' + index + ' '.repeat(10) + 'x'.repeat(200), attachments: [] });
  await page.evaluate(() => { const timeline = document.getElementById('timeline'); timeline.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); timeline.scrollTop = 0; timeline.dispatchEvent(new Event('scroll')); });
  // The jump is offered for new output below the reader (orca-keys, area 5): whether the fillers already count as that
  // depends on whether they arrived while following, so the entry that arrives after the wheel is what is waited for. The
  // wheel's pause starts the unseen count from zero.
  await page.waitForFunction(() => { const timeline = document.getElementById('timeline'); return timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop > 24; });
  await post({ type: 'chat.started', id: 'arrived-1', text: 'arrived while reading', attachments: [] });
  await page.waitForFunction(() => !document.getElementById('jump-to-bottom').hidden && document.getElementById('jump-to-bottom').dataset.count === '1');
  assert.match(await page.locator('#jump-to-bottom').getAttribute('aria-label'), /1/);
  await page.locator('#jump-to-bottom').click();
  await page.waitForFunction(() => !document.getElementById('jump-to-bottom').dataset.count);
}
module.exports = { checkQueueEdit };
