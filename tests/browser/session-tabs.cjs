const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Conductor session tabs (Human 2026-11-08, proposal "지휘자 세션 탭"): [전체] shows every session and lets the router
// choose; a numbered session tab shows only that session's conversation and sends to it directly.
async function checkSessionTabs(page) {
  await page.setViewportSize({ width: 760, height: 700 });
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  await emit({ type: 'host.initialize', panelId: 'session-tabs', agentId: 'main-chat', conversationId: 'conversation-tabs', role: 'main', title: '지휘자', model: 'main-model', reasoning: 'medium', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  const tabs = page.locator('#session-tabs');
  assert.equal(await tabs.isHidden(), true, 'A chat without numbered sessions shows no session tabs');
  const conversation = [['m1', 'main-chat', '화면 질의', '화면 답변'], ['m2', 'main-chat-c1', '문서 질의', '문서 답변'], ['m3', 'main-chat', '화면 후속', '화면 후속 답변']];
  for (const [messageId, agentId, request, answer] of conversation) {
    await emit({ type: 'chat.route', route: { messageId, producer: 'host', revision: 1, observedAt: '2026-11-08T16:00:00Z', request, status: 'completed', agentId, selection: 'existing' } });
    await emit({ type: 'chat.started', id: messageId, text: request, attachments: [], submission: { runId: 'run-' + messageId, taskMode: 'orchestrate' } });
    await emit({ type: 'chat.output', output: { id: 'out-' + messageId, producer: 'host', revision: 1, editor: { status: 'skipped', reason: 'single-source' },
      runs: [{ agentId, runId: 'run-' + messageId, request, messageIds: [messageId], status: 'completed', text: answer, final: true, conflicts: [] }] } });
  }
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' }] });
  await tabs.waitFor();
  const tabNames = () => tabs.locator('.session-tab').evaluateAll(items => items.map(item => [item.textContent, item.getAttribute('aria-selected')]));
  assert.deepEqual(await tabNames(), [['전체', 'true'], ['A01', 'false'], ['A02', 'false'], ['+', 'false'], ['채팅', 'false']], 'Tabs show the number only, then the new-session tab and, at the far right, the owners\' room');
  assert.equal(await tabs.locator('.session-tab', { hasText: 'A01' }).getAttribute('title'), 'A01 · 작업 탭 화면\nmain-chat', 'The role stays in the tooltip');
  const shown = () => page.locator('#timeline .message[data-id]').evaluateAll(items => items.map(item => item.dataset.id).filter(id => /^m\d$/.test(id)));
  // The timeline repaints on the next animation frame after a tab change.
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await shown(), ['m1', 'm2', 'm3'], 'The [전체] tab shows every session');
  assert.match(await page.locator('[data-id="m2"] .message-assignment-toggle').textContent(), /→A02$/, 'The assignment names the session number');
  assert.match(await page.locator('[data-id="m1"] .message-assignment-toggle').textContent(), /→A01$/, 'The assignment shows the number only');
  assert.equal(await page.locator('[data-id="m1"] .message-assignment-toggle').getAttribute('title'), 'A01 · 작업 탭 화면\nmain-chat\n다른 세션으로 다시 보내기');
  const out = artifactDirectory('session-tabs');
  await page.screenshot({ path: path.join(out, 'session-tabs-all.png') });
  await tabs.locator('.session-tab', { hasText: 'A01' }).click();
  await settled();
  assert.deepEqual(await shown(), ['m1', 'm3'], 'A session tab shows only that session');
  assert.equal(await page.locator('#timeline').getByText('문서 답변').count(), 0, "Another session's answer is hidden");
  assert.equal(await page.locator('#timeline').getByText('화면 후속 답변').count(), 1, "The session's own answers stay");
  await page.screenshot({ path: path.join(out, 'session-tabs-a01.png') });
  await tabs.locator('.session-tab[aria-selected="true"]').press('ArrowRight');
  await settled();
  assert.deepEqual(await shown(), ['m2'], 'Arrow keys move between session tabs');
  // A message sent from a session tab names that exact session; the [전체] tab leaves it to the router.
  const prompt = page.locator('#prompt');
  await prompt.fill('문서 탭에서 보냄'); await prompt.press('Enter');
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  assert.equal((await sends()).at(-1).execution.sessionTarget, 'main-chat-c1');
  await tabs.locator('.session-tab', { hasText: '전체' }).click();
  await prompt.fill('전체 탭에서 보냄'); await prompt.press('Enter');
  assert.equal((await sends()).at(-1).execution.sessionTarget, undefined);
  // On [전체], "@" lists the sessions like a mention; the chosen "@A02" sends to that session (Human 2026-11-10, 416c3716).
  const mentions = page.locator('#session-mention-menu');
  await prompt.fill(''); await prompt.pressSequentially('문서 확인 @');
  await mentions.waitFor();
  assert.deepEqual(await mentions.locator('.session-mention-option strong').allTextContents(), ['@전체', '@A01', '@A02'], '"@" lists @전체 and the numbered sessions');
  await page.screenshot({ path: path.join(out, 'session-mentions-menu.png') });
  await prompt.pressSequentially('2');
  assert.deepEqual(await mentions.locator('.session-mention-option strong').allTextContents(), ['@A02'], 'Typing filters the sessions');
  await prompt.press('Enter');
  assert.equal(await prompt.inputValue(), '문서 확인 @A02 ', 'Enter inserts the mention instead of sending');
  assert.equal(await mentions.isHidden(), true);
  await prompt.pressSequentially('표 다시 봐 줘'); await prompt.press('Enter');
  assert.deepEqual([(await sends()).at(-1).text, (await sends()).at(-1).execution.sessionTarget], ['문서 확인 @A02 표 다시 봐 줘', 'main-chat-c1'], 'A mention sends to that session');
  // Several mentions (Human 2026-11-10, message 18de6733): each mentioned session receives the message, which is also posted
  // in the owners' room; mentions show in their own colour in the composer and in the sent message.
  await prompt.fill('@A01 과 @A02 비교');
  assert.equal(await page.locator('.prompt-mention-mirror .session-mention').allTextContents().then(list => list.join(',')), '@A01,@A02', 'The composer colours the mentions');
  assert.equal(await prompt.evaluate(node => node.classList.contains('has-mentions')), true);
  // The transparent text must not take the caret with it (observed 2026-11-10: the caret vanished after "@A02").
  const caret = await prompt.evaluate(node => getComputedStyle(node).caretColor);
  assert.ok(caret && !/rgba\(0, 0, 0, 0\)|transparent/.test(caret), 'The caret stays visible with mentions: ' + caret);
  await page.screenshot({ path: path.join(out, 'session-mentions-composer.png') });
  const sendsBeforeGroup = (await sends()).length;
  await prompt.press('Escape'); await prompt.press('Enter');
  const copies = (await sends()).slice(sendsBeforeGroup);
  assert.deepEqual(copies.map(message => [message.text, message.execution.sessionTarget, message.execution.mentionGroup?.join(',')]),
    [['@A01 과 @A02 비교', 'main-chat', 'A01,A02'], ['@A01 과 @A02 비교', 'main-chat-c1', 'A01,A02']], 'Each mentioned session receives the message once');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'owners.room.post').map(message => message.text)), ['@A01 과 @A02 비교'], 'The message is posted in the owners\' room');
  assert.equal(await prompt.evaluate(node => node.classList.contains('has-mentions')), false, 'A cleared composer drops the colouring');
  await emit({ type: 'chat.started', id: copies[0].id, text: copies[0].text, attachments: [], submission: { runId: 'run-group-1', taskMode: 'direct' } });
  await page.waitForFunction(() => document.querySelectorAll('#timeline .message .session-mention').length >= 2);
  await page.screenshot({ path: path.join(out, 'session-mentions-sent.png') });
  // "@전체" is an announcement to every session, not a run.
  const sentBefore = (await sends()).length;
  await prompt.fill('@전체 커밋 전에 테스트 돌리기'); await prompt.press('Escape'); await prompt.press('Enter');
  assert.equal((await sends()).length, sentBefore, '"@전체" starts no run');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'owners.notice.add').map(message => message.text)), ['커밋 전에 테스트 돌리기']);
  await prompt.fill(''); await prompt.pressSequentially('@');
  assert.equal(await mentions.locator('.session-mention-option strong').first().textContent(), '@전체', 'The menu offers @전체 first');
  await prompt.press('Escape'); await prompt.fill('');
  // On a session tab too (Human 2026-11-10, message 11765da7): "@2" means A02, never a session whose ID merely contains a 2.
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' },
    { agentId: 'main-2a2b-c2', number: 'A03' }, { agentId: 'main-chat-c12', number: 'A12' }] });
  await tabs.locator('.session-tab', { hasText: 'A01' }).click(); await settled();
  await prompt.fill(''); await prompt.pressSequentially('@2');
  await mentions.waitFor();
  assert.deepEqual(await mentions.locator('.session-mention-option strong').allTextContents(), ['@A02'], '"@2" lists A02 only');
  await page.screenshot({ path: path.join(out, 'session-mentions-on-tab.png') });
  await prompt.press('Escape'); await prompt.pressSequentially('한테 표 확인'); await prompt.press('Enter');
  assert.equal((await sends()).at(-1).execution.sessionTarget, 'main-chat-c1', 'A typed "@2한테" on the A01 tab sends to A02');
  await prompt.fill('그냥 A01에서'); await prompt.press('Enter');
  assert.equal((await sends()).at(-1).execution.sessionTarget, 'main-chat', 'Without a mention the tab still decides');
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' }] });
  await tabs.locator('.session-tab', { hasText: '전체' }).click(); await settled();
  // A session tab loads that session's own older pages; history restored for a session shows only in its tab.
  await tabs.locator('.session-tab', { hasText: 'A02' }).click(); await settled();
  const older = page.locator('.history-older');
  assert.equal(await older.isVisible(), true, 'A session tab can load its own older messages');
  const historyRequests = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'history.request'));
  await older.click();
  assert.deepEqual(await historyRequests().then(list => [list.at(-1).session, list.at(-1).before]), ['main-chat-c1', undefined], 'The first page is that session\'s newest');
  const page1 = { type: 'conversation.history', agentId: 'main-chat', session: 'main-chat-c1', history: { conversationId: 'conversation-tabs', nextBefore: 'run-20261101T000000000000Z-cccc0001', messages: [
    { type: 'user', id: 'history-user-old', runId: 'run-20261102T000000000000Z-cccc0002', text: '예전 문서 질의', agentId: 'main-chat-c1' },
    { type: 'assistant', id: 'history-assistant-old', runId: 'run-20261102T000000000000Z-cccc0002', text: '예전 문서 답변', phase: 'final', agentId: 'main-chat-c1' }] } };
  await emit(page1); await settled();
  assert.equal(await page.locator('#timeline').getByText('예전 문서 답변').count(), 1, 'History restored for this session shows in its tab');
  await older.click();
  assert.equal((await historyRequests()).at(-1).before, 'run-20261101T000000000000Z-cccc0001', 'The next page continues that session');
  await emit({ ...page1, history: { conversationId: 'conversation-tabs', messages: [] } }); await settled();
  assert.equal(await older.isHidden(), true, 'A session with no older page hides the button');
  await page.screenshot({ path: path.join(out, 'session-tabs-history.png') });
  await tabs.locator('.session-tab', { hasText: 'A01' }).click(); await settled();
  assert.equal(await page.locator('#timeline').getByText('예전 문서 답변').count(), 0, "Another session's restored history stays out of this tab");
  // Clicking a query in the work tab reveals it here: a tab that hides it switches to the query's own session (message 9f2f263f).
  await emit({ type: 'requests.reveal', chatId: 'session-tabs', messageId: 'm2', runIds: ['run-m2'] }); await settled();
  assert.equal(await tabs.locator('.session-tab[aria-selected="true"]').textContent(), 'A02', 'The tab switches to the session of the revealed query');
  assert.ok(await page.locator('[data-id="m2"]').evaluate(element => element === document.activeElement), 'The revealed query takes focus');
  const revealed = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'requests.reveal.result').at(-1));
  assert.equal(revealed.found, true);
  await emit({ type: 'requests.reveal', chatId: 'session-tabs', messageId: 'm3', runIds: ['run-m3'] }); await settled();
  assert.equal(await tabs.locator('.session-tab[aria-selected="true"]').textContent(), 'A01');
  // Even from [전체], a revealed query opens in its own session's tab (message fbb0f353).
  await tabs.locator('.session-tab', { hasText: '전체' }).click(); await settled();
  assert.equal(await prompt.getAttribute('placeholder'), 'Agent Factory에 질문하세요', 'On [전체] the router chooses');
  await emit({ type: 'requests.reveal', chatId: 'session-tabs', messageId: 'm2', runIds: ['run-m2'] }); await settled();
  assert.equal(await tabs.locator('.session-tab[aria-selected="true"]').textContent(), 'A02', 'A query revealed from [전체] opens in its session tab');
  // The composer names where the next message goes.
  assert.equal(await prompt.getAttribute('placeholder'), 'A02에게 보내기');
  await page.screenshot({ path: path.join(out, 'session-tabs-reveal.png') });
  // The "+" tab hires a new session: its first message starts it, and its numbered tab replaces "+" (message 4dc051d4).
  const plus = tabs.locator('.session-tab-new');
  assert.equal(await plus.textContent(), '+');
  await plus.click(); await settled();
  assert.equal(await plus.getAttribute('aria-selected'), 'true');
  assert.equal(await plus.textContent(), '+ 새 세션');
  assert.equal(await prompt.getAttribute('placeholder'), '새 세션에게 보내기');
  assert.deepEqual(await shown(), [], 'A new session starts with no conversation');
  assert.equal(await page.locator('.history-older').isHidden(), true, 'A new session has no older messages');
  await page.screenshot({ path: path.join(out, 'session-tabs-new.png') });
  await prompt.fill('새 세션 업무 시작'); await prompt.press('Enter');
  const started = (await sends()).at(-1);
  assert.equal(started.execution.newSession, true); assert.equal(started.execution.sessionTarget, undefined);
  await emit({ type: 'chat.route', route: { messageId: started.id, producer: 'host', revision: 1, observedAt: '2026-11-09T13:30:00Z', request: started.text, status: 'completed', agentId: 'main-chat-c2', selection: 'new' } });
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' }, { agentId: 'main-chat-c2', number: 'A03' }] });
  await settled();
  assert.deepEqual(await tabNames(), [['전체', 'false'], ['A01', 'false'], ['A02', 'false'], ['A03', 'true'], ['+', 'false'], ['채팅', 'false']], 'The new session takes its numbered tab');
  assert.equal(await prompt.getAttribute('placeholder'), 'A03에게 보내기');
  await prompt.fill('새 세션 후속'); await prompt.press('Enter');
  assert.equal((await sends()).at(-1).execution.sessionTarget, 'main-chat-c2', 'Follow-ups go to the new session');
  // A message assigned to the wrong session is sent again from its assignment mark (message d71424af).
  await tabs.locator('.session-tab', { hasText: '전체' }).click(); await settled();
  await prompt.fill('');
  const mark = page.locator('[data-id="m1"] .message-assignment-toggle');
  assert.equal(await mark.textContent(), '→A01');
  // Where it went comes first; the accessible name still says it was assigned there (Human 2026-11-09).
  assert.equal(await mark.getAttribute('aria-label'), 'A01에 배정');
  await mark.click();
  const menu = page.locator('body > .message-assignment-menu');
  assert.equal(await menu.isVisible(), true);
  assert.deepEqual(await menu.locator('button').allTextContents(), ['A02에 다시 보내기', 'A03에 다시 보내기'], 'Every other numbered session is offered');
  assert.ok(await menu.locator('button').first().evaluate(item => item === document.activeElement), 'The menu takes focus');
  await page.keyboard.press('Escape');
  assert.equal(await menu.count(), 0, 'Escape closes the menu'); assert.ok(await mark.evaluate(item => item === document.activeElement), 'Escape returns to the mark');
  await mark.click();
  await page.screenshot({ path: path.join(out, 'session-tabs-resend.png') });
  await menu.locator('button', { hasText: 'A03' }).click(); await settled();
  const resent = (await sends()).at(-1);
  assert.equal(resent.text, '화면 질의'); assert.equal(resent.execution.sessionTarget, 'main-chat-c2', 'The original text goes to the picked session');
  assert.equal(await tabs.locator('.session-tab[aria-selected="true"]').textContent(), 'A03', "The picked session's tab opens");
  // A draft in the composer is never replaced.
  await tabs.locator('.session-tab', { hasText: '전체' }).click(); await settled();
  await prompt.fill('작성 중인 글');
  const before = (await sends()).length;
  await page.locator('[data-id="m1"] .message-assignment-toggle').click();
  await page.locator('body > .message-assignment-menu button', { hasText: 'A02' }).click();
  assert.equal((await sends()).length, before); assert.equal(await prompt.inputValue(), '작성 중인 글');

  // A conductor chat's owner sessions work directly (Human decision 2026-11-10, messages 117a5866 and eabc2758): its
  // messages go out in direct mode on the owner (main) settings, and a routed direct message still shows its assignment.
  await prompt.fill('');
  await emit({ type: 'host.initialize', panelId: 'session-tabs', agentId: 'main-chat', conversationId: 'conversation-tabs', role: 'main', title: '지휘자', conductorChat: true,
    model: 'main-model', reasoning: 'medium', agentModels: { direct: { model: 'single-model', reasoningEffort: 'low' } }, runtimeAvailable: true,
    capabilities: { submit: { ...capability, taskModes: ['direct', 'orchestrate'] }, send: { ...capability, taskModes: ['direct', 'orchestrate'] } } });
  await settled();
  await prompt.fill('담당자에게 바로'); await prompt.press('Enter');
  const owner = (await sends()).at(-1);
  assert.equal(owner.text, '담당자에게 바로');
  assert.equal(owner.execution.taskMode, 'direct', 'A conductor chat sends direct messages');
  assert.equal(owner.execution.model, 'main-model', 'Owner sessions keep the owner settings, not the single row');
  await emit({ type: 'chat.route', route: { messageId: 'm9', producer: 'host', revision: 1, observedAt: '2026-11-10T00:00:00Z', request: '직접 질의', status: 'completed', agentId: 'main-chat-c1', selection: 'existing' } });
  await emit({ type: 'chat.started', id: 'm9', text: '직접 질의', attachments: [], submission: { runId: 'run-m9', taskMode: 'direct' } });
  await settled();
  assert.match(await page.locator('[data-id="m9"] .message-assignment-toggle').textContent(), /→A02$/, 'A routed direct message shows its session');
  await page.screenshot({ path: path.join(out, 'session-tabs-direct.png') });

  // The owners' room tab (Human decision 2026-11-10, message e5114790) replaces the conversation with what the owners
  // exchanged; a message sent there is posted to every owner and starts no run.
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await tabs.locator('.session-tab', { hasText: '채팅' }).click(); await settled();
  assert.equal(await page.locator('#owner-room').isVisible(), true, 'The room shows');
  assert.equal(await page.locator('#timeline').isVisible(), false, 'The conversation hides while the room is open');
  assert.ok((await sent('owners.room.request')).length > 0, 'Opening the room reads it');
  assert.equal(await prompt.getAttribute('placeholder'), '담당자 모두에게 공지 · 대화는 번호 탭에서');
  await emit({ type: 'owners.room.result', room: 'owners-main-chat', entries: [
    { id: 'msg-20261110T010000000000Z-a1', kind: 'room-post', text: 'chat.js 세션 탭 부분 수정 중입니다.', from: { agentId: 'main-chat-c1', role: 'main' }, createdAt: '2026-11-10T01:00:00Z' },
    { id: 'msg-20261110T010100000000Z-a2', kind: 'claim', text: '세션 탭 수정', paths: ['extension/static/js/chat/session-tabs.js'], from: { agentId: 'main-chat-c1' }, createdAt: '2026-11-10T01:01:00Z' },
    { id: 'msg-20261110T010200000000Z-a3', kind: 'room-direct', to: 'main-chat', text: 'A01, 저장 형식 바꾸셨나요?', from: { agentId: 'main-chat-c1' }, createdAt: '2026-11-10T01:02:00Z' },
    { id: 'msg-20261110T010300000000Z-a4', kind: 'room-post', text: 'A02는 문서만 맡아 주세요.', from: { actor: 'human' }, createdAt: '2026-11-10T01:03:00Z' },
    { id: 'msg-20261110T010400000000Z-a5', kind: 'room-post', text: '@A01 저장 형식 확인 부탁, @main-chat-c1 도 참고', mentions: ['main-chat'], from: { agentId: 'main-chat-c1' }, createdAt: '2026-11-10T01:04:00Z' }] });
  await settled();
  const heads = await page.locator('#owner-room .owner-room-head').evaluateAll(items => items.map(item => [...item.children].filter(child => child.tagName !== 'TIME').map(child => child.textContent).join(' ')));
  assert.deepEqual(heads, ['A02', 'A02 찜', 'A02 → A01', 'A02'], 'Owners are named by number; the Human\'s own messages need no name');
  // Owners' mentions read as keywords; an owner named by agent id shows its number (Human 2026-11-10, message 7ad508f1).
  assert.deepEqual(await page.locator('#owner-room .session-mention').allTextContents(), ['@A01', '@A02']);
  // A messenger layout (Human 2026-11-09, message 9af1b805): the Human on the right, owners on the left beside their number,
  // claims and changes as notices between them.
  assert.deepEqual(await page.locator('#owner-room .owner-room-message').evaluateAll(rows => rows.map(row => [row.dataset.side, row.querySelector('.owner-room-avatar')?.textContent ?? ''])),
    [['theirs', 'A02'], ['theirs', 'A02'], ['mine', ''], ['theirs', 'A02']]);
  assert.equal(await page.locator('#owner-room .owner-room-event[data-kind="claim"]').count(), 1);
  const sides = await page.locator('#owner-room .owner-room-bubble').evaluateAll(bubbles => bubbles.map(bubble => Math.round(bubble.getBoundingClientRect().left)));
  assert.ok(sides[2] > sides[0], `The Human's bubble sits to the right of the owners': ${sides}`);
  assert.equal(await page.locator('#owner-room [data-kind="claim"] .owner-room-paths').textContent(), 'extension/static/js/chat/session-tabs.js');
  await page.screenshot({ path: path.join(out, 'session-tabs-room.png') });
  // An owner named but held back by a limit is marked on its tab until it runs again.
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면', mentioned: true }, { agentId: 'main-chat-c1', number: 'A02' }] });
  await settled();
  assert.equal(await tabs.locator('.session-tab', { hasText: 'A01' }).locator('.session-tab-mention').count(), 1);
  assert.match(await tabs.locator('.session-tab', { hasText: 'A01' }).getAttribute('title'), /다른 담당자가 불렀습니다/);
  // Owners' own reservations: pinned in the room with a cancel button, a small clock on the owner's tab.
  await emit({ type: 'chat.reservations', reservations: [{ id: 'msg-20261110T150000000000Z-0123abcd', owner: 'main-chat-c1', dueAt: '2026-11-10T15:30:00Z', note: '빌드 결과 확인', importance: 'high' }] });
  await settled();
  assert.equal(await page.locator('#owner-room .owner-room-reservation .owner-room-reservation-owner').textContent(), 'A02');
  assert.equal(await page.locator('#owner-room .owner-room-reservation-importance').textContent(), '높음 · 5초');
  assert.equal(await tabs.locator('.session-tab', { hasText: 'A02' }).locator('.session-tab-reserved').count(), 1);
  assert.match(await tabs.locator('.session-tab', { hasText: 'A02' }).getAttribute('title'), /예약 .*빌드 결과 확인/);
  await page.screenshot({ path: path.join(out, 'session-tabs-room-mentions.png') });
  await page.locator('#owner-room .owner-room-reservation .owner-room-notice-remove').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'owners.reservation.cancel').map(message => message.id)), ['msg-20261110T150000000000Z-0123abcd']);
  await emit({ type: 'chat.reservations', reservations: [] });
  await settled();
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' }] });
  await settled();
  // The Human speaks in the room only through announcements pinned above the conversation (messages 3900075d, 59bae57b).
  assert.equal(await prompt.getAttribute('placeholder'), '담당자 모두에게 공지 · 대화는 번호 탭에서');
  const runs = (await sends()).length, notices = (await sent('owners.notice.add')).length, posts = (await sent('owners.room.post')).length;
  await prompt.fill('오늘은 chat.js를 건드리지 마세요'); await prompt.press('Enter');
  assert.deepEqual((await sent('owners.notice.add')).slice(notices).map(message => message.text), ['오늘은 chat.js를 건드리지 마세요']);
  // Only a message mentioning several owners is posted in the room (Human 2026-11-10, message 18de6733); the room tab announces.
  assert.equal((await sent('owners.room.post')).length, posts, 'The room tab never posts a chat message to the room');
  assert.equal((await sends()).length, runs, 'An announcement starts no run');
  assert.equal(await prompt.inputValue(), '');
  await emit({ type: 'chat.notices', notices: [{ id: 'notice-0b1e7d2c-8f3a-4c51-9d6e-2a7f4b8c1e90', text: '오늘은 chat.js를 건드리지 마세요', createdAt: '2026-11-10T05:20:00Z' }] });
  await settled();
  const pinned = page.locator('#owner-room .owner-room-notices .owner-room-notice');
  assert.equal(await pinned.count(), 1);
  assert.match(await pinned.textContent(), /^공지오늘은 chat\.js를 건드리지 마세요/);
  assert.equal(await page.locator('#owner-room > *').first().evaluate(element => element.classList.contains('owner-room-notices')), true, 'Announcements stay above the conversation');
  await page.screenshot({ path: path.join(out, 'session-tabs-room-notice.png') });
  await pinned.locator('.owner-room-notice-remove').click();
  assert.deepEqual((await sent('owners.notice.remove')).map(message => message.id), ['notice-0b1e7d2c-8f3a-4c51-9d6e-2a7f4b8c1e90']);
  await tabs.locator('.session-tab', { hasText: '전체' }).click(); await settled();
  assert.equal(await page.locator('#owner-room').isVisible(), false);
  assert.equal(await page.locator('#timeline').isVisible(), true, 'Leaving the room shows the conversation again');

  // Closing an owner session (Human 2026-11-10, message 79079e3b): a × beside every numbered tab but the chat's first one.
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }, { agentId: 'main-chat-c2', number: 'A03' }] });
  await settled();
  const closers = tabs.locator('.session-tab-close');
  assert.equal(await closers.count(), 2, 'A02 and A03 can close; the chat\'s first session A01 cannot');
  assert.equal(await closers.first().isVisible(), false, 'The × appears only on hover or focus');
  const a03 = tabs.locator('.session-tab-item', { has: page.locator('[data-session-tab="main-chat-c2"]') });
  await a03.hover();
  assert.equal(await a03.locator('.session-tab-close').isVisible(), true);
  await page.screenshot({ path: path.join(out, 'session-tabs-close.png') });
  await a03.locator('.session-tab-close').click();
  assert.deepEqual((await sent('session.close')).map(message => message.agentId), ['main-chat-c2']);
  assert.equal(await tabs.locator('.session-tab[aria-selected="true"]').textContent(), '전체', 'Pressing × does not open the tab');
  await tabs.locator('.session-tab', { hasText: 'A03' }).click();
  await tabs.locator('.session-tab', { hasText: 'A02' }).press('Delete');
  assert.deepEqual((await sent('session.close')).map(message => message.agentId), ['main-chat-c2', 'main-chat-c1'], 'Delete on a focused tab closes it too');
  // Once the host closes A03, its tab leaves and its open tab falls back to [전체]; its messages still name it.
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }, { agentId: 'main-chat-c2', number: 'A03', closed: true }] });
  await settled();
  assert.deepEqual(await tabNames(), [['전체', 'true'], ['A01', 'false'], ['A02', 'false'], ['+', 'false'], ['채팅', 'false']]);
}

module.exports = { checkSessionTabs };
