const assert = require('node:assert/strict');
async function checkConversationHistory(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'host.initialize', panelId: 'history-test', agentId: 'main-test', role: 'main', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  await page.locator('#prompt').fill('Keep this draft');
  const before = await page.locator('#timeline').textContent();
  await page.locator('#question-button').click();
  assert.equal(await page.locator('#question-tab-questions').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#question-panel-questions').isVisible(), true);
  await page.locator('#question-tab-questions').press('ArrowRight');
  assert.equal(await page.locator('#question-tab-history').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#question-panel-history').isVisible(), true);
  await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'conversations.request'));
  assert.equal(await page.locator('#conversation-history-list .af-skeleton').getAttribute('aria-label'), 'Loading conversation history…', 'the first open is a labelled skeleton');
  await emit({ type: 'conversations.list', error: 'fixture failure', conversations: [] });
  assert.match(await page.locator('#conversation-history-list .history-empty').textContent(), /fixture failure/);
  await emit({ type: 'conversations.list', conversations: [] });
  assert.equal(await page.locator('#conversation-history-list .history-empty').textContent(), 'No conversation history.');
  assert.ok(await page.locator('#conversation-history-list .history-empty').evaluate(el => el.getBoundingClientRect().height) > 0);
  // single-uiux H: each conversation is titled by its first message and searched like the quick jump.
  assert.equal(await page.locator('#conversation-history-search').isHidden(), true, 'no search over an empty list');
  await emit({ type: 'conversations.list', error: 'fixture failure', conversations: [] });
  const sentBefore = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'conversations.request').length);
  await page.locator('#conversation-history-list .af-empty-action').click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'conversations.request').length), sentBefore + 1, 'a failed list retries');
  assert.equal(await page.locator('#conversation-history-list .af-skeleton').count(), 1);
  await emit({ type: 'conversations.list', conversations: [
    { conversationId: 'conv-new', startedAt: '2026-11-02T10:00:00Z', runCount: 3, questions: ['Rename the modal title', 'Keep the footer'] },
    { conversationId: 'conv-old', startedAt: '2026-11-01T10:00:00Z', runCount: 2, questions: ['Fix the sidebar', 'Open the modal on click'] },
    { conversationId: null, startedAt: '2026-10-01T10:00:00Z', runCount: 1 }] });
  const titles = () => page.locator('.conversation-history-title').allTextContents();
  const olderDate = await page.evaluate(() => new Date('2026-10-01T10:00:00Z').toLocaleString());
  assert.deepEqual(await titles(), ['Rename the modal title', 'Fix the sidebar', olderDate + ' · 1 requests'], 'an older plugin keeps the date title');
  assert.match(await page.locator('.conversation-history-entry').first().locator('.conversation-history-meta').textContent(), / · 3 requests$/);
  assert.equal(await page.locator('#conversation-history-count').textContent(), '3 conversations');
  const title = page.locator('.conversation-history-title').first();
  assert.equal(await title.evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap', 'a title is one line');
  await page.locator('#conversation-history-search').fill('MODAL');
  assert.deepEqual(await titles(), ['Rename the modal title', 'Fix the sidebar']);
  assert.equal(await page.locator('#conversation-history-count').textContent(), '2 matches · 3 conversations');
  assert.deepEqual(await page.locator('.conversation-history-entry mark').allTextContents(), ['modal', 'modal']);
  assert.equal(await page.locator('.conversation-history-match').textContent(), 'Open the modal on click', 'a later message match is shown');
  await page.locator('#conversation-history-search').press('ArrowDown');
  assert.equal(await page.locator('.conversation-history-entry').first().evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('.conversation-history-entry').nth(1).evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.locator('#conversation-history-search').evaluate(el => el === document.activeElement), true, 'up from the first result returns to the search');
  await page.locator('#conversation-history-search').fill('nothing here');
  assert.equal(await page.locator('#conversation-history-list .af-empty-text').textContent(), 'No conversation matches “nothing here”.');
  await page.locator('#conversation-history-list .af-empty-action').click();
  assert.equal(await page.locator('#conversation-history-search').inputValue(), '');
  assert.equal(await page.locator('#question-menu').isVisible(), true, 'clearing the search keeps the list open');
  assert.equal(await page.locator('.conversation-history-entry').count(), 3);
  await page.locator('#conversation-history-search').fill('footer');
  await page.locator('#conversation-history-search').press('Enter');
  assert.equal(await page.locator('#conversation-reader').isVisible(), true, 'Enter opens the first result');
  assert.equal((await page.evaluate(() => window.sentMessages.filter(m => m.type === 'conversation.read').at(-1))).conversationId, 'conv-new');
  await page.keyboard.press('Escape');
  await page.locator('#question-button').click();
  await page.locator('#question-tab-history').click();
  await page.locator('#conversation-history-search').fill('');
  await page.locator('#question-tab-history').press('ArrowLeft');
  assert.equal(await page.locator('#question-tab-questions').getAttribute('aria-selected'), 'true');
  await page.locator('#question-tab-questions').press('End');
  assert.equal(await page.locator('#question-tab-history').getAttribute('aria-selected'), 'true');
  await page.setViewportSize({ width: 320, height: 400 });
  await emit({ type: 'conversations.list', conversations: Array.from({ length: 40 }, (_, index) => ({
    conversationId: index === 0 ? null : 'conversation-' + index,
    startedAt: '2026-09-01T12:' + String(index).padStart(2, '0') + ':00Z', runCount: index + 2
  })) });
  const menuBounds = await page.locator('#question-menu').boundingBox();
  assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= 320, 'Integrated panel stays inside a narrow viewport');
  assert.equal(await page.locator('#question-panel-history').evaluate(el => el.scrollHeight > el.clientHeight), true, 'History tab scrolls independently');
  await page.locator('.conversation-history-entry').first().click();
  assert.equal(await page.locator('#conversation-reader').isVisible(), true);
  const lastRead = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'conversation.read').at(-1));
  const request = await lastRead();
  assert.equal(request.conversationId, null);
  await emit({ type: 'conversation.read.result', requestId: 'stale', history: { messages: [{ type: 'user', text: 'STALE' }] } });
  assert.doesNotMatch(await page.locator('#conversation-reader-messages').textContent(), /STALE/);
  await emit({ type: 'conversation.read.result', requestId: request.requestId, history: { nextBefore: 'run-2', messages: [{ type: 'user', text: 'Previous question' }, { type: 'assistant', text: '**Previous answer**' }] } });
  assert.match(await page.locator('#conversation-reader-messages').textContent(), /Previous question.*Previous answer/);
  await page.locator('#conversation-reader-older').click();
  const older = await lastRead();
  assert.equal(older.before, 'run-2');
  await emit({ type: 'conversation.read.result', requestId: older.requestId, history: { messages: [{ type: 'user', text: 'First question' }] } });
  assert.match(await page.locator('#conversation-reader-messages').textContent(), /First question.*Previous question/);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#conversation-reader').isVisible(), false);
  await page.waitForFunction(() => document.activeElement === document.getElementById('question-button'));
  assert.equal(await page.locator('#question-button').evaluate(el => el === document.activeElement), true);
  await page.locator('#question-button').click();
  assert.equal(await page.locator('#question-tab-questions').getAttribute('aria-selected'), 'true', 'The integrated entry always opens on user questions');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#prompt').inputValue(), 'Keep this draft');
  assert.equal(await page.locator('#timeline').textContent(), before);
  assert.equal(await page.evaluate(() => window.sentMessages.some(m => ['chat.send', 'run.cancel', 'conversation.clear'].includes(m.type))), false);
  assert.equal(await page.locator('#submission-menu #conversation-history-list').count(), 0, 'Submission menu no longer duplicates conversation history');
  // Exercise restored classification through the real renderer, question index and archive reader.
  const path = require('node:path');
  const vm = require('node:vm');
  const root = path.resolve(__dirname, '../..');
  const compiled = await require('esbuild').build({ stdin: { contents: "export { historyPresentation } from '../../../modules/timeline';",
    resolveDir: path.join(root, 'src/infrastructure/agent-factory/runtime') },
    bundle: true, write: false, platform: 'node', format: 'cjs' });
  const bundledModule = { exports: {} };
  vm.runInNewContext(compiled.outputFiles[0].text, { module: bundledModule, exports: bundledModule.exports });
  const { historyPresentation } = bundledModule.exports;
  // The report text is the plugin's (unit E7, `background.py reports`).
  const { workflowReport } = await import(path.join(root, 'tests/support/plugin-reports.mjs'));
  const raw = workflowReport({ loopId: 'loop-history', status: 'completed', latestWorkRunId: 'work-history' });
  const internal = { type: 'user', id: 'history-user-engine', runId: 'engine', ...historyPresentation(raw, 'direct', false) };
  const human = { type: 'user', id: 'history-user-human', runId: 'human', text: 'Actual restored question' };
  const quoted = { type: 'user', id: 'history-user-quoted', runId: 'quoted', ...historyPresentation('Explain this:\n' + raw, 'direct', false) };
  const answer = { type: 'assistant', id: 'history-result-engine', runId: 'engine', phase: 'final', text: 'Preserved Main result' };
  const history = { conversationId: 'restored-history', messages: [human, internal, answer, quoted] };
  for (const timeline of [[], [human, { ...internal, text: raw, submission: undefined }, answer, quoted]]) {
    await page.evaluate(saved => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved)),
      { agentId: 'main-test', conversationId: history.conversationId, timeline });
    await page.reload();
    await emit({ type: 'host.initialize', panelId: 'history-test', agentId: 'main-test', conversationId: history.conversationId,
      role: 'main', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
    await emit({ type: 'conversation.history', agentId: 'main-test', history });
    await page.waitForFunction(() => document.querySelector('#timeline [data-id="history-result-engine"]'));
    assert.equal(await page.locator('#timeline [data-id="history-user-engine"]').count(), 0, 'Internal notification has no user message body');
    assert.match(await page.locator('#timeline').textContent(), /Actual restored question.*Preserved Main result.*Explain this:/s);
    assert.equal(await page.locator('#timeline .message-user').count(), 2, 'Quoted notification remains user text');
    await page.locator('#question-button').click();
    assert.equal(await page.locator('#question-list .question-item').count(), 2);
    await page.locator('#question-tab-history').click();
    await emit({ type: 'conversations.list', conversations: [{ conversationId: history.conversationId, startedAt: '2026-10-06T17:00:00Z', runCount: 3 }] });
    await page.locator('.conversation-history-entry').click();
    const read = await lastRead();
    await emit({ type: 'conversation.read.result', requestId: read.requestId, history });
    assert.equal(await page.locator('#conversation-reader-messages article').count(), 3);
    assert.match(await page.locator('#conversation-reader-messages').textContent(), /Actual restored question.*Preserved Main result.*Explain this:/s);
    await page.keyboard.press('Escape');
    await emit({ type: 'conversation.history', agentId: 'main-test', history });
    assert.equal(await page.locator('#timeline .message-user').count(), 2, 'Repeated history is idempotent');
  }
  const child = { agentId: 'work-history', runId: 'work-run-history', role: 'work', status: 'completed' };
  const workflow = { loopId: 'loop-history', status: 'completed', taskMode: 'work', latestWorkRunId: child.runId,
    workAgentId: child.agentId, receiptPath: '/fixture/work-receipt.json' };
  const activity = { type: 'activity', id: 'history-work-result', runId: 'engine', category: 'command', phase: 'completed',
    text: 'python3 skills/agent/scripts/exec.py result --agent work-history --run-id work-run-history',
    output: JSON.stringify({ run: { ...child, taskMode: 'work', loopId: workflow.loopId, receiptPath: workflow.receiptPath } }) };
  await page.evaluate(saved => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved)), {
    agentId: 'main-test', conversationId: history.conversationId, role: 'main',
    timeline: [human, activity, internal, answer], childAgents: [child], workflows: [workflow]
  });
  await page.reload();
  const card = page.locator('[data-id="history-work-result"] .managed-agent-card');
  await card.waitFor();
  const snapshot = async () => ({
    label: await card.locator('strong').first().textContent(),
    status: await card.locator('.managed-agent-status').textContent(),
    progress: await card.locator('.managed-agent-progress').textContent(),
    records: await card.locator('.managed-agent-disclosure').textContent(),
    identity: await card.locator('.managed-agent-identity').textContent()
  });
  const beforeReload = await snapshot();
  assert.match(beforeReload.status, /Completed.*No separate verification requested/i);
  assert.match(beforeReload.progress, /Get result.*processed/i);
  assert.match(beforeReload.records, /1$/);
  assert.match(beforeReload.identity, /work-history.*work-run-history/);
  await card.getByRole('button', { name: 'Open chat', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'agent.open').at(-1)),
    { type: 'agent.open', agentId: child.agentId });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await card.waitFor();
  assert.deepEqual(await snapshot(), beforeReload, 'Persisted card restores before any fresh runtime response');
  assert.deepEqual(await page.evaluate(() => window.saved.workflows), [workflow], 'Persisted loop and receipt identities survive reload');
  await emit({ type: 'host.initialize', panelId: 'history-test', agentId: 'main-test', conversationId: history.conversationId,
    role: 'main', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'agents.list', agents: [child], workflows: [workflow] });
  await emit({ type: 'conversation.history', agentId: 'main-test', history });
  await card.waitFor();
  assert.deepEqual(await snapshot(), beforeReload, 'Completed card survives persisted state and history restoration');
  await card.getByRole('button', { name: 'Open chat', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'agent.open').at(-1)),
    { type: 'agent.open', agentId: child.agentId });
  await page.waitForFunction(loopId => window.saved.workflows?.some(item => item.loopId === loopId), workflow.loopId);
  assert.deepEqual(await page.evaluate(() => window.saved.workflows), [workflow], 'Loop and receipt identities remain unchanged');
  assert.equal(await page.locator('#timeline [data-id="history-user-engine"]').count(), 0);
  assert.match(await page.locator('#timeline [data-id="history-result-engine"]').textContent(), /Preserved Main result/);
  console.log('History restoration and completed Work card reload: status, processed result, command count, chat target and loop/receipt identities passed.');
}
module.exports = { checkConversationHistory };
