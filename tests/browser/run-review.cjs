const assert = require('node:assert/strict');

// Provider questions, the run's task list and the answer's changed files in the single chat (design-main-chat 29,
// references/questions-todos-changes.md). Questions use the interview box and go back to the asking run; the task list
// updates in place; a changed file opens the run's before/after diff, or stays listed disabled with its reason.
const CAPABILITY = { model: true, reasoning: false, fast: false, goal: false, taskModes: ['direct'] };
const PERMISSIONS = { modes: ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'], prompts: true, alwaysAllow: true, planReview: true,
  questions: true, reasons: {} };

async function checkRunReview(page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async value => {
    await page.evaluate(value => window.postMessage(value, '*'), value);
    await settle();
  };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false, timeline: [] })));
  await page.reload();
  await page.setViewportSize({ width: 760, height: 900 });
  await emit({ type: 'host.initialize', panelId: 'review', agentId: 'main-review', conversationId: 'review', role: 'main', runtimeAvailable: true,
    capabilities: { submit: CAPABILITY, send: CAPABILITY, permissions: PERMISSIONS } });
  await emit({ type: 'session.bound', agentId: 'main-review', conversationId: 'review', reset: true });
  await emit({ type: 'chat.started', id: 'review-question', text: '설정 화면을 정리해 주세요', attachments: [],
    submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-review' } });

  // The run's task list: one entry, updated in place.
  const todos = items => emit({ type: 'run.todos', runId: 'run-review', agentId: 'main-review', items,
    completed: items.filter(item => item.status === 'completed').length, total: items.length });
  await todos([{ text: '구조 확인', status: 'in_progress' }, { text: '화면 수정', status: 'pending' }, { text: '검사 실행', status: 'pending' }]);
  const list = page.locator('.todo-list');
  await list.waitFor();
  assert.equal(await list.locator('.todo-list-head').textContent(), '할 일 0/3');
  assert.deepEqual(await list.locator('.todo-list-item').evaluateAll(nodes => nodes.map(node => node.dataset.status)), ['in_progress', 'pending', 'pending']);
  await todos([{ text: '구조 확인', status: 'completed' }, { text: '화면 수정', status: 'in_progress' }, { text: '검사 실행', status: 'pending' }]);
  assert.equal(await page.locator('.todo-list').count(), 1, 'The list is updated in place, not repeated');
  assert.equal(await list.locator('.todo-list-head').textContent(), '할 일 1/3');
  assert.deepEqual(await list.locator('.todo-list-mark').allTextContents(), ['✓', '◐', '○']);
  assert.equal(await list.locator('.todo-list-item').first().getAttribute('aria-label'), '완료: 구조 확인');
  assert.equal(await list.locator('details, summary, [aria-expanded]').count(), 0, 'The list has no fold');

  // A provider question: the interview box asks each question in turn, then the answers go back to the run.
  const question = { id: 'q-1', kind: 'question', tool: 'AskUserQuestion', choices: ['answer', 'decline'], disabled: {}, agentId: 'main-review',
    runId: 'run-review', provider: 'claude', questions: [
      { id: '1', header: '범위', text: '어느 화면부터 정리할까요?', options: [{ label: '설정 (권장)', description: '가장 자주 씀' }, { label: '기록' }], multiSelect: false, secret: false },
      { id: '2', header: '검사', text: '어떤 검사를 실행할까요?', options: [{ label: '단위' }, { label: '브라우저' }, { label: '린트' }], multiSelect: true, secret: false }
    ] };
  await emit({ type: 'permission.event', runId: 'run-review', event: { kind: 'request', request: question } });
  const dock = page.locator('#interview-dock');
  await dock.waitFor({ state: 'visible' });
  assert.equal(await dock.locator('.interview-dock-title').textContent(), '실행 중 질문');
  assert.equal(await dock.locator('.interview-dock-question').textContent(), '어느 화면부터 정리할까요?');
  assert.equal(await dock.locator('.interview-dock-progress').textContent(), '질문 1/2');
  assert.equal(await dock.locator('.interview-dock-recommended').count(), 1, 'A "(recommended)" option is marked, not spelled');
  await dock.locator('.interview-choice').first().click();
  await settle();
  assert.equal(await dock.locator('.interview-dock-question').textContent(), '어떤 검사를 실행할까요?');
  assert.equal(await dock.locator('.interview-dock-progress').textContent(), '질문 2/2');
  assert.deepEqual(await sent('permission.respond'), [], 'Nothing goes back before the last answer');
  if (process.env.AF_RUN_REVIEW_QUESTION_SHOT) await page.screenshot({ path: process.env.AF_RUN_REVIEW_QUESTION_SHOT });
  await dock.locator('.interview-choice').nth(0).click();
  await dock.locator('.interview-choice').nth(2).click();
  await settle();
  await dock.locator('.interview-dock-send').click();
  await settle();
  assert.deepEqual((await sent('permission.respond')).at(-1), { type: 'permission.respond', agentId: 'main-review', runId: 'run-review', requestId: 'q-1',
    decision: 'answer', answers: { 1: ['설정 (권장)'], 2: ['단위', '린트'] } }, 'The provider gets its own option label back');
  await emit({ type: 'permission.event', runId: 'run-review', event: { kind: 'resolved', id: 'q-1', decision: 'answer', source: 'user',
    answers: { 1: ['설정 (권장)'], 2: ['단위', '린트'] } } });

  // A question the run stopped asking closes; a decline answers the whole request.
  await emit({ type: 'permission.event', runId: 'run-review', event: { kind: 'request', request: { ...question, id: 'q-2', questions: [question.questions[0]] } } });
  await dock.waitFor({ state: 'visible' });
  await dock.getByRole('button', { name: '인터뷰 중단', exact: true }).click();
  await settle();
  const declined = (await sent('permission.respond')).filter(message => message.requestId === 'q-2');
  assert.equal(declined.length, 1);
  assert.equal(declined[0].decision, 'decline');
  // Skip goes on with the recommended option.
  await emit({ type: 'permission.event', runId: 'run-review', event: { kind: 'request', request: { ...question, id: 'q-3', questions: [question.questions[0]] } } });
  await dock.waitFor({ state: 'visible' });
  await dock.getByRole('button', { name: '건너뛰기', exact: true }).click();
  await settle();
  assert.deepEqual((await sent('permission.respond')).at(-1).answers, { 1: ['설정 (권장)'] });

  // The finished answer lists the run's files from its checkpoint; a click opens the run's diff.
  await emit({ type: 'run.activity', id: 'run-review:e1', category: 'file', phase: 'completed', text: 'src/settings.ts',
    diff: 'diff --git a/src/settings.ts b/src/settings.ts\n--- a/src/settings.ts\n+++ b/src/settings.ts\n@@ -1 +1 @@\n+a\n-b' });
  await emit({ type: 'chat.assistant', id: 'review-answer', runId: 'run-review', phase: 'final', text: '정리했습니다.' });
  const line = page.locator('.message', { hasText: '정리했습니다.' }).last().locator('.answer-changes');
  await line.waitFor();
  assert.deepEqual((await sent('changes.request')).map(message => [message.agentId, message.runId]), [['main-review', 'run-review']]);
  assert.equal(await line.locator('button.answer-changes-file').isDisabled(), true, 'Disabled until the checkpoint is read');
  await emit({ type: 'changes.result', agentId: 'main-review', runId: 'run-review', available: true, files: [
    { path: 'src/settings.ts', status: 'M', additions: 4, deletions: 2 }, { path: 'scripts/build.sh', status: 'A', additions: 10, deletions: 0 }] });
  assert.deepEqual(await line.locator('button.answer-changes-file .answer-changes-file-name').allTextContents(), ['settings.ts', 'build.sh']);
  assert.match(await line.locator('.answer-changes-head').textContent(), /2.*\+14 −2/);
  if (process.env.AF_RUN_REVIEW_SHOT) await page.screenshot({ path: process.env.AF_RUN_REVIEW_SHOT, fullPage: true });
  await line.locator('button.answer-changes-file').nth(1).click();
  assert.deepEqual((await sent('changes.open')).at(-1), { type: 'changes.open', agentId: 'main-review', runId: 'run-review', path: 'scripts/build.sh' });
  assert.equal((await sent('changes.request')).length, 1, 'A run is read once');

  // A run without a checkpoint keeps its files listed, disabled, with the reason in a ? tip.
  await emit({ type: 'chat.started', id: 'old-question', text: '예전 작업', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-old' } });
  await emit({ type: 'run.activity', id: 'run-old:e1', category: 'file', phase: 'completed', text: 'src/old.ts',
    diff: 'diff --git a/src/old.ts b/src/old.ts\n--- a/src/old.ts\n+++ b/src/old.ts\n@@ -1 +1 @@\n+a' });
  await emit({ type: 'chat.assistant', id: 'old-answer', runId: 'run-old', phase: 'final', text: '예전 답입니다.' });
  await emit({ type: 'changes.result', agentId: 'main-review', runId: 'run-old', available: false, code: 'missing', reason: 'no checkpoint', files: [] });
  const old = page.locator('.message', { hasText: '예전 답입니다.' }).last().locator('.answer-changes');
  await old.waitFor();
  assert.equal(await old.locator('button.answer-changes-file').isDisabled(), true);
  assert.match(await old.locator('.af-help-tip-bubble').textContent(), /파일 체크포인트가 없습니다/);
}

// Captures from real records, not a check: AF_RUN_REVIEW_REAL=<scene JSON> (provider, agentId, runId, askRunId, permissions,
// userText, followUp?, midTodos, finalTodos, question?, interview?, interviewText?, answer, changes as `exec.py changes`
// printed it) and AF_RUN_REVIEW_OUT=<directory>. Writes <provider>-<scene>-<theme>.png: "asking" while the run asks
// (its task list in progress and the question in the interview box), "done" after it (the list done and the answer's files).
async function renderRealRunReview(page) {
  const fs = require('node:fs'), path = require('node:path');
  const { THEMES } = require('./real-helpers.cjs');
  const real = JSON.parse(fs.readFileSync(process.env.AF_RUN_REVIEW_REAL, 'utf8'));
  const out = process.env.AF_RUN_REVIEW_OUT;
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async value => { await page.evaluate(value => window.postMessage(value, '*'), value); await settle(); };
  const agentId = real.agentId;
  const todos = (runId, items) => emit({ type: 'run.todos', runId, agentId, items, completed: items.filter(item => item.status === 'completed').length, total: items.length });
  for (const sceneName of ['asking', 'done']) {
    for (const theme of ['dark', 'light']) {
      await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false, timeline: [] })));
      await page.reload();
      await page.setViewportSize({ width: 760, height: 900 });
      await page.evaluate(({ theme, colors }) => {
        document.body.classList.remove('vscode-dark', 'vscode-light');
        document.body.classList.add('vscode-' + theme);
        for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(name, value);
        document.documentElement.style.colorScheme = theme;
      }, { theme, colors: THEMES[theme] });
      const capability = { model: true, reasoning: false, fast: false, goal: false, taskModes: ['direct'] };
      await emit({ type: 'host.initialize', panelId: 'real-review', agentId, conversationId: 'real-review', role: 'main', runtimeAvailable: true,
        capabilities: { submit: capability, send: capability, permissions: real.permissions } });
      await emit({ type: 'session.bound', agentId, conversationId: 'real-review', reset: true });
      await emit({ type: 'permission.updated', mode: 'acceptEdits' });
      await emit({ type: 'chat.started', id: 'real-question', text: real.userText, attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: real.askRunId } });
      if (real.interview) {
        // A provider that cannot take an answer inside its run asks in its answer; the next message answers it.
        await emit({ type: 'chat.assistant', id: 'real-ask', runId: real.askRunId, phase: 'final', text: real.interviewText });
        await emit({ type: 'interview.question', runId: real.askRunId, question: real.interview });
      }
      if (sceneName === 'asking' && !real.interview) {
        // The run is still working while it asks.
        await emit({ type: 'run.state', running: true, runId: real.runId });
        await todos(real.runId, real.midTodos);
        if (real.question) await emit({ type: 'permission.event', runId: real.runId, event: { kind: 'request', request: real.question } });
      } else if (sceneName === 'done') {
        if (real.followUp) {
          await emit({ type: 'chat.started', id: 'real-follow', text: real.followUp, attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: real.runId } });
        }
        await todos(real.runId, real.finalTodos);
        for (const [index, file] of real.changes.files.entries()) {
          await emit({ type: 'run.activity', id: real.runId + ':f' + index, category: 'file', phase: 'completed', text: file.path });
        }
        await emit({ type: 'chat.assistant', id: 'real-answer', runId: real.runId, phase: 'final', text: real.answer });
        await emit({ type: 'changes.result', agentId, runId: real.runId, ...real.changes });
        await emit({ type: 'run.state', running: false });
      }
      await page.evaluate(() => { const timeline = document.getElementById('timeline'); if (timeline) timeline.scrollTop = timeline.scrollHeight; });
      await settle();
      await page.screenshot({ path: path.join(out, `${real.provider}-${sceneName}-${theme}.png`) });
    }
  }
}

module.exports = { checkRunReview, renderRealRunReview };
