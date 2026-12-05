const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// The conductor chat has no session tab bar (Human 2026-11-15: "탭줄 없애고 전부다 담당자 창으로 옮기면 되는거 아냐?"): it
// always shows every session's conversation, a message goes to the session it mentions, else to the interview's owner,
// else to the router, and the owners' room floats over the conversation in a modal (Human 2026-11-16, message 4c0d54c8). The owner window
// adds, closes and reopens owners and shows their reservation and call marks (checkOwnerWindow).
async function checkSessionTabs(page) {
  await page.setViewportSize({ width: 760, height: 700 });
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  // A session tab saved by an earlier version is not read: the chat still shows [전체].
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], sessionTab: 'main-chat-c1', sessionTabStart: 'old-start' })));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  await emit({ type: 'host.initialize', panelId: 'session-tabs', agentId: 'main-chat', conversationId: 'conversation-tabs', role: 'main', title: '지휘자', model: 'main-model', reasoning: 'medium', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  assert.equal(await page.locator('#session-tabs').count(), 0, 'No session tab bar exists');
  assert.equal(await page.locator('#owner-room-modal').isHidden(), true, 'A single chat shows no owners\' room');
  // A single chat keeps its whole-conversation reset; a conductor chat resets owners one at a time (Human 2026-11-15, message fcda0521).
  await emit({ type: 'host.initialize', panelId: 'session-tabs', agentId: 'main-chat', conversationId: 'conversation-tabs', role: 'main', title: '단독자', model: 'main-model', reasoning: 'medium', runtimeAvailable: true, conductorChat: false, capabilities: { submit: capability, send: capability } });
  assert.equal(await page.locator('#conversation-clear-button').isVisible(), true, 'A single chat keeps its conversation reset button');
  await emit({ type: 'host.initialize', panelId: 'session-tabs', agentId: 'main-chat', conversationId: 'conversation-tabs', role: 'main', title: '지휘자', model: 'main-model', reasoning: 'medium', runtimeAvailable: true, conductorChat: true, capabilities: { submit: capability, send: capability } });
  assert.equal(await page.locator('.session-tabs-loading, .session-tab').count(), 0, 'A conductor chat shows no tab loading line and no tabs');
  assert.equal(await page.locator('#conversation-clear-button').isHidden(), true, "A conductor chat has no button that resets every owner's conversation");
  const conversation = [['m1', 'main-chat', '화면 질의', '화면 답변'], ['m2', 'main-chat-c1', '문서 질의', '문서 답변'], ['m3', 'main-chat', '화면 후속', '화면 후속 답변']];
  for (const [messageId, agentId, request, answer] of conversation) {
    await emit({ type: 'chat.route', route: { messageId, producer: 'host', revision: 1, observedAt: '2026-11-08T16:00:00Z', request, status: 'completed', agentId, selection: 'existing' } });
    await emit({ type: 'chat.started', id: messageId, text: request, attachments: [], submission: { runId: 'run-' + messageId, taskMode: 'orchestrate' } });
    await emit({ type: 'chat.output', output: { id: 'out-' + messageId, producer: 'host', revision: 1, editor: { status: 'skipped', reason: 'single-source' },
      runs: [{ agentId, runId: 'run-' + messageId, request, messageIds: [messageId], status: 'completed', text: answer, final: true, conflicts: [] }] } });
  }
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' }], limit: { count: 5, full: false } });
  const shown = () => page.locator('#timeline .message[data-id]').evaluateAll(items => items.map(item => item.dataset.id).filter(id => /^m\d$/.test(id)));
  const settled = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await settled();
  assert.deepEqual(await shown(), ['m1', 'm2', 'm3'], 'Every session shows, also with an old saved session tab');
  assert.equal(await page.locator('#session-tabs, .session-tab').count(), 0, 'The sessions bring no tab bar');
  assert.equal(await page.evaluate(() => window.saved?.sessionTab), undefined, 'The chat no longer saves a session tab');
  assert.match(await page.locator('[data-id="m2"] .message-assignment-toggle').textContent(), /^A02$/, 'The assignment names the session number');
  assert.equal(await page.locator('[data-id="m1"] .message-assignment-toggle').getAttribute('title'), 'A01 · 작업 탭 화면\nmain-chat\n다른 세션으로 다시 보내기');
  const out = artifactDirectory('session-tabs');
  await page.screenshot({ path: path.join(out, 'chat-without-tabs.png') });
  if (process.env.AF_CHAT_TOP_SCREENSHOT) await page.screenshot({ path: process.env.AF_CHAT_TOP_SCREENSHOT });
  // Without a mention the router chooses; "@" lists the sessions, and the chosen "@A02" sends to that session.
  const prompt = page.locator('#prompt');
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  assert.equal(await prompt.getAttribute('placeholder'), '맡길 일이나 질문을 적어 주세요', 'The router chooses where a message without a mention goes');
  await prompt.fill('전체에서 보냄'); await prompt.press('Enter');
  assert.equal((await sends()).at(-1).execution.sessionTarget, undefined);
  assert.equal((await sends()).at(-1).execution.newSession, undefined);
  const mentions = page.locator('#session-mention-menu');
  await prompt.fill(''); await prompt.pressSequentially('문서 확인 @');
  await mentions.waitFor();
  assert.deepEqual(await mentions.locator('.session-mention-option strong').allTextContents(), ['@전체', '@A01', '@A02'], '"@" lists @전체 and the numbered sessions');
  await prompt.pressSequentially('2');
  assert.deepEqual(await mentions.locator('.session-mention-option strong').allTextContents(), ['@A02'], 'Typing filters the sessions');
  await prompt.press('Enter');
  assert.equal(await prompt.inputValue(), '문서 확인 @A02 ', 'Enter inserts the mention instead of sending');
  await prompt.pressSequentially('표 다시 봐 줘'); await prompt.press('Enter');
  assert.deepEqual([(await sends()).at(-1).text, (await sends()).at(-1).execution.sessionTarget], ['문서 확인 @A02 표 다시 봐 줘', 'main-chat-c1'], 'A mention sends to that session');
  // Several mentions: each mentioned session receives the message, which is also posted in the owners' room.
  await prompt.fill('@A01 과 @A02 비교');
  assert.equal(await page.locator('.prompt-mention-mirror .session-mention').allTextContents().then(list => list.join(',')), '@A01,@A02', 'The composer colours the mentions');
  // An attachment added above the textarea moves it; the mirror follows instead of drawing over the attachment (Human
  // 2026-11-18, message 2e8335f1: "이거 입력한 상태에서 이미지 올리면 깨지는데").
  const aligned = () => page.evaluate(() => { const a = document.querySelector('.prompt-mention-mirror').getBoundingClientRect(), b = document.getElementById('prompt').getBoundingClientRect(); return [Math.round(a.top - b.top), Math.round(a.left - b.left)]; });
  assert.deepEqual(await aligned(), [0, 0], 'The mirror lies on the textarea');
  await page.evaluate(() => { const card = document.createElement('div'); card.id = 'mirror-test-attachment'; card.style.height = '96px'; document.getElementById('attachment-list').append(card); });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await aligned(), [0, 0], 'After an attachment appears the mirror still lies on the textarea');
  await page.evaluate(() => document.getElementById('mirror-test-attachment').remove());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await aligned(), [0, 0], 'And again once it is removed');
  const sendsBeforeGroup = (await sends()).length;
  await prompt.press('Escape'); await prompt.press('Enter');
  const copies = (await sends()).slice(sendsBeforeGroup);
  assert.deepEqual(copies.map(message => [message.execution.sessionTarget, message.execution.mentionGroup?.join(',')]), [['main-chat', 'A01,A02'], ['main-chat-c1', 'A01,A02']], 'Each mentioned session receives the message once');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'owners.room.post').map(message => message.text)), ['@A01 과 @A02 비교']);
  // "@전체" mentions every open owner once, as several mentions do; a closed owner gets nothing and nothing is kept as an
  // announcement (Human 2026-11-16: "공지는 필요 없고 전체 멘션이 필요한거라").
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' },
    { agentId: 'main-chat-c4', number: 'A05', closed: true }], limit: { count: 5, full: false } });
  const posts = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'owners.room.post').map(message => message.text));
  const sentBefore = (await sends()).length, postsBefore = (await posts()).length;
  await prompt.fill('@전체 현재 진행 상태 보고해 줘'); await prompt.press('Escape'); await prompt.press('Enter');
  const everyone = (await sends()).slice(sentBefore);
  assert.deepEqual(everyone.map(message => [message.text, message.execution.sessionTarget, message.execution.mentionGroup?.join(','), message.execution.everyone]),
    [['@전체 현재 진행 상태 보고해 줘', 'main-chat', 'A01,A02', true], ['@전체 현재 진행 상태 보고해 줘', 'main-chat-c1', 'A01,A02', true]], 'Each open owner receives it once; A05 is closed');
  assert.equal(new Set(everyone.map(message => message.id)).size, 2, 'Each copy is its own message');
  assert.deepEqual((await posts()).slice(postsBefore), ['@전체 현재 진행 상태 보고해 줘'], 'Posted once in the owners\' room');
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => /^owners\.notice/.test(message.type))), false, 'No announcement is saved');
  assert.equal(await prompt.inputValue(), '', 'The composer is cleared once');
  await prompt.fill('@전체 '); await prompt.press('Escape'); await prompt.press('Enter');
  assert.equal((await sends()).length, sentBefore + 2, '"@전체" alone sends nothing');
  assert.equal(await page.locator('#input-feedback').textContent(), '@전체 뒤에 보낼 내용을 적어 주세요.');
  await prompt.fill('');
  // "@2" means A02, never a session whose ID merely contains a 2 (Human 2026-11-10, message 11765da7).
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' },
    { agentId: 'main-2a2b-c2', number: 'A03' }, { agentId: 'main-chat-c12', number: 'A12' }] });
  await prompt.fill(''); await prompt.pressSequentially('@2');
  await mentions.waitFor();
  assert.deepEqual(await mentions.locator('.session-mention-option strong').allTextContents(), ['@A02'], '"@2" lists A02 only');
  await prompt.press('Escape'); await prompt.pressSequentially('한테 표 확인'); await prompt.press('Enter');
  assert.equal((await sends()).at(-1).execution.sessionTarget, 'main-chat-c1', 'A typed "@2한테" sends to A02');
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' }] });
  // Moving up at the first message loads the chat's own older pages (no button since 2026-12-05).
  await emit({ type: 'conversation.history', agentId: 'main-chat', history: { conversationId: 'conversation-tabs', nextBefore: 'run-20261101T000000000000Z-cccc0001', messages: [] } }); await settled();
  await page.evaluate(() => { const timeline = document.getElementById('timeline'); timeline.scrollTop = 0; timeline.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 })); }); await settled();
  const request = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'history.request').at(-1));
  assert.equal(request?.before, 'run-20261101T000000000000Z-cccc0001', 'Moving up at the top asks for the older page');
  assert.equal(request.session, undefined, 'Older pages are the chat-wide ones');
  // Clicking a query in the owner window reveals it in the conversation (message 7e06377e).
  await emit({ type: 'requests.reveal', chatId: 'session-tabs', messageId: 'm2', runIds: ['run-m2'] }); await settled();
  assert.ok(await page.locator('[data-id="m2"]').evaluate(element => element === document.activeElement), 'The revealed query takes focus');
  assert.equal((await page.evaluate(() => window.sentMessages.filter(message => message.type === 'requests.reveal.result').at(-1))).found, true);

  // The owner window added A03: the composer starts with its mention, so the first message goes to it.
  await prompt.fill('');
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01', role: '작업 탭 화면' }, { agentId: 'main-chat-c1', number: 'A02' }, { agentId: 'main-chat-c2', number: 'A03' }] });
  await emit({ type: 'session.added', agentId: 'main-chat-c2', number: 'A03' }); await settled();
  assert.equal(await prompt.inputValue(), '@A03 ', 'The new owner\'s mention is put in the composer');
  assert.ok(await prompt.evaluate(node => node === document.activeElement), 'The composer takes focus');
  assert.deepEqual(await shown(), ['m1', 'm2', 'm3'], 'The conversation stays on every session');
  await prompt.pressSequentially('새 담당자 업무 시작'); await prompt.press('Enter');
  const started = (await sends()).at(-1);
  assert.deepEqual([started.text, started.execution.sessionTarget, started.execution.newSession], ['@A03 새 담당자 업무 시작', 'main-chat-c2', undefined], 'The first message goes to the new owner by its mention');
  await prompt.fill('다음 질의');
  await emit({ type: 'session.added', agentId: 'main-chat-c2', number: 'A03' }); await settled();
  assert.equal(await prompt.inputValue(), '@A03 다음 질의', 'A draft keeps its text after the mention');
  await prompt.fill('@A03 이미 멘션');
  await emit({ type: 'session.added', agentId: 'main-chat-c2', number: 'A03' }); await settled();
  assert.equal(await prompt.inputValue(), '@A03 이미 멘션', 'A draft that names the owner is left as it is');
  await prompt.fill('');

  // A message assigned to the wrong session is sent again from its assignment mark (message d71424af), without a tab.
  const mark = page.locator('[data-id="m1"] .message-assignment-toggle');
  await mark.click();
  const menu = page.locator('body > .message-assignment-menu');
  assert.deepEqual(await menu.locator('button').allTextContents(), ['A02에 다시 보내기', 'A03에 다시 보내기'], 'Every other numbered session is offered');
  await menu.locator('button', { hasText: 'A03' }).click(); await settled();
  const resent = (await sends()).at(-1);
  assert.deepEqual([resent.text, resent.execution.sessionTarget], ['화면 질의', 'main-chat-c2'], 'The original text goes to the picked session');
  await prompt.fill('보통 질의'); await prompt.press('Enter');
  assert.equal((await sends()).at(-1).execution.sessionTarget, undefined, 'A resend names its session for that message only');
  await prompt.fill('작성 중인 글');
  const before = (await sends()).length;
  await page.locator('[data-id="m1"] .message-assignment-toggle').click();
  await page.locator('body > .message-assignment-menu button', { hasText: 'A02' }).click();
  assert.equal((await sends()).length, before); assert.equal(await prompt.inputValue(), '작성 중인 글', 'A draft in the composer is never replaced');
  await prompt.fill('');

  // The owners' room opens from the owner window over the conversation region, under a "← 대화로" bar that closes it
  // (Human 2026-11-16, message 97be03b0).
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await emit({ type: 'owners.room.show' }); await settled();
  const roomModal = page.locator('#owner-room-modal');
  assert.equal(await page.locator('#owner-room').isVisible(), true, 'The room shows');
  assert.equal(await roomModal.locator('#owner-room-title').textContent(), '담당자 대화방', 'The room is titled');
  assert.equal(await page.locator('#owner-room-close').textContent(), '← 대화로', 'Its bar returns to the conversation');
  assert.equal(await page.locator('#timeline').isVisible(), true, 'The conversation is kept under the room');
  assert.deepEqual(await shown(), ['m1', 'm2', 'm3'], 'The conversation under the room keeps every message');
  assert.ok((await sent('owners.room.request')).length > 0, 'Opening the room reads it');
  assert.equal(await prompt.getAttribute('placeholder'), '열린 담당자 모두에게 보내기 (@전체와 같음)');
  const roomEntries = [
    { id: 'msg-20261110T010000000000Z-a1', kind: 'room-post', text: 'chat.js 수정 중입니다.', from: { agentId: 'main-chat-c1', role: 'main' }, createdAt: '2026-11-10T01:00:00Z' },
    { id: 'msg-20261110T010100000000Z-a2', kind: 'claim', text: '수정', paths: ['extension/static/js/chat/session-tabs.js'], from: { agentId: 'main-chat-c1' }, createdAt: '2026-11-10T01:01:00Z' },
    { id: 'msg-20261110T010200000000Z-a3', kind: 'room-direct', to: 'main-chat', text: 'A01, 저장 형식 바꾸셨나요?', from: { agentId: 'main-chat-c1' }, createdAt: '2026-11-10T01:02:00Z' },
    { id: 'msg-20261110T010300000000Z-a4', kind: 'room-post', text: 'A02는 문서만 맡아 주세요.', from: { actor: 'human' }, createdAt: '2026-11-10T01:03:00Z' },
    { id: 'msg-20261110T010400000000Z-a5', kind: 'change', text: 'A02: 저장 형식 변경. 미커밋.', paths: ['a.js', 'b.js'], from: { agentId: 'main-chat-c1' }, createdAt: '2026-11-10T01:04:00Z' },
    { id: 'msg-20261110T010500000000Z-a6', kind: 'conflict', text: 'Work claims overlap. Conductor `main-chat` claimed a.js.', paths: ['a.js', 'b.js', 'c.js'], sessions: ['main-chat', 'main-chat-c1'], from: { actor: 'runtime' }, createdAt: '2026-11-10T01:05:00Z' }];
  await emit({ type: 'owners.room.result', room: 'owners-main-chat', entries: roomEntries }); await settled();
  // Each work record is one line, "[A02] 찜 · 파일 1개 · time"; paths only on hover; an overlap names both owners (proposal #13-10).
  await page.locator('#owner-room .owner-room-records-summary').first().click(); await settled();
  const claimLine = page.locator('#owner-room .owner-room-event[data-kind="claim"]');
  assert.match(await claimLine.textContent(), /^\[A02\]찜·파일 1개·/u, 'A claim reads as one line');
  const tops = await claimLine.locator('.owner-room-line > *').evaluateAll(parts => parts.map(part => part.getBoundingClientRect().top));
  assert.ok(Math.max(...tops) - Math.min(...tops) < 8, 'All on one line: ' + tops);
  assert.equal(await claimLine.locator('.owner-room-paths').count(), 0, 'Paths are not on the line');
  assert.match(await claimLine.getAttribute('title'), /session-tabs\.js/u, 'Paths show on hover');
  const overlap = page.locator('#owner-room .owner-room-event[data-kind="conflict"]');
  assert.match(await overlap.locator('summary').textContent(), /^\[A01 ↔ A02\]찜 겹침·파일 3개/u, 'An overlap names both owners');
  assert.equal(await overlap.locator('.owner-room-text').isVisible(), false, 'The original warning opens on demand');
  await page.screenshot({ path: path.join(out, 'chat-owner-room-records.png') });
  assert.deepEqual(await page.locator('#owner-room .owner-room-message').evaluateAll(rows => rows.map(row => row.dataset.side)), ['theirs', 'theirs', 'mine']);
  assert.equal(await page.locator('#owner-room .owner-room-message[data-kind="room-direct"] .owner-room-text').textContent(), '@A01 A01, 저장 형식 바꾸셨나요?');
  await emit({ type: 'chat.reservations', reservations: [{ id: 'msg-20261110T150000000000Z-0123abcd', owner: 'main-chat-c1', dueAt: '2026-11-10T15:30:00Z', note: '빌드 결과 확인', importance: 'high' }] }); await settled();
  assert.equal(await page.locator('#owner-room .owner-room-reservation .owner-room-reservation-owner').textContent(), 'A02', 'Reservations stay pinned in the room');
  await page.screenshot({ path: path.join(out, 'chat-owner-room.png') });
  if (process.env.AF_CHAT_ROOM_SCREENSHOT) await page.screenshot({ path: process.env.AF_CHAT_ROOM_SCREENSHOT });
  await emit({ type: 'chat.reservations', reservations: [] });
  // A long room has its own jump to the latest entry (Human 2026-11-15, "대화방도 가장 하단으로 내려가는거 있었으면 좋겠음").
  const longRoom = Array.from({ length: 60 }, (_, index) => ({ id: 'msg-20261110T0200' + String(index).padStart(2, '0') + '000000Z-b' + index, kind: 'room-post',
    text: '긴 대화방 글 ' + index, from: { agentId: index % 2 ? 'main-chat-c1' : 'main-chat' }, createdAt: '2026-11-10T02:' + String(index).padStart(2, '0') + ':00Z' }));
  await emit({ type: 'owners.room.result', room: 'owners-main-chat', entries: longRoom }); await settled();
  const roomJump = page.locator('.owner-room-jump');
  assert.equal(await roomJump.isHidden(), true, 'At the latest entry the room needs no jump');
  await page.locator('#owner-room').evaluate(panel => { panel.scrollTop = 0; panel.dispatchEvent(new Event('scroll')); }); await settled();
  assert.equal(await roomJump.isVisible(), true, 'Reading earlier entries shows the jump');
  await emit({ type: 'owners.room.result', room: 'owners-main-chat', entries: [...longRoom, { ...longRoom[0], id: 'msg-20261110T030000000000Z-new', text: '새 글' }] }); await settled();
  assert.equal(await page.locator('#owner-room').evaluate(panel => panel.scrollTop), 0, 'A new entry does not move the reader');
  assert.equal(await roomJump.getAttribute('data-count'), '1', 'The jump counts the entry that arrived below');
  // The fixture's companion can sit over the corner; press the button itself.
  await roomJump.evaluate(button => button.click()); await settled();
  await page.locator('#owner-room').evaluate(panel => { panel.scrollTop = 0; panel.dispatchEvent(new Event('scroll')); }); await settled();
  await page.evaluate(() => { const layer = document.getElementById('companion-layer'); if (layer) layer.style.visibility = 'hidden'; });
  await page.screenshot({ path: path.join(out, 'chat-owner-room-jump.png') });
  await page.evaluate(() => { const layer = document.getElementById('companion-layer'); if (layer) layer.style.visibility = ''; });
  await roomJump.evaluate(button => button.click()); await settled();
  assert.ok(await page.locator('#owner-room').evaluate(panel => panel.scrollHeight - panel.scrollTop - panel.clientHeight < 2), 'The jump reaches the latest entry');
  assert.equal(await roomJump.isHidden(), true);
  assert.equal(await page.locator('#jump-to-bottom').isHidden(), true, 'The conversation jump stays out of the room');
  await emit({ type: 'owners.room.result', room: 'owners-main-chat', entries: roomEntries }); await settled();
  // In the room the composer sends what is written as a "@전체" mention of every open owner (Human 2026-11-16), never as
  // an announcement; the room shows no announcement line.
  assert.equal(await prompt.getAttribute('placeholder'), '열린 담당자 모두에게 보내기 (@전체와 같음)');
  assert.equal(await page.locator('#owner-room .owner-room-notice:not(.owner-room-reservation)').count(), 0, 'No announcement is pinned');
  const runs = (await sends()).length, roomPosts = (await sent('owners.room.post')).length;
  await prompt.fill('현재 진행 상태 보고해 줘'); await prompt.press('Enter');
  const roomCopies = (await sends()).slice(runs);
  assert.deepEqual(roomCopies.map(message => [message.text, message.execution.sessionTarget, message.execution.mentionGroup?.join(','), message.execution.everyone]),
    ['main-chat', 'main-chat-c1', 'main-chat-c2'].map(agentId => ['@전체 현재 진행 상태 보고해 줘', agentId, 'A01,A02,A03', true]), 'Sent exactly as "@전체 …", once per open owner');
  assert.deepEqual((await sent('owners.room.post')).slice(roomPosts).map(message => message.text), ['@전체 현재 진행 상태 보고해 줘']);
  assert.equal((await sent('owners.notice.add')).length, 0, 'No announcement is saved');
  // A query chosen in the owner window while the room is open shows it in the conversation.
  await emit({ type: 'requests.reveal', chatId: 'session-tabs', messageId: 'm3', runIds: ['run-m3'] }); await settled();
  await roomModal.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#owner-room').isVisible(), false, 'Revealing a query leaves the room');
  assert.ok(await page.locator('[data-id="m3"]').evaluate(element => element === document.activeElement));
  await emit({ type: 'owners.room.show' }); await settled();
  await page.locator('#owner-room-close').click();
  await roomModal.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#owner-room').isVisible(), false);
  assert.equal(await page.locator('#timeline').isVisible(), true, '← 대화로 leaves the conversation as it was');
  assert.equal(await prompt.getAttribute('placeholder'), '맡길 일이나 질문을 적어 주세요');

  // A conductor chat's owner sessions work directly (messages 117a5866 and eabc2758).
  await emit({ type: 'host.initialize', panelId: 'session-tabs', agentId: 'main-chat', conversationId: 'conversation-tabs', role: 'main', title: '지휘자', conductorChat: true,
    model: 'main-model', reasoning: 'medium', agentModels: { direct: { model: 'single-model', reasoningEffort: 'low' } }, runtimeAvailable: true,
    capabilities: { submit: { ...capability, taskModes: ['direct', 'orchestrate'] }, send: { ...capability, taskModes: ['direct', 'orchestrate'] } } });
  await settled();
  await prompt.fill('담당자에게 바로'); await prompt.press('Enter');
  const owner = (await sends()).at(-1);
  assert.equal(owner.execution.taskMode, 'direct', 'A conductor chat sends direct messages');
  assert.equal(owner.execution.model, 'main-model', 'Owner sessions keep the owner settings, not the single row');
  await checkOwnerWindow(page);
}

// The owner window holds what the chat's session tabs did (Human 2026-11-15): "+ 새 담당자", the closed and hidden owners,
// and on each owner's header × to close it and its reservation and call marks. The room opens from the chat's message box,
// so the bar ends with the weekly usage per provider instead of a 대화방 button (checkOwnerBarUsage).
async function checkOwnerWindow(page) {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'control.center.project', view: 'flow' });
  const at = minute => new Date(Date.UTC(2026, 10, 15, 3, minute)).toISOString();
  const chat = (numbers, closed) => ({ chatId: 'chat-main', title: '지휘자', sessionRole: 'conductor', sessionNumbers: numbers, ...(closed ? { closedSessions: closed } : {}),
    routes: [{ messageId: 'q1', producer: 'host', revision: 1, request: '화면 고쳐 줘', agentId: 'main-chat', status: 'completed', observedAt: at(1) },
      { messageId: 'q2', producer: 'host', revision: 1, request: '문서 정리', agentId: 'main-chat-c1', status: 'completed', observedAt: at(2) }],
    outputs: [{ id: 'o1', producer: 'host', revision: 1, runs: [{ agentId: 'main-chat', runId: 'r1', messageIds: ['q1'], request: '화면 고쳐 줘', status: 'completed', final: true, text: '', startedAt: at(1), model: 'claude-opus-5-5' },
      { agentId: 'main-chat-c1', runId: 'r2', messageIds: ['q2'], request: '문서 정리', status: 'completed', final: true, text: '', startedAt: at(2), model: 'claude-opus-5-5' }] }] });
  const three = { 'main-chat': 'A01', 'main-chat-c1': 'A02', 'main-chat-c2': 'A03' };
  await emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 5, agentIds: Object.keys(three), open: 3, canAdd: true }, chats: [chat(three)] });
  await emit({ type: 'control.flow.owners', chats: [{ chatId: 'chat-main', primaryAgentId: 'main-chat', mentioned: ['main-chat-c1'],
    reservations: [{ owner: 'main-chat-c2', dueAt: '2026-11-15T15:30:00Z', note: '빌드 결과 확인', importance: 'high' }] }] });
  const tree = page.locator('.work-tree.work-queries'), bar = page.locator('.work-owner-bar');
  await tree.locator('[data-kind="conductor"]').first().waitFor();
  await bar.waitFor();
  const header = number => tree.locator('[data-kind="conductor"]', { has: page.locator('.work-session-name', { hasText: number }) });
  assert.equal(await bar.getAttribute('role'), 'toolbar');
  assert.deepEqual(await bar.locator('.work-owner-action').allTextContents(), ['새 담당자'], 'The bar adds an owner; the room opens from the chat');
  assert.equal(await bar.locator('.work-owner-room, [data-owner-action^="room:"]').count(), 0, 'No 대화방 button');
  assert.equal(await bar.locator('.work-owner-action svg.work-owner-icon').count(), 1, 'Each action has an icon');
  // Human 2026-11-15 (message 551c42e1, "한줄로 합치고"): the actions end the header row with the counts and ↻.
  assert.ok(await page.evaluate(() => { const bar = document.querySelector('.work-owner-bar'), refresh = document.getElementById('maestro-refresh'), limit = document.querySelector('.flow-question-limit');
    const a = bar.getBoundingClientRect(), b = refresh.getBoundingClientRect(), c = limit.getBoundingClientRect();
    return bar.parentElement?.id === 'control-tools' && a.top < b.bottom && b.top < a.bottom && a.top < c.bottom && c.top < a.bottom && a.left >= b.right - 1; }), 'The bar shares the header row, after ↻');
  // × on every owner but the chat's first session; marks for the called owner and the one holding a reservation.
  assert.equal(await header('A01').locator('.work-owner-close').count(), 0, "The chat's first session cannot close");
  assert.equal(await header('A02').locator('.work-owner-close').getAttribute('aria-label'), 'A02 닫기');
  assert.equal(await header('A02').locator('.work-owner-called').count(), 1, 'A called owner shows a dot');
  assert.match(await header('A02').locator('.work-owner-signs').getAttribute('title'), /다른 담당자가 불렀습니다/);
  assert.equal(await header('A03').locator('.work-owner-reserved').count(), 1, 'An owner holding a reservation shows a clock');
  assert.match(await header('A03').locator('.work-owner-signs').getAttribute('title'), /예약 .*빌드 결과 확인 · 높음/);
  assert.equal(await header('A01').locator('.work-owner-signs').count(), 0, 'An owner without marks shows none');
  const names = await tree.locator('[data-kind="conductor"] .work-session-name').evaluateAll(items => items.map(item => Math.round(item.getBoundingClientRect().width)));
  assert.equal(new Set(names).size, 1, 'The marks keep the header columns aligned: ' + names);
  const out = artifactDirectory('session-tabs');
  const still = () => page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  await still();
  await page.screenshot({ path: path.join(out, 'owner-window.png') });
  if (process.env.AF_OWNER_HEADER_SHOT) await page.screenshot({ path: process.env.AF_OWNER_HEADER_SHOT, clip: { x: 0, y: 0, width: 900, height: 140 } });
  if (process.env.AF_OWNER_WINDOW_SCREENSHOT) await page.screenshot({ path: process.env.AF_OWNER_WINDOW_SCREENSHOT });
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await header('A03').locator('.work-owner-close').click();
  assert.deepEqual((await sent('work.session.close')).map(message => [message.chatId, message.agentId]), [['chat-main', 'main-chat-c2']]);
  await header('A02').focus(); await page.keyboard.press('Delete');
  assert.deepEqual((await sent('work.session.close')).map(message => message.agentId), ['main-chat-c2', 'main-chat-c1'], 'Delete on a focused owner closes it too');
  await header('A01').focus(); await page.keyboard.press('Delete');
  assert.equal((await sent('work.session.close')).length, 2, 'Delete on the first session does nothing');
  // Every owner, the chat's first session included, resets its own conversation from its header, just before × (message fcda0521).
  for (const number of ['A01', 'A02', 'A03']) {
    const reset = header(number).locator('.work-owner-reset');
    assert.equal(await reset.getAttribute('aria-label'), number + ' 대화 초기화');
    assert.equal(await reset.getAttribute('title'), number + ' 대화 초기화');
    assert.equal(await reset.locator('svg').count(), 1, 'The reset button is an icon');
  }
  // The owner's "leave as a single" button sits between reset and × (사용자님 2026-12-05).
  assert.ok(await header('A02').evaluate(row => { const reset = row.querySelector('.work-owner-reset'), detach = row.querySelector('.work-owner-detach'), close = row.querySelector('.work-owner-close');
    const a = reset.getBoundingClientRect(), d = detach.getBoundingClientRect(), b = close.getBoundingClientRect(), middle = box => (box.top + box.bottom) / 2;
    return reset.nextElementSibling === detach && detach.nextElementSibling === close && a.right <= d.left + 1 && d.right <= b.left + 1
      && Math.abs(middle(a) - middle(b)) < 2 && Math.abs(middle(d) - middle(b)) < 2; }), 'The reset button sits right before the detach and × buttons, on their line');
  const resetLeft = async number => header(number).locator('.work-owner-reset').evaluate(button => Math.round(button.getBoundingClientRect().left));
  assert.equal(await resetLeft('A01'), await resetLeft('A02'), "The first session's reset button lines up with the others though it has no ×");
  await header('A01').locator('.work-owner-reset').click();
  await header('A03').locator('.work-owner-reset').click();
  assert.deepEqual((await sent('work.session.reset')).map(message => [message.chatId, message.agentId]), [['chat-main', 'main-chat'], ['chat-main', 'main-chat-c2']]);
  assert.equal((await sent('work.session.close')).length, 2, 'Resetting closes no owner');
  // "+ 새 담당자" asks once and waits until the new owner appears.
  const add = bar.locator('.work-owner-add');
  await add.click();
  assert.deepEqual((await sent('work.session.add')).map(message => message.chatId), ['chat-main']);
  assert.equal(await add.isDisabled(), true, '"+ 새 담당자" waits for the new owner');
  assert.equal(await add.textContent(), '담당자 추가하는 중…');
  await add.click({ force: true });
  assert.equal((await sent('work.session.add')).length, 1, 'A second click while waiting adds nothing');
  const four = { ...three, 'main-chat-c3': 'A04' };
  await emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 5, agentIds: Object.keys(four), open: 4, canAdd: true }, chats: [chat(four)] });
  await header('A04').waitFor();
  assert.equal(await add.isDisabled(), false, 'The new owner appears and "+ 새 담당자" is ready again');
  // At the owner-session count "+ 새 담당자" adds nothing and says why (message 32f4b0f5).
  await emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 4, agentIds: Object.keys(four), open: 4, canAdd: false }, chats: [chat(four)] });
  await page.waitForFunction(() => document.querySelector('.work-owner-add')?.getAttribute('aria-disabled') === 'true');
  assert.match(await add.getAttribute('title'), /최대 4개/);
  await add.click({ force: true }); await add.focus(); await page.keyboard.press('Enter');
  assert.equal((await sent('work.session.add')).length, 1, 'No owner is requested at the maximum');
  await page.screenshot({ path: path.join(out, 'owner-window-full.png') });
  // Closed owners open from the bar and reopen there; owners past the count have no toggle (Human 2026-11-25).
  await emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 2, agentIds: ['main-chat', 'main-chat-c1'], open: 3, canAdd: false }, chats: [chat(four, { 'main-chat-c2': at(5) })] });
  const hiddenToggle = bar.locator('[data-owner-action="group:more"]'), closedToggle = bar.locator('[data-owner-action="group:closed"]');
  await closedToggle.waitFor();
  assert.equal(await hiddenToggle.count(), 0, 'No hidden-owner toggle');
  assert.equal(await closedToggle.getAttribute('aria-label'), '닫은 담당자 1');
  await closedToggle.click();
  const closedRow = tree.locator('[data-kind="closed-session"]');
  await closedRow.waitFor();
  await closedRow.getByRole('button', { name: 'A03 다시 열기', exact: true }).click();
  assert.deepEqual((await sent('work.session.reopen')).map(message => [message.chatId, message.agentId]), [['chat-main', 'main-chat-c2']]);
  assert.equal(await tree.locator('[data-kind="more-session"]').count(), 0, 'The owner past the count is not listed');
  await still();
  await page.screenshot({ path: path.join(out, 'owner-window-closed.png') });
  if (process.env.AF_OWNER_WINDOW_LISTS_SCREENSHOT) await page.screenshot({ path: process.env.AF_OWNER_WINDOW_LISTS_SCREENSHOT });
  await checkOwnerBarUsage(page, { emit, bar, still, out });
}

// The weekly usage per provider ends the owner bar (Human 2026-11-15, "해당 헤더라인에 공급자별 주간 사용량 표시"): the
// dashboard's account report, the highest weekly window per provider, warning from 70% and error from 90% by text colour
// only, every weekly window in the tooltip, nothing before a report, short names and then an ellipsis on a narrow window.
async function checkOwnerBarUsage(page, { emit, bar, still, out }) {
  await page.setViewportSize({ width: 900, height: 600 });
  const usage = bar.locator('.work-owner-usage');
  const asked = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'usage.account.request'));
  assert.equal(await usage.isHidden(), true, 'Nothing shows before a report: no empty space and no loading text');
  const requests = await asked();
  assert.equal(requests.length, 1, 'The shown owner tab reads the usage once');
  assert.equal(requests[0].force, false);
  assert.ok(Number.isSafeInteger(requests[0].requestId) && requests[0].requestId >= 1e9, 'Its request ids stay apart from the dashboard\'s');
  const resetsAt = Math.floor(Date.now() / 1000) + 3 * 86400 + 600, checkedAt = new Date().toISOString();
  const account = (provider, source, windows) => ({ provider, source, status: 'ok', checkedAt, windows });
  const report = { type: 'usage.account.report', requestId: requests[0].requestId, accounts: [
    account('claude', 'claude-oauth', [{ id: 'five_hour', label: '5시간', durationMinutes: 300, usedPercent: 99, resetsAt },
      { id: 'seven_day', label: '주간', durationMinutes: 10080, usedPercent: 42, resetsAt },
      { id: 'seven_day_opus', label: '주간 Opus', durationMinutes: 10080, usedPercent: 74.6, resetsAt }]),
    account('codex', 'codex-app-server', [{ id: 'codex/1', label: '주간', durationMinutes: 10080, usedPercent: 91.2, resetsAt }]),
    account('antigravity', 'agy', [{ id: 'gemini-5h', label: '5시간', durationMinutes: 300, usedPercent: 12, resetsAt }])] };
  // The host's quick snapshot with nothing in it shows nothing either.
  await emit({ type: 'usage.account.report', requestId: requests[0].requestId, accounts: [], refreshing: true });
  assert.equal(await usage.isHidden(), true, 'An empty snapshot shows nothing');
  // The pointer rests away from the bar: a hovered button's colour fade (motion.css) is hover feedback, not motion.
  await page.mouse.move(5, 590);
  await emit(report);
  await usage.waitFor();
  await still();
  assert.equal(await usage.innerText(), '주간 남음 Claude 25% · Codex 9%', 'What is left of the busiest weekly window per provider, "주간 남음" once at the front; no weekly window, no entry (messages 494f4f8c, 3928bb8d)');
  const style = await usage.evaluate(element => {
    const color = selector => getComputedStyle(element.querySelector(selector)).color, base = getComputedStyle(element);
    const probe = document.createElement('span'); document.body.append(probe);
    const resolve = value => { probe.style.color = value; const result = getComputedStyle(probe).color; return result; };
    const expected = { warning: resolve('var(--vscode-editorWarning-foreground, #cca700)'), error: resolve('var(--vscode-errorForeground, #f48771)') };
    setTimeout(() => probe.remove());
    const items = [...element.querySelectorAll('.work-owner-usage-item')];
    return { claude: color('[data-provider="claude"] .work-owner-usage-value'), codex: color('[data-provider="codex"] .work-owner-usage-value'), claudeName: color('[data-provider="claude"] .work-owner-usage-name'), codexName: color('[data-provider="codex"] .work-owner-usage-name'), orange: resolve('var(--vscode-charts-orange, #d18616)'), purple: resolve('var(--vscode-charts-purple, #b180d7)'), base: base.color, expected,
      levels: items.map(item => item.dataset.level), backgrounds: items.map(item => getComputedStyle(item).backgroundColor), borders: items.map(item => getComputedStyle(item).borderTopStyle),
      fontSize: parseFloat(base.fontSize), animations: element.getAnimations({ subtree: true }).map(animation => [animation.constructor.name, animation.transitionProperty || animation.animationName]),
      after: element.previousElementSibling?.classList.contains('work-owner-action'), last: element.parentElement.lastElementChild === element };
  });
  assert.deepEqual(style.levels, ['warning', 'error'], '25% left warns and 9% left is an error');
  assert.equal(style.claude, style.expected.warning, 'At 30% left or less the value takes the warning colour');
  assert.equal(style.codex, style.expected.error, 'At 10% left or less the value takes the error colour');
  assert.deepEqual([style.claudeName, style.codexName], [style.orange, style.purple], 'Each provider name takes its dashboard colour; Codex purple, not green (message 866d143e)');
  assert.ok(style.backgrounds.every(value => value === 'rgba(0, 0, 0, 0)') && style.borders.every(value => value === 'none'), 'Colour on the text only, no box');
  assert.ok(style.fontSize <= 11.5, 'Small text');
  assert.deepEqual(style.animations, [], 'Nothing moves');
  assert.ok(style.after && style.last, 'It ends the bar, after the buttons');
  const title = await usage.getAttribute('title');
  for (const line of ['Claude · 주간 · 58% 남음 · 3일 후 초기화', 'Claude · 주간 Opus · 25% 남음 · 3일 후 초기화', 'Codex · 주간 · 9% 남음 · 3일 후 초기화'])
    assert.ok(title.split('\n').includes(line), 'The tooltip lists every weekly window: ' + line + ' in ' + title);
  assert.equal(title.includes('5시간'), false, 'Only weekly windows are listed');
  assert.ok(await page.evaluate(() => { const refresh = document.getElementById('maestro-refresh'), usage = document.querySelector('.work-owner-usage');
    const a = usage.getBoundingClientRect(), b = refresh.getBoundingClientRect(); return a.top < b.bottom && b.top < a.bottom && a.left >= b.right; }), 'It shares the header row, after ↻');
  await still();
  await page.screenshot({ path: path.join(out, 'owner-bar-usage.png'), clip: { x: 0, y: 0, width: 900, height: 120 } });
  if (process.env.AF_OWNER_USAGE_SHOT) await page.screenshot({ path: process.env.AF_OWNER_USAGE_SHOT, clip: { x: 0, y: 0, width: 900, height: 120 } });
  // A narrow window shortens the names first; the usage then gives way and the buttons stay whole.
  const fit = () => page.evaluate(() => {
    const header = document.getElementById('control-tools').getBoundingClientRect(), usage = document.querySelector('.work-owner-usage');
    const buttons = [...document.querySelectorAll('.work-owner-bar .work-owner-action')].map(button => ({ rect: button.getBoundingClientRect(), needed: button.scrollWidth, width: button.clientWidth }));
    const u = usage.getBoundingClientRect();
    return { text: usage.innerText, whole: usage.scrollWidth <= usage.clientWidth, buttonsWhole: buttons.every(button => button.needed <= button.width + 1 && button.rect.right <= header.right + 1 && button.rect.left >= header.left - 1),
      apart: buttons.every(button => button.rect.right <= u.left + 1), inside: u.right <= header.right + 1 };
  });
  await page.setViewportSize({ width: 640, height: 600 });
  let narrow = await fit();
  assert.equal(narrow.text, 'C 25% · X 9%', 'A narrow window shortens the provider names');
  assert.ok(narrow.buttonsWhole && narrow.apart && narrow.inside, 'The buttons stay whole and apart from the usage: ' + JSON.stringify(narrow));
  assert.ok(narrow.whole, 'The short usage fits whole: the buttons keep only their icons and counts');
  assert.equal(await bar.locator('.work-owner-add .work-owner-label').evaluate(label => label.getBoundingClientRect().width <= 1), true, 'The button names give way to the usage');
  await still();
  await page.screenshot({ path: path.join(out, 'owner-bar-usage-narrow.png'), clip: { x: 0, y: 0, width: 640, height: 120 } });
  if (process.env.AF_OWNER_USAGE_NARROW_SHOT) await page.screenshot({ path: process.env.AF_OWNER_USAGE_NARROW_SHOT, clip: { x: 0, y: 0, width: 640, height: 120 } });
  await page.setViewportSize({ width: 420, height: 600 });
  narrow = await fit();
  assert.ok(narrow.buttonsWhole && narrow.apart && narrow.inside, 'At 420px the buttons still stay whole: ' + JSON.stringify(narrow));
  await page.setViewportSize({ width: 900, height: 600 });
  // Nothing new is read before 5 minutes pass, however often the list repaints.
  assert.equal((await asked()).length, 1, 'No repeated read within 5 minutes');
  // Pressing it opens the dashboard, where the usage is in detail.
  await usage.click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.view.open').map(message => message.view)), ['dashboard']);
  // A report without weekly windows leaves nothing shown.
  await emit({ ...report, accounts: [account('claude', 'claude-oauth', [{ id: 'five_hour', label: '5시간', durationMinutes: 300, usedPercent: 50, resetsAt }])] });
  assert.equal(await usage.isHidden(), true, 'No weekly window, nothing shown');
}

// The routed session's number is the first thing in each conductor message, in the first character's place, also when the
// previous message went to the same session (Human 2026-11-15, "첫 글자에 누구 한테 배정이 됬는지").
async function checkAssignmentFront(page) {
  await page.setViewportSize({ width: 560, height: 640 });
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  await emit({ type: 'host.initialize', panelId: 'assignment-front', agentId: 'main-chat', conversationId: 'conversation-front', role: 'main', title: '지휘자', model: 'main-model', reasoning: 'medium', runtimeAvailable: true, conductorChat: true, capabilities: { submit: capability, send: capability } });
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }] });
  const picture = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64"><rect width="96" height="64" fill="#3a6ea5"/><circle cx="48" cy="32" r="18" fill="#e8c547"/></svg>');
  const messages = [
    ['f1', 'main-chat-c1', '이거 화면이좀 이상하다고 생각들지 않냐?', []],
    ['f2', 'main-chat-c1', '같은 담당자에게 이어서 보냅니다.\n두 번째 줄은 칩 아래로 들어가지 않습니다.\n세 번째 줄입니다.', []],
    ['f3', 'main-chat-c1', '이미지를 함께 보냅니다.', [{ id: 'img-1', name: 'screen.svg', kind: 'image', previewUri: picture }]],
    ['f4', 'main-chat', '다른 담당자에게 갑니다.', []]
  ];
  for (const [id, agentId, text, attachments] of messages) {
    await emit({ type: 'chat.route', route: { messageId: id, producer: 'host', revision: 1, observedAt: '2026-11-15T00:00:00Z', request: text, status: 'completed', agentId, selection: 'existing' } });
    await emit({ type: 'chat.started', id, text, attachments, submission: { runId: 'run-' + id, taskMode: 'direct' } });
  }
  // A message not yet distributed shows no mark.
  await emit({ type: 'chat.started', id: 'f5', text: '아직 분배 중입니다.', attachments: [], submission: { runId: 'run-f5', taskMode: 'direct' } });
  await page.waitForFunction(() => document.querySelectorAll('#timeline .message-assignment').length >= 4);
  for (const [id, , , ] of messages) {
    const first = await page.locator('[data-id="' + id + '"] .message-content').evaluate(content => {
      const mark = content.querySelector('.message-assignment');
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let text = walker.nextNode(); while (text && !text.textContent.trim()) text = walker.nextNode();
      return { isFirstChild: content.firstElementChild === mark && content.firstChild === mark, arrow: Boolean(mark.querySelector('.message-assignment-arrow')) || mark.textContent.includes('→'),
        sameLine: !text || Math.abs(mark.getBoundingClientRect().top - (() => { const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 1); return range.getBoundingClientRect().top; })()) < 12 };
    });
    assert.equal(first.isFirstChild, true, id + ': the mark is the very first thing in the message');
    assert.equal(first.arrow, false, id + ': the mark has no arrow');
    assert.equal(first.sameLine, true, id + ': the mark shares the first line with the text');
  }
  assert.deepEqual(await page.locator('#timeline .message-assignment').allInnerTexts(), ['A02', 'A02', 'A02', 'A01'], 'every message shows its session, also consecutive ones');
  assert.equal(await page.locator('[data-id="f5"] .message-assignment').count(), 0, 'no mark before the message is distributed');
  assert.equal(await page.locator('[data-id="f2"] .message-assignment-toggle').getAttribute('aria-label'), 'A02에 배정');
  // The mark still opens the menu to send the message again.
  await page.locator('[data-id="f2"] .message-assignment-toggle').click();
  assert.equal(await page.locator('body > .message-assignment-menu button').first().isVisible(), true);
  await page.keyboard.press('Escape');
  await emit({ type: 'chat.route', route: { messageId: 'f5', producer: 'host', revision: 1, observedAt: '2026-11-15T00:00:01Z', request: '분배', status: 'completed', agentId: 'main-chat-c1', selection: 'existing' } });
  await page.locator('[data-id="f5"] .message-assignment').waitFor();
  await page.evaluate(() => document.activeElement?.blur());
  if (process.env.ASSIGNMENT_SCREENSHOT) await page.screenshot({ path: process.env.ASSIGNMENT_SCREENSHOT });
}

module.exports = { checkSessionTabs, checkOwnerWindow, checkAssignmentFront };
