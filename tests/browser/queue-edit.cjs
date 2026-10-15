const assert = require('node:assert/strict');

// Chat UX: a queued message can be removed or edited before it runs, a late removal is reported, a Hangul
// composition Enter never sends, and new entries are counted while the reader is above the latest one.
async function checkQueueEdit(page) {
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  await post({ type: 'host.initialize', panelId: 'queue-edit', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  await page.locator('#prompt').fill('running');
  await page.locator('#send-button').click();
  const [running] = await sent('chat.send');
  await post({ ...running, type: 'chat.started' });
  await post({ type: 'run.state', running: true });
  for (const text of ['first queued', 'second queued', 'third queued']) {
    await page.locator('#prompt').fill(text);
    await page.locator('#send-button').click();
  }
  const queued = (await sent('chat.send')).slice(1);
  for (const request of queued) await post({ type: 'chat.pending', id: request.id });
  if (await page.locator('#pending-queue-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#pending-queue-toggle').click();
  assert.equal(await page.locator('[data-queue-remove]').count(), 3);
  // Remove: the host confirms, the row disappears and focus moves to the next queued item.
  await page.getByRole('button', { name: 'Remove queued message: first queued' }).or(page.getByRole('button', { name: '대기 메시지 제거: first queued' })).click();
  const removal = (await sent('queue.remove')).at(-1);
  assert.deepEqual(removal, { type: 'queue.remove', id: queued[0].id });
  await post({ type: 'chat.removed', id: queued[0].id, removed: true });
  await page.waitForFunction(id => !window.saved.pendingRequests.some(item => item.id === id), queued[0].id);
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.queueRemove), queued[1].id);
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
  assert.equal((await sent('chat.send')).length, 4, 'removal and editing never resend');
  // IME: Enter during a composition does not send; after the composition ends it does.
  await post({ type: 'run.state', running: false });
  await page.locator('#prompt').fill('한글 조합');
  const before = (await sent('chat.send')).length;
  await page.evaluate(() => {
    const prompt = document.getElementById('prompt');
    prompt.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    prompt.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '합' }));
    prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  });
  assert.equal((await sent('chat.send')).length, before, 'the Enter that ends a composition does not send');
  await page.waitForTimeout(20);
  await page.locator('#prompt').press('Enter');
  assert.equal((await sent('chat.send')).length, before + 1);
  // Unseen entries: counted on the jump button while the reader is above the latest entry, cleared at the bottom.
  // The reader scrolls up with the wheel, as a person would; that pauses following the latest entry.
  for (let index = 0; index < 30; index++) await post({ type: 'chat.started', id: 'filler-' + index, text: 'filler message ' + index + ' '.repeat(10) + 'x'.repeat(200), attachments: [] });
  await page.evaluate(() => { const timeline = document.getElementById('timeline'); timeline.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); timeline.scrollTop = 0; timeline.dispatchEvent(new Event('scroll')); });
  await page.waitForFunction(() => !document.getElementById('jump-to-bottom').hidden);
  await post({ type: 'chat.started', id: 'arrived-1', text: 'arrived while reading', attachments: [] });
  await page.waitForFunction(() => document.getElementById('jump-to-bottom').dataset.count === '1');
  assert.match(await page.locator('#jump-to-bottom').getAttribute('aria-label'), /1/);
  await page.locator('#jump-to-bottom').click();
  await page.waitForFunction(() => !document.getElementById('jump-to-bottom').dataset.count);
}
module.exports = { checkQueueEdit };
