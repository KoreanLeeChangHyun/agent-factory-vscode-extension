const assert = require('node:assert/strict');

exports.checkManagedState = async function (page) {
  // Frames are counted once the chat has handled the message: its timeline draws on the next frame, so counting from the
  // post raced that draw whenever the message was handled after the first frame.
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const card = id => page.locator(`[data-id="${id}"] .managed-agent-card`);
  // A helper the owner started with loop.py stays where it started as one line; its report is in the helper dock above the
  // composer (Human 2026-12-05; before it the Orca column of 2026-12-04, which replaced the open box of 2026-11-12). exec.py
  // runs keep their cards.
  const helper = id => page.locator(`[data-id="${id}"] .helper-row`);
  const detail = page.locator('#helper-dock-detail');
  const show = async id => { await helper(id).locator('.helper-head').click(); return detail; };
  const loop = (id, status = 'active') => ({ loopId: 'loop-' + id, workAgentId: 'worker-' + id, taskMode: 'work', status, parentAgentId: 'main-test',
    dispatchedAt: '2026-11-10T10:0' + id + ':00Z', workflow: { id: 'flow-' + id, title: '작업 ' + id + ' 상태 수정', index: 0, tasks: [
      { id: 'task-' + id, title: '수정 ' + id, workRunId: 'run-' + id, workStatus: 'completed', verificationStatus: 'pending', workProfile: id === 2 ? 'explore' : 'workLight' }
    ] } });
  const agents = [1, 2, 3].map(id => ({ agentId: 'worker-' + id, role: 'work', runId: 'run-' + id, status: 'completed' }));
  await emit({ type: 'chat.init', agentId: 'main-test', role: 'main', runtimeAvailable: true });
  await emit({ type: 'agents.list', agents, workflows: [], workflowsComplete: true });
  for (const id of [1, 2, 3]) {
    await emit({ type: 'run.activity', id: 'loop-card-' + id, category: 'command', phase: 'completed',
      text: `python3 skills/agent/scripts/loop.py start --work-agent worker-${id} --task-mode work`,
      output: JSON.stringify(loop(id)) });
    assert.equal(await helper('loop-card-' + id).locator('.act-target-tail').textContent(), loop(id).workflow.title);
    assert.equal(await helper('loop-card-' + id).getAttribute('data-status'), 'active', 'A completed performer does not complete its workflow');
    assert.equal(await page.locator(`[data-id="loop-card-${id}"] .managed-agent-card`).count(), 0, 'A helper is its own box, not the managed card');
    assert.equal(await helper('loop-card-' + id).evaluate(row => row.classList.contains('helper-line')), true);
  }
  const first = helper('loop-card-1');
  // The host numbers each owner's helpers; without a session number the line says 보조자 1.
  const workflows = [loop(1, 'completed'), loop(2, 'failed'), loop(3, 'needs-human-decision')];
  workflows[1].terminalReason = { message: '검사 실패로 중단되었습니다.' };
  workflows[2].pendingDecision = { question: '어느 파일을 고칠까요?' };
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true, helperNumbers: { 'main-test': { 'worker-1': 1, 'worker-2': 2, 'worker-3': 3 } } });
  for (const [id, status] of [[1, 'completed'], [2, 'failed'], [3, 'needs-human-decision']]) {
    assert.equal(await helper('loop-card-' + id).getAttribute('data-status'), status);
  }
  assert.equal(await first.locator('.act-verb').textContent(), 'Helper 1 · Fix');
  assert.equal(await helper('loop-card-2').locator('.act-verb').textContent(), 'Helper 2 · Explore');
  assert.equal(await first.locator(':scope > .act-row').getAttribute('aria-expanded'), null, 'The line does not fold');
  assert.equal(await first.locator('.af-state-mark').getAttribute('aria-label'), 'Completed');
  // The dock lists a question first, then a failure, then the rest (Orca pattern 1); the list shows until one is chosen.
  assert.deepEqual(await page.locator('#helper-dock-list .af-list-row').evaluateAll(rows => rows.map(row => row.dataset.helperKey)),
    ['helper:loop-3', 'helper:loop-2', 'helper:loop-1']);
  assert.equal(await detail.isHidden(), true);
  // A question or failure is the detail's report; pressing a line opens its helper in the dock.
  assert.equal((await (await show('loop-card-3')).locator('.helper-result.helper-question').textContent()).trim(), '어느 파일을 고칠까요?');
  assert.match(await (await show('loop-card-2')).locator('.helper-result.helper-failure').textContent(), /검사 실패로 중단되었습니다/);
  assert.equal(await page.locator('#helper-dock-list .af-list-row[aria-selected="true"]').getAttribute('data-helper-key'), 'helper:loop-2');
  await show('loop-card-1');
  assert.equal(await detail.locator('.helper-detail-panel').getAttribute('data-helper-agent'), 'worker-1');
  assert.match(await detail.locator('.helper-detail-label').textContent(), /Completed/);
  await detail.getByRole('button', { name: 'View logs', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'control.logs.open', agentId: 'worker-1', runId: 'run-1' });
  await detail.getByRole('button', { name: 'Request', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'project.task.open', workflowId: 'flow-1', taskId: 'task-1', target: 'request', agentId: 'worker-1', runId: 'run-1' });
  // An ended helper links its report file too.
  await detail.getByRole('button', { name: 'Full report', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'project.task.open', workflowId: 'flow-1', taskId: 'task-1', target: 'result', agentId: 'worker-1', runId: 'run-1' });
  // New work in a reused performer does not overwrite the old loop's title or state.
  await emit({ type: 'agents.list', agents: [{ ...agents[0], runId: 'new-run', status: 'running', taskBinding: { title: 'New assignment' } }],
    workflows: [...workflows, { ...loop(1), loopId: 'new-loop', workflow: { ...loop(1).workflow, title: 'New assignment' } }], workflowsComplete: true });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('.act-target-tail').textContent(), loop(1).workflow.title);
  // Titles are plain text, including hostile-looking saved text, and can update independently.
  const title = '<img src=x onerror=alert(1)> ' + '긴 작업명 '.repeat(16);
  // The whole title is kept; the line ends it with an ellipsis and the tip and the detail show it whole (single-uiux D).
  const excerpt = title;
  workflows[0] = { ...workflows[0], workflow: { ...workflows[0].workflow, title } };
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true });
  assert.equal(await first.locator('.act-target-tail').textContent(), excerpt);
  assert.match(await first.locator(':scope > .act-row').getAttribute('title'), new RegExp('^Helper 1 · Fix · ' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(await first.locator('img').count(), 0);
  for (const width of [360, 795]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await first.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'A long title fits the helper line');
  }
  // Saved command output and current runtime snapshots still resolve after webview reload.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('.act-target-tail').textContent(), excerpt);
  // Subsequent status commands without a title retain the accepted title.
  await emit({ type: 'run.activity', id: 'loop-status-1', category: 'command', phase: 'completed',
    text: 'python3 skills/agent/scripts/loop.py status --work-agent worker-1 --loop-id loop-1',
    output: JSON.stringify({ workAgentId: 'worker-1', loopId: 'loop-1', status: 'completed' }) });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('.act-target-tail').textContent(), excerpt);
  await emit({ type: 'agents.list', agents: [], workflows: [], workflowsComplete: true });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('.act-target-tail').textContent(), loop(1).workflow.title, 'The captured title survives a title-less status command');
  // Direct runs still use exact run state, preserve unknown acceptance and resist session reuse.
  const direct = card('direct-card');
  const command = 'python3 skills/agent/scripts/exec.py submit --agent direct-worker --role work';
  await emit({ type: 'run.activity', id: 'direct-card', category: 'command', phase: 'completed', text: command,
    output: JSON.stringify({ agentId: 'direct-worker', runId: 'direct-run' }) });
  assert.equal(await direct.getAttribute('data-status'), 'unknown');
  assert.equal(await direct.locator('.managed-agent-progress').textContent(), 'Request acceptance unconfirmed');
  const directAgent = { agentId: 'direct-worker', runId: 'direct-run', role: 'work', status: 'running', taskBinding: { title: '직접 실행 상태 수정' } };
  await emit({ type: 'agents.list', agents: [directAgent] });
  assert.equal(await direct.getAttribute('data-status'), 'running');
  assert.equal(await direct.locator('strong').textContent(), '직접 실행 상태 수정');
  await emit({ type: 'run.activity', id: 'direct-result', category: 'command', phase: 'completed',
    text: 'python3 skills/agent/scripts/exec.py result --agent direct-worker --run-id direct-run',
    output: JSON.stringify({ run: { ...directAgent, status: 'completed' } }) });
  await emit({ type: 'agents.list', agents: [{ ...directAgent, runId: 'next-direct-run', taskBinding: { title: '다음 작업' } }] });
  assert.equal(await direct.getAttribute('data-status'), 'completed');
  assert.equal(await direct.locator('strong').textContent(), '직접 실행 상태 수정');
  await emit({ type: 'run.activity', id: 'pending-card', category: 'command', phase: 'started', text: command });
  assert.equal(await card('pending-card').getAttribute('data-status'), 'unknown');
  await emit({ type: 'run.activity', id: 'pending-card', category: 'command', phase: 'failed', text: command, output: 'Submission failed' });
  assert.equal(await card('pending-card').getAttribute('data-status'), 'failed');
  // An owner may start several helpers in one shell command whose IDs the shell builds (observed 2026-11-10, A03): the
  // loops' recorded parent run puts each helper on that command, which then shows the helpers instead of the raw command.
  const batch = id => ({ loopId: 'loop-batch-' + id, workAgentId: 'batch-helper-' + id, taskMode: 'work', status: 'active', parentAgentId: 'main-test', parentRunId: 'run-20261110T192826541537Z-owner',
    dispatchedAt: '2026-11-10T19:28:4' + (id === 'a' ? 1 : 2) + 'Z', workflow: { id: 'flow-batch-' + id, title: '읽기 ' + id, index: 0, tasks: [{ id: 'task', title: '읽기 ' + id, workProfile: 'explore' }] } });
  await emit({ type: 'chat.started', id: 'helper-query', text: '보조자 둘을 불러 읽어 오세요', attachments: [], submission: { taskMode: 'direct' } });
  await emit({ type: 'run.activity', id: 'run-20261110T192826541537Z-owner:item_7', category: 'command', phase: 'completed',
    text: 'D=$(mktemp -d)\nfor x in a b; do\npython3 plugin/scripts/loop.py start --work-agent batch-helper-$x --request-file $D/$x.md &\ndone; wait; cat $D/a.out $D/b.out',
    output: '{"workAgentId": "batch-helper-a"}\n{"workAgentId": "batch-helper-b"}' });
  await emit({ type: 'agents.list', agents: [], workflows: [batch('b'), batch('a')], workflowsComplete: true, helperNumbers: { 'main-test': { 'batch-helper-a': 5, 'batch-helper-b': 6 } } });
  const batchLines = page.locator('[data-id="run-20261110T192826541537Z-owner:item_7"] .helper-row');
  assert.deepEqual(await batchLines.locator('.act-verb').allTextContents(), ['Helper 5 · Explore', 'Helper 6 · Explore']);
  assert.deepEqual(await batchLines.locator('.act-target-tail').allTextContents(), ['읽기 a', '읽기 b']);
  assert.equal(await page.locator('[data-id="run-20261110T192826541537Z-owner:item_7"] .act-row-wrap:not(.helper-row)').count(), 0, 'The raw command gives way to its helpers');
  // The work tab's helper count opens that helper in the helper dock.
  await emit({ type: 'requests.reveal', chatId: 'chat', messageId: 'helper-query', runIds: [], helper: 'batch-helper-b' });
  const dockRow = loopId => page.locator(`#helper-dock-list .af-list-row[data-helper-key="helper:${loopId}"]`);
  assert.equal(await dockRow('loop-batch-b').getAttribute('aria-selected'), 'true');
  assert.equal(await dockRow('loop-batch-a').getAttribute('aria-selected'), 'false', 'Only the chosen helper is shown');
  assert.equal(await detail.locator('.helper-detail-panel').getAttribute('data-helper-agent'), 'batch-helper-b');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'helper-dock-detail');
  // A helper's detail: running time ticks, the result is its report, and a failure's reason replaces it.
  const work = { agentId: 'worker-rich', runId: 'work-rich', role: 'work', status: 'running', workProfile: 'explore', provider: 'codex', model: 'recorded-model',
    startedAt: new Date(Date.now() - 5000).toISOString(), activity: 'Reading the card tests.' };
  const rich = { loopId: 'loop-rich', workAgentId: work.agentId, taskMode: 'work', status: 'active', phase: 'work-running', parentAgentId: 'main-test',
    workflow: { id: 'workflow-rich', title: '보조자 줄 정보 보강', index: 0, tasks: [
      { id: 'rich-task', title: '보조자 줄 정보 보강', description: 'Show the helper line.', workRunId: work.runId, workStatus: 'running', workRun: work, workProfile: 'explore' }
    ] } };
  await emit({ type: 'run.activity', id: 'rich-card', category: 'command', phase: 'completed', text: 'python3 skills/agent/scripts/loop.py start --work-agent worker-rich', output: JSON.stringify(rich) });
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true, helperNumbers: { 'main-test': { 'worker-rich': 4 } } });
  const richLine = helper('rich-card');
  assert.equal(await richLine.locator('.act-verb').textContent(), 'Helper 4 · Explore');
  await show('rich-card');
  // What it does now is said once, without a "now:" prefix (single-uiux #9).
  assert.equal(await detail.locator('.helper-result').textContent(), 'Reading the card tests.');
  assert.equal(await richLine.locator('.af-state-mark[data-kind="working"] .af-spinner').count(), 1);
  // One time rule with the rows (helper screen E): how long so far while it works, when it ended once it ends.
  const before = await detail.locator('.helper-detail-time').textContent();
  await page.waitForFunction(previous => document.querySelector('#helper-dock-detail .helper-detail-time')?.textContent !== previous, before);
  work.status = 'completed'; work.finishedAt = new Date().toISOString(); rich.status = 'completed'; rich.phase = 'ended';
  work.card = { result: { availability: 'recorded', summary: '**결과:** 보조자 줄을 확인했습니다.' } };
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  assert.equal(await detail.locator('.helper-detail-time').getAttribute('data-duration-start'), null, 'An ended helper shows no running time');
  assert.match(await detail.locator('.helper-detail-time').getAttribute('title'), /^Ended .+\nTook /);
  assert.equal(await richLine.locator('.af-spinner').count(), 0);
  assert.equal(await detail.locator('.helper-result strong').textContent(), '결과:', 'The report is the rendered result, shown without opening anything');
  assert.equal(await detail.locator('details').count(), 0, 'Nothing folds inside the detail');
  rich.status = 'runtime-error'; rich.terminalReason = { message: 'managed child did not complete' }; work.card = undefined;
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  assert.equal(await richLine.getAttribute('data-phase'), 'failed');
  assert.equal(await detail.locator('.helper-result.helper-failure').textContent(), 'The helper did not complete the task.');
  for (const width of [360, 795]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await richLine.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'The helper line fits narrow chats');
  }
  if (process.env.AF_MANAGED_INFO_SCREENSHOT) await richLine.screenshot({ path: process.env.AF_MANAGED_INFO_SCREENSHOT });
  // The Korean screen names the helper's kind and keeps the same line.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true, helperNumbers: { 'main-test': { 'worker-rich': 4 } } });
  assert.equal(await richLine.locator('.act-verb').textContent(), '보조자 4 · 탐색');
  // A reopened chat starts at the dock's list; pressing the line opens the helper again.
  await show('rich-card');
  assert.equal(await detail.locator('.helper-result.helper-failure').textContent(), '보조자가 작업을 완료하지 못했습니다.');
  const filterAgents = [
    { agentId: 'filter-running', role: 'work', status: 'running' },
    { agentId: 'filter-decision', role: 'work', status: 'needs-human-decision' },
    { agentId: 'filter-failed', role: 'verification', status: 'failed' },
    { agentId: 'filter-completed', role: 'work', status: 'completed' }
  ];
  await emit({ type: 'host.initialize', role: 'main', runtimeAvailable: true, performerStatusItems: ['agents'],
    capabilities: { submit: { taskModes: ['direct'] }, send: { taskModes: ['direct'] } } });
  await emit({ type: 'agents.list', agents: filterAgents, workflows: [], workflowsComplete: true });
  assert.match(await page.locator('[data-item-id="agents"]').innerText(), /결정 대기 1.*실패 1/);
  await page.locator('[data-item-id="agents"]').click();
  assert.equal(await page.locator('#agents-list .agent-item').count(), 1);
  assert.match(await page.locator('#agents-list .agent-item').getAttribute('title'), /filter-decision/);
  const filters = page.locator('#agents-menu .chat-list-filters');
  assert.match(await filters.innerText(), /전체 4/);
  await filters.getByRole('button', { name: '실패 1', exact: true }).click();
  assert.equal(await page.locator('#agents-list .agent-item').count(), 1);
  assert.match(await page.locator('#agents-list .agent-item').getAttribute('title'), /filter-failed/);
  await filters.getByRole('button', { name: '결정 대기·실패 2', exact: true }).click();
  assert.equal(await page.locator('#agents-list .agent-item').count(), 2);
  for (const size of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(size);
    const bounds = await filters.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= size.width && bounds.y + bounds.height <= size.height);
  }
  if (process.env.AF_CHAT_AGENTS_SCREENSHOT) await page.screenshot({ path: process.env.AF_CHAT_AGENTS_SCREENSHOT });
  await emit({ type: 'agents.list', agents: filterAgents.map(agent => ({ ...agent, status: 'completed' })), workflows: [], workflowsComplete: true });
  assert.equal(await page.locator('#agents-list .agent-item').count(), 0);
  assert.match(await page.locator('#agents-list').innerText(), /보조자 없음/);
  await filters.getByRole('button', { name: '전체 4', exact: true }).click();
  assert.equal(await page.locator('#agents-list .agent-item').count(), 4);
  await page.locator('#agents-list .agent-item').first().click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'agent.open', agentId: 'filter-running' });
  console.log('Managed cards and performer attention filter passed');
};
