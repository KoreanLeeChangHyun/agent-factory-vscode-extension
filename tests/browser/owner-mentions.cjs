const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Owner mentions by number (사용자님 2026-12-22): "@" in an owner chat's composer lists the project's other open owners by
// number and first question; a message naming one goes to that owner through the host (`owner.mention`, the plugin's
// `messages.py mention`) instead of this chat's own run, and shows here once the host confirms it. An unknown or closed
// number comes back to the composer with its reason. A former conductor chat opens read-only, without a composer or the list.
async function checkOwnerMentions(page) {
  await page.setViewportSize({ width: 820, height: 640 });
  const out = artifactDirectory('owner-mentions');
  const emit = async message => {
    await page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  const init = extra => emit({ type: 'host.initialize', panelId: 'owner-mentions', agentId: 'main-aaaa', conversationId: 'conversation-a', role: 'main',
    title: '검색 화면', model: 'main-model', reasoning: 'medium', runtimeAvailable: true, capabilities: { submit: capability, send: capability }, ...extra });
  const owners = { type: 'owners.list', owners: [{ number: 'S002', question: '문서 정리' }, { number: 'S003', question: '디버그 센터 로그가 비어 있어요' }] };
  const prompt = page.locator('#prompt'), menu = page.locator('#owner-mention-menu');

  await page.goto(new URL('/?lang=ko', page.url()).href);
  await init({});
  await prompt.click();
  await page.keyboard.type('@');
  assert.equal((await sent('owners.list.request')).length, 1, '"@" asks the host for the other owner chats');
  await emit(owners);
  assert.equal(await menu.isVisible(), true, 'The owner list opens under "@"');
  assert.deepEqual(await menu.locator('[role="option"] strong').allTextContents(), ['@S002', '@S003']);
  assert.deepEqual(await menu.locator('.prompt-shortcut-preview').allTextContents(), ['문서 정리', '디버그 센터 로그가 비어 있어요']);
  await page.keyboard.type('디버');
  assert.deepEqual(await menu.locator('[role="option"] strong').allTextContents(), ['@S003'], 'Typing filters the list by number or question');
  await page.screenshot({ path: path.join(out, 'owner-mention-menu.png') });
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), '@S003 ', 'Choosing replaces only "@query" with the owner number');
  assert.equal(await menu.isHidden(), true);
  await page.keyboard.type('로그 확인해 주세요');
  await page.keyboard.press('Enter');
  const [mention] = await sent('owner.mention');
  assert.deepEqual({ to: mention.to, text: mention.text }, { to: 'S003', text: '@S003 로그 확인해 주세요' });
  assert.equal((await sent('chat.send')).length, 0, 'A mention is not this chat\'s own run');
  assert.equal(await prompt.inputValue(), '', 'The sent mention leaves the composer');
  await emit({ type: 'owner.mention.result', messageId: mention.messageId, to: mention.to, text: mention.text });
  const bubble = page.locator('#timeline .message-user').last();
  assert.match(await bubble.innerText(), /@S003 로그 확인해 주세요/);
  assert.equal(await bubble.locator('.session-mention').innerText(), '@S003', 'The mention shows in its own colour');

  // A pasted or fully typed number needs no menu, in either case and with a Korean particle after it.
  await prompt.fill('@s003에게 다시 물어봐 주세요');
  await page.keyboard.press('Enter');
  assert.deepEqual((await sent('owner.mention')).at(-1).to, 'S003');
  assert.equal((await sent('chat.send')).length, 0);

  // Two owners in one message are refused before anything is sent.
  await prompt.fill('@S002 @S003 같이 보세요');
  await page.keyboard.press('Enter');
  assert.equal((await sent('owner.mention')).length, 2);
  assert.equal(await page.locator('#input-feedback').innerText(), '메시지 하나에는 담당자 한 명만 부를 수 있습니다.');

  // A mention of an unknown number goes back to the composer with its reason.
  await prompt.fill('@S009 목차 정리');
  await page.keyboard.press('Enter');
  const refused = (await sent('owner.mention')).at(-1);
  await emit({ type: 'owner.mention.result', messageId: refused.messageId, to: refused.to, text: refused.text, error: 'S009 담당자가 없어 보내지 않았습니다.' });
  assert.equal(await prompt.inputValue(), '@S009 목차 정리');
  assert.equal(await page.locator('#input-feedback').innerText(), 'S009 담당자가 없어 보내지 않았습니다.');
  await page.screenshot({ path: path.join(out, 'owner-mention-sent.png') });

  // A former conductor chat is only read: no composer, so no owner list.
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await init({ readOnly: true, title: '지휘자' });
  assert.equal(await page.locator('.composer-region').isHidden(), true, 'A former conductor chat has no composer');
  await page.screenshot({ path: path.join(out, 'former-conductor-read-only.png') });
}

module.exports = { checkOwnerMentions };
