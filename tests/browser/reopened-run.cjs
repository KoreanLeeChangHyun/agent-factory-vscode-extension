const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// A chat closed and reopened while its answer is running (사용자님 2026-12-25): the host's messages in their real order
// (panels/initialize.ts: the permission mode before host.initialize, the history, then the reconnected run). The chat
// shows the message being answered, the time since the run was accepted and the permission control, and a composer menu
// is never covered by the run status line.
async function checkReopenedRun(page) {
  const out = artifactDirectory('reopened-run');
  const emit = async message => {
    await page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  const permissions = { modes: ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'], prompts: true, alwaysAllow: true, planReview: true, reasons: {} };
  for (const width of [820, 420]) {
    await page.setViewportSize({ width, height: 720 });
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
    await page.reload();
    await emit({ type: 'permission.updated', mode: 'bypassPermissions' });
    await emit({ type: 'host.initialize', panelId: 'reopened', agentId: 'main-reopened', conversationId: 'conv-1', role: 'main', title: '다시 연 채팅',
      runtimeAvailable: true, running: true, capabilities: { submit: capability, send: capability, permissions } });
    await emit({ type: 'session.bound', agentId: 'main-reopened' });
    await emit({ type: 'conversation.history', agentId: 'main-reopened', history: { conversationId: 'conv-1', messages: [
      { type: 'user', id: 'history-user-run-1', runId: 'run-1', text: '지금 답변 중인 질문', submission: { taskMode: 'direct', businessMode: 'normal', goal: false } }] } });
    await emit({ type: 'run.state', running: true });
    await emit({ type: 'run.state', running: true, startedAt: Date.now() - 754_000 });
    await emit({ type: 'run.progress', text: '결과 분석 중' });

    assert.match(await page.locator('#timeline .message-user').innerText(), /지금 답변 중인 질문/);
    assert.match(await page.locator('#run-elapsed').innerText(), /12분 3\d초/, 'The elapsed time counts from the accepted run');
    assert.equal(await page.locator('#permission-mode-control').isVisible(), true, 'The permission control shows after reopening');
    assert.equal(await page.locator('#permission-mode-label').textContent(), '전체 허용');

    // The sent messages list the running question, above the status line, which stays readable.
    await page.locator('#question-button').click();
    const menu = page.locator('#question-menu');
    await menu.waitFor({ state: 'visible' });
    assert.match(await page.locator('#question-list').innerText(), /지금 답변 중인 질문/);
    await page.screenshot({ path: path.join(out, `reopened-run-${width}.png`) });
    const frame = await menu.boundingBox(), line = await page.locator('#agent-progress').boundingBox();
    assert.ok(frame.y + frame.height <= line.y, `The sent messages open above the status line at ${width}px`);
    await page.keyboard.press('Escape');

    // Any menu the composer opens draws over the status line where they meet.
    for (const [button, selector] of [['#permission-mode-button', '#permission-mode-menu'], ['#composer-more-button', '#composer-more-menu']]) {
      if (!await page.locator(button).isVisible()) continue;
      await page.locator(button).click();
      const covered = await page.evaluate(selector => {
        const box = document.querySelector(selector).getBoundingClientRect(), status = document.getElementById('agent-progress').getBoundingClientRect();
        const left = Math.max(box.left, status.left), right = Math.min(box.right, status.right), top = Math.max(box.top, status.top), bottom = Math.min(box.bottom, status.bottom);
        return left < right && top < bottom && !document.elementFromPoint((left + right) / 2, (top + bottom) / 2)?.closest(selector);
      }, selector);
      assert.equal(covered, false, `${selector} is not covered by the status line at ${width}px`);
      await page.keyboard.press('Escape');
    }
  }
}

module.exports = { checkReopenedRun };
