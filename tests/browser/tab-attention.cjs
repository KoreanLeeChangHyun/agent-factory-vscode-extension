const assert = require('node:assert/strict');

// The tab icon's asking dot (research 2026-12-08 #5): the view tells the host when its interview box waits for an answer
// and when it no longer does; it says so once per change.
exports.checkTabAttention = async function (page) {
  const emit = async value => {
    await page.evaluate(value => window.postMessage(value, '*'), value);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const reports = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'tab.attention').map(message => message.asking));
  const capability = { model: true, taskModes: ['direct'] };
  await emit({ type: 'host.initialize', panelId: 'tab-attention', role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  assert.deepEqual(await reports(), [], 'Nothing to answer, nothing reported');
  const table = '| 선택지 | 결정 | 장점 | 단점 |\n|---|---|---|---|\n| 1 | 집 | 조용함 | 고립 |\n| 2 | 사무실 | 협업 | 소음 |';
  await emit({ type: 'chat.assistant', text: '**질문 [1/2]:** 어디에서 일하시겠습니까?\n\n' + table, phase: 'final', runId: 'attention-question' });
  await page.locator('#interview-dock .interview-dock-question').waitFor();
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'tab.attention'));
  assert.deepEqual(await reports(), [true]);
  // Closing the box (the Human has seen the question) turns the dot off.
  await page.locator('#interview-dock .interview-dock-close, #interview-dock [aria-label="닫기"], #interview-dock [aria-label="Close"]').first().click();
  await page.waitForFunction(() => document.getElementById('interview-dock').hidden);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.deepEqual(await reports(), [true, false]);
};
