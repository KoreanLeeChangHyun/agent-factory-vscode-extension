const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');

// The Conductor/Performer button and the separate conductor and performer settings (Human request 2026-10-18,
// message 50aa05d8).
async function checkModeSwitch(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('mode-switch', process.env.AF_MODE_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const messages = type => page.evaluate(type => window.sentMessages.filter(m => m.type === type), type);
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['orchestrate', 'work', 'work-verification'] };
  const initialize = (extra = {}) => emit({ type: 'host.initialize', panelId: 'mode-switch', role: 'main', locale: 'ko', runtimeAvailable: true, running: false,
    statusItems: [], queueCount: 0, model: 'gpt-6-astra', reasoning: 'medium',
    agentModels: { work: { model: 'gpt-6.1-sol', reasoningEffort: 'high' }, workLight: { model: 'gpt-6-luna', reasoningEffort: 'high' }, verification: { model: 'claude-opus-5-5', reasoningEffort: 'high' } },
    capabilities: { submit: capability, send: capability }, ...extra });
  await page.setViewportSize({ width: 795, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  await initialize();
  await emit({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna', 'claude-opus-5-5'] });
  const button = page.locator('#orchestrate-mode-button');
  if (await button.getAttribute('data-mode') !== 'conductor') await button.click();
  // Only the current mode is named (Human request 2026-10-18, message b4f43adb).
  const shown = () => button.locator('.mode-switch-segment').evaluateAll(nodes => nodes.filter(node => node.getClientRects().length).map(node => node.textContent));
  assert.deepEqual(await shown(), ['지휘자']);
  assert.equal(await button.getAttribute('aria-pressed'), null, 'The button names its mode instead of acting as an on/off switch');
  assert.match(await page.locator('#model-label').textContent(), /gpt-6-astra · 보통/);
  const shot = async name => { await page.mouse.move(0, 0); await page.evaluate(() => document.activeElement?.blur()); await page.locator('.composer').screenshot({ path: path.join(artifactDir, name) }); };
  await shot('composer-conductor.png');

  await button.click();
  assert.equal(await button.getAttribute('data-mode'), 'performer');
  assert.deepEqual(await shown(), ['수행자'], 'A click switches the shown mode');
  assert.match(await button.getAttribute('title'), /전문가 설정으로 직접 작업/);
  assert.match(await page.locator('#model-label').textContent(), /gpt-6\.1-sol · 높음/, 'Performer mode shows the Expert settings');
  await shot('composer-performer.png');
  await page.locator('#prompt').fill('수행자 모드 확인');
  await page.locator('#prompt').press('Enter');
  const sent = (await messages('chat.send')).at(-1).execution;
  assert.deepEqual([sent.taskMode, sent.model, sent.reasoningEffort], ['direct', 'gpt-6.1-sol', 'high'], 'A performer-mode message runs with the Expert settings');

  // Restoring old assignment observations must not put task allocation back into a direct-session turn.
  await emit({ type: 'chat.started', id: 'performer-history', text: '수행자 세션', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'performer-history-run' } });
  await emit({ type: 'chat.started', id: 'conductor-history', text: '지휘자 요청', attachments: [], submission: { taskMode: 'orchestrate', businessMode: 'normal', runId: 'conductor-history-run' } });
  for (const id of ['performer-history', 'conductor-history']) await emit({ type: 'chat.route', route: {
    messageId: id, producer: 'old-host', revision: 1, observedAt: '2026-10-18T15:00:00Z', status: 'completed', agentId: 'main-old-c1'
  } });
  assert.equal(await page.locator('[data-id="performer-history"] .message-assignment').count(), 0);
  assert.equal(await page.locator('[data-id="conductor-history"] .message-assignment').count(), 1, 'conductor history keeps its assignment evidence');
  await emit({ type: 'run.state', running: true });
  assert.equal(await page.locator('#continue-current-button').isVisible(), false, 'performer mode has no session distribution choice');
  // The one-second elapsed tick rewrites only the label text, so the item's icon stays.
  await page.waitForFunction(() => /경과 [1-9]/.test(document.querySelector('#status-bar [data-item-id="elapsed"]')?.textContent || ''));
  assert.equal(await page.locator('#status-bar [data-item-id="elapsed"] > svg.status-icon').count(), 1, 'The elapsed tick keeps the status icon');
  await emit({ type: 'run.state', running: false });

  await page.locator('#model-button').click();
  // Each side is its own titled section with a one-line role note; no column header row (message 73112043).
  const groups = await page.locator('#model-menu .agent-role-section').evaluateAll(nodes => nodes.map(node =>
    [node.dataset.group, node.querySelector('.agent-role-group > span').textContent, node.querySelectorAll('.agent-model-row').length]));
  assert.deepEqual(groups, [['conductor', '지휘자', 3], ['performer', '수행자', 6]]);
  assert.equal(await page.locator('#model-menu .agent-settings-columns').count(), 0);
  const fastLabels = await page.locator('#model-menu .agent-fast-toggle > span').allTextContents();
  assert.ok(fastLabels.length > 0 && fastLabels.every(text => text === '빠른 모드'), 'every Fast switch names itself: ' + fastLabels);
  const order = await page.locator('#model-menu').evaluate(menu => [...menu.querySelectorAll('.agent-role-group, .agent-model-row')].map(node => node.dataset.group ? '#' + node.dataset.group : node.dataset.agentRole));
  assert.deepEqual(order, ['#conductor', 'main', 'router', 'editor', '#performer', 'work', 'workLight', 'explore', 'scribe', 'verification', 'resolver']);
  await page.locator('#model-menu').screenshot({ path: path.join(artifactDir, 'settings-groups.png') });
  await page.keyboard.press('Escape');

  await button.click();
  assert.equal(await button.getAttribute('data-mode'), 'conductor');
  await page.locator('#prompt').fill('지휘자 모드 확인');
  await page.locator('#prompt').press('Enter');
  const conducted = (await messages('chat.send')).at(-1).execution;
  assert.deepEqual([conducted.taskMode, conducted.model, conducted.reasoningEffort], ['orchestrate', 'gpt-6-astra', 'medium'], 'Conductor mode keeps the Conductor settings');

  // A chat bound to Codex cannot run a Claude Expert: performer mode then works with the Conductor settings and says so.
  await initialize({ agentModels: { work: { model: 'claude-opus-5-5', reasoningEffort: 'high' } } });
  await emit({ type: 'session.bound', agentId: 'mode-bound' });
  await emit({ type: 'capabilities.updated', capabilities: { submit: capability, send: { ...capability, sessionProvider: 'codex' } } });
  if (await button.getAttribute('data-mode') !== 'performer') await button.click();
  assert.match(await page.locator('#model-label').textContent(), /gpt-6-astra/);
  assert.match(await button.getAttribute('title'), /다른 공급자라 지휘자 설정으로 직접 작업/);
  await button.click();
}
module.exports = { checkModeSwitch };
