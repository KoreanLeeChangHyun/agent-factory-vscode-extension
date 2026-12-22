const assert = require('node:assert/strict');

// The revision-limit decision on a task card: a helper's loop stopped on its revision limit, on the card its owner announced
// in the conversation. The person reads what was tried and what remains, and continues or stops the loop there.
async function checkRevisionLimit(page) {
  const post = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const decisions = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'workflow.decision'));

  const longId = 'finding-with-a-very-long-identifier-that-must-stay-on-one-line-0001';
  const pause = { code: 'revision_limit_reached', revisionCount: 3, maxRevisions: 3, pendingFindingIds: [longId, 'finding-2'],
    findings: [{ id: longId, path: 'src/panel/decision-view.ts', problem: 'The label still reads "Close" after the third revision and wraps across several lines in a narrow panel.' }] };
  const limited = { kind: 'work-verification-loop', loopId: 'loop-limit', parentAgentId: 'main-limit', workAgentId: 'limit-worker', verificationAgentId: 'limit-verifier',
    taskMode: 'work-verification', status: 'needs-human-decision', dispatchedAt: '2026-10-03T10:00:00Z', pause,
    workflow: { id: 'brief-limit', title: 'Rename the close label', index: 0, tasks: [
      { id: 'task-limit', title: 'Rename the close label', description: 'Rename it.', workAgentId: 'limit-worker', workRunId: 'limit-run', workStatus: 'completed',
        verificationAgentId: 'limit-verifier', verificationRunId: 'limit-verify-run', verificationStatus: 'blocked' }] } };
  // A task list stopped on its second task.
  const listed = { kind: 'work-verification-loop', loopId: 'loop-listed', parentAgentId: 'main-limit', workAgentId: 'listed-worker', verificationAgentId: 'listed-verifier',
    taskMode: 'work-verification', status: 'needs-human-decision', dispatchedAt: '2026-10-03T10:00:01Z', pause: { ...pause, pendingFindingIds: ['finding-9'], findings: [] },
    workflow: { id: 'listed-flow', title: 'Two fixes', index: 1, tasks: [
      { id: 'listed-1', title: 'First fix', workRunId: 'listed-run-1', workStatus: 'completed', verificationRunId: 'listed-verify-1', verificationStatus: 'completed' },
      { id: 'listed-2', title: 'Second fix', workRunId: 'listed-run-2', workStatus: 'completed', verificationRunId: 'listed-verify-2', verificationStatus: 'blocked' }] } };
  const announcement = [limited, listed].map(({ workflow }) => '```task-flow\n' + JSON.stringify({ id: workflow.id, title: workflow.title,
    tasks: workflow.tasks.map(task => ({ id: task.id, title: task.title, status: 'pending' })) }) + '\n```').join('\n\n');
  const flow = page.locator('.task-flow[data-flow-id="brief-limit"]');
  const view = flow.locator('.task-flow-decision');
  const list = workflows => post({ type: 'agents.list', agents: [], workflows, workflowsComplete: true });
  const open = async (language, workflows) => {
    await page.goto(new URL('/?lang=' + language, page.url()).href);
    await post({ type: 'chat.init', agentId: 'main-limit', role: 'main', runtimeAvailable: true });
    await post({ type: 'chat.assistant', runId: 'run-main-limit', phase: 'commentary', text: announcement });
    await list(workflows);
  };
  const locked = () => view.locator('button').evaluateAll(buttons => buttons.map(button => button.disabled));

  await open('ko', [limited]);
  await view.waitFor();
  assert.equal(await page.locator('.task-flow-decision').count(), 1, 'Only the stopped loop asks');
  assert.equal(await flow.locator('.task-flow-task').getAttribute('data-kind'), 'question');
  assert.equal(await view.getAttribute('aria-label'), 'Rename the close label · 수정 상한 도달');
  assert.equal(await view.locator('.task-flow-decision-title').textContent(), '수정 상한 도달');
  assert.equal(await view.locator('.task-flow-decision-revisions').textContent(), '수정 3/3회 사용');
  assert.equal(await view.locator('.task-flow-decision-count').textContent(), '남은 지적 2건');
  assert.deepEqual(await view.locator('.task-flow-decision-finding-id').allTextContents(), [longId, 'finding-2']);
  assert.deepEqual(await view.locator('.task-flow-decision-finding-path').allTextContents(), ['src/panel/decision-view.ts']);
  assert.equal(await view.locator('.task-flow-decision-finding-problem').count(), 1, 'A finding without a recorded summary shows its identifier only');
  assert.deepEqual(await view.locator('button').allTextContents(), ['계속', '중지']);
  assert.equal(await view.getByRole('button', { name: 'Rename the close label · 계속', exact: true }).getAttribute('title'), '수정 3회를 추가해 계속');
  assert.equal(await view.getByRole('button', { name: 'Rename the close label · 중지', exact: true }).getAttribute('title'), '이 작업 흐름을 종료');
  assert.deepEqual(await decisions(), [], 'Showing the stop never answers it');

  // Restrained colour: the view uses the neutral widget border, not a status colour, and identifiers never wrap.
  const style = await view.evaluate(el => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--vscode-widget-border, #555)';
    el.append(probe);
    const neutral = getComputedStyle(probe).color;
    probe.remove();
    return { border: getComputedStyle(el).borderTopColor, neutral };
  });
  assert.equal(style.border, style.neutral);
  for (const size of [{ width: 320, height: 800 }, { width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(size);
    assert.ok(await view.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `The decision view fits ${size.width}px`);
    assert.ok(await view.locator('.task-flow-decision-finding-id').first().evaluate(el => el.getBoundingClientRect().height < 24), 'The long identifier stays on one line');
    for (const button of await view.locator('button').all()) {
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= size.width + 1, `Both actions fit ${size.width}px`);
    }
  }
  await page.setViewportSize({ width: 900, height: 800 });

  // Continue: one message, both actions locked until the host answers.
  await view.locator('button[data-decision="continue"]').click();
  assert.deepEqual(await decisions(), [{ type: 'workflow.decision', workAgentId: 'limit-worker', loopId: 'loop-limit', decision: 'continue' }]);
  assert.deepEqual(await locked(), [true, true]);
  await view.locator('button[data-decision="stop"]').click({ force: true });
  assert.equal((await decisions()).length, 1, 'A locked view sends nothing more');
  // A refresh of the same stop keeps the lock; a failed command offers both actions again.
  await list([{ ...limited, updatedAt: '2026-10-03T10:05:00Z' }]);
  assert.deepEqual(await locked(), [true, true]);
  await post({ type: 'host.notice', level: 'error', text: 'Error: Loop is not stopped on its revision limit' });
  await page.waitForFunction(() => {
    const buttons = [...document.querySelectorAll('.task-flow[data-flow-id="brief-limit"] .task-flow-decision button')];
    return buttons.length === 2 && buttons.every(button => !button.disabled);
  });
  await view.locator('button[data-decision="stop"]').click();
  assert.deepEqual((await decisions()).at(-1), { type: 'workflow.decision', workAgentId: 'limit-worker', loopId: 'loop-limit', decision: 'stop' });

  // The host's answer ends the view: a resumed loop shows its running revision instead.
  await list([{ ...limited, status: 'active', pause: null, workflow: { ...limited.workflow, tasks: [
    { ...limited.workflow.tasks[0], workRunId: 'limit-run-4', workStatus: 'running', verificationStatus: 'pending' }] } }]);
  await view.waitFor({ state: 'detached' });
  assert.equal(await flow.locator('.task-flow-task').getAttribute('data-kind'), 'working');
  // Without the structured pause (a runtime that does not advertise it) the stop stays a plain card that asks.
  await list([{ ...limited, pause: undefined }]);
  await page.waitForFunction(() => document.querySelector('.task-flow[data-flow-id="brief-limit"] .task-flow-task')?.dataset.kind === 'question');
  assert.equal(await view.count(), 0);

  // A task list names the task it stopped on.
  await list([listed]);
  const listedView = page.locator('.task-flow[data-flow-id="listed-flow"] > .task-flow-decision');
  await listedView.waitFor();
  assert.equal(await listedView.getAttribute('aria-label'), 'Second fix · 수정 상한 도달');
  assert.deepEqual(await listedView.locator('button').allTextContents(), ['계속', '중지']);
  assert.equal(await listedView.locator('.task-flow-decision-findings li').count(), 1);
  // A cancelled loop no longer asks.
  await list([{ ...listed, status: 'cancelled', pause: null }]);
  await listedView.waitFor({ state: 'detached' });

  await open('en', [limited]);
  await view.waitFor();
  assert.deepEqual(await view.locator('button').allTextContents(), ['Continue', 'Stop']);
  assert.equal(await view.locator('.task-flow-decision-revisions').textContent(), 'Revisions used: 3 of 3');
  assert.equal(await view.getByRole('button', { name: 'Rename the close label · Continue', exact: true }).getAttribute('title'), 'Continue with 3 more revisions');
}

module.exports = { checkRevisionLimit };
