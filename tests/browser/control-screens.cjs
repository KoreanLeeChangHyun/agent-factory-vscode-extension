const assert = require('node:assert/strict');

// A task's and a helper's detail in the owner window: the task's request · progress · result, rework of an ended task and
// moving a helper's unfinished work to another provider. The host opens them (control.center.selection, work.selection).
async function checkControlScreens(page) {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(new URL('/center?view=flow&lang=ko', page.url()).href);
  const post = message => page.evaluate(message => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, message);
  const sent = type => page.evaluate(type => window.sentMessages.filter(value => value.type === type), type);
  const now = Date.now(), at = minutes => new Date(now - minutes * 60_000).toISOString();
  const work = (agentId, status, extra = {}) => ({ role: 'work', agentId, runId: 'run-' + agentId, status, model: 'model-' + agentId, startedAt: at(12), updatedAt: at(2), ...extra });
  const flow = (id, agentId, status, task) => ({ id, title: id, mainAgentId: 'main-a', loopId: 'loop-' + id, workAgentId: agentId, status, updatedAt: at(1), tasks: [task] });
  const entries = [
    flow('flow-run', 'worker-run', 'active', { id: 'task-run', title: 'Running task', description: '# Brief: connect the board\nmore', workStatus: 'running', workAgentId: 'worker-run', runs: [work('worker-run', 'running')] }),
    flow('flow-check', 'worker-check', 'active', { id: 'task-check', title: 'Checked task', workStatus: 'completed', verificationStatus: 'running', workAgentId: 'worker-check', verificationAgentId: 'verifier-a',
      runs: [work('worker-check', 'completed', { receipt: { outcome: 'completed' } }), { role: 'verification', agentId: 'verifier-a', runId: 'run-v', status: 'running', startedAt: at(3) }] }),
    flow('flow-done', 'worker-done', 'completed', { id: 'task-done', title: 'Done task', description: '# Brief: Fix the empty state\n\n## Goal\nShow it', workStatus: 'completed', verificationDisposition: 'not-requested', verificationStatus: 'pending', workAgentId: 'worker-done',
      runs: [work('worker-done', 'completed', { finishedAt: at(5), receipt: { outcome: 'completed' }, result: { availability: 'recorded', summary: '사용자님, 빈 상태 문구를 고쳤습니다. 테스트도 통과했습니다.' } })] }),
    // The same helper ended this task earlier and now runs another one: a rework must wait.
    flow('flow-busy-old', 'worker-run', 'completed', { id: 'task-busy-old', title: 'Earlier task of a busy helper', workStatus: 'completed', workAgentId: 'worker-run',
      runs: [work('worker-run', 'completed', { runId: 'run-old', receipt: { outcome: 'completed' } })] })];
  const detail = page.locator('#board-detail');
  const openTask = async (workflowId, taskId) => {
    await post({ type: 'control.center.selection', workflowId, taskId });
    await detail.waitFor();
    assert.equal(await detail.getAttribute('data-task-id'), taskId);
  };
  const openHelper = async (agentId, runId) => {
    await post({ type: 'work.selection', agentId, runId });
    await page.locator('#work-tab-controls').click();
    assert.equal(await detail.getAttribute('data-worker-id'), agentId);
  };
  await post({ type: 'project.tasks', entries });

  // A task opened from a chat: request, progress and result summary first.
  await openTask('flow-done', 'task-done');
  const summary = detail.locator('.board-summary');
  assert.deepEqual(await summary.locator('dt').allTextContents(), ['요청', '진행', '결과']);
  assert.equal(await summary.locator('dd').nth(0).textContent(), 'Brief: Fix the empty state');
  assert.match(await summary.locator('dd').nth(1).textContent(), /^작업 완료 · 검사 요청되지 않음 · /);
  assert.equal(await summary.locator('dd').nth(2).textContent(), '빈 상태 문구를 고쳤습니다.');

  // Rework keeps the same task and binds the latest Work run; the field keeps line breaks.
  const input = page.locator('#board-rework-input'), target = detail.locator('.board-rework .board-command-target');
  const send = detail.locator('.board-rework button[type="submit"]'), history = detail.locator('.board-rework .board-command');
  assert.match(await target.textContent(), /worker-done 세션의 동일 작업/);
  await input.fill('빈 상태 문구를\n두 줄로 나누십시오.');
  await send.click();
  let request = (await sent('worker.command')).at(-1);
  assert.deepEqual({ ...request, commandId: undefined }, { type: 'worker.command', agentId: 'worker-done', text: '빈 상태 문구를\n두 줄로 나누십시오.',
    commandId: undefined, rework: { workflowId: 'flow-done', taskId: 'task-done', runId: 'run-worker-done' } });
  assert.equal(await send.isDisabled(), true, 'One send at a time');
  await post({ type: 'worker.result', action: 'worker.command', agentId: 'worker-done', commandId: request.commandId,
    result: { mode: 'revision', loopId: 'loop-flow-done', runId: 'run-worker-done-A1', taskId: 'task-done' } });
  assert.equal(await history.count(), 1);
  assert.match(await history.textContent(), /재작업.*사용자.*접수됨/);
  assert.match(await history.textContent(), /run-worker-done-A1/);
  assert.equal(await input.inputValue(), '', 'The sent rework clears its own field');
  // A refused rework keeps the text and shows why.
  await input.fill('다시');
  await send.click();
  request = (await sent('worker.command')).at(-1);
  await post({ type: 'worker.result', action: 'worker.command', agentId: 'worker-done', commandId: request.commandId, error: 'The worker is running another task', code: 'worker_rework_busy' });
  assert.match(await history.first().textContent(), /전송 실패: The worker is running another task/);
  assert.equal(await input.inputValue(), '다시');

  // A busy helper's earlier task waits; running and checked tasks offer no rework at all.
  await openTask('flow-busy-old', 'task-busy-old');
  assert.equal(await input.isDisabled(), true);
  assert.match(await target.textContent(), /실행 중입니다/);
  for (const [workflowId, taskId] of [['flow-run', 'task-run'], ['flow-check', 'task-check']]) {
    await openTask(workflowId, taskId);
    assert.equal(await detail.locator('.board-rework').count(), 0, taskId + ' is not ended');
  }

  // The task's helper: moving its unfinished work to a detected model of another provider, with a reason.
  await openHelper('worker-run', 'run-worker-run');
  const handoff = detail.locator('[data-handoff-worker="worker-run"]'), handoffSend = detail.locator('.board-handoff-form button[type="submit"]');
  assert.equal(await handoff.textContent(), '공급자 이관');
  await handoff.click();
  assert.equal((await sent('handoff.models.request')).length, 1);
  assert.match(await page.locator('#board-handoff-model').textContent(), /감지된 모델 확인 중/);
  await post({ type: 'handoff.models', models: [{ id: 'model-worker-run', provider: 'codex' }, { id: 'claude-opus-5-5', provider: 'claude' }, { id: 'gpt-6-luna', provider: 'codex' }] });
  assert.deepEqual(await page.locator('#board-handoff-model option').allTextContents(), ['claude-opus-5-5 · claude', 'gpt-6-luna · codex'], 'The current model is not offered');
  assert.deepEqual(await page.locator('#board-handoff-task option').allTextContents(), ['Running task · 실행 중'], "Only this helper's unfinished loop can move");
  await handoffSend.click();
  assert.equal((await sent('worker.handoff')).length, 0, 'A reason is required');
  await page.locator('#board-handoff-model').selectOption('claude-opus-5-5');
  await page.locator('#board-handoff-reason').fill('공급자 한도 소진');
  await handoffSend.click();
  assert.deepEqual(await sent('worker.handoff'), [{ type: 'worker.handoff', agentId: 'worker-run', loopId: 'loop-flow-run', toModel: 'claude-opus-5-5', reason: '공급자 한도 소진' }]);
  assert.equal(await handoff.textContent(), '이관 중…');
  // A refusal is shown on the helper and keeps the reason; success closes the form and the recorded handoff follows.
  await post({ type: 'worker.result', action: 'worker.handoff', agentId: 'worker-run', error: 'Answer or close the pending decision before a handoff', code: 'decision_pending' });
  assert.match(await detail.locator('.board-worker-notice').textContent(), /실패: Answer or close the pending decision/);
  assert.equal(await page.locator('#board-handoff-reason').inputValue(), '공급자 한도 소진');
  await handoffSend.click();
  await post({ type: 'worker.result', action: 'worker.handoff', agentId: 'worker-run', result: { id: 'handoff-1', toAgentId: 'work-handoff-1' } });
  assert.equal(await detail.locator('.board-handoff-form').count(), 0);
  await post({ type: 'project.tasks', entries: entries.map(entry => entry.id !== 'flow-run' ? entry : { ...entry, handoffs: [{ id: 'handoff-1', taskId: 'task-run',
    fromAgentId: 'worker-run', toAgentId: 'work-handoff-1', fromProvider: 'codex', toProvider: 'claude', fromModel: 'model-worker-run', toModel: 'claude-opus-5-5',
    reason: '공급자 한도 소진', actor: 'human', createdAt: at(0) }] }) });
  assert.match(await detail.locator('.board-handoffs [data-handoff-id="handoff-1"]').textContent(),
    /내보냄.*사용자.*model-worker-run · codex → claude-opus-5-5 · claude.*Running task · worker-run → work-handoff-1.*공급자 한도 소진/);
  // A helper with only ended tasks has nothing to move.
  await openHelper('worker-done', 'run-worker-done');
  assert.equal(await detail.locator('[data-handoff-worker="worker-done"]').isDisabled(), true);
}
module.exports = { checkControlScreens };
