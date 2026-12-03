const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Stopping one owner and cancelling one waiting query from the owner window (Human 2026-11-17, "담당자 잘못 지정하는 경우가
// 있어서 내가 보낸 대화 중지 시키는게 있어야 할것 같은데 담당자별로"): ■ only on an owner handling the Human's message, ✕ only
// on a query that has not started (waiting for its owner or for the distributor); one press sends the request, and the chat
// keeps a cancelled query in place, marked cancelled.
async function checkOwnerStopCancel(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);

  // The chat: a query cancelled from the owner window stays in the conversation, marked cancelled.
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  await emit({ type: 'host.initialize', panelId: 'owner-stop-cancel', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false,
    companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  await page.locator('#prompt').fill('지금 실행 중인 질의');
  await page.locator('#send-button').click();
  const [running] = await sent('chat.send');
  await emit({ ...running, type: 'chat.started' });
  await emit({ type: 'run.state', running: true });
  for (const text of ['A02에게 잘못 보낸 질의', '계속 기다리는 질의']) { await page.locator('#prompt').fill(text); await page.locator('#send-button').click(); }
  const [wrong, kept] = (await sent('chat.send')).slice(1);
  for (const request of [wrong, kept]) await emit({ type: 'chat.pending', id: request.id });
  await emit({ type: 'chat.removed', id: wrong.id, removed: true, cancelled: true });
  const cancelled = page.locator('#timeline > article.message-user.message-cancelled');
  await cancelled.waitFor();
  assert.equal(await cancelled.count(), 1, 'The cancelled query stays in the conversation once');
  assert.match(await cancelled.locator('.message-content').innerText(), /A02에게 잘못 보낸 질의/);
  assert.match(await cancelled.locator('.message-cancelled-status').innerText(), /^(취소됨|Cancelled before it ran)$/);
  assert.deepEqual(await page.locator('#timeline > article.message-pending').evaluateAll(rows => rows.map(row => row.dataset.pendingId)), [kept.id],
    'Only the cancelled query left the waiting list');
  // An ordinary withdrawal from the chat is not marked cancelled: it leaves the conversation as before.
  await emit({ type: 'chat.removed', id: kept.id, removed: true });
  await page.waitForFunction(id => !document.querySelector(`[data-pending-id="${id}"]`), kept.id);
  assert.equal(await page.locator('#timeline > article.message-cancelled').count(), 1);
  const chatShot = process.env.AF_OWNER_STOP_CANCEL_CHAT_SHOT || path.join(artifactDirectory('owner-stop-cancel'), 'chat-cancelled.png');
  await cancelled.screenshot({ path: chatShot });

  // The owner window.
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  await emit({ type: 'control.center.project', view: 'flow' });
  const at = minute => new Date(Date.UTC(2026, 10, 17, 3, minute)).toISOString();
  const run = (agentId, runId, messageId, request, status) => ({ agentId, runId, messageIds: [messageId], request, status, final: status === 'completed', text: '',
    startedAt: at(Number(runId.slice(1))), model: 'claude-opus-5-5', ...(status === 'running' ? { executionStatus: 'running' } : {}) });
  const owners = { 'main-chat': 'A01', 'main-chat-c1': 'A02', 'main-chat-c2': 'A03' };
  const chat = a02Running => ({ chatId: 'chat-main', title: '지휘자', sessionRole: 'conductor', sessionNumbers: owners,
    routes: [
      { messageId: 'q1', producer: 'host', revision: 1, request: '화면 고쳐 줘', agentId: 'main-chat', status: 'completed', observedAt: at(1) },
      { messageId: 'q2', producer: 'host', revision: 1, request: '문서 정리', agentId: 'main-chat-c1', status: 'completed', observedAt: at(2) },
      { messageId: 'q3', producer: 'host', revision: 1, request: '@A02 로그인 화면 고쳐 줘', agentId: 'main-chat-c1', status: 'completed', observedAt: at(3) },
      { messageId: 'q4', producer: 'host', revision: 1, request: '빌드 점검', agentId: 'main-chat-c2', status: 'completed', observedAt: at(4) },
      { messageId: 'q5', producer: 'host', revision: 1, request: '배포 노트 써 줘', status: 'waiting', observedAt: at(5) }],
    outputs: [{ id: 'o1', producer: 'host', revision: a02Running ? 1 : 2, runs: [
      run('main-chat', 'r1', 'q1', '화면 고쳐 줘', 'completed'),
      run('main-chat-c1', 'r2', 'q2', '문서 정리', a02Running ? 'running' : 'cancelled'),
      run('main-chat-c2', 'r4', 'q4', '빌드 점검', 'completed')] }] });
  const snapshot = a02Running => emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 5, agentIds: Object.keys(owners), open: 3, canAdd: true }, chats: [chat(a02Running)] });
  await snapshot(true);
  await emit({ type: 'control.flow.owners', chats: [{ chatId: 'chat-main', primaryAgentId: 'main-chat', mentioned: [], reservations: [] }] });
  const tree = page.locator('.work-tree.work-queries');
  await tree.locator('[data-kind="conductor"]').first().waitFor();
  const header = number => tree.locator('[data-kind="conductor"]', { has: page.locator('.work-session-name', { hasText: number }) });
  const stop = number => header(number).locator('.work-owner-stop');

  // ■ only on the owner at work on the Human's message.
  assert.equal(await header('A02').evaluate(row => row.closest('[data-owner-state]')?.dataset.ownerState), 'working');
  assert.equal(await stop('A02').count(), 1, 'The working owner has a stop button');
  assert.equal(await stop('A01').count(), 0, 'An idle owner has none');
  assert.equal(await stop('A03').count(), 0, 'An idle owner has none');
  assert.equal(await stop('A02').locator('svg').count(), 1, 'The button is an SVG icon');
  assert.equal(await stop('A02').getAttribute('title'), 'A02 현재 작업 중지');
  assert.equal(await stop('A02').getAttribute('aria-label'), 'A02 현재 작업 중지');

  // ✕ only on the queries that have not started: A02's waiting query in its owner, and the query waiting for the
  // distributor in the bottom queue bar. No box above the owners shifts them (Human 2026-11-17, message 2087d6c3).
  const cancels = tree.locator('.work-query-cancel');
  const cancelOwners = await cancels.evaluateAll(buttons => buttons.map(button => button.closest('[data-tree-key]').querySelector('.work-query-title').textContent));
  assert.deepEqual(cancelOwners, ['로그인 화면 고쳐 줘'], 'Only an owner\'s waiting query is cancelled in the owners: ' + cancelOwners.join(', '));
  assert.equal(await tree.locator('.work-owner[data-kind="unassigned"]').count(), 0, 'No waiting box above the owners');
  const waitingBox = page.locator('.work-queue-bar .work-queue-question', { hasText: '배포 노트 써 줘' });
  assert.equal(await waitingBox.locator('.work-queue-cancel').count(), 1, 'The distributor\'s waiting query is cancelled from the bottom bar');
  const cancelWrong = header('A02').locator('xpath=ancestor::*[contains(@class,"work-owner")][1]').locator('.work-query-cancel');
  assert.equal(await cancelWrong.count(), 1);
  assert.equal(await cancelWrong.getAttribute('aria-label'), '대기 중인 질의 취소: 로그인 화면 고쳐 줘');
  assert.equal(await cancelWrong.locator('svg').count(), 1);

  await page.evaluate(() => { const layer = document.getElementById('companion-layer'); if (layer) layer.style.visibility = 'hidden'; });
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  const shot = process.env.AF_OWNER_STOP_CANCEL_SHOT || path.join(artifactDirectory('owner-stop-cancel'), 'owner-stop-cancel.png');
  await page.screenshot({ path: shot, clip: { x: 0, y: 0, width: 900, height: 360 } });

  // Keyboard: Tab from the focused header reaches its stop button; Enter would press it.
  await header('A02').focus();
  // The header's fold button comes first, then ■; the other header buttons stay out of the Tab order as before.
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'work-fold');
  await page.keyboard.press('Tab');
  const landed = await page.evaluate(() => [document.activeElement?.className, document.activeElement?.closest("[data-tree-key]")?.dataset.kind, document.querySelector(".work-owner-stop")?.getAttribute("tabindex")]);
  assert.equal(landed[0], "work-owner-stop", "Tab reaches ■ from its owner: " + JSON.stringify(landed));


  // One press sends the request at once, without a confirmation; a second press while it is pending sends nothing.
  await stop('A02').click();
  await stop('A02').click({ force: true });
  assert.deepEqual(await sent('work.session.stop'), [{ type: 'work.session.stop', chatId: 'chat-main', agentId: 'main-chat-c1' }]);
  assert.equal(await stop('A02').getAttribute('aria-disabled'), 'true', 'The pressed button waits for the owner to stop');
  await cancelWrong.click();
  await waitingBox.locator('.work-queue-cancel').click();
  assert.deepEqual(await sent('work.query.cancel'), [
    { type: 'work.query.cancel', chatId: 'chat-main', messageId: 'q3' }, { type: 'work.query.cancel', chatId: 'chat-main', messageId: 'q5' }]);
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => ['work.session.close', 'work.session.reset', 'queue.remove'].includes(message.type))), false,
    'Stopping and cancelling close, reset or remove nothing else');
  // The owner stopped: its ■ leaves.
  await snapshot(false);
  await page.waitForFunction(() => !document.querySelector('.work-owner-stop'));
  console.log('Owner stop/cancel: ■ only on a working owner, ✕ only on waiting queries (owner queue and distributor), one press sends work.session.stop / work.query.cancel; the chat keeps a cancelled query marked cancelled');
}

module.exports = { checkOwnerStopCancel };
