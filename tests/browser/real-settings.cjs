const { artifactDirectory } = require('../support/artifact-output.cjs');
const fs = require('node:fs'), path = require('node:path');

// Renders the chat's model settings from a real debug-bridge snapshot (scripts/debug-chat.mjs snapshot --json), so a
// settings change is judged on the Human's actual roles and models rather than fixture values.
async function renderRealSettings(page) {
  const file = process.env.AF_REAL_SNAPSHOT;
  if (!file) throw new Error('Set AF_REAL_SNAPSHOT to a debug-chat snapshot --json output');
  const raw = fs.readFileSync(file, 'utf8');
  const composer = JSON.parse(raw.slice(raw.indexOf('{'))).snapshot.composer;
  const out = artifactDirectory('real-settings', process.env.AF_REAL_ARTIFACT_DIR);
  fs.mkdirSync(out, { recursive: true });
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  await page.evaluate(locale => { document.documentElement.dataset.hostLanguage = locale; }, composer.locale || 'ko');
  await page.setViewportSize({ width: 795, height: 900 });
  await emit({ type: 'host.initialize', panelId: 'real-settings', role: 'main', runtimeAvailable: true, running: false, statusItems: [], queueCount: 0,
    model: composer.model, reasoning: composer.reasoning, fastMode: composer.fastMode, agentModels: composer.agentModels, agentFastModes: composer.agentFastModes,
    capabilities: composer.capabilities, conductorChat: composer.orchestrateMode });
  await emit({ type: 'models.list', models: composer.models });
  await emit({ type: 'session.bound', agentId: 'real-settings' });
  await page.locator('#model-button').click();
  await page.locator('#model-menu').screenshot({ path: path.join(out, 'chat-model-settings.png') });
  await page.screenshot({ path: path.join(out, 'chat-model-settings-full.png') });
  // The same settings in a narrow chat, where each row stacks.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 420, height: 900 });
  await page.locator('#model-button').click();
  await page.locator('#model-menu').screenshot({ path: path.join(out, 'chat-model-settings-420.png') });
  await page.screenshot({ path: path.join(out, 'chat-model-settings-420-full.png') });
  console.log('Rendered the real chat model settings to ' + out);
}
module.exports = { renderRealSettings };
