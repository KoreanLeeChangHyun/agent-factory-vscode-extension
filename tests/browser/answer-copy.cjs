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
      answerTop: answerBox.top, textRight, lineHeight, firstTag: firstAnswerBlock.matches('.table-block') ? 'TABLE' : firstAnswerBlock.tagName,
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
    // A table sits in its frame (markdown.js markdownTables); the answer's copy action keeps its own row above it.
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


// Answer actions of the chat rendering refresh (2026-12-06): a completed answer's tables copy their Markdown source, the
// latest finished answer can be generated again with the same settings, and tool rows tell their four states apart.
// Each is captured in the dark and the light theme.
const THEMES = {
  dark: ['#d4d4d4', '#1e1e1e', '#252526', '#454545', '#3a3a3a', '#007acc', 'dark'],
  light: ['#333333', '#ffffff', '#f3f3f3', '#cccccc', '#e5e5e5', '#005fb8', 'light']
};
async function applyTheme(page, theme) {
  await page.evaluate(({ theme, colors }) => {
    document.body.classList.remove('vscode-dark', 'vscode-light');
    document.body.classList.add('vscode-' + theme);
    const root = document.documentElement;
    ['foreground', 'editor-foreground', 'terminal-foreground'].forEach(name => root.style.setProperty('--vscode-' + name, colors[0]));
    ['editor-background', 'terminal-background'].forEach(name => root.style.setProperty('--vscode-' + name, colors[1]));
    root.style.setProperty('--vscode-editorWidget-background', colors[2]);
    root.style.setProperty('--vscode-panel-border', colors[3]);
    root.style.setProperty('--vscode-toolbar-hoverBackground', colors[4]);
    root.style.setProperty('--vscode-focusBorder', colors[5]);
    root.style.colorScheme = colors[6];
  }, { theme, colors: THEMES[theme] });
}

async function checkAnswerActions(page) {
  const directory = artifactDirectory('answer-actions');
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await settle(); };
  await page.setViewportSize({ width: 720, height: 900 });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false, botsEnabled: false })));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await emit({ type: 'host.initialize', panelId: 'answer-actions', agentId: 'main-actions', role: 'main', runtimeAvailable: true, conversationId: 'conversation-actions' });
  await emit({ type: 'chat.started', id: 'actions-question', text: '결과를 표로 정리해 주세요', attachments: [],
    submission: { taskMode: 'direct', businessMode: 'planning', goal: true, runId: 'run-actions-1' } });
  await emit({ type: 'run.state', running: true });
  // Tool rows: running, waiting for approval, failed with its reason, done.
  await emit({ type: 'run.activity', id: 'run-actions-1:read', category: 'command', phase: 'completed', text: 'cat src/table.ts', output: 'a\nb\n', durationMs: 300 });
  await emit({ type: 'run.activity', id: 'run-actions-1:test', category: 'command', phase: 'failed', text: 'npm test', exitCode: 1, durationMs: 4200,
    output: '> test\nFAIL tests/table.test.ts\nAssertionError: expected 2 columns, received 3\n' });
  await emit({ type: 'run.activity', id: 'run-actions-1:build', category: 'command', phase: 'started', text: 'npm run build' });
  await emit({ type: 'run.activity', id: 'run-actions-1:think', category: 'tool', phase: 'started', text: 'Reasoning', kind: 'think' });
  const states = () => page.locator('#timeline .act-row-wrap').evaluateAll(rows => rows.map(row => [row.dataset.state, row.querySelector('.act-verb').textContent,
    row.querySelector('.act-mark .af-state-mark')?.dataset.kind || '', row.querySelector('.act-error')?.textContent || '']));
  assert.deepEqual(await states(), [['done', '읽음', '', ''], ['failed', '테스트 실패', 'failed', 'AssertionError: expected 2 columns, received 3'],
    ['running', '실행 중', 'working', ''], ['running', '생각 중', 'working', '']], 'Done, failed with its reason, running and thinking rows');
  // While the answer streams, its table frame has no copy action yet and the answer cannot be generated again.
  await emit({ type: 'chat.delta', runId: 'run-actions-1', stream: 'final', id: 'run-actions-1', text: '정리했습니다.\n\n| 항목 | 상태 |\n|---|---|\n| 표 | 완료' });
  const answer = page.locator('#timeline .message-assistant').filter({ hasText: '정리했습니다.' }).last();
  await answer.locator('table').waitFor();
  assert.equal(await answer.locator('.table-copy, .answer-regenerate').count(), 0, 'No table copy or regenerate while streaming');
  await emit({ type: 'run.activity', id: 'run-actions-1:think', category: 'tool', phase: 'completed', text: 'Reasoning', kind: 'think', summary: '표 열을 맞춘다' });
  await emit({ type: 'decision.pending', runId: 'run-actions-1', canApprove: true });
  await page.waitForFunction(() => document.querySelector('[data-id="run-actions-1:build"] .act-row-wrap')?.dataset.state === 'question');
  assert.equal(await page.locator('[data-id="run-actions-1:build"] .act-verb').textContent(), '승인 대기');
  for (const theme of Object.keys(THEMES)) {
    await applyTheme(page, theme);
    await settle();
    await page.locator('#timeline').screenshot({ path: path.join(directory, 'tool-rows-' + theme + '.png') });
  }
  await emit({ type: 'decision.pending' });
  await emit({ type: 'run.activity', id: 'run-actions-1:build', category: 'command', phase: 'completed', text: 'npm run build', durationMs: 900 });
  const text = '정리했습니다.\n\n| 항목 | 상태 |\n|---|---|\n| 표 | 완료 |\n| 버튼 | `복사` |\n\n> | 인용 | 값 |\n> |:--|--:|\n> | a | 1 |\n\n끝.';
  await emit({ type: 'chat.assistant', runId: 'run-actions-1', id: 'run-actions-1', phase: 'final', text });
  await emit({ type: 'run.state', running: false });
  await page.waitForFunction(() => document.querySelectorAll('#timeline .message-assistant .table-copy').length === 2);
  // Each table copies its Markdown source; the quoted one without its quote marks.
  const copies = answer.locator('.table-copy');
  assert.equal(await copies.first().getAttribute('aria-label'), '표를 Markdown으로 복사');
  await answer.locator('.table-block').first().hover();
  // The copy action fades in on pointing (its opacity transition).
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#timeline .table-copy')).opacity === '1');
  await copies.first().click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: '| 항목 | 상태 |\n|---|---|\n| 표 | 완료 |\n| 버튼 | `복사` |' });
  await copies.nth(1).dispatchEvent('click');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: '| 인용 | 값 |\n|:--|--:|\n| a | 1 |' });
  const box = await answer.locator('.table-block').first().evaluate(block => {
    const table = block.querySelector('table').getBoundingClientRect(), button = block.querySelector('.table-copy').getBoundingClientRect();
    return { gap: Math.round(button.left - table.right), top: Math.round(button.top - table.top), borderTop: getComputedStyle(block).borderTopStyle };
  });
  assert.ok(box.gap >= 0 && box.gap <= 6 && box.top === 0, 'The copy action sits beside the table\'s top-right corner, not over a cell: ' + JSON.stringify(box));
  assert.equal(box.borderTop, 'none', 'No frame border is added around a table');
  // The latest finished answer can be generated again.
  const regenerate = answer.locator('.answer-regenerate');
  assert.equal(await regenerate.count(), 1);
  assert.equal(await regenerate.getAttribute('aria-label'), '다시 생성');
  const rail = await answer.locator('.answer-copy-rail button').evaluateAll(buttons => buttons.map(button => button.className.split(' ')[0]));
  assert.deepEqual(rail, ['answer-regenerate', 'answer-fork', 'answer-copy'], 'Generate again sits left of fork and copy');
  for (const theme of Object.keys(THEMES)) {
    await applyTheme(page, theme);
    await answer.locator('.table-block').first().hover();
    await settle();
    await answer.screenshot({ path: path.join(directory, 'answer-actions-' + theme + '.png') });
  }
  await regenerate.click();
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'chat.send'));
  const sent = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1));
  assert.equal(sent.text, '결과를 표로 정리해 주세요');
  assert.equal(sent.execution.editRunId, 'run-actions-1', 'Generate again reuses the editing path: the conversation rewinds to before that run');
  assert.equal(sent.execution.sessionTarget, 'main-actions');
  assert.deepEqual([sent.execution.taskMode, sent.execution.businessMode, sent.execution.goal], ['direct', 'planning', true], 'The same settings as the question');
  // While anything runs, and on an answer that is no longer the latest, it is not offered.
  await emit({ type: 'run.state', running: true });
  assert.equal(await answer.locator('.answer-regenerate').count(), 0, 'Hidden while running');
  await emit({ type: 'run.state', running: false });
  assert.equal(await answer.locator('.answer-regenerate').count(), 1);
  await emit({ type: 'chat.started', id: 'actions-next', text: '다음 질문', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-actions-2' } });
  assert.equal(await answer.locator('.answer-regenerate').count(), 0, 'Only the latest answer');
  console.log('answer-actions captures: ' + directory);
}

module.exports = { checkAnswerCopy, checkAnswerActions };
