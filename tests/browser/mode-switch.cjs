const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');

// An owner chat runs with its own (direct) settings, apart from every delegated helper profile (Human request
// 2026-10-19, message 82b9a0a9); the conductor and its mode button were removed (사용자님 2026-12-20).
// The floating companion is the top layer and may cover composer menus by design (companion.cjs), so these
// composer checks run with the companion off.
async function checkSoloistProviders(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('soloist-providers');
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const messages = type => page.evaluate(type => window.sentMessages.filter(m => m.type === type), type);
  // The plugin moves an owner's conversation to another provider (runs/capabilities.py providerMigration).
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct'], providerMigration: true };
  const initialize = extra => emit({ type: 'host.initialize', panelId: 'soloist-providers', role: 'main', locale: 'ko', runtimeAvailable: true, running: false,
    statusItems: [], queueCount: 0, reasoning: 'medium', fastMode: false, botsEnabled: false,
    agentModels: { direct: { model: 'gpt-6.1-sol', reasoningEffort: 'high', fast: false } }, ...extra });
  await page.setViewportSize({ width: 795, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  // Owner models can be chosen both before binding and in an existing provider's conversation.
  for (const provider of [undefined, 'codex', 'claude']) {
    const mainModel = provider === 'claude' ? 'claude-opus-5-5' : 'gpt-6-astra';
    await initialize({ resetConversation: true, model: mainModel, agentSettingsScope: 'chat',
      capabilities: { submit: capability, send: { ...capability, fast: provider !== 'claude', sessionProvider: provider } } });
    if (provider) await emit({ type: 'session.bound', agentId: 'mode-bound-' + provider });
    await emit({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6.1-sol', 'claude-opus-5-5', 'gemini-3.8-flash'] });
    for (const [vendor, model] of [['anthropic', 'claude-opus-5-5'], ['google', 'gemini-3.8-flash'], ['openai', 'gpt-6.1-sol']]) {
      if (!await page.locator('#model-menu').isVisible()) await page.locator('#model-button').click();
      assert.equal(await page.locator('#agent-preset-picker').isVisible(), false, 'Owner settings have no set picker');
      const row = page.locator('#model-menu [data-agent-role="direct"]');
      await row.locator('[data-field="model"]').click();
      assert.deepEqual(await row.locator('.model-vendor-tab').evaluateAll(tabs => tabs.map(tab => tab.disabled)), [false, false, false], 'All offered providers remain selectable: ' + provider);
      await row.locator('.model-vendor-tab[data-vendor="' + vendor + '"]').click();
      if (provider === 'codex') await page.screenshot({ path: path.join(artifactDir, 'soloist-picker-' + vendor + '.png') });
      await row.locator('.model-picker-option[data-value="' + model + '"]').click();
      const fast = row.locator('[data-field="fast"]');
      if (vendor === 'openai' && await fast.getAttribute('aria-pressed') !== 'true') await fast.click();
      const edited = (await messages('composer.settings')).at(-1);
      assert.equal(edited.agentModels.direct.model, model);
      assert.equal(edited.model, mainModel, 'Selecting the owner row keeps the chat\'s stored model field');
      assert.ok((await page.locator('#model-label').textContent()).includes(model));
      await page.keyboard.press('Escape');
      await page.locator('#prompt').fill('단독자 공급자 선택 ' + model);
      const summary = await page.locator('#send-button').getAttribute('data-capture-summary');
      assert.equal(summary.includes('Fast 켜짐'), vendor === 'openai', 'The send preview uses the selected provider capabilities');
      await page.locator('#prompt').press('Enter');
      const execution = (await messages('chat.send')).at(-1).execution;
      assert.deepEqual([execution.taskMode, execution.model, execution.reasoningEffort, execution.fast], ['direct', model, 'high', vendor === 'openai']);
    }
  }

  // A restored owner chat can edit a previously applied set without a now-hidden unlock step.
  await initialize({ model: 'gpt-6-astra', agentSettingsScope: 'global', agentSettingsSet: 'Codex',
    capabilities: { submit: capability, send: capability } });
  await page.locator('#model-button').click();
  const row = page.locator('#model-menu [data-agent-role="direct"]');
  assert.equal(await page.locator('#agent-preset-picker').isVisible(), false);
  assert.equal(await row.locator('[data-field="model"]').isEnabled(), true, 'A saved set does not lock the owner model');
  const effort = row.locator('[data-field="reasoningEffort"]');
  await effort.focus();
  await effort.press('ArrowLeft');
  const saved = (await messages('composer.settings')).at(-1);
  assert.deepEqual([saved.agentSettingsScope, saved.agentSettingsSet, saved.agentModels.direct.reasoningEffort], ['chat', 'Chat', 'medium']);
  assert.equal(saved.model, 'gpt-6-astra', 'Editing the owner row preserves other model settings');
  await page.keyboard.press('Escape');
  await page.locator('#model-button').click();
  assert.equal(await effort.getAttribute('aria-valuetext'), '보통', 'Reopening keeps the edited effort');
  assert.equal(await page.locator('#agent-preset-picker').isVisible(), false);
  await page.locator('#model-menu').screenshot({ path: path.join(artifactDir, 'soloist-restored-set.png') });
  await page.keyboard.press('Escape');
}

async function checkProjectChatKinds(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('project-chat-kinds');
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const messages = type => page.evaluate(type => window.sentMessages.filter(m => m.type === type), type);
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['orchestrate', 'work'] };
  const initialize = extra => emit({ type: 'host.initialize', panelId: 'project-chat-kind', title: 'Chat', role: 'main', locale: 'ko',
    runtimeAvailable: true, running: false, statusItems: [], queueCount: 0, model: 'gpt-6-astra', reasoning: 'medium',
    agentModels: { direct: { model: 'gpt-6.1-sol', reasoningEffort: 'high' } }, capabilities: { submit: capability, send: capability }, ...extra });
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  await emit({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6.1-sol'] });
  // Every project chat is an owner chat that works directly; there is no mode switch.
  {
    await initialize({});
    assert.equal(await page.locator('#orchestrate-mode-button').count(), 0, 'The removed mode switch is not rendered');
    await page.locator('#prompt').fill('담당자 채팅 확인');
    await page.locator('#prompt').press('Enter');
    assert.equal((await messages('chat.send')).at(-1).execution.taskMode, 'direct');
    for (const [width, height] of [[795, 900], [465, 556], [721, 402], [320, 640]]) {
      await page.setViewportSize({ width, height });
      await page.locator('#model-button').click();
      const menu = page.locator('#model-menu');
      const layout = await menu.evaluate(element => {
        const popup = element.getBoundingClientRect(), trigger = document.getElementById('model-button').getBoundingClientRect();
        return { top: popup.top, bottom: popup.bottom, left: popup.left, right: popup.right, triggerTop: trigger.top,
          triggerVisible: Boolean(document.elementFromPoint(trigger.x + trigger.width / 2, trigger.y + trigger.height / 2)?.closest('#model-button')) };
      });
      assert.ok(layout.bottom <= layout.triggerTop - 7 && layout.top >= 11, 'The popup opens above the trigger: ' + JSON.stringify(layout));
      const composer = await page.locator('.composer').boundingBox();
      assert.ok(Math.abs(layout.left - composer.x) <= 1 && Math.abs(layout.right - composer.x - composer.width) <= 1 && layout.triggerVisible, 'The popup follows composer edges and leaves its trigger reachable: ' + JSON.stringify(layout));
      // An owner chat sets its own model only; helpers follow the settings.
      assert.deepEqual(await menu.locator('.agent-model-row').evaluateAll(rows => rows.map(row => row.dataset.agentRole)), ['direct']);
      assert.equal(await menu.locator('[data-agent-role="direct"]').getAttribute('aria-label'), '담당자');
      await page.screenshot({ path: path.join(artifactDir, 'owner-' + width + '.png') });
      await page.locator('#model-button').click();
      assert.equal(await menu.isVisible(), false, 'The same button closes the popup');
      assert.equal(await page.locator('#model-button').getAttribute('aria-expanded'), 'false');
    }
  }
  await page.locator('#model-button').click();
  await initialize({});
  assert.deepEqual(await page.locator('#model-menu .agent-model-row').evaluateAll(rows => rows.map(row => row.dataset.agentRole)), ['direct'],
    'An open menu keeps the owner row after a restore');
  await page.setViewportSize({ width: 465, height: 556 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The popup sits above the composer actions, or above a visible run status line so that state stays readable.
  const moved = await page.locator('#model-menu').boundingBox(), anchor = await page.evaluate(() => Math.min(
    document.querySelector('.composer-actions').getBoundingClientRect().top,
    ...['agent-progress', 'input-feedback'].map(id => document.getElementById(id)).filter(line => line && !line.hidden && line.getClientRects().length).map(line => line.getBoundingClientRect().top)));
  assert.ok(Math.abs(moved.y + moved.height - anchor + 8) < 1, 'An open popup stays anchored after resizing: ' + JSON.stringify({ moved, anchor }));
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#model-menu').isVisible(), false);
  assert.equal(await page.locator('#model-button').evaluate(element => element === document.activeElement), true, 'Escape restores focus to the trigger');
}
module.exports = { checkProjectChatKinds, checkSoloistProviders };
