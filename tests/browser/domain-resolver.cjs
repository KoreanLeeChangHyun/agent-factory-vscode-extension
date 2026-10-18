const { openControlView } = require('./control-view.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Domains-first control center over a multi-domain fixture with earlier performers, and the Resolver row's provider
// default and explicit value in the chat model menu. Screenshots go to DOMAIN_RESOLVER_ARTIFACT_DIR when set.
const artifact = process.env.DOMAIN_RESOLVER_ARTIFACT_DIR;
// Executions fold to their heading; checks of an earlier execution's sections open them first.
const openEntries = page => page.evaluate(() => { for (const d of document.querySelectorAll('.domain-entry')) d.open = true; });
const shot = async (target, name) => { if (artifact) { fs.mkdirSync(artifact, { recursive: true }); await target.screenshot({ path: path.join(artifact, name + '.png') }); } };

function fixture() {
  const run = (agentId, status, at, taskId) => ({ agentId, runId: 'run-' + agentId, status, updatedAt: at, startedAt: new Date((status === 'running' ? Date.now() : Date.parse(at)) - 125000).toISOString(), ...(status === 'running' ? {} : { finishedAt: at }), workflowId: 'wf', taskId, sessionId: 'session-' + agentId, attempt: 1, role: 'work', request: { availability: 'recorded' }, report: 'present' });
  const worker = (agentId, domainId, name, extra = {}) => ({ agentId, role: 'work', workProfile: 'workLight', provider: 'codex', model: 'gpt-6-luna', domain: { domainId, name }, availability: 'idle',
    currentTasks: [], queuedTasks: [], queued: [], failedTasks: [], failed: [], attention: [], holds: [], runCount: 2, taskCounts: {}, problems: [], ...extra });
  const areas = [['docs', '문서 관리'], ['tools', '외부 도구 연동'], ['flow', '작업 조율'], ['tests', '테스트 도구'], ['runtime', '플러그인 런타임'], ['ui', '확장 UI']];
  const workers = [];
  areas.forEach(([id, name], index) => {
    const workProfile = ['work', 'explore', 'workLight', 'verification', 'work', 'scribe'][index];
    workers.push(worker(id + '-hire', id, name, { workProfile, latestRun: run(id + '-hire', 'completed', '2026-10-12T1' + index + ':00:00Z', 't-' + id + '-1') }));
    workers.push(worker(id + '-again', id, name, { workProfile, latestRun: run(id + '-again', 'completed', '2026-10-13T0' + index + ':00:00Z', 't-' + id + '-2') }));
  });
  workers.push(worker('docs-now', 'docs', '문서 관리', { availability: 'busy', currentTasks: [{ workflowId: 'wf', taskId: 't-docs-3', title: '지정된 오류 기록 파일 정리', state: 'current' }], latestRun: { ...run('docs-now', 'running', '2026-10-13T12:00:00Z', 't-docs-3'), liveActivity: { kind: 'read', phase: 'started' } } }));
  workers.push(worker('flow-wait', 'flow', '작업 조율', { availability: 'waiting-human', currentTasks: [{ workflowId: 'wf', taskId: 't-flow-3', title: '취소 정책 선택', state: 'waiting-human' }], latestRun: run('flow-wait', 'needs-human-decision', '2026-10-13T11:00:00Z', 't-flow-3') }));
  const tasks = areas.flatMap(([id, name]) => [1, 2].map(n => ({ id: 't-' + id + '-' + n, title: name + ' 시험 ' + n, runs: [] })));
  tasks.push({ id: 't-docs-3', title: '지정된 오류 기록 파일 정리', runs: [] }, { id: 't-flow-3', title: '취소 정책 선택', runs: [] });
  return { type: 'project.tasks', entries: [{ id: 'wf', title: 'sandbox', tasks, updatedAt: '2026-10-13T12:00:00Z' }],
    domains: { revision: 1, domains: areas.map(([id, name]) => ({ id, name })).concat([{ id: 'deploy', name: '배포' }]), assignments: {} },
    team: { status: 'ok', workers, domains: [], unplaced: [] } };
}

async function checkDomainCenter(page) {
  const post = data => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 800, height: 1000 });
  assert.equal(await page.locator('#domain-center-view').getAttribute('aria-current'), 'page', 'Domains is the only navigation entry');
  assert.match(await page.locator('#domain-center').innerText(), /도메인 상태를 불러오는 중입니다/);
  await post(fixture());
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('#maestro-workers-view, #maestro-tasks-view').count(), 0, 'no separate worker/task tabs');
  await shot(page.locator('.maestro-header'), 'domain-header-800');
  // The tab reads "수행자"; this tab's tools sit on the left of the header and the tabs on the right.
  assert.equal(await page.locator('#domain-center-view').innerText(), '수행자');
  const toolsBox = await page.locator('#control-tools').boundingBox(), tabsBox = await page.locator('.maestro-views').boundingBox();
  assert.ok(toolsBox.x < tabsBox.x && Math.abs(tabsBox.x + tabsBox.width - (await page.locator('.maestro-header').boundingBox()).width) <= 9, 'tools left, tabs right');
  assert.equal(await page.locator('#domain-tools').isVisible(), true);
  await page.locator('#domain-search').fill('문서');
  assert.deepEqual(await page.locator('#domain-center .domain-row-button').evaluateAll(n => n.map(r => r.dataset.domainId)), ['docs'], 'search keeps matching domains only');
  await page.locator('#domain-search').fill('');
  await page.locator('#domain-status button[data-status="running"]').click();
  assert.equal(await page.locator('#domain-status button[aria-pressed="true"]').innerText(), '진행 중', 'the pressed status button is the active filter');
  assert.deepEqual(await page.locator('#domain-center .domain-task-preview').evaluateAll(n => n.map(r => r.dataset.status)), ['running'], 'status filter keeps running lines');
  const selectedStatuses = () => page.locator('#domain-status button[aria-pressed="true"]').evaluateAll(nodes => nodes.map(node => node.dataset.status));
  const shownStatuses = () => page.locator('#domain-center .domain-task-preview').evaluateAll(nodes => nodes.map(node => node.dataset.status).sort());
  await page.locator('#domain-status button[data-status="attention"]').click();
  assert.deepEqual(await selectedStatuses(), ['running', 'attention'], 'status buttons stay selected independently');
  assert.deepEqual(await shownStatuses(), ['decision', 'running'], 'selected statuses form a union');
  await post(fixture());
  assert.deepEqual(await shownStatuses(), ['decision', 'running'], 'live refresh preserves the selected statuses');
  await page.locator('#domain-search').fill('문서');
  assert.deepEqual(await shownStatuses(), ['running'], 'search combines with the selected status union');
  await page.locator('#domain-search').fill('');
  await shot(page.locator('.maestro-header'), 'status-multiselect-800');
  await page.setViewportSize({ width: 360, height: 556 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'multiple status selections fit the narrow screen');
  await shot(page, 'status-multiselect-360');
  await page.setViewportSize({ width: 800, height: 1000 });
  await page.locator('#domain-status button[data-status="running"]').click();
  assert.deepEqual(await selectedStatuses(), ['attention'], 'clearing one status keeps the other selected');
  assert.deepEqual(await shownStatuses(), ['decision']);
  await page.locator('#domain-status button[data-status="attention"]').press('Space');
  assert.deepEqual(await selectedStatuses(), ['all'], 'clearing the final status returns to all');
  assert.equal(await page.locator('#domain-center .domain-task-preview[data-agent-id]').count(), fixture().team.workers.length);
  await page.locator('#domain-status button[data-status="done"]').click();
  await page.locator('#domain-status button[data-status="running"]').click();
  assert.deepEqual(await selectedStatuses(), ['running', 'done']);
  assert.ok((await shownStatuses()).every(status => ['running', 'done'].includes(status)));
  await page.locator('#domain-status button[data-status="all"]').click();
  assert.deepEqual(await selectedStatuses(), ['all'], 'all explicitly resets the multiple selections');
  await page.locator('#domain-status button[data-status="running"]').click();
  await page.locator('#domain-search').fill('없는 작업');
  assert.match(await page.locator('#domain-center').innerText(), /검색·필터에 맞는 수행자가 없습니다/);
  await page.locator('#domain-search').fill(''); await page.locator('#domain-status button[data-status="all"]').click();
  assert.equal(await page.locator('#domain-center .domain-row').count(), 7, 'clearing the filter restores every domain');
  await openControlView(page, 'logs');
  assert.equal(await page.locator('#domain-tools').isVisible(), false, 'performer tools leave with their tab');
  assert.equal(await page.locator('#control-tools [data-log-field="request"]').isVisible(), true, 'the log request field moves into the header tools');
  await shot(page.locator('.maestro-header'), 'logs-header-800');
  await openControlView(page, 'performers');
  const rows = page.locator('#domain-center .domain-row');
  assert.equal(await page.locator('#domain-center .domain-columns').count(), 0, 'the column heading row is removed');
  assert.equal(await rows.count(), 7, 'one row per domain, not per performer');
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(n => n.dataset.status)), ['decision', 'running', 'done', 'done', 'done', 'done', 'unhired']);
  const docs = page.locator('#domain-center .domain-row-button[data-domain-id="docs"]');
  const fullWidth = (await page.locator('#domain-center .domain-list').boundingBox()).width;
  await shot(page, 'domain-center-list-800');
  await shot(page.locator('.domain-table'), 'domain-list-compact-800');
  await page.setViewportSize({ width: 1000, height: 650 });
  await shot(page.locator('.domain-table'), 'domain-columns-1000');
  await page.setViewportSize({ width: 800, height: 1000 });

  // A domain heading is followed by all operating model lines; no numbered switching controls.
  const primary = docs.locator('.domain-task-preview[data-agent-id="docs-now"]');
  assert.equal(await docs.locator('.domain-task-preview').count(), 3);
  assert.equal(await page.locator('.domain-performer-choice, .domain-performer-more, .domain-choice-state').count(), 0);
  assert.equal(await docs.locator('.domain-tag').innerText(), '문서 관리');
  assert.equal(await docs.locator('.domain-assigned').innerText(), '배정 3');
  assert.equal(await docs.locator('.domain-summary').innerText(), '실행 중 1 · 완료 2');
  assert.match(await docs.locator('.domain-row-title').getAttribute('title'), /배치 3명 · 진행 중 1명/);
  assert.match(await primary.getAttribute('title'), /codex · gpt-6-luna/);
  assert.equal(await primary.locator('.domain-performer-model').innerText(), 'gpt-6-luna');
  // A registered alias shortens the list model; the full ID stays in its tooltip, and unregistered models are unchanged.
  await post({ ...fixture(), modelAliases: { 'gpt-6-luna': '6-luna' } });
  assert.equal(await primary.locator('.domain-performer-model').innerText(), '6-luna');
  assert.equal(await primary.locator('.domain-performer-model').getAttribute('title'), 'codex · gpt-6-luna');
  await shot(page.locator('.domain-table'), 'domain-model-aliases-800');
  await post({ ...fixture(), modelAliases: {} });
  assert.equal(await primary.locator('.domain-performer-model').innerText(), 'gpt-6-luna');
  assert.equal(await primary.locator('.domain-performer-role').innerText(), '작업자');
  assert.equal(await primary.locator('.domain-performer-task').innerText(), '지정된 오류 기록 파일 정리');
  assert.equal(await primary.locator('.domain-performer-state').innerText(), '진행');
  assert.equal(await primary.locator('.domain-performer-activity').innerText(), '읽는 중');
  const timerCell = await primary.locator('.domain-performer-duration').elementHandle();
  const elapsedBefore = await timerCell.innerText();
  await page.waitForFunction(({ node, before }) => node.isConnected && node.textContent !== before, { node: timerCell, before: elapsedBefore });
  assert.equal(await timerCell.evaluate(node => node === document.querySelector('[data-agent-id="docs-now"] .domain-performer-duration')), true, 'elapsed time ticks without replacing model lines');
  // A running line pulses its dot and scans the whole line on the wall-clock phase; other lines stay still.
  const motion = agentId => page.evaluate(id => ['.domain-performer-state', ''].map(selector => {
    const style = getComputedStyle(document.querySelector(`[data-agent-id="${id}"] ${selector}`.trim()));
    return [style.animationName, style.animationDelay];
  }), agentId);
  const running = await motion('docs-now');
  assert.deepEqual(running.map(([name]) => name), ['domain-running-pulse', 'domain-running-scan']);
  assert.ok(running.every(([, delay]) => delay.startsWith('-')), 'a re-rendered running line joins the current motion phase');
  assert.deepEqual((await motion('docs-hire')).map(([name]) => name), ['none', 'none']);
  await shot(docs, 'domain-running-motion');
  // Frames across one cycle (animations paused at fixed times) so the motion can be reviewed as stills.
  if (artifact) {
    for (const percent of [0, 20, 40, 60, 80]) {
      await page.evaluate(p => { for (const a of document.getAnimations()) { const total = a.effect.getTiming().duration; if (typeof total === 'number') { a.pause(); a.currentTime = total * p / 100; } } }, percent);
      await shot(page.locator('[data-agent-id="docs-now"]'), 'domain-running-frame-' + percent);
    }
    await page.evaluate(() => { for (const a of document.getAnimations()) a.play(); });
  }
  await checkListFit(page);
  await checkDomainTree(page, docs);
  assert.equal((await docs.boundingBox()).height, 99, 'each additional model adds one 22px line below the 28px heading');
  assert.equal((await primary.boundingBox()).height, 22);
  const deploy = page.locator('.domain-row-button[data-domain-id="deploy"]');
  assert.match(await deploy.innerText(), /미고용/);
  assert.equal((await deploy.boundingBox()).height, 55);
  const contiguous = await rows.evaluateAll(nodes => nodes.every((node, i) => !i || Math.abs(node.getBoundingClientRect().top - nodes[i - 1].getBoundingClientRect().bottom) <= 1));
  assert.ok(contiguous, 'domain groups have no gaps');
  await checkPerformerBounds(docs);
  assert.doesNotMatch(await page.locator('#domain-center').innerText(), /t-docs-|session-|docs-now|hire|again|flow-wait/, 'internal IDs stay out of list labels');
  const listNode = page.locator('#domain-center .domain-list');
  assert.ok(await listNode.evaluate(n => n.scrollWidth <= n.clientWidth), 'every column fits the list without horizontal scrolling');
  await docs.locator('.domain-task-preview[data-agent-id]').first().click();
  const detail = page.locator('#domain-center .domain-detail');
  // Details belong to the clicked performer: its identity, current task and only its own sessions.
  assert.equal(await detail.locator('h3').innerText(), '작업자 · gpt-6-luna');
  assert.match(await detail.locator('.domain-detail-head .domain-status').innerText(), /^실행 중 ·\s*문서 관리$/);
  assert.match(await detail.locator('.domain-acting').innerText(), /현재 작업 — 지정된 오류 기록 파일 정리/);
  // A running performer's details pulse the heading dot and scan the current-task line in the list's motion phase.
  assert.deepEqual(await detail.evaluate(n => [n.querySelector('.domain-detail-head .domain-performer-state'), n.querySelector('.domain-acting > li')]
    .map(node => getComputedStyle(node).animationName)), ['domain-running-pulse', 'domain-running-scan']);
  assert.ok((await detail.evaluate(n => n.style.getPropertyValue('--domain-scan-delay'))).startsWith('-'), 'details join the current motion phase');
  if (artifact) {
    for (const percent of [0, 30, 60]) {
      await page.evaluate(p => { for (const a of document.getAnimations()) { const total = a.effect.getTiming().duration; if (typeof total === 'number') { a.pause(); a.currentTime = total * p / 100; } } }, percent);
      await shot(detail.locator('.domain-detail-head, .domain-acting').first(), 'domain-detail-head-frame-' + percent);
      await shot(detail.locator('.domain-acting'), 'domain-detail-acting-frame-' + percent);
    }
    await page.evaluate(() => { for (const a of document.getAnimations()) a.play(); });
  }
  assert.deepEqual(await detail.locator('.domain-execution-history').evaluateAll(n => n.map(d => d.dataset.agentId)), ['docs-now'], 'only this performer\'s sessions are shown');
  assert.equal(await detail.locator('select, .domain-history-controls').count(), 0, 'no domain-wide session controls remain');
  assert.doesNotMatch(await detail.innerText(), /session-docs-hire|session-docs-again/, 'other performers\' sessions stay out');
  assert.doesNotMatch(await detail.innerText(), /t-docs-/, 'task IDs stay out of the reading content');
  const besideDetail = async () => {
    const list = await page.locator('#domain-center .domain-list').boundingBox(), pane = await detail.boundingBox();
    assert.ok(Math.abs(list.width + pane.width - fullWidth) <= 1 && pane.x >= list.x + list.width - 1, 'the detail sits beside the list, which takes the remaining width');
  };
  await besideDetail();
  assert.equal(await page.locator('#domain-center .domain-splitter').count(), 0, 'there is no splitter that changes list columns');
  const handle = detail.getByRole('separator', { name: '상세 너비 조절' });
  assert.equal(await handle.isVisible(), true, 'the detail has its own resize handle');
  await checkListFit(page);
  await checkPerformerBounds(docs);
  assert.equal(await detail.locator('h3').evaluate(n => n === document.activeElement), true, 'explicit opening focuses the detail heading');
  await page.evaluate(() => {
    const style = document.documentElement.style;
    style.setProperty('--vscode-editor-background', '#111111');
    style.setProperty('--af-chat-background', '#1e1e1e');
    style.setProperty('--vscode-button-border', '#3794ff');
  });
  assert.equal(await detail.evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(30, 30, 30)', 'detail uses the control-center surface even when the editor background differs');
  assert.equal(await detail.evaluate(n => getComputedStyle(n).backgroundColor), await page.locator('#domain-center').evaluate(n => getComputedStyle(n).backgroundColor));
  assert.equal(await detail.locator('.maestro-button').first().evaluate(n => getComputedStyle(n).borderTopColor), 'rgb(69, 69, 69)', 'detail buttons use a neutral border even when theme button borders are blue');
  const startWidth = (await detail.boundingBox()).width;
  const grip = await handle.boundingBox();
  const draggedHandle = await handle.elementHandle();
  await page.mouse.move(grip.x + 3, grip.y + grip.height / 2); await page.mouse.down();
  await post(fixture()); // Live snapshots cannot detach the captured resize handle.
  await page.mouse.move(grip.x - 77, grip.y + grip.height / 2, { steps: 6 }); await page.mouse.up();
  await page.waitForFunction(node => !node.isConnected, draggedHandle);
  await draggedHandle.dispose();
  await page.waitForFunction(width => window.saved.domainDetailWidth === width, startWidth + 80);
  assert.equal((await detail.boundingBox()).width, startWidth + 80, 'dragging the left edge widens the detail');
  await besideDetail(); await checkListFit(page);
  await handle.press('ArrowRight');
  assert.equal((await detail.boundingBox()).width, startWidth + 56, 'keyboard resizing uses the same width');
  assert.equal(await page.evaluate(() => window.saved.domainDetailWidth), startWidth + 56, 'the chosen detail width is persisted');
  // A legacy saved list width is ignored; only the detail width is restored.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ ...window.saved, domainListWidth: 200 })));
  await page.reload(); await post(fixture());
  await docs.locator('.domain-task-preview[data-agent-id]').first().click();
  assert.equal((await detail.boundingBox()).width, startWidth + 56, 'detail width is restored after reload');
  await besideDetail();
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  await handle.press('Home');
  assert.equal((await detail.boundingBox()).width, 320, 'minimum detail width stays usable');
  await handle.press('End');
  assert.equal((await detail.boundingBox()).width, fullWidth - 240, 'maximum detail width leaves the list usable');
  await besideDetail(); await checkListFit(page);
  await handle.dblclick();
  assert.equal((await detail.boundingBox()).width, Math.round(Math.min(520, fullWidth * .48)), 'double click restores the default split');
  await shot(page, 'domain-center-after-800');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'the close button removes the detail');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.agentId), 'docs-now', 'focus returns to the performer line');
  assert.equal((await page.locator('#domain-center .domain-list').boundingBox()).width, fullWidth, 'closing detail preserves the full width');
  assert.equal(await docs.locator('.domain-row-title').evaluate(n => n.tagName), 'SPAN', 'the domain name opens no domain detail');
  await docs.locator('.domain-row-title').click(); assert.equal(await page.locator('#domain-center .domain-detail').count(), 0);
  assert.equal(await docs.locator('.domain-row-toggle').getAttribute('aria-expanded'), 'false', 'the domain name folds its lines like a tree node');
  await docs.locator('.domain-row-title').click(); assert.equal(await docs.locator('.domain-task-preview[data-agent-id]').count(), 3);
  await docs.locator('.domain-task-preview[data-agent-id]').first().click(); await detail.locator('h3').press('Escape');
  assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'Escape closes the detail');
  await docs.locator('.domain-task-preview[data-agent-id]').first().click();
  await handle.press('ArrowRight');
  const chosenWidth = (await detail.boundingBox()).width;
  await page.setViewportSize({ width: 360, height: 760 });
  assert.equal(await page.locator('#domain-center .domain-list').isVisible(), false, 'narrow: the detail replaces the list');
  assert.equal(await page.locator('#domain-center .domain-splitter').count(), 0, 'narrow: no splitter either');
  const narrowWidth = await page.locator('#domain-center .domain-list').evaluate(n => n.getBoundingClientRect().width);
  assert.equal(await handle.isVisible(), false, 'a narrow detail uses the available screen without an unusable resize handle');
  assert.equal((await detail.boundingBox()).width, narrowWidth);
  await shot(page, 'domain-center-after-360-detail');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.agentId), 'docs-now');
  assert.ok(await page.locator('#domain-center').evaluate(n => n.scrollWidth - n.clientWidth) <= 1);
  assert.equal(await page.locator('#domain-center .domain-list').evaluate(n => n.getBoundingClientRect().width), narrowWidth, 'the narrow detail covers the list without changing its width');
  await shot(page, 'domain-center-after-360-list');
  await checkPerformerBounds(docs);
  await page.setViewportSize({ width: 800, height: 1000 });
  await docs.locator('.domain-task-preview[data-agent-id]').first().click();
  assert.equal((await detail.boundingBox()).width, chosenWidth, 'returning from a narrow viewport preserves the chosen wide-screen width');
  await handle.dblclick();
  // Performer actions live in this detail: no separate management screen.
  const latestSent = type => page.evaluate(type => window.sentMessages.filter(m => m.type === type).at(-1), type);
  const withLoop = fixture(); withLoop.entries[0].loopId = 'loop-docs'; withLoop.entries[0].status = 'active';
  await post(withLoop);
  assert.equal(await detail.getByRole('button', { name: '수행자 관리', exact: true }).count(), 0, 'no separate management screen');
  assert.equal(await detail.locator('[data-remove-worker]').count(), 0, 'visibility replaces removal in the detail');
  assert.equal(await detail.locator('[data-hide-worker="docs-now"]').isDisabled(), false, 'a running performer can be hidden without stopping work');
  await detail.locator('[data-stop-loop="loop-docs"]').click();
  assert.deepEqual(await latestSent('worker.stop'), { type: 'worker.stop', agentId: 'docs-now', loopId: 'loop-docs', workflowId: 'wf', taskId: 't-docs-3' });
  assert.equal(await detail.locator('[data-stop-loop="loop-docs"]').innerText(), '중지 중');
  await post({ type: 'worker.result', action: 'worker.stop', agentId: 'docs-now', error: 'boom' });
  assert.match(await detail.locator('.domain-performer-actions [role="alert"]').innerText(), /실패: boom/);
  // Instructions go through the conductor: no direct instruction control. The model opens the performer's chat.
  assert.equal(await detail.locator('[data-action-toggle="command"]').count(), 0, 'no direct instruction to a performer');
  await detail.locator('[data-open-chat="docs-now"]').click();
  assert.deepEqual(await latestSent('worker.chat.open'), { type: 'worker.chat.open', agentId: 'docs-now', runId: 'run-docs-now' });
  await detail.locator('[data-action-toggle="handoff"]').click();
  assert.ok(await latestSent('handoff.models.request'), 'opening the model change asks for the detected models');
  await post({ type: 'handoff.models', models: [{ id: 'gpt-6.1-sol', provider: 'codex' }, { id: 'gpt-6-luna', provider: 'codex' }] });
  assert.deepEqual(await detail.locator('.domain-action-form select option').evaluateAll(n => n.map(o => o.value)), ['gpt-6.1-sol'], 'the current model is not offered');
  await detail.locator('.domain-action-form textarea').fill('더 빠른 모델');
  await shot(page, 'performer-actions-800');
  await detail.getByRole('button', { name: '변경', exact: true }).click();
  assert.deepEqual(await latestSent('worker.handoff'), { type: 'worker.handoff', agentId: 'docs-now', loopId: 'loop-docs', toModel: 'gpt-6.1-sol', reason: '더 빠른 모델' });
  await post({ type: 'worker.result', action: 'worker.handoff', agentId: 'docs-now' });
  await post(fixture());
  // Hiding is a persisted display preference, including for a running performer. Records and staffing stay intact.
  await detail.locator('[data-agent-id="docs-again"]').count();
  await docs.locator('.domain-task-preview[data-agent-id="docs-again"]').click();
  assert.equal(await detail.locator('[data-action-toggle="handoff"], [data-stop-loop]').count(), 0, 'no model change or stop while idle');
  const hiddenToggle = page.locator('#domain-hidden');
  assert.equal(await hiddenToggle.isVisible(), false);
  await detail.locator('[data-hide-worker="docs-again"]').click();
  assert.deepEqual(await latestSent('worker.visibility'), { type: 'worker.visibility', agentId: 'docs-again', hidden: true });
  assert.equal(await detail.locator('[data-hide-worker="docs-again"]').isDisabled(), true, 'wait for storage before changing the list');
  await post({ type: 'worker.visibility.result', hiddenWorkers: [], error: 'storage failure' });
  assert.match(await detail.locator('.domain-performer-actions [role="alert"]').innerText(), /storage failure/);
  assert.equal(await docs.locator('.domain-task-preview').count(), 3, 'a failed save leaves the performer visible');
  await detail.locator('[data-hide-worker="docs-again"]').click();
  await post({ type: 'worker.visibility.result', hiddenWorkers: ['docs-again'] });
  assert.equal(await detail.count(), 0);
  assert.equal(await docs.locator('.domain-task-preview').count(), 2);
  assert.equal(await docs.locator('.domain-assigned').innerText(), '배정 3', 'hidden performers still occupy their assigned slots');
  assert.equal(await hiddenToggle.getAttribute('aria-label'), '숨긴 수행자 1');
  await post({ ...fixture(), hiddenWorkers: ['docs-again'] });
  assert.equal(await docs.locator('[data-agent-id="docs-again"]').count(), 0, 'refresh keeps the saved visibility');
  await page.reload(); await post({ ...fixture(), hiddenWorkers: ['docs-again'] });
  assert.equal(await docs.locator('[data-agent-id="docs-again"]').count(), 0, 'a fresh view restores the project preference from the host');
  await hiddenToggle.focus(); await hiddenToggle.press('Enter');
  assert.equal(await hiddenToggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.domain-task-preview[data-agent-id]').count(), 1, 'the hidden view shows only hidden performers');
  await docs.locator('[data-agent-id="docs-again"]').click();
  assert.ok(await detail.locator('.domain-timeline-item').count(), 'hidden performers keep their execution history');
  assert.equal(await detail.locator('[data-hide-worker="docs-again"]').innerText(), '숨김 해제');
  await shot(page, 'performer-hidden-history-800');
  await detail.locator('[data-hide-worker="docs-again"]').click();
  assert.deepEqual(await latestSent('worker.visibility'), { type: 'worker.visibility', agentId: 'docs-again', hidden: false });
  await post({ type: 'worker.visibility.result', hiddenWorkers: [] });
  assert.equal(await hiddenToggle.isVisible(), false);
  assert.equal(await docs.locator('.domain-task-preview').count(), 3);
  await docs.locator('[data-agent-id="docs-now"]').click();
  const sentBeforeHide = await page.evaluate(() => window.sentMessages.length);
  await detail.locator('[data-hide-worker="docs-now"]').click();
  assert.deepEqual(await page.evaluate(n => window.sentMessages.slice(n), sentBeforeHide), [{ type: 'worker.visibility', agentId: 'docs-now', hidden: true }], 'hiding sends no stop, remove, or runtime action');
  await post({ type: 'worker.visibility.result', hiddenWorkers: ['docs-now'] });
  assert.equal(await docs.locator('[data-agent-id="docs-now"]').count(), 0);
  assert.equal(await docs.locator('.domain-summary').innerText(), '실행 중 1 · 완료 2', 'hiding does not change the running state');
  await page.setViewportSize({ width: 360, height: 556 });
  await hiddenToggle.click();
  assert.equal(await hiddenToggle.isVisible(), true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'hidden controls fit the narrow screen');
  await shot(page, 'performer-hidden-360');
  await docs.locator('[data-agent-id="docs-now"]').click();
  await shot(page, 'performer-hidden-detail-360');
  await detail.locator('[data-hide-worker="docs-now"]').click();
  await post({ type: 'worker.visibility.result', hiddenWorkers: [] });
  await page.setViewportSize({ width: 800, height: 1000 });
  await checkDomainScrolling(page);
  await checkDomainParallel(page);
  await checkDomainSessionHistory(page);
  await checkDomainRequestRendering(page);
  await checkDomainCapacity(page);
}

async function checkDomainRequestRendering(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture(), worker = data.team.workers.find(value => value.agentId === 'docs-now');
  const goal = '입력 순서와 무관하게 **안정 위상 정렬**을 구현하고 6개 사례를 각각 3회 실행하십시오.';
  const code = '# Goal\n' + 'preserved_identifier_'.repeat(30) + '\n';
  const instruction = '# Goal\n' + goal + '\n\n# Scope\n출처: message:source-fixture. 원래 권한을 유지합니다.\n\n'
    + '- 독립 작업\n- 의존 관계\n\n| 사례 | 검사 |\n| --- | --- |\n| `case-1` | ' + 'long_identifier_'.repeat(25)
    + ' |\n\n```text\n' + code + '```\n\n# Done\n실제 실행 증거를 제출하십시오.\n\n# Report\n결과와 변경 경로를 보고하십시오.\n\n'
    + '<img src=x onerror="window.requestScriptRan=true">';
  const runs = [
    { runId: 'brief', instruction },
    { runId: 'quoted', instruction: '```md\n# Goal\n인용된 목표\n```\n\n> # Goal\n> 인용문입니다.' },
    { runId: 'korean', instruction: '## 1. 목표\n설정을 복원하십시오.\n\n## 2. 완료 기준\n재열기 통과' },
    { runId: 'scope-only', instruction: '# Scope\n- 전체 범위를 유지하십시오.' }
  ].map((run, index) => ({ ...run, agentId: worker.agentId, sessionId: 'same-session', taskId: 'brief-task', workflowId: 'brief-flow',
    role: 'work', status: 'completed', acceptedAt: `2026-10-16T12:0${3 - index}:00Z`, request: { availability: 'recorded' },
    result: { availability: 'recorded', summary: '검사 완료' }, humanRequest: { agentId: 'main-fixture', runId: 'source-' + run.runId, text: '고용 테스트를 진행하십시오.' } }));
  data.domains.domains = [{ id: 'docs', name: '작업 조율' }];
  data.team.workers = [{ ...worker, availability: 'idle', currentTasks: [], current: [], queued: [], failed: [], holds: [], latestRun: runs[0] }];
  data.entries = [{ id: 'brief-flow', tasks: [{ id: 'brief-task', title: '신규 수행자 고용 시험', domain: 'docs', runs }] }];
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  await post(); await page.locator('[data-domain-id="docs"] .domain-task-preview[data-agent-id]').first().click();
  const detail = page.locator('.domain-detail');
  await openEntries(page);
  const work = detail.locator('[data-run-id="brief"] .domain-history-work');
  // Message 191f9826: an opened execution never folds again, so the whole request follows its goal.
  assert.equal(await detail.locator('.domain-entry details').count(), 0, 'no fold inside an execution');
  assert.equal(await work.locator('.domain-work-goal strong').innerText(), '안정 위상 정렬');
  assert.doesNotMatch(await work.innerText(), /^# Scope$/m, 'headings are rendered, not shown as Markdown');
  assert.ok(!(await work.locator(':is(h1,h2,h3,h4,h5,h6)').allInnerTexts()).includes('Goal'), 'the goal heading gives way to its summary');
  assert.match(await work.innerText(), /6개 사례를 각각 3회/);
  assert.match(await work.innerText(), /실제 실행 증거/, 'the rest of the request is shown, not folded');
  assert.equal(await detail.locator('[data-run-id="quoted"] .domain-work-details').count(), 0, 'Fenced and quoted goals are not summaries');
  assert.equal(await detail.locator('[data-run-id="quoted"] pre code').textContent(), '# Goal\n인용된 목표\n');
  assert.equal(await detail.locator('[data-run-id="korean"] .domain-work-goal').innerText(), '설정을 복원하십시오.');
  assert.equal(await detail.locator('[data-run-id="scope-only"] .domain-work-details').count(), 0, 'A missing goal never hides or invents the scope');
  assert.equal(await detail.locator('[data-run-id="scope-only"] ul li').innerText(), '전체 범위를 유지하십시오.');
  const entryFold = detail.locator('[data-run-id="brief"] .domain-entry'), entrySummary = entryFold.locator(':scope > summary');
  for (const width of [1000, 320]) {
    await page.setViewportSize({ width, height: 750 });
    assert.match(await work.innerText(), /source-fixture[\s\S]*원래 권한[\s\S]*실제 실행 증거[\s\S]*결과와 변경 경로/);
    assert.equal(await work.locator('ul li').count(), 2);
    assert.equal(await work.locator('table tbody tr').count(), 1);
    assert.equal(await work.locator('pre code').textContent(), code);
    assert.equal(await work.locator('img,script,iframe').count(), 0);
    assert.equal(await page.evaluate(() => !!window.requestScriptRan), false);
    assert.ok(await detail.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Wide Markdown stays inside the history pane');
    assert.ok(await work.locator('.maestro-request-table').evaluate(node => node.scrollWidth > node.clientWidth), 'Only the wide table scrolls sideways');
    await work.evaluate(node => node.scrollIntoView({ block: 'start' }));
    await shot(page, 'domain-request-expanded-' + width);
    // The execution is the only fold: its state and the focus on its heading survive a live refresh.
    await entrySummary.focus(); await page.keyboard.press('Enter');
    assert.equal(await entryFold.getAttribute('open'), null);
    await post(); assert.equal(await entryFold.getAttribute('open'), null, 'Closed executions stay closed after refresh');
    assert.equal(await entrySummary.evaluate(node => node === document.activeElement), true, 'Refresh preserves the heading focus');
    await page.keyboard.press('Enter');
    await post(); assert.equal(await entryFold.getAttribute('open'), '', 'Opened executions stay open after refresh');
  }
  const item = detail.locator('[data-run-id="brief"]');
  await item.locator('.work-doc-cards [data-document="request"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'team.run.open').at(-1)),
    { type: 'team.run.open', agentId: worker.agentId, runId: 'brief', document: 'request', raw: true });
  // Message 09869915: the user's message is shown whole; the conductor's run opens no request form.
  assert.equal(await item.getByRole('button', { name: '요청 원문', exact: true }).count(), 0);
}

// Domains are tree nodes: a chevron folds the lines, which hang from an indent guide under it (Human request 2026-10-18).
async function checkDomainTree(page, docs) {
  const toggle = docs.locator('.domain-row-toggle'), lines = docs.locator('.domain-model-lines');
  assert.equal(await page.locator('#domain-center .domain-row-toggle[aria-expanded="true"]').count(), 7, 'every domain starts expanded with one chevron');
  assert.equal(await toggle.getAttribute('aria-controls'), await lines.getAttribute('id'));
  assert.equal(await toggle.getAttribute('aria-label'), '문서 관리');
  const guide = await lines.evaluate(n => { const g = getComputedStyle(n, '::before'), r = n.getBoundingClientRect(); return { top: r.top, height: r.height, guideHeight: parseFloat(g.height) }; });
  assert.equal(guide.guideHeight, guide.height, 'the guide spans every line of the domain');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await docs.locator('.domain-task-preview').count(), 0, 'a folded domain shows no lines');
  assert.equal((await docs.boundingBox()).height, 33, 'a folded domain keeps only its 28px heading');
  assert.match(await docs.locator('.domain-summary').innerText(), /실행 중 1/, 'the folded heading still summarises its states');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('domain-row-toggle')), true, 'focus stays on the chevron across the re-render');
  await shot(page.locator('.domain-table'), 'domain-tree-folded-800');
  await page.keyboard.press('ArrowRight');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'Right unfolds');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.agentId), 'docs-now', 'Right again enters the first line');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.domainToggle), 'docs', 'Left returns to the chevron');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'Left folds');
  await page.keyboard.press('Enter');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'Enter toggles like a button');
  await shot(page.locator('.domain-table'), 'domain-tree-800');
}

async function checkPerformerBounds(row) {
  await row.page().evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const issues = await row.evaluate(node => {
    const box = node.getBoundingClientRect(), issues = [];
    for (const preview of node.querySelectorAll('.domain-task-preview[data-agent-id]')) {
      const r = preview.getBoundingClientRect();
      if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom || r.height !== 22) issues.push('model line bounds');
      let previous;
      for (const cell of [...preview.children].filter(n => n.getClientRects().length)) {
        const c = cell.getBoundingClientRect();
        if (c.width <= 0 || c.left < r.left || c.right > r.right || c.top < r.top || c.bottom > r.bottom) issues.push(cell.className);
        if (previous && c.left < previous.right) issues.push('overlap: ' + cell.className);
        previous = c;
      }
    }
    return issues;
  });
  assert.deepEqual(issues, [], 'every model line and its columns fit without overlap');
}

async function checkListFit(page) {
  const geometry = await page.locator('.domain-list').evaluate(list => {
    const viewport = list.getBoundingClientRect();
    const previews = [...list.querySelectorAll('.domain-task-preview[data-agent-id]')].filter(n => n.getClientRects().length);
    const shown = preview => [...preview.children].filter(n => n.getClientRects().length);
    const columns = previews.length ? shown(previews[0]).map(n => n.getBoundingClientRect().x) : [];
    const headings = [...list.querySelectorAll('.domain-row-top')].map(heading => {
      const box = heading.getBoundingClientRect(), children = [...heading.children].map(n => n.getBoundingClientRect());
      return { height: box.height,
        inside: children.every(r => r.width > 0 && r.left >= viewport.left && r.right <= viewport.right),
        separate: children.every((r, i) => !i || r.left >= children[i - 1].right),
        assignedVisible: heading.lastElementChild.scrollWidth <= heading.lastElementChild.clientWidth };
    });
    const needed = Math.max(0, ...previews.map(preview => preview.querySelector('.domain-performer-info').scrollWidth));
    const table = list.querySelector('.domain-table').getBoundingClientRect().width;
    return { overflow: list.scrollWidth > list.clientWidth, listWidth: list.clientWidth, identity: Math.min(needed, table * .45), headings,
      rows: previews.map(preview => {
        const cells = shown(preview).map(n => n.getBoundingClientRect());
        const chevron = preview.closest('.domain-row-button').querySelector('.domain-row-toggle').getBoundingClientRect();
        const lines = preview.closest('.domain-model-lines'), guide = getComputedStyle(lines, '::before');
        const role = preview.querySelector('.domain-performer-info').firstElementChild.getBoundingClientRect();
        return { widths: cells.map(r => r.width), available: preview.clientWidth,
          indent: role.left + role.width / 2 - (chevron.left + chevron.width / 2), height: preview.getBoundingClientRect().height,
          guide: lines.getBoundingClientRect().left + parseFloat(guide.left) + parseFloat(guide.width) / 2 - (chevron.left + chevron.width / 2),
          aligned: cells.every((r, i) => Math.abs(r.x - columns[i]) < 1),
          inside: cells.every(r => r.left >= viewport.left && r.right <= viewport.right && r.width > 0) };
      }) };
  });
  assert.equal(geometry.overflow, false, 'list fits without horizontal scrolling or clipping');
  for (const heading of geometry.headings) {
    assert.equal(heading.height, 28, 'summary does not increase the heading height');
    assert.ok(heading.inside && heading.separate && heading.assignedVisible, 'summary and complete assigned count fit beside the title without overlap');
  }
  for (const row of geometry.rows) {
    assert.equal(row.indent, 8, 'Each line\'s status dot sits one 8px tree step inside its domain chevron');
    assert.ok(Math.abs(row.guide) <= .5, 'the indent guide runs down from the chevron\'s centre: ' + row.guide);
    assert.equal(row.height, 22, 'Indentation must not add vertical whitespace');
    assert.equal(row.inside, true, 'model, task, activity, elapsed time and status remain inside the viewport');
    assert.equal(row.aligned, true, 'model lines share common column positions');
    // The identity column fits the widest profile and model shown (at most 45%); narrower lists drop activity, then model and time.
    assert.ok(Math.abs(row.widths[0] - geometry.identity) <= 1, 'identity column fits its content: ' + JSON.stringify([row.widths[0], geometry.identity]));
    assert.equal(row.widths.length, geometry.listWidth > 560 ? 4 : geometry.listWidth > 400 ? 3 : 2);
    assert.ok(row.widths[1] >= 40, 'task keeps a readable width');
  }
  assert.ok(await page.locator('#domain-center').evaluate(n => n.scrollWidth <= n.clientWidth));
}

async function checkDomainParallel(page) {
  await page.setViewportSize({ width: 1000, height: 650 });
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture();
  const first = data.team.workers.find(w => w.agentId === 'docs-now');
  first.currentTasks[0].title = '지정된 오류 기록 파일 정리 — ' + 'LongTaskWithoutSpaces'.repeat(8);
  const second = { ...first, agentId: 'docs-parallel', model: 'claude-fable-5-1', provider: 'claude',
    currentTasks: [{ workflowId: 'wf', taskId: 't-docs-parallel', title: '동시에 진행하는 링크 검사', state: 'current' }],
    latestRun: { ...first.latestRun, agentId: 'docs-parallel', runId: 'parallel-run', taskId: 't-docs-parallel' } };
  data.team.workers.push(second, { ...first, agentId: 'docs-idle', availability: 'idle', currentTasks: [], latestRun: undefined, model: undefined });
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  const row = page.locator('.domain-row-button[data-domain-id="docs"]');
  const line = id => row.locator('.domain-task-preview[data-agent-id="' + id + '"]');
  const primary = line('docs-now'), parallel = line('docs-parallel');
  await post();
  assert.equal(await row.locator('.domain-task-preview').count(), 5, 'same-model performers keep distinct lines');
  assert.equal(await row.locator('.domain-performer-model').count(), 5);
  assert.equal(await parallel.locator('.domain-performer-model').innerText(), 'claude-fable-5-1');
  assert.equal(await line('docs-idle').locator('.domain-performer-model').innerText(), '모델 미기록');
  assert.equal(await parallel.locator('.domain-performer-task').innerText(), '동시에 진행하는 링크 검사');
  for (const width of [1000, 838, 800, 465, 360, 320]) {
    await page.setViewportSize({ width, height: 650 });
    await checkPerformerBounds(row); await checkListFit(page);
    assert.ok(await page.locator('.maestro-header').evaluate(n => n.scrollWidth <= n.clientWidth), 'navigation fits the header at ' + width);
    await shot(page.locator('.maestro-header'), 'domain-header-' + width);
    assert.equal(await row.locator('.domain-task-preview:visible').count(), 5, 'every model remains directly visible at ' + width);
    assert.equal((await row.boundingBox()).height, 143);
    await shot(page, 'domain-model-lines-' + width);
  }
  second.removed = true; await post();
  assert.equal(await parallel.count(), 0);
  second.removed = false; await post();
  assert.equal(await parallel.count(), 1, 'live records return without a stale hidden filter');
  await page.setViewportSize({ width: 1000, height: 650 });
  // Snapshot refreshes between pointerdown and click must not swallow a line activation.
  await parallel.hover(); await page.mouse.down(); await post(); await page.mouse.up();
  const detail = page.locator('.domain-detail');
  assert.match(await detail.locator('.domain-acting').innerText(), /동시에 진행하는 링크 검사/);
  assert.equal(await detail.locator('.domain-execution-history').first().getAttribute('data-agent-id'), 'docs-parallel');
  assert.equal(await detail.locator('.domain-execution-history').count(), 1, 'a line opens only its own history');
  assert.equal(await detail.locator('.domain-performer-choice, .domain-performer-more').count(), 0);
  // Another line switches the detail to that performer; there is no domain-wide session selector.
  await primary.click();
  assert.match(await detail.locator('.domain-acting').innerText(), /지정된 오류 기록/);
  assert.deepEqual(await detail.locator('.domain-execution-history').evaluateAll(n => n.map(d => d.dataset.agentId)), ['docs-now']);
  await parallel.click(); await openEntries(page);
  await detail.locator('.domain-timeline-item').filter({ hasText: '동시에 진행하는 링크 검사' }).locator('.work-doc-cards [data-document="result"]').click();
  const result = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'team.run.open').at(-1));
  assert.equal(result.agentId, 'docs-parallel'); assert.equal(result.runId, 'parallel-run');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await parallel.evaluate(n => n === document.activeElement), true, 'closing returns focus to that model line');
  await post();
  assert.equal(await parallel.evaluate(n => n === document.activeElement), true, 'refresh preserves model-line focus');
  await primary.focus(); await primary.press('ArrowDown');
  assert.notEqual(await primary.evaluate(n => n === document.activeElement), true, 'vertical arrows navigate lines');
  await parallel.press('Enter');
  assert.equal(await detail.count(), 1, 'a model line is keyboard accessible');
  await detail.locator('h3').press('Escape');
  second.availability = 'idle'; second.latestRun.status = 'failed'; await post();
  assert.match(await row.locator('.domain-summary').innerText(), /^실패 1 · 실행 중 1/);
  assert.equal(await row.locator('.domain-assigned').innerText(), '배정 5');
  assert.equal(await primary.locator('.domain-performer-state').innerText(), '진행');
  assert.equal(await parallel.locator('.domain-performer-state').innerText(), '실패', 'mixed states remain directly visible');
  second.model = 'claude-long-model-name-for-layout'; await post();
  await page.setViewportSize({ width: 320, height: 650 });
  await checkPerformerBounds(row); await checkListFit(page);
  assert.match(await parallel.getAttribute('title'), /claude-long-model-name-for-layout/);
  // Many models grow the domain vertically; they never need a hidden-number overflow menu.
  for (let i = 0; i < 6; i++) data.team.workers.push({ ...first, agentId: 'many-' + i, availability: 'busy', latestRun: undefined, model: 'model-' + i,
    currentTasks: [{ workflowId: 'wf', taskId: 'many-' + i, title: '동시 작업 ' + i + ' — ' + '긴 작업 지시를 확인합니다. '.repeat(12), state: 'current' }] });
  await page.setViewportSize({ width: 320, height: 402 }); await post();
  assert.equal(await row.locator('.domain-task-preview').count(), 11);
  assert.equal(await page.locator('.domain-performer-more').count(), 0);
  await checkListFit(page);
  await line('many-5').click();
  assert.match(await detail.locator('.domain-acting').innerText(), /동시 작업 5/);
  assert.ok(await detail.evaluate(n => n.scrollWidth <= n.clientWidth));
  assert.ok((await detail.locator('.domain-detail-body').boundingBox()).height > 40, 'history remains usable in a short panel');
  await shot(page, 'domain-model-history-320');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
}

async function checkDomainScrolling(page) {
  const data = fixture();
  for (const worker of data.team.workers) worker.failed = [];
  for (let i = 0; i < 40; i++) data.domains.domains.push({ id: 'scroll-' + i, name: '추가 도메인 ' + i });
  for (let i = 0; i < 30; i++) data.entries[0].tasks.push({
    id: 'history-' + i, domain: 'docs', title: '긴 작업 이력 ' + i + ' — 수행 결과와 제출 증거 확인',
    runs: [{ agentId: 'docs-again', runId: 'history-run-' + i, status: 'completed', updatedAt: '2026-10-13T00:00:00Z',
      result: { summary: '기록을 보존하고 수행 결과를 확인했습니다. '.repeat(8) } }]
  });
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  const list = page.locator('#domain-center .domain-list');
  const history = page.locator('#domain-center .domain-detail-body');
  const detail = page.locator('#domain-center .domain-detail');
  const fixedPositions = () => page.evaluate(() => {
    const top = selector => document.querySelector(selector)?.getBoundingClientRect().top;
    return { toolbar: top('.maestro-header'), detail: top('.domain-detail-head'), acting: top('.domain-acting'),
      outer: document.querySelector('#domain-center').scrollTop, page: document.scrollingElement.scrollTop };
  });
  for (const size of [{ width: 900, height: 600 }, { width: 721, height: 402 }, { width: 465, height: 556 }, { width: 360, height: 300 }]) {
    await page.setViewportSize(size);
    await post();
    await page.locator('#domain-center .domain-row-button[data-domain-id="docs"] .domain-task-preview[data-agent-id="docs-again"]').click();
    const box = await detail.boundingBox();
    assert.ok(box.y + box.height <= size.height + 1, 'the detail fits the viewport at ' + JSON.stringify(size));
    const historySize = await history.evaluate(n => ({ client: n.clientHeight, scroll: n.scrollHeight, panel: n.parentElement.clientHeight }));
    assert.ok(historySize.scroll > historySize.client && historySize.client > 0, 'history really scrolls at ' + JSON.stringify({ ...size, ...historySize }));
    const before = await fixedPositions();
    const leftBefore = await list.evaluate(n => n.scrollTop);
    const firstItemBefore = await detail.locator('.domain-timeline-item').first().boundingBox();
    await history.hover(); await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => document.querySelector('.domain-detail-body').scrollTop > 0);
    assert.deepEqual(await fixedPositions(), before, 'history scroll leaves the toolbar, current performer and outer page fixed');
    assert.equal(await list.evaluate(n => n.scrollTop), leftBefore, 'history scroll leaves the list in place');
    assert.ok((await detail.locator('.domain-timeline-item').first().boundingBox()).y < firstItemBefore.y, 'the history content moves');
    if (size.width > 600) {
      const historyBefore = await history.evaluate(n => n.scrollTop);
      await list.hover({ position: { x: 24, y: 80 } }); await page.mouse.wheel(0, 250);
      await page.waitForFunction(() => document.querySelector('.domain-list').scrollTop > 0);
      assert.equal(await history.evaluate(n => n.scrollTop), historyBefore, 'list scroll leaves history in place');
      assert.deepEqual(await fixedPositions(), before, 'list scroll leaves fixed regions in place');
      const listScrollBeforeResize = await list.evaluate(n => n.scrollTop);
      const resize = detail.getByRole('separator');
      await resize.press('ArrowRight');
      assert.equal(await list.evaluate(n => n.scrollTop), listScrollBeforeResize, 'resizing detail preserves the scrolled list position');
      await resize.press('ArrowLeft');
    }
    await history.focus(); await history.press('End');
    await page.waitForFunction(() => {
      const n = document.querySelector('.domain-detail-body');
      return n.scrollTop === n.scrollHeight - n.clientHeight;
    });
    const historyBeforeRefresh = await history.evaluate(n => n.scrollTop);
    const listBeforeRefresh = await list.evaluate(n => n.scrollTop);
    await post();
    assert.equal(await history.evaluate(n => n.scrollTop), historyBeforeRefresh, 'live refresh preserves history scroll');
    assert.equal(await list.evaluate(n => n.scrollTop), listBeforeRefresh, 'live refresh preserves list scroll');
    assert.equal(await history.evaluate(n => n === document.activeElement), true, 'live refresh preserves keyboard focus');
    assert.ok(await detail.locator('.domain-execution-history .domain-timeline-item').count() > 0, 'performer history remains reachable');
    await shot(page, 'domain-scroll-' + size.width + '-' + size.height);
    assert.ok(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1), 'no outer page overflow');
    assert.ok(await page.locator('#domain-center').evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'no outer horizontal overflow');
    await detail.getByRole('button', { name: '상세 닫기' }).click();
    await list.hover(); await page.mouse.wheel(0, 250);
    await page.waitForFunction(() => document.querySelector('.domain-list').scrollTop > 0);
    assert.equal(await page.locator('#domain-center').evaluate(n => n.scrollTop), 0, 'list-only view scrolls internally');
    await list.evaluate(n => { n.scrollTop = 0; });
  }
}

async function checkDomainSessionHistory(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 1000, height: 750 });
  const data = fixture();
  const base = data.team.workers.find(w => w.agentId === 'docs-now');
  const makeRun = (runId, agentId, sessionId, taskId, index, extra = {}) => ({ runId, agentId, sessionId, taskId, workflowId: 'wf', role: 'work', provider: 'codex', model: base.model,
    status: 'completed', acceptedAt: `2026-10-13T10:0${index}:00Z`, attempt: index + 1, instruction: '이 실행의 작업 내용 ' + runId,
    request: { availability: 'recorded' }, result: { availability: 'recorded', summary: '이 실행의 결과 ' + runId },
    humanRequest: { agentId: 'main-source', runId: 'source-' + runId, text: '사용자 원문 ' + runId }, ...extra });
  const runs = [makeRun('one', 'docs-now', 'shared', 'same', 0), makeRun('retry', 'docs-now', 'shared', 'same', 1),
    makeRun('new-session', 'docs-now', 'new', 'other', 2), makeRun('other-worker', 'docs-two', 'shared', 'same', 3),
    makeRun('unknown-one', 'docs-now', undefined, 'other', 4, { request: { availability: 'missing' }, result: { availability: 'missing' } }),
    makeRun('unknown-two', 'docs-now', undefined, 'other', 5, { status: 'running', request: { availability: 'missing' }, result: { availability: 'missing' }, humanRequest: undefined })];
  data.domains.domains = [{ id: 'docs', name: '문서 관리' }];
  data.team.workers = [{ ...base, availability: 'busy', failed: [], currentTasks: undefined, current: [{ workflowId: 'wf', taskId: 'other', title: '다른 작업', state: 'current' }], latestRun: runs[5] },
    { ...base, agentId: 'docs-two', availability: 'idle', failed: [], currentTasks: [], latestRun: runs[3] }];
  data.entries = [{ id: 'wf', title: '이력', tasks: [{ id: 'same', title: '같은 제목', domain: 'docs', description: '현재 설명으로 과거 실행을 덮어쓰면 안 됩니다', runs: runs.filter(r => r.taskId === 'same') },
    { id: 'other', title: '다른 작업', domain: 'docs', runs: runs.filter(r => r.taskId === 'other') }] }];
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  await post();
  const row = page.locator('[data-domain-id="docs"]');
  assert.equal(await row.locator('.domain-tag').innerText(), '문서 관리');
  assert.equal(await row.locator('.domain-task-preview[data-agent-id=docs-now] .domain-performer-task').innerText(), '다른 작업', 'production current-task projection is visible');
  assert.equal(await row.locator('.domain-row-toggle').getAttribute('aria-expanded'), 'true', 'the tree chevron marks the domain heading');
  const detail = page.locator('.domain-detail');
  await row.locator('.domain-task-preview[data-agent-id="docs-two"]').click();
  assert.equal(await detail.locator('.domain-execution-history[data-agent-id="docs-two"] .domain-timeline-item').count(), 1, 'history is scoped by performer');
  assert.equal(await detail.locator('.domain-execution-history').count(), 1);
  await row.locator('.domain-task-preview[data-agent-id="docs-now"]').click();
  const first = detail;
  // Message 6a76ac92: one performer is one model session, so its executions form one list without session headings.
  assert.equal(await detail.locator('.domain-execution-history').count(), 1, 'one history list for the performer');
  assert.equal(await detail.locator('.domain-detail-body > details').count(), 0, 'no session headings remain');
  assert.equal(await detail.locator('.domain-timeline-item').count(), 5, 'no attempts of this performer disappear');
  assert.deepEqual(await detail.locator('.domain-timeline-item').evaluateAll(n => n.map(i => i.dataset.runId)), ['unknown-two', 'unknown-one', 'new-session', 'retry', 'one'], 'newest first across sessions');
  const retry = detail.locator('[data-run-id="retry"]');
  // Message 444166ea: executions start folded to their heading and stated result; only the running one starts open.
  assert.deepEqual(await detail.locator('.domain-timeline-item').evaluateAll(n => n.map(i => [i.classList.contains('domain-timeline-current'), i.querySelector('.domain-entry').open])),
    [[true, true], [false, false], [false, false], [false, false], [false, false]], 'only the running execution starts open');
  assert.equal(await retry.locator('.domain-entry-outcome').innerText(), '이 실행의 결과 retry');
  await openEntries(page);
  // Message 6c7de5cf: the work report and the work request are cards of their own after the user request.
  assert.deepEqual(await retry.locator('.domain-history-fields > dt > span').allInnerTexts(), ['사용자 요청']);
  assert.deepEqual(await retry.locator('.work-doc-card .work-doc-kind').allInnerTexts(), ['수행보고서', '수행요청서'], 'the result follows the request');
  assert.equal(await retry.locator('.work-doc-card details').count(), 0, 'a card never folds inside the opened execution');
  assert.match(await retry.locator('.domain-history-work').innerText(), /이 실행의 작업 내용 retry/);
  assert.match(await retry.locator('.domain-history-request').innerText(), /사용자 원문 retry/);
  assert.equal(await retry.locator('.domain-timeline-result').innerText(), '이 실행의 결과 retry');
  // A shown run's full report is read once and rendered as the chat renders an answer; a failed read keeps the summary's place.
  const resultRequests = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'team.run.result').map(m => m.runId));
  assert.deepEqual((await resultRequests()).filter(id => id === 'retry'), ['retry']);
  assert.ok(!(await resultRequests()).includes('unknown-one'), 'a missing report is not requested');
  const reply = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { type: 'team.run.result', agentId: 'docs-now', ...message });
  const structuredReport = 'Title: 한 줄 파일 생성\n\n## Summary\n\n완료했습니다.\n\n## Results\n\n| 항목 | 결과 |\n|---|---|\n| 렌더링 | **정상** |\n\n## Evidence\n\n자체 점검 통과.\n\n## Follow-up\n\n없음';
  await reply({ runId: 'retry', text: structuredReport });
  // An opened execution shows its whole report; the folded heading carries the stated outcome.
  const transcript = retry.locator('.domain-timeline-result .domain-result-transcript .message-assistant .message-content.markdown-body');
  assert.deepEqual(await transcript.locator('h2').allTextContents(), ['Summary', 'Results', 'Evidence', 'Follow-up']);
  assert.equal(await transcript.locator('table td strong').innerText(), '정상');
  await reply({ runId: 'one', error: 'boom' });
  assert.equal(await detail.locator('[data-run-id="one"] .domain-timeline-result').innerText(), '이 실행의 결과 one');
  await post();
  assert.equal(await transcript.locator('h2').first().innerText(), 'Summary', 'a refresh keeps the rendered report without asking again');
  assert.deepEqual((await resultRequests()).filter(id => id === 'retry'), ['retry']);
  assert.equal(await retry.locator('.work-doc-card[data-kind="report"]').count(), 1, 'the existing report card is reused without nesting');
  assert.equal(await retry.locator('.work-doc-card[data-kind="report"] .work-doc-title').innerText(), '한 줄 파일 생성');
  assert.deepEqual(await transcript.locator('h2').allTextContents(), ['Summary', 'Results', 'Evidence', 'Follow-up']);
  assert.ok(!(await transcript.innerText()).includes('Title:'));
  // Every execution's folded heading opens its request and report beside the title without folding it (message 5bb73e27).
  const entry = detail.locator('[data-run-id="one"] .domain-entry');
  assert.deepEqual(await entry.locator('.domain-entry-documents button').allInnerTexts(), ['요청서', '보고서']);
  const wasOpen = await entry.evaluate(n => n.open);
  // Both open as modals of one fixed size (message ba128904): the request through the host's request view, the report here.
  await entry.locator('.domain-entry-documents [data-document="request"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'team.run.open').at(-1)),
    { type: 'team.run.open', agentId: 'docs-now', runId: 'one', document: 'request' });
  assert.equal(await entry.evaluate(n => n.open), wasOpen, 'the heading buttons do not fold or unfold the execution');
  await entry.locator('.domain-entry-documents [data-document="result"]').click();
  const modal = page.locator('dialog.domain-report-view[open]');
  assert.equal(await modal.locator('h2').innerText(), await entry.locator('.domain-timeline-head > strong').innerText());
  assert.equal(await entry.evaluate(n => n.open), wasOpen, 'the heading buttons do not fold or unfold the execution');
  assert.equal(await modal.locator('.domain-report-body').innerText(), '보고서를 읽지 못했습니다.');
  const shortBox = await modal.boundingBox();
  await modal.getByRole('button', { name: '닫기' }).click();
  await page.locator('dialog.domain-report-view').waitFor({ state: 'detached' });
  // A longer rendered report opens in exactly the same box.
  await retry.locator('.domain-entry-documents [data-document="result"]').click();
  assert.equal(await modal.locator('.work-doc-card[data-kind="report"]').count(), 1, 'the standalone report modal also renders one card');
  assert.equal(await modal.locator('.work-doc-title').innerText(), '한 줄 파일 생성');
  assert.equal(await modal.locator('.domain-report-body table td strong').innerText(), '정상');
  const longBox = await modal.boundingBox();
  assert.deepEqual([longBox.width, longBox.height], [shortBox.width, shortBox.height], 'the modal size does not follow its content');
  await shot(modal, 'domain-report-modal');
  await page.keyboard.press('Escape');
  await page.locator('dialog.domain-report-view').waitFor({ state: 'detached' });
  await reply({ runId: 'new-session', text: '## 자유 형식 보고서\n\n본문입니다.' });
  await detail.locator('[data-run-id="new-session"] .domain-entry-documents [data-document="result"]').click();
  assert.equal(await modal.locator('.work-doc-card[data-kind="report"]').count(), 1, 'a report opened from its execution is a card even without standard headings');
  assert.equal(await modal.locator('.work-doc-body h2').innerText(), '자유 형식 보고서');
  await shot(modal, 'domain-report-modal-freeform');
  await page.keyboard.press('Escape');
  await page.locator('dialog.domain-report-view').waitFor({ state: 'detached' });
  // The host answers the request button with its request view: the same fixed box, short or long.
  for (const goal of ['짧은 목표', '긴 목표 '.repeat(400)]) {
    await page.evaluate(view => window.dispatchEvent(new MessageEvent('message', { data: { type: 'request.view', view } })),
      { title: '같은 제목', agentId: 'docs-now', runId: 'one', fields: { goal, scope: '### Do\n- 지정 파일 1개 생성\n### Do not\n- 다른 파일 변경\n- 커밋' }, changes: [], original: '원문', metadata: '기록' });
    const requestBox = await page.locator('dialog.maestro-request-view[open]').boundingBox();
    // Scope's English Do / Do not subheadings show in the UI language (message 3e21c9f0).
    assert.deepEqual(await page.locator('dialog.maestro-request-view[open] #request-panel-0 .maestro-request-markdown h3').allInnerTexts(), ['해야 할 것', '하지 말아야 할 것']);
    if (process.env.REQUEST_VIEW_EVIDENCE && goal.length < 10) await page.screenshot({ path: path.join(process.env.REQUEST_VIEW_EVIDENCE, 'domain-request-scope.png') });
    assert.deepEqual([requestBox.width, requestBox.height], [shortBox.width, shortBox.height], 'request and report modals share one fixed size');
    if (goal.length > 10) await shot(page.locator('dialog.maestro-request-view[open]'), 'domain-request-modal-long');
    await page.keyboard.press('Escape');
    await page.locator('dialog.maestro-request-view').waitFor({ state: 'detached' });
  }
  assert.equal(await detail.locator('[data-run-id="unknown-one"] .domain-entry-documents').count(), 0, 'no buttons for documents that do not exist');
  await shot(detail, 'domain-entry-documents');
  for (const document of ['request', 'result']) {
    await retry.locator('.work-doc-cards [data-document="' + document + '"]').click();
    const sent = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'team.run.open').at(-1));
    assert.deepEqual(sent, { type: 'team.run.open', agentId: 'docs-now', runId: 'retry', document, raw: true });
  }
  assert.equal(await detail.locator('[data-run-id="unknown-one"] [data-document]').count(), 0, 'missing documents have no fake links');
  assert.match(await detail.locator('[data-run-id="unknown-two"]').innerText(), /보고서 작성 전/);
  assert.doesNotMatch(await detail.locator('[data-run-id="unknown-two"] .domain-history-request').innerText(), /사용자 원문/);
  await shot(page, 'domain-session-history-1000');
  await page.setViewportSize({ width: 360, height: 650 });
  assert.ok(await detail.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'session history fits narrow screens');
  await shot(page, 'domain-session-history-360');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  await page.evaluate(() => { window.saved.centerViewVersion = 2; window.saved.centerView = 'workers'; sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)); });
  await page.reload(); await post();
  assert.equal(await page.locator('#domain-center').isVisible(), true, 'old saved tabs migrate to unified domains');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.center.selection', workflowId: 'wf', taskId: 'same' } })));
  assert.equal(await page.locator('.domain-detail').isVisible(), true, 'incoming task navigation opens its domain');
  assert.equal(await page.locator('.domain-timeline-item[aria-current="true"]').getAttribute('data-task-id'), 'same');
  assert.equal(await page.locator('.domain-timeline-item[aria-current="true"]').evaluate(n => n === document.activeElement), true, 'requested task receives focus');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
}

async function checkDomainCapacity(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture();
  const config = data.domains.domains.find(d => d.id === 'docs');
  Object.assign(config, { maxSessions: 2, operatingAgentIds: ['docs-now', 'docs-again'] });
  const post = value => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), value);
  await post(data);
  const row = page.locator('.domain-row-button[data-domain-id="docs"]');
  assert.equal(await row.locator('.domain-task-preview[data-agent-id]').count(), 2, 'archived performers leave the operating model lines');
  assert.match(await row.locator('.domain-row-title').getAttribute('title'), /운영 세션 2 \/ 2/);
  assert.match(await row.locator('.domain-task-preview[data-agent-id=docs-now]').getAttribute('title'), /gpt-6-luna/);
  const chevrons = await page.locator('.domain-row-toggle').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).color));
  assert.equal(new Set(chevrons).size, 1, 'domain chevrons share one neutral colour');
  for (const width of [320, 360, 1000]) {
    await page.setViewportSize({ width, height: 650 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await checkListFit(page);
    assert.equal(Math.round((await row.boundingBox()).height), 77);
  }
  await row.locator('.domain-task-preview[data-agent-id]').first().click();
  const detail = page.locator('.domain-detail');
  assert.equal(await detail.locator('.domain-execution-history').count(), 1, 'the first line opens its own session');
  await post(data);
  assert.equal(await detail.locator('.domain-execution-history').count(), 1, 'refresh keeps the chosen performer');
  // The session cap moved to Settings → Domains; the performer detail has no domain settings.
  assert.equal(await detail.getByRole('spinbutton', { name: '최대 운영 세션' }).count(), 0, 'no domain settings in the performer detail');
  Object.assign(config, { maxSessions: 1, operatingAgentIds: ['docs-now'] }); data.domains.revision = 2;
  await post(data);
  assert.equal(await row.locator('.domain-task-preview[data-agent-id]').count(), 1, 'a lower cap from settings narrows the operating lines');
  assert.equal(await detail.locator('.domain-execution-history').count(), 1);
  await shot(page, 'domain-all-sessions-capacity-1000');
  await page.setViewportSize({ width: 320, height: 650 });
  assert.ok(await detail.evaluate(n => n.scrollWidth <= n.clientWidth + 1));
  await shot(page, 'domain-all-sessions-capacity-320');
  await page.evaluate(() => {
    document.body.className = 'vscode-light';
    const colors = { '--vscode-editor-background': '#ffffff', '--vscode-foreground': '#333333', '--vscode-editor-foreground': '#333333',
      '--vscode-descriptionForeground': '#616161', '--vscode-input-background': '#ffffff', '--vscode-panel-border': '#cccccc', '--vscode-textLink-foreground': '#005a9c',
      '--vscode-editorWidget-background': '#f3f3f3' };
    for (const [key, value] of Object.entries(colors)) document.documentElement.style.setProperty(key, value);
  });
  const contrast = await page.locator('.domain-detail .domain-tag, .domain-detail .domain-performer-choice').evaluateAll(nodes => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const ctx = canvas.getContext('2d');
    const rgb = color => { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const luminance = channels => channels.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    return nodes.map(n => { const style = getComputedStyle(n), a = luminance(rgb(style.color)), b = luminance(rgb(style.backgroundColor)); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); });
  });
  assert.ok(contrast.every(value => value >= 4.5), 'domain and state labels stay readable in light theme: ' + contrast.join(', '));
  await shot(page, 'domain-all-sessions-light-320');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  await page.setViewportSize({ width: 800, height: 650 });
  await shot(page.locator('.domain-table'), 'domain-list-light-800');

  await page.goto(new URL('/center?lang=en', page.url()).href);
  await post(fixture());
  for (const width of [800, 320]) {
    await page.setViewportSize({ width, height: 650 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const row of await page.locator('.domain-row-button').all()) {
      if (await row.locator('.domain-performer-task').count()) await checkPerformerBounds(row);
    }
    await shot(page.locator('.domain-table'), 'domain-list-en-' + width);
  }

}

async function checkResolverMenu(page) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async value => { await page.evaluate(value => window.postMessage(value, '*'), value); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct'] };
  await emit({ type: 'host.initialize', panelId: 'resolver', role: 'main', title: 'Main', model: 'gpt-6-astra', reasoning: 'medium', agentModels: { work: { model: 'gpt-6.1-sol', reasoningEffort: 'high' } }, runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  await emit({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna', 'claude-fable-5-1', 'claude-opus-5-5'] });
  await emit({ type: 'agent.defaults', settings: { global: {}, project: { main: { model: 'gpt-6-astra' }, work: { model: 'gpt-6.1-sol' } }, projectAvailable: true } });
  await page.locator('#model-button').click();
  // The model menu lists this chat's rows directly.
  const row = page.locator('#model-menu .agent-model-row[data-agent-role="resolver"]');
  assert.equal(await row.count(), 1, 'the chat menu has a Resolver row');
  assert.match(await row.locator('button[data-field="model"]').innerText(), /gpt-6-astra/i, 'Codex chat shows the gpt-6-astra default');
  await shot(page.locator('#model-menu'), 'resolver-chat-menu-codex-default');
  await row.locator('button[data-field="model"]').click();
  await row.locator('[data-vendor="anthropic"]').click();
  await row.locator('.model-picker-option[data-value="claude-fable-5-1"]').click();
  const saved = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'composer.settings').at(-1));
  assert.equal(saved?.agentModels?.resolver?.model, 'claude-fable-5-1', 'an explicit Resolver is saved with the chat');
  await page.keyboard.press('Escape');
  await page.locator('#model-button').click();
  assert.match(await page.locator('#model-menu .agent-model-row[data-agent-role="resolver"] button[data-field="model"]').innerText(), /claude-fable-5-1/i, 'reopened: the explicit value is kept');
  await shot(page.locator('#model-menu'), 'resolver-chat-menu-explicit');
}
async function checkDomainPalette(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture();
  data.domains.domains.push({ id: 'build', name: '빌드 도구' });
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const tags = page.locator('.domain-list .domain-tag');
  assert.equal(await tags.count(), 8);
  // Domains carry no colour of their own (Human request 2026-10-18): every heading shares one neutral marker.
  assert.equal(await page.locator('[data-tone]').count(), 0, 'no per-domain tone');
  const extraNames = ['인증', '데이터 저장', '검색', '알림', '모니터링', '분석', '이미지', '영상', '음성', '번역', '일정', '메일', '보안', '네트워크', '캐시', '백업', '동기화', '결제', '보고서', '설정', '접근성', '자동화', '연동', '운영'];
  data.domains.domains.push(...extraNames.map((name, i) => ({ id: `extra-${i}`, name })));
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  assert.equal(await tags.count(), 32);
  assert.ok(await page.locator('.domain-task-preview').count() > 0, 'Check real populated domain rows');
  for (const [theme, background, foreground] of [['vscode-dark', '#181818', '#cccccc'], ['vscode-light', '#ffffff', '#333333']]) {
    await page.evaluate(({ theme, background, foreground }) => {
      document.body.className = theme;
      for (const [key, value] of Object.entries({ '--vscode-terminal-background': background, '--vscode-editor-background': background, '--vscode-foreground': foreground, '--vscode-editor-foreground': foreground })) document.documentElement.style.setProperty(key, value);
    }, { theme, background, foreground });
    const measured = await tags.evaluateAll((nodes, background) => {
      const ctx = document.createElement('canvas').getContext('2d');
      const luminance = color => {
        ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
          .map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
          .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      };
      return nodes.map(n => {
        const s = getComputedStyle(n), a = luminance(s.color), b = luminance(background);
        const chevron = getComputedStyle(n.closest('.domain-row-top').querySelector('.domain-row-toggle'));
        return { color: s.color, chevron: chevron.color, markerWidth: s.borderInlineStartWidth, topWidth: s.borderTopWidth, rightWidth: s.borderRightWidth, bottomWidth: s.borderBottomWidth, background: s.backgroundColor, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
      });
    }, background);
    assert.equal(new Set(measured.map(n => n.chevron)).size, 1, 'every domain chevron uses the same neutral colour');
    assert.equal(new Set(measured.map(n => n.color)).size, 1, 'Domain titles use the same neutral text color');
    assert.ok(measured.every(n => n.background === 'rgba(0, 0, 0, 0)'), 'Labels preserve the black/light canvas');
    assert.ok(measured.every(n => n.markerWidth === '0px' && n.topWidth === '0px' && n.rightWidth === '0px' && n.bottomWidth === '0px'), 'The chevron, not an edge marker, leads the heading');
    const guides = await page.locator('.domain-model-lines:not([hidden])').evaluateAll(nodes => nodes.map(n => { const g = getComputedStyle(n, '::before'); return [g.backgroundColor, g.width]; }));
    assert.ok(guides.length && guides.every(([color, width]) => color === guides[0][0] && color !== 'rgba(0, 0, 0, 0)' && width === '1px'), 'every domain draws one visible 1px indent guide');
    assert.ok(measured.every(n => n.contrast >= 4.5), JSON.stringify(measured));
    const roles = await page.locator('.domain-performer-role').evaluateAll(nodes => nodes.map(n => {
      const style = getComputedStyle(n);
      return { border: style.borderTopWidth, color: style.color, role: n.dataset.agentRole };
    }));
    assert.ok(roles.every(n => n.border === '0px'), 'Roles have no badge outlines');
    const roleColors = new Map(roles.map(n => [n.role, n.color]));
    assert.ok(roles.every(n => roleColors.get(n.role) === n.color), 'each role keeps one text colour');
    assert.equal(new Set(roleColors.values()).size, roleColors.size, 'different roles use different text colours');
    const providers = await page.locator('.domain-performer-model[data-provider]').evaluateAll(nodes => nodes.map(n => [n.dataset.provider, getComputedStyle(n).color]));
    assert.ok(providers.length && providers.every(([p, c]) => providers.find(([q]) => q === p)[1] === c), 'each provider keeps one model colour');
    assert.ok(await page.locator('.domain-row-button').evaluateAll(nodes => nodes.every(n => {
      const style = getComputedStyle(n);
      return style.borderBottomWidth === '1px' && style.borderBottomStyle === 'solid' && style.borderBottomColor !== 'rgba(0, 0, 0, 0)';
    })), 'Domain groups have visible horizontal separators without extra spacing');
    assert.ok(await page.locator('.domain-row-top').evaluateAll(nodes => nodes.every(n => getComputedStyle(n).backgroundColor === 'rgba(0, 0, 0, 0)')), 'No repeated filled heading bands');
    assert.equal(await page.locator('#domain-center').evaluate(n => getComputedStyle(n).backgroundColor), theme === 'vscode-dark' ? 'rgb(24, 24, 24)' : 'rgb(255, 255, 255)');
    for (const width of [800, 360]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.locator('.domain-table').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
      const list = page.locator('.domain-list');
      await list.evaluate(n => { n.scrollTop = 0; });
      await shot(list, `domain-palette-${theme}-${width}-top`);
      await list.evaluate(n => { n.scrollTop = n.scrollHeight; });
      await shot(list, `domain-palette-${theme}-${width}-bottom`);
      await list.evaluate(n => { n.scrollTop = 0; });
    }
  }
  await page.evaluate(() => {
    document.body.className = 'vscode-high-contrast';
    document.documentElement.style.setProperty('--vscode-foreground', '#ffffff');
    document.documentElement.style.setProperty('--vscode-contrastBorder', '#ffff00');
  });
  assert.equal(await tags.first().evaluate(n => getComputedStyle(n).color), 'rgb(255, 255, 255)');
  assert.equal(await page.locator('.domain-list .domain-row-toggle').first().evaluate(n => getComputedStyle(n).color), 'rgb(255, 255, 255)', 'high contrast: the chevron keeps the host text colour');
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(new Set(await tags.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).color))).size, 1);
  await page.emulateMedia({ forcedColors: 'none' });
  data.domains.domains.push(...Array.from({ length: 8 }, (_, i) => ({ id: `overflow-${i}`, name: `추가 도메인 ${i + 1}` })));
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  assert.equal(await tags.count(), 40);
}
module.exports = { checkDomainCenter, checkResolverMenu, checkDomainRequestRendering, checkDomainPalette };
