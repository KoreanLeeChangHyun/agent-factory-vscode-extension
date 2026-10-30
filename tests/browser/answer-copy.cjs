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
  const owner = button => button.evaluateHandle(element => element.closest('.answer-copy-host') || element.parentElement);
  const scrollTo = async (button, fraction) => {
    const handle = await owner(button);
    await handle.evaluate(element => element.closest('article').scrollIntoView({ block: 'start' }));
    await settle();
    await handle.evaluate((element, fraction) => {
      const timeline = document.querySelector('#timeline');
      const box = element.getBoundingClientRect();
      timeline.scrollTop += box.top - timeline.getBoundingClientRect().top + box.height * fraction;
    }, fraction);
    await settle();
    await handle.dispose();
  };
  const measure = button => button.evaluate(element => {
    const host = element.closest('.answer-copy-host') || element.parentElement;
    const timeline = document.querySelector('#timeline');
    const box = element.getBoundingClientRect(), bounds = host.getBoundingClientRect(), viewport = timeline.getBoundingClientRect();
    const paragraphs = [...host.querySelectorAll('p')].map(p => p.getBoundingClientRect());
    return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, hostTop: bounds.top, hostBottom: bounds.bottom,
      viewportTop: viewport.top, stickyTop: viewport.top + parseFloat(getComputedStyle(timeline).paddingTop), viewportBottom: viewport.bottom, textRight: Math.max(...paragraphs.map(p => p.right)),
      hit: element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) };
  });
  for (const [width, fontSize] of [[795, 13], [360, 13], [360, 20]]) {
    await page.setViewportSize({ width, height: 600 });
    await page.locator('#timeline').evaluate((element, size) => { element.style.fontSize = size + 'px'; }, fontSize);
    await scrollTo(firstButton, 0.45);
    let geometry = await measure(firstButton);
    await page.screenshot({ path: path.join(directory, `answer-copy-middle-${width}-${fontSize}.png`) });
    assert.ok(Math.abs(geometry.top - geometry.stickyTop) <= 1, `Copy stays visible while reading the middle of its answer: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.hostTop < geometry.viewportTop, 'The answer start is above the viewport');
    assert.ok(geometry.textRight <= geometry.left, 'The copy button stays outside the body text');
    assert.ok(geometry.hit, 'The visible copy button can receive a pointer click');
    await firstButton.click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: first });
    await scrollTo(firstButton, 1);
    geometry = await measure(firstButton);
    assert.ok(geometry.bottom <= geometry.hostBottom + 1, 'The button stops at its own answer boundary');
    assert.ok(geometry.bottom <= geometry.viewportTop + 1, 'The previous answer button leaves the viewport');
    await scrollTo(secondButton, 0.4);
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
  await scrollTo(streamed.locator('.answer-copy'), 0.4);
  await streamed.locator('.answer-copy').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: partial + '\n\n마지막으로 추가된 문장입니다.' });
}

module.exports = { checkAnswerCopy };
