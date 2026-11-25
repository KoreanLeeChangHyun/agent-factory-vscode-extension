const assert = require('node:assert/strict');

// Human 2026-11-18 (messages f05509ff, f95610ed): every question to the Human goes through the interview, and the chat's
// proposal numbers are removed. A Main answer that ended needing a decision without an interview question opens the box
// as "답변 필요" with only the reply input and a link to the answer; [[proposal]] marks show as plain text.
async function checkDecisionInterview(page) {
  const emit = async value => {
    await page.evaluate(value => window.postMessage(value, '*'), value);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  const dock = page.locator('#interview-dock');
  const capability = { model: true, taskModes: ['direct'] };
  const start = async name => {
    await emit({ type: 'host.initialize', panelId: name, agentId: 'main-' + name, conversationId: name, role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
    await emit({ type: 'session.bound', agentId: 'main-' + name, conversationId: name, reset: true });
  };
  await page.setViewportSize({ width: 760, height: 720 });

  // A new answer with proposal marks: plain text, no number badge, no registry request.
  await start('marks');
  await emit({ type: 'chat.assistant', phase: 'final', runId: 'run-marks',
    text: '[[topic: 캐시 정리]]\n\n1. [[proposal: x]] 캐시를 지웁니다.\n2. [[proposal: 재시작]] **재시작** 후 확인합니다.' });
  const marked = page.locator('.message', { hasText: '캐시를 지웁니다' }).last();
  await marked.waitFor();
  const shown = await marked.locator('.message-content').innerText();
  assert.doesNotMatch(shown, /\[\[|#\d+(?:-\d+)?/, 'No raw mark or number is shown: ' + shown);
  assert.match(shown, /캐시 정리/);
  assert.match(shown, /x 캐시를 지웁니다/);
  assert.equal(await page.locator('.proposal-ref, .topic-ref-label, .proposal-reference-list, .proposal-source-list').count(), 0);
  assert.equal((await sent('topicReferences.claim')).length + (await sent('topicReferences.request')).length, 0);
  assert.equal(await dock.isHidden(), true, 'A finished answer without a decision asks nothing');

  // needs-human-decision without an interview question: the box asks for a reply.
  await start('decision');
  await emit({ type: 'chat.started', id: 'ask', text: '배포 준비해 주세요', attachments: [], submission: { runId: 'run-decision', taskMode: 'direct' } });
  const prose = '배포 준비를 마쳤습니다. 변경 내용은 화면 정리와 검사 보강입니다.\n\n' +
    '어느 브랜치로 배포할지 정해 주시면 바로 진행하겠습니다. `main`과 `release/1.0.33` 중 하나를 알려 주세요.';
  await emit({ type: 'chat.assistant', phase: 'final', runId: 'run-decision', text: prose });
  await emit({ type: 'run.state', running: false });
  assert.equal(await dock.isHidden(), true, 'Before the decision is recorded the answer is ordinary');
  await emit({ type: 'decision.pending', runId: 'run-decision' });
  await dock.waitFor({ state: 'visible' });
  assert.equal(await dock.locator('.interview-dock-title').textContent(), '답변 필요');
  assert.equal(await dock.locator('.interview-dock-progress').count(), 0);
  assert.equal(await dock.locator('.interview-dock-table, .interview-choice, .interview-dock-action').count(), 0, 'No choices, skip or stop');
  assert.doesNotMatch(await dock.innerText(), /배포 준비를 마쳤습니다|release\/1\.0\.33/, 'The box links to the answer instead of repeating it');
  const link = dock.getByRole('button', { name: '답변으로 이동' });
  assert.equal(await link.count(), 1);
  const input = dock.locator('.interview-dock-input');
  assert.equal(await input.isEnabled(), true);
  if (process.env.AF_DECISION_INTERVIEW_SHOT) await page.screenshot({ path: process.env.AF_DECISION_INTERVIEW_SHOT });

  // The link moves to the answer that asked.
  await page.locator('#timeline').evaluate(timeline => { timeline.scrollTop = 0; });
  await link.click();
  const answer = page.locator('.message.request-revealed');
  await answer.waitFor();
  assert.match(await answer.innerText(), /어느 브랜치로 배포할지/);

  // A reply from the box goes to the chat and closes the request.
  await input.fill('main으로 배포');
  await input.press('Enter');
  const reply = (await sent('chat.send')).at(-1);
  assert.equal(reply.text, 'main으로 배포');
  await emit({ type: 'decision.pending', runId: null });
  assert.equal(await dock.isHidden(), true, 'The answered decision leaves the box');

  // An answer that already asks an interview question keeps the interview (choices and progress), not "답변 필요".
  await start('question');
  const table = '| 선택지 | 결정 | 장점 | 단점 |\n|---|---|---|---|\n| 1 | main | 바로 반영 | 위험 |\n| 2 | release | 안전 | 느림 |';
  await emit({ type: 'chat.assistant', phase: 'final', runId: 'run-question', text: '**질문 [1/2]:** 어느 브랜치로 배포할까요?\n\n' + table });
  await emit({ type: 'decision.pending', runId: 'run-question' });
  await dock.waitFor({ state: 'visible' });
  assert.equal(await dock.locator('.interview-dock-progress').textContent(), '질문 1/2');
  assert.equal(await dock.locator('.interview-dock-option').count(), 2);
  assert.equal(await dock.getByRole('button', { name: '답변으로 이동' }).count(), 0);

  // A structured interview.question of the same run is the question; the prose answer is not asked twice.
  await start('structured');
  await emit({ type: 'interview.question', runId: 'run-structured', question: { id: 'q1', current: 1, total: 1, text: '배포할까요?',
    options: [{ value: '1', label: 'Yes', pros: '반영', cons: '위험' }, { value: '2', label: 'No', pros: '안전', cons: '지연' }], yesNo: true } });
  await emit({ type: 'chat.assistant', phase: 'final', runId: 'run-structured', text: '배포 여부를 골라 주세요.' });
  await emit({ type: 'decision.pending', runId: 'run-structured' });
  await dock.waitFor({ state: 'visible' });
  assert.notEqual(await dock.locator('.interview-dock-title').textContent(), '답변 필요');
  assert.equal(await dock.locator('.interview-dock-option').count(), 2);
}

module.exports = { checkDecisionInterview };
