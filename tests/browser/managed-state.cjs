const assert = require('node:assert/strict');

exports.checkManagedState = async function (page) {
  // Frames are counted once the chat has handled the message: its timeline draws on the next frame, so counting from the
  // post raced that draw whenever the message was handled after the first frame.
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const card = id => page.locator(`[data-id="${id}"] .managed-agent-card`);
  const loop = (id, status = 'active') => ({ loopId: 'loop-' + id, workAgentId: 'worker-' + id, taskMode: 'work', status,
    workflow: { id: 'flow-' + id, title: '작업 ' + id + ' 상태 수정', index: 0, tasks: [
      { id: 'task-' + id, title: '수정 ' + id, workRunId: 'run-' + id, workStatus: 'completed', verificationStatus: 'pending' }
    ] } });
  const agents = [1, 2, 3].map(id => ({ agentId: 'worker-' + id, role: 'work', runId: 'run-' + id, status: 'completed' }));
  await emit({ type: 'chat.init', agentId: 'main-test', role: 'main', runtimeAvailable: true });
  await emit({ type: 'agents.list', agents, workflows: [], workflowsComplete: true });
  for (const id of [1, 2, 3]) {
    await emit({ type: 'run.activity', id: 'loop-card-' + id, category: 'command', phase: 'completed',
      text: `python3 skills/agent/scripts/loop.py start --work-agent worker-${id} --task-mode work`,
      output: JSON.stringify(loop(id)) });
    assert.equal(await card('loop-card-' + id).locator('strong').textContent(), loop(id).workflow.title);
    assert.equal(await card('loop-card-' + id).getAttribute('data-status'), 'active', 'A completed performer does not complete its workflow');
  }
  const first = card('loop-card-1');
  await first.locator('.managed-agent-details > summary').click();
  // Only workflows change: unchanged child metadata must not leave the cached card active.
  const workflows = [loop(1, 'completed'), loop(2, 'failed'), loop(3, 'needs-human-decision')];
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true });
  for (const [id, status] of [[1, 'completed'], [2, 'failed'], [3, 'needs-human-decision']]) {
    assert.equal(await card('loop-card-' + id).getAttribute('data-status'), status);
  }
  assert.equal(await first.locator('.managed-agent-details').getAttribute('open'), '', 'Refresh preserves command disclosure when evidence appears');
  assert.match(await first.locator('.managed-agent-status').textContent(), /Completed/);
  await first.getByRole('button', { name: 'Open chat', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'agent.open', agentId: 'worker-1' });
  // New work in a reused performer does not overwrite the old loop's title or state.
  await emit({ type: 'agents.list', agents: [{ ...agents[0], runId: 'new-run', status: 'running', taskBinding: { title: 'New assignment' } }],
    workflows: [...workflows, { ...loop(1), loopId: 'new-loop', workflow: { ...loop(1).workflow, title: 'New assignment' } }], workflowsComplete: true });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('strong').textContent(), loop(1).workflow.title);
  // Titles are plain text, including hostile-looking saved text, and can update independently.
  const title = '<img src=x onerror=alert(1)> ' + '긴 작업명 '.repeat(16);
  workflows[0] = { ...workflows[0], workflow: { ...workflows[0].workflow, title } };
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true });
  assert.equal(await first.locator('.managed-agent-heading > strong').textContent(), Array.from(title.trim()).slice(0, 48).join('').trimEnd() + '…');
  assert.equal(await first.locator('.managed-agent-heading > strong').getAttribute('title'), title);
  assert.equal(await first.locator('strong img').count(), 0);
  for (const width of [360, 795]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await first.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'Long title fits the card');
  }
  // Saved command output and current runtime snapshots still resolve after webview reload.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('.managed-agent-heading > strong').textContent(), Array.from(title.trim()).slice(0, 48).join('').trimEnd() + '…');
  assert.equal(await first.locator('.managed-agent-heading > strong').getAttribute('title'), title);
  // Subsequent status commands without a title retain the accepted title.
  await emit({ type: 'run.activity', id: 'loop-status-1', category: 'command', phase: 'completed',
    text: 'python3 skills/agent/scripts/loop.py status --work-agent worker-1 --loop-id loop-1',
    output: JSON.stringify({ workAgentId: 'worker-1', loopId: 'loop-1', status: 'completed' }) });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('.managed-agent-heading > strong').textContent(), Array.from(title.trim()).slice(0, 48).join('').trimEnd() + '…');
  assert.equal(await first.locator('.managed-agent-heading > strong').getAttribute('title'), title);
  await emit({ type: 'agents.list', agents: [], workflows: [], workflowsComplete: true });
  assert.equal(await first.getAttribute('data-status'), 'completed');
  assert.equal(await first.locator('strong').textContent(), loop(1).workflow.title, 'The captured title survives a title-less status command');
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
  const work = { agentId: 'worker-rich', runId: 'work-rich', role: 'work', status: 'completed', workProfile: 'work', provider: 'codex', model: 'recorded-model',
    startedAt: '2026-10-15T10:00:00Z', finishedAt: '2026-10-15T10:02:00Z', updatedAt: '2026-10-15T10:02:01Z', activity: 'Finished the card regression checks.',
    card: { result: { availability: 'recorded', summary: 'Cards now display exact task metadata.' }, receipt: { outcome: 'completed', checksRun: true, checks: '12 regression checks passed', changedPaths: ['static/js/chat/activities.js'] } } };
  const verifier = { agentId: 'verifier-rich', runId: 'verify-rich', role: 'verification', status: 'completed', model: 'verifier-model',
    card: { verification: { decision: 'pass', verifiedWorkRunId: 'work-rich', findings: [] } } };
  const rich = { loopId: 'loop-rich', workAgentId: work.agentId, verificationAgentId: verifier.agentId, taskMode: 'work-verification', status: 'completed', phase: 'ended',
    terminalReason: { message: 'All submitted tasks completed' }, workflow: { id: 'workflow-rich', title: '작업 카드 정보 보강', index: 1, tasks: [
      { id: 'rich-task', title: '작업 카드 정보 보강', description: 'Show the recorded goal, performer, timing and results.\nPreserve evidence without guessing.', completionCriteria: 'Exact run evidence and no false verification pass.', allocation: { domain: '확장 UI' },
        workRunId: work.runId, workStatus: 'completed', workRun: work, verificationRunId: verifier.runId, verificationStatus: 'completed', verificationRun: verifier }
    ] } };
  await emit({ type: 'run.activity', id: 'rich-card', category: 'command', phase: 'completed', text: 'python3 skills/agent/scripts/loop.py start --work-agent worker-rich', output: JSON.stringify(rich) });
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  const richCard = card('rich-card');
  assert.match(await richCard.innerText(), /recorded-model/);
  assert.doesNotMatch(await richCard.innerText(), /확장 UI|Finished the card regression checks|All submitted tasks completed/);
  assert.equal(await richCard.locator('.managed-agent-evidence').getAttribute('open'), null);
  assert.match(await richCard.innerText(), /Cards now display exact task metadata/);
  assert.equal(await richCard.locator('.managed-agent-duration').textContent(), '2m');
  await richCard.getByRole('button', { name: 'View logs', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'control.logs.open', agentId: 'worker-rich', runId: 'work-rich' });
  await richCard.locator('.managed-agent-evidence > summary').click();
  assert.match(await richCard.innerText(), /확장 UI|Finished the card regression checks/);
  assert.match(await richCard.innerText(), /Pass \(recorded\)/);
  assert.match(await richCard.innerText(), /12 regression checks passed/);
  // The task's domain label: the shared resolver names it from the project list and changing it moves the worker.
  await emit({ type: 'project.domains', domains: { revision: 7, assignments: { 'worker-rich': { domainId: 'domain-aaaaaaaaaaaa' } }, domains: [
    { id: 'domain-aaaaaaaaaaaa', name: 'Extension surfaces', aliases: ['확장 UI'] }, { id: 'domain-bbbbbbbbbbbb', name: '플러그인 런타임', aliases: [], proposed: true },
    { id: 'domain-cccccccccccc', name: '옛 영역', aliases: [], archived: { actor: 'human' } }] } });
  const chip = richCard.locator('select.domain-label-chip');
  assert.equal(await chip.inputValue(), 'domain-aaaaaaaaaaaa');
  assert.deepEqual(await chip.locator('option').allTextContents(), ['Extension surfaces', '플러그인 런타임 · Proposed', 'New domain…'], 'archived domains are not offered');
  assert.match(await chip.getAttribute('title'), /확장 UI/, 'the recorded name stays visible on the label');
  await chip.selectOption('domain-bbbbbbbbbbbb');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'domain.assign', agentId: 'worker-rich', domainId: 'domain-bbbbbbbbbbbb', revision: 7 });
  await emit({ type: 'project.domains', domainId: 'domain-bbbbbbbbbbbb', domains: { revision: 7, assignments: { 'worker-rich': { domainId: 'domain-aaaaaaaaaaaa' } }, domains: [
    { id: 'domain-aaaaaaaaaaaa', name: 'Extension surfaces', aliases: ['확장 UI'] }] } });
  await richCard.locator('select.domain-label-chip').selectOption('new');
  const newName = richCard.locator('.domain-label-input');
  await newName.fill('릴리스'); await newName.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'domain.create', name: '릴리스', revision: 7 });
  await emit({ type: 'project.domains', domainId: 'new', domains: { revision: 8, assignments: { 'worker-rich': { domainId: 'domain-aaaaaaaaaaaa' } }, domains: [
    { id: 'domain-aaaaaaaaaaaa', name: 'Extension surfaces', aliases: ['확장 UI'] }, { id: 'domain-dddddddddddd', name: '릴리스', aliases: [] }] } });
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'domain.assign', agentId: 'worker-rich', domainId: 'domain-dddddddddddd', revision: 8 }, 'a domain created from the label is attached to the worker');
  assert.match(await richCard.innerText(), /Exact run evidence and no false verification pass/);
  // Message 6c7de5cf: the opened task shows its work request and work report as cards; the request opens from its card.
  assert.deepEqual(await richCard.locator('.managed-agent-evidence .work-doc-card .work-doc-kind').allInnerTexts(), ['Work request', 'Work report']);
  assert.equal(await richCard.getByRole('button', { name: 'Expert · Delivered request', exact: true }).count(), 0, 'the card replaces the separate link');
  await richCard.locator('.work-doc-card[data-kind="request"] .work-doc-open').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'project.task.open', workflowId: 'workflow-rich', taskId: 'rich-task', target: 'request', agentId: 'worker-rich', runId: 'work-rich' });
  verifier.card.verification.verifiedWorkRunId = 'another-work-run';
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  assert.doesNotMatch(await richCard.innerText(), /Pass \(recorded\)/);
  assert.match(await richCard.innerText(), /No matching verification verdict/);
  // A running exact run uses the existing duration ticker and stops after the recorded finish.
  work.status = 'running'; work.startedAt = new Date(Date.now() - 5000).toISOString(); delete work.finishedAt; delete work.card;
  rich.status = 'active'; rich.phase = 'work-running';
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  const before = await richCard.locator('.managed-agent-duration').textContent();
  await page.waitForFunction(previous => document.querySelector('[data-id="rich-card"] .managed-agent-duration')?.textContent !== previous, before);
  work.status = 'completed'; work.finishedAt = new Date().toISOString(); rich.status = 'completed'; rich.phase = 'ended';
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  assert.ok(await richCard.locator('.managed-agent-duration').getAttribute('data-duration-end'));
  for (const width of [360, 795]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await richCard.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'Information and evidence fit narrow cards');
  }
  work.card = { result: { availability: 'recorded', summary: '작업명·상태·검증 근거를 실행별로 표시합니다.' }, receipt: { outcome: 'completed', checksRun: true, checks: '회귀 검사 12개 통과' } };
  work.activity = '카드 회귀 검사를 완료했습니다.';
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  if (await richCard.locator('.managed-agent-evidence').getAttribute('open') === null) await richCard.locator('.managed-agent-evidence > summary').click();
  assert.match(await richCard.innerText(), /담당 수행자/);
  assert.match(await richCard.innerText(), /검증 판정 미확인/);
  assert.match(await richCard.innerText(), /회귀 검사 12개 통과/);
  assert.doesNotMatch(await richCard.innerText(), /card\.(goal|verification|result)/);
  // Reproduce the reported long title + Markdown brief + verbose activity card.
  rich.workflow.title = '지휘자–수행자 구조가 사용자님과 합의된 내용대로 구현됐는지 실제 코드와 관련 테스트를 대조하여 시험하고, 충족·불충족·미확인을 근거로 보고하십시오.';
  rich.workflow.tasks[0].description = '# Goal\n\n**지휘자–수행자 구조**를 확인합니다.\n\n[근거](https://example.com)와 `코드`를 보존합니다.';
  work.card.result.summary = '**구현은 확인했습니다.** 다만 **전체 판정은 아직 확정할 수 없습니다.**';
  work.activity = '자체 검사를 다시 실행하여 통과를 확인했습니다. '.repeat(12);
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  await richCard.locator('.managed-agent-evidence > summary').click();
  assert.equal(await richCard.locator('.managed-agent-evidence').getAttribute('open'), null);
  assert.doesNotMatch(await richCard.innerText(), /# Goal|\*\*|All submitted tasks completed|종료·중단 사유|최근 활동|수행 목표/);
  assert.match(await richCard.innerText(), /전체 판정은 아직 확정할 수 없습니다/);
  assert.ok(Array.from(await richCard.locator('.managed-agent-heading > strong').textContent()).length <= 49);
  for (const width of [360, 795]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await richCard.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    const height = await richCard.evaluate(node => node.getBoundingClientRect().height);
    assert.ok(height < (width === 360 ? 390 : 310), `Collapsed card should stay compact: ${width}px / ${height}px`);
  }
  if (process.env.AF_MANAGED_INFO_SCREENSHOT) await richCard.screenshot({ path: process.env.AF_MANAGED_INFO_SCREENSHOT });
  await richCard.locator('.managed-agent-evidence > summary').focus();
  await page.keyboard.press('Enter');
  assert.equal(await richCard.locator('.managed-agent-evidence').getAttribute('open'), '');
  assert.equal(await richCard.locator('.managed-agent-evidence .work-doc-card[data-kind="request"] .work-doc-heading').first().textContent(), '수행 목표');
  // The activity row keeps line breaks (pre-wrap); the card's rendered Markdown must not show them as blank lines.
  assert.equal(await richCard.locator('.managed-agent-evidence .work-doc-body').first().evaluate(node => getComputedStyle(node).whiteSpace), 'normal');
  assert.match(await richCard.locator('.managed-agent-evidence').innerText(), /지휘자–수행자 구조|자체 검사를 다시 실행/);
  assert.doesNotMatch(await richCard.locator('.managed-agent-evidence').innerText(), /\*\*|# Goal|All submitted tasks completed/);
  assert.equal(await richCard.locator('.managed-agent-heading > strong').getAttribute('title'), rich.workflow.title);
  rich.status = 'failed'; rich.terminalReason.message = '검사 실패로 중단되었습니다.';
  await emit({ type: 'agents.list', agents: [], workflows: [rich], workflowsComplete: true });
  assert.match(await richCard.locator(':scope > .managed-agent-facts').innerText(), /검사 실패로 중단되었습니다/);
  // A successful acknowledgement must not read as task completion after a runtime failure.
  rich.status = 'runtime-error'; rich.taskMode = 'work';
  rich.terminalReason.message = 'managed child did not complete';
  rich.workflow.title = '기존 유휴 수행자 세션에 이번 요청을 배정하여 수신 및 응답 반환으로 분배 테스트를 수행해 주세요.';
  work.status = 'failed'; work.workProfile = 'workLight'; work.model = 'gpt-6-luna';
  work.card.result.summary = '요청을 수신했고 확인 문구 DISTRIBUTE-test를 반환했습니다. Agent ID: call-test. Run ID: run-test. 프로젝트 변경은 없습니다 (changedPaths: []).';
  work.card.receipt.changedPaths = [];
  delete rich.workflow.tasks[0].verificationRunId;
  delete rich.workflow.tasks[0].verificationRun;
  await emit({ type: 'agents.list', agents: [work], workflows: [rich], workflowsComplete: true });
  await richCard.locator('.managed-agent-evidence > summary').click();
  assert.equal(await richCard.locator('.managed-agent-evidence').getAttribute('open'), null);
  assert.match(await richCard.innerText(), /수행자가 작업을 완료하지 못했습니다/);
  assert.match(await richCard.innerText(), /변경 파일 없음으로 보고됨/);
  assert.match(await richCard.innerText(), /요청되지 않음/);
  assert.doesNotMatch(await richCard.innerText(), /DISTRIBUTE-test|call-test|run-test|changedPaths|managed child|작업 요청 접수됨/);
  assert.equal(await richCard.locator(':scope > .managed-agent-facts dt').first().textContent(), '실패 이유');
  const inspect = richCard.locator('.managed-agent-actions button').first();
  assert.equal(await inspect.textContent(), '오류 로그 확인');
  assert.equal(await inspect.evaluate(node => {
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--af-primary-background)'; node.append(probe);
    const matches = getComputedStyle(node).backgroundColor === getComputedStyle(probe).backgroundColor;
    probe.remove(); return matches;
  }), true, 'Failure action uses the shared primary button theme');
  await inspect.focus(); await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'control.logs.open', agentId: 'worker-rich', runId: 'work-rich' });
  for (const width of [360, 725, 795]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await richCard.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    // Both boxes come from one layout: the timeline may scroll between two separate reads.
    const boxes = await richCard.evaluate(node => [node.querySelector('.managed-agent-heading'), node.querySelector('.managed-agent-actions')].map(item => item.getBoundingClientRect().toJSON()));
    assert.ok(boxes[1].y > boxes[0].y + boxes[0].height, 'Actions no longer compete with the title ' + width + ' ' + JSON.stringify(boxes));
    assert.ok(await richCard.evaluate(node => node.getBoundingClientRect().height) < 410);
    if (width === 725 && process.env.AF_MANAGED_FAILURE_SCREENSHOT) await richCard.screenshot({ path: process.env.AF_MANAGED_FAILURE_SCREENSHOT });
  }
  await richCard.locator('.managed-agent-evidence > summary').focus(); await page.keyboard.press('Enter');
  assert.match(await richCard.innerText(), /DISTRIBUTE-test/);
  assert.match(await richCard.innerText(), /managed child did not complete/);
  assert.equal(await richCard.locator('.managed-agent-heading > strong').getAttribute('title'), rich.workflow.title);
  await richCard.locator('.managed-agent-evidence > summary').click();
  // Missing receipts do not imply no files changed; missing reasons stay explicitly unknown.
  delete work.card.receipt.changedPaths;
  delete rich.terminalReason;
  await emit({ type: 'agents.list', agents: [work], workflows: [rich], workflowsComplete: true });
  assert.match(await richCard.innerText(), /구체적인 이유는 기록되지 않았습니다/);
  assert.doesNotMatch(await richCard.innerText(), /변경 파일 없음/);
  work.card.receipt.changedPaths = ['file-one.js', 'file-two.js'];
  await emit({ type: 'agents.list', agents: [work], workflows: [rich], workflowsComplete: true });
  assert.match(await richCard.innerText(), /2개 파일 변경 보고됨/);
  const facts = richCard.locator(':scope > .managed-agent-facts');
  for (const [value, label] of [[true, '실행함'], [false, '실행하지 않음'], [undefined, '미기록']]) {
    if (value === undefined) delete work.card.receipt.checksRun;
    else work.card.receipt.checksRun = value;
    await emit({ type: 'agents.list', agents: [work], workflows: [rich], workflowsComplete: true });
    assert.equal(await facts.locator('.managed-agent-field').filter({ has: page.locator('dt', { hasText: /^수행자 자체 검사$/ }) }).locator('dd').innerText(), label);
  }
  rich.status = 'active'; rich.phase = 'work-running';
  rich.completion = { work: 'completed', integration: 'preserved', cleanupPending: true };
  work.status = 'running'; work.activity = '현재 변경 검사 중';
  work.updatedAt = '2026-10-22T15:00:00Z';
  await emit({ type: 'agents.list', agents: [work], workflows: [rich], workflowsComplete: true });
  assert.match(await facts.innerText(), /현재 변경 검사 중/);
  assert.match(await facts.innerText(), /통합 보류/);
  assert.match(await facts.innerText(), /정리 대기/);
  assert.match(await facts.innerText(), /2026/);
  if (process.env.AF_CHAT_SUMMARY_SCREENSHOT) await richCard.screenshot({ path: process.env.AF_CHAT_SUMMARY_SCREENSHOT });
  rich.completion = { work: 'completed', integration: 'merged', cleanupPending: false };
  rich.status = 'completed'; work.status = 'completed';
  await emit({ type: 'agents.list', agents: [work], workflows: [rich], workflowsComplete: true });
  assert.match(await facts.innerText(), /통합 완료/);
  assert.doesNotMatch(await facts.innerText(), /정리 대기|현재 변경 검사 중/);
  const filterAgents = [
    { agentId: 'filter-running', role: 'work', status: 'running' },
    { agentId: 'filter-decision', role: 'work', status: 'needs-human-decision' },
    { agentId: 'filter-failed', role: 'verification', status: 'failed' },
    { agentId: 'filter-completed', role: 'work', status: 'completed' }
  ];
  await emit({ type: 'host.initialize', role: 'main', runtimeAvailable: true, statusItems: ['agents'],
    capabilities: { submit: { taskModes: ['direct', 'orchestrate'] }, send: { taskModes: ['direct', 'orchestrate'] } } });
  const mode = page.locator('#orchestrate-mode-button');
  if (await mode.getAttribute('data-mode') !== 'conductor') await mode.click();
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
  assert.match(await page.locator('#agents-list').innerText(), /수행자 없음/);
  await filters.getByRole('button', { name: '전체 4', exact: true }).click();
  assert.equal(await page.locator('#agents-list .agent-item').count(), 4);
  await page.locator('#agents-list .agent-item').first().click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'agent.open', agentId: 'filter-running' });
  console.log('Managed cards and performer attention filter passed');
};
