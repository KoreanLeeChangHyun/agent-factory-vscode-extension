const assert = require('node:assert/strict');

// Pending decisions are answered by typing; an irreversible proposal lists its operations as a warning.
async function checkDecisionApproval(page) {
  const emit = async data => {
    await page.evaluate(data => {
      window.dispatchEvent(new MessageEvent('message', { data }));
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, data);
  };
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  await emit({ type: 'host.initialize', panelId: 'decision', title: 'Decision', projectName: 'Work', role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability }, executionMode: 'danger-full-access' });

  // The one-click "Proceed as proposed" button was removed (Human decision 2026-11-08); approval is a typed reply.
  const request = '문서 두 개를 갱신하는 범위로 Work를 진행할까요?';
  await emit({ type: 'chat.assistant', text: `변경 계획입니다.\n\n${request}`, phase: 'final', runId: 'scoped-run' });
  await emit({ type: 'decision.pending', runId: 'scoped-run', canApprove: true, approval: { request, irreversible: [] } });
  const scoped = page.locator('.message-assistant').last();
  assert.equal(await scoped.locator('.decision-target, .decision-actions, .decision-irreversible').count(), 0, 'A reversible proposal shows no decision controls');
  assert.equal(await scoped.locator('button').filter({ hasText: /Proceed as proposed|제안대로 진행/ }).count(), 0);

  const command = 'git checkout -- docs/artifact/evidence/cli-comparison';
  const revert = `아티팩트 44개를 \`${command}\` 로 되돌릴까요?`;
  await emit({ type: 'chat.assistant', text: revert, phase: 'final', runId: 'revert-run' });
  await emit({ type: 'decision.pending', runId: 'revert-run', canApprove: false, approval: { request: revert, irreversible: [command] } });
  const blocked = page.locator('.message-assistant').last();
  assert.equal(await blocked.locator('button').filter({ hasText: /Proceed as proposed|제안대로 진행/ }).count(), 0);
  assert.equal(await blocked.locator('.decision-irreversible[role="note"] li code').textContent(), command);
  assert.match(await blocked.locator('.decision-irreversible p').textContent(), /irreversible|되돌릴 수 없는/);
  const border = await blocked.locator('.decision-irreversible').evaluate(element => getComputedStyle(element).borderLeftWidth);
  assert.equal(border, '0px', 'No status-coloured border');
  assert.equal(await page.locator('.decision-irreversible').count(), 1, 'Only the pending response shows the warning');

  await emit({ type: 'chat.assistant', text: 'Which target?', phase: 'final', runId: 'question-run' });
  await emit({ type: 'decision.pending', runId: 'question-run', canApprove: false });
  const question = page.locator('.message-assistant').last();
  assert.equal(await question.locator('.decision-target, .decision-actions, .decision-irreversible').count(), 0, 'Clarifications keep the direct-reply path only');
  // A pending answer shows no "waiting for your response" progress line (Human 2026-11-13, "이런 상태는 없애자").
  assert.equal(await page.locator('#agent-progress').isHidden(), true, 'No progress line while the user is asked');
  await emit({ type: 'decision.pending', runId: null });
}

module.exports = { checkDecisionApproval };
