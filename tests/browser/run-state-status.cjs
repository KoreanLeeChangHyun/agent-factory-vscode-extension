const assert = require('node:assert/strict');

// The single chat's status item tells the same run state as the progress line (single-chat package C, 2026-12-03):
// helpers still working after the run, a failed run, queued messages, and no "first response" wait once the run works.
async function checkRunStateStatus(page) {
  const post = data => page.evaluate(data => new Promise(resolve => {
    window.postMessage(data, '*');
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }), data);
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await post({ type: 'host.initialize', panelId: 'run-state-status', agentId: 'main-run-state', role: 'main',
    runtimeAvailable: true, running: false, orchestrateMode: false, conductorChat: false });
  const item = page.locator('#status-bar [data-item-id="status"]');
  const status = async () => ({ text: (await item.textContent()).trim(), state: await item.getAttribute('data-state'), title: await item.getAttribute('title') });
  const label = page.locator('#run-status-label');
  assert.equal((await status()).text, '대기');
  assert.equal((await status()).state, 'idle');

  // #8: commentary or an activity ends the wait for the first response; the elapsed time shows once.
  await post({ type: 'run.state', running: true });
  await post({ type: 'run.observed', status: 'running' });
  assert.equal(await label.textContent(), '첫 응답 대기');
  assert.equal((await status()).state, 'running');
  const run = extra => ({ agentId: 'main-run-state', runId: 'run-state-fixture', request: '상태 검사', messageIds: [], status: 'running', text: '', final: false, conflicts: [], ...extra });
  await post({ type: 'chat.output', output: { id: 'run-state-output', producer: 'host', revision: 1, runs: [run({ commentary: '코드를 살펴보고 있습니다.' })] } });
  await post({ type: 'run.progress', text: '명령 실행 중' });
  assert.equal(await label.textContent(), '명령 실행 중', 'Commentary ends the first-response wait');
  assert.equal(await page.locator('#status-bar [data-item-id="elapsed"]').count(), 1, 'The default single bar counts the elapsed time');
  assert.equal(await page.locator('#run-elapsed').isHidden(), true, 'The progress line does not repeat the elapsed time');

  // #14: queued messages are counted in the status item when the bar has no queue item.
  await post({ type: 'queue.updated', count: 2 });
  assert.equal((await status()).text, '실행 중 · 대기 메시지 2건');
  assert.match((await status()).title, /대기 메시지 2건은 앞 실행이 끝나면/);
  await post({ type: 'queue.updated', count: 0 });

  // #4: a failed run reads the same in the status bar and the progress line.
  await post({ type: 'run.observed', status: 'failed' });
  await post({ type: 'run.state', running: false });
  assert.equal(await label.textContent(), '실행 실패');
  assert.deepEqual([(await status()).text, (await status()).state], ['실행 실패', 'failed']);
  assert.match((await status()).title, /오류 알림/);
  assert.equal(await page.locator('#status-bar [data-item-id="status"] svg circle').count(), 1, 'Failure has its own glyph');

  // #1: after the run, working helpers keep the status from saying idle; sending stays possible.
  const helper = (agentId, status) => ({ agentId, role: 'work', status, parentAgentId: 'main-run-state', parentRunId: 'run-state-fixture', runId: 'run-' + agentId });
  await post({ type: 'run.state', running: true });
  await post({ type: 'run.observed', status: 'completed' });
  await post({ type: 'run.state', running: false });
  await post({ type: 'agents.list', agents: [helper('helper-a', 'running'), helper('helper-b', 'running'), helper('helper-c', 'completed')], workflows: [], workflowsComplete: true });
  assert.deepEqual([(await status()).text, (await status()).state], ['보조자 2명 실행 중', 'helpers']);
  assert.match((await status()).title, /새 메시지는 바로 보낼 수 있습니다/);
  assert.equal(await page.locator('#send-button').getAttribute('aria-label'), '메시지 보내기', 'A new message can still be sent');
  await post({ type: 'run.state', running: true });
  assert.equal((await status()).text, '실행 중 · 보조자 2명', 'A new run names the helpers beside it');
  await post({ type: 'run.state', running: false });
  await post({ type: 'agents.list', agents: [helper('helper-a', 'completed'), helper('helper-b', 'completed')], workflows: [], workflowsComplete: true });
  assert.deepEqual([(await status()).text, (await status()).state], ['대기', 'idle']);

  // Helper screens L7: helpers waiting for an answer or failed lead the item, counted as the helper column counts them.
  const loop = (id, status, extra = {}) => ({ loopId: 'loop-' + id, workAgentId: 'helper-' + id, taskMode: 'work', status, parentAgentId: 'main-run-state',
    dispatchedAt: '2026-12-04T10:0' + id + ':00Z', updatedAt: '2026-12-04T10:1' + id + ':00Z',
    workflow: { id: 'flow-' + id, title: 'Helper task ' + id, index: 0, tasks: [{ id: 'task-' + id, title: 'Helper task ' + id, workRunId: 'run-' + id,
      workStatus: status === 'failed' ? 'failed' : 'running', workRun: { agentId: 'helper-' + id, runId: 'run-' + id, role: 'work', status: status === 'failed' ? 'failed' : 'running', workProfile: 'explore' } }] }, ...extra });
  const question = loop(1, 'needs-human-decision', { pendingDecision: { status: 'pending', question: 'Which file?' } }), failure = loop(2, 'failed');
  await post({ type: 'agents.list', agents: [], workflows: [question, failure], workflowsComplete: true });
  assert.deepEqual([(await status()).text, (await status()).state], ['보조자 질문 대기 1명 · 보조자 실패 1명', 'helperQuestion']);
  assert.match((await status()).title, /보조자 1명이 사용자님 답을 기다립니다/);
  assert.match((await status()).title, /보조자 1명이 실패했습니다/);
  assert.equal(await page.locator('#status-bar [data-item-id="status"] svg path').count() >= 2, true, 'A question has the speech-bubble glyph');
  await post({ type: 'agents.list', agents: [], workflows: [failure], workflowsComplete: true });
  assert.deepEqual([(await status()).text, (await status()).state], ['보조자 실패 1명', 'helperFailed']);
  await post({ type: 'run.state', running: true });
  assert.equal((await status()).text, '실행 중 · 보조자 실패 1명', 'A new run still names the failed helper');
  await post({ type: 'run.state', running: false });
  await post({ type: 'agents.list', agents: [], workflows: [], workflowsComplete: true });
  assert.deepEqual([(await status()).text, (await status()).state], ['대기', 'idle']);
}

module.exports = { checkRunStateStatus };
