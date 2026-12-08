const assert = require('node:assert/strict');

// A finished answer ends with one line of the files its run changed (Human 2026-12-08, interview answer 4 = 1): "N files
// +a −d", then each file, which opens with Ctrl+click through the host's `link.open` like a code path. No fold; an answer
// still streaming, an answer whose run changed nothing and an earlier answer of the same run have no line.
exports.checkChangeSummary = async function (page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await settle();
  };
  const diff = (path, added, removed) => ['diff --git a/' + path + ' b/' + path, '--- a/' + path, '+++ b/' + path, '@@ -1 +1 @@',
    ...Array.from({ length: added }, (_, index) => '+added ' + index), ...Array.from({ length: removed }, (_, index) => '-removed ' + index)].join('\n');
  const edit = (runId, item, phase, text, value) => emit({ type: 'run.activity', id: runId + ':' + item, category: 'file', phase, text, ...(value ? { diff: value } : {}) });
  const answer = (runId, text, final = true) => emit({ type: 'chat.output', output: { id: runId + '-output', producer: 'change-summary-check', revision: final ? 2 : 1,
    runs: [{ agentId: 'main-changes', runId, request: runId, messageIds: [], status: final ? 'completed' : 'running', final, text, conflicts: [] }] } });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'change-summary', role: 'main', runtimeAvailable: true });
  await emit({ type: 'chat.started', id: 'changes-question', text: '두 파일을 고쳐 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-changes' } });
  await edit('run-changes', 'e1', 'started', 'src/a.ts');
  await edit('run-changes', 'e1', 'completed', 'src/a.ts', diff('src/a.ts', 2, 1));
  await edit('run-changes', 'e2', 'completed', 'src/b.css', diff('src/b.css', 0, 3));
  // The same file again: its row's diff is the file against HEAD, so the line counts the latest one.
  await edit('run-changes', 'e3', 'completed', 'src/a.ts', diff('src/a.ts', 5, 1));
  // Another run's edit is not this answer's.
  await edit('run-other', 'e1', 'completed', 'src/other.ts', diff('src/other.ts', 9, 9));

  await answer('run-changes', '고쳤습니다.', false);
  const section = page.locator('[data-run-id="run-changes"]').first();
  await section.waitFor();
  assert.equal(await section.locator('.answer-changes').count(), 0, 'An answer still streaming has no change line');

  await answer('run-changes', '고쳤습니다.');
  const line = section.locator('.answer-changes');
  await line.waitFor();
  assert.equal(await line.count(), 1, 'A finished answer has one change line');
  const parts = () => line.evaluate(node => [...node.children].map(child => child.textContent));
  assert.deepEqual(await parts(), ['2 files', '+5 −4', 'a.ts', 'b.css']);
  assert.equal(await line.locator('details, summary, [aria-expanded]').count(), 0, 'The line has no fold');
  const isLast = await line.evaluate(node => node === node.parentElement.lastElementChild);
  assert.ok(isLast, 'The line ends the answer');
  const link = line.locator('code', { hasText: 'a.ts' });
  assert.equal(await link.getAttribute('title'), 'src/a.ts  +5 −1\nCtrl+click to open');
  const colour = await link.evaluate(node => [getComputedStyle(node).color, getComputedStyle(node).backgroundColor]);
  const answerText = await section.locator('.markdown-body p').first().evaluate(node => getComputedStyle(node).color);
  assert.notEqual(colour[0], answerText, 'A file reads as a link, not as answer text');
  assert.equal(colour[1], 'rgba(0, 0, 0, 0)', 'A file has no code background');

  // A plain click opens nothing; Ctrl+click opens the file through the host; the link look shows while Ctrl is held.
  const opened = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'link.open'));
  await link.click();
  assert.deepEqual(await opened(), [], 'A plain click on a changed file opens nothing');
  await link.hover();
  await page.keyboard.down('Control');
  assert.equal(await link.evaluate(node => getComputedStyle(node).textDecorationLine), 'underline', 'With Ctrl a pointed file is underlined');
  await page.keyboard.up('Control');
  await link.click({ modifiers: ['Control'] });
  await line.locator('code', { hasText: 'b.css' }).click({ modifiers: ['Control'] });
  assert.deepEqual(await opened(), [{ type: 'link.open', href: 'src/a.ts' }, { type: 'link.open', href: 'src/b.css' }]);

  // A later change to one of the run's rows redraws the line.
  await edit('run-changes', 'e2', 'completed', 'src/b.css', diff('src/b.css', 1, 3));
  assert.deepEqual(await parts(), ['2 files', '+6 −4', 'a.ts', 'b.css'], 'The line follows its rows');

  // An answer whose run changed nothing has no line.
  await emit({ type: 'chat.started', id: 'plain-question', text: '설명만 해 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-plain' } });
  await answer('run-plain', '설명입니다.');
  await page.locator('[data-run-id="run-plain"]').first().waitFor();
  assert.equal(await page.locator('[data-run-id="run-plain"] .answer-changes').count(), 0, 'No change, no line');
  assert.equal(await page.locator('.answer-changes').count(), 1);

  // Goal turns share a run: its latest answer carries the line, an earlier one does not repeat it.
  await emit({ type: 'chat.started', id: 'goal-question', text: '목표를 끝내 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-goal' } });
  await edit('run-goal', 'e1', 'completed', 'src/goal.ts', diff('src/goal.ts', 3, 0));
  await emit({ type: 'chat.assistant', id: 'goal-answer-1', runId: 'run-goal', phase: 'final', text: '첫 턴을 마쳤습니다.' });
  await emit({ type: 'chat.assistant', id: 'goal-answer-2', runId: 'run-goal', phase: 'final', text: '목표를 마쳤습니다.' });
  const turn = text => page.locator('.message', { hasText: text }).last();
  await turn('목표를 마쳤습니다.').waitFor();
  assert.equal(await turn('첫 턴을 마쳤습니다.').locator('.answer-changes').count(), 0, 'An earlier answer of the run has no line');
  assert.deepEqual(await turn('목표를 마쳤습니다.').locator('.answer-changes').evaluate(node => [...node.children].map(child => child.textContent)),
    ['1 file', '+3 −0', 'goal.ts'], 'The run\'s latest answer has it');
  await page.screenshot({ path: require('node:path').join(require('../support/artifact-output.cjs').artifactDirectory('change-summary'), 'change-summary.png') });
};
