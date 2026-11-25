const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// In a conductor chat the composer's two-bubble button opens the owners' room (Human 2026-11-15, message 99d1efd1:
// "이거 대화방으로 바꿉시다"); a single chat keeps its question list there. The room floats in a modal over the
// conversation, which stays visible behind it (Human 2026-11-16, message 4c0d54c8: "모달 형태로 뜨게").
async function checkOwnerRoomButton(page) {
  await page.setViewportSize({ width: 760, height: 700 });
  const out = artifactDirectory('owner-room-button');
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  const init = conductorChat => emit({ type: 'host.initialize', panelId: 'room-button', agentId: 'main-chat', conversationId: 'conversation-room', role: 'main', title: '지휘자',
    model: 'main-model', reasoning: 'medium', runtimeAvailable: true, conductorChat, capabilities: { submit: capability, send: capability } });
  const button = page.locator('#question-button');
  const modal = page.locator('#owner-room-modal');
  const dialog = page.locator('#owner-room-dialog');
  const timeline = page.locator('#timeline');
  const prompt = page.locator('#prompt');
  await init(true);
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }] });
  // A conversation long enough to scroll, so closing the room can be seen to leave it where the reader was.
  for (let index = 0; index < 14; index += 1) {
    const messageId = 'm' + index, agentId = index % 2 ? 'main-chat-c1' : 'main-chat', request = '질의 ' + index;
    await emit({ type: 'chat.route', route: { messageId, producer: 'host', revision: 1, observedAt: '2026-11-16T16:00:00Z', request, status: 'completed', agentId, selection: 'existing' } });
    await emit({ type: 'chat.started', id: messageId, text: request, attachments: [], submission: { runId: 'run-' + messageId, taskMode: 'orchestrate' } });
    await emit({ type: 'chat.output', output: { id: 'out-' + messageId, producer: 'host', revision: 1, editor: { status: 'skipped', reason: 'single-source' },
      runs: [{ agentId, runId: 'run-' + messageId, request, messageIds: [messageId], status: 'completed', text: ('답변 ' + index + ' ').repeat(40), final: true, conflicts: [] }] } });
  }
  await page.waitForFunction(() => document.getElementById('question-button').title === '담당자 대화방');
  assert.equal(await button.getAttribute('aria-haspopup'), null, 'The button opens no question menu in a conductor chat');
  await settled();
  const middle = await timeline.evaluate(element => { element.scrollTop = Math.round((element.scrollHeight - element.clientHeight) / 2); element.dispatchEvent(new Event('scroll')); return element.scrollTop; });
  assert.ok(middle > 100, 'The conversation scrolls: ' + middle);
  await settled();
  const scrollTop = () => timeline.evaluate(element => element.scrollTop);
  const messageCount = () => page.locator('#timeline .message[data-id]').count();
  const messagesBefore = await messageCount();

  // Open: the room replaces the conversation region under a "← 대화로" bar (Human 2026-11-16, message 97be03b0).

  await button.click();
  assert.equal(await page.locator('#owner-room').isVisible(), true, 'The owners\' room opens');
  assert.equal(await page.locator('#question-menu').isVisible(), false, 'The question menu stays closed');
  assert.deepEqual([await button.getAttribute('aria-pressed'), await button.getAttribute('title')], ['true', '← 대화로']);
  assert.equal(await page.locator('#' + await dialog.getAttribute('aria-labelledby')).textContent(), '담당자 대화방', 'The room is named by its title');
  assert.equal(await page.locator('#owner-room-close').textContent(), '← 대화로', 'Its bar returns to the conversation');
  assert.equal(await dialog.evaluate(element => element === document.activeElement), true, 'Opening focuses the room');
  assert.equal(await messageCount(), messagesBefore, 'The conversation under the room keeps its messages');
  const geometry = () => page.evaluate(() => {
    const box = element => { const rect = document.querySelector(element).getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, bottom: rect.bottom }; };
    return { region: box('.timeline-region'), modal: box('#owner-room-modal'), dialog: box('#owner-room-dialog'), composer: box('.composer') };
  });
  await page.waitForTimeout(300);
  let box = await geometry();
  assert.deepEqual([box.modal.top, box.modal.height, box.modal.width], [box.region.top, box.region.height, box.region.width], 'The room covers only the conversation region');
  assert.deepEqual([box.dialog.top, box.dialog.height, box.dialog.width], [box.region.top, box.region.height, box.region.width], 'The room fills the region: no floating panel');
  assert.ok(box.dialog.bottom <= box.composer.top, 'The composer stays below the room, uncovered');
  const backdrop = await page.evaluate(() => getComputedStyle(document.getElementById('owner-room-modal')).backgroundColor);
  assert.doesNotMatch(backdrop, /rgba\([^)]*,\s*0(\.\d+)?\)|\/\s*0?\.\d/u, 'The room is opaque: the conversation does not show through: ' + backdrop);
  // The composer stays usable while the room is open: it writes to the room.
  assert.equal(await page.evaluate(() => { const rect = document.getElementById('prompt').getBoundingClientRect(); const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2); return Boolean(hit?.closest('.composer')); }), true, 'Nothing covers the composer');
  await prompt.click();
  await prompt.fill('모달 열린 채로 전체 멘션');
  assert.equal(await prompt.inputValue(), '모달 열린 채로 전체 멘션');
  assert.equal(await prompt.getAttribute('placeholder'), '열린 담당자 모두에게 보내기 (@전체와 같음)', 'The composer writes to the room');
  await prompt.fill('');
  await page.mouse.move(0, 0); await page.waitForTimeout(250);
  // Lit while the room is open, off once it closes (Human 2026-11-16, message 0f53fb0c).
  const colours = () => button.evaluate(el => { const style = getComputedStyle(el); return [style.backgroundColor, style.color]; });
  const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--af-primary-background').trim());
  const lit = await colours();
  await page.screenshot({ path: path.join(out, 'owner-room-button-open.png') });

  const closed = async how => {
    await modal.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#owner-room').isVisible(), false, how + ' closes the room');
    assert.equal(await button.getAttribute('aria-pressed'), 'false', how + ': the button turns off');
    assert.equal(await scrollTop(), middle, how + ' leaves the conversation where it was');
    assert.equal(await messageCount(), messagesBefore, how + ' leaves every message');
  };
  // 1. Pressing the button again.
  await button.click();
  await closed('The button');
  assert.equal(await button.evaluate(element => element === document.activeElement), true, 'Focus stays on the button');
  await page.mouse.move(0, 0); await page.waitForTimeout(250);
  const off = await colours();
  assert.notDeepEqual(lit, off, `The button is lit while the room is open: ${lit} vs ${off}`);
  assert.equal(lit[0], await page.evaluate(value => { const probe = document.createElement('i'); probe.style.color = value; document.body.append(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; }, primary), 'It is lit in the active colour');
  await page.screenshot({ path: path.join(out, 'owner-room-button-closed.png') });
  // 2. "← 대화로" in its bar; focus returns to the button.
  await button.click(); await modal.waitFor({ state: 'visible' });
  await page.locator('#owner-room-close').click();
  await closed('← 대화로');
  assert.equal(await button.evaluate(element => element === document.activeElement), true, '← 대화로 returns focus to the button');
  // 3. Escape, from inside the panel; it cancels no run.
  await button.click(); await modal.waitFor({ state: 'visible' });
  const cancels = () => page.evaluate(() => (window.sentMessages || []).filter(message => /cancel/u.test(message.type)).length);
  const cancelsBefore = await cancels();
  await page.keyboard.press('Escape');
  await closed('Escape');
  assert.equal(await button.evaluate(element => element === document.activeElement), true, 'Escape returns focus to the button');
  assert.equal(await cancels(), cancelsBefore, 'Escape on the open room cancels no run');
  // A click inside the room keeps it open.
  await button.click(); await modal.waitFor({ state: 'visible' });
  await page.locator('#owner-room').click({ position: { x: 20, y: 20 } });
  assert.equal(await modal.isVisible(), true, 'A click inside the room keeps it open');
  await button.click(); await closed('The button again');

  // A narrow chat gives the room the whole conversation region.
  await page.setViewportSize({ width: 480, height: 700 });
  await button.click(); await modal.waitFor({ state: 'visible' }); await page.waitForTimeout(300);
  box = await geometry();
  assert.deepEqual([box.dialog.left, box.dialog.top, box.dialog.width, box.dialog.height].map(Math.round), [box.region.left, box.region.top, box.region.width, box.region.height].map(Math.round), 'At 560px or less the panel fills the region');
  await page.screenshot({ path: path.join(out, 'owner-room-button-narrow.png') });
  await button.click(); await modal.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 760, height: 700 });

  // No motion: the room opens and closes at once, as it did before the modal.
  await button.click();
  assert.equal(await dialog.evaluate(element => getComputedStyle(element).animationName), 'none', 'Opening plays no animation');
  await button.click();
  assert.equal(await modal.evaluate(element => element.hidden), true, 'The room closes at once');

  // A single chat keeps the question list.
  await init(false);
  await page.waitForFunction(() => document.getElementById('question-button').getAttribute('aria-haspopup') === 'dialog');
  await button.click();
  assert.equal(await page.locator('#question-menu').isVisible(), true, 'A single chat opens its question list');
  console.log('Owner room button: room replaces the conversation region under "← 대화로", closes by button, ← 대화로 and Escape, keeps the composer and scroll; single chat keeps the question list');
}

module.exports = { checkOwnerRoomButton };
