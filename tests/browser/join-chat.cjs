const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// 사용자님 2026-12-05 (messages 54b69f92, 27b4de82): a single's chat carries "담당자로 합류" beside its other header
// actions; a conductor chat does not. Pressing it asks the host once (`session.join`) and waits; a refusal the host
// answers (`session.join.result`) makes it pressable again. AF_JOIN_CHAT_OUT also writes the capture to that PNG.
async function checkJoinChat(page) {
  const evidence = artifactDirectory('join-chat', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(evidence, { recursive: true });
  await page.setViewportSize({ width: 720, height: 560 });
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct'] };
  // A real single of this project (its runs are in the runtime records).
  await emit({ type: 'host.initialize', panelId: 'join-chat', role: 'main', title: '단독 a7c3319f', agentId: 'main-a7c3319f-f458-4031-a38b-478b4c7a702f',
    conductorChat: false, model: 'claude-fable-5-2', reasoning: 'high', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  const button = page.locator('#owner-join-button');
  await button.waitFor();
  assert.equal(await button.isVisible(), true, 'a single shows the join button');
  assert.equal(await button.getAttribute('aria-label'), '담당자로 합류');
  await button.hover();
  const header = await page.locator('.composer').boundingBox();
  const shot = path.join(evidence, 'join-chat-single.png');
  await page.screenshot({ path: shot, clip: { x: header.x, y: Math.max(0, header.y - 8), width: header.width, height: header.height + 16 } });
  if (process.env.AF_JOIN_CHAT_OUT) fs.copyFileSync(shot, process.env.AF_JOIN_CHAT_OUT);

  await button.click();
  const asked = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'session.join'));
  assert.equal(asked.length, 1, 'one request to the host');
  assert.equal(await button.isDisabled(), true, 'it waits for the host');
  await emit({ type: 'session.join.result', joined: false, error: '지금 작업 중이거나 대기 중인 입력이 있어 옮길 수 없습니다.' });
  assert.equal(await button.isDisabled(), false, 'a refusal makes it pressable again');

  // A conductor chat has no join button.
  await emit({ type: 'host.initialize', panelId: 'join-chat-conductor', role: 'main', title: '지휘자', agentId: 'main-0775bfe4-fca2-43cd-8c7c-ac8725c06554',
    conductorChat: true, model: 'claude-opus-5-5', reasoning: 'high', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  assert.equal(await button.isVisible(), false, 'a conductor chat does not join another');
}

module.exports = { checkJoinChat };
