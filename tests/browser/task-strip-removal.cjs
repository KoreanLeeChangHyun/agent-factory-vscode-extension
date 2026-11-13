const assert = require('node:assert/strict');

async function checkTaskStripRemoval(page) {
  const post = message => page.evaluate(value => window.postMessage(value, '*'), message);
  const removed = '#run-status, #run-status-toggle, #run-status-title, #run-status-agents, #run-details, #run-stage-list, #workflow-history, #task-history';

  assert.equal(await page.locator(removed).count(), 0, 'Main chat has no task status or history strip while idle');
  assert.equal(await page.locator('.composer-topline').evaluate(element => element.getBoundingClientRect().height), 0,
    'The removed idle strip leaves no composer gap');

  await post({ type: 'host.initialize', panelId: 'task-strip-removal', agentId: 'main-task-strip-removal', role: 'main', runtimeAvailable: true });
  await post({ type: 'agents.list', agents: [{ agentId: 'worker-task-strip-removal', runId: 'run-task-strip-removal', role: 'work', status: 'running' }], workflows: [{
    loopId: 'loop-task-strip-removal', workAgentId: 'worker-task-strip-removal', status: 'active', taskMode: 'work', workProfile: 'work',
    workflow: { id: 'flow-task-strip-removal', title: 'Removed chat strip fixture', tasks: [{ id: 'task-strip-removal', title: 'Still recorded in the control center', workStatus: 'running', workRunId: 'run-task-strip-removal' }] }
  }] });
  assert.equal(await page.locator(removed).count(), 0, 'Main chat keeps the strip absent while work is running');
  assert.equal(await page.locator('.composer-topline').evaluate(element => element.getBoundingClientRect().height), 0,
    'The running workflow does not recreate a composer gap');
  await post({ type: 'agents.list', agents: [], workflows: [{ loopId: 'paused-loop', workAgentId: 'worker-task-strip-removal', status: 'needs-human-decision',
    pause: { code: 'revision_limit_reached', revisionCount: 3, maxRevisions: 3, pendingFindingIds: ['finding-a'] },
    workflow: { id: 'paused-flow', title: 'Revision limit', tasks: [] } }] });
  await post({ type: 'decision.pending', runId: 'paused-run' });
  assert.equal(await page.locator(removed).count(), 0, 'A revision pause does not recreate the retired task panel');
  assert.equal(await page.locator('#prompt').isEnabled(), true, 'The decision can be answered in the conversation');
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'workflow.decision').length), 0,
    'Receiving a revision pause never resumes or stops the workflow automatically');

}

module.exports = { checkTaskStripRemoval };
