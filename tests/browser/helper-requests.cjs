const assert = require('node:assert/strict');

// A helper's approvals, plans and questions reach 사용자님 in the helper dock (design-main-chat 26.6): the row asks with the
// question state and its answer action, the detail shows the conversation's own approval and plan cards under the state
// line (a nested helper's named), a question is answered in the interview box, every answer goes to the asking run, and a
// notification's action brings its request up. The conversation itself gets no second card.
exports.checkHelperRequests = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const settle = () => page.evaluate(() => new Promise(resolve => setTimeout(resolve, 60)));
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const loop = (id, status) => {
    const run = { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status: status === 'active' ? 'running' : 'completed', workProfile: 'explore',
      startedAt: at(-10), ...(status === 'active' ? { activity: 'Counting files.' } : { finishedAt: at(-2) }) };
    return { loopId: 'loop-' + id, workAgentId: 'helper-' + id, taskMode: 'work', status, parentAgentId: 'main-ask', parentConversationId: 'conversation-ask',
      dispatchedAt: at(-12 + id), updatedAt: run.finishedAt || at(-1),
      workflow: { id: 'flow-' + id, title: 'Count docs ' + id, index: 0, tasks: [{ id: 'task-' + id, title: 'Count docs ' + id, workRunId: run.runId, workStatus: run.status, workRun: run }] } };
  };
  const tool = { id: 'perm-tool1', kind: 'tool', category: 'command', tool: 'Bash', title: 'Count files', command: 'find docs -type f | wc -l',
    choices: ['allow', 'deny', 'always'], disabled: {}, agentId: 'helper-1', runId: 'run-1', provider: 'claude' };
  const plan = { id: 'perm-plan1', kind: 'plan', category: 'plan', title: 'Plan', plan: '## 계획\n\n1. 세기', choices: ['acceptEdits', 'default', 'keepPlanning'],
    disabled: {}, agentId: 'nested-7', runId: 'run-nested', provider: 'codex' };
  const question = { id: 'perm-ask1', kind: 'question', category: 'question', choices: ['answer', 'decline'], agentId: 'helper-1', runId: 'run-1', provider: 'claude',
    questions: [{ id: 'q1', text: '어느 폴더를 셀까요?', options: [{ label: 'docs' }, { label: 'docs/skills' }], multiSelect: false, secret: false }] };
  const flows = [loop(1, 'active'), loop(2, 'completed')];
  // The tool request comes with the loop's work run, the nested helper's plan and the question with the helper's session.
  const list = (requests, nested) => {
    flows[0].workflow.tasks[0].workRun.pendingPermissions = requests.filter(request => request.kind === 'tool');
    return emit({ type: 'agents.list', workflows: flows, workflowsComplete: true, helperNumbers: { 'main-ask': { 'helper-1': 1, 'helper-2': 2 } },
      agents: [{ agentId: 'helper-1', role: 'work', status: 'running', runId: 'run-1', pendingPermissions: [...requests.filter(request => request.kind !== 'tool'), ...nested] }] });
  };
  const row = page.locator('#helper-dock-list [data-helper-key="helper:loop-1"]');
  const cards = page.locator('#helper-dock-detail .helper-requests [data-request-id]');

  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
  await page.reload();
  await page.setViewportSize({ width: 900, height: 900 });
  await emit({ type: 'host.initialize', panelId: 'ask', agentId: 'main-ask', conversationId: 'conversation-ask', role: 'main', runtimeAvailable: true,
    capabilities: { submit: { model: true, taskModes: ['direct'] }, send: { model: true, taskModes: ['direct'] } } });
  await list([], []);
  await row.waitFor();
  assert.equal(await row.locator('.af-state-mark').getAttribute('data-kind'), 'working');

  // The helper asks: its row leads with the question state and the dock counts it.
  await list([tool, question], [plan]);
  await settle();
  assert.equal(await row.locator('.af-state-mark').getAttribute('data-kind'), 'question');
  assert.equal(await row.getAttribute('data-group'), '0');
  assert.match(await page.locator('#helper-dock-counts').textContent(), /질문 1/);
  assert.equal(await page.locator('#timeline .permission-card').count(), 0, 'The conversation gets no second card');
  // The interview box asks the helper's question, named for the helper.
  await page.locator('#interview-dock').waitFor({ state: 'visible' });
  assert.match(await page.locator('#interview-dock').textContent(), /보조자 1의 질문/);
  assert.match(await page.locator('#interview-dock').textContent(), /어느 폴더를 셀까요\?/);

  // The row's answer action opens the detail at its first request.
  await row.hover();
  await page.locator('#helper-dock-list .helper-quick[data-quick="answer"]').click();
  await page.locator('#helper-dock-detail .helper-requests').waitFor();
  // Approval and plan cards first, in the order the host listed them, then the questions.
  assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.requestId)), ['perm-plan1', 'perm-tool1', 'perm-ask1']);
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-request-id]')?.dataset.requestId), 'perm-plan1');
  const planCard = cards.nth(0), toolCard = cards.nth(1);
  assert.match(await toolCard.textContent(), /find docs -type f \| wc -l/);
  assert.deepEqual(await toolCard.locator('.permission-card-actions button').allTextContents(), ['허용', '거부', '이번 세션 동안 항상 허용']);
  assert.equal(await toolCard.locator('.permission-card-agent').count(), 0, 'The helper\'s own request needs no name in its detail');
  assert.equal(await planCard.locator('.permission-card-agent').textContent(), 'nested-7', 'A nested helper\'s plan names the helper that asked');
  assert.equal(await planCard.locator('.permission-card-plan h2').textContent(), '계획');
  if (process.env.AF_HELPER_REQUESTS_SHOT) await page.screenshot({ path: process.env.AF_HELPER_REQUESTS_SHOT });

  // An approval goes to the helper's run and locks the card; a failed delivery opens it again.
  await toolCard.getByRole('button', { name: '허용', exact: true }).click();
  assert.deepEqual((await sent('permission.respond')).at(-1), { type: 'permission.respond', agentId: 'helper-1', runId: 'run-1', requestId: 'perm-tool1', decision: 'allow' });
  await settle();
  assert.equal(await cards.nth(1).getByRole('button', { name: '허용', exact: true }).isDisabled(), true);
  await emit({ type: 'permission.failed', requestId: 'perm-tool1', text: 'closed' });
  await settle();
  assert.equal(await cards.nth(1).getByRole('button', { name: '허용', exact: true }).isDisabled(), false);
  await cards.nth(1).getByRole('button', { name: '거부', exact: true }).click();
  assert.equal((await sent('permission.respond')).at(-1).decision, 'deny');

  // The nested helper's plan is answered to its own run.
  await cards.nth(0).getByRole('button', { name: '편집 자동 허용으로 진행' }).click();
  assert.deepEqual((await sent('permission.respond')).at(-1), { type: 'permission.respond', agentId: 'nested-7', runId: 'run-nested', requestId: 'perm-plan1', decision: 'acceptEdits' });

  // The question card leads to the interview box, whose choice answers the helper's run.
  await cards.nth(2).getByRole('button', { name: '답하기' }).click();
  assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('#interview-dock'))), true);
  await page.locator('#interview-dock .interview-dock-option').first().click();
  assert.deepEqual((await sent('permission.respond')).at(-1), { type: 'permission.respond', agentId: 'helper-1', runId: 'run-1', requestId: 'perm-ask1',
    decision: 'answer', answers: { q1: ['docs'] } });

  // The plugin decided the approval and the question; the plan still waits.
  await list([], [plan]);
  await settle();
  assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.requestId)), ['perm-plan1']);
  // A notification's action brings that request up.
  await page.locator('#helper-dock-back').click();
  await emit({ type: 'helper.reveal', agentId: 'helper-1', loopId: 'loop-1', requestId: 'perm-plan1' });
  await settle();
  assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-request-id]')?.dataset.requestId), 'perm-plan1');

  // Nothing waits any more: the row goes back to work and the detail drops its requests.
  await list([], []);
  await settle();
  assert.equal(await cards.count(), 0);
  assert.equal(await row.locator('.af-state-mark').getAttribute('data-kind'), 'working');
  console.log('Helper requests passed');
};
