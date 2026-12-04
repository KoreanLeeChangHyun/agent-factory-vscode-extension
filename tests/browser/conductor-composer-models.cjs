const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Human 2026-11-30 ("지휘자만 선택하게 바꾸고 세션의 모델은 다르게 설정이 되야"): a conductor chat's composer model popup
// shows the Conductor row only. Choosing the Conductor's model changes neither the owners' model the chat sends nor any
// owner's provider; a single chat keeps its own row.
async function checkConductorComposerModels(page) {
  await page.setViewportSize({ width: 720, height: 560 });
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct'], providerMigration: true, sessionProvider: 'claude' };
  const init = { type: 'host.initialize', panelId: 'conductor-composer', role: 'main', title: '지휘자', agentId: 'main-chat', conductorChat: true,
    model: 'claude-opus-5-5', reasoning: 'high', runtimeAvailable: true, capabilities: { submit: capability, send: capability },
    agentModels: { router: { model: 'claude-sonnet-5-5', reasoningEffort: 'low' } } };
  await emit(init);
  await emit({ type: 'models.list', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'gpt-6-astra', 'gpt-6-luna'] });
  await emit({ type: 'agent.defaults', settings: { global: {}, project: {}, projectAvailable: true } });
  await page.locator('#model-button').click();
  const menu = page.locator('#model-menu');
  await menu.waitFor();
  assert.deepEqual(await menu.locator('.agent-model-row').evaluateAll(rows => rows.map(row => [row.dataset.agentRole, row.querySelector('.agent-model-name').innerText.trim()])),
    [['router', '지휘자']], 'The conductor composer offers the Conductor only');
  const row = menu.locator('.agent-model-row[data-agent-role="router"]');
  await row.locator('button[data-field="model"]').click();
  await row.locator('.model-vendor-tab', { hasText: 'OpenAI', exact: true }).click();
  await row.locator('.model-picker-option[data-value="gpt-6-astra"]').click();
  const saved = await page.evaluate(() => window.saved);
  assert.equal(saved.agentModels.router.model, 'gpt-6-astra');
  assert.equal(saved.model, 'claude-opus-5-5', 'The owners\' model the chat keeps is not changed by the Conductor row');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'session.migrate')), [], 'No owner is moved to another provider');
  assert.match(await page.locator('#model-button').textContent(), /지휘자 · .*6-astra/, 'The composer chip names the Conductor model as the Conductor\'s');
  assert.match(await page.locator('#model-button').getAttribute('title'), /담당자는 각자 자기 모델을 유지/);
  // The note is a ? tip on the Conductor row (Human 2026-12-03, message d9579d68), not a sentence under the rows.
  const conductorTip = row.locator('.agent-model-name .af-help-tip');
  assert.equal(await conductorTip.locator('.af-help-tip-bubble').textContent(), '지휘자 모델만 정합니다. 담당자는 각자 자기 모델을 유지하며, 담당자 창에서 그 담당자의 모델을 눌러 바꿉니다.');
  assert.equal(await conductorTip.locator('button').getAttribute('aria-label'), '도움말');
  // Keyboard focus opens the tip; focus moved by script after a pointer does not, so arrive with Tab like a keyboard user.
  await conductorTip.locator('button').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await conductorTip.locator('.af-help-tip-bubble').waitFor();
  await page.keyboard.press('Escape');
  await conductorTip.locator('.af-help-tip-bubble').waitFor({ state: 'hidden' });
  assert.equal(await menu.isVisible(), true, 'Escape closes the tip before the menu');
  await page.screenshot({ path: process.env.AF_CONDUCTOR_COMPOSER_SHOT || path.join(artifactDirectory('conductor-composer-models'), 'conductor-composer-models.png') });
  await page.keyboard.press('Escape');

  // A single chat keeps its own model row, and choosing another provider there still moves its session as before.
  await emit({ ...init, panelId: 'single-composer', title: 'Single', conductorChat: false, agentModels: {} });
  if (!await menu.isVisible()) await page.locator('#model-button').click();
  assert.deepEqual(await menu.locator('.agent-model-row').evaluateAll(rows => rows.map(row => row.dataset.agentRole)), ['direct']);
  // The name cell holds the Conductor tip; a Fast cell may hold its own "why no Fast" tip (live audit #20).
  assert.equal(await menu.locator('.agent-model-name .af-help-tip').count(), 0, 'A single chat has no Conductor tip');
  assert.doesNotMatch(await page.locator('#model-button').textContent(), /지휘자/);
  console.log('Conductor composer models: Conductor-only popup, owners unchanged, no provider move, single chat preserved passed.');
}

module.exports = { checkConductorComposerModels };
