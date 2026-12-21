const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');

// The model menu fits its role rows and no longer exposes candidate selection.
async function checkModelCandidates(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('model-candidates', process.env.AF_MODEL_CANDIDATES_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const log = [];
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'orchestrate', 'work'] };
  const models = ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna', 'claude-opus-5-5', 'claude-sonnet-5-5'];
  const initialize = agentModels => emit({ type: 'host.initialize', panelId: 'model-candidates', role: 'main', locale: 'ko', title: 'Main',
    runtimeAvailable: true, running: false, statusItems: [], queueCount: 0, model: 'gpt-6-astra', reasoning: 'medium',
    agentModels, capabilities: { submit: capability, send: capability } });
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  await page.setViewportSize({ width: 795, height: 900 });
  await initialize({ work: { model: 'gpt-6-astra', reasoningEffort: 'high' }, verification: { model: 'claude-opus-5-5', reasoningEffort: 'high' } });
  await emit({ type: 'models.list', models });
  await emit({ type: 'bots.updated', enabled: false });
  const menu = page.locator('#model-menu');
  const open = async () => { if (await menu.isHidden()) await page.locator('#model-button').click(); };
  const close = () => page.keyboard.press('Escape');
  await open();
  assert.equal(await menu.locator('.agent-candidate-add, .agent-model-candidate, .agent-candidate-footer').count(), 0);
  const workRow = menu.locator('.agent-model-row[data-agent-role="direct"]'); // the owner's own row; helper rows live in the settings
  assert.equal(await workRow.locator('button[data-field="model"]').count(), 1);
  await close();
  // Previously saved candidates must not recreate the removed controls.
  await initialize({work: {model: 'gpt-6-astra', reasoningEffort: 'high', candidates: [
    {model: 'gpt-6-astra'}, {model: 'gpt-6.1-sol'}], selection: 'conductor'}});
  for (const size of [{width:795,height:900}, {width:320,height:540}]) {
    await page.setViewportSize(size);
    await open();
    assert.equal(await menu.locator('.agent-candidate-add, .agent-model-candidate, .agent-candidate-footer').count(), 0);
    const layout = await menu.evaluate(element => {
      const box = element.getBoundingClientRect();
      const rows = [...element.querySelectorAll('.agent-model-row')];
      return {height:box.height, top:box.top, bottom:box.bottom,
        overflow:element.scrollWidth > element.clientWidth + 1,
        trailing:box.bottom - rows.at(-1).getBoundingClientRect().bottom};
    });
    assert.equal(layout.overflow, false);
    assert.ok(layout.top >= 0 && layout.bottom <= size.height, JSON.stringify(layout));
    if (size.width === 795) assert.ok(layout.trailing < 30, 'menu fits the rows without the former blank area');
    log.push({size, layout});
    await menu.screenshot({path:path.join(artifactDir, `compact-${size.width}.png`)});
    await close();
  }
  fs.writeFileSync(path.join(artifactDir, 'model-candidates.json'), JSON.stringify(log, null, 2));
}
module.exports = { checkModelCandidates };
