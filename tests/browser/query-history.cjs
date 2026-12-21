const assert = require('node:assert/strict');

async function checkQueryHistory(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  const at = n => new Date(Date.now() - (10 - n) * 60000).toISOString();
  const chat = (chatId, agentId, texts) => ({ chatId, title: '담당자', sessionRole: 'soloist', agentId,
    routes: texts.map((request, index) => ({ messageId: 'q' + index, producer: 'host', revision: 1, observedAt: at(index), request, agentId, status: 'completed' })),
    outputs: texts.map((request, index) => ({ id: chatId + index, producer: 'host', revision: 1, runs: [{ agentId, runId: agentId + index, messageIds: ['q' + index], request, startedAt: at(index), status: 'completed', final: true, taskMode: 'direct', model: 'gpt-6-astra', text: '답변' }] })) });
  const chats = [chat('chat-a', 'main-a', ['제어 화면 표시 확인.', '제어  화면 표시 확인!', '제어 화면을 변경하지 마세요.']), chat('chat-b', 'main-b', ['제어 화면 표시 확인.'])];
  const run = (agentId, runId, index, status, report) => ({ role: 'work', workProfile: agentId === 'worker-a' ? 'work' : 'explore', agentId, runId, parentRunId: 'main-a0', startedAt: at(index), status,
    model: agentId === 'worker-a' ? 'claude-opus-5-5' : 'gpt-6-sol', ...(report ? { result: { availability: 'recorded', summary: report } } : {}) });
  const entries = [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [
    { id: 'ui', title: '질의별 실행 이력 표시', workStatus: 'running', runs: [run('worker-a', 'first', 1, 'completed', '첫 구현 보고'), run('worker-a', 'revision', 3, 'running')] },
    { id: 'research', title: '표시할 정보 확인', workStatus: 'completed', runs: [run('worker-b', 'research', 2, 'completed', '조사 보고')] }
  ] }];
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [] } });
  // Current work rows retain every original query. Similar wording no longer creates a folded group,
  // and helper reports belong to the chat rather than extra columns in this list.
  const rows = page.locator('[data-kind="request"]');
  const titles = () => rows.locator('.work-query-title').allTextContents();
  const expected = chats.flatMap(chat => chat.routes.map(route => route.request));
  assert.deepEqual((await titles()).sort(), expected.slice().sort());
  assert.equal(await page.locator('[data-kind="query-group"], .work-query-doc').count(), 0);
  // The helper at work is listed on the right of its owner (Human 2026-11-14, "왼쪽은 담당자 질의 오른쪽은 보조자 실행 현황");
  // the finished one (worker-b) is read in the chat, so exactly one helper line exists and none sits among the queries.
  assert.equal(await page.locator('[data-kind="helper"]').count(), 1);
  assert.equal(await page.locator('.work-owner-helpers [data-kind="helper"]').count(), 1);
  assert.match(await page.locator('[data-kind="helper"] .work-helper-state').textContent(), /진행 중/);
  for (const width of [1400, 795, 360, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const measurements = await rows.evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect(), title = node.querySelector('.work-query-title').getBoundingClientRect();
      return { height: box.height, titleWidth: title.width, right: box.right, viewport: innerWidth };
    }));
    assert.ok(measurements.every(row => row.height > 0 && row.titleWidth > 0 && row.right <= row.viewport + 1), JSON.stringify(measurements));
    assert.deepEqual((await titles()).sort(), expected.slice().sort());
  }
  const first = rows.locator('.work-query-title').first();
  await first.focus();
  await emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [] } });
  assert.equal(await first.evaluate(node => node === document.activeElement), true, 'Unchanged history refresh retains keyboard focus');
  for (let index = 0; index < await rows.count(); index++) {
    await rows.nth(index).locator('.work-query-title').click();
    const message = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'requests.reveal').at(-1));
    const chat = chats.find(chat => chat.chatId === message.chatId);
    assert.ok(chat);
    assert.equal(chat.routes.find(route => route.messageId === message.messageId)?.request, await rows.nth(index).locator('.work-query-title').textContent(),
      'Even identical prose navigates to its own chat and original message');
  }
  assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'chat.send').length), 0);
}
module.exports = { checkQueryHistory };
