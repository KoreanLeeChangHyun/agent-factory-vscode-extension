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
  await emit({ type: 'chat.assistant', text: '**질문 [1/5]:** 어디에서 일하시겠습니까?\n\n' + table + '\n\n**권고:** 2번 사무실', phase: 'final', runId: 'question' });
  assert.equal(await page.locator('.interview-dock-header > .interview-picker').count(), 1, 'Owner selector belongs inside the interview header');
  const choices = page.locator('.interview-choice');
  assert.equal(await choices.count(), 3);
  assert.equal(await page.locator('.interview-dock-progress').textContent(), '질문 1/5');
  assert.equal(await page.locator('.interview-dock-question').textContent(), '어디에서 일하시겠습니까?');
  await page.locator('#prompt').fill('작성 중인 답변');
  const sentBeforeClose = await page.evaluate(() => window.sentMessages.length);
  await page.getByRole('button', { name: '인터뷰 닫기', exact: true }).click();
  assert.equal(await page.locator('#interview-dock .interview-dock-table').count(), 0);
  assert.equal(await page.locator('#interview-dock').isHidden(), true);
  assert.equal(await page.locator('.interview-picker').count(), 0);
  assert.equal(await page.locator('#interview-button').isEnabled(), true);
  if (process.env.AF_INTERVIEW_CLOSED_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_CLOSED_SHOT });
  assert.equal(await page.locator('#prompt').inputValue(), '작성 중인 답변');
  assert.equal(await page.evaluate(() => window.sentMessages.length), sentBeforeClose);
  await page.locator('#interview-button').click();
  assert.equal(await page.locator('#interview-dock').isVisible(), true);
  assert.equal(await page.locator('.interview-dock-header > .interview-picker').count(), 1);
  assert.equal(await page.locator('#prompt').inputValue(), '작성 중인 답변');
  await page.locator('#prompt').fill('');
  const areas = await page.locator('#interview-dock').evaluate(dock => {
    const header = dock.querySelector('.interview-dock-header').getBoundingClientRect();
    const question = dock.querySelector('.interview-dock-question').getBoundingClientRect();
    return { headerBottom: header.bottom, questionTop: question.top, headerHasQuestion: dock.querySelector('.interview-dock-header .interview-dock-question') !== null };
  });
  assert.equal(areas.headerHasQuestion, false, 'The question is outside the header');
  assert.equal(await page.locator('.interview-dock-header .interview-dock-action').count(), 2, 'Skip and stop are in the header');
  assert.equal(await page.locator('#interview-dock > :last-child').evaluate(node => node.tagName), 'TABLE', 'No footer below the table');
  assert.ok(areas.questionTop >= areas.headerBottom, JSON.stringify(areas));
  assert.equal(await page.locator('.interview-dock-table tbody tr').nth(1).locator('.interview-dock-recommended').count(), 1);
  assert.deepEqual(await page.locator('.interview-dock-table th').allTextContents(), ['선택', '결정', '장점', '단점']);
  assert.deepEqual(await page.locator('.interview-dock-table tbody tr').first().locator('td').allTextContents(), ['1', '집', '조용함', '고립']);
  if (process.env.AF_INTERVIEW_MARKDOWN_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_MARKDOWN_SHOT });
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
  const box = page.locator('#interview-dock');
  assert.equal(await box.isVisible(), true, 'The box stays after a reply while the interview continues');
  assert.equal(await page.locator('.interview-dock-table tbody tr').nth(1).getAttribute('class'), 'is-chosen');
  for (let i = 0; i < 3; i++) assert.equal(await choices.nth(i).isDisabled(), true);
  const started = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  await emit({ ...started, type: 'chat.started' });
  await emit({ type: 'chat.assistant', text: '**질문 [2/5]:** 몇 시에 시작하시겠습니까?\n\n' + table.replace('집', '아침'), phase: 'final', runId: 'question-2' });
  assert.equal(await page.locator('.interview-dock-progress').textContent(), '질문 2/5');
  assert.equal(await page.locator('.interview-dock-step').first().isEnabled(), true);
  assert.equal(await page.locator('.interview-dock-step').last().isDisabled(), true);
  if (process.env.AF_INTERVIEW_SECOND_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_SECOND_SHOT });
  await page.locator('.interview-dock-step').first().click();
  assert.equal(await page.locator('.interview-dock-progress').textContent(), '질문 1/5');
  assert.equal(await page.locator('.interview-dock-table tbody tr').nth(1).getAttribute('class'), 'is-chosen');
  assert.equal(await page.locator('.interview-dock-action').count(), 0, 'An answered question is shown for reference');
  await page.locator('.interview-dock-step').last().click();
  assert.equal(await page.locator('.interview-dock-progress').textContent(), '질문 2/5');
  await page.locator('.interview-dock-fold').click();
  assert.equal(await page.locator('.interview-dock-table').count(), 0, 'Folding leaves only the question line');
  assert.equal(await page.locator('.interview-dock-fold').getAttribute('aria-expanded'), 'false');
  if (process.env.AF_INTERVIEW_FOLDED_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_FOLDED_SHOT });
  await page.locator('.interview-dock-fold').click();
  assert.equal(await page.locator('.interview-dock-table').count(), 1);
  assert.equal(await page.locator('.message .interview-choice').count(), 0, 'The Markdown table stays a record without buttons');
  assert.equal(await page.locator('.decision-reply').count(), 0);
  for (const [label, answer] of [['Yes', '1'], ['No', '2']]) {
    const previous = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
    await emit({ ...previous, type: 'chat.started' });
    await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'confirmation-' + label, reset: true });
    await emit({ type: 'chat.assistant', text: '로그인 흐름의 요구사항을 확인하는 인터뷰를 제안합니다.\n\n**질문 [1/1]:** 이 범위로 인터뷰를 진행할까요?\n\n| 선택지 | 결정 | 설명 |\n|---|---|---|\n| 1 | Yes | 제안한 인터뷰 시작 |\n| 2 | No | 주제나 범위 수정 |', phase: 'final', runId: 'confirm-' + label });
    assert.equal(await page.locator('.interview-choice').count(), 2);
    await page.locator('.interview-dock-table tbody tr').filter({ hasText: label }).locator('.interview-choice').click();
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
  const dock = page.locator('#interview-dock');
  assert.equal(await dock.isVisible(), true, 'The open question is shown above the composer');
  assert.equal(await page.locator('.message .interview-choice').count(), 0, 'The timeline keeps only the question line');
  assert.equal(await page.locator('.interview-record-question').filter({ hasText: '질문 [1/1]: 어디에서 일하시겠습니까?' }).count(), 1);
  assert.equal(await dock.locator('.interview-dock-progress').textContent(), '질문 1/1');
  assert.equal(await dock.locator('.interview-dock-option').count(), 2);
  assert.equal(await dock.locator('.interview-dock-table tbody tr').nth(1).locator('.interview-dock-recommended').textContent(), '권고');
  const dockBox = await dock.boundingBox();
  const composerBox = await page.locator('.composer').boundingBox();
  assert.ok(dockBox.y + dockBox.height <= composerBox.y + 1, JSON.stringify({ dockBox, composerBox }));
  if (process.env.AF_INTERVIEW_DOCK_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_DOCK_SHOT });
  await dock.locator('.interview-dock-option').nth(1).click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1).text), 'office');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1).execution.intentAnswer),
    { agentId: 'interview', requestId: 'request-location', questionId: 'location-1-of-1', revision: 2 });
  assert.equal(await dock.isHidden(), true, 'The box closes once answered');
  assert.equal(await page.locator('.interview-record-decision').textContent(), '결정: 사무실');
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
  await emit({ ...typed, type: 'chat.started' });
  assert.equal(await page.locator('#interview-dock').isHidden(), true);
  assert.equal(await page.locator('.interview-record-decision').textContent(), '결정: 팀 내부에서만 사용해 주세요.');
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'skip', reset: true });
  await emit({ type: 'interview.question', runId: 'skip-run', question: {
    id: 'scope', current: 2, total: 3, text: '범위를 선택해 주세요.', yesNo: false,
    intent: { agentId: 'interview', requestId: 'request-scope', questionId: 'scope', revision: 1 },
    options: [{ value: 'a', label: '작게', pros: '빠름', cons: '부족' }, { value: 'b', label: '크게', pros: '충분', cons: '느림' }]
  } });
  await page.locator('.interview-dock-action').filter({ hasText: '건너뛰기' }).click();
  const skipped = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(skipped.text, '이 질문은 건너뛰겠습니다.');
  assert.deepEqual(skipped.execution.intentAnswer, { agentId: 'interview', requestId: 'request-scope', questionId: 'scope', revision: 1 });
  // Human 2026-11-11: an open interview has a number, and replies go to the session conducting it.
  assert.match(await page.locator('.interview-dock-title').textContent(), /^인터뷰 #\d+$/);
  await emit({ ...skipped, type: 'chat.started' });
  await page.locator('#prompt').fill('범위는 나중에 다시 정하겠습니다.');
  await page.locator('#prompt').press('Enter');
  const followUp = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(followUp.text, '범위는 나중에 다시 정하겠습니다.');
  assert.equal(followUp.execution.sessionTarget, 'interview', JSON.stringify(followUp.execution));
  assert.equal(followUp.execution.interviewTarget, true);
  await emit({ ...followUp, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'owners', reset: true });
  for (const owner of ['owner-a', 'owner-b']) {
    await emit({ type: 'interview.question', runId: owner, question: {
      id: owner, current: 1, total: 2, text: owner + ' 질문',
      options: [{ value: 'yes', label: '예' }, { value: 'no', label: '아니요' }],
      intent: { agentId: owner, requestId: 'request-' + owner, questionId: owner, revision: 1 }
    } });
  }
  const picker = page.locator('.interview-picker');
  const ownerA = await picker.locator('option').filter({ hasText: 'owner-a' }).getAttribute('value');
  const ownerB = await picker.locator('option').filter({ hasText: 'owner-b' }).getAttribute('value');
  await page.locator('#prompt').fill('선택해도 유지되는 초안');
  await picker.selectOption(ownerA);
  assert.equal(await page.locator('.interview-dock-question').textContent(), 'owner-a 질문');
  assert.equal(await page.locator('.interview-dock-option').first().isEnabled(), true);
  await page.getByRole('button', { name: '인터뷰 닫기', exact: true }).click();
  await emit({ type: 'chat.assistant', text: '상태 갱신', phase: 'commentary', runId: 'owner-b' });
  assert.equal(await page.locator('#interview-dock .interview-dock-table').count(), 0, 'Updates do not reopen the question body');
  assert.equal(await page.locator('#interview-dock').isHidden(), true);
  await page.locator('#interview-button').click();
  assert.equal(await page.locator('.interview-dock-question').textContent(), 'owner-a 질문');
  await picker.selectOption(ownerB);
  assert.equal(await page.locator('.interview-dock-question').textContent(), 'owner-b 질문');
  await picker.selectOption(ownerA);
  assert.equal(await page.locator('#prompt').inputValue(), '선택해도 유지되는 초안');
  await page.locator('.interview-dock-option').first().click();
  const selectedAnswer = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(selectedAnswer.execution.intentAnswer.agentId, 'owner-a');
  await picker.selectOption(ownerB);
  for (const viewport of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    const closeBox = await page.locator('.interview-dock-close').boundingBox();
    assert.ok(closeBox && closeBox.x >= 0 && closeBox.x + closeBox.width <= viewport.width);
  }

  await emit({ ...selectedAnswer, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'long-decision', reset: true });
  await emit({ type: 'interview.question', runId: 'long-decision', question: {
    id: 'long-decision', current: 2, total: 5, text: '메모 내용은 어떤 형식으로 쓸 수 있게 할까요?',
    options: [{ value: 'plain', label: '일반 텍스트' }, { value: 'rich', label: '서식 있는 텍스트' }],
    intent: { agentId: 'owner-a', requestId: 'long-decision', questionId: 'long-decision', revision: 1 }
  } });
  const longReply = '긴 답변에서도 인터뷰 제목과 진행 번호가 한 줄에 유지되어야 합니다. '.repeat(8);
  await page.locator('#prompt').fill(longReply);
  await page.locator('#prompt').press('Enter');
  assert.match(await page.locator('.interview-picker option:checked').textContent(), /다음 질문 대기/);
  assert.equal(await page.locator('.interview-dock-decision').textContent(), '결정: ' + longReply.trim());
  for (const viewport of [{ width: 786, height: 556 }, { width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    const titleMetrics = await page.locator('.interview-dock-title').evaluate(node => ({
      height: node.getBoundingClientRect().height, size: parseFloat(getComputedStyle(node).fontSize), whiteSpace: getComputedStyle(node).whiteSpace
    }));
    assert.equal(titleMetrics.whiteSpace, 'nowrap');
    const titleBox = await page.locator('.interview-dock-title').boundingBox();
    const pickerBox = await page.locator('.interview-picker').boundingBox();
    assert.ok(titleBox.y < pickerBox.y + pickerBox.height && pickerBox.y < titleBox.y + titleBox.height, 'Selector and title share the header row');
    assert.ok(titleMetrics.height < titleMetrics.size * 2, JSON.stringify(titleMetrics));
    const closeBox = await page.locator('.interview-dock-close').boundingBox();
    assert.ok(closeBox && closeBox.x >= 0 && closeBox.x + closeBox.width <= viewport.width);
  }
  if (process.env.AF_INTERVIEW_LONG_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_LONG_SHOT });

  const longSubmission = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  await emit({ ...longSubmission, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'recommendation-layout', reset: true });
  await emit({ type: 'interview.question', runId: 'recommendation-layout', question: {
    id: 'recommendation-layout', current: 2, total: 5,
    text: '메모 내용은 어떤 형식으로 쓸 수 있게 할까요? 형식에 따라 편집 화면에 서식 도구 모음이나 체크 항목 같은 요소를 둘지가 정해집니다.',
    options: [
      { value: 'plain', label: '일반 텍스트만', pros: '편집 화면이 가장 단순하고 모바일에서 빠르게 쓸 수 있습니다.', cons: '굵게, 목록 같은 강조나 구조를 표현할 수 없습니다.' },
      { value: 'check', label: '일반 텍스트 + 체크리스트', pros: '장보기·할 일을 체크하며 쓸 수 있어 활용도가 높고, 도구는 하나만 추가하면 됩니다.', cons: '텍스트 줄과 체크 항목을 서로 바꾸는 조작을 설계해야 합니다.' },
      { value: 'rich', label: '서식 있는 텍스트 (굵게·제목·목록·체크리스트 등)', pros: '문서처럼 정돈된 메모를 쓸 수 있습니다.', cons: '모바일의 좁은 화면에 서식 도구 모음이 들어가야 해서 편집 화면이 복잡해집니다.' }
    ], recommendedValue: 'check',
    intent: { agentId: 'A15', requestId: 'recommendation-layout', questionId: 'recommendation-layout', revision: 1 }
  } });
  for (const width of [786, 465, 380]) {
    await page.setViewportSize({ width, height: 650 });
    const alignment = await page.locator('.interview-dock-label').nth(1).evaluate(cell => {
      const name = cell.querySelector('.interview-dock-option-name').getBoundingClientRect();
      const badge = cell.querySelector('.interview-dock-recommended').getBoundingClientRect();
      const bounds = cell.getBoundingClientRect();
      return { right: name.right, badgeLeft: badge.left, nameTop: name.top, badgeTop: badge.top, badgeRight: badge.right, cellRight: bounds.right };
    });
    assert.ok(alignment.badgeLeft >= alignment.right, JSON.stringify(alignment));
    assert.ok(Math.abs(alignment.badgeTop - alignment.nameTop) < 8, JSON.stringify(alignment));
    assert.ok(alignment.badgeRight <= alignment.cellRight, JSON.stringify(alignment));
  }
  await page.setViewportSize({ width: 786, height: 650 });
  if (process.env.AF_INTERVIEW_BADGE_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_BADGE_SHOT });

}

module.exports = { checkInterviewChoices };
