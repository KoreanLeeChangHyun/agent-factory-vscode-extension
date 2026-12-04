const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// 사용자님 2026-12-05 (messages 4d4c56fe, a37eb250): a conductor chat's composer shows the held "#N" target as one chip,
// "#N" goes to the plugin before anything is sent, a refused number stays in the composer with its reason, and pressing
// the chip returns to "#0". The host's answers are given as the plugin gives them (`conductor.target.result`).
async function checkOwnerTarget(page) {
  const evidence = artifactDirectory('owner-target', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(evidence, { recursive: true });
  await page.setViewportSize({ width: 720, height: 560 });
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const primary = 'main-0775bfe4-fca2-43cd-8c7c-ac8725c06554';
  // The owner numbers of the project's real conductor chat (owners.json).
  const sessions = [[primary + '-c1', 'A01'], [primary, 'A02'], [primary + '-c2', 'A03'], [primary + '-c3', 'A04'], [primary + '-c4', 'A05'], [primary + '-c5', 'A06']]
    .map(([agentId, number]) => ({ agentId, number, visible: true }));
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct'] };
  await emit({ type: 'host.initialize', panelId: 'owner-target', role: 'main', title: '지휘자', agentId: primary, conductorChat: true,
    model: 'claude-opus-5-5', reasoning: 'high', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  await emit({ type: 'chat.sessions', sessions, limit: { count: 6, full: false }, target: null });
  const chip = page.locator('.composer-actions-start .owner-target-chip');
  await chip.waitFor();
  assert.equal(await chip.innerText(), '자동');
  assert.match(await chip.getAttribute('aria-label'), /자동 배정\(#0\)/);
  await page.locator('.composer').screenshot({ path: path.join(evidence, 'owner-target-auto.png') });

  const answer = async fields => {
    const request = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'conductor.target').at(-1));
    await emit({ type: 'conductor.target.result', requestId: request.requestId, ...fields });
    await page.waitForTimeout(50);
    return request;
  };
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  await page.locator('#prompt').fill('#2 로그인 오류 원인 찾아 줘');
  await page.locator('#prompt').press('Enter');
  const asked = await answer({ directive: true, body: '로그인 오류 원인 찾아 줘', target: { agentId: primary, number: 'A02' } });
  assert.equal(asked.text, '#2 로그인 오류 원인 찾아 줘', 'the plugin reads the "#N"');
  const [sent] = await sends();
  assert.equal(sent.text, '로그인 오류 원인 찾아 줘', 'the body is sent after the target is held');
  assert.equal(await chip.innerText(), 'A02');
  assert.equal(await page.locator('#prompt').inputValue(), '');
  await page.locator('.composer').screenshot({ path: path.join(evidence, 'owner-target-a02.png') });

  await page.locator('#prompt').fill('#9 보내');
  await page.locator('#prompt').press('Enter');
  await answer({ code: 'target_unknown', error: '이 대화에 A09 담당자가 없습니다.' });
  assert.equal((await sends()).length, 1, 'a refused number sends nothing');
  assert.equal(await page.locator('#prompt').inputValue(), '#9 보내', 'the draft stays');
  assert.equal(await page.locator('#input-feedback').innerText(), '이 대화에 A09 담당자가 없습니다.');
  assert.equal(await chip.innerText(), 'A02', 'the target stays');
  // The reason shows just above the composer: capture both.
  const reason = await page.locator('#input-feedback').boundingBox();
  const composer = await page.locator('.composer').boundingBox();
  await page.screenshot({ path: path.join(evidence, 'owner-target-refused.png'),
    clip: { x: composer.x, y: reason.y - 8, width: composer.width, height: composer.y + composer.height - reason.y + 8 } });

  await page.locator('#prompt').fill('');
  await chip.click();
  const back = await answer({ directive: true, body: '' });
  assert.equal(back.number, 0, 'the chip returns to #0');
  assert.equal(await chip.innerText(), '자동');
  // The chip carries no coloured border of its own: the shared chip border.
  assert.equal(await chip.evaluate(node => getComputedStyle(node).borderTopStyle), 'solid');
  await emit({ type: 'host.initialize', panelId: 'owner-target', role: 'main', title: '단독', agentId: 'main-single', conductorChat: false,
    model: 'claude-opus-5-5', reasoning: 'high', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  await page.waitForTimeout(20);
  assert.equal(await chip.isVisible(), false, 'a single chat shows no target chip');
}

module.exports = { checkOwnerTarget };
