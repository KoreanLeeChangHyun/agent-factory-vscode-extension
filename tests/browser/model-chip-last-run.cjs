const assert = require('node:assert/strict');
const { themeShots } = require('./theme-shots.cjs');

// A model chip left on the default names what the session's last answer actually ran with (its run record), with the
// default in its tip (research 2026-12-08 #4); without a record it keeps "default", and a chosen setting wins.
exports.checkModelChipLastRun = async function (page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await settle(); };
  const label = page.locator('#model-label'), button = page.locator('#model-button');
  const capability = { model: true, reasoning: true, taskModes: ['direct', 'orchestrate'] };
  await page.setViewportSize({ width: 800, height: 600 });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false, botsEnabled: false })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'model-chip', role: 'main', agentId: 'main-chip', conversationId: 'chip', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  const defaultText = await label.textContent();
  assert.match(defaultText, /^(Default|기본값) · (Default|기본값)$/, 'No run record yet: the chip keeps the default');
  assert.doesNotMatch(await button.getAttribute('title'), /last run|마지막 실행/);
  await themeShots(page, process.env.AF_MODEL_CHIP_BEFORE_SHOT, ['dark', 'light'], page.locator('.composer-region, #composer').first());

  // Another session's run does not count; this session's latest run does.
  const run = (agentId, runId, model, reasoningEffort) => ({ agentId, runId, request: runId, messageIds: [], status: 'completed', final: true,
    text: 'Done ' + runId, conflicts: [], model, reasoningEffort });
  await emit({ type: 'chat.started', id: 'chip-question', text: 'Check the chip', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-chip-1' } });
  await emit({ type: 'chat.output', output: { id: 'chip-output', producer: 'chip-check', revision: 1, runs: [run('main-chip', 'run-chip-1', 'claude-opus-5-5', 'high'), run('helper-other', 'run-other', 'gpt-6-luna', 'low')] } });
  await emit({ type: 'run.state', running: false });
  await page.waitForFunction(() => document.getElementById('model-label').textContent !== '' && !/^(Default|기본값) ·/.test(document.getElementById('model-label').textContent));
  const shown = await label.textContent();
  assert.match(shown, /opus/i, shown);
  assert.match(shown, /· (High|high|높음)/, shown);
  assert.match(await button.getAttribute('title'), /run-chip-1/, 'The tip says it is the default and which run it came from');
  await themeShots(page, process.env.AF_MODEL_CHIP_AFTER_SHOT, ['dark', 'light'], page.locator('.composer-region, #composer').first());

  // A chosen model is shown as chosen, with no last-run note.
  await emit({ type: 'models.list', models: ['gpt-5.6-sol', 'claude-opus-5-5'] });
  await button.click();
  const main = page.locator('#model-menu .agent-model-row[data-agent-role="direct"]');
  await main.locator('button[data-field="model"]').click();
  await main.locator('.model-picker-option[data-value="gpt-5.6-sol"]').click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => /^gpt-5\.6-sol · /.test(document.getElementById('model-label').textContent));
};
