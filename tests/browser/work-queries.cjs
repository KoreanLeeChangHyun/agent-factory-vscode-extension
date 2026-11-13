const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Work tab: each conductor session lists only the Human's own queries (Human request 2026-11-08, message 065af401)
// in the work tree design with its guides and state colours (message c235c0e3).
async function checkWorkQueries(page) {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'control.center.project', view: 'flow' });
  const at = minute => new Date(Date.UTC(2026, 10, 8, 3, minute)).toISOString();
  const conductor = (chatId, title, agentId, requests) => ({ chatId, title, sessionRole: 'conductor',
    routes: requests.map((request, index) => ({ messageId: chatId + '-m' + index, producer: 'host', revision: 1, request, agentId, status: 'completed', observedAt: at(index) })),
    outputs: [{ id: chatId + '-o', producer: 'host', revision: 1, runs: requests.map((request, index) => ({ agentId, runId: chatId + '-run' + index, messageIds: [chatId + '-m' + index],
      request, status: index === requests.length - 1 ? 'running' : 'completed', final: index !== requests.length - 1, text: '답변', startedAt: at(index), model: 'gpt-6-astra', reasoningEffort: 'high' })) }] });
  const ui = conductor('chat-ui', '화면 작업', 'main-ui', Array.from({ length: 7 }, (_, index) => '화면 질의 ' + (index + 1)));
  // An internal result delivery is a report, never one of the Human's queries.
  ui.routes.push({ messageId: 'chat-ui-report', producer: 'host', revision: 1, request: '[Engine workflow result — not a new Human request] 작업 결과', agentId: 'main-ui', status: 'completed', observedAt: at(30) });
  const docs = conductor('chat-docs', '문서 작업', 'main-docs', ['문서 질의 1', '문서 질의 2']);
  for (const run of docs.outputs[0].runs) Object.assign(run, { model: 'claude-opus-5-5', reasoningEffort: 'medium' });
  // Fixed session numbers name and order the sessions (Human request 2026-11-08, message 1082973c).
  ui.sessionNumbers = { 'main-ui': 'A02' }; docs.sessionNumbers = { 'main-docs': 'A01' };
  const solo = { chatId: 'chat-solo', title: '단독 세션', sessionRole: 'soloist', routes: [{ messageId: 'solo-m', producer: 'host', revision: 1, request: '단독자 질의', agentId: 'main-solo', status: 'completed' }], outputs: [] };
  await emit({ type: 'control.flow.snapshot', chats: [ui, docs, solo] });
  // A02's helper, named after its owner from the host's numbering (Human 2026-11-10, proposal "보조자 호출 표시").
  await emit({ type: 'project.tasks', modelAliases: { 'gpt-6-astra': '6-astra', 'claude-opus-5-5': 'opus-5.5', 'claude-sonnet-5-5': 'sonnet-5.5' }, helperNumbers: { 'main-ui': { 'worker-a': 1 } },
    entries: [{ id: 'wf', mainAgentId: 'main-ui', status: 'active', tasks: [{ id: 't1', title: '수행자 작업', workStatus: 'running',
      runs: [{ agentId: 'worker-a', runId: 'worker-run', parentRunId: 'chat-ui-run6', role: 'work', status: 'running', workProfile: 'explore', model: 'claude-sonnet-5-5',
        startedAt: new Date(Date.now() - 3 * 60000 - 5000).toISOString() }] }] }], team: { status: 'ok', workers: [] } });
  const tree = page.locator('.work-tree.work-queries');
  await tree.locator('[data-kind="conductor"]').first().waitFor();
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  const sessions = () => tree.locator('[data-kind="conductor"]').evaluateAll(items => items.map(item => ({
    name: item.querySelector('.work-session-name').textContent, count: item.querySelector('.work-query-count').textContent,
    queries: [...document.querySelectorAll('[data-kind="request"]')].filter(row => row.dataset.parentKey === item.dataset.treeKey).map(row => row.querySelector('.work-query-title').textContent) })));
  assert.deepEqual(await sessions(), [
    { name: 'A01', count: '질의 2', queries: ['문서 질의 1', '문서 질의 2'] },
    { name: 'A02', count: '질의 7', queries: ['화면 질의 3', '화면 질의 4', '화면 질의 5', '화면 질의 6', '화면 질의 7'] }
  ], 'Numbered conductor sessions in number order with only their latest Human queries; no report or soloist rows');
  assert.equal(await page.locator('.work-pending, .work-status-footer, .work-label-editor, .work-reviewed, .work-menu, [data-kind="performer"], [data-kind="performer-group"], .work-row-more, .work-query-performers, .work-query-doc').count(), 0, 'Removed work tab features stay removed');
  const toolbar = page.locator('.flow-toolbar');
  assert.equal(await toolbar.locator('.flow-filter-field, .flow-search').count(), 0, 'Only the per-session count remains in the toolbar');
  assert.equal(await toolbar.locator('[data-flow-focus="session-question-limit"]').inputValue(), '5');
  const design = await page.evaluate(() => {
    const session = [...document.querySelectorAll('[data-kind="conductor"]')][1], query = document.querySelector('[data-kind="request"]');
    const last = [...document.querySelectorAll('[data-kind="request"]')].find(row => row.hasAttribute('data-last-sibling'));
    const guide = getComputedStyle(query, '::before'), branch = getComputedStyle(query, '::after');
    return { sessionHeight: session.getBoundingClientRect().height, queryHeight: query.getBoundingClientRect().height,
      kind: session.querySelector('.work-session-kind')?.textContent, model: session.querySelector('.work-run-model')?.textContent,
      guide: guide.borderInlineStartWidth, branch: branch.borderBlockStartWidth, lastGuide: parseFloat(getComputedStyle(last, '::before').height),
      sessionState: session.querySelectorAll('.work-state').length, completed: getComputedStyle(query.querySelector('.work-query-icon')).color,
      muted: getComputedStyle(query.querySelector('.work-query-meta')).color };
  });
  assert.equal(design.sessionHeight, 18); assert.equal(design.queryHeight, 18, 'Rows are compressed to 18px');
  assert.equal(design.kind, '담당자'); assert.equal(design.model, '모델 6-astra');
  // Name | number | model | count line up as columns although the model names differ in width (message 3fe51a43).
  const starts = await page.evaluate(() => [...document.querySelectorAll('[data-kind="conductor"] > .work-session-head')].map(head =>
    ['.work-session-kind', '.work-session-name', '.work-run-model', '.work-query-count'].map(selector => Math.round(head.querySelector(selector).getBoundingClientRect().left * 2) / 2)));
  assert.equal(starts.length, 2); assert.deepEqual(starts[0], starts[1], 'Header columns start at the same place in every session: ' + JSON.stringify(starts));
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.work-run-model')].map(model => model.textContent)), ['모델 opus-5.5', '모델 6-astra']);
  assert.equal(design.guide, '1px', 'Each query keeps its vertical tree guide'); assert.equal(design.branch, '1px', 'Each query keeps its branch line');
  assert.ok(design.lastGuide <= 9, 'The last query ends its guide at the branch');
  // The state icon follows its branch line directly, at any width (Human 2026-11-08, message cf6cd91e).
  const branchGap = () => page.evaluate(() => [...document.querySelectorAll('[data-kind="request"]')].map(row => {
    const branch = getComputedStyle(row, '::after'), box = row.getBoundingClientRect();
    return row.querySelector('.work-query-icon svg').getBoundingClientRect().left - box.left - (parseFloat(branch.left) + parseFloat(branch.width));
  }));
  for (const gap of await branchGap()) assert.ok(gap >= 0 && gap <= 6, 'No empty slot between the branch line and the state icon: ' + gap);
  // Every part of a row sits on the same vertical centre (Human 2026-11-08, message 521cb8e0).
  const alignment = await page.evaluate(() => {
    const middle = box => Math.round((box.top + box.height / 2) * 10) / 10;
    const ink = el => { if (el.matches('svg')) return middle(el.getBoundingClientRect()); const range = document.createRange(); range.selectNodeContents(el); return middle(range.getBoundingClientRect()); };
    return [...document.querySelectorAll('[data-tree-key]')].map(row => ({ kind: row.dataset.kind, row: middle(row.getBoundingClientRect()),
      parts: [...row.querySelectorAll('.work-fold svg, .work-session-kind, .work-session-name, .work-run-model, .work-query-count, .work-query-icon svg, .work-query-title')]
        .map(el => ({ part: el.getAttribute('class'), middle: ink(el), left: Math.round(el.getBoundingClientRect().left) })) }));
  });
  for (const row of alignment) for (const part of row.parts) {
    assert.ok(Math.abs(part.middle - (row.row - 0.5)) <= 0.75, 'Row parts share the row centre: ' + JSON.stringify(row));
  }
  assert.equal(design.sessionState, 0, 'The session header shows no state; each query shows its own'); assert.notEqual(design.completed, design.muted, 'The query state keeps its colour');
  await tree.locator('.work-query-title', { hasText: '화면 질의 7' }).click();
  const reveal = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'requests.reveal').at(-1));
  assert.equal(reveal.chatId, 'chat-ui'); assert.equal(reveal.messageId, 'chat-ui-m6');
  assert.equal(reveal.helper, undefined, 'A query row opens its message only');
  // A query's helpers are small marks inside that query's own line, never rows below it (Human 2026-11-10, messages
  // f576eec5, 91e8fdd1, 7b91b2ab): the list's height depends on the queries only.
  assert.equal(await tree.locator('[data-kind="helper"]').count(), 0, 'No helper row');
  // The work tab shows only how many helpers work now and their states; results are read in the chat (Human 2026-11-12,
  // proposal "작업 탭은 현재 수·상태, 결과는 채팅 박스"). A query line names no helper.
  const helperQuery = tree.locator('[data-kind="request"]', { hasText: '화면 질의 7' });
  assert.equal(await tree.locator('[data-kind="request"] .work-helper-mark, [data-kind="request"] .work-helper-count').count(), 0, 'No helper on a query line');
  assert.equal(Math.round((await helperQuery.boundingBox()).height), Math.round((await tree.locator('[data-kind="request"]', { hasText: '화면 질의 6' }).boundingBox()).height), 'A query whose owner called a helper keeps one line');
  const ownerHelpers = tree.locator('[data-kind="conductor"]', { hasText: 'A02' }).locator('.work-session-head > .work-helper-count');
  assert.equal(await ownerHelpers.textContent(), '보조자 1 · 진행 중 1');
  const countTitle = await ownerHelpers.getAttribute('title');
  for (const part of ['A02-1 · 탐색 · 수행자 작업', 'sonnet-5.5 · 3분', 'worker-a']) assert.ok(countTitle.includes(part), 'The count tooltip keeps ' + part + ': ' + countTitle);
  assert.equal(await tree.locator('[data-kind="conductor"]', { hasText: 'A01' }).locator('.work-session-head > .work-helper-count').textContent(), '', 'A session without working helpers shows no count');
  await ownerHelpers.click();
  const helperReveal = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'requests.reveal').at(-1));
  assert.deepEqual([helperReveal.chatId, helperReveal.messageId, helperReveal.helper], ['chat-ui', 'chat-ui-m6', 'worker-a'], 'The count opens its first helper\'s box in the owner\'s message');
  assert.equal(await tree.locator('[data-kind="conductor"]', { hasText: 'A02' }).getAttribute('aria-expanded'), 'true', 'Opening the helper does not fold the session');
  const out = artifactDirectory('work-queries');
  // A session role is typed in place on its header and saved as that session's label (proposal "지휘자 역할 부여").
  const firstSession = tree.locator('[data-kind="conductor"]').first();
  const roleButton = firstSession.locator('.work-session-role');
  assert.equal(await roleButton.textContent(), '+ 역할'); assert.equal(await roleButton.getAttribute('data-empty'), '');
  await roleButton.click();
  const roleInput = firstSession.locator('.work-role-editor input');
  assert.ok(await roleInput.evaluate(input => document.activeElement === input), 'The role editor takes focus');
  assert.equal(await firstSession.getAttribute('aria-expanded'), 'true', 'Opening the editor does not fold the session');
  assert.equal(Math.round((await firstSession.boundingBox()).height), 18, 'The editor fits the 18px header');
  await roleInput.fill('문서 관리');
  await roleInput.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  const roleSaves = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'work.session.label'));
  assert.equal((await roleSaves()).length, 0, 'IME confirmation never saves a partial role');
  await roleInput.press('Enter');
  assert.deepEqual((await roleSaves()).at(-1), { type: 'work.session.label', chatId: 'chat-docs', agentId: 'main-docs', label: '문서 관리' });
  await emit({ type: 'work.session.label.result', chatId: 'chat-docs', agentId: 'main-docs', label: '문서 관리', error: '역할 저장 실패' });
  assert.equal(await roleInput.getAttribute('aria-invalid'), 'true', 'A failed save keeps the typed role for another try');
  assert.equal(await roleInput.inputValue(), '문서 관리');
  docs.sessionLabels = { 'main-docs': '문서 관리' };
  await emit({ type: 'control.flow.snapshot', chats: [ui, docs, solo] });
  await roleInput.press('Enter');
  await emit({ type: 'work.session.label.result', chatId: 'chat-docs', agentId: 'main-docs', label: '문서 관리' });
  assert.equal(await firstSession.locator('.work-session-role').textContent(), '문서 관리');
  assert.equal(await firstSession.locator('.work-session-role').getAttribute('data-empty'), null);
  assert.ok(await firstSession.evaluate(row => document.activeElement === row), 'Saving returns focus to the session row');
  await firstSession.locator('.work-session-role').click();
  await firstSession.locator('.work-role-editor input').press('Escape');
  assert.equal(await firstSession.locator('.work-role-editor').count(), 0, 'Escape closes the editor without saving');
  assert.equal((await roleSaves()).length, 2);
  await page.screenshot({ path: path.join(out, 'work-queries.png') });
  await page.setViewportSize({ width: 360, height: 700 });
  for (const gap of await branchGap()) assert.ok(gap >= 0 && gap <= 6, 'A narrow work tab keeps the icon at its branch: ' + gap);
  await page.screenshot({ path: path.join(out, 'work-queries-narrow.png') });
  await page.setViewportSize({ width: 900, height: 700 });
  await toolbar.locator('[data-flow-focus="session-question-limit"]').fill('2');
  assert.deepEqual((await sessions())[1].queries, ['화면 질의 6', '화면 질의 7'], 'The per-session count limits the shown queries');
  assert.equal((await sessions())[1].count, '질의 7', 'The header keeps the total query count');
  const session = tree.locator('[data-kind="conductor"]').first();
  await session.focus(); await session.press('ArrowLeft');
  assert.equal(await session.getAttribute('aria-expanded'), 'false');
  assert.deepEqual((await sessions())[0].queries, [], 'A folded session hides its queries');
  assert.ok(await session.evaluate(element => document.activeElement === element), 'Folding keeps focus on the session row');
  await page.screenshot({ path: path.join(out, 'work-queries-folded.png') });
  // The saved fold choice comes back from the host when the work tab opens again.
  const saved = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.flow.collapsed').at(-1).ids);
  assert.equal(saved.length, 1);
  await session.press('ArrowRight');
  assert.equal(await session.getAttribute('aria-expanded'), 'true');
  await emit({ type: 'control.center.project', view: 'flow', flowCollapsed: saved });
  assert.equal(await session.getAttribute('aria-expanded'), 'false', 'A restored fold choice folds the same session');
  assert.deepEqual((await sessions())[0].queries, []);

  // The owners' chat stays in the chat's 채팅 tab; the work tab shows no room (Human 2026-11-09, message 90fc159b).
  await emit({ type: 'team.rooms', rooms: [{ room: 'owners-main-ui', kind: 'owners', entries: 3, lastAt: at(42) }] });
  assert.equal(await tree.locator('[data-kind="room"], [data-kind="room-entry"]').count(), 0, 'The work tab lists sessions and queries only');
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => message.type === 'team.room.request' && message.room === 'owners-main-ui')), false, 'The work tab reads no room');

  // A closed session leaves the sessions for a folded closed group at the bottom, where it can be reopened (message 79079e3b).
  await emit({ type: 'control.flow.snapshot', chats: [ui, { ...docs, closedSessions: { 'main-docs': at(50) } }, solo] });
  const closedGroup = tree.locator('[data-kind="closed"]');
  await closedGroup.waitFor();
  assert.deepEqual((await sessions()).map(item => item.name), ['A02'], 'A closed session leaves the sessions');
  assert.equal(await closedGroup.locator('.work-query-count').textContent(), '1개');
  assert.equal(await closedGroup.getAttribute('aria-expanded'), 'false', 'The closed group starts folded');
  assert.equal(await tree.locator('[data-kind="closed-session"]').count(), 0);
  await closedGroup.locator('.work-fold').click();
  const closedRow = tree.locator('[data-kind="closed-session"]');
  await closedRow.waitFor();
  assert.match(await closedRow.locator('.work-closed-name').textContent(), /^A01/);
  await page.screenshot({ path: path.join(out, 'work-queries-closed.png') });
  await closedRow.getByRole('button', { name: 'A01 다시 열기', exact: true }).click();
  const reopened = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'work.session.reopen'));
  assert.deepEqual(reopened.map(message => [message.chatId, message.agentId]), [['chat-docs', 'main-docs']]);
}

module.exports = { checkWorkQueries };
