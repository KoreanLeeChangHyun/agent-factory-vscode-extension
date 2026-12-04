// Comments on answer blocks (single-uiux package Q, Orca pattern 6): the comment action on hover and keyboard focus, the
// editor under the block, the gathered comments above the composer (edit, remove) and the exact message that is sent.
const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

const ANSWER = [
  '변경 사항을 정리했습니다.',
  '',
  '- 첫째 항목: 작성기 위에 묶음을 둡니다.',
  '- 둘째 항목: 보내면 비웁니다.',
  '',
  '| 파일 | 상태 |',
  '| --- | --- |',
  '| composer.js | 수정 |',
  '| chat.html | 추가 |',
  '',
  '```js',
  'const a = 1;',
  'console.log(a);',
  '```',
  '',
  '마지막 문단입니다.'
].join('\n');

async function checkBlockComments(page) {
  const directory = artifactDirectory('block-comments');
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await settle(); };
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'block-comments', agentId: 'main-comments', role: 'main', runtimeAvailable: true, running: false, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'chat.started', id: 'comment-question', text: '정리해 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-comment' } });
  await emit({ type: 'chat.output', output: { id: 'comment-output', producer: 'comment-check', revision: 1,
    runs: [{ agentId: 'main-comments', runId: 'run-comment', request: 'q', messageIds: [], status: 'completed', final: true, text: ANSWER, conflicts: [] }] } });
  await emit({ type: 'run.state', running: false });
  const answer = page.locator('[data-run-id="run-comment"]');
  const trigger = page.locator('.af-comment-trigger');
  const t = key => page.evaluate(key => globalThis.AgentFactoryI18n.messages[key][document.documentElement.lang === 'ko' ? 'ko' : 'en'], key);

  // Hover shows one action, inside the hovered block, without moving its text.
  const paragraph = answer.locator('p', { hasText: '변경 사항을 정리했습니다.' });
  const before = await paragraph.boundingBox();
  await paragraph.hover();
  assert.equal(await trigger.count(), 1, 'One comment action');
  assert.equal(await paragraph.locator('.af-comment-trigger').count(), 1, 'The action sits on the hovered paragraph');
  assert.deepEqual(await paragraph.boundingBox(), before, 'Showing the action does not move the paragraph');
  assert.equal(await trigger.getAttribute('aria-label'), await t('comment.add'));
  await page.screenshot({ path: path.join(directory, 'hover.png') });
  await answer.locator('li', { hasText: '둘째 항목' }).hover();
  assert.equal(await answer.locator('li', { hasText: '둘째 항목' }).locator('.af-comment-trigger').count(), 1, 'The action follows the pointer');
  assert.equal(await paragraph.locator('.af-comment-trigger').count(), 0);

  // A paragraph comment: the editor opens under the block; an empty comment adds nothing.
  await paragraph.hover();
  await trigger.click();
  const editor = page.locator('.af-comment-editor');
  assert.equal(await editor.count(), 1);
  assert.equal(await editor.locator('textarea').evaluate(element => element === document.activeElement), true, 'The editor takes focus');
  await page.keyboard.press('Escape');
  assert.equal(await editor.count(), 0, 'Escape closes the editor');
  await paragraph.hover();
  await trigger.click();
  await editor.locator('textarea').fill('요약을 한 줄 더 넣어 주세요.');
  await page.screenshot({ path: path.join(directory, 'editor.png') });
  await page.keyboard.press('Control+Enter');
  assert.equal(await editor.count(), 0);
  const tray = page.locator('#composer-comments');
  assert.equal(await tray.isVisible(), true, 'Comments gather above the composer');
  assert.equal(await tray.locator('.af-comment-list-head').textContent(), (await t('comment.count')).replace('{0}', '1'));

  // Keyboard: one stop per answer, arrows move between blocks, Enter opens the editor.
  const stop = answer.locator('[data-comment-stop]');
  assert.equal(await stop.count(), 1, 'One keyboard stop per answer');
  await stop.focus();
  assert.equal(await stop.locator('.af-comment-trigger').count(), 1, 'Keyboard focus shows the action');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim().startsWith('첫째 항목')), true, 'ArrowDown moves to the next block');
  await page.keyboard.press('Enter');
  await editor.locator('textarea').fill('첫째 항목은 빼 주세요.');
  await editor.getByRole('button', { name: await t('comment.submit') }).click();
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim().startsWith('첫째 항목')), true, 'Focus returns to the block');

  // A table row quotes its header; a code block keeps its fence and language.
  const row = answer.locator('tbody tr', { hasText: 'composer.js' });
  await row.hover();
  await trigger.click();
  await editor.locator('textarea').fill('이 파일도 검사해 주세요.');
  await page.keyboard.press('Control+Enter');
  const code = answer.locator('pre').first();
  await code.hover();
  await trigger.click();
  await editor.locator('textarea').fill('변수 이름을 바꿔 주세요.');
  await page.keyboard.press('Control+Enter');
  assert.equal(await tray.locator('.af-comment-entry').count(), 4);

  // A helper's result: comments go to Main, naming the helper.
  await page.evaluate(() => {
    const panel = document.createElement('div');
    panel.dataset.helperAgent = 'work-helper-1';
    panel.className = 'helper-detail-panel';
    panel.innerHTML = '<div class="helper-result"><p>보조자 결과 문단입니다.</p></div>';
    document.querySelector('#timeline').append(panel);
  });
  await page.locator('.helper-result p').hover();
  await trigger.click();
  await editor.locator('textarea').fill('근거를 붙여 주세요.');
  await page.keyboard.press('Control+Enter');

  // Edit and remove before sending.
  const entries = tray.locator('.af-comment-entry');
  await entries.nth(2).getByRole('button', { name: await t('comment.edit') }).click();
  await entries.nth(2).locator('textarea').fill('이 파일도 꼭 검사해 주세요.');
  await page.keyboard.press('Control+Enter');
  assert.equal(await entries.nth(2).locator('.af-comment-text').textContent(), '이 파일도 꼭 검사해 주세요.');
  await entries.nth(1).getByRole('button', { name: await t('comment.remove') }).click();
  assert.equal(await entries.count(), 4);
  await page.screenshot({ path: path.join(directory, 'tray.png') });

  // A streaming answer has no comment action.
  await emit({ type: 'chat.delta', runId: 'run-stream', stream: 'final', id: 'comment-stream', text: '아직 쓰는 중인 문단입니다.' });
  const streaming = page.locator('.message-assistant p', { hasText: '아직 쓰는 중인 문단입니다.' });
  await streaming.hover();
  assert.equal(await streaming.locator('.af-comment-trigger').count(), 0, 'No comment on a streaming answer');

  // The sent request: each comment after its quoted block, then the composer text. The answer itself is unchanged.
  const helperSource = (await t('comment.source.helper')).replace('{0}', 'work-helper-1');
  await page.locator('#prompt').fill('위 의견대로 고쳐 주세요.');
  await page.locator('#prompt').press('Enter');
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'chat.send'));
  const sent = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1));
  assert.equal(sent.text, [
    '> 변경 사항을 정리했습니다.', '', '요약을 한 줄 더 넣어 주세요.', '',
    '> | 파일 | 상태 |', '> | --- | --- |', '> | composer.js | 수정 |', '', '이 파일도 꼭 검사해 주세요.', '',
    '> ```js', '> const a = 1;', '> console.log(a);', '> ```', '', '변수 이름을 바꿔 주세요.', '',
    helperSource, '> 보조자 결과 문단입니다.', '', '근거를 붙여 주세요.', '',
    '위 의견대로 고쳐 주세요.'
  ].join('\n'));
  assert.equal(sent.execution.sessionTarget, undefined, 'Comments go to Main like any message');
  assert.equal(await tray.isVisible(), false, 'Sending empties the comments');
  assert.equal(await page.evaluate(() => window.saved.blockComments.length), 0, 'The cleared comments are saved');
  await page.mouse.move(0, 0);
  assert.equal(await answer.locator('.af-comment-editor, .af-comment-target, .af-comment-trigger').count(), 0, 'Nothing is left in the answer');
  assert.ok((await answer.textContent()).includes('변경 사항을 정리했습니다.'), 'The answer keeps its text');

  // Comments alone are enough to send; they survive a reload until sent.
  await paragraph.hover();
  await trigger.click();
  await editor.locator('textarea').fill('이것만 보냅니다.');
  await page.keyboard.press('Control+Enter');
  assert.equal(await page.evaluate(() => window.saved.blockComments.length), 1, 'Gathered comments are saved');
  assert.equal(await page.locator('#send-button').isDisabled(), false, 'A comment alone enables sending');
  await page.locator('#prompt').press('Enter');
  await page.waitForFunction(() => window.sentMessages.filter(message => message.type === 'chat.send').length === 2);
  const alone = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1));
  assert.equal(alone.text, '> 변경 사항을 정리했습니다.\n\n이것만 보냅니다.');
}

module.exports = { checkBlockComments };
