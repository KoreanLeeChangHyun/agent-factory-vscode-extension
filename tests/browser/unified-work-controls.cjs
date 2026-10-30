const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkUnifiedWorkControls(page) {
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const last = type => page.evaluate(type => window.sentMessages.filter(item => item.type === type).at(-1), type);
  const at = '2026-10-22T14:00:00Z';
  const domains = { revision: 7, domains: [{ id: 'ui', name: '화면' }, { id: 'docs', name: '문서' }, ...Array.from({ length: 7 }, (_, i) => ({ id: 'empty-' + i, name: '빈 분류 ' + i }))],
    assignments: { 'worker-a': { domainId: 'ui' }, 'worker-b': { domainId: 'docs' }, idle: { domainId: 'ui' } }, removedWorkers: {} };
  const run = (agentId, runId, status) => ({ agentId, runId, role: 'work', workProfile: 'work', status, model: 'model-a', parentRunId: 'main-run', startedAt: at, updatedAt: at, ...(status === 'completed' ? { receipt: { outcome: 'completed' } } : {}) });
  const entries = [{ id: 'flow-a', mainAgentId: 'main-a', loopId: 'loop-a', workAgentId: 'worker-a', status: 'active', updatedAt: at,
    tasks: [{ id: 'task-a', workAgentId: 'worker-a', title: '화면 수정', domain: 'ui', workStatus: 'running', verificationStatus: 'pending', runs: [run('worker-a', 'run-a', 'running')] }] },
  { id: 'flow-b', mainAgentId: 'main-a', loopId: 'loop-b', workAgentId: 'worker-b', status: 'completed', updatedAt: at,
    tasks: [{ id: 'task-b', workAgentId: 'worker-b', title: '문서 수정', domain: 'docs', workStatus: 'completed', verificationStatus: 'pending', verificationDisposition: 'not-requested', runs: [run('worker-b', 'run-b', 'completed')] }] }];
  const worker = (agentId, domainId, latestRun, busy = false) => ({ agentId, role: 'work', workProfile: 'work', model: 'model-a', provider: 'codex', domain: { domainId },
    availability: busy ? 'busy' : 'idle', removed: false, current: busy ? [{ workflowId: 'flow-a', taskId: 'task-a', title: '화면 수정' }] : [], queued: [], failed: [], holds: [], taskCounts: {}, runCount: latestRun ? 1 : 0, latestRun });
  const team = { status: 'ok', workers: [worker('worker-a', 'ui', run('worker-a', 'run-a', 'running'), true), worker('worker-b', 'docs', run('worker-b', 'run-b', 'completed')), worker('idle', 'ui')] };
  const tasks = () => emit({ type: 'project.tasks', entries, domains, team, hiddenWorkers: [], workerOrder: ['worker-a', 'idle', 'worker-b'], domainOrder: domains.domains.map(item => item.id) });
  const counts = { workLight: { hired: 0, active: 0, idle: 0 }, work: { hired: 1, active: 1, idle: 0 }, verification: { hired: 0, active: 0, idle: 0 } };
  const area = (id, name, domainId) => ({ id, name, domainId, counts, members: [], processing: { route: 'work' } });
  const pool = { chats: [{ id: 'chat-main', title: 'Main' }], catalog: { revision: 9 }, areas: [area('ui', '화면'), area('ui-child', 'UI 구현', 'ui'), area('docs', '문서')], tasks: [], responsibilities: [] };
  const employment = (id, name, hired) => ({ domainId: id, domainName: name, performer: hired ? { name: '수행자 ' + name } : null,
    employment: hired ? { revision: 3, decisionRef: 'fixture' } : null, currentTask: hired ? { delegationId: 'delegation-' + id, chatId: 'chat-main', title: name + ' 요청', goal: name + ' 요청', status: 'failed', stage: 'pending', tier: 'expert', version: 4 } : null,
    recentResult: null, resolver: { state: 'configured', settings: { provider: 'codex', model: 'resolver', reasoningEffort: 'high' } }, sessions: [], history: [] });
  const performers = { conductor: { sessions: [] }, domains: [employment('ui', '화면', true), employment('docs', '문서', false)] };
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats: [{ chatId: 'chat-main', title: '지휘자', sessionRole: 'conductor', routes: [{ messageId: 'm1', producer: 'host', revision: 1, request: '화면과 문서 수정', agentId: 'main-a', status: 'completed' }], outputs: [{ id: 'o1', producer: 'host', revision: 1, runs: [{ agentId: 'main-a', runId: 'main-run', messageIds: ['m1'], status: 'completed', final: true }] }] }] });
  await tasks();
  await emit({ type: 'conductor.state', enabled: true, role: 'leader' });
  const snapshot = cursor => emit({ type: 'conductor.snapshot', snapshot: { cursor, state: [], rolePools: pool, performers } });
  await snapshot(10);
  const graph = page.locator('.flow-graph'), controls = page.locator('.work-controls');
  assert.equal(await page.locator('#domain-center, #domain-center-view, .work-management-toggle').count(), 0);
  assert.equal(await page.locator('.flow-grouping').count(), 0);
  assert.equal(await graph.locator('[data-kind="domain"]').count(), 0, 'Domain grouping is no longer part of the session list');
  const query = graph.locator('[data-kind="request"]').filter({ has: page.locator('[data-agent-id="worker-a"]') });
  await query.locator('.work-query-icon').click();
  assert.equal(await query.getByRole('button', { name: '제어 · worker-a', exact: true }).count(), 0, 'A query row offers no separate performer control screen');
  await page.keyboard.press('Escape');
  await query.locator('.work-query-performers .work-cell-menu > button').click();
  await query.locator('[data-performer-link][data-agent-id="worker-a"]').click();
  const open = await last('worker.chat.open');
  assert.equal(open.agentId, 'worker-a');
  await emit({ type: 'work.selection', agentId: open.agentId, runId: open.runId });
  assert.equal(await page.getByRole('tab', { name: '대화', exact: true }).getAttribute('aria-selected'), 'true', 'A performer link opens its model session first');
  await page.getByRole('tab', { name: '제어', exact: true }).click();
  assert.equal(await page.locator('#control-flow').isVisible(), true, 'Controls share the existing list');
  assert.equal(await controls.locator('#maestro-detail').getAttribute('data-worker-id'), 'worker-a');
  const historyRequest = await last('team.history.request');
  assert.equal(historyRequest.agentId, 'worker-a');
  await emit({ type: 'team.history', requestId: historyRequest.requestId, history: { status: 'ok', agentId: 'worker-a', tasks: [] } });
  const history = controls.locator('.maestro-worker-history-block');
  const historyBox = await history.boundingBox();
  assert.ok(historyBox.height > 80, 'Moving history into the contextual panel must leave its contents usable');
  const reportBox = await history.locator('[data-document="result"]').first().boundingBox();
  assert.ok(reportBox.y >= historyBox.y && reportBox.y + reportBox.height <= historyBox.y + historyBox.height, 'The report action is visible inside the history viewport');
  const managementBox = await controls.locator('#maestro-detail').boundingBox();
  const contentHeight = await controls.locator('#maestro-detail').evaluate(node => Math.max(...[...node.children].filter(child => !child.hidden).map(child => child.getBoundingClientRect().bottom)) - node.getBoundingClientRect().top);
  assert.ok(managementBox.height <= contentHeight + 4, 'Management detail grows only to its content height');
  await controls.locator('[data-stop-loop="loop-a"]').click();
  assert.deepEqual(await last('worker.stop'), { type: 'worker.stop', agentId: 'worker-a', loopId: 'loop-a', workflowId: 'flow-a', taskId: 'task-a' });
  await emit({ type: 'worker.result', action: 'worker.stop', agentId: 'worker-a', error: 'stop fixture error' });
  assert.ok((await controls.textContent()).includes('stop fixture error'));
  await controls.locator('[data-handoff-worker="worker-a"]').click();
  await emit({ type: 'handoff.models', models: [{ id: 'model-a', provider: 'codex' }, { id: 'model-b', provider: 'codex' }] });
  await controls.locator('#maestro-handoff-model').selectOption('model-b');
  await controls.locator('#maestro-handoff-reason').fill('이 대상의 모델 변경');
  await tasks();
  assert.equal(await controls.locator('#maestro-handoff-reason').inputValue(), '이 대상의 모델 변경', 'A refresh preserves the open action draft');
  await controls.getByRole('button', { name: '이관', exact: true }).click();
  assert.equal((await last('worker.handoff')).agentId, 'worker-a'); assert.equal((await last('worker.handoff')).loopId, 'loop-a');
  await emit({ type: 'worker.result', action: 'worker.handoff', agentId: 'worker-a', cancelled: true });
  const membership = controls.locator('select[data-domain-assign="worker-a"]');
  await membership.selectOption('docs');
  assert.deepEqual(await last('domain.assign'), { type: 'domain.assign', agentId: 'worker-a', domainId: 'docs', revision: 7 });
  await emit({ type: 'domain.result', error: 'assignment fixture error' });
  await controls.getByRole('button', { name: '위로 이동', exact: true }).count();
  await controls.locator('[data-visibility-worker="worker-a"]').click();
  assert.deepEqual(await last('worker.visibility'), { type: 'worker.visibility', agentId: 'worker-a', hidden: true });
  await emit({ type: 'worker.visibility.result', hiddenWorkers: ['worker-a'] });
  assert.equal(await graph.locator('[data-performer-link]').filter({ hasText: 'worker-a' }).count(), 0);
  await page.getByLabel('작업 메뉴', { exact: true }).click(); await page.locator('.work-menu').getByLabel('숨긴 수행자 표시', { exact: true }).check();
  assert.equal(await graph.locator('[data-performer-link]').filter({ hasText: 'worker-a' }).count(), 1);
  await page.getByLabel('작업 메뉴', { exact: true }).click();
  await emit({ type: 'control.center.selection', workflowId: 'flow-b', taskId: 'task-b' });
  assert.ok(await controls.locator('#maestro-rework-input').count(), (await controls.textContent()).slice(0, 1800));
  await controls.locator('#maestro-rework-input').fill('문서 작업에만 재작업');
  await controls.getByRole('button', { name: '재작업 보내기', exact: true }).click();
  const rework = await last('worker.command');
  assert.equal(rework.agentId, 'worker-b'); assert.deepEqual(rework.rework, { workflowId: 'flow-b', taskId: 'task-b', runId: 'run-b' });
  await emit({ type: 'worker.result', action: 'worker.command', agentId: 'worker-b', commandId: rework.commandId, error: 'rework fixture error' });
  assert.equal(await controls.locator('#maestro-rework-input').inputValue(), '문서 작업에만 재작업');
  const queueWorker = { id: 'queue-worker', requestId: 'queue-request', chatId: 'chat-main', conductorId: 'queue-conductor',
    title: '선택한 위임 수행자', status: 'awaiting-approval', version: 3, external: { agentId: 'queue-agent', runId: 'queue-run' } };
  const queueRequest = { id: 'queue-request', chatId: 'chat-main', conductorId: 'queue-conductor', title: '위임된 요청', status: 'delegated', version: 5, receivedAt: 1 };
  const queueSnapshot = cursor => emit({ type: 'conductor.snapshot', snapshot: { cursor, rolePools: pool, performers, state: [
    { key: 'conductor:queue-conductor', version: 1, payload: { id: 'queue-conductor', ordinal: 1 } },
    { key: 'request:queue-request', version: 5, payload: queueRequest },
    { key: 'worker:queue-worker', version: queueWorker.version, payload: queueWorker },
    { key: 'worker:queue-sibling', version: 1, payload: { ...queueWorker, id: 'queue-sibling', title: '다른 수행자', external: { agentId: 'queue-other' } } }
  ] } });
  await queueSnapshot(13);
  assert.equal(await page.locator('#conductor-queue-workers').isVisible(), false, 'Queue controls cannot leak into the global list');
  const queueQuery = graph.locator('[data-kind="request"]').filter({ hasText: '위임된 요청' }).first();
  await queueQuery.locator('.work-query-icon').click();
  await queueQuery.getByRole('button', { name: '제어 · queue-agent', exact: true }).click();
  await page.getByRole('tab', { name: '제어', exact: true }).click();
  const queue = controls.locator('#conductor-queue-workers');
  assert.equal(await queue.locator('[data-delegation-id="queue-sibling"]').count(), 0, 'Only the selected worker is actionable');
  await queue.getByRole('button', { name: '승인', exact: true }).click();
  assert.deepEqual(JSON.parse(JSON.stringify(await last('conductor.control'))), { type: 'conductor.control', action: 'approve', delegationId: 'queue-worker', expectedVersion: 3, chatId: 'chat-main' });
  await queue.getByRole('button', { name: '취소', exact: true }).click();
  assert.equal((await last('conductor.control')).delegationId, 'queue-worker'); assert.equal((await last('conductor.control')).requestId, undefined);
  queueWorker.status = 'awaiting-answer'; queueWorker.version = 4; await queueSnapshot(14);
  await queue.getByLabel('답변 전송', { exact: true }).fill('해당 질문에 대한 답변');
  await queueSnapshot(15);
  assert.equal(await queue.getByLabel('답변 전송', { exact: true }).inputValue(), '해당 질문에 대한 답변');
  assert.equal(await queue.getByLabel('답변 전송', { exact: true }).evaluate(node => node === document.activeElement), true,
    'Refreshing a selected answer keeps focus: ' + await page.evaluate(() => document.activeElement.outerHTML.slice(0, 500)));
  await queue.getByRole('button', { name: '답변 전송', exact: true }).click();
  assert.equal((await last('conductor.control')).text, '해당 질문에 대한 답변'); assert.equal((await last('conductor.control')).expectedVersion, 4);
  queueWorker.status = 'completed'; queueWorker.version = 6; queueWorker.external.workspace = { mode: 'code', repositories: [{ phase: 'ready' }] }; await queueSnapshot(16);
  await queue.getByRole('button', { name: /병합/ }).click();
  assert.equal((await last('conductor.control')).action, 'integrate-workspace'); assert.equal((await last('conductor.control')).expectedVersion, 6);
  queueWorker.version = 7; queueWorker.external.workspace.repositories[0].phase = 'merged'; await queueSnapshot(17);
  await queue.getByRole('button', { name: /정리/ }).click();
  assert.equal((await last('conductor.control')).action, 'cleanup-workspace'); assert.equal((await last('conductor.control')).delegationId, 'queue-worker');
  const parentRequests = graph.locator('[data-kind="request"]').filter({ hasText: '위임된 요청' });
  assert.ok(await parentRequests.count() >= 1, 'The recorded conductor owns the linked performers');
  await graph.locator('[data-kind="conductor"][data-session-id="queue-conductor"]').first().locator('.work-session-name').click();
  await page.getByRole('tab', { name: '제어', exact: true }).click();
  await queue.locator('.conductor-queue-requests').getByRole('button', { name: '취소', exact: true }).click();
  assert.equal((await last('conductor.control')).requestId, 'queue-request'); assert.equal((await last('conductor.control')).expectedVersion, 5);
  await page.screenshot({ path: path.join(artifactDirectory('unified-work-controls'), 'controls-wide.png') });
  await page.setViewportSize({ width: 360, height: 800 });
  assert.equal(await page.locator('#control-flow').isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
  await page.screenshot({ path: path.join(artifactDirectory('unified-work-controls'), 'controls-narrow.png') });
  await page.getByRole('button', { name: '접기', exact: true }).click(); assert.equal(await page.locator('#control-flow').isVisible(), true);
  await emit({ type: 'control.center.project', view: 'performers' }); assert.equal(await page.locator('#control-flow').isVisible(), true, 'A legacy performer link cannot resurrect a separate management mode');
  await page.getByLabel('작업 메뉴', { exact: true }).click();
  await page.getByRole('button', { name: '새 분류', exact: true }).click();
  await controls.getByLabel('분류 이름', { exact: true }).fill('새 분류 초안');
  await controls.locator('.maestro-domain-editor').getByRole('button', { name: '저장', exact: true }).click();
  assert.deepEqual(await last('domain.create'), { type: 'domain.create', name: '새 분류 초안', revision: 7 });
  await emit({ type: 'domain.result', code: 'domain_name_taken', error: 'name fixture error' });
  assert.equal(await controls.getByLabel('분류 이름', { exact: true }).inputValue(), '새 분류 초안');
  await controls.locator('.maestro-domain-editor').getByRole('button', { name: '취소', exact: true }).click();
  assert.equal(await page.locator('#work-detail').isVisible(), false);
  assert.equal(await page.locator('#control-flow').isVisible(), true);
}
module.exports = { checkUnifiedWorkControls };
