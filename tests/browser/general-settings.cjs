const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const { revealSetting, settleSettings } = require('./settings-fit.cjs');

async function checkGeneralSettings(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const conversation = await page.locator('.message-user, .message-assistant .markdown-body').allTextContents();
  assert.equal(await page.locator('#status-settings-button').count(), 0);
  await page.locator('#prompt').fill('Settings 원문 유지');
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#model-menu #agent-preset-select').isVisible(), false, 'Chat settings edit role rows directly');
  assert.equal(await page.locator('#model-menu #chat-local-settings, #model-menu .agent-settings-close').count(), 0);
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#model-menu').isVisible(), false, 'The model button closes its popup');
  assert.equal(await page.locator('#prompt').inputValue(), 'Settings 원문 유지');
  assert.deepEqual(await page.locator('.message-user, .message-assistant .markdown-body').allTextContents(), conversation);
  await page.locator('#model-button').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#model-menu').isVisible(), false);
  assert.equal(await page.locator('#model-button').evaluate(element => element === document.activeElement), true);
  // Provider recovery still opens the chat preferences without a model-menu shortcut.
  await emit({ type: 'providers.status', busy: false, errors: {}, providers: [{ id: 'codex', detected: false }] });
  await page.locator('#settings-tab-general').click();
  await page.locator('#ui-language').selectOption('ko');
  assert.equal(await page.locator('#settings-tab-keyboard').isVisible(), true);
  await page.locator('[data-setting="permissions"]').selectOption('workspace-write');
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'execution.select').at(-1).mode), 'workspace-write');
  assert.equal(await page.locator('#prompt').inputValue(), 'Settings 원문 유지');
  assert.deepEqual(await page.locator('.message-user, .message-assistant .markdown-body').allTextContents(), conversation);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#status-settings').isVisible(), false);
  await page.goto(new URL('/center?view=home&lang=en', page.url()).href);
  assert.equal(await page.locator('#status-settings-button').count(), 0);
  await emit({ type: 'host.initialize', panelId: 'configuration', role: 'main', title: 'Settings', projectName: 'Project', runtimeAvailable: false, running: false, queueCount: 0, statusItems: [], botsAvailable: true, botsEnabled: true,
    generalSettings: { colorTheme: 'auto', startup: 'restore', notifyCompleted: true, notifyFailed: true, notifyDecision: true, notifyBackgroundOnly: true, notifySound: false } });
  await page.locator('[data-setting="docs-audit"]').selectOption('weekly');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'docsAudit.set').at(-1)), { type: 'docsAudit.set', interval: 'weekly', time: '09:00', weekday: 1 });
  await page.locator('#settings-tab-providers').click();
  assert.equal(await page.locator('#settings-panel-providers').isVisible(), true);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'providers.versions.request').length), 1);
  const providerStatus = { type: 'providers.status', busy: false, errors: { claude: 'marketplace offline' }, versions: { codex: { cli: '0.159.2', plugin: '1.0.21', pluginCurrent: true }, claude: { cli: '2.1.285', plugin: '1.0.20', pluginCurrent: false } }, providers: [
    { id: 'codex', detected: true, path: '/home/user/.local/bin/codex', source: 'path', configuredPath: 'C:/stale/codex.exe', configuredInvalid: true },
    { id: 'claude', detected: true, path: '/opt/claude/bin/claude', source: 'configured', configuredPath: '/opt/claude/bin/claude', configuredInvalid: false },
    { id: 'antigravity', detected: false, configuredPath: '/missing/agy', configuredInvalid: true }
  ] };
  await page.evaluate(status => window.postMessage(status, '*'), providerStatus);
  const finishInstall = async () => {
    for (const busy of [true, false]) {
      await page.evaluate(status => { window.postMessage(status, '*'); return new Promise(requestAnimationFrame); }, { ...providerStatus, busy });
    }
  };
  await page.evaluate(() => window.postMessage({ type: 'providers.catalog', catalog: {
    factory: ['1.0.21', '1.0.20'], cli: { codex: ['0.159.2', '0.159.1'], claude: ['2.1.285', '2.1.284'] }, errors: {}
  } }, '*'));
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.deepEqual(await page.locator('#provider-settings .provider-name').allTextContents(), ['Codex', 'Claude Code', 'Antigravity']);
  assert.deepEqual(await page.locator('#provider-settings .provider-row:visible .provider-name').allTextContents(), ['Codex', 'Claude Code']);
  assert.deepEqual(await page.locator('#provider-settings .provider-state').allTextContents(), ['Manual path'], 'Only a manual override is marked');
  assert.equal(await page.locator('[data-provider-control="codex:input"]').inputValue(), '/home/user/.local/bin/codex');
  assert.equal(await page.locator('[data-provider-control="codex:clear"]').count(), 0, 'Auto is offered only to leave a manual path');
  assert.equal(await page.locator('[data-provider-control="claude:clear"]').count(), 1);
  assert.equal(await page.locator('#provider-settings .provider-row:visible .provider-error').count(), 1);
  assert.doesNotMatch(await page.locator('#provider-settings .provider-row:visible').allTextContents().then(texts => texts.join('\n')), /saved path cannot be executed|stale\/codex/);
  assert.equal(await page.locator('[data-provider-control="claude:input"]').inputValue(), '/opt/claude/bin/claude');
  assert.equal(await page.locator('#provider-settings .provider-version').count(), 0, 'Installed versions sit in the version selects');
  assert.deepEqual(await page.locator('#provider-settings .provider-update-state').allTextContents(), ['Update required'], 'Only an outdated plugin is mentioned');
  assert.equal(await page.locator('#provider-settings .provider-update-state').getAttribute('title'), 'Plugin 1.0.20');
  // Missing pieces: a missing CLI installs from its own row. Python is not a terminal install any more: Agent Factory puts
  // it into its recommended tools folder by itself, so a missing Python raises no banner here.
  assert.equal(await page.locator('#provider-settings .provider-setup').count(), 0, 'Nothing is offered before the host checks');
  await page.evaluate(() => { window.postMessage({ type: 'providers.setup.state', python: false, running: false, installable: ['codex', 'claude', 'antigravity', 'python'] }, '*'); return new Promise(requestAnimationFrame); });
  assert.equal(await page.locator('#provider-settings .provider-setup').count(), 0, 'Python installs into the recommended folder, not from a banner');
  assert.equal(await page.locator('[data-provider-control="antigravity:setup"]').count(), 1);
  assert.equal(await page.locator('[data-provider-control="codex:setup"]').count(), 0);
  assert.equal(await page.locator('[data-provider-control="claude:repair"]').count(), 0, 'a configuration surface does not dispatch chat repair runs');
  await page.evaluate(() => { window.postMessage({ type: 'providers.catalog', catalog: {
    factory: ['1.0.21', '1.0.20'], cli: { codex: ['0.159.2', '0.159.1'], claude: ['2.1.285', '2.1.284'] }, errors: {}
  } }, '*'); return new Promise(requestAnimationFrame); });
  await page.evaluate(() => { window.postMessage({ type: 'providers.setup.state', python: true, running: true, installable: ['codex', 'claude', 'antigravity', 'python'] }, '*'); return new Promise(requestAnimationFrame); });
  assert.equal(await page.locator('#provider-settings .provider-setup').count(), 0);
  assert.equal(await page.locator('[data-provider-control="antigravity:setup"]').isDisabled(), true, 'One installer terminal at a time');
  await page.evaluate(() => { window.postMessage({ type: 'providers.setup.state', python: true, running: false, installable: ['codex', 'claude', 'antigravity', 'python'] }, '*'); return new Promise(requestAnimationFrame); });
  assert.match(await page.locator('#provider-settings .provider-error').allTextContents().then(texts => texts.join('\n')), /marketplace offline[\s\S]*saved path cannot be executed|saved path cannot be executed[\s\S]*marketplace offline/);
  assert.equal(await page.locator('[data-provider-control="antigravity:input"]').inputValue(), '/missing/agy');
  assert.equal(await page.locator('#provider-settings .provider-error').allTextContents().then(texts => texts.join('\n')).then(text => text.includes('/missing/agy')), false);
  assert.equal(await page.locator('#provider-settings [data-provider-control="update-mode"]').count(), 0);
  assert.equal(await page.locator('#provider-settings [data-provider-control="detect"]').count(), 0);
  assert.equal(await page.locator('#provider-settings [data-provider-control="update-now"]').count(), 0, 'Every card reports its state, so the update sits in the card');
  assert.equal(await page.locator('[data-provider-control="codex:update"]').count(), 0);
  await page.locator('[data-provider-control="claude:update"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.update' });
  // The pressed update shows its progress and holds other installs until its run reports back.
  assert.equal(await page.locator('[data-provider-control="claude:update"]').getAttribute('aria-busy'), 'true');
  assert.equal(await page.locator('[data-provider-control="claude:update"]').textContent(), 'Updating…');
  await finishInstall();
  assert.equal(await page.locator('#provider-settings .provider-progress').count(), 0);
  assert.equal(await page.locator('.provider-version-install').count(), 0);
  const factoryInput = page.locator('[data-provider-control="factory-install-version-select"]');
  const factoryInstall = page.locator('[data-provider-control="factory-install-version"]');
  assert.equal(await factoryInput.getAttribute('aria-label'), 'Agent Factory plugin version for all detected providers');
  assert.deepEqual(await factoryInput.locator('option').evaluateAll(options => options.map(option => option.value)), ['', '1.0.21', '1.0.20']);
  assert.equal(await factoryInput.inputValue(), '', 'Providers on different plugin versions have no single installed version');
  await factoryInput.selectOption('1.0.20');
  await factoryInstall.click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.update', version: '1.0.20' });
  await finishInstall();
  assert.equal(await page.locator('[data-provider-control="antigravity:install-version-select"]').count(), 0);
  const versionInput = page.locator('[data-provider-control="codex:install-version-select"]');
  const versionInstall = page.locator('[data-provider-control="codex:install-version"]');
  const claudeVersionInput = page.locator('[data-provider-control="claude:install-version-select"]');
  assert.equal(await versionInput.getAttribute('aria-label'), 'Codex CLI version');
  assert.equal(await versionInput.inputValue(), '0.159.2', 'The installed CLI version is the selected value');
  assert.deepEqual(await versionInput.locator('option').allTextContents(), ['0.159.2 (installed)', '0.159.1']);
  assert.equal(await versionInstall.isHidden(), true, 'Install appears once another version is chosen');
  await versionInput.selectOption('0.159.1');
  const controlStyles = await page.evaluate(() => {
    const style = selector => {
      const element = document.querySelector(selector);
      const computed = getComputedStyle(element);
      return { height: computed.height, radius: computed.borderRadius, background: computed.backgroundColor, appearance: computed.appearance };
    };
    return {
      language: style('.general-language select'),
      factory: style('[data-provider-control="factory-install-version-select"]'),
      version: style('[data-provider-control="codex:install-version-select"]'),
      install: style('[data-provider-control="codex:install-version"]'),
      path: style('[data-provider-control="codex:input"]'),
      browse: style('[data-provider-control="codex:pick"]'),
    };
  });
  for (const key of ['factory', 'version']) {
    assert.deepEqual(controlStyles[key], controlStyles.language);
  }
  for (const key of ['install', 'path', 'browse']) {
    assert.equal(controlStyles[key].height, controlStyles.language.height);
    assert.equal(controlStyles[key].radius, controlStyles.language.radius);
  }
  assert.equal(await versionInstall.isDisabled(), false);
  assert.equal(await claudeVersionInput.inputValue(), '2.1.285');
  await versionInstall.click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.cli.install', provider: 'codex', version: '0.159.1' });
  await finishInstall();
  await claudeVersionInput.selectOption('2.1.284');
  await page.locator('[data-provider-control="claude:install-version"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.cli.install', provider: 'claude', version: '2.1.284' });
  // Detection and sign-in are separate: a detected CLI shows no sign-in state until the CLI itself answers for that path.
  const authTexts = () => page.locator('#provider-settings .provider-row:visible .provider-auth-state').allTextContents();
  const postAuth = snapshot => page.evaluate(snapshot => { window.postMessage({ type: 'providers.auth', ...snapshot }, '*'); return new Promise(requestAnimationFrame); }, snapshot);
  assert.deepEqual(await authTexts(), ['', '']);
  await postAuth({ checking: true, signingIn: [], auth: {} });
  assert.deepEqual(await authTexts(), ['Checking sign-in…', 'Checking sign-in…']);
  assert.equal(await page.locator('[data-provider-control="codex:auth-refresh"]').isDisabled(), true);
  await postAuth({ checking: false, signingIn: [], auth: {
    codex: { state: 'signed-in', method: 'api-key', path: '/home/user/.local/bin/codex' },
    claude: { state: 'signed-out', path: '/opt/claude/bin/claude' },
    antigravity: { state: 'missing' }
  } });
  assert.deepEqual(await authTexts(), ['Signed in · API key', 'Sign-in required']);
  assert.deepEqual(await page.locator('#provider-settings .provider-row:visible .provider-auth-state').evaluateAll(items => items.map(item => item.dataset.authState)), ['signed-in', 'signed-out']);
  assert.equal(await page.locator('[data-provider-control="codex:login"]').count(), 1, 'Sign-in stays available for a signed-in CLI');
  assert.equal(await page.locator('[data-provider-control="claude:login"]').getAttribute('aria-label'), 'Sign in to Claude Code in the terminal');
  // A result for another executable (path changed after the check) is never shown as this CLI's state.
  await postAuth({ checking: false, signingIn: [], auth: {
    codex: { state: 'signed-in', method: 'account', path: '/old/codex' },
    claude: { state: 'unknown', reason: 'timeout', path: '/opt/claude/bin/claude' }
  } });
  assert.deepEqual(await authTexts(), ['', 'Cannot check']);
  assert.equal(await page.locator('#provider-settings .provider-row:visible .provider-auth-state').nth(1).getAttribute('title'), 'Cannot check · timed out');
  await postAuth({ checking: false, signingIn: [], auth: {
    codex: { state: 'unknown', reason: 'error', path: '/home/user/.local/bin/codex' },
    claude: { state: 'unknown', reason: 'unsupported', path: '/opt/claude/bin/claude' }
  } });
  assert.deepEqual(await authTexts(), ['Cannot check', 'Cannot check']);
  assert.deepEqual(await page.locator('#provider-settings .provider-row:visible .provider-auth-state').evaluateAll(items => items.map(item => item.title)),
    ['Cannot check · error', 'Cannot check · not supported by the CLI']);
  await page.locator('[data-provider-control="codex:login"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.login', provider: 'codex' });
  await postAuth({ checking: false, signingIn: ['codex'], auth: { claude: { state: 'signed-out', path: '/opt/claude/bin/claude' } } });
  assert.deepEqual(await authTexts(), ['Signing in…', 'Sign-in required']);
  // Re-clicking only asks the host again; the host reveals the running terminal instead of opening another.
  await page.locator('[data-provider-control="codex:login"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.slice(-2)), [{ type: 'providers.login', provider: 'codex' }, { type: 'providers.login', provider: 'codex' }]);
  await page.locator('[data-provider-control="claude:auth-refresh"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.auth.request' });
  assert.equal(await page.locator('[data-provider-control="claude:auth-refresh"]').isDisabled(), true);
  await postAuth({ checking: false, signingIn: [], auth: { codex: { state: 'signed-in', method: 'account', path: '/home/user/.local/bin/codex' }, claude: { state: 'signed-in', path: '/opt/claude/bin/claude' } } });
  assert.deepEqual(await authTexts(), ['Signed in', 'Signed in']);
  assert.equal(await page.locator('[data-provider-control="claude:auth-refresh"]').isDisabled(), false);
  if (process.env.AF_RENDERING_ARTIFACT_DIR) {
    require('node:fs').mkdirSync(process.env.AF_RENDERING_ARTIFACT_DIR, { recursive: true });
    await page.locator('#status-settings').screenshot({ path: require('node:path').join(process.env.AF_RENDERING_ARTIFACT_DIR, 'providers-auth.png') });
  }
  await page.locator('.provider-missing summary').click();
  assert.equal(await page.locator('[data-provider-control="antigravity:input"]').isVisible(), true);
  assert.equal(await page.locator('.provider-missing .provider-auth-state').textContent(), 'No CLI');
  assert.equal(await page.locator('[data-provider-control="antigravity:login"]').count(), 0);
  await page.locator('[data-provider-control="antigravity:pick"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.pick', provider: 'antigravity' });
  const agyInput = page.locator('[data-provider-control="antigravity:input"]');
  assert.equal(await agyInput.inputValue(), '/missing/agy');
  await agyInput.fill('/opt/agy/bin/agy');
  await agyInput.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'providers.configure').at(-1)),
    { type: 'providers.configure', provider: 'antigravity', path: '/opt/agy/bin/agy' });
  await page.locator('[data-provider-control="claude:clear"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'providers.configure').at(-1)),
    { type: 'providers.configure', provider: 'claude', path: '' });
  await page.locator('#settings-tab-general').click();
  for (const width of [360, 568, 795]) {
    await page.setViewportSize({ width, height: 640 });
    await revealSetting(page, page.locator('[data-general-setting="colorTheme"]'));
    assert.equal(await page.locator('#status-settings').evaluate(e => e.scrollWidth > e.clientWidth), false);
    assert.equal(await page.locator('#settings-panel-general').evaluate(e => e.scrollWidth > e.clientWidth), false);
    const permissionBox = await page.locator('[data-general-setting="colorTheme"]').boundingBox();
    const languageBox = await page.locator('[data-general-setting="startup"]').boundingBox();
    assert.ok(Math.abs(permissionBox.x - languageBox.x) < 1);
    assert.ok(Math.abs(permissionBox.width - languageBox.width) < 1);
    await page.locator('#settings-tab-providers').click();
    await revealSetting(page, factoryInput);
    assert.equal(await page.locator('#settings-panel-providers').evaluate(e => e.scrollWidth > e.clientWidth), false);
    const factoryBox = await factoryInput.boundingBox();
    const titleBox = await page.locator('#provider-settings .provider-factory-title').boundingBox();
    // The plugin is a card like each provider: its name heads the card above its version line; without a chosen version it offers no install.
    assert.ok(titleBox && factoryBox && titleBox.y + titleBox.height <= factoryBox.y + 1);
    assert.equal(await factoryInput.evaluate(node => node.closest('.provider-row')?.querySelector('.provider-row-head .provider-factory-title') !== null), true);
    assert.equal(await factoryInstall.isHidden(), true);
    // A card that needs an update carries the action on its version line.
    assert.equal(await page.locator('[data-provider-control="claude:update"]').evaluate(e => e.parentElement.querySelector('.provider-update-state[data-current="false"]') !== null), true);
    await revealSetting(page, page.locator('[data-provider-control="claude:input"]'));
    const pathBox = await page.locator('[data-provider-control="claude:input"]').boundingBox();
    const pickBox = await page.locator('[data-provider-control="claude:pick"]').boundingBox();
    const autoBox = await page.locator('[data-provider-control="claude:clear"]').boundingBox();
    assert.ok(pathBox && pickBox && autoBox);
    assert.ok(Math.abs(pathBox.y - pickBox.y) < 2 && Math.abs(pathBox.y - autoBox.y) < 2 && pickBox.x + pickBox.width <= autoBox.x);
    // Sign-in stays on every detected row, beside its executable, even when signed in.
    assert.equal(await page.locator('#provider-settings [data-provider-control$=":login"]').count(), 2);
    const loginBox = await page.locator('[data-provider-control="claude:login"]').boundingBox();
    assert.ok(loginBox && Math.abs(pathBox.y - loginBox.y) < 2 && autoBox.x + autoBox.width <= loginBox.x);
    await revealSetting(page, page.locator('[data-provider-control="codex:auth-refresh"]'));
    const nameBox = await page.locator('#provider-settings .provider-row:visible .provider-name').first().boundingBox();
    const refreshBox = await page.locator('[data-provider-control="codex:auth-refresh"]').boundingBox();
    assert.ok(refreshBox && Math.abs((refreshBox.y + refreshBox.height / 2) - (nameBox.y + nameBox.height / 2)) < 3);
    await page.locator('#settings-tab-general').click();
  }
  const global = Object.fromEntries(['main','work','workLight','verification'].map(role => [role,{model:'gpt-6-astra',reasoningEffort:'medium'}]));
  await page.evaluate(global => window.postMessage({type:'agent.defaults',settings:{global,project:{},projectAvailable:true}},'*'),global);
  await page.locator('#settings-tab-agents').click();
  assert.deepEqual(await page.locator('#global-agent-settings .agent-model-row').evaluateAll(rows => rows.map(row => row.dataset.agentRole)),
    ['router', 'main', 'direct', 'explore', 'workLight', 'work', 'scribe', 'designer', 'verification']);
  const fs=require('node:fs'),path=require('node:path');
  const artifactDir=artifactDirectory('model-settings-copy-20261004', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir,{recursive:true});
  for(const size of [{width:465,height:556},{width:721,height:402}]) {
    await page.setViewportSize(size);
    await settleSettings(page);
    assert.equal(await page.locator('#status-settings').evaluate(e=>e.scrollWidth>e.clientWidth),false);
    const layout=await page.locator('#settings-panel-agents').evaluate(e=>({height:e.clientHeight,content:e.scrollHeight}));
    console.log('Global settings layout',size,layout);
    assert.ok(layout.height > 0, JSON.stringify({size,layout}));
    assert.equal(await page.locator('#settings-panel-agents').evaluate(el => getComputedStyle(el).overflowY), 'auto', 'All role settings remain reachable in the scrolling panel');
    for(const row of await page.locator('#global-agent-settings .agent-model-row').all()) {
      const model = row.locator('button[data-field="model"]');
      await revealSetting(page, model);
      assert.equal(await model.evaluate(e => e.scrollWidth > e.clientWidth + 1),false);
    }
    await page.screenshot({path:path.join(artifactDir,`global-${size.width}x${size.height}.png`)});
  }
  await page.goto(new URL('/?lang=en', page.url()).href);
  await page.locator('#model-button').click();
  assert.equal(await page.locator('#model-menu [data-setting="permissions"]').count(), 0);
}
module.exports = { checkGeneralSettings };
