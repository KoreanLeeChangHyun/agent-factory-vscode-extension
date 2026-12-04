const assert = require('node:assert/strict');

// A helper's session window (helper screens L7, L16): the header names the helper, the state of the run it shows and the
// model, from the plugin's status and judgement the host captured with the run; the status item says the same state; a
// run the window follows reads live; the owner's brief reads as Markdown; the window opens at the start of the result.
exports.checkHelperSession = async function (page) {
  const post = data => page.evaluate(data => new Promise(resolve => {
    window.postMessage(data, '*');
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }), data);
  const header = page.locator('.timeline-region > .helper-session-header');
  const status = page.locator('#status-bar [data-item-id="status"]');
  const captured = extra => ({ parentAgentId: 'main-owner', agentId: 'helper-explore', runId: 'run-helper', model: 'gpt-6-luna', reasoningEffort: 'medium', workProfile: 'explore', ...extra });
  await page.setViewportSize({ width: 1100, height: 700 });
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await post({ type: 'host.initialize', panelId: 'helper-session', agentId: 'helper-explore', role: 'work', conversationId: 'conversation-helper',
    runtimeAvailable: true, running: false, capturedRun: captured({ status: 'completed', judgement: { active: false, ended: true, decisionOpen: false } }) });
  assert.equal(await header.isVisible(), true, 'A helper window has its header');
  assert.equal(await header.getAttribute('aria-label'), '보조자 세션');
  assert.deepEqual(await header.locator(':scope > span').allInnerTexts(), ['완료', '보조자 · 탐색', 'helper-explore', 'gpt-6-luna · medium']);
  assert.equal(await header.locator('.af-state-mark').getAttribute('data-kind'), 'done');
  assert.equal((await status.textContent()).trim(), '완료', 'The status item says the header state, not idle');

  // A failed run, and a question: the plugin's judgement decides, as on every helper screen.
  await post({ type: 'agent.run.selected', capturedRun: captured({ status: 'failed' }) });
  assert.equal(await header.locator('.helper-session-state-label').innerText(), '실패');
  assert.deepEqual([(await status.textContent()).trim(), await status.getAttribute('data-state')], ['실행 실패', 'failed']);
  await post({ type: 'agent.run.selected', capturedRun: captured({ status: 'needs-human-decision', judgement: { active: false, ended: false, decisionOpen: true } }) });
  assert.equal(await header.locator('.af-state-mark').getAttribute('data-kind'), 'question');
  assert.equal(await status.getAttribute('data-state'), 'decision');
  // A question no live loop holds any more is over, not waiting for an answer.
  await post({ type: 'agent.run.selected', capturedRun: captured({ status: 'needs-human-decision', judgement: { active: false, ended: true, decisionOpen: false } }) });
  assert.equal(await header.locator('.helper-session-state-label').innerText(), '응답 없이 종료');
  assert.equal((await status.textContent()).trim(), '응답 없이 종료');

  // While the window follows the run, the observed status is the state; the captured one returns when nothing is observed.
  await post({ type: 'run.state', running: true });
  assert.equal(await header.locator('.af-state-mark').getAttribute('data-kind'), 'working');
  assert.equal(await status.getAttribute('data-state'), 'running');
  await post({ type: 'run.observed', status: 'failed' });
  await post({ type: 'run.state', running: false });
  assert.equal(await header.locator('.helper-session-state-label').innerText(), '실패');

  // Without a captured model the header says so; a verification run names its role.
  await post({ type: 'agent.run.selected', capturedRun: { parentAgentId: 'main-owner', agentId: 'helper-explore', runId: 'run-helper' } });
  assert.match(await header.innerText(), /보조자 · 개발/);

  // The brief is Markdown: headings and lists, no literal "##"; the window opens at the start of the result.
  const brief = 'Title: 보조자 화면 분석\n\n## Goal\n보조자 화면을 분석합니다.\n\n## Scope\n' + Array.from({ length: 60 }, (_, index) => '- 범위 항목 ' + (index + 1)).join('\n');
  const result = '분석을 마쳤습니다.\n\n' + Array.from({ length: 40 }, (_, index) => '결과 문단 ' + (index + 1) + '입니다.').join('\n\n');
  await post({ type: 'conversation.history', agentId: 'helper-explore', history: { conversationId: 'conversation-helper', messages: [
    { type: 'user', id: 'history-user-run-helper', runId: 'run-helper', text: brief, submission: { taskMode: 'work', goal: true } },
    { type: 'assistant', id: 'history-assistant-run-helper', runId: 'run-helper', text: result, phase: 'final' }] } });
  await page.waitForFunction(() => document.querySelector('#timeline .helper-session-request h2'));
  const request = page.locator('#timeline .message-user .helper-session-request');
  assert.deepEqual(await request.locator('h2').allInnerTexts(), ['Goal', 'Scope']);
  assert.equal((await request.innerText()).includes('##'), false, 'No Markdown marks are shown as text');
  assert.equal(await request.locator('li').count(), 60);
  await page.waitForFunction(() => {
    const answer = document.querySelector('#timeline .message-assistant.message-final'), timeline = document.getElementById('timeline');
    return answer && Math.abs(answer.getBoundingClientRect().top - timeline.getBoundingClientRect().top) < 4;
  }, undefined, { timeout: 3000 });
  const view = await page.evaluate(() => {
    const timeline = document.getElementById('timeline'), headerBox = document.querySelector('.helper-session-header').getBoundingClientRect();
    return { headerAbove: headerBox.bottom <= timeline.getBoundingClientRect().top + 1, scrolled: timeline.scrollTop > 0 };
  });
  assert.deepEqual(view, { headerAbove: true, scrolled: true }, 'The result starts the view, under the header');

  // A narrow window wraps the header instead of clipping it out of the window.
  await page.setViewportSize({ width: 400, height: 700 });
  assert.equal(await header.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && node.getBoundingClientRect().right <= innerWidth), true);

  // An owner's chat has no helper header.
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await post({ type: 'host.initialize', panelId: 'owner', agentId: 'main-owner', role: 'main', runtimeAvailable: true, running: false });
  assert.equal(await page.locator('.helper-session-header').count(), 0);
  console.log('Helper session window: header, state reading, live status, Markdown brief, result-first view and narrow layout passed');
};
