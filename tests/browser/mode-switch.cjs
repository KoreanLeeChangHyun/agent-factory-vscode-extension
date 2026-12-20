const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');

// The Conductor/Performer button and the separate conductor and performer settings (Human request 2026-10-18,
// message 50aa05d8). Performer mode runs with its own direct settings, apart from the Conductor's and from every
// delegated profile; the composer edits only the current mode's settings (Human request 2026-10-19, message 82b9a0a9).
// The floating companion is the top layer and may cover composer menus by design (companion.cjs), so these
// composer checks run with the companion off.
async function checkModeSwitch(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('mode-switch', process.env.AF_MODE_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const messages = type => page.evaluate(type => window.sentMessages.filter(m => m.type === type), type);
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['orchestrate', 'work', 'work-verification'] };
  const initialize = (extra = {}) => emit({ type: 'host.initialize', panelId: 'mode-switch', role: 'main', locale: 'ko', runtimeAvailable: true, running: false,
    statusItems: [], queueCount: 0, model: 'gpt-6-astra', reasoning: 'medium', botsEnabled: false,
    agentModels: { direct: { model: 'gpt-6.1-sol', reasoningEffort: 'high', fast: false }, work: { model: 'gpt-6-luna', reasoningEffort: 'xhigh' },
      workLight: { model: 'gpt-6-luna', reasoningEffort: 'high' }, verification: { model: 'claude-opus-5-5', reasoningEffort: 'high' } },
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
  assert.deepEqual(await shown(), ['단독자'], 'A click switches the shown mode');
  assert.match(await button.getAttribute('title'), /단독자 설정으로 직접 작업/);
  assert.match(await page.locator('#model-label').textContent(), /gpt-6\.1-sol · 높음/, 'Performer mode shows the direct settings, not the Expert');
  await shot('composer-performer.png');
  await page.locator('#prompt').fill('수행자 모드 확인');
  await page.locator('#prompt').press('Enter');
  const sentMessage = (await messages('chat.send')).at(-1);
  const sent = sentMessage.execution;
  assert.deepEqual([sent.taskMode, sent.model, sent.reasoningEffort, sent.fast], ['direct', 'gpt-6.1-sol', 'high', false], 'A performer-mode message runs with the direct settings');
  assert.equal(sent.agentModels.direct, undefined, 'The direct settings are never sent as a delegated profile');
  assert.deepEqual([sent.agentModels.work.model, sent.agentModels.work.reasoningEffort], ['gpt-6-luna', 'xhigh'], 'The Expert keeps its own settings');


  // Restoring old assignment observations must not put task allocation back into a direct-session turn.
  await emit({ type: 'chat.started', id: 'performer-history', text: '수행자 세션', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'performer-history-run' } });
  await emit({ type: 'chat.started', id: 'conductor-history', text: '지휘자 요청', attachments: [], submission: { taskMode: 'orchestrate', businessMode: 'normal', runId: 'conductor-history-run' } });
  for (const id of ['performer-history', 'conductor-history']) await emit({ type: 'chat.route', route: {
    messageId: id, producer: 'old-host', revision: 1, observedAt: '2026-10-18T15:00:00Z', status: 'completed', agentId: 'main-old-c1'
  } });
  assert.equal(await page.locator('[data-id="performer-history"] .message-assignment').count(), 0);
  assert.equal(await page.locator('[data-id="conductor-history"] .message-assignment').count(), 1, 'conductor history keeps its assignment evidence');
  await emit({ type: 'run.state', running: true });
  assert.equal(await page.locator('#continue-current-button').count(), 0, 'the continue-current toggle no longer exists');
  // Follow-ups while running are ordinary sends: a performer-mode one continues the running session, a conductor-mode one is independent.
  const followUp = async text => { await page.locator('#prompt').fill(text); await page.locator('#prompt').press('Enter'); return (await messages('chat.send')).at(-1).execution.conversationTarget; };
  assert.equal(await followUp('수행자 후속 지시'), 'current');
  await page.locator('#orchestrate-mode-button').click();
  assert.equal(await followUp('지휘자 후속 질문'), 'new');
  if (process.env.AF_TOGGLE_ARTIFACT_DIR) { await page.locator('#prompt').fill('후속 지시'); await page.locator('.composer-region').screenshot({ path: require('node:path').join(process.env.AF_TOGGLE_ARTIFACT_DIR, 'continue-toggle-removed.png') }); }
  await page.locator('#orchestrate-mode-button').click();
  // The one-second elapsed tick rewrites only the label text, so the item's icon stays.
  await page.waitForFunction(() => /경과 [1-9]/.test(document.querySelector('#status-bar [data-item-id="elapsed"]')?.textContent || ''));
  assert.equal(await page.locator('#status-bar [data-item-id="elapsed"] > svg.status-icon').count(), 1, 'The elapsed tick keeps the status icon');
  await emit({ type: 'run.state', running: false });

  await button.click();
  await page.locator('#model-button').click();
  // Each side is its own titled section with a one-line role note; no column header row (message 73112043).
  const groups = await page.locator('#model-menu .agent-role-section').evaluateAll(nodes => nodes.map(node =>
    [node.dataset.group, node.querySelector('.agent-role-group > span').textContent, node.querySelectorAll('.agent-model-row').length]));
  // One list without group headings (Human 2026-11-09, message c84f435c: "구분자를 없애자").
  assert.deepEqual(groups, []);
  assert.equal(await page.locator('#model-menu .agent-settings-columns').count(), 0);
  const fastLabels = await page.locator('#model-menu .agent-fast-toggle > span').allTextContents();
  assert.ok(fastLabels.length > 0 && fastLabels.every(text => text === '빠른 모드'), 'every Fast switch names itself: ' + fastLabels);
  const order = await page.locator('#model-menu').evaluate(menu => [...menu.querySelectorAll('.agent-role-group, .agent-model-row')].map(node => node.dataset.group ? '#' + node.dataset.group : node.dataset.agentRole));
  assert.deepEqual(order, ['router', 'main', 'explore', 'workLight', 'work', 'scribe', 'designer', 'verification']);
  assert.equal(await page.locator('#model-menu [data-agent-role="direct"]').count(), 0, 'The Conductor menu excludes the Soloist');
  const rowValues = role => page.locator('#model-menu [data-agent-role="' + role + '"]').evaluate(row => [
    row.querySelector('[data-field="model"]')?.value, row.querySelector('[data-field="reasoningEffort"]')?.getAttribute('aria-valuetext'),
    row.querySelector('[data-field="fast"]')?.getAttribute('aria-pressed')]);
  assert.deepEqual(await rowValues('main'), ['gpt-6-astra', '보통', 'false'], 'The settings show the Conductor row as saved');
  await page.locator('#model-menu').screenshot({ path: path.join(artifactDir, 'settings-groups.png') });
  // Every effort label, "매우 높음" included, stays on one line, so every row keeps one height (Human report 2026-10-21,
  // message 964b3a83).
  const rowsLayout = await page.locator('#model-menu .agent-model-row').evaluateAll(rows => rows.map(row => {
    const value = row.querySelector('.agent-reasoning-value');
    return { group: row.closest('.agent-role-section')?.dataset.group, role: row.dataset.agentRole, height: Math.round(row.getBoundingClientRect().height),
      text: value?.textContent, clipped: value ? value.scrollWidth > value.clientWidth + 1 : false };
  }));
  assert.ok(rowsLayout.some(row => row.text === '매우 높음'), JSON.stringify(rowsLayout));
  // Performer rows also hold the add-candidate button, so heights are compared within each section.
  assert.equal(new Set(rowsLayout.map(row => row.height)).size, 1, 'Role rows have one height: ' + JSON.stringify(rowsLayout));
  assert.ok(rowsLayout.every(row => !row.clipped), 'no effort label is cut: ' + JSON.stringify(rowsLayout));
  // The Designer makes images, so its picker offers OpenAI and Google models only (Human request 2026-10-21, message
  // c1c85ffb): the Anthropic tab is disabled and no claude-* model is listed.
  assert.equal(await page.locator('#model-menu [data-agent-role="designer"] .agent-model-name').textContent(), '보조자 · 이미지');
  const designerModel = page.locator('#model-menu [data-agent-role="designer"] [data-field="model"]');
  await designerModel.click();
  const designerPicker = page.locator('#model-menu [data-agent-role="designer"] .model-picker-popup');
  assert.equal(await designerPicker.locator('.model-vendor-tab[data-vendor="anthropic"]').isDisabled(), true, 'no Anthropic models for the Designer');
  const designerOptions = await designerPicker.locator('.model-picker-option').evaluateAll(nodes => nodes.map(node => node.dataset.value));
  assert.ok(designerOptions.length > 0 && designerOptions.every(model => !model.startsWith('claude-')), 'Designer options: ' + designerOptions);
  await page.locator('#model-menu').screenshot({ path: path.join(artifactDir, 'settings-designer-picker.png') });
  await page.keyboard.press('Escape');
  await page.locator('#model-button').click();
  await button.click();
  await page.locator('#model-button').click();
  assert.deepEqual(await page.locator('#model-menu .agent-model-row').evaluateAll(rows => rows.map(row => row.dataset.agentRole)), ['direct']);
  assert.equal(await page.locator('#model-menu [data-agent-role="direct"] .agent-model-name').textContent(), '단독자');
  assert.deepEqual(await rowValues('direct'), ['gpt-6.1-sol', '높음', 'false'], 'The settings show the direct row as saved');
  // Editing the direct row changes the direct settings only; the composer label follows the current (performer) mode.
  await page.locator('#model-menu [data-agent-role="direct"] [data-field="fast"]').click();
  let saved = (await messages('composer.settings')).at(-1);
  assert.deepEqual([saved.agentModels.direct.model, saved.agentModels.direct.fast, saved.agentFastModes.direct['gpt-6.1-sol'], saved.fastMode],
    ['gpt-6.1-sol', true, true, false], 'Fast of the direct row is saved to the direct settings only');
  const directEffort = page.locator('#model-menu [data-agent-role="direct"] input[data-field="reasoningEffort"]');
  await directEffort.evaluate(input => { input.value = String(Number(input.value) - 1); input.dispatchEvent(new Event('change', { bubbles: true })); });
  saved = (await messages('composer.settings')).at(-1);
  assert.deepEqual([saved.agentModels.direct.reasoningEffort, saved.reasoning, saved.model, saved.fastMode], ['medium', 'medium', 'gpt-6-astra', false], 'The Conductor keeps its settings');
  assert.equal(await page.locator('#model-menu [data-agent-role="main"]').count(), 0, 'The Soloist menu excludes the Conductor');
  assert.deepEqual(await rowValues('direct'), ['gpt-6.1-sol', '보통', 'true']);
  await page.locator('#model-menu').screenshot({ path: path.join(artifactDir, 'settings-direct-edited.png') });
  assert.match(await page.locator('#model-label').textContent(), /gpt-6\.1-sol · 보통/);
  await page.keyboard.press('Escape');
  await page.locator('#prompt').fill('수행자 설정 변경 후');
  await page.locator('#prompt').press('Enter');
  const changed = (await messages('chat.send')).at(-1).execution;
  assert.deepEqual([changed.model, changed.reasoningEffort, changed.fast], ['gpt-6.1-sol', 'medium', true], 'The next message takes the changed direct settings');
  assert.deepEqual(await page.evaluate(id => { const execution = window.sentMessages.find(m => m.type === 'chat.send' && m.id === id).execution;
    return [execution.model, execution.reasoningEffort, execution.fast]; }, sentMessage.id), ['gpt-6.1-sol', 'high', false], 'The earlier request keeps its captured settings');

  await button.click();
  assert.equal(await button.getAttribute('data-mode'), 'conductor');
  await page.locator('#prompt').fill('지휘자 모드 확인');
  await page.locator('#prompt').press('Enter');
  const conducted = (await messages('chat.send')).at(-1).execution;
  assert.deepEqual([conducted.taskMode, conducted.model, conducted.reasoningEffort, conducted.fast], ['orchestrate', 'gpt-6-astra', 'medium', false], 'Conductor mode keeps the Conductor settings');
  assert.match(await page.locator('#model-label').textContent(), /gpt-6-astra · 보통/, 'Switching back shows the Conductor settings');
  await shot('composer-conductor-after.png');
  await button.click();
  assert.match(await page.locator('#model-label').textContent(), /gpt-6\.1-sol · 보통/, 'Switching to performer mode again shows the saved direct settings');
  await button.click();

  await checkSoloistProviders(page);
}

async function checkSoloistProviders(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('soloist-providers');
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = async data => { await page.evaluate(data => window.postMessage(data, '*'), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const messages = type => page.evaluate(type => window.sentMessages.filter(m => m.type === type), type);
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct', 'orchestrate'] };
  const initialize = extra => emit({ type: 'host.initialize', panelId: 'soloist-providers', role: 'main', locale: 'ko', runtimeAvailable: true, running: false,
    statusItems: [], queueCount: 0, reasoning: 'medium', fastMode: false, botsEnabled: false,
    agentModels: { direct: { model: 'gpt-6.1-sol', reasoningEffort: 'high', fast: false } }, ...extra });
  await page.setViewportSize({ width: 795, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  const button = page.locator('#orchestrate-mode-button');
  // Soloist models are independent both before binding and in an existing provider's conversation.
  for (const provider of [undefined, 'codex', 'claude']) {
    const mainModel = provider === 'claude' ? 'claude-opus-5-5' : 'gpt-6-astra';
    await initialize({ resetConversation: true, model: mainModel, agentSettingsScope: 'chat',
      capabilities: { submit: capability, send: { ...capability, fast: provider !== 'claude', sessionProvider: provider } } });
    if (provider) await emit({ type: 'session.bound', agentId: 'mode-bound-' + provider });
    await emit({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6.1-sol', 'claude-opus-5-5', 'gemini-3.8-flash'] });
    if (await button.getAttribute('data-mode') !== 'performer') await button.click();
    for (const [vendor, model] of [['anthropic', 'claude-opus-5-5'], ['google', 'gemini-3.8-flash'], ['openai', 'gpt-6.1-sol']]) {
      if (!await page.locator('#model-menu').isVisible()) await page.locator('#model-button').click();
      assert.equal(await page.locator('#agent-preset-picker').isVisible(), false, 'Soloist settings have no set picker');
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
      assert.equal(edited.model, mainModel, 'Selecting a Soloist model preserves the Conductor model');
      assert.ok((await page.locator('#model-label').textContent()).includes(model));
      assert.match(await button.getAttribute('title'), /단독자 설정으로 직접 작업/);
      await page.keyboard.press('Escape');
      await page.locator('#prompt').fill('단독자 공급자 선택 ' + model);
      const summary = await page.locator('#send-button').getAttribute('data-capture-summary');
      assert.equal(summary.includes('Fast 켜짐'), vendor === 'openai', 'The send preview uses the selected provider capabilities');
      await page.locator('#prompt').press('Enter');
      const execution = (await messages('chat.send')).at(-1).execution;
      assert.deepEqual([execution.taskMode, execution.model, execution.reasoningEffort, execution.fast], ['direct', model, 'high', vendor === 'openai']);
      await button.click();
      assert.ok((await page.locator('#model-label').textContent()).includes(mainModel));
      await button.click();
    }
  }

  // A restored Soloist chat can edit a previously applied set without a now-hidden unlock step.
  await initialize({ conductorChat: false, model: 'gpt-6-astra', agentSettingsScope: 'global', agentSettingsSet: 'Codex',
    capabilities: { submit: capability, send: capability } });
  await page.locator('#model-button').click();
  const row = page.locator('#model-menu [data-agent-role="direct"]');
  assert.equal(await page.locator('#agent-preset-picker').isVisible(), false);
  assert.equal(await row.locator('[data-field="model"]').isEnabled(), true, 'A saved set does not lock the Soloist model');
  const effort = row.locator('[data-field="reasoningEffort"]');
  await effort.focus();
  await effort.press('ArrowLeft');
  const saved = (await messages('composer.settings')).at(-1);
  assert.deepEqual([saved.agentSettingsScope, saved.agentSettingsSet, saved.agentModels.direct.reasoningEffort], ['chat', 'Chat', 'medium']);
  assert.equal(saved.model, 'gpt-6-astra', 'Editing the Soloist preserves other model settings');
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
  const button = page.locator('#orchestrate-mode-button');
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  await emit({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6.1-sol'] });
  // Explicit project chat identities override cached per-chat mode and remove the old role switch.
  for (const conductorChat of [false, true, false]) {
    await initialize({ conductorChat });
    assert.equal(await button.isVisible(), false, 'Role changes use the project toggle');
    const expectedMode = 'performer'; // Owner sessions execute directly; the conductor distributes messages.
    assert.equal(await button.getAttribute('data-mode'), expectedMode);
    await button.evaluate(element => element.click());
    assert.equal(await button.getAttribute('data-mode'), expectedMode, 'A hidden legacy control cannot change chat identity');
    await page.locator('#prompt').fill(conductorChat ? '지휘자 채팅 확인' : '단독자 채팅 확인');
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
      // A conductor chat chooses the Conductor only; owners keep their own models (Human 2026-11-30).
      assert.deepEqual(await menu.locator('.agent-model-row').evaluateAll(rows => rows.map(row => row.dataset.agentRole)), conductorChat
        ? ['router'] : ['direct']);
      assert.equal(await menu.locator('[data-agent-role="' + (conductorChat ? 'router' : 'direct') + '"]').getAttribute('aria-label'), conductorChat ? '지휘자' : '단독자');
      await page.screenshot({ path: path.join(artifactDir, (conductorChat ? 'conductor' : 'soloist') + '-' + width + '.png') });
      await page.locator('#model-button').click();
      assert.equal(await menu.isVisible(), false, 'The same button closes the popup');
      assert.equal(await page.locator('#model-button').getAttribute('aria-expanded'), 'false');
    }
  }
  await page.locator('#model-button').click();
  for (const conductorChat of [true, false]) {
    await initialize({ conductorChat });
    assert.deepEqual(await page.locator('#model-menu .agent-model-row').evaluateAll(rows => rows.map(row => row.dataset.agentRole)), conductorChat
      ? ['router'] : ['direct'],
    'An open menu follows the restored chat identity');
  }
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
module.exports = { checkModeSwitch, checkProjectChatKinds, checkSoloistProviders };
