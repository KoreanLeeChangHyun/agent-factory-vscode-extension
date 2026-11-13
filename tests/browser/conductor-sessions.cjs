const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Browser fixture check (acquireVsCodeApi simulated; fixture fonts differ from VS Code): the conductor screen groups the
// Human's questions by conductor session and shows, from recorded runs only, which tasks went to which performers.
async function checkConductorSessions(page) {
  const evidence = artifactDirectory('conductor-sessions', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(evidence, { recursive: true });
  const baseline = Boolean(process.env.CONDUCTOR_SESSIONS_BASELINE);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  const now = Date.now(), at = minutes => new Date(now - minutes * 60_000).toISOString();
  const runId = (minutes, tag) => 'run-' + new Date(now - minutes * 60_000).toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})Z$/, '$1000Z') + '-' + tag;
  const sessionA = 'main-aaaaaaaa-1111-2222-3333-444444444444', sessionA2 = sessionA + '-c2', sessionB = 'main-bbbbbbbb-1111-2222-3333-444444444444';
  const route = (messageId, request, agentId, minutes, extra = {}) => ({ messageId, producer: 'host', revision: 1, observedAt: at(minutes), status: 'completed', request, ...(agentId ? { agentId } : {}), ...extra });
  const run = (agentId, id, messageId, status, text = '') => ({ agentId, runId: id, messageIds: [messageId], request: '', status, final: status !== 'running', text, conflicts: [] });
  const output = r => ({ id: 'output-' + r.runId, producer: 'host', revision: 1, runs: [r] });
  const r = { pdf: runId(50, 'pdf'), theme: runId(40, 'theme'), same1: runId(30, 'same1'), same2: runId(20, 'same2'), other: runId(15, 'other') };
  // Two chats are both named "Main Agent"; the first one has two sessions (a parallel lane).
  const chats = [
    { chatId: 'chat-1', title: 'Main Agent', routes: [
      route('q-pdf', 'PDF 내보내기 기능 추가해 줘', sessionA, 50), route('q-theme', '다크 테마 색상 알려 줘', sessionA, 40),
      route('q-same-1', '지휘자 랜덤 배정 테스트', sessionA2, 30), route('q-same-2', '지휘자 랜덤 배정 테스트', sessionA2, 20),
      route('q-waiting', '배정만 되고 아직 시작 전', sessionA2, 2),
      route('q-unrouted', '아직 세션이 정해지지 않은 질문', undefined, 1, { status: 'waiting' })],
    outputs: [output(run(sessionA, r.pdf, 'q-pdf', 'completed', '두 작업으로 나눠 맡겼습니다.')), output(run(sessionA, r.theme, 'q-theme', 'completed', '색상 값은 다음과 같습니다.')),
      output(run(sessionA2, r.same1, 'q-same-1', 'completed', '배정했습니다.')), output(run(sessionA2, r.same2, 'q-same-2', 'running'))] },
    { chatId: 'chat-2', title: 'Main Agent', routes: [route('q-other', '저장 기록 복구 확인', sessionB, 15, { restored: true, status: 'running' })], outputs: [] }
  ];
  const task = (id, title, parentRunId, status, runs) => ({ id, title, workStatus: status, runs: runs.map(([agentId, tag, runStatus, minutes]) => ({
    role: 'work', agentId, runId: runId(minutes, tag), parentRunId, status: runStatus, startedAt: at(minutes), ...(runStatus === 'completed' ? { finishedAt: at(minutes - 3) } : {}) })) });
  const entries = [
    { id: 'wf-pdf', mainAgentId: sessionA, status: 'active', tasks: [
      task('export', 'PDF 변환 모듈 구현', r.pdf, 'running', [['worker-export', 'export-1', 'failed', 48], ['worker-export', 'export-2', 'running', 30]]),
      task('ui', '내보내기 버튼 추가', r.pdf, 'completed', [['worker-ui', 'ui-1', 'completed', 45]])] },
    { id: 'wf-same', mainAgentId: sessionA2, status: 'active', tasks: [task('random', '무작위 배정 확인', r.same1, 'completed', [['worker-random', 'random-1', 'completed', 28]])] }
  ];
  await page.setViewportSize({ width: 1280, height: 820 });
  await require('./standalone-flow.cjs').installStandaloneFlow(page);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [] } });
  const graph = page.locator('#control-flow .flow-graph');
  await require('./control-toolbar.cjs').setFlowFilter(page, 'status', 'all');
  for (const width of [1280, 808, 360]) {
    await page.setViewportSize({ width, height: 820 });
    await page.waitForTimeout(50);
    await page.screenshot({ path: path.join(evidence, (baseline ? 'before' : 'after') + '-sessions-' + width + '.png') });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  // The diagram repaints on the next resize observation; read rows after it.
  await page.waitForTimeout(100);
  if (baseline) return;

  const rows = () => graph.evaluate(svg => [...svg.querySelectorAll('[data-node-id]')].map(node => ({ kind: node.dataset.kind, id: node.dataset.nodeId,
    status: node.dataset.status, top: Math.round(node.getBoundingClientRect().top), text: node.getAttribute('aria-label') || node.textContent }))
    .sort((a, b) => a.top - b.top));
  let list = await rows();
  const sessions = list.filter(row => row.kind === 'conductor');
  // Three sessions, all from chats named "Main Agent", are told apart by their session identity, with their question counts.
  assert.equal(sessions.length, 3, JSON.stringify(sessions));
  assert.deepEqual(sessions.map(row => JSON.parse(row.id)[1]).sort(), [sessionA, sessionA2, sessionB].sort());
  const header = id => sessions.find(row => JSON.parse(row.id)[1] === ({'main-aaaaaaaa':sessionA,'main-aaaaaaaa-c2':sessionA2,'main-bbbbbbbb':sessionB}[id]));
  assert.deepEqual((await graph.locator('[data-kind="conductor"] .flow-session-id').allTextContents()).sort(), [sessionA, sessionA2, sessionB].sort(), 'Full recorded session IDs remain available');
  // Questions stay under their own session; the same title twice is two questions.
  const question = messageId => list.find(row => row.kind === 'request' && row.id.includes('"' + messageId + '"'));
  const under = (messageId, session) => { const q = question(messageId), s = header(session); const next = sessions.filter(row => row.top > s.top).map(row => row.top)[0] ?? Infinity; return q.top > s.top && q.top < next; };
  for (const [messageId, session] of [['q-pdf', 'main-aaaaaaaa'], ['q-theme', 'main-aaaaaaaa'], ['q-same-1', 'main-aaaaaaaa-c2'], ['q-same-2', 'main-aaaaaaaa-c2'], ['q-waiting', 'main-aaaaaaaa-c2'], ['q-other', 'main-bbbbbbbb']]) {
    assert.ok(under(messageId, session), messageId + ' under ' + session);
  }
  assert.equal(list.filter(row => row.kind === 'request' && row.text.includes('지휘자 랜덤 배정 테스트')).length, 2, 'Same title, two questions');
  // How each question was distributed, from recorded runs only.
  assert.match(question('q-pdf').text, /위임 2건 · 보조자 2/);
  assert.match(question('q-theme').text, /직접 답변 · 위임 기록 없음/);
  assert.match(question('q-same-1').text, /위임 1건 · 보조자 1/);
  assert.match(question('q-same-2').text, /담당자 처리 중 · 위임 기록 없음/);
  assert.match(question('q-waiting').text, /세션 배정 · 실행 전/);
  assert.match(question('q-unrouted').text, /미분배/);
  assert.match(question('q-other').text, /분배 근거 없음/);
  // Each task row under its question names the performers that ran it, retries included, with their states.
  const assignments = list.filter(row => row.kind === 'performer');
  const pdf = question('q-pdf'), nextQuestion = list.filter(row => ['request','conductor','router'].includes(row.kind) && row.top > pdf.top)[0].top;
  const pdfRows = assignments.filter(row => row.top >= pdf.top && row.top < nextQuestion).map(row => row.text);
  assert.equal(pdfRows.length, 3, JSON.stringify({pdfRows,list}));
  assert.match(pdfRows.join('\n'), /PDF 변환 모듈 구현.*worker-export.*실패.*worker-export.*진행 중/s);
  assert.match(pdfRows.join('\n'), /내보내기 버튼 추가.*worker-ui.*완료/s);
  assert.equal(assignments.filter(row => row.text.includes('무작위 배정 확인')).length, 1);
  assert.equal(assignments.length, 4, 'No assignment is shown without a recorded task');
  // Details stay reachable: a task row opens its question's path with the performer runs.
  await graph.locator('[data-kind="request"]').first().focus();
  await page.keyboard.press('Enter');
  assert.equal(await graph.getAttribute('data-view'), 'path');
  assert.ok(await graph.locator('[data-kind="performer"]').count() >= 2);
  await page.locator('.flow-pathbar button').first().click();
  assert.equal(await graph.getAttribute('data-view'), 'overview');
  // Search and status filters still apply to whole questions, sessions included.
  await page.locator('.flow-toolbar input[type=search]').fill('PDF');
  list = await rows();
  assert.deepEqual([list.filter(row => row.kind === 'conductor').length, list.filter(row => row.kind === 'request').length], [1, 1]);
  await page.locator('.flow-toolbar input[type=search]').fill('');
  // Fold and unfold a session (Human request e0a7e72f): only that session's questions and task rows hide; its header,
  // identity, state and counts stay, other sessions are unaffected, and the choice survives updates and filters.
  const toggleOf = session => graph.locator('[data-kind="session-toggle"]').filter({ has: page.locator('title', { hasText: ({'main-aaaaaaaa':sessionA,'main-aaaaaaaa-c2':sessionA2,'main-bbbbbbbb':sessionB}[session] || session) + '의' }) });
  const visible = async () => { const now = await rows(); return { sessions: now.filter(row => row.kind === 'conductor').map(row => row.text),
    questions: now.filter(row => row.kind === 'request').map(row => row.id), assignments: now.filter(row => row.kind === 'performer').length }; };
  const unfolded = await visible();
  assert.equal(await graph.locator('[data-kind="session-toggle"]').count(), 4, 'every session header (and the no-session group) has a fold control');
  assert.equal(await toggleOf('main-aaaaaaaa').getAttribute('aria-expanded'), 'true', 'sessions start unfolded');
  await toggleOf('main-aaaaaaaa').click();
  let folded = await visible();
  assert.equal(await toggleOf('main-aaaaaaaa').getAttribute('aria-expanded'), 'false');
  assert.deepEqual(folded.sessions, unfolded.sessions, 'folded headers keep name, session, state and counts');
  assert.deepEqual(folded.questions.filter(id => /q-pdf|q-theme/.test(id)), [], 'the folded session hides its questions');
  assert.deepEqual(folded.questions, unfolded.questions.filter(id => !/q-pdf|q-theme/.test(id)), 'other sessions keep their questions');
  assert.equal(folded.assignments, 1, 'and its task rows; the other session keeps its own');
  await page.screenshot({ path: path.join(evidence, 'after-folded-1280.png') });
  // Keyboard: the fold control is focusable and Enter/Space toggle it; focus stays on it after the repaint.
  await toggleOf('main-aaaaaaaa-c2').focus();
  await page.keyboard.press('Enter');
  assert.equal(await toggleOf('main-aaaaaaaa-c2').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.kind), 'session-toggle');
  await page.keyboard.press(' ');
  assert.equal(await toggleOf('main-aaaaaaaa-c2').getAttribute('aria-expanded'), 'true');
  // A data update, a search round trip and a status filter round trip keep the chosen fold.
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [] } });
  await page.locator('.flow-toolbar input[type=search]').fill('PDF');
  assert.equal(await toggleOf('main-aaaaaaaa').getAttribute('aria-expanded'), 'false', 'still folded while filtered');
  await page.locator('.flow-toolbar input[type=search]').fill('');
  await require('./control-toolbar.cjs').setFlowFilter(page, 'status', 'running');
  await require('./control-toolbar.cjs').setFlowFilter(page, 'status', 'all');
  assert.deepEqual(await visible(), folded, 'the same fold after updates and filter round trips');
  // Question details and distributions in an unfolded session still work.
  await graph.locator('[data-kind="request"]').first().focus();
  await page.keyboard.press('Enter');
  assert.equal(await graph.getAttribute('data-view'), 'path');
  await page.locator('.flow-pathbar button').first().click();
  assert.equal(await toggleOf('main-aaaaaaaa').getAttribute('aria-expanded'), 'false', 'returning from a path keeps the fold');
  await toggleOf('main-aaaaaaaa').click();
  assert.deepEqual(await visible(), unfolded, 'unfolding restores every question and task row');
  // Narrow screen: every row's texts stay inside the row and apart.
  await page.setViewportSize({ width: 360, height: 820 });
  await page.waitForTimeout(50);
  const crowded = await graph.evaluate(svg => [...svg.querySelectorAll('[data-node-id]')].filter(node => {
    const box = node.querySelector('rect').getBoundingClientRect(), texts = [...node.querySelectorAll(':scope > text')].map(text => text.getBoundingClientRect()).filter(r => r.width);
    const cross = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    return !texts.every(r => r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1) || texts.some((r, i) => texts.some((o, j) => j > i && cross(r, o)));
  }).map(node => node.dataset.nodeId));
  assert.deepEqual(crowded, []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
}

module.exports = { checkConductorSessions };
