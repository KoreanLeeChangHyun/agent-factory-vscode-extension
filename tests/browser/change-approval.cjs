const assert = require('node:assert/strict');

// Change approval and helper worktrees (사용자님 2026-12-20 "최신 흐름 1·2"; design-main-chat 29.6–29.7,
// references/questions-todos-changes.md). An answer's changed file gets ✓ accept and ↶ revert once its run ended; the
// decision replaces the buttons and stays with the run. A new owner chat starts with Work isolation on and keeps that as
// its own value; a restored chat keeps what it had. An owner's helper that worked in its own worktree waits in its detail
// with Merge and Discard; a conflict lists its files and stops.
const CAPABILITY = { model: true, reasoning: false, fast: false, goal: false, workIsolation: true, taskModes: ['direct'] };

async function setup(page, initialize) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async value => { await page.evaluate(value => window.postMessage(value, '*'), value); await settle(); };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false, timeline: [] })));
  await page.reload();
  await page.setViewportSize({ width: 1000, height: 860 });
  await emit({ type: 'host.initialize', panelId: 'approval', conversationId: 'approval', role: 'main', runtimeAvailable: true,
    capabilities: { submit: CAPABILITY, send: CAPABILITY }, ...initialize });
  return { settle, emit, sent };
}

async function checkChangeApproval(page) {
  const { emit, sent, settle } = await setup(page, { agentId: 'main-approval' });
  await emit({ type: 'session.bound', agentId: 'main-approval', conversationId: 'approval', reset: true });
  await emit({ type: 'chat.started', id: 'approval-question', text: '설정 화면을 고쳐 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-a' } });
  await emit({ type: 'run.activity', id: 'run-a:e1', category: 'file', phase: 'completed', text: 'src/settings.ts' });
  await emit({ type: 'chat.assistant', id: 'approval-answer', runId: 'run-a', phase: 'final', text: '고쳤습니다.' });
  const line = page.locator('.message', { hasText: '고쳤습니다.' }).last().locator('.answer-changes');
  await line.waitFor();
  const files = [{ path: 'src/settings.ts', status: 'M', additions: 3, deletions: 1 }, { path: 'src/theme.css', status: 'M', additions: 1, deletions: 1 }];

  // While the run still works, the buttons wait with the reason in their tip.
  await emit({ type: 'changes.result', agentId: 'main-approval', runId: 'run-a', available: true, completed: false, files });
  const review = line.locator('.answer-changes-review');
  assert.equal(await review.count(), 2, 'Each changed file has its own review');
  assert.equal(await review.first().locator('button').count(), 2);
  assert.equal(await review.first().locator('button').first().isDisabled(), true, 'Not before the run ends');
  assert.match(await review.first().locator('button').first().getAttribute('title'), /끝난 뒤/);

  // Once it ended: ↶ sends the decision for that file only, its buttons wait until the host answers.
  await emit({ type: 'changes.result', agentId: 'main-approval', runId: 'run-a', available: true, completed: true, files });
  const revert = review.first().locator('button[data-decision="revert"]');
  assert.equal(await revert.isDisabled(), false);
  assert.equal(await revert.getAttribute('aria-label'), 'src/settings.ts의 변경 되돌리기');
  assert.equal(await line.locator('details, summary, [aria-expanded]').count(), 0, 'No fold');
  await revert.click();
  await settle();
  assert.deepEqual((await sent('changes.review')).at(-1), { type: 'changes.review', agentId: 'main-approval', runId: 'run-a', path: 'src/settings.ts', decision: 'revert' });
  assert.equal(await revert.isDisabled(), true, 'Waits for the answer');
  assert.equal(await review.nth(1).locator('button').first().isDisabled(), false, 'The other file is not held');

  // The host answers and re-reads the run: the decision replaces the buttons.
  await emit({ type: 'changes.reviewed', agentId: 'main-approval', runId: 'run-a', path: 'src/settings.ts', decision: 'revert', status: 'reverted' });
  await emit({ type: 'changes.result', agentId: 'main-approval', runId: 'run-a', available: true, completed: true,
    files: [{ ...files[0], review: { decision: 'reverted', decidedAt: '2026-12-21T00:00:00Z', hunks: {} } }, files[1]] });
  assert.equal(await review.first().textContent(), '되돌림');
  assert.equal(await review.first().getAttribute('data-decision'), 'reverted');
  assert.equal(await review.first().locator('button').count(), 0);
  // A file whose hunks were decided in the diff keeps its buttons and says so in its tip.
  await emit({ type: 'changes.result', agentId: 'main-approval', runId: 'run-a', available: true, completed: true,
    files: [{ ...files[0], review: { decision: 'reverted', decidedAt: '2026-12-21T00:00:00Z', hunks: {} } }, { ...files[1], review: { hunks: { 0: 'reverted' } } }] });
  assert.equal(await review.nth(1).getAttribute('title'), '이 파일의 덩어리 1개는 실행 diff에서 이미 결정했습니다.');
  assert.equal(await review.nth(1).locator('button').count(), 2);
  await review.nth(1).locator('button[data-decision="accept"]').click();
  await settle();
  assert.deepEqual((await sent('changes.review')).at(-1), { type: 'changes.review', agentId: 'main-approval', runId: 'run-a', path: 'src/theme.css', decision: 'accept' });
  // A conflict answer frees the buttons again (the host opened the conflict and wrote nothing).
  await emit({ type: 'changes.reviewed', agentId: 'main-approval', runId: 'run-a', path: 'src/theme.css', decision: 'accept', status: 'conflict' });
  assert.equal(await review.nth(1).locator('button').first().isDisabled(), false);
  console.log('Change approval passed');
}

async function checkNewChatIsolation(page) {
  // A new owner chat: on, whatever the project's value; its first message makes it the chat's own value.
  let { emit, sent, settle } = await setup(page, { workIsolation: false });
  const button = page.locator('#work-isolation-button');
  assert.equal(await button.getAttribute('aria-pressed'), 'true', 'A new owner chat starts isolated');
  await page.locator('#prompt').fill('작업 공간에서 고쳐 주세요');
  await page.locator('#prompt').press('Enter');
  await settle();
  const send = (await sent('chat.send')).at(-1);
  assert.equal(send.execution.workIsolation, true);
  assert.deepEqual(await sent('workIsolation.set'), [], 'Nothing is saved before the session exists');
  await emit({ type: 'session.bound', agentId: 'main-new', conversationId: 'approval' });
  assert.deepEqual((await sent('workIsolation.set')).at(-1), { type: 'workIsolation.set', value: true, agentId: 'main-new' });
  assert.equal(await button.getAttribute('aria-pressed'), 'true');

  // Turned off before the first message: that value is the one kept, and the project value is not touched.
  ({ emit, sent, settle } = await setup(page, { workIsolation: true }));
  await button.click();
  await settle();
  assert.equal(await button.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await sent('workIsolation.set'), [], 'The new chat\'s choice is not the project\'s');
  await page.locator('#prompt').fill('그냥 고쳐 주세요');
  await page.locator('#prompt').press('Enter');
  await settle();
  assert.equal((await sent('chat.send')).at(-1).execution.workIsolation, false);
  await emit({ type: 'session.bound', agentId: 'main-off', conversationId: 'approval' });
  assert.deepEqual((await sent('workIsolation.set')).at(-1), { type: 'workIsolation.set', value: false, agentId: 'main-off' });

  // A restored chat without its own value keeps the project's value and saves nothing.
  ({ emit, sent } = await setup(page, { agentId: 'main-old', workIsolation: false }));
  await emit({ type: 'session.bound', agentId: 'main-old', conversationId: 'approval' });
  assert.equal(await button.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await sent('workIsolation.set'), []);
  console.log('New chat isolation passed');
}

/** One owner helper loop whose single task ran in a held worktree. */
function heldHelper(review, extra = {}) {
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const work = { agentId: 'helper-w', runId: 'run-w', role: 'work', status: 'completed', workProfile: 'work', startedAt: at(-20), finishedAt: at(-5),
    card: { result: { availability: 'recorded', summary: '설정 화면을 고쳤습니다.' }, receipt: { outcome: 'completed', changedPaths: ['src/settings.ts'], checksRun: true } } };
  return { loopId: 'loop-w', workAgentId: 'helper-w', taskMode: 'work', status: 'completed', parentAgentId: 'main-ws', parentConversationId: 'conversation-ws',
    dispatchedAt: at(-21), updatedAt: at(-5),
    taskWorkspaces: { 'task-w': { review, repositories: [{ repositoryRoot: '/repo', path: '/repo/.worktrees/task-w', branch: 'agent-factory/task-task-w-1a2b',
      targetBranch: 'main', phase: 'held', baseCommit: 'abc123' }], ...extra } },
    workflow: { id: 'flow-w', title: '설정 화면 고치기', index: 0, tasks: [{ id: 'task-w', title: '설정 화면 고치기', workRunId: 'run-w', workStatus: 'completed', workRun: work, workProfile: 'work' }] } };
}

async function checkHelperWorkspace(page) {
  const { emit, sent, settle } = await setup(page, { agentId: 'main-ws', conversationId: 'conversation-ws' });
  const list = flow => emit({ type: 'agents.list', agents: [], workflows: [flow], workflowsComplete: true, helperNumbers: { 'main-ws': { 'helper-w': 1 } } });
  await list(heldHelper({ status: 'pending' }));
  await emit({ type: 'changes.result', agentId: 'helper-w', runId: 'run-w', available: true, completed: true,
    files: [{ path: 'src/settings.ts', status: 'M', additions: 3, deletions: 1 }] });
  await page.locator('#helper-dock-list [data-helper-key="helper:loop-w"] .helper-row-changes').click();
  const detail = page.locator('#helper-dock-detail .helper-detail-panel');
  const block = detail.locator('.helper-workspace');
  await block.waitFor();
  assert.match(await block.locator('.helper-workspace-line').textContent(), /^작업 공간 agent-factory\/task-task-w-1a2b → main · 합치기 대기/);
  assert.equal(await block.locator('.af-help-tip').count(), 1, 'The explanation is a ? tip');
  assert.deepEqual(await block.locator('.helper-workspace-actions button').allTextContents(), ['합치기', '버리기']);
  assert.equal(await detail.locator('.helper-change .answer-changes-review, .answer-changes-review').count() > 0, true, 'Each file keeps its accept and revert');
  assert.equal(await detail.locator('details, summary').count(), 0, 'No fold');

  // Merge: sent once, the buttons wait; a conflict lists its files and keeps Merge and Discard.
  await block.locator('.helper-workspace-actions button[data-action="merge"]').click();
  await settle();
  assert.deepEqual((await sent('helper.workspace')).at(-1), { type: 'helper.workspace', workAgentId: 'helper-w', loopId: 'loop-w', action: 'merge' });
  assert.match(await block.locator('.helper-workspace-status').textContent(), /합치는 중/);
  assert.equal(await block.locator('.helper-workspace-actions button').first().isDisabled(), true);
  await emit({ type: 'helper.workspace.result', workAgentId: 'helper-w', loopId: 'loop-w', action: 'merge', status: 'conflict', files: ['src/settings.ts'] });
  await list(heldHelper({ status: 'conflict', conflictFiles: ['src/settings.ts'] }));
  assert.match(await block.locator('.helper-workspace-status').textContent(), /^충돌$/);
  assert.deepEqual(await block.locator('.helper-workspace-files li').allTextContents(), ['src/settings.ts']);
  assert.equal(await block.locator('.helper-workspace-actions button').first().isDisabled(), false, 'Resolve and merge again, or discard');
  if (process.env.AF_HELPER_WORKSPACE_SHOT) await page.locator('#helper-dock').screenshot({ path: process.env.AF_HELPER_WORKSPACE_SHOT });

  // Discard is sent; once discarded, no more actions.
  await block.locator('.helper-workspace-actions button[data-action="discard"]').click();
  await settle();
  assert.deepEqual((await sent('helper.workspace')).at(-1).action, 'discard');
  await emit({ type: 'helper.workspace.result', workAgentId: 'helper-w', loopId: 'loop-w', action: 'discard', status: 'discarded' });
  await list(heldHelper({ status: 'discarded' }));
  assert.match(await block.locator('.helper-workspace-status').textContent(), /^버림$/);
  assert.equal(await block.locator('.helper-workspace-actions').count(), 0);
  assert.equal(await block.locator('.helper-workspace-files').count(), 0);

  // A failed merge (the target had uncommitted changes) says why and offers the actions again.
  await list(heldHelper({ status: 'failed', error: { code: 'task_workspace_target_dirty', message: '대상 브랜치에 커밋하지 않은 변경이 있습니다.', files: [] } }));
  assert.match(await block.locator('.helper-workspace-status').textContent(), /^합치지 못함$/);
  assert.equal(await block.locator('.helper-workspace-reason').textContent(), '대상 브랜치에 커밋하지 않은 변경이 있습니다.');
  assert.equal(await block.locator('.helper-workspace-actions button').count(), 2);
  console.log('Helper workspace passed');
}

// Captures from real plugin output, not a check: AF_CHANGE_APPROVAL_REAL=<directory with changes.json (`exec.py changes`
// after decisions) and workspace.json (the loop state after `loop.py workspace --action merge` conflicted)>,
// AF_CHANGE_APPROVAL_OUT=<directory>. Writes change-approval-{answer,helper}-{dark,light}-v1.png.
async function renderRealChangeApproval(page) {
  const fs = require('node:fs'), path = require('node:path');
  const { THEMES } = require('./real-helpers.cjs');
  const real = process.env.AF_CHANGE_APPROVAL_REAL, out = process.env.AF_CHANGE_APPROVAL_OUT;
  const changes = JSON.parse(fs.readFileSync(path.join(real, 'changes.json'), 'utf8')).changes;
  const loop = JSON.parse(fs.readFileSync(path.join(real, 'workspace.json'), 'utf8')).conflict;
  const task = loop.workflow.tasks[loop.workflow.index ?? 0];
  // What presentWorkflow adds beside the runtime snapshot: the parent chat and the task's captured run.
  const flow = { ...loop, parentAgentId: 'main-real', parentConversationId: 'conversation-real', dispatchedAt: loop.createdAt,
    workflow: { ...loop.workflow, tasks: loop.workflow.tasks.map(item => item.id !== task.id ? item : { ...item, workRun: { agentId: loop.workAgentId,
      runId: task.workRunId, role: 'work', status: 'completed', startedAt: loop.createdAt, finishedAt: loop.updatedAt,
      card: { result: { availability: 'recorded', summary: 'Changed file.txt in the task worktree.' }, receipt: { outcome: 'completed', changedPaths: ['file.txt'], checksRun: true } } } }) } };
  for (const scene of ['answer', 'helper']) {
    for (const theme of ['dark', 'light']) {
      const { emit } = await setup(page, { agentId: 'main-real', conversationId: 'conversation-real' });
      await page.evaluate(({ theme, colors }) => {
        document.body.classList.remove('vscode-dark', 'vscode-light');
        document.body.classList.add('vscode-' + theme);
        for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(name, value);
        document.documentElement.style.colorScheme = theme;
      }, { theme, colors: THEMES[theme] });
      await emit({ type: 'session.bound', agentId: 'main-real', conversationId: 'conversation-real', reset: true });
      await emit({ type: 'chat.started', id: 'real-question', text: '설정 값을 넓히고 메모를 남겨 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-real' } });
      for (const [index, file] of changes.files.entries()) await emit({ type: 'run.activity', id: 'run-real:f' + index, category: 'file', phase: 'completed', text: file.path });
      await emit({ type: 'chat.assistant', id: 'real-answer', runId: 'run-real', phase: 'final', text: '설정 값을 넓히고 메모를 남겼습니다.' });
      await emit({ type: 'changes.result', agentId: 'main-real', runId: 'run-real', ...changes });
      if (scene === 'helper') {
        await emit({ type: 'agents.list', agents: [], workflows: [flow], workflowsComplete: true, helperNumbers: { 'main-real': { [loop.workAgentId]: 1 } } });
        await page.locator('#helper-dock-list [data-helper-key="helper:' + loop.loopId + '"] .af-list-row-title').click();
        await page.locator('#helper-dock-detail .helper-workspace').waitFor();
      }
      await page.screenshot({ path: path.join(out, `change-approval-${scene}-${theme}-v1.png`) });
    }
  }
}

module.exports = { checkChangeApproval, checkNewChatIsolation, checkHelperWorkspace, renderRealChangeApproval };
