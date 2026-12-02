const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');

// Assignment ends distribution, but the sent request must remain visible in its owner's chat until started.
// The input queue count still excludes assigned requests; recovery keeps the original transport snapshot.
async function checkQueueAssignment(page) {
  const artifacts = artifactDirectory('queue-assignment-20261020', process.env.AF_RENDERING_ARTIFACT_DIR);
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const post = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await frame(); };
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'orchestrate'] };
  const initialize = () => post({ type: 'host.initialize', panelId: 'queue-assignment', role: 'main', runtimeAvailable: true, botsEnabled: false,
    botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability } });
  const execution = (model, reasoningEffort, fast) => ({ messageId: undefined, taskMode: 'orchestrate', businessMode: 'normal', model, reasoningEffort, fast,
    agentPermissions: { main: 'bypass', work: 'workspace-write', verification: 'read-only' } });
  const unassigned = { id: 'queue-unassigned', text: '아직 분배되지 않은 요청', attachments: [{ kind: 'image', name: 'screen.png', path: '/tmp/screen.png', mimeType: 'image/png' }],
    execution: { ...execution('claude-opus-5-5', 'high', false), messageId: 'queue-unassigned' }, submittedAt: '2026-10-20T14:50:00.000Z' };
  const assigned = { id: 'queue-assigned', text: '배정되어 실행을 기다리는 요청', attachments: [{ kind: 'file', name: 'notes.md', path: '/tmp/notes.md' }],
    execution: { ...execution('gpt-6-astra', 'medium', true), messageId: 'queue-assigned' }, submittedAt: '2026-10-20T14:50:01.000Z' };
  const route = (item, revision, status, agentId) => ({ messageId: item.id, producer: 'host-a', revision, observedAt: '2026-10-20T14:50:0' + revision + '.000Z',
    status, request: item.text, ...(agentId ? { agentId, topic: item.text, selection: 'existing' } : {}) });
  const label = () => page.locator('#pending-queue-label').textContent();
  const toggle = page.locator('#pending-queue-toggle');
  const original = item => ({ id: item.id, text: item.text, attachments: item.attachments, execution: item.execution });
  const waitingRows = () => page.locator('#timeline > article.message-pending').evaluateAll(rows => rows.map(row => row.textContent));
  const savedRequests = () => page.evaluate(() => window.saved.pendingRequests.map(({ id, text, attachments, execution }) => ({ id, text, attachments, execution })));

  // Restored chat: the router is still choosing for one message; the other is assigned to main-chat-c1, which is busy.
  await page.evaluate(fixture => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(fixture)), {
    timeline: [], botVisible: false, running: true, pendingRequests: [unassigned, assigned],
    messageRoutes: { [unassigned.id]: route(unassigned, 1, 'running'), [assigned.id]: route(assigned, 2, 'completed', 'main-chat-c1') }
  });
  await page.goto(new URL('?lang=ko', page.url()).href);
  await initialize();
  await post({ type: 'run.state', running: true });
  for (const item of [unassigned, assigned]) await post({ type: 'chat.pending', id: item.id });
  assert.equal(await toggle.isHidden(), true, 'nothing needs recovery, so the list above the composer stays hidden');
  await post({ type: 'queue.updated', count: 99 });
  assert.match(await page.locator('#status-bar [data-item-id="queue"]').textContent(), /1$/, 'the status bar counts only the input queue, not conductor mailboxes');
  const rows = await waitingRows();
  assert.equal(rows.length, 2, 'an assigned request stays visible before its provider starts');
  assert.match(rows[0], /아직 분배되지 않은 요청/);
  assert.match(rows[0], /미확인/, 'a restored route does not claim active distribution without fresh host evidence');
  assert.match(rows[1], /배정되어 실행을 기다리는 요청/);
  await post({ type: 'chat.sessions', sessions: [{ agentId: 'main-chat', number: 'A01' }, { agentId: 'main-chat-c1', number: 'A02' }] });
  const pendingRow = id => page.locator(`[data-pending-id="${id}"]`);
  assert.match(await pendingRow(assigned.id).locator('.message-assignment').textContent(), /A02/);
  assert.equal(await pendingRow(assigned.id).locator('.message-content').evaluate(content => content.firstChild === content.querySelector('.message-assignment')), true, 'the pending mark is the first thing in the message');
  assert.equal(await pendingRow(assigned.id).locator('.message-assignment').textContent(), 'A02', 'the pending mark has no arrow');
  assert.equal(await pendingRow(assigned.id).locator('.message-assignment-toggle').count(), 0, 'a pending send cannot offer resend before acceptance');
  assert.equal(await pendingRow(assigned.id).locator('[data-busy="true"]').count(), 0, 'assignment ends the loading indicator');
  // The chat has no owner tabs (Human 2026-11-15): every pending request stays in the one conversation, with its owner's mark.
  assert.equal((await waitingRows()).length, 2, 'both pending requests stay visible in the conversation');
  // A send naming its owner by mention is visible immediately, before any host acknowledgement.
  await page.locator('#prompt').fill('@A01 담당자에게 보낸 대기 질의');
  await page.locator('#prompt').press('Escape');
  await page.locator('#prompt').press('Enter'); await frame();
  const targeted = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'chat.send').at(-1));
  assert.equal(targeted.execution.sessionTarget, 'main-chat');
  assert.equal(await pendingRow(targeted.id).count(), 1);
  assert.equal(await pendingRow(targeted.id).locator('[data-busy="true"]').count(), 1);
  await post({ type: 'chat.started', id: targeted.id, text: targeted.text, attachments: [], submission: targeted.execution });
  assert.equal(await page.locator(`[data-id="${targeted.id}"].message-user`).count(), 1, 'acceptance before the route preserves the targeted owner');
  await post({ type: 'chat.route', route: route(unassigned, 2, 'running') });
  assert.match(await pendingRow(unassigned.id).locator('.pending-request-feedback').textContent(), /분배 중/);
  assert.equal(await pendingRow(unassigned.id).locator('[data-busy="true"]').count(), 1);
  // The common spinner (static/css/base/components/spinner.css, unit E12) turns while the message is being routed.
  const spinner = pendingRow(unassigned.id).locator('[data-busy="true"] .af-spinner');
  assert.equal(await spinner.evaluate(node => getComputedStyle(node).animationName), 'af-spin');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await spinner.evaluate(node => getComputedStyle(node).animationName), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const width of [795, 320]) {
    await page.setViewportSize({ width, height: 760 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.locator('#timeline').screenshot({ path: path.join(artifacts, `pending-routing-${width}.png`), animations: 'allow' });
  }
  await page.setViewportSize({ width: 795, height: 760 });
  for (const [status, revision] of [['failed', 3], ['cancelled', 4]]) {
    await post({ type: 'chat.route', route: route(unassigned, revision, status) });
    assert.equal(await pendingRow(unassigned.id).locator('[data-busy="true"]').count(), 0, status + ' stops loading');
  }
  await page.locator('#timeline').screenshot({ path: path.join(artifacts, 'chat-queue-unassigned-only.png') });
  assert.deepEqual(await savedRequests(), [original(unassigned), original(assigned)], 'no request, attachment or captured setting is dropped');

  // The router assigns the waiting message: it leaves the chat count at that moment.
  await post({ type: 'chat.route', route: route(unassigned, 5, 'completed', 'main-chat') });
  assert.equal(await toggle.isHidden(), true, 'no unassigned message remains');
  assert.equal((await waitingRows()).length, 2, 'assignment must not make a request disappear while its provider is starting');
  assert.equal(await page.locator('.message-pending [data-busy="true"]').count(), 0);
  assert.match(await pendingRow(unassigned.id).locator('.message-assignment').textContent(), /A01/);
  assert.deepEqual(await savedRequests(), [original(unassigned), original(assigned)]);

  // Refresh: the same rule applies to the restored records.
  // Route changes are saved after a short quiet interval, as in the webview host.
  await page.waitForFunction(id => window.saved.messageRoutes?.[id]?.agentId === 'main-chat', unassigned.id);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.goto(new URL('?lang=ko', page.url()).href);
  await initialize();
  await post({ type: 'run.state', running: true });
  assert.equal(await toggle.isHidden(), true, 'assigned messages stay out of the chat count after a refresh');
  assert.equal((await waitingRows()).length, 2, 'restoration preserves assigned messages awaiting their provider');
  assert.deepEqual(await savedRequests(), [original(unassigned), original(assigned)], 'restoration keeps the original requests and settings');

  // The assigned message starts running: it leaves the pending records and appears in the conversation.
  await post({ type: 'chat.started', id: assigned.id, text: assigned.text, attachments: assigned.attachments, runId: 'run-assigned' });
  await page.waitForFunction(id => !window.saved.pendingRequests.some(item => item.id === id), assigned.id);
  assert.deepEqual(await savedRequests(), [original(unassigned)], 'only the started request leaves the pending records');
  assert.equal(await toggle.isHidden(), true);
  assert.equal(await pendingRow(assigned.id).count(), 0);
  assert.equal(await page.locator(`[data-id="${assigned.id}"].message-user`).count(), 1, 'starting replaces the pending row with exactly one message');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));

  // Assigned sends that failed or are unconfirmed are not waiting either: they leave the waiting count and list, and
  // are listed apart under their recovery count with the resend and receipt check intact.
  const waiting = { ...unassigned, id: 'queue-mixed-unassigned', text: '분배 전 요청', execution: { ...unassigned.execution, messageId: 'queue-mixed-unassigned' } };
  const failedSend = { ...assigned, id: 'queue-assigned-failed', text: '배정 후 전송 실패 요청', execution: { ...assigned.execution, messageId: 'queue-assigned-failed' } };
  const unconfirmed = { ...assigned, id: 'queue-assigned-unconfirmed', text: '배정 후 접수 미확인 요청', attachments: [],
    execution: { ...execution('claude-opus-5-5', 'low', false), messageId: 'queue-assigned-unconfirmed' } };
  await page.evaluate(fixture => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(fixture)), {
    timeline: [], botVisible: false, pendingRequests: [waiting, failedSend, unconfirmed],
    messageRoutes: { [waiting.id]: route(waiting, 1, 'running'), [failedSend.id]: route(failedSend, 2, 'completed', 'main-chat-c1'),
      [unconfirmed.id]: route(unconfirmed, 2, 'completed', 'main-chat-c2') }
  });
  await page.goto(new URL('?lang=ko', page.url()).href);
  await initialize();
  await post({ type: 'run.state', running: true });
  await post({ type: 'chat.pending', id: waiting.id });
  await post({ type: 'chat.rejected', id: failedSend.id, retryable: true });
  await post({ type: 'chat.rejected', id: unconfirmed.id, retryable: false, reason: 'not-found' });
  assert.equal(await label(), '보내지 못한 메시지 1건 · 확인 필요한 메시지 1건', 'the list counts only sends needing recovery');
  const mixedRows = await waitingRows();
  assert.equal(mixedRows.length, 1);
  assert.match(mixedRows[0], /분배 전 요청/, 'the unassigned message waits in the conversation');
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const sections = () => page.evaluate(() => {
    const children = [...document.getElementById('pending-message-queue').children];
    const split = children.findIndex(node => node.classList.contains('pending-queue-recovery'));
    const items = list => list.filter(node => node.classList.contains('pending-queue-item')).map(node => node.firstChild.textContent);
    return { waiting: items(split < 0 ? children : children.slice(0, split)), recovery: split < 0 ? [] : items(children.slice(split + 1)),
      heading: split < 0 ? '' : children[split].textContent };
  });
  assert.deepEqual(await sections(), { waiting: [], recovery: ['배정 후 전송 실패 요청 · notes.md', '배정 후 접수 미확인 요청'],
    heading: '보내지 못한 메시지 1건 · 확인 필요한 메시지 1건' });
  // The recovery notice and its action belong to the recovery section, after its heading.
  assert.equal(await page.evaluate(() => {
    const children = [...document.getElementById('pending-message-queue').children];
    const split = children.findIndex(node => node.classList.contains('pending-queue-recovery'));
    return children.findIndex(node => node.matches('.pending-queue-description, [data-queue-check]')) > split;
  }), true);
  assert.equal(await page.locator(`[data-queue-edit="${failedSend.id}"]`).count(), 1, 'a failed send can still be edited');
  assert.equal(await page.locator(`[data-queue-remove="${failedSend.id}"]`).count(), 1, 'a failed send can still be removed');
  // Human request 2026-11-09: an unconfirmed send is never resent here, but it can be restored or cleared.
  assert.equal(await page.locator(`[data-queue-edit="${unconfirmed.id}"]`).textContent(), '입력창으로 복원');
  assert.equal(await page.locator(`[data-queue-remove="${unconfirmed.id}"]`).textContent(), '목록에서 제거');
  assert.match(await page.locator('#pending-message-queue .pending-queue-detail').textContent(), /보냄 · 실행 기록에서 찾지 못함$/);
  await page.locator(`[data-queue-remove="${unconfirmed.id}"]`).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'queue.remove').at(-1)),
    { type: 'queue.remove', id: unconfirmed.id, dismiss: true }, 'clearing asks the host to close the record, not to resend');
  await post({ type: 'chat.removed', id: unconfirmed.id, removed: false });
  await page.locator('.composer-region').screenshot({ path: path.join(artifacts, 'chat-queue-assigned-recovery.png') });
  await page.locator('#pending-message-queue').evaluate(list => { list.scrollTop = list.scrollHeight; });
  await page.locator('#pending-message-queue').screenshot({ path: path.join(artifacts, 'chat-queue-assigned-recovery-list.png') });
  const sentStatus = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.status').at(-1));
  const snapshotOf = item => ({ type: 'chat.send', id: item.id, text: item.text, attachments: item.attachments, execution: item.execution });
  // Receipt check first: it is sent with the original request unchanged.
  await page.locator('[data-queue-check]').click();
  assert.deepEqual(await sentStatus(), { type: 'chat.status', ids: [unconfirmed.id], pendingRequests: [snapshotOf(unconfirmed)] });
  assert.equal(await label(), '보내지 못한 메시지 1건');
  // Then the resend, again with the original request, attachments and captured settings.
  await page.locator('[data-queue-check]').click();
  assert.deepEqual(await sentStatus(), { type: 'chat.status', ids: [failedSend.id], pendingRequests: [snapshotOf(failedSend)], retry: true });
  assert.equal(await toggle.isHidden(), true, 'resolved recovery items leave nothing to list');
  assert.equal((await waitingRows()).length, 3, 'recovered assigned sends reappear alongside the unassigned request until started');
  await page.waitForFunction(count => window.saved.pendingRequests.length === count, 3);
  assert.deepEqual(await savedRequests(), [original(waiting), original(failedSend), original(unconfirmed)], 'recovery never drops or rewrites a request');

  // Control center, conductor tab: the assigned message waits under its own conductor; the router's message does not.
  await require('./standalone-flow.cjs').installStandaloneFlow(page);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await frame(); };
  await emit({ type: 'control.center.project', view: 'flow' });
  const running = { id: 'queue-running', text: '실행 중인 요청' };
  const runningRun = { agentId: 'main-chat', runId: 'run-running', messageIds: [running.id], request: running.text, status: 'running', final: false, text: '' };
  const snapshot = (assignedRun, unassignedRoute) => ({ type: 'control.flow.snapshot', chats: [{ chatId: 'chat', title: '채팅', routes: [
    { ...route(running, 2, 'completed', 'main-chat') }, route(assigned, 2, 'completed', 'main-chat-c1'), unassignedRoute],
  outputs: [{ id: 'output-running', producer: 'host', revision: 1, runs: [runningRun] },
    ...(assignedRun ? [{ id: 'output-assigned', producer: 'host', revision: 1, runs: [assignedRun] }] : [])] }] });
  const tracked = (item, stage, reason, agentId) => ({ id: JSON.stringify(['message', 'chat', item.id]), chatId: 'chat', chatTitle: '채팅', messageId: item.id,
    text: item.text, corrections: [], ...(agentId ? { agentId } : {}), runs: [], tasks: 0, stage, next: 'conductor', reason,
    updatedAt: '2026-10-20T14:50:05.000Z' });
  const waitingState = async () => {
    await emit(snapshot(undefined, route(unassigned, 1, 'running')));
    await emit({ type: 'requests.state', requests: [tracked(running, 'running', 'conductor-running', 'main-chat'),
      tracked(assigned, 'not-started', 'queued', 'main-chat-c1'), tracked(unassigned, 'not-started', 'routing')] });
  };
  // Each path is opened from a freshly loaded overview of the same records.
  const reopen = async () => { await page.goto(new URL('/center?lang=ko', page.url()).href); await emit({ type: 'control.center.project', view: 'flow' }); };
  await waitingState();
  const graph = page.locator('#control-flow .flow-graph');
  const node = id => graph.locator(`[data-node-id='${JSON.stringify(['message', 'chat', id])}']`);
  // Edge IDs are JSON keys with quotes; compare the attribute values instead of building CSS selectors.
  const edgeCount = key => graph.evaluate((svg, key) => [...svg.querySelectorAll('[data-edge-id]')].filter(edge => edge.dataset.edgeId === key).length, key);
  const edge = (id, agentId, label) => ({ count: () => edgeCount(JSON.stringify([JSON.stringify(['message', 'chat', id]), JSON.stringify(['agent', agentId]), label])) });
  const routerEdge = id => ({ count: () => edgeCount(JSON.stringify([JSON.stringify(['message', 'chat', id]), JSON.stringify(['router', 'chat']), 'routing'])) });
  assert.equal(await node(assigned.id).count(), 1, 'the assigned waiting request is drawn on the conductor tab');
  const conductorNode = agentId => graph.locator(`[data-node-id='${JSON.stringify(['agent', agentId])}']`);
  assert.equal(await conductorNode('main-chat-c1').count(), 1, 'the assigned conductor is drawn');
  assert.equal(await conductorNode('main-chat-c1').getAttribute('data-status'), 'waiting', 'its only request is waiting, not an unknown state');
  assert.equal(await node(assigned.id).getAttribute('data-status'), 'waiting', 'the ledger shows it has not started yet');
  // Overview lists each conductor's requests right after it; the router keeps the one it has not assigned.
  const order = await graph.evaluate(svg => [...svg.querySelectorAll('[data-node-id]')].map(node => node.dataset.nodeId));
  const after = owner => order[order.indexOf(owner) + 1];
  assert.equal(after(JSON.stringify(['agent', 'main-chat-c1'])), JSON.stringify(['message', 'chat', assigned.id]));
  assert.equal(after(JSON.stringify(['router', 'chat'])), JSON.stringify(['message', 'chat', unassigned.id]));
  await page.locator('#control-flow').screenshot({ path: path.join(artifacts, 'control-center-assigned-waiting.png') });
  // The request's own path shows the recorded assignment edge to that conductor.
  await node(assigned.id).focus(); await page.keyboard.press('Enter');
  assert.equal(await graph.getAttribute('data-view'), 'path');
  assert.equal(await edge(assigned.id, 'main-chat-c1', 'assigned').count(), 1, 'it is connected to the conductor it was assigned to');
  await page.locator('#control-flow').screenshot({ path: path.join(artifacts, 'control-center-assigned-path.png') });
  await reopen(); await waitingState();
  await node(unassigned.id).focus(); await page.keyboard.press('Enter');
  assert.equal(await routerEdge(unassigned.id).count(), 1, 'the unassigned request stays with the router, not a conductor');
  assert.equal(await graph.locator('[data-kind="conductor"]').count(), 0);
  await reopen();

  // The assigned request starts on its conductor: the same node becomes running.
  await emit(snapshot({ agentId: 'main-chat-c1', runId: 'run-assigned', messageIds: [assigned.id], request: assigned.text, status: 'running', final: false, text: '' },
    route(unassigned, 3, 'completed', 'main-chat')));
  await emit({ type: 'requests.state', requests: [tracked(running, 'running', 'conductor-running', 'main-chat'),
    tracked(assigned, 'running', 'conductor-running', 'main-chat-c1'), tracked(unassigned, 'not-started', 'queued', 'main-chat')] });
  assert.equal(await node(assigned.id).getAttribute('data-status'), 'running');
  assert.equal(await conductorNode('main-chat-c1').getAttribute('data-status'), 'running');
  const owners = await graph.evaluate(svg => [...svg.querySelectorAll('[data-node-id]')].map(node => [node.dataset.kind, node.dataset.nodeId]));
  const groupOf = id => owners.slice(0, owners.findIndex(([, nodeId]) => nodeId === id)).reverse().find(([kind]) => ['conductor', 'router'].includes(kind))?.[1];
  assert.equal(groupOf(JSON.stringify(['message', 'chat', unassigned.id])), JSON.stringify(['agent', 'main-chat']), 'the newly assigned request moves under its conductor');
  assert.equal(await graph.locator(`[data-node-id='${JSON.stringify(['router', 'chat'])}']`).count(), 0, 'nothing is left with the router');
  await page.locator('#control-flow').screenshot({ path: path.join(artifacts, 'control-center-after-start.png') });
}

module.exports = { checkQueueAssignment };
