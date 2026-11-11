const assert = require('node:assert/strict');

async function checkMessageSubmission(page) {
  // Offscreen transcript entries use content-visibility; read their retained labels
  // without depending on whether the browser has painted that entry this frame.
  const submissionText = async row => (await row.locator('.message-submission > span').allTextContents()).join('\n');
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'plan-work'] };
  await page.evaluate(capability => window.postMessage({ type: 'host.initialize', panelId: 'submission', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, capabilities: { submit: capability, send: capability } }, '*'), capability);
  await page.waitForFunction(() => window.saved?.panelId === 'submission');
  assert.equal(await page.locator('[data-id="user"] .message-submission').count(), 0);
  assert.equal(await page.locator('[data-id="user"] details').count(), 0);
  // The contract request is a built-in shortcut phrase sent as ordinary text; earlier contract-workflow messages keep
  // their recorded label below.
  await page.locator('#prompt').fill('Original contract request /');
  await page.locator('#prompt-shortcut-menu [data-builtin="contract"]').click();
  await page.locator('#send-button').click();
  const sent = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(sent.execution.businessMode, 'normal');
  assert.match(sent.text, /^Original contract request \S/);
  // Before the Host starts it, the sent message already shows in the conversation as waiting.
  assert.match(await page.locator(`#timeline > article.message-pending[data-pending-id="${sent.id}"]`).innerText(), /Original contract request/);
  const submission = { taskMode: 'direct', businessMode: 'contract', goal: false, guidance: '\n\nExact app-added guidance <script>unsafe()</script>' };
  await page.evaluate(({ sent, submission }) => window.postMessage({ type: 'chat.started', id: sent.id, text: sent.text, attachments: [], submission }, '*'), { sent, submission });
  const message = page.locator(`[data-id="${sent.id}"]`);
  await message.waitFor();
  assert.equal(await submissionText(message), 'Contract');
  assert.match(await message.textContent(), /Original contract request/);
  assert.equal(await message.locator('.message-guidance').count(), 0);
  assert.ok(!(await message.textContent()).includes(submission.guidance));
  assert.equal(await message.locator('script').count(), 0);
  for (const [id, metadata, expected] of [
    ['ordinary-submission', { taskMode: 'direct', businessMode: 'normal', goal: false }, ''],
    ['goal-submission', { taskMode: 'direct', businessMode: 'normal', goal: true }, 'Goal'],
    ['action-submission', { taskMode: 'plan-work', businessMode: 'normal', goal: false }, 'Plan → Work'],
    ['legacy-submission', undefined, ''],
    ['maestro-submission', { taskMode: 'work', businessMode: 'maestro', goal: true, guidance: 'INTERNAL MAESTRO' }, 'Work\nGoal']
  ]) {
    await page.evaluate(({ id, metadata }) => window.postMessage({ type: 'chat.started', id, text: id, attachments: [], submission: metadata }, '*'), { id, metadata });
    const row = page.locator(`[data-id="${id}"]`);
    await row.waitFor();
    assert.equal(expected ? await submissionText(row) : await row.locator('.message-submission').count(), expected || 0);
    assert.equal(await row.locator('details').count(), 0);
  }
  await page.waitForFunction(() => window.saved.timeline.some(item => item.id === "legacy-submission"));
  const saved = await page.evaluate(() => window.saved);
  await page.evaluate(() => window.postMessage({ type: 'chat.started', id: 'compact-guidance', text: 'ordinary-submission', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', guidance: 'Delivered instructions' } }, '*'));
  const compact = page.locator('[data-id="compact-guidance"]');
  await compact.waitFor();
  for (const width of [795, 320]) {
    await page.setViewportSize({ width, height: 740 });
    const plainBox = await page.locator('[data-id="ordinary-submission"]').boundingBox();
    const compactBox = await compact.boundingBox();
    assert.equal(compactBox.height, plainBox.height, 'Internal guidance must not add a row');
    assert.equal(await compact.locator('.message-guidance').count(), 0);
  }
  assert.deepEqual(saved.timeline.find(item => item.id === sent.id).submission, submission);
  await page.evaluate(saved => sessionStorage.setItem("submission-restoration-fixture", JSON.stringify(saved)), saved);
  await page.reload();
  await message.waitFor();
  assert.equal(await submissionText(message), 'Contract');
  assert.equal(await message.locator('.message-guidance').count(), 0);
  assert.deepEqual(await page.evaluate(id => window.saved.timeline.find(item => item.id === id).submission, sent.id), submission);
  assert.ok(!(await page.locator('[data-id="maestro-submission"]').textContent()).includes('Maestro'));
  assert.equal(await page.locator('[data-id="legacy-submission"] .message-submission').count(), 0);
}
module.exports = { checkMessageSubmission };

async function checkMessageLayout(page) {
  const text = ('작업·검증 루프를 실행해 주세요. 긴 요청과 첨부 설명이 다음 메시지와 겹치면 안 됩니다.\n').repeat(18);
  await page.evaluate(text => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [
    { type: 'user', id: 'layout-short', text: '이미지 아이콘을 확인해 주세요.' },
    { type: 'user', id: 'layout-long', text, submission: { taskMode: 'work-verification', guidance: text } },
    { type: 'assistant', id: 'layout-commentary', phase: 'commentary', text: '확인 중입니다.' },
    { type: 'assistant', id: 'layout-answer', phase: 'final', text: '확인 결과입니다.\n\n- Work 실행: `run-example`\n- 최종 판정: pass' }
  ] })), text);
  await page.reload();
  await page.locator('[data-id="layout-long"]').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.message-assistant > .transcript-marker').count(), 0, 'Answers and progress messages have no decorative transcript dot');
  assert.equal(await page.locator('[data-id="layout-short"] > .transcript-marker .submission-chevron').count(), 1, 'The user message chevron remains');
  assert.equal(await page.locator('[data-id="layout-answer"] li').count(), 2, 'Markdown list items remain intact');
  for (const width of [795, 360]) {
    await page.setViewportSize({ width, height: 420 });
    {
      assert.equal(await page.locator('[data-id="layout-long"] .message-guidance').count(), 0);
      const collisions = await page.locator('#timeline > .message').evaluateAll(messages => messages.flatMap((message, index) => {
        const box = message.getBoundingClientRect();
        const content = message.querySelector('.message-content').getBoundingClientRect();
        const next = messages[index + 1]?.getBoundingClientRect();
        return content.bottom > box.bottom + 1 || (next && content.bottom > next.top + 1) ? [message.dataset.id] : [];
      }));
      assert.deepEqual(collisions, [], `Messages must retain their content height: width=${width}`);
    }
  }
}
module.exports.checkMessageLayout = checkMessageLayout;
