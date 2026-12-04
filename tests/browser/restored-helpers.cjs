const assert = require('node:assert/strict');

// A reopened conversation (helper screens L8 and L5): the runtime's history holds the messages without the commands that
// started helpers, so each owner run whose loops name it gets one helper line after its message, as the live chat shows
// it under the start command, and in the same order the column lists them. A run whose command is in the chat keeps its
// line there and gets no second one. Every helper is named with the one rule all screens use (helperName: "A01-2").
exports.checkRestoredHelpers = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => {
    window.addEventListener('message', () => requestAnimationFrame(() => requestAnimationFrame(resolve)), { once: true });
    window.postMessage(message, '*');
  }), message);
  const now = Date.now(), at = minutes => new Date(now + minutes * 60000).toISOString();
  const loop = (id, parentRunId, status, profile) => ({ loopId: 'loop-r' + id, workAgentId: 'helper-r' + id, taskMode: 'work', status, parentAgentId: 'main-restored',
    parentRunId, dispatchedAt: at(-30 + id), updatedAt: at(-1), workflow: { id: 'flow-r' + id, title: 'Restored task ' + id, index: 0,
      tasks: [{ id: 'task-r' + id, title: 'Restored task ' + id, workRunId: 'run-r' + id, workStatus: status === 'completed' ? 'completed' : 'running', workProfile: profile }] } });
  const workflows = [loop(1, 'run-owner-a', 'completed', 'explore'), loop(2, 'run-owner-a', 'active', 'work'), loop(3, 'run-owner-b', 'completed', 'work')];
  const agents = workflows.map(flow => ({ agentId: flow.workAgentId, runId: flow.workflow.tasks[0].workRunId, role: 'work', workProfile: flow.workflow.tasks[0].workProfile,
    status: flow.status === 'completed' ? 'completed' : 'running', startedAt: at(-20), ...(flow.status === 'completed' ? { finishedAt: at(-2) } : {}) }));
  const history = { conversationId: 'conversation-restored', messages: [
    { type: 'user', id: 'history-user-a', runId: 'run-owner-a', text: 'Start two helpers' },
    { type: 'assistant', id: 'history-assistant-a', runId: 'run-owner-a', text: 'Two helpers started.' },
    { type: 'user', id: 'history-user-b', runId: 'run-owner-b', text: 'Start one more' },
    { type: 'assistant', id: 'history-assistant-b', runId: 'run-owner-b', text: 'Started.' }] };

  await page.setViewportSize({ width: 1200, height: 900 });
  await emit({ type: 'host.initialize', panelId: 'restored-helpers', role: 'main', conductorChat: false, runtimeAvailable: true, running: false, agentId: 'main-restored', conversationId: 'conversation-restored' });
  await emit({ type: 'conversation.history', agentId: 'main-restored', history });
  await emit({ type: 'chat.sessions', sessions: [{ agentId: 'main-restored', number: 'A01', role: 'main' }] });
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true, helperNumbers: { 'main-restored': { 'helper-r1': 1, 'helper-r2': 2, 'helper-r3': 3 } } });
  await page.waitForFunction(() => document.querySelectorAll('#timeline .message-helper .helper-line').length === 3);

  // Each owner run's helpers follow its own message, in dispatch order, before its answer.
  const order = await page.locator('#timeline .message:not([hidden])').evaluateAll(messages => messages.map(message => message.querySelector('.helper-line')
    ? 'helpers:' + [...message.querySelectorAll('.helper-line')].map(line => line.dataset.helperAgent).join(',') : message.dataset.id));
  assert.deepEqual(order, ['history-user-a', 'helpers:helper-r1,helper-r2', 'history-assistant-a', 'history-user-b', 'helpers:helper-r3', 'history-assistant-b']);
  const lines = page.locator('#timeline .helper-line');
  // One name for a helper everywhere: the line, and the helper column's row and detail.
  assert.deepEqual(await lines.locator('.act-verb').allTextContents(), ['A01-1 · Explore', 'A01-2 · Build', 'A01-3 · Build']);
  assert.deepEqual(await lines.evaluateAll(rows => rows.map(row => row.querySelector('.af-state-mark').dataset.kind)), ['done', 'working', 'done']);
  await lines.nth(1).locator('.helper-head').click();
  assert.equal(await page.locator('#helper-column-list .af-list-row[aria-selected="true"]').getAttribute('data-helper-key'), 'helper:loop-r2');
  assert.match(await page.locator('#helper-column-detail .helper-detail-name').textContent(), /A01-2/);

  // A run whose start command is in the chat keeps its helper under that command, with no second line.
  await emit({ type: 'run.activity', id: 'run-owner-b:command-1', category: 'command', phase: 'completed', exitCode: 0,
    text: 'python3 "$P/scripts/loop.py" start --work-agent helper-r3 --brief-file brief.md', output: JSON.stringify({ loopId: 'loop-r3', workAgentId: 'helper-r3' }) });
  await page.waitForFunction(() => document.querySelector('#timeline .message[data-id="run-owner-b:command-1"] .helper-line[data-helper-agent="helper-r3"]'));
  assert.equal(await page.locator('#timeline .helper-line[data-helper-agent="helper-r3"]').count(), 1, 'helper-r3 is drawn once');
  assert.equal(await page.locator('#timeline .message[data-id="run-owner-b:restored-helpers"]').count(), 0);
  assert.equal(await page.locator('#timeline .message[data-id="run-owner-a:restored-helpers"] .helper-line').count(), 2);
};
