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
  const table = '| 요청 기준 | 작업자 보고 |\n| --- | --- |\n| 파일 생성 | 완료 |\n\n표 다음 문단입니다.';
  const run = (id, text) => ({ agentId: 'main-' + id, runId: id, request: id, messageIds: [], status: 'completed', final: true, text, conflicts: [] });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'answer-copy', role: 'main', runtimeAvailable: true });
  await emit({ type: 'chat.started', id: 'copy-question', text: '복사 위치를 맞춰 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'copy-first' } });
  await emit({ type: 'chat.output', output: { id: 'copy-output', producer: 'copy-check', revision: 1, runs: [run('copy-first', first), run('copy-second', second), run('copy-table', table)] } });
  const firstButton = page.locator('[data-run-id="copy-first"] .answer-copy');
  const secondButton = page.locator('[data-run-id="copy-second"] .answer-copy');
  const tableButton = page.locator('[data-run-id="copy-table"] .answer-copy');
  const measure = button => button.evaluate(element => {
    const host = element.closest('.answer-copy-host');
    const rail = element.closest('.answer-copy-rail');
    const firstAnswerBlock = [...host.children].find(child => child !== rail);
    const buttonBox = element.getBoundingClientRect(), railBox = rail.getBoundingClientRect();
    const answerBox = firstAnswerBlock.getBoundingClientRect();
    // The first line's text ends where the block's right padding begins.
    const textRight = answerBox.right - parseFloat(getComputedStyle(firstAnswerBlock).paddingRight);
    const lineHeight = parseFloat(getComputedStyle(firstAnswerBlock).lineHeight) || 20;
    return { buttonTop: buttonBox.top, buttonBottom: buttonBox.bottom, railBottom: railBox.bottom, buttonLeft: buttonBox.left,
      answerTop: answerBox.top, textRight, lineHeight, firstTag: firstAnswerBlock.tagName,
      buttonRight: buttonBox.right, hostRight: host.getBoundingClientRect().right,
      hostWidth: host.clientWidth, hit: element.contains(document.elementFromPoint(buttonBox.left + buttonBox.width / 2, buttonBox.top + buttonBox.height / 2)),
      viewport: { width: innerWidth, height: innerHeight, scrollY: scrollY } };
  });
  for (const [width, fontSize] of [[795, 13], [360, 13], [360, 20]]) {
    await page.setViewportSize({ width, height: 600 });
    await page.locator('#timeline').evaluate((element, size) => { element.style.fontSize = size + 'px'; }, fontSize);
    await page.locator('#timeline').evaluate(element => { element.scrollTop = 0; });
    await settle();
    const geometry = await measure(firstButton);
    await page.screenshot({ path: path.join(directory, `answer-copy-first-line-${width}-${fontSize}.png`) });
    // A text-first answer keeps the button on its first line, at the right, without a separate row (Human choice
    // 2026-10-23, reported again 2026-11-09), and its text never runs under the button.
    assert.ok(geometry.buttonTop < geometry.answerTop + geometry.lineHeight && geometry.buttonBottom > geometry.answerTop,
      `Copy action shares the first line: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.textRight <= geometry.buttonLeft + 1, `First-line text stays clear of the button: ${JSON.stringify(geometry)}`);
    // The answer's copy button lines up with the question card's copy button above it (Human request 2026-11-09).
    const questionCopy = await page.locator('.message-user .message-copy').first().boundingBox();
    if (questionCopy) assert.ok(Math.abs(questionCopy.x + questionCopy.width - geometry.buttonRight) <= 1,
      `Answer and question copy buttons share one right edge: question ${questionCopy.x + questionCopy.width}, answer ${geometry.buttonRight}`);
    assert.ok(Math.abs(geometry.hostRight - 6 - geometry.buttonRight) <= 1, 'Copy action sits 6px inside the answer right edge');
    assert.ok(geometry.hit, `The copy button receives pointer clicks: ${JSON.stringify(geometry)}`);
    assert.ok(geometry.hostWidth > 0);
    await firstButton.click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: first });
    // A finished answer can continue in a new chat; its fork action sits just left of copy and names the run (F04).
    const forkButton = page.locator('[data-run-id="copy-first"] .answer-fork');
    const forkBox = await forkButton.boundingBox(), copyBox = await firstButton.boundingBox();
    assert.ok(forkBox && copyBox && forkBox.x + forkBox.width <= copyBox.x + 1 && Math.abs(forkBox.y - copyBox.y) <= 1,
      `Fork sits on the copy row, left of it: ${JSON.stringify({ forkBox, copyBox })}`);
    if (width === 795) await page.locator('[data-run-id="copy-first"]').screenshot({ path: path.join(directory, 'answer-fork-action.png') });
    await forkButton.click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'chat.fork', runId: 'copy-first' });
    const secondGeometry = await measure(secondButton);
    assert.ok(secondGeometry.buttonTop < secondGeometry.answerTop + secondGeometry.lineHeight, 'Each answer has its own first-line action');
    // A table keeps its full width: its button stays on a row above it.
    await tableButton.scrollIntoViewIfNeeded();
    const tableGeometry = await measure(tableButton);
    assert.equal(tableGeometry.firstTag, 'TABLE');
    assert.ok(tableGeometry.railBottom <= tableGeometry.answerTop, `A table-first answer keeps the button above it: ${JSON.stringify(tableGeometry)}`);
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
  assert.equal(await streamed.locator('.answer-fork').count(), 0, 'A streaming answer cannot be forked yet');
  await page.locator('.message-assistant').filter({ hasText: 'STREAM-COPY:' }).scrollIntoViewIfNeeded();
  await streamed.locator('.answer-copy').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: partial + '\n\n마지막으로 추가된 문장입니다.' });
}

module.exports = { checkAnswerCopy };
