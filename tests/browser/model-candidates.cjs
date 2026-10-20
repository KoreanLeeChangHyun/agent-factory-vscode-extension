const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');

// A delegated role registers several model candidates, each with its own effort and Fast; Main chooses among them per
// task unless the role is fixed (Human request 2026-10-19, message a21da853).
async function checkModelCandidates(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('model-candidates', process.env.AF_MODEL_CANDIDATES_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const log = [];
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const messages = type => page.evaluate(type => window.sentMessages.filter(m => m.type === type), type);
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
  const footer = role => menu.locator(`.agent-candidate-footer[data-agent-role="${role}"]`);
  const addButton = role => menu.locator(`.agent-candidate-add[data-agent-role="${role}"]`);
  const candidate = (role, index) => menu.locator(`.agent-model-candidate[data-agent-role="${role}"][data-candidate="${index}"]`);
  const choose = async (row, value) => {
    await row.locator('button[data-field="model"]').click();
    // The picker opens on one vendor's tab; switch to the model's vendor first.
    await row.locator(`.model-vendor-tab[data-vendor="${value.startsWith('claude-') ? 'anthropic' : 'openai'}"]`).click();
    await row.locator(`.model-picker-option[data-value="${value}"]`).click();
  };
  const saved = async () => (await messages('composer.settings')).at(-1)?.agentModels?.work;
  const shot = name => menu.screenshot({ path: path.join(artifactDir, name) });

  // Empty candidate: added, then removed without a model, never saved.
  await open();
  const before = (await messages('composer.settings')).length;
  await addButton('work').click();
  assert.equal(await candidate('work', 1).count(), 1, 'an empty candidate row opens');
  assert.equal(await addButton('work').isDisabled(), true, 'one empty row at a time');
  assert.equal((await messages('composer.settings')).length, before, 'an empty candidate is not saved');
  await candidate('work', 1).locator('.agent-candidate-remove').click();
  assert.equal(await candidate('work', 1).count(), 0);
  log.push({ step: 'empty candidate added and removed without saving' });

  // Two more candidates, each with its own effort and Fast.
  await addButton('work').click();
  await choose(candidate('work', 1), 'gpt-6.1-sol');
  // Move the candidate's own effort slider to the step shown as 낮음 (low).
  await candidate('work', 1).locator('input[data-field="reasoningEffort"]').evaluate(input => {
    for (let step = 0; step <= Number(input.max); step++) {
      input.value = String(step);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (input.getAttribute('aria-valuetext') === '낮음') break;
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await candidate('work', 1).locator('[data-field="fast"]').click();
  await addButton('work').click();
  await choose(candidate('work', 2), 'claude-opus-5-5');
  let work = await saved();
  assert.deepEqual(work.candidates.map(item => item.model), ['gpt-6-astra', 'gpt-6.1-sol', 'claude-opus-5-5']);
  assert.deepEqual([work.candidates[1].reasoningEffort, work.candidates[1].fast], ['low', true], 'the second candidate keeps its own effort and Fast');
  assert.equal(work.candidates[0].reasoningEffort, 'high', 'the role row is the first candidate with its own effort');
  assert.equal(work.selection, 'conductor');
  assert.equal(await candidate('work', 2).locator('[data-field="fast"]').count(), 0, 'Fast is offered only for a model that supports it');
  log.push({ step: 'two candidates added', work });
  await shot('candidates-dark-795.png');
  // Duplicate models are not registered twice.
  await choose(candidate('work', 2), 'gpt-6.1-sol');
  assert.equal((await saved()).candidates[2].model, 'claude-opus-5-5', 'a model already registered is not added again');

  // Fixed selection keeps the role's own model; back to the conductor's choice.
  await footer('work').locator('select[data-field="selection"]').selectOption('fixed');
  assert.equal((await saved()).selection, 'fixed');
  await footer('work').locator('select[data-field="selection"]').selectOption('conductor');
  // Delete one candidate; the other keeps its settings.
  await candidate('work', 2).locator('.agent-candidate-remove').click();
  work = await saved();
  assert.deepEqual(work.candidates.map(item => item.model), ['gpt-6-astra', 'gpt-6.1-sol']);
  assert.deepEqual([work.candidates[1].reasoningEffort, work.candidates[1].fast], ['low', true]);
  log.push({ step: 'selection toggled and a candidate removed', work });

  // Reopen, then restart from the saved state: the candidates come back as saved.
  await close();
  await open();
  assert.deepEqual(await menu.locator('.agent-model-candidate[data-agent-role="work"] button[data-field="model"]').evaluateAll(nodes => nodes.map(node => node.value)), ['gpt-6.1-sol']);
  await close();
  await initialize(JSON.parse(JSON.stringify((await messages('composer.settings')).at(-1).agentModels)));
  await open();
  assert.deepEqual(await menu.locator('.agent-model-candidate[data-agent-role="work"] button[data-field="model"]').evaluateAll(nodes => nodes.map(node => node.value)), ['gpt-6.1-sol']);
  assert.equal(await candidate('work', 1).locator('[data-field="fast"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await candidate('work', 1).locator('input[data-field="reasoningEffort"]').getAttribute('aria-valuetext'), '낮음');
  log.push({ step: 'restored after reopen and restart' });
  await close();

  // A sent message carries the candidates and the choice to the host (captured at send).
  await page.locator('#prompt').fill('설정 화면 정리');
  await page.locator('#prompt').press('Enter');
  const execution = (await messages('chat.send')).at(-1).execution;
  assert.equal(execution.agentModels.work.selection, 'conductor');
  assert.deepEqual(execution.agentModels.work.candidates, [{ model: 'gpt-6-astra', reasoningEffort: 'high', fast: false }, { model: 'gpt-6.1-sol', reasoningEffort: 'low', fast: true }]);
  assert.equal(execution.agentModels.verification.candidates, undefined, 'a role without candidates is sent as before');
  fs.writeFileSync(path.join(artifactDir, 'sent-execution.json'), JSON.stringify(execution, null, 2));
  log.push({ step: 'sent', agentModels: execution.agentModels });

  // An unavailable candidate (not in the model list) is marked, not dropped.
  await initialize({ work: { model: 'gpt-6-astra', reasoningEffort: 'high', selection: 'conductor', candidates: [
    { model: 'gpt-6-astra', reasoningEffort: 'high' }, { model: 'gpt-retired-model', reasoningEffort: 'medium' }] } });
  await emit({ type: 'models.list', models });
  await open();
  assert.equal(await candidate('work', 1).getAttribute('data-unavailable'), 'true');
  assert.equal(await candidate('work', 1).locator('.agent-candidate-unavailable').count(), 1);
  await shot('candidate-unavailable-dark-795.png');
  await close();
  await initialize(JSON.parse(fs.readFileSync(path.join(artifactDir, 'sent-execution.json'), 'utf8')).agentModels);
  await emit({ type: 'models.list', models });

  // Light theme and a narrow window.
  for (const [theme, width] of [['vscode-light', 795], ['vscode-dark', 320], ['vscode-light', 320]]) {
    // The fixture mimics the host theme with its CSS variables (the light palette of loading-states.cjs).
    await page.evaluate(value => {
      const light = { '--vscode-foreground': '#3b3b3b', '--vscode-descriptionForeground': '#717171', '--vscode-editor-background': '#ffffff',
        '--vscode-editorWidget-background': '#f8f8f8', '--vscode-panel-border': '#e5e5e5', '--vscode-focusBorder': '#005fb8',
        '--vscode-input-background': '#ffffff', '--vscode-input-foreground': '#3b3b3b', '--vscode-dropdown-background': '#ffffff',
        '--vscode-dropdown-foreground': '#3b3b3b', '--vscode-sideBar-background': '#f8f8f8', '--vscode-list-hoverBackground': '#f2f2f2',
        '--vscode-textLink-foreground': '#005fb8' };
      for (const [name, color] of Object.entries(light)) {
        if (value === 'vscode-light') document.documentElement.style.setProperty(name, color);
        else document.documentElement.style.removeProperty(name);
      }
      document.body.className = value;
    }, theme);
    await page.setViewportSize({ width, height: 900 });
    await open();
    const fit = await menu.evaluate(element => element.scrollWidth <= element.clientWidth + 1);
    assert.ok(fit, `the candidates fit at ${width}px`);
    await menu.locator('.agent-candidate-footer[data-agent-role="work"]').scrollIntoViewIfNeeded();
    assert.equal(await addButton('work').evaluate(element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.right <= element.closest('#model-menu').getBoundingClientRect().right + 1; }), true, 'the add button stays inside');
    await shot(`candidates-${theme.replace('vscode-', '')}-${width}.png`);
    await close();
  }
  await page.evaluate(() => {
    for (const name of [...document.documentElement.style].filter(property => property.startsWith('--vscode-'))) document.documentElement.style.removeProperty(name);
    document.body.className = 'vscode-dark';
  });
  await page.setViewportSize({ width: 795, height: 900 });
  fs.writeFileSync(path.join(artifactDir, 'model-candidates.json'), JSON.stringify(log, null, 2));
}
module.exports = { checkModelCandidates };
