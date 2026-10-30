const assert = require('node:assert/strict');

async function checkInterviewChoices(page) {
  const emit = async value => {
    await page.evaluate(value => window.postMessage(value, '*'), value);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  const capability = { model: true, taskModes: ['direct'] };
  await emit({ type: 'host.initialize', panelId: 'interview', role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  const table = '| 선택지 | 결정 | 장점 | 단점 |\n|---|---|---|---|\n| 1 | 집 | 조용함 | 고립 |\n| 2 | 사무실 | 협업 | 소음 |\n| 3 | 카페 | 전환 | 비용 |';
  await emit({ type: 'chat.assistant', text: table, phase: 'final', runId: 'comparison' });
  assert.equal(await page.locator('.interview-choice').count(), 0);
  for (const heading of ['**질문 [9/10, 추가 확인]:** 알림 조건은?', '**Question [9/10, follow-up]:** Which condition?']) {
    await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'variant-' + heading, reset: true });
    await emit({ type: 'chat.assistant', text: heading + '\n\n조건에 대한 설명입니다.\n\n' + table + '\n\n' + table, phase: 'final', runId: heading });
    assert.equal(await page.locator('.interview-choice').count(), 3, 'Only the designated table gets buttons');
    await page.setViewportSize({ width: 380, height: 720 });
    const header = page.locator('table.interview-options th').first();
    assert.equal(await header.evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap');
    assert.ok((await header.boundingBox()).width >= 50);
  }
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'standard', reset: true });
  await emit({ type: 'chat.assistant', text: '**질문 [1/5]:** 어디에서 일하시겠습니까?\n\n' + table, phase: 'final', runId: 'question' });
  const choices = page.locator('.interview-choice');
  assert.equal(await choices.count(), 3);
  for (let i = 0; i < 3; i++) assert.equal(await choices.nth(i).isEnabled(), true);
  await page.locator('#prompt').fill('작성 중인 초안');
  await choices.nth(1).focus();
  await page.keyboard.press('Enter');
  const sends = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  assert.equal(sends.length, 1);
  assert.equal(sends[0].text, '2');
  assert.deepEqual(sends[0].attachments, []);
  assert.equal(sends[0].execution.goal, false);
  assert.equal(await page.locator('#prompt').inputValue(), '작성 중인 초안');
  for (let i = 0; i < 3; i++) assert.equal(await choices.nth(i).isDisabled(), true);
  assert.equal(await page.locator('.decision-reply').count(), 0);
  for (const [label, answer] of [['Yes', '1'], ['No', '2']]) {
    const previous = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
    await emit({ ...previous, type: 'chat.started' });
    await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'confirmation-' + label, reset: true });
    await emit({ type: 'chat.assistant', text: '로그인 흐름의 요구사항을 확인하는 인터뷰를 제안합니다.\n\n**질문 [1/1]:** 이 범위로 인터뷰를 진행할까요?\n\n| 선택지 | 결정 | 설명 |\n|---|---|---|\n| 1 | Yes | 제안한 인터뷰 시작 |\n| 2 | No | 주제나 범위 수정 |', phase: 'final', runId: 'confirm-' + label });
    assert.equal(await page.locator('.interview-choice').count(), 2);
    await page.locator('.interview-choice').filter({ hasText: label }).click();
    assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1).text), answer);
    assert.equal(await page.locator('#prompt').inputValue(), '작성 중인 초안');
  }
  const pendingConfirmation = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  await emit({ ...pendingConfirmation, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'structured', reset: true });
  await emit({ type: 'interview.question', runId: 'structured-run', question: {
    id: 'location-1-of-1', current: 1, total: 1, text: '어디에서 일하시겠습니까?',
    options: [
      { value: 'home', label: '집', pros: '조용함', cons: '고립' },
      { value: 'office', label: '사무실', pros: '협업', cons: '소음' }
    ], recommendedValue: 'office', yesNo: false,
    intent: { agentId: 'interview', requestId: 'request-location', questionId: 'location-1-of-1', revision: 2 }
  } });
  assert.equal(await page.locator('table.interview-options').count(), 1);
  assert.equal(await page.locator('.interview-choice').count(), 2);
  assert.equal(await page.locator('.message-content').filter({ hasText: '권고: 사무실' }).count(), 1);
  const structuredCells = await page.locator('table.interview-options').evaluate(table => {
    const box = cell => { const style = getComputedStyle(cell); return { border: style.borderTopWidth, padding: parseFloat(style.paddingLeft), width: cell.getBoundingClientRect().width }; };
    return { head: box(table.querySelector('th:nth-child(2)')), cell: box(table.querySelector('tbody td:nth-child(2)')), choice: box(table.querySelector('tbody td:first-child')) };
  });
  assert.notEqual(structuredCells.head.border, '0px');
  assert.notEqual(structuredCells.cell.border, '0px');
  assert.ok(structuredCells.cell.padding > 0, JSON.stringify(structuredCells));
  assert.ok(structuredCells.choice.width < structuredCells.cell.width + 80, JSON.stringify(structuredCells));
  await page.locator('.interview-choice').nth(1).click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1).text), 'office');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1).execution.intentAnswer),
    { agentId: 'interview', requestId: 'request-location', questionId: 'location-1-of-1', revision: 2 });
  const selected = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  await emit({ ...selected, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'free-text', reset: true });
  await emit({ type: 'interview.question', runId: 'free-text-run', question: {
    id: 'audience', current: 1, total: 1, text: '사용 대상을 선택해 주세요.', yesNo: false,
    intent: { agentId: 'interview', requestId: 'request-audience', questionId: 'audience', revision: 5 },
    options: [{ value: 'team', label: '팀 내부', pros: '제한된 접근', cons: '범위 제한' },
      { value: 'public', label: '전체 공개', pros: '넓은 접근', cons: '외부 공개' }]
  } });
  await page.locator('#prompt').fill('팀 내부에서만 사용해 주세요.');
  await page.locator('#prompt').press('Enter');
  const typed = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(typed.text, '팀 내부에서만 사용해 주세요.');
  assert.deepEqual(typed.execution.intentAnswer,
    { agentId: 'interview', requestId: 'request-audience', questionId: 'audience', revision: 5 });
  assert.equal(typed.execution.taskMode, 'direct');
}

module.exports = { checkInterviewChoices };
