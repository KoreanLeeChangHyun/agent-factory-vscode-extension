const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// "Send now" on a waiting message (2026-12-08 interview answer 3): while a single chat's turn runs, each waiting message has
// a 지금 보내기 button and the Alt+Shift+Enter key; either asks the host to stop the run and send it first, without asking.
const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };

async function runningWithQueue(page, texts, init = {}, runningText = 'running turn') {
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  await post({ type: 'host.initialize', panelId: 'send-now', role: 'main', conductorChat: false, runtimeAvailable: true, botsEnabled: false, botsAvailable: false,
    companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability }, ...init });
  await page.locator('#prompt').fill(runningText);
  await page.locator('#send-button').click();
  const [running] = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  await post({ ...running, type: 'chat.started' });
  await post({ type: 'run.state', running: true });
  for (const text of texts) {
    await page.locator('#prompt').fill(text);
    await page.locator('#send-button').click();
  }
  const queued = (await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'))).slice(1);
  for (const request of queued) await post({ type: 'chat.pending', id: request.id });
  return { post, queued };
}

async function checkSendNow(page) {
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  const { post, queued } = await runningWithQueue(page, ['first waiting', 'second waiting']);
  const button = id => page.locator(`[data-queue-send-now="${id}"]`);
  assert.equal(await page.locator('[data-queue-send-now]').count(), 2, 'each waiting message can be sent now');
  // The action sits first in the row's own actions; its key is in the tooltip and aria-keyshortcuts, not in help text.
  assert.deepEqual(await page.locator(`article[data-pending-id="${queued[0].id}"] .pending-queue-actions button`).evaluateAll(nodes =>
    nodes.map(node => Object.keys(node.dataset)[0])), ['queueSendNow', 'queueEdit', 'queueRemove']);
  assert.equal(await button(queued[0].id).getAttribute('aria-keyshortcuts'), 'Alt+Shift+Enter');
  assert.match(await button(queued[0].id).getAttribute('title'), /Alt \+ Shift \+ Enter|⌥ \+ Shift \+ Enter/);
  assert.match(await button(queued[1].id).getAttribute('aria-label'), /second waiting/);

  // Clicking asks once, without a confirmation; the row says it is being sent and the button cannot ask twice.
  await button(queued[1].id).click();
  assert.equal(await page.locator('dialog[open]').count(), 0, 'no confirmation');
  assert.deepEqual((await sent('queue.sendNow')), [{ type: 'queue.sendNow', id: queued[1].id }]);
  const status = id => page.locator(`article[data-pending-id="${id}"] .pending-request-feedback`);
  assert.match(await status(queued[1].id).textContent(), /Sending now|지금 보내는 중/);
  assert.equal(await status(queued[1].id).getAttribute('data-busy'), 'true');
  assert.equal(await button(queued[1].id).isDisabled(), true);
  await post({ type: 'chat.sendNow', id: queued[1].id, sent: true });
  assert.equal(await page.evaluate(() => window.saved?.pendingRequests?.length ?? 2), 2, 'the message waits until its turn starts');

  // The key sends the waiting message that holds focus, else the first one that can still be sent now.
  await page.locator(`[data-queue-remove="${queued[0].id}"]`).focus();
  await page.keyboard.press('Alt+Shift+Enter');
  assert.deepEqual((await sent('queue.sendNow')).map(message => message.id), [queued[1].id, queued[0].id]);
  // A message a batch already took is on its way anyway: the host answers sent=false and the row is as before.
  await post({ type: 'chat.sendNow', id: queued[0].id, sent: false });
  assert.equal(await button(queued[0].id).isDisabled(), false);
  assert.match(await status(queued[0].id).textContent(), /Queued|대기/);
  // From the composer the key does not type a new line and asks for the first waiting message.
  await page.locator('#prompt').fill('');
  await page.locator('#prompt').focus();
  await page.keyboard.press('Alt+Shift+Enter');
  assert.equal(await page.locator('#prompt').inputValue(), '');
  assert.deepEqual((await sent('queue.sendNow')).map(message => message.id), [queued[1].id, queued[0].id, queued[0].id]);

  // The started message leaves the waiting rows; with nothing running there is nothing to interrupt.
  await post({ type: 'chat.started', id: queued[1].id, text: 'second waiting', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal' } });
  assert.equal(await page.locator(`article[data-pending-id="${queued[1].id}"]`).count(), 0);
  await post({ type: 'run.state', running: false });
  assert.equal(await page.locator('[data-queue-send-now]').count(), 0, 'no run to stop: no send-now button');
  const before = (await sent('queue.sendNow')).length;
  await page.keyboard.press('Alt+Shift+Enter');
  assert.equal((await sent('queue.sendNow')).length, before, 'the key does nothing without a run');

  // The key is bindable in the shortcuts tab with its default.
  await require('./settings-fit.cjs').openRecoveryPreferences(page);
  await page.locator('#settings-tab-keyboard').click();
  assert.equal(await page.locator('#shortcut-sendNow').getAttribute('data-binding'), 'Alt+Shift+Enter');
  assert.equal(await page.locator('[data-shortcut-action="sendNow"]').evaluate(row => row.closest('[data-shortcut-group]').dataset.shortcutGroup), 'composer');
}

/** A conductor chat's waiting messages go to its owners: no send-now there. */
async function checkConductorHasNoSendNow(page) {
  await runningWithQueue(page, ['owner waiting'], { conductorChat: true });
  assert.equal(await page.locator('[data-queue-send-now]').count(), 0);
}

// Captures the send-now row on the user's real conversation (the history page as `screen.py history` gives it, as
// real-helpers.cjs reads it), with two waiting messages while the last turn runs.
//   AF_REAL_HELPERS (the chat's history and agents.list JSON), AF_REAL_THEME (dark | light), AF_REAL_OUT (the PNG),
//   AF_SEND_NOW_BEFORE (a pending-queue.js to serve in place of the current one: the screen before the change),
//   AF_SEND_NOW_PRESS=1 (press the first 지금 보내기 before the capture: the row then says it is being sent)
async function renderRealSendNow(page) {
  const { THEMES } = require('./real-helpers.cjs');
  const data = JSON.parse(fs.readFileSync(process.env.AF_REAL_HELPERS, 'utf8'));
  const theme = process.env.AF_REAL_THEME || 'dark';
  const out = process.env.AF_REAL_OUT || path.join(artifactDirectory('send-now'), theme + '.png');
  await page.setViewportSize({ width: Number(process.env.AF_REAL_WIDTH) || 1000, height: Number(process.env.AF_REAL_HEIGHT) || 760 });
  if (process.env.AF_SEND_NOW_BEFORE) await page.route('**/static/js/chat/queue/pending-queue.js', route =>
    route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(process.env.AF_SEND_NOW_BEFORE, 'utf8') }));
  await page.evaluate(saved => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved)),
    { panelId: 'send-now', role: 'main', agentId: data.agentId, conversationId: data.history.conversationId, runtimeAvailable: true, botVisible: false,
      timeline: data.history.messages });
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await page.evaluate(({ theme, values }) => {
    document.body.classList.remove('vscode-dark', 'vscode-light', 'vscode-high-contrast');
    document.body.classList.add('vscode-' + theme);
    for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
  }, { theme, values: THEMES[theme] });
  await runningWithQueue(page, ['방금 방향을 바꿨어요. 표 대신 목록으로 정리해 주세요.', '끝나면 변경 파일도 알려 주세요.'],
    { agentId: data.agentId, ...(data.history.conversationId ? { conversationId: data.history.conversationId } : {}) },
    '보조자 결과를 모아 정리해 주세요.');
  if (process.env.AF_SEND_NOW_PRESS === '1') await page.locator('[data-queue-send-now]').first().click();
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#timeline > article.message-pending').last().scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  console.log(JSON.stringify({ theme, out, before: Boolean(process.env.AF_SEND_NOW_BEFORE), messages: data.history.messages.length,
    waiting: await page.locator('#timeline > article.message-pending').count(), sendNow: await page.locator('[data-queue-send-now]').count() }));
}

module.exports = { checkSendNow, checkConductorHasNoSendNow, renderRealSendNow };
