const assert = require('node:assert/strict');

async function checkCancellationNotice(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'host.notice', level: 'warning', text: 'Warning reference' });
  await emit({ type: 'host.notice', level: 'error', text: 'Error reference' });
  await emit({ type: 'host.notice', level: 'cancelled', text: 'The run was cancelled.' });
  const notices = page.locator('.message-notice');
  const warning = notices.filter({ hasText: 'Warning reference' });
  const error = notices.filter({ hasText: 'Error reference' });
  const cancelled = notices.filter({ hasText: 'The run was cancelled.' });
  assert.equal(await cancelled.getAttribute('data-level'), 'cancelled');
  assert.equal((await cancelled.locator('.notice-mark').textContent()).trim(), '×');
  const colors = async notice => notice.locator('.message-content').evaluate(element => getComputedStyle(element).color);
  assert.equal(await colors(cancelled), await colors(warning), 'Cancellation uses the themed warning color');
  assert.notEqual(await colors(cancelled), await colors(error), 'Cancellation remains visually distinct from failure');
}

// A repeated notice is one line with its count and last time; a known cause reads as what to do, with the words as they
// came in the tooltip (single-uiux audit #5, #12).
async function checkRepeatedNotices(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  for (let index = 0; index < 3; index++) await emit({ type: 'host.notice', level: 'error', text: 'Repeated reference' });
  const repeated = page.locator('.message-notice', { hasText: 'Repeated reference' });
  assert.equal(await repeated.count(), 1, 'The same notice in a row is one line');
  assert.match(await repeated.locator('.notice-repeat').textContent(), /^3\D/, 'The line shows how often it came');
  await emit({ type: 'host.notice', level: 'warning', text: 'Repeated reference' });
  assert.equal(await page.locator('.message-notice', { hasText: 'Repeated reference' }).count(), 2, 'Another level is another notice');
  const missing = "ENOENT: no such file or directory, lstat '/home/user/.agent-factory/projects/p/agents/main-1/runs/run-20261015T151834606284Z-779b7f51/state.json'";
  await emit({ type: 'host.notice', level: 'error', text: missing });
  const record = page.locator('.message-notice').last().locator('.notice-text');
  const recordText = await record.textContent();
  assert.ok(recordText.includes('2026-10-15') && recordText.includes('779b7f51') && !recordText.includes('ENOENT') && !recordText.includes('/home/'), recordText);
  assert.equal(await record.getAttribute('title'), missing, 'The raw error stays in the tooltip');
  await emit({ type: 'host.notice', level: 'error', text: 'Claude execution failed: Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again' });
  const signin = await page.locator('.message-notice').last().locator('.notice-text').textContent();
  assert.ok(signin.includes('Claude') && signin.includes('claude auth login') && !signin.includes('Failed to authenticate'), signin);
  assert.equal(await page.locator('#timeline-announcer').evaluate(element => new Promise(resolve => setTimeout(() => resolve(element.textContent), 120))), signin, 'Screen readers hear the guidance');
}

module.exports = { checkCancellationNotice, checkRepeatedNotices };
