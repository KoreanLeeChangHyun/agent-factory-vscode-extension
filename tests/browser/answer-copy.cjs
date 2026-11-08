const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkAnswerCopy(page) {
  const directory = artifactDirectory('answer-copy');
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await settle();
  };
  const paragraphs = Array.from({ length: 35 }, (_, index) => `문단 ${index + 1}. 긴 답변을 읽는 동안에도 **복사 버튼**을 사용할 수 있어야 합니다.`).join('\n\n');
  const first = '작업을 완료했습니다. 아래는 결과 원문입니다.\n\nTitle: 복사 위치 확인\n\n' + paragraphs;
  const second = '두 번째 답변의 원문입니다. **강조**와 `코드`도 복사합니다.\n\n' + paragraphs;
  const run = (id, text) => ({ agentId: 'main-' + id, runId: id, request: id, messageIds: [], status: 'completed', final: true, text, conflicts: [] });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'answer-copy', role: 'main', runtimeAvailable: true });
  await emit({ type: 'chat.output', output: { id: 'copy-output', producer: 'copy-check', revision: 1, runs: [run('copy-first', first), run('copy-second', second)] } });
  const firstButton = page.locator('[data-run-id="copy-first"] .answer-copy');
  const secondButton = page.locator('[data-run-id="copy-second"] .answer-copy');
  const measure = button => button.evaluate(element => {
    const host = element.closest('.answer-copy-host');
    const rail = element.closest('.answer-copy-rail');
    const firstAnswerBlock = [...host.children].find(child => child !== rail);
    const buttonBox = element.getBoundingClientRect(), railBox = rail.getBoundingClientRect();
    const answerBox = firstAnswerBlock.getBoundingClientRect();
    return { buttonTop: buttonBox.top, buttonBottom: buttonBox.bottom, railBottom: railBox.bottom,
      answerTop: answerBox.top, buttonRight: buttonBox.right, hostRight: host.getBoundingClientRect().right,
      hostWidth: host.clientWidth, hit: element.contains(document.elementFromPoint(buttonBox.left + buttonBox.width / 2, buttonBox.top + buttonBox.height / 2)),
      viewport: { width: innerWidth, height: innerHeight, scrollY: scrollY } };
  });
  for (const [width, fontSize] of [[795, 13], [360, 13], [360, 20]]) {
    await page.setViewportSize({ width, height: 600 });
    await page.locator('#timeline').evaluate((element, size) => { element.style.fontSize = size + 'px'; }, fontSize);
    await page.locator('#timeline').evaluate(element => { element.scrollTop = 0; });
    await settle();
    const geometry = await measure(firstButton);
    await page.screenshot({ path: path.join(directory, `answer-copy-above-${width}-${fontSize}.png`) });
    assert.ok(geometry.railBottom <= geometry.answerTop, `Copy action is above the entire answer: ${JSON.stringify(geometry)}`);
    assert.ok(Math.abs(geometry.buttonRight - geometry.hostRight) <= 1, 'Copy action aligns to the answer right edge');
    assert.ok(geometry.hit, `The copy button receives pointer clicks: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.hostWidth > 0);
    await firstButton.click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: first });
    const secondGeometry = await measure(secondButton);
    assert.ok(secondGeometry.railBottom <= secondGeometry.answerTop, 'Each answer has its own top action rail');
    await secondButton.focus();
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: second }, 'Each grouped answer copies only its own full source');
  }
  // Stream updates must keep exactly one action and replace the copied source.
  const partial = 'STREAM-COPY: ' + paragraphs;
  await emit({ type: 'chat.delta', runId: 'copy-stream', stream: 'final', id: 'copy-stream', text: partial });
  const streamed = page.locator('.message-assistant').filter({ hasText: 'STREAM-COPY:' });
  await emit({ type: 'chat.delta', runId: 'copy-stream', stream: 'final', id: 'copy-stream', text: '\n\n마지막으로 추가된 문장입니다.' });
  await page.waitForFunction(() => [...document.querySelectorAll('.message-assistant')].some(element => element.textContent.includes('마지막으로 추가된 문장입니다.')));
  assert.equal(await streamed.locator('.answer-copy').count(), 1);
  await page.locator('.message-assistant').filter({ hasText: 'STREAM-COPY:' }).scrollIntoViewIfNeeded();
  await streamed.locator('.answer-copy').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: partial + '\n\n마지막으로 추가된 문장입니다.' });
}

module.exports = { checkAnswerCopy };
