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
  // Closing sends the host nothing but the tab icon's asking report.
  assert.deepEqual(await page.evaluate(count => window.sentMessages.slice(count).filter(message => message.type !== 'tab.attention'), sentBeforeClose), []);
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
  // Single-chat audit #11: the answer's one place is a labelled row with its own send button below the table.
  assert.equal(await page.locator('#interview-dock > :last-child').evaluate(node => node.className), 'interview-dock-reply', 'Only the reply row is below the table');
  assert.deepEqual(await page.locator('.interview-dock-reply > *').evaluateAll(nodes => nodes.map(node => node.className.split(' ').at(-1))), ['interview-dock-reply-label', 'interview-dock-input', 'interview-dock-send']);
  assert.equal(await page.getByLabel('답변', { exact: true }).evaluate(node => node.className), 'interview-dock-input');
  assert.equal(await page.locator('.interview-dock-input').getAttribute('rows'), '2');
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
  assert.equal(sends[0].execution.interviewAnswer.optionLabel, '사무실');
  assert.equal(sends[0].execution.interviewAnswer.optionNumber, 2);
  assert.equal(sends[0].execution.interviewAnswer.questionTotal, 5);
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
  // The choice is marked quietly: its number keeps full strength while the others are dimmed.
  const opacities = await page.locator('.interview-dock-option').evaluateAll(buttons => buttons.map(button => getComputedStyle(button).opacity));
  assert.equal(opacities[1], '1', JSON.stringify(opacities));
  assert.ok(Number(opacities[0]) < 1, JSON.stringify(opacities));
  assert.equal(await page.locator('.interview-dock-action').count(), 0, 'An answered question is shown for reference');
  await page.locator('.interview-dock-step').last().click();
  assert.equal(await page.locator('.interview-dock-progress').textContent(), '질문 2/5');
  await page.locator('.interview-dock-input').fill('접어도 남는 답 초안');
  await page.locator('.interview-dock-fold').click();
  assert.equal(await page.locator('.interview-dock-table').count(), 0, 'Folding leaves only the question line');
  assert.equal(await page.locator('.interview-dock-reply').count(), 0, 'A folded box has no reply row');
  assert.equal(await page.locator('.interview-dock-fold').getAttribute('aria-expanded'), 'false');
  if (process.env.AF_INTERVIEW_FOLDED_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_FOLDED_SHOT });
  await page.locator('.interview-dock-fold').click();
  assert.equal(await page.locator('.interview-dock-table').count(), 1);
  assert.equal(await page.locator('.interview-dock-input').inputValue(), '접어도 남는 답 초안', 'Opening again keeps the draft');
  await page.locator('.interview-dock-input').fill('');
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
  // Human report 2026-11-15 (message 5c81787b): before the session numbers arrive the picker never shows the raw agent ID.
  assert.equal((await page.locator('.interview-picker').textContent()).includes('interview ·'), false, await page.locator('.interview-picker').textContent());
  assert.equal(await page.locator('.message .interview-choice').count(), 0, 'The timeline keeps only the question line');
  // Single-chat audit #8: the record shows the box's question mark instead of the raw "질문 [1/1]:".
  assert.equal(await page.locator('.interview-record-question').filter({ hasText: '어디에서 일하시겠습니까?' }).locator('.interview-question-mark').textContent(), '질문 1/1');
  assert.equal(await page.locator('.interview-record-question').filter({ hasText: '질문 [1/1]:' }).count(), 0);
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
  assert.deepEqual(selected.execution.interviewAnswer, { questionId: 'location-1-of-1', questionNumber: 1, questionTotal: 1, optionNumber: 2, optionLabel: '사무실', value: 'office', agentId: 'interview' });
  await emit({ ...selected, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'free-text', reset: true });
  await emit({ type: 'interview.question', runId: 'free-text-run', question: {
    id: 'audience', current: 1, total: 1, text: '사용 대상을 선택해 주세요.', yesNo: false,
    intent: { agentId: 'interview', requestId: 'request-audience', questionId: 'audience', revision: 5 },
    options: [{ value: 'team', label: '팀 내부', pros: '제한된 접근', cons: '범위 제한' },
      { value: 'public', label: '전체 공개', pros: '넓은 접근', cons: '외부 공개' }]
  } });
  // Human 2026-11-15 (message 8e5591d1): the composer talks about other things without answering the interview; the
  // box's own reply input answers it.
  await page.locator('#prompt').fill('인터뷰와 상관없는 이야기');
  await page.locator('#prompt').press('Enter');
  const unrelated = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(unrelated.execution.intentAnswer, undefined, JSON.stringify(unrelated.execution));
  assert.equal(unrelated.execution.interviewTarget, undefined);
  assert.equal(unrelated.execution.interviewAnswer, undefined);
  await emit({ ...unrelated, type: 'chat.started' });
  assert.equal(await page.locator('#interview-dock').isVisible(), true, 'A composer message leaves the question open');
  assert.equal(await page.locator('.interview-dock-option').first().isEnabled(), true);
  await page.locator('#prompt').focus();
  await page.keyboard.press('Control+ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'interview-dock-input', 'Ctrl+Up moves to the reply box');
  await page.keyboard.press('Control+ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'prompt', 'Ctrl+Down moves back to the composer');
  await page.locator('.interview-dock-input').fill('팀 내부에서만 사용해 주세요.');
  await page.locator('.interview-dock-input').press('Enter');
  const typed = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(typed.text, '팀 내부에서만 사용해 주세요.');
  assert.equal(typed.execution.interviewAnswer, undefined);
  assert.deepEqual(typed.execution.intentAnswer,
    { agentId: 'interview', requestId: 'request-audience', questionId: 'audience', revision: 5 });
  assert.equal(typed.execution.taskMode, 'direct');
  await emit({ ...typed, type: 'chat.started' });
  assert.equal(await page.locator('#interview-dock').isHidden(), true);
  assert.equal(await page.locator('.interview-record-decision').textContent(), '결정: 팀 내부에서만 사용해 주세요.');
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'numeric-free-text', reset: true });
  await emit({ type: 'interview.question', runId: 'numeric-free-run', question: {
    id: 'numeric-free', current: 1, total: 1, text: '선택해 주세요.', yesNo: false,
    options: [{ value: '1', label: '첫 선택', pros: '장점', cons: '단점' }, { value: '2', label: '다음 선택', pros: '장점', cons: '단점' }]
  } });
  await page.locator('.interview-dock-input').fill('1');
  await page.locator('.interview-dock-input').press('Enter');
  const typedNumber = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(typedNumber.text, '1');
  assert.equal(typedNumber.execution.interviewAnswer, undefined, 'Typed option values are still free input');
  await emit({ ...typedNumber, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'skip', reset: true });
  await emit({ type: 'interview.question', runId: 'skip-run', question: {
    id: 'scope', current: 2, total: 3, text: '범위를 선택해 주세요.', yesNo: false,
    intent: { agentId: 'interview', requestId: 'request-scope', questionId: 'scope', revision: 1 },
    options: [{ value: 'a', label: '작게', pros: '빠름', cons: '부족' }, { value: 'b', label: '크게', pros: '충분', cons: '느림' }], recommendedValue: 'b'
  } });
  // Skip hands the call back on a stated default: the recommendation, named in the hover tip and in the reply.
  const skip = page.locator('.interview-dock-action').filter({ hasText: '건너뛰기' });
  assert.equal(await skip.getAttribute('title'), '권고안(크게)으로 진행');
  await skip.click();
  const skipped = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(skipped.text, '이 질문은 건너뛰겠습니다. 권고안(크게)으로 진행해 주십시오.');
  assert.deepEqual(skipped.execution.intentAnswer, { agentId: 'interview', requestId: 'request-scope', questionId: 'scope', revision: 1 });
  // Human 2026-11-11: an open interview has a number. Composer messages are assigned as usual (message 8e5591d1).
  assert.match(await page.locator('.interview-dock-title').textContent(), /^인터뷰 #\d+$/);
  await emit({ ...skipped, type: 'chat.started' });
  await page.locator('#prompt').fill('범위는 나중에 다시 정하겠습니다.');
  await page.locator('#prompt').press('Enter');
  const followUp = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(followUp.text, '범위는 나중에 다시 정하겠습니다.');
  assert.equal(followUp.execution.sessionTarget, undefined, JSON.stringify(followUp.execution));
  assert.equal(followUp.execution.interviewTarget, undefined);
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
  assert.equal((await picker.textContent()).includes('owner-a'), false, 'No raw agent ID before the session numbers arrive');
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'owner-a', number: 'A01' }, { agentId: 'owner-b', number: 'A02' }] });
  const ownerA = await picker.locator('option').filter({ hasText: 'A01' }).getAttribute('value');
  const ownerB = await picker.locator('option').filter({ hasText: 'A02' }).getAttribute('value');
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
    // A narrow header stays one row: the picker gives way and never runs over the progress badge.
    const foldBox = await page.locator('.interview-dock-fold').boundingBox();
    assert.ok(Math.abs((closeBox.y + closeBox.height / 2) - (foldBox.y + foldBox.height / 2)) < 6, 'Close stays on the header row at ' + viewport.width);
    const pickerRight = await page.locator('.interview-picker').evaluate(node => node.getBoundingClientRect().right);
    assert.ok(pickerRight <= (await page.locator('.interview-dock-progress').boundingBox()).x + 1, 'Picker ends before the progress badge');
  }

  await emit({ ...selectedAnswer, type: 'chat.started' });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'long-decision', reset: true });
  await emit({ type: 'interview.question', runId: 'long-decision', question: {
    id: 'long-decision', current: 2, total: 5, text: '메모 내용은 어떤 형식으로 쓸 수 있게 할까요?',
    options: [{ value: 'plain', label: '일반 텍스트' }, { value: 'rich', label: '서식 있는 텍스트' }],
    intent: { agentId: 'owner-a', requestId: 'long-decision', questionId: 'long-decision', revision: 1 }
  } });
  const longReply = '긴 답변에서도 인터뷰 제목과 진행 번호가 한 줄에 유지되어야 합니다. '.repeat(8);
  await page.locator('.interview-dock-input').fill(longReply);
  await page.locator('.interview-dock-input').press('Enter');
  assert.match(await page.locator('.interview-picker option:checked').textContent(), /다음 질문을 기다리는 중/);
  assert.equal(await page.locator('.interview-dock-decision').textContent(), '결정: ' + longReply.trim());
  for (const viewport of [{ width: 786, height: 556 }, { width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    const titleMetrics = await page.locator('.interview-dock-title').evaluate(node => ({
      height: node.getBoundingClientRect().height, size: parseFloat(getComputedStyle(node).fontSize), whiteSpace: getComputedStyle(node).whiteSpace
    }));
    assert.equal(titleMetrics.whiteSpace, 'nowrap');
    const pickerBox = await page.locator('.interview-picker').boundingBox();
    // Single-chat audit #11: the picker appears only with two or more interviews; one interview is named by the title.
    const interviews = await page.locator('.interview-picker option').count() - 1;
    assert.equal(Boolean(pickerBox), interviews >= 2, 'picker shown for ' + interviews + ' interviews');
    // With the picker the number is not shown twice: the picker takes the title's place, then the progress badge.
    assert.equal(await page.locator('.interview-dock-title').isVisible(), !pickerBox);
    const titleBox = await page.locator(pickerBox ? '.interview-dock-progress' : '.interview-dock-title').boundingBox();
    if (pickerBox) {
      assert.ok(titleBox.y < pickerBox.y + pickerBox.height && pickerBox.y < titleBox.y + titleBox.height, 'Selector and progress share the header row');
      assert.ok(titleBox.x >= pickerBox.x + pickerBox.width && titleBox.x - (pickerBox.x + pickerBox.width) < 24, 'Progress follows the selector');
      assert.ok(pickerBox.height <= 24, 'Selector is no taller than the header buttons');
    }
    if (!pickerBox) assert.ok(titleMetrics.height < titleMetrics.size * 2, JSON.stringify(titleMetrics));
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
  // The question and the pros wrap between words: no line ends inside a Korean word.
  const midWord = await page.locator('.interview-dock-table tbody td:nth-child(3), .interview-dock-question').evaluateAll(cells => cells.some(cell => {
    const range = document.createRange(), text = cell.firstChild; if (!text) return false;
    let top;
    for (let index = 0; index < text.length; index++) {
      range.setStart(text, index); range.setEnd(text, index + 1);
      const rect = range.getClientRects()[0]; if (!rect) continue;
      if (top !== undefined && rect.top > top + 2 && /\S/.test(text.data[index - 1]) && /\S/.test(text.data[index])) return true;
      top = rect.top;
    }
    return false;
  }));
  assert.equal(midWord, false, 'Question and pros wrap between words');
  // A box with one question has no earlier question to step to, so it shows no arrows.
  assert.equal(await page.locator('.interview-dock-step').count(), 0);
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

  // Human report 2026-11-14 (message e1da4153): in a conductor chat another owner running, or a message waiting for
  // another owner, disabled every button of an owner's interview.
  await emit({ type: 'host.initialize', panelId: 'interview', role: 'main', conductorChat: true, runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  await emit({ type: 'session.bound', agentId: 'interview', conversationId: 'conductor-busy', reset: true });
  await emit({ type: 'interview.question', runId: 'conductor-busy', question: {
    id: 'scope-1-of-4', current: 1, total: 4, text: '리팩토링 범위를 어디까지 할까요?',
    options: [{ value: '1', label: 'extension만' }, { value: '2', label: 'extension + plugin' }], recommendedValue: '1',
    intent: { agentId: 'A06', requestId: 'refactor', questionId: 'scope-1-of-4', revision: 2 }
  } });
  await emit({ type: 'run.state', running: true });
  await emit({ type: 'chat.restored', requests: [{ id: 'other-owner-request', text: '다른 담당자에게 보낸 질의', attachments: [], execution: { sessionTarget: 'A02' } }] });
  // Human report 2026-11-15 (message 16388d04): a later, unrelated message to the interviewing owner (or one not yet
  // routed) also disabled the open question; only a bound answer or the owner's next question closes it.
  await emit({ type: 'chat.started', id: 'later-unrelated', text: '화면이 좀 이상하다', attachments: [], execution: { taskMode: 'direct', sessionTarget: 'A06' } });
  assert.equal(await page.locator('.message').filter({ hasText: '화면이 좀 이상하다' }).count() > 0, true, 'The later message is in the timeline');
  const busyDock = page.locator('#interview-dock');
  assert.equal(await busyDock.locator('.interview-dock-question').textContent(), '리팩토링 범위를 어디까지 할까요?');
  assert.equal(await busyDock.locator('.interview-dock-option').first().isEnabled(), true, 'Another owner working does not disable the answer');
  assert.equal(await busyDock.locator('.interview-dock-action').first().isEnabled(), true);
  await busyDock.locator('.interview-dock-option').nth(1).click();
  const busyAnswer = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(busyAnswer.text, '2');
  assert.deepEqual(busyAnswer.execution.intentAnswer, { agentId: 'A06', requestId: 'refactor', questionId: 'scope-1-of-4', revision: 2 });

  // Human 2026-11-15 (message 8e5591d1, replacing 99af754c): with the box open, composer messages are still assigned as
  // usual (session tab, mention or router); the interview is answered only from its own reply box.
  await emit({ ...busyAnswer, type: 'chat.started' });
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'A06', number: 'A06' }, { agentId: 'A02', number: 'A02' }] });
  const lastSend = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(await page.locator('#interview-dock').isVisible(), true, 'The interview awaiting its next question stays open');
  await page.locator('#prompt').fill('인터뷰가 열린 채 보낸 다른 질의');
  await page.locator('#prompt').press('Enter');
  let routed = await lastSend();
  assert.equal(routed.execution.sessionTarget, undefined, JSON.stringify(routed.execution));
  assert.equal(routed.execution.interviewTarget, undefined);
  assert.equal(routed.execution.interviewAnswer, undefined);
  assert.equal(routed.execution.intentAnswer, undefined);
  await emit({ ...routed, type: 'chat.started' });
  await page.locator('#prompt').fill('@A02 인터뷰가 열린 채 멘션한 질의');
  await page.locator('#prompt').press('Enter');
  routed = await lastSend();
  assert.equal(routed.execution.sessionTarget, 'A02', JSON.stringify(routed.execution));
  assert.equal(routed.execution.interviewTarget, undefined);
  assert.equal(routed.execution.interviewAnswer, undefined);
  // The interview button is always there in a Main chat and only opens and closes the interview window (Human 2026-11-15,
  // messages 8f431db4 and 5303f26f); with no interview in progress the window says so, and nothing is sent.
  const interviewButton = page.locator('#interview-button');
  await emit({ type: 'host.initialize', panelId: 'interview-empty', role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  await emit({ type: 'session.bound', agentId: 'interview-empty', conversationId: 'empty', reset: true });
  await interviewButton.waitFor();
  assert.match(await interviewButton.getAttribute('title'), /^(인터뷰 창|Interview window)$/);
  const sentBeforeToggle = await page.evaluate(() => window.sentMessages.length);
  await interviewButton.click();
  assert.equal(await page.locator('#interview-dock').isVisible(), true, 'The window opens');
  assert.match(await page.locator('.interview-dock-empty').textContent(), /진행 중인 인터뷰가 없습니다|No interview in progress/);
  assert.equal(await interviewButton.getAttribute('aria-expanded'), 'true');
  await interviewButton.click();
  assert.equal(await page.locator('#interview-dock').isHidden(), true, 'Pressing again closes it');
  assert.equal(await page.evaluate(() => window.sentMessages.length), sentBeforeToggle, 'Toggling sends nothing');

  // In a conductor chat an owner's answer with a choice table stays choosable while other owners work and the Human writes to
  // them; a later message to the same owner closes it (Human 2026-11-15, message 6ce17ba0: "인터뷰 선택이 안되는데").
  await emit({ type: 'host.initialize', panelId: 'conductor-choices', agentId: 'main-c', conversationId: 'conductor-choices', role: 'main', runtimeAvailable: true, conductorChat: true, capabilities: { submit: capability, send: capability } });
  await emit({ type: 'session.bound', agentId: 'main-c', conversationId: 'conductor-choices', reset: true });
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'owner-a', number: 'A05' }, { agentId: 'owner-b', number: 'A02' }] });
  const choiceTable = '**질문 [1/4]:** 어떻게 처리할까요?\n\n| 선택지 | 결정 | 장점 | 단점 |\n|---|---|---|---|\n| 1 | 자동 | 빠름 | 위험 |\n| 2 | 버튼 | 안전 | 번거로움 |\n\n**권고:** 1번';
  const turn = (id, agentId, request, text, status) => [
    { type: 'chat.route', route: { messageId: id, producer: 'host', revision: 1, observedAt: '2026-11-15T16:40:00Z', request, status: 'completed', agentId, selection: 'existing' } },
    { type: 'chat.started', id, text: request, attachments: [], submission: { runId: 'run-' + id, taskMode: 'direct' } },
    { type: 'chat.output', output: { id: 'out-' + id, producer: 'host', revision: 1, editor: { status: 'skipped', reason: 'single-source' },
      runs: [{ agentId, runId: 'run-' + id, request, messageIds: [id], status, text, final: status !== 'running', conflicts: [] }] } }];
  for (const message of turn('ask', 'owner-a', '제안 인터뷰', choiceTable, 'needs-human-decision')) await emit(message);
  for (const message of turn('other', 'owner-b', '다른 담당자 일', '', 'running')) await emit(message);
  await emit({ type: 'run.state', running: true });
  const ownerChoices = page.locator('[data-id="out-ask"] .interview-choice, #interview-dock .interview-choice');
  await ownerChoices.first().waitFor();
  assert.equal(await ownerChoices.first().isEnabled(), true, 'Another owner working does not disable this owner\'s choices');
  for (const message of turn('again', 'owner-a', 'A05에게 다른 질문', '답', 'completed')) await emit(message);
  assert.equal(await page.locator('#interview-dock .interview-choice:enabled, [data-id="out-ask"] .interview-choice:enabled').count(), 0,
    'A later message to the same owner closes its choices');
  await checkConductorOwnerQuestions(page, emit, capability);
}

// Human report 2026-11-16 ("@A02 지금 인터뷰 버그 있는데 선택이 안됨"), replayed from A05's real answers of 2026-11-15/16:
// the owner re-asked "질문 [1/4] (다시):" and asked 2/4-4/4 as numbered [[proposal]] lists, so the box stayed on the
// first question, and that question had every control disabled because the Human had written to A05 since.
async function checkConductorOwnerQuestions(page, emit, capability) {
  const A05 = 'main-0775-c4', A02 = 'main-a02', A06 = 'main-a06';
  const dock = page.locator('#interview-dock');
  const lastSend = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  const start = async name => {
    await emit({ type: 'host.initialize', panelId: name, agentId: 'main-c', conversationId: name, role: 'main', runtimeAvailable: true, conductorChat: true, capabilities: { submit: capability, send: capability } });
    await emit({ type: 'session.bound', agentId: 'main-c', conversationId: name, reset: true });
    await emit({ type: 'chat.sessions', sessions: [{ agentId: A05, number: 'A05' }, { agentId: A02, number: 'A02' }, { agentId: A06, number: 'A06' }] });
  };
  // routed: the host's assignment of the message; owner: the run's recorded owner. Either may be missing in real records.
  const turn = async (id, request, text, status, { routed, owner } = {}) => {
    if (routed) await emit({ type: 'chat.route', route: { messageId: id, producer: 'host', revision: 1, observedAt: '2026-11-16T13:44:00Z', request, status: 'completed', agentId: routed, selection: 'existing' } });
    await emit({ type: 'chat.started', id, text: request, attachments: [], submission: { runId: 'run-' + id, taskMode: 'direct' } });
    await emit({ type: 'chat.output', output: { id: 'out-' + id, producer: 'host', revision: 1, editor: { status: 'skipped', reason: 'single-source' },
      runs: [{ ...(owner ? { agentId: owner } : {}), runId: 'run-' + id, request, messageIds: [id], status, text, final: status !== 'running', conflicts: [] }] } });
  };
  const open = async (progress, message) => {
    assert.equal(await dock.isVisible(), true, message + ': the box shows the question');
    assert.equal(await dock.locator('.interview-dock-progress').textContent(), progress, message);
    for (const control of await dock.locator('.interview-dock-option, .interview-dock-action, .interview-dock-input').all()) {
      assert.equal(await control.isEnabled(), true, message + ': every choice, skip, stop and the reply box can be used');
    }
  };
  const closed = async message => assert.equal(await page.locator('#interview-dock .interview-choice:enabled, #interview-dock .interview-dock-input:enabled').count(), 0, message);
  const reasked = '**질문 [1/4] (다시):** 보조자 작업이 끝났는데 기록이 \'진행 중\'으로 멈추는 문제(#25)\n\n| 선택지 | 결정 |\n|---|---|\n' +
    '| 1 | 런타임이 2분마다 실제 결과와 맞춰 자동으로 닫음 |\n| 2 | 담당자 창에 \'기록 멈춤 · 정리\' 버튼만 보여 줌 |\n| 3 | 원인만 고침 |\n\n**권고:** 1번에 3번 원인 수정을 함께 넣는 것입니다.';
  const listed = '질문 3 답을 기록했습니다.\n\n**질문 [4/4]: 담당자 대화방의 작업 기록(#13)을 어떻게 줄일까요?**\n\n지금 대화방에는 작업 기록이 길게 쌓입니다.\n\n' +
    '[[topic: 담당자 대화방 작업 기록 표시]]\n1. [[proposal: 작업 기록 한 줄로 축소]] 작업 기록을 한 줄로 줄이고 담당자 번호를 붙입니다. **(추천)**\n' +
    '2. [[proposal: 작업 기록 숨김 전환]] 기본 화면에는 대화만 보여 줍니다.\n\n번호로 답해 주시면 인터뷰를 마칩니다.';

  await start('conductor-owner-questions');
  await turn('a05-ask', '수정하셈 그리고 답을 기다리는 제안은 인터뷰 진행', reasked, 'needs-human-decision', { routed: A05, owner: A05 });
  await open('질문 1/4', 'A re-asked question heading "(다시)"');
  // Another owner working, a message waiting for another owner, and a message not yet assigned leave it answerable.
  await turn('a02-work', '@A02 다른 일', '', 'running', { routed: A02, owner: A02 });
  await emit({ type: 'run.state', running: true });
  await emit({ type: 'chat.restored', requests: [{ id: 'a06-waiting', text: '@A06 대기 중인 질의', attachments: [], execution: { sessionTarget: A06 } }] });
  await emit({ type: 'chat.started', id: 'unassigned', text: '아직 배정 전인 메시지', attachments: [], submission: { runId: 'run-unassigned', taskMode: 'direct' } });
  await open('질문 1/4', 'Another owner running, another owner\'s waiting message and an unassigned message');
  // A typed "@A05 1" answers it and the owner's next question, a numbered [[proposal]] list, takes the box.
  await turn('a05-answer', '@A05 1', listed, 'needs-human-decision', { routed: A05, owner: A05 });
  await open('질문 4/4', 'A numbered [[proposal]] list question');
  assert.deepEqual(await dock.locator('.interview-dock-option-name').allTextContents(), ['작업 기록 한 줄로 축소', '작업 기록 숨김 전환']);
  assert.equal(await dock.locator('.interview-dock-table tbody tr').first().locator('.interview-dock-recommended').count(), 1);
  if (process.env.AF_INTERVIEW_CONDUCTOR_SHOT) await page.screenshot({ path: process.env.AF_INTERVIEW_CONDUCTOR_SHOT });
  await dock.locator('.interview-dock-option').first().click();
  const chosen = await lastSend();
  assert.equal(chosen.text, '1');
  assert.equal(chosen.execution.sessionTarget, A05, 'A clicked option goes to the asking owner, not the router');
  await closed('An answered question closes');

  // The run's owner is missing from the record: the assignment of the message it answers names the owner.
  await start('conductor-owner-missing');
  await turn('a02-busy', '@A02 다른 일', '', 'running', { routed: A02, owner: A02 });
  await emit({ type: 'run.state', running: true });
  await turn('no-owner', '@A05 다음 질문', listed, 'needs-human-decision', { routed: A05 });
  await open('질문 4/4', 'A run without its owner recorded');
  await dock.locator('.interview-dock-input').fill('둘 다 보고 싶습니다.');
  await dock.locator('.interview-dock-input').press('Enter');
  assert.equal((await lastSend()).execution.sessionTarget, A05, 'The reply box answers the owner found from the assignment');
  // Neither owner nor assignment is known: other work still leaves it answerable.
  await start('conductor-owner-unknown');
  await turn('a02-busy', '@A02 다른 일', '', 'running', { routed: A02, owner: A02 });
  await emit({ type: 'run.state', running: true });
  await turn('unknown', '질문', listed, 'needs-human-decision');
  await open('질문 4/4', 'A question whose owner is unknown');

  // A marker question has no answer binding: other owners working leave it open; a later message to its owner closes it.
  await start('conductor-marker');
  await turn('marker', '@A05 인터뷰', '질문을 드립니다.', 'needs-human-decision', { routed: A05, owner: A05 });
  await emit({ type: 'interview.question', runId: 'run-marker', question: { id: 'marker-2-of-3', current: 2, total: 3, text: '범위를 정할까요?',
    options: [{ value: '1', label: '작게', pros: '빠름', cons: '부족' }, { value: '2', label: '크게', pros: '충분', cons: '느림' }], yesNo: false } });
  await turn('a02-busy', '@A02 다른 일', '', 'running', { routed: A02, owner: A02 });
  await emit({ type: 'run.state', running: true });
  await emit({ type: 'chat.started', id: 'marker-unassigned', text: '배정 전 메시지', attachments: [], submission: { runId: 'run-marker-unassigned', taskMode: 'direct' } });
  await open('질문 2/3', 'A marker question while another owner works');
  await turn('marker-again', '@A05 잠깐 다른 이야기', '네.', 'completed', { routed: A05, owner: A05 });
  await closed('A later message to the same owner closes the marker question');

  // The same for a Markdown question: once the Human writes to that owner again the box no longer keeps it with dead controls.
  await start('conductor-moved-on');
  await turn('moved-ask', '@A05 인터뷰', listed, 'needs-human-decision', { routed: A05, owner: A05 });
  await open('질문 4/4', 'Before the Human writes to the owner again');
  await page.locator('#prompt').fill('@A05 추가 인터뷰할 내용은?');
  await page.locator('#prompt').press('Enter');
  const followUp = await lastSend();
  assert.equal(followUp.execution.sessionTarget, A05);
  await closed('A message waiting for the same owner closes it');
  await emit({ type: 'chat.route', route: { messageId: followUp.id, producer: 'host', revision: 1, observedAt: '2026-11-16T13:44:00Z', request: followUp.text, status: 'completed', agentId: A05, selection: 'existing' } });
  await emit({ ...followUp, type: 'chat.started' });
  await emit({ type: 'chat.output', output: { id: 'out-moved-on', producer: 'host', revision: 1, editor: { status: 'skipped', reason: 'single-source' },
    runs: [{ agentId: A05, runId: 'run-moved-on', request: followUp.text, messageIds: [followUp.id], status: 'needs-human-decision', text: '남은 질문은 하나입니다.', final: true, conflicts: [] }] } });
  // The owner's next answer asks in prose (needs-human-decision without a question): the old question's choices are gone
  // and the box shows that answer as "답변 필요" with only the reply box (Human 2026-11-18, message f95610ed).
  assert.equal(await page.locator('#interview-dock .interview-choice').count(), 0, 'A later message to the same owner closes the old question');
  assert.equal(await dock.locator('.interview-dock-title').textContent(), '답변 필요');
  assert.equal(await dock.locator('.interview-dock-input').isEnabled(), true, 'The prose decision is answered from the box');
}

module.exports = { checkInterviewChoices };
