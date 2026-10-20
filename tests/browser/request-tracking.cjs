const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { setFlowFilter } = require('./control-toolbar.cjs');

// Browser fixture check: the host's flow store and request ledger are the real modules run in Node; the chat and the
// conductor screen receive the same records they would receive from the extension host. Synthetic identities only.
async function checkRequestTracking(page) {
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { MessageFlowStore } = await importTypeScript('src/modules/chat/message-flow.ts');
  const { trackRequests } = await importTypeScript('src/modules/chat/request-ledger.ts');
  const evidence = artifactDirectory('request-tracking', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(evidence, { recursive: true });
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const chatId = 'main-chat';
  const now = Date.now();
  const at = minutesAgo => new Date(now - minutesAgo * 60_000).toISOString();
  const runId = (minutesAgo, tag) => { const d = new Date(now - minutesAgo * 60_000);
    return 'run-' + d.toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})Z$/, '$1000Z').replace('Z', 'Z') + '-' + tag; };
  const ids = { a: runId(50, 'pdf'), c: runId(30, 'theme'), q: runId(25, 'deploy'), f: runId(20, 'lint'), r: runId(15, 'review') };
  // One conversation that moves across topics; every user message is recorded the way the chat records it.
  const messages = [
    ['pdf-export', 50, 'PDF 내보내기 기능 추가해 줘'],
    ['dark-theme', 40, '다크 테마 색상도 정리해 줘'],
    ['sidebar', 30, '사이드바 너비 조절 기능 넣어 줘'],
    ['deploy', 25, '배포 스크립트 검토하고 진행 여부 물어봐'],
    ['lint', 20, '린트 경고 정리해 줘'],
    ['review', 15, '로그 화면 문구 검토해 줘'],
    ['sidebar-fix', 10, '아 사이드바는 오른쪽에 붙여 줘'],
    // Pre-start phases: an interview proposal waiting for Yes/No and a planning conversation still being organized.
    ['interview-topic', 9, '알림 설정 화면 인터뷰 진행해 줘', { businessMode: 'interview' }],
    ['plan-ideas', 8, '다음 분기 기능 아이디어 기획 메모', { businessMode: 'planning' }]
  ];
  let store = new MessageFlowStore();
  const route = (messageId, minutesAgo, text, extra = {}) => ({ messageId, producer: 'chat', revision: 1, observedAt: at(minutesAgo), status: 'completed',
    agentId: 'main-a', request: text, ...extra });
  for (const [messageId, minutesAgo, text, extra] of messages) {
    store.record(chatId, '메인 대화', { route: route(messageId, minutesAgo, text, messageId === 'sidebar-fix' ? { follows: ids.c, followKind: 'continue' } : extra || {}) });
  }
  const run = (id, messageIds, status, extra = {}) => ({ agentId: 'main-a', runId: id, request: '', messageIds, status, text: '', final: status !== 'running', conflicts: [], ...extra });
  let revision = 0;
  const record = r => store.record(chatId, '메인 대화', { output: { id: 'output-' + r.runId, producer: 'chat', revision: ++revision, runs: [r] } });
  record(run(ids.a, ['pdf-export'], 'completed', { text: '작업을 위임했습니다.' }));
  record(run(ids.c, ['sidebar'], 'running'));
  record(run(ids.q, ['deploy'], 'needs-human-decision', { text: '배포 스크립트를 검토했습니다. 운영 서버에 바로 배포할까요?' }));
  record(run(ids.f, ['lint'], 'failed', { text: '린트 실행 실패: eslint 설정을 찾을 수 없습니다.' }));
  record(run(ids.r, ['review'], 'completed', { text: '문구 세 곳을 검토했습니다. 수정안은 다음과 같습니다.' }));
  record(run(runId(9, 'interview'), ['interview-topic'], 'needs-human-decision', { text: '알림 설정의 범위를 정리했습니다. 이 범위로 인터뷰를 시작할까요? (Yes/No)' }));
  record(run(runId(8, 'plan'), ['plan-ideas'], 'running'));
  // "dark-theme" was routed to a session but no run carried it: it was never started.
  const task = (status, finishedMinutesAgo) => ({ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [{ id: 'pdf-impl', title: 'PDF 내보내기 구현', workStatus: status,
    runs: [{ role: 'work', agentId: 'worker-pdf', runId: runId(45, 'impl'), parentRunId: ids.a, status, ...(finishedMinutesAgo ? { finishedAt: at(finishedMinutesAgo) } : { startedAt: at(45) }) }] }] });
  let entries = [task('running')];
  const requests = () => trackRequests({ flows: store.snapshot(), entries, now });

  // --- Chat window ---
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await emit({ type: 'host.initialize', panelId: chatId, role: 'main', runtimeAvailable: true });
  await emit({ type: 'session.bound', agentId: 'main-a', conversationId: 'conversation-1', reset: true });
  for (const [messageId, , text] of messages) await emit({ type: 'chat.started', id: messageId, text, attachments: [], submission: { taskMode: 'orchestrate' } });
  for (const output of store.snapshot()[0].outputs) await emit({ type: 'chat.output', output });
  await emit({ type: 'run.state', running: false });
  // The chat carries no open-request list of its own: nothing occupies the area above the composer, whatever is open.
  await emit({ type: 'requests.state', requests: requests() });
  const noList = () => page.evaluate(() => ({ list: document.querySelectorAll('.request-tracker, .request-tracker-list, .request-tracker-item, #request-tracker-mount').length,
    summary: document.body.innerText.includes('미완료 요청'), region: Math.round(document.querySelector('.composer-region').getBoundingClientRect().height) }));
  const chatArea = await noList();
  assert.deepEqual({ list: chatArea.list, summary: chatArea.summary }, { list: 0, summary: false }, 'No separate open-request area in the chat: ' + JSON.stringify(chatArea));
  console.log('chat-composer-region-1280', chatArea.region);
  await page.screenshot({ path: path.join(evidence, 'chat-no-request-area-1280.png') });

  // The conductor graph still asks the chat to show an original message or a pending question.
  await emit({ type: 'requests.reveal', chatId, messageId: 'dark-theme', runIds: [] });
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.id), 'dark-theme');
  assert.equal(await page.locator('.message[data-id="dark-theme"]').evaluate(element => element.classList.contains('request-revealed')), true);
  await emit({ type: 'requests.reveal', chatId, messageId: 'deploy', runIds: [ids.q], focus: 'decision' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'prompt', 'Answering is written in the chat composer; nothing is sent for the Human');
  assert.equal(await page.locator('.message-assistant.request-revealed').evaluate(element => element.textContent.includes('운영 서버에 바로 배포할까요')), true);
  // The host records a confirmation; the request leaves the open set and no list reappears.
  assert.equal(store.acknowledge(chatId, 'review'), true);
  await emit({ type: 'requests.state', requests: requests() });
  assert.equal((await noList()).list, 0);
  await page.setViewportSize({ width: 360, height: 720 });
  assert.equal((await noList()).list, 0);
  await page.screenshot({ path: path.join(evidence, 'chat-no-request-area-360.png') });
  // Reentering the chat with the requests still open does not bring the area back.
  await page.reload(); await emit({ type: 'host.initialize', panelId: chatId, role: 'main', runtimeAvailable: true });
  await emit({ type: 'requests.state', requests: requests() });
  assert.equal((await noList()).list, 0, 'The area does not reappear after reentering');
  // What the chat's list used to show, now read from the same records the graph draws.
  const chatRows = { 'dark-theme': { stage: '◔ 대기 · 정체', meta: '다음: 지휘자 · 세션 실행 대기' }, 'interview-topic': { stage: '◔ 대기', meta: '다음: 사용자 · 인터뷰' },
    'plan-ideas': { stage: '◌ 진행 중', meta: '다음: 지휘자 · 지휘자가 기획 내용 정리 중' }, deploy: { stage: '◔ 대기', meta: '다음: 사용자 · 지휘자가 답변을 기다림' },
    'pdf-export': { stage: '◔ 대기', meta: '다음: 수행자 · 수행자 작업 중' }, sidebar: { stage: '◌ 진행 중', meta: '다음: 지휘자 · 지휘자 처리 중' }, lint: { stage: '! 실패', meta: '다음: 사용자 · 실행 실패' } };
  await page.setViewportSize({ width: 1280, height: 820 });

  // --- Conductor screen: the same records drawn inside the conductor graph itself (no second list) ---
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await emit({ type: 'control.center.project', view: 'flow' });
  assert.ok((await sent('requests.request')).length >= 1, 'Opening the conductor screen asks for the tracked requests');
  await emit({ type: 'control.flow.snapshot', chats: store.snapshot() });
  await emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [] } });
  // A request the ledger tracks but whose route and run never reached this screen (another chat, nothing started yet).
  const unlinked = { id: JSON.stringify(['message', 'other-chat', 'queued-elsewhere']), chatId: 'other-chat', chatTitle: '다른 대화', messageId: 'queued-elsewhere',
    text: '다른 대화에서 보낸 알림 문구 요청', corrections: [], runs: [], tasks: 0, stage: 'not-started', next: 'conductor', reason: 'queued', updatedAt: at(2), stalled: false, evidence: 'none' };
  await emit({ type: 'requests.state', requests: [...requests(), unlinked] });
  const board = page.locator('#control-flow'), graph = board.locator('.flow-graph'), bar = board.locator('.flow-request-bar');
  assert.equal(await board.locator('.request-tracker, .request-tracker-item').count(), 0, 'The conductor screen has no separate request list above its graph');
  const cards = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#control-flow .flow-graph [data-kind="request"]')]
    .map(node => [JSON.parse(node.dataset.nodeId)[2], { status: node.dataset.status, state: node.querySelector('.flow-node-state')?.textContent,
      label: node.getAttribute('aria-label'), top: node.getBoundingClientRect().top }])));
  const graphDensity = () => page.evaluate(() => {
    const box = document.querySelector('#control-flow .flow-viewport').getBoundingClientRect();
    const items = [...document.querySelectorAll('#control-flow .flow-graph [data-kind="request"]')].map(node => node.getBoundingClientRect());
    return { requests: items.length, visible: items.filter(r => r.top >= box.top - 1 && r.bottom <= box.bottom + 1).length,
      rowHeight: Math.round(items.reduce((a, r) => a + r.height, 0) / items.length * 10) / 10, viewportHeight: Math.round(box.height) };
  });
  // Header: everything above the diagram (the page's own top bar excluded) at this width.
  const headerHeight = () => page.evaluate(() => Math.round((document.querySelector('#control-flow .flow-viewport').getBoundingClientRect().top - document.querySelector('#control-flow').getBoundingClientRect().top) * 10) / 10);
  console.log('flow-header-height-1280', await headerHeight());
  // Whole top area (tab row, toolbar) down to the diagram, at the width of the user's attachment.
  const topArea = () => page.evaluate(() => Math.round(document.querySelector('#control-flow .flow-viewport').getBoundingClientRect().top * 10) / 10);
  await page.setViewportSize({ width: 795, height: 600 });
  console.log('flow-top-area-795', await topArea());
  assert.ok(await topArea() <= 62, 'Tab row and toolbar together stay compact at 795px: ' + await topArea());
  await page.screenshot({ path: path.join(evidence, 'flow-top-795.png'), clip: { x: 0, y: 0, width: 795, height: 130 } });
  await page.setViewportSize({ width: 1280, height: 820 });
  const flowDensity = await graphDensity();
  console.log('request-density flow-1280', JSON.stringify(flowDensity));
  assert.ok(flowDensity.rowHeight <= 26, 'A wide conductor graph keeps each request on one line: ' + JSON.stringify(flowDensity));
  // The default view shows every request, including failures, queued requests and completed history.
  let drawn = await cards();
  assert.equal(await page.locator('[data-flow-filter="conductorFlow.filter.status"] [data-value="all"]').getAttribute('aria-pressed'), 'true');
  assert.equal(Object.values(drawn).some(row => /미착수|인터뷰 중|기획 중|사용자 응답 필요|사용자 결정 대기|결과 확인 필요/.test(row.state)), false, 'Removed stage names do not appear as statuses');
  assert.deepEqual(Object.keys(drawn).sort(), ['dark-theme', 'deploy', 'interview-topic', 'lint', 'pdf-export', 'plan-ideas', 'queued-elsewhere', 'review', 'sidebar'],
    'Every request is in the graph exactly once, including confirmed history; corrections remain linked');
  assert.equal(drawn['queued-elsewhere'].status, 'waiting', 'A tracked request without any run or route on this screen is still drawn');
  assert.match(drawn['queued-elsewhere'].label, /대기 · 다음: 지휘자 · 세션 실행 대기/);
  assert.equal(await board.locator('.flow-request-summary').count(), 0, 'The statistics-only line is gone; the cards carry every state');
  assert.ok(await headerHeight() <= 40, 'The header is one compact toolbar row: ' + await headerHeight());
  // Same stage words, next actor and reason as the chat, on the card itself.
  for (const [messageId, row] of Object.entries(chatRows)) {
    assert.equal(drawn[messageId].state, row.stage, messageId + ' has the same state in the chat and the conductor graph');
    assert.ok(drawn[messageId].label.includes(row.meta.split(' · ').slice(0, 2).join(' · ')), messageId + ' shows the same next actor and reason: ' + drawn[messageId].label);
  }
  assert.match(drawn['pdf-export'].label, /다음: 수행자 · 수행자 작업 중 · 작업 1 · 수행 기록 1/);
  // Pre-start requests first, then the Human's decisions, then failures, under their conductor.
  const ordered = Object.entries(drawn).filter(([id]) => id !== 'queued-elsewhere').sort((a, b) => a[1].top - b[1].top).map(([id]) => id);
  assert.deepEqual(ordered.slice(0, 3).sort(), ['dark-theme', 'interview-topic', 'plan-ideas']);
  assert.deepEqual(ordered.slice(3, 5), ['deploy', 'lint']);
  await page.screenshot({ path: path.join(evidence, 'flow-open-requests-1280.png') });
  await setFlowFilter(page, 'status', 'all');
  const nodeStatus = id => graph.locator(`[data-kind="request"][data-node-id='${JSON.stringify(['message', chatId, id])}']`).getAttribute('data-status');
  assert.equal(await nodeStatus('dark-theme'), 'waiting', 'A routed message without a run is not shown as completed');
  assert.equal(await nodeStatus('deploy'), 'waiting');
  assert.equal(await nodeStatus('review'), 'completed');
  assert.equal(await nodeStatus('interview-topic'), 'waiting');
  assert.equal(await nodeStatus('plan-ideas'), 'running');
  assert.equal(await graph.locator(`[data-node-id*="sidebar-fix"]`).count(), 0, 'The correction belongs to its request node');
  await setFlowFilter(page, 'status', 'all');
  // Opening a request's path shows its next actor, reason and the chat's controls above the diagram.
  const card = id => graph.locator('[data-kind="request"]').filter({ has: page.locator('title', { hasText: id === 'queued-elsewhere' ? '다른 대화에서' : messages.find(m => m[0] === id)[2] }) }).first();
  const openPath = async id => { await card(id).click(); assert.equal(await graph.getAttribute('data-view'), 'path'); };
  const barButtons = () => bar.locator('button').allInnerTexts();
  await openPath('deploy');
  assert.match(await bar.locator('.flow-request-info').innerText(), /^\◔ 대기 다음: 사용자 · 지휘자가 답변을 기다림 · 배포 스크립트를 검토했습니다/);
  assert.deepEqual(await barButtons(), ['답변하기', '대화로 이동']);
  assert.equal(await board.locator('.flow-node-detail').isVisible(), false, 'Opening a path leaves the diagram visible');
  await page.screenshot({ path: path.join(evidence, 'flow-request-path-decision-1280.png') });
  await bar.getByRole('button', { name: '답변하기' }).click();
  assert.deepEqual((await sent('requests.reveal')).at(-1), { type: 'requests.reveal', chatId, messageId: 'deploy', runIds: [ids.q], focus: 'decision' });
  await bar.getByRole('button', { name: '대화로 이동' }).click();
  assert.deepEqual((await sent('requests.reveal')).at(-1), { type: 'requests.reveal', chatId, messageId: 'deploy', runIds: [ids.q] });
  await page.locator('.flow-pathbar button').first().click();
  await openPath('interview-topic');
  assert.deepEqual(await barButtons(), ['답변하기', '종료 표시', '대화로 이동'], 'An interview is answered or closed by the Human, never started by a click');
  await page.locator('.flow-pathbar button').first().click();
  await openPath('dark-theme');
  await bar.getByRole('button', { name: '대화로 이동' }).click();
  assert.deepEqual((await sent('requests.reveal')).at(-1), { type: 'requests.reveal', chatId, messageId: 'dark-theme', runIds: [] });
  await page.locator('.flow-pathbar button').first().click();
  await openPath('queued-elsewhere');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 1);
  await bar.getByRole('button', { name: '대화로 이동' }).click();
  assert.deepEqual((await sent('requests.reveal')).at(-1), { type: 'requests.reveal', chatId: 'other-chat', messageId: 'queued-elsewhere', runIds: [] });
  await page.locator('.flow-pathbar button').first().click();
  await openPath('sidebar');
  assert.match(await bar.innerText(), /최신 정정: 아 사이드바는 오른쪽에 붙여 줘/);
  await graph.locator('[data-kind="request"]').first().click();
  const detail = await board.locator('.flow-node-detail').innerText();
  assert.match(detail, /다음 행동\s+다음: 지휘자/);
  assert.match(detail, /최신 정정\s+아 사이드바는 오른쪽에 붙여 줘/);
  assert.ok((await board.locator('.flow-detail-actions button').allInnerTexts()).includes('대화로 이동'));
  await page.screenshot({ path: path.join(evidence, 'flow-request-detail.png') });
  await page.keyboard.press('Escape'); await page.locator('.flow-pathbar button').first().click();
  // Narrow: two-line cards; state, title and the path controls stay inside the screen.
  await page.setViewportSize({ width: 465, height: 556 });
  const narrowCards = await page.evaluate(() => [...document.querySelectorAll('#control-flow .flow-graph [data-kind="request"]')].map(node => {
    const r = node.getBoundingClientRect(), state = node.querySelector('.flow-node-state').getBoundingClientRect(), title = node.querySelector('.flow-node-title').getBoundingClientRect();
    return { height: r.height, inside: r.right <= 465 + 1, state: state.width > 0 && state.right <= r.right + 1, title: title.width > 0 && title.right <= r.right + 1 };
  }));
  assert.ok(narrowCards.every(item => item.inside && item.state && item.title && item.height <= 44), JSON.stringify(narrowCards));
  console.log('request-density flow-465', JSON.stringify(await graphDensity()));
  console.log('flow-header-height-465', await headerHeight());
  await page.screenshot({ path: path.join(evidence, 'flow-open-requests-465.png') });
  await openPath('deploy');
  const narrowBar = await page.evaluate(() => [...document.querySelectorAll('#control-flow .flow-pathbar button')].map(button => {
    const r = button.getBoundingClientRect(); return { text: button.textContent, visible: r.width > 0 && r.height >= 20 && r.left >= 0 && r.right <= 465 + 1 };
  }));
  assert.ok(narrowBar.length === 3 && narrowBar.every(item => item.visible), JSON.stringify(narrowBar));
  await page.screenshot({ path: path.join(evidence, 'flow-request-path-465.png') });
  await page.locator('.flow-pathbar button').first().click();
  await page.setViewportSize({ width: 1280, height: 820 });

  // Internal dependency: the performer finishes, the conductor's report is pending, then the engine report continues it.
  const stageOf = async messageId => (await page.evaluate(id => [...document.querySelectorAll('#control-flow .flow-graph [data-kind="request"]')]
    .find(node => JSON.parse(node.dataset.nodeId)[2] === id)?.getAttribute('aria-label'), messageId)) || 'closed';
  entries = [task('completed', 5)];
  await emit({ type: 'requests.state', requests: requests() });
  assert.match(await stageOf('pdf-export'), /다음: 지휘자 · 수행 완료 · 지휘자 보고 대기/);
  const reportRoute = route('report-1', 4, '[Engine workflow result — not a new Human request]\n' + JSON.stringify({ parentAgentId: 'main-a', parentRunId: ids.a }));
  store.record(chatId, '메인 대화', { route: reportRoute });
  const reportRun = runId(4, 'report');
  record(run(reportRun, ['report-1'], 'running'));
  await emit({ type: 'requests.state', requests: requests() });
  assert.match(await stageOf('pdf-export'), /지휘자가 결과 정리 중/);
  await page.screenshot({ path: path.join(evidence, 'flow-continuation-running.png') });
  record(run(reportRun, ['report-1'], 'completed', { text: 'PDF 내보내기 구현이 완료되었습니다.' }));
  await emit({ type: 'requests.state', requests: requests() });
  assert.match(await stageOf('pdf-export'), /대기 · 다음: 사용자 · 결과 보고됨 · 반영 여부 확인 필요/, 'A result to check stays in the current graph');
  await openPath('pdf-export');
  await bar.getByRole('button', { name: '확인 완료' }).click();
  assert.deepEqual((await sent('requests.acknowledge')).at(-1), { type: 'requests.acknowledge', chatId, messageId: 'pdf-export' });
  await page.locator('.flow-pathbar button').first().click();

  // Restart: the saved snapshot is restored; links, absence, confirmations and corrections stay, live runs await the runtime.
  store.markAbsent(chatId, 'dark-theme');
  store = new MessageFlowStore(JSON.parse(JSON.stringify(store.snapshot())));
  await page.reload(); await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats: store.snapshot() });
  await emit({ type: 'requests.state', requests: requests() });
  const restarted = Object.fromEntries(Object.entries(await cards()).map(([id, item]) => [id, item.label]));
  assert.deepEqual(Object.keys(restarted).sort(), ['dark-theme', 'deploy', 'interview-topic', 'lint', 'pdf-export', 'plan-ideas', 'review', 'sidebar']);
  assert.match(restarted['interview-topic'], /대기 · 다음: 사용자/, 'An interview waiting on the Human survives the restart');
  assert.match(restarted['dark-theme'], /대기 · 다음: 사용자 · 실행 기록 없음 · 다시 보내야 시작됩니다/);
  assert.match(restarted.sidebar, /상태 미확인 · 다음: 확인 불가/, 'A running observation from before the restart is not claimed as running');
  assert.match(restarted.deploy, /대기/);
  assert.equal(await board.locator('.request-tracker').count(), 0);
  await page.screenshot({ path: path.join(evidence, 'flow-after-restart.png') });
  // The host settles the cached run from its runtime record; it is not re-run.
  store.settle('main-a', ids.c, 'completed');
  await emit({ type: 'requests.state', requests: requests() });
  // Its correction was sent behind that run, so the request is not done: the correction has not started yet.
  assert.match(await stageOf('sidebar'), /다음: 지휘자 · 정정 전송됨 · 실행 시작 전/);
  record(run(runId(0, 'fix'), ['sidebar-fix'], 'running'));
  await emit({ type: 'requests.state', requests: requests() });
  assert.match(await stageOf('sidebar'), /지휘자 처리 중/, 'The correction runs as part of the same request');
  // The performer screen at the same size, for comparing densities (performer rows are the reference).
  const Module = require('node:module'), source = path.join(__dirname, 'domain-resolver.cjs');
  const loaded = new Module(source, module); loaded.filename = source; loaded.paths = Module._nodeModulePaths(__dirname);
  loaded._compile(fs.readFileSync(source, 'utf8') + '\nmodule.exports.__fixture = fixture;', source);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await emit(loaded.exports.__fixture());
  const performerRow = await page.evaluate(() => { const rows = [...document.querySelectorAll('.domain-task-preview')].map(row => row.getBoundingClientRect().height).filter(Boolean);
    return { rows: rows.length, rowHeight: Math.round(rows.reduce((a, b) => a + b, 0) / rows.length * 10) / 10 }; });
  console.log('request-density performers-1280', JSON.stringify(performerRow));
  await page.screenshot({ path: path.join(evidence, 'performers-1280.png') });
  // Tracking never sends, starts, approves or cancels anything.
  const executions = await page.evaluate(() => window.sentMessages.filter(message => /^(chat\.send|decision\.|run\.|conductor\.control|worker\.command|task\.)/.test(message.type)).map(message => message.type));
  assert.deepEqual(executions, []);
}

module.exports = { checkRequestTracking };
