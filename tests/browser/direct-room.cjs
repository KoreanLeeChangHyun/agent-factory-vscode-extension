const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Singles talk one to one (Human 2026-12-05, message 54b69f92). A single chat's one-to-one button opens the owners'
// room's modal over the conversation: the list of the session's conversations, then the chosen one, its own session's
// messages on the right. The Human reads them; the composer keeps writing to the chat.
async function checkDirectRoom(page) {
  await page.setViewportSize({ width: 760, height: 700 });
  const out = artifactDirectory('direct-room');
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  const A = 'main-aaaa', B = 'main-bbbb', C = 'main-cccc';
  const init = (conductorChat, agentId = A) => emit({ type: 'host.initialize', panelId: 'direct-room', agentId, conversationId: 'conversation-direct', role: 'main', title: '단독 1',
    model: 'main-model', reasoning: 'medium', runtimeAvailable: true, conductorChat, capabilities: { submit: capability, send: capability } });
  const button = page.locator('#direct-button');
  const modal = page.locator('#owner-room-modal');
  const room = page.locator('#owner-room');
  const back = page.locator('#owner-room-close');
  const title = page.locator('#owner-room-title');

  // Only a single chat with a session has the button; a conductor chat keeps its owners' room on the two-bubble button.
  await init(true); await settled();
  assert.equal(await button.isHidden(), true, 'A conductor chat has no one-to-one button');
  await init(false, null); await settled();
  assert.equal(await button.isHidden(), true, 'A chat without a session has nothing to show');
  await init(false); await settled();
  await page.waitForFunction(() => !document.getElementById('direct-button').hidden);
  assert.deepEqual([await button.getAttribute('aria-label'), await button.getAttribute('aria-pressed')], ['1:1 대화', 'false']);
  assert.equal(await page.locator('#question-button').getAttribute('aria-haspopup'), 'dialog', 'The two-bubble button keeps the question list');
  assert.equal(await button.locator('svg').getAttribute('aria-hidden'), 'true', 'The icon is hidden; the button carries the name');

  // Open: the list of conversations, read from the plugin.
  await button.click(); await settled();
  assert.equal(await room.isVisible(), true, 'The one-to-one room opens over the conversation');
  assert.equal(await button.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await sent('direct.request').then(list => list.at(-1)), { type: 'direct.request' }, 'Opening reads the list');
  assert.equal(await sent('owners.room.request').then(list => list.length), 0, 'A single chat never reads an owners\' room');
  assert.deepEqual([await title.textContent(), await back.textContent()], ['1:1 대화', '← 대화로']);
  await emit({ type: 'direct.result', self: A, names: { [A]: '단독 1', [B]: '화면 단독', [C]: '문서 단독' }, conversations: [] }); await settled();
  assert.equal(await room.locator('.owner-room-empty').textContent(), '1:1 대화가 아직 없습니다.');
  const conversations = [
    { with: B, entries: 2, lastAt: '2026-12-05T01:01:00Z', lastFrom: B, lastText: '네, v2입니다' },
    { with: C, entries: 1, lastAt: '2026-12-04T09:00:00Z', lastFrom: A, lastText: '문서 목차 확인 부탁드립니다' }];
  await emit({ type: 'direct.result', self: A, names: { [A]: '단독 1', [B]: '화면 단독', [C]: '문서 단독' }, conversations }); await settled();
  const rows = room.locator('[role="listbox"] [role="option"]');
  assert.deepEqual(await rows.locator('.af-list-row-label').allTextContents(), ['화면 단독', '문서 단독'], 'Each other session by its chat name');
  assert.deepEqual(await rows.locator('.af-list-row-title').allTextContents(), ['네, v2입니다', '문서 목차 확인 부탁드립니다']);
  assert.equal(await room.locator('[role="listbox"]').getAttribute('aria-label'), '1:1 대화');
  assert.match(await rows.first().getAttribute('aria-label'), /^화면 단독 · 네, v2입니다 · /u, 'A row names the session, its newest message and the time');
  assert.equal(await room.locator('details').count(), 0, 'Nothing folds in the list');
  // Arrow keys move between the conversations; Enter opens one.
  await rows.first().focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await rows.nth(1).evaluate(row => row === document.activeElement), true, 'ArrowDown moves to the next conversation');
  await page.keyboard.press('Home');
  assert.equal(await rows.first().evaluate(row => row === document.activeElement), true, 'Home returns to the first');
  await page.screenshot({ path: path.join(out, 'direct-room-list.png') });
  await page.keyboard.press('Enter'); await settled();
  assert.deepEqual(await sent('direct.request').then(list => list.at(-1)), { type: 'direct.request', with: B }, 'Choosing reads that conversation');
  assert.deepEqual([await title.textContent(), await back.textContent()], ['화면 단독', '← 1:1 대화'], 'The bar names the other session and returns to the list');

  // The conversation: its own session's messages on the right, the other's on the left, no recipient mention.
  const entries = [
    { id: 'msg-20261205T010000000000Z-0a1b2c3d', kind: 'room-direct', from: { agentId: A, role: 'main' }, to: B, text: '저장 형식 바꾸셨나요?', createdAt: '2026-12-05T01:00:00Z' },
    { id: 'msg-20261205T010100000000Z-0a1b2c3e', kind: 'room-direct', from: { agentId: B, role: 'main' }, to: A, text: '네, v2입니다', createdAt: '2026-12-05T01:01:00Z' }];
  // An answer for a conversation the reader already left is dropped.
  await emit({ type: 'direct.result', self: A, with: C, names: {}, entries: [{ ...entries[0], to: C, text: '다른 대화' }] }); await settled();
  assert.equal(await room.locator('.owner-room-message').count(), 0);
  await emit({ type: 'direct.result', self: A, with: B, names: { [A]: '단독 1', [B]: '화면 단독' }, entries }); await settled();
  const messages = room.locator('.owner-room-message');
  assert.deepEqual(await messages.evaluateAll(items => items.map(item => item.dataset.side)), ['mine', 'theirs']);
  assert.deepEqual(await messages.locator('.owner-room-text').allTextContents(), ['저장 형식 바꾸셨나요?', '네, v2입니다'], 'No recipient mention in a one-to-one conversation');
  assert.equal(await messages.nth(1).getAttribute('aria-label'), '화면 단독');
  assert.equal(await room.getAttribute('aria-label'), '1:1 대화 · 화면 단독');
  await page.screenshot({ path: path.join(out, 'direct-room-conversation.png') });
  if (process.env.AF_DIRECT_ROOM_SCREENSHOT) await page.screenshot({ path: process.env.AF_DIRECT_ROOM_SCREENSHOT });

  // The composer keeps writing to the chat; the room takes no message.
  const prompt = page.locator('#prompt');
  assert.equal(await prompt.getAttribute('placeholder') === '열린 담당자 모두에게 보내기 (@전체와 같음)', false, 'The composer does not write to the room');
  await prompt.fill('일반 질의'); await prompt.press('Enter');
  const send = (await sent('chat.send')).at(-1);
  assert.equal(send?.text, '일반 질의', 'A message goes to the chat as it was written');
  assert.equal((await sent('owners.room.post')).length, 0, 'Nothing is posted to a room');

  // Back: Escape leaves the conversation for the list, then closes the room; the back button does the same.
  await page.locator('#owner-room-dialog').focus();
  await page.keyboard.press('Escape'); await settled();
  assert.equal(await title.textContent(), '1:1 대화', 'Escape returns to the list');
  assert.equal(await room.isVisible(), true);
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await button.getAttribute('aria-pressed'), 'false');
  assert.equal(await button.evaluate(element => element === document.activeElement), true, 'Focus returns to the button');
  await button.click(); await settled();
  await emit({ type: 'direct.result', self: A, names: { [B]: '화면 단독' }, conversations }); await settled();
  await rows.first().click(); await settled();
  await back.click(); await settled();
  assert.equal(await title.textContent(), '1:1 대화', 'The back button returns to the list');
  await back.click();
  await modal.waitFor({ state: 'hidden' });
  await button.click(); await settled();
  await button.click();
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await room.isVisible(), false, 'The button closes the room as well');
}


/**
 * Renders the plugin's own answers for two single chats (AF_REAL_DIRECT: { chats: [{ panelId, title, self, names, dms, dm }] },
 * the `messages.py dms` and `dm` JSON as printed) and saves each chat's list and conversation under AF_REAL_DIRECT_OUT.
 * For a person or the AI to look at; not a check.
 */
async function checkRealDirect(page) {
  const given = JSON.parse(require('node:fs').readFileSync(process.env.AF_REAL_DIRECT, 'utf8'));
  const outPrefix = process.env.AF_REAL_DIRECT_OUT;
  await page.setViewportSize({ width: 760, height: 560 });
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  for (const chat of given.chats) {
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await emit({ type: 'host.initialize', panelId: chat.panelId, agentId: chat.self, conversationId: 'conversation-' + chat.panelId, role: 'main', title: chat.title,
      model: 'main-model', reasoning: 'medium', runtimeAvailable: true, conductorChat: false, capabilities: { submit: capability, send: capability } });
    await page.waitForFunction(() => !document.getElementById('direct-button').hidden);
    await page.locator('#direct-button').click(); await settled();
    await emit({ type: 'direct.result', self: chat.self, names: chat.names, conversations: chat.dms.conversations }); await settled();
    await page.screenshot({ path: `${outPrefix}-${chat.panelId}-list.png` });
    const other = chat.dms.conversations[0].with;
    await page.locator('#owner-room [role="option"]').first().click(); await settled();
    await emit({ type: 'direct.result', self: chat.self, with: other, names: chat.names, entries: chat.dm.entries }); await settled();
    assert.equal(await page.locator('#owner-room .owner-room-message').count(), chat.dm.entries.length);
    await page.screenshot({ path: `${outPrefix}-${chat.panelId}-conversation.png` });
  }
}

module.exports = { checkDirectRoom, checkRealDirect };
