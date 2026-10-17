const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function checkAppearance(page) {
  const settings = { startup: 'restore', colorTheme: 'auto', notifyCompleted: true, notifyFailed: true, notifyDecision: true, notifyBackgroundOnly: true, notifySound: false };
  await page.evaluate(generalSettings => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'host.initialize', panelId: 'appearance', role: 'main', runtimeAvailable: true,
    botsEnabled: false, botsAvailable: false, companionAvailable: false,
    generalSettings, capabilities: { submit: { model: true }, send: { model: true } }
  } })), settings);
  const update = (colorTheme, error) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { type: 'general.updated', settings: { ...settings, colorTheme }, ...(error ? { error } : {}) });
  await update('auto');
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--vscode-button-background', '#a13471');
    document.documentElement.style.setProperty('--vscode-input-background', '#fafafa');
    document.body.className = 'vscode-light';
  });
  await page.locator('#status-settings-button').click();
  await page.locator('#ui-language').selectOption('ko');
  const select = page.locator('#general-color-theme');
  assert.equal(await page.locator('label[for="general-color-theme"] span').textContent(), '색상 테마');
  assert.deepEqual(await select.locator('option').evaluateAll(nodes => nodes.map(n => n.value)), ['auto', 'agent-factory-blue', 'dark-modern', 'carbon-gray-100', 'radix-gray-blue']);
  await page.locator('#prompt').fill('Keep this draft');
  const read = () => page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return { primary: style.getPropertyValue('--vscode-button-background').trim(), input: style.getPropertyValue('--vscode-input-background').trim(), background: getComputedStyle(document.querySelector('.composer')).backgroundColor, inline: document.documentElement.style.getPropertyValue('--vscode-button-background'), theme: document.documentElement.dataset.afTheme };
  });
  for (const [theme, primary, input] of [['agent-factory-blue', '#2485e7', '#fafafa'], ['dark-modern', '#0078d4', '#313131'], ['carbon-gray-100', '#0f62fe', '#262626'], ['radix-gray-blue', '#0090ff', '#222222']]) {
    await select.selectOption(theme);
    assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'general.set').at(-1)), { type: 'general.set', key: 'colorTheme', value: theme });
    assert.equal((await read()).primary, primary);
    assert.equal((await read()).input, input);
    assert.equal((await read()).inline, '#a13471', 'Host values remain intact');
    await update(theme);
    for (const width of [741, 360]) {
      await page.setViewportSize({ width, height: 700 });
      assert.equal(await page.locator('#settings-panel-general').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true);
      if (process.env.AF_APPEARANCE_ARTIFACT_DIR) {
        fs.mkdirSync(process.env.AF_APPEARANCE_ARTIFACT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.AF_APPEARANCE_ARTIFACT_DIR, `${theme}-${width}.png`) });
      }
    }
  }
  assert.equal(await page.locator('#prompt').inputValue(), 'Keep this draft');
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').length), 0);
  // Accent-only selection must preserve the exact host surfaces, text and neutral borders.
  const surfaces = () => page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return Object.fromEntries(['--vscode-editor-background', '--vscode-editorWidget-background',
      '--vscode-input-background', '--vscode-foreground', '--vscode-descriptionForeground',
      '--vscode-panel-border', '--vscode-input-border', '--vscode-button-secondaryBackground',
      '--vscode-menu-background', '--vscode-list-activeSelectionBackground']
      .map(key => [key, style.getPropertyValue(key).trim()]));
  });
  for (const background of ['#181818', '#fafafa']) {
    await select.selectOption('auto');
    await page.evaluate(background => {
      document.documentElement.style.setProperty('--vscode-editor-background', background);
      document.documentElement.style.setProperty('--vscode-input-background', background);
      document.body.className = background === '#181818' ? 'vscode-dark' : 'vscode-light';
    }, background);
    const original = await surfaces();
    await select.selectOption('agent-factory-blue');
    assert.deepEqual(await surfaces(), original, 'Blue changes accents, not host surfaces or text');
  }
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--vscode-editor-background', '#181818');
    document.documentElement.style.setProperty('--vscode-input-background', '#181818');
    document.body.className = 'vscode-dark';
  });
  assert.equal((await read()).input, '#181818', 'Live host surface changes are preserved');
  await page.locator('#status-settings-button').click();
  await page.locator('#prompt').focus();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.composer')).borderTopColor === 'rgb(50, 150, 246)'
    && getComputedStyle(document.getElementById('send-button')).backgroundColor === 'rgb(36, 133, 231)');
  const blueControls = await page.evaluate(() => {
    const send = getComputedStyle(document.getElementById('send-button'));
    const scroll = document.getElementById('auto-scroll-button');
    const before = scroll.getAttribute('aria-pressed');
    scroll.setAttribute('aria-pressed', 'true');
    const track = getComputedStyle(scroll.querySelector('rect')).fill;
    if (before === null) scroll.removeAttribute('aria-pressed');
    else scroll.setAttribute('aria-pressed', before);
    return { send: send.backgroundColor, foreground: send.color, track,
      focus: getComputedStyle(document.querySelector('.composer')).borderTopColor };
  });
  assert.deepEqual(blueControls, { send: 'rgb(36, 133, 231)', foreground: 'rgb(255, 255, 255)', track: 'rgb(36, 133, 231)', focus: 'rgb(50, 150, 246)' });
  if (process.env.AF_APPEARANCE_ARTIFACT_DIR) {
    for (const width of [741, 360]) {
      await page.setViewportSize({ width, height: 700 });
      await page.locator('.composer-region').screenshot({ path: path.join(process.env.AF_APPEARANCE_ARTIFACT_DIR, `agent-factory-blue-composer-${width}.png`) });
    }
  }
  await page.locator('#status-settings-button').click();
  await select.selectOption('radix-gray-blue');
  await page.evaluate(() => document.documentElement.style.setProperty('--vscode-button-background', '#335577'));
  assert.equal((await read()).primary, '#0090ff', 'Preset survives a host theme change');
  await select.selectOption('auto');
  assert.equal((await read()).primary, '#335577', 'Auto reveals the latest host colour');
  await select.selectOption('dark-modern');
  await update('auto', 'save failed');
  assert.equal(await select.inputValue(), 'auto');
  assert.equal((await read()).primary, '#335577');
  assert.equal(await page.locator('#general-settings-status').textContent(), 'save failed');
  await update('carbon-gray-100');
  assert.equal(await select.inputValue(), 'carbon-gray-100', 'Updates from other chats apply');
  assert.equal(await page.locator('#general-settings-status').isVisible(), false);
  await page.reload();
  await update('carbon-gray-100');
  if (!await select.isVisible()) await page.locator('#status-settings-button').click();
  assert.equal(await select.inputValue(), 'carbon-gray-100', 'Restored host preference applies after reload');
  assert.equal((await read()).primary, '#0f62fe');
  await page.evaluate(() => { document.documentElement.style.setProperty('--vscode-button-background', '#ffff00'); document.body.className = 'vscode-high-contrast'; });
  assert.equal((await read()).primary, '#ffff00', 'High contrast retains the host palette');
  await page.evaluate(() => { document.body.className = 'vscode-dark'; });
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal((await read()).primary, '#ffff00', 'System forced colours retain the host palette');
  await page.emulateMedia({ forcedColors: 'none' });
  assert.equal((await read()).primary, '#0f62fe');
  await select.focus();
  assert.equal(await select.evaluate(n => document.activeElement === n), true, 'Theme selector receives keyboard focus');
  await page.keyboard.press('Space');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  assert.equal(await select.inputValue(), 'radix-gray-blue');
  assert.equal((await read()).primary, '#0090ff');
}
async function checkControlCenterAppearance(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  assert.equal(await page.locator('html').getAttribute('data-af-theme'), 'agent-factory-blue');
  const selected = page.locator('.maestro-views button[aria-selected="true"], .maestro-views button[aria-current="page"]').first();
  await selected.waitFor();
  const neutral = () => page.evaluate(() => {
    const selectors = ['.maestro-center', '.maestro-header', '.maestro-search input'];
    return selectors.map(selector => {
      const n = document.querySelector(selector), style = getComputedStyle(n);
      return [style.backgroundColor, style.color, n.getBoundingClientRect().height];
    });
  });
  for (const [theme, background, foreground] of [['vscode-dark', '#181818', '#cccccc'], ['vscode-light', '#fafafa', '#333333']]) {
    await page.evaluate(({ theme, background, foreground }) => {
      document.body.className = theme;
      const root = document.documentElement;
      root.style.setProperty('--vscode-editor-background', background);
      root.style.setProperty('--vscode-terminal-background', background);
      root.style.setProperty('--vscode-foreground', foreground);
      root.style.setProperty('--vscode-editor-foreground', foreground);
      root.dataset.afTheme = 'auto';
    }, { theme, background, foreground });
    const original = await neutral();
    await page.evaluate(() => { document.documentElement.dataset.afTheme = 'agent-factory-blue'; });
    assert.deepEqual(await neutral(), original, 'Center backgrounds, ordinary text and geometry stay unchanged');
    await page.waitForFunction(() => {
      const tab = document.querySelector('.maestro-views button[aria-selected="true"], .maestro-views button[aria-current="page"]');
      return getComputedStyle(tab).borderBottomColor === 'rgb(50, 150, 246)';
    });
    assert.equal(await selected.evaluate(n => getComputedStyle(n).color), 'rgb(50, 150, 246)');
    for (const width of [1000, 420]) {
      await page.setViewportSize({ width, height: 700 });
      assert.equal(await page.locator('.maestro-header').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true);
      if (process.env.AF_APPEARANCE_ARTIFACT_DIR) {
        fs.mkdirSync(process.env.AF_APPEARANCE_ARTIFACT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.AF_APPEARANCE_ARTIFACT_DIR, `center-${theme}-${width}.png`) });
      }
    }
  }
  await selected.focus();
  assert.equal(await selected.evaluate(n => document.activeElement === n), true);
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--vscode-focusBorder', '#ffff00');
    document.body.className = 'vscode-high-contrast';
  });
  assert.equal(await page.locator('html').evaluate(n => getComputedStyle(n).getPropertyValue('--vscode-focusBorder').trim()), '#ffff00');
  await page.evaluate(() => { document.body.className = 'vscode-dark'; });
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await page.locator('html').evaluate(n => getComputedStyle(n).getPropertyValue('--vscode-focusBorder').trim()), '#ffff00');
  await page.emulateMedia({ forcedColors: 'none' });
}
module.exports = { checkAppearance, checkControlCenterAppearance };
