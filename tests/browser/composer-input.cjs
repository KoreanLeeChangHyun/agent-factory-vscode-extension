const assert = require('node:assert/strict');
const path = require('node:path');

// The single's composer input as Claude Code has it (design-main-chat 27): "/" lists the common registry's app commands
// and the provider's Skills and custom commands, a command the provider cannot run is shown disabled with its reason,
// Enter runs and Tab inserts; "@" lists the working folder with fuzzy matching; images break the provider's rules are
// refused at input with the reason. A conductor chat keeps its own menus.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9XcAAAAASUVORK5CYII=';
const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const APP = ['clear', 'compact', 'context', 'rewind', 'model', 'effort', 'fast', 'plan', 'branch', 'mcp', 'hooks', 'skills', 'output-style', 'btw', 'recap', 'usage'];

// AF_COMPOSER_INPUT_REAL=<json> (capability `input`, `compact`, `files`, `directories` read from a real project) with
// AF_COMPOSER_INPUT_ARTIFACT_DIR captures the "/" and "@" menus in the dark and light themes for direct review.
// VS Code's Default Dark Modern and Light Modern colours for the tokens the chat reads.
const THEMES = {
  dark: { foreground: '#cccccc', 'editor-foreground': '#cccccc', 'editor-background': '#1f1f1f', 'editorWidget-background': '#202020', 'input-background': '#313131',
    'input-foreground': '#cccccc', 'input-border': '#3c3c3c', 'input-placeholderForeground': '#989898', descriptionForeground: '#9d9d9d', 'panel-border': '#2b2b2b',
    focusBorder: '#0078d4', 'button-background': '#0078d4', 'button-foreground': '#ffffff', 'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc',
    'list-activeSelectionBackground': '#04395e', 'list-activeSelectionForeground': '#ffffff', 'list-hoverBackground': '#2a2d2e', 'toolbar-hoverBackground': '#5a5d5e50',
    'textLink-foreground': '#4daafc', 'badge-background': '#616161', 'badge-foreground': '#f8f8f8', 'editorHoverWidget-background': '#202020', colorScheme: 'dark' },
  light: { foreground: '#3b3b3b', 'editor-foreground': '#3b3b3b', 'editor-background': '#ffffff', 'editorWidget-background': '#f8f8f8', 'input-background': '#ffffff',
    'input-foreground': '#3b3b3b', 'input-border': '#cecece', 'input-placeholderForeground': '#767676', descriptionForeground: '#3b3b3b', 'panel-border': '#e5e5e5',
    focusBorder: '#005fb8', 'button-background': '#005fb8', 'button-foreground': '#ffffff', 'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b',
    'list-activeSelectionBackground': '#e8e8e8', 'list-activeSelectionForeground': '#000000', 'list-hoverBackground': '#f2f2f2', 'toolbar-hoverBackground': '#b8b8b850',
    'textLink-foreground': '#005fb8', 'badge-background': '#cccccc', 'badge-foreground': '#3b3b3b', 'editorHoverWidget-background': '#f8f8f8', colorScheme: 'light' }
};
async function captureRealMenus(page, dir, real) {
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
  await page.reload();
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const prompt = page.locator('#prompt');
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'work-verification'] };
  await post({ type: 'host.initialize', panelId: 'composer-input', role: 'main', conductorChat: false, agentId: 'single-1', title: 'agent-factory',
    runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write',
    capabilities: { submit: capability, send: capability, input: real.input, compact: real.compact } });
  for (const theme of ['dark', 'light']) {
    await page.evaluate(({ theme, colors }) => {
      document.body.classList.remove('vscode-dark', 'vscode-light');
      document.body.classList.add('vscode-' + theme);
      const root = document.documentElement;
      for (const [name, value] of Object.entries(colors)) if (name !== 'colorScheme') root.style.setProperty('--vscode-' + name, value);
      root.style.colorScheme = colors.colorScheme;
    }, { theme, colors: THEMES[theme] });
    await prompt.fill('');
    await prompt.click();
    await page.keyboard.type('/');
    await post({ type: 'promptShortcuts.result', shortcuts: [] });
    await page.locator('#prompt-shortcut-menu [data-command="rewind"] .af-help-tip-button').hover();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(dir, `composer-input-commands-${theme}-v1.png`) });
    await page.keyboard.press('Escape');
    await prompt.fill('');
    await page.keyboard.type('docs/ski');
    await prompt.fill('@docs/ski');
    await prompt.press('End');
    await page.keyboard.type('l');
    await post({ type: 'fileReferences.result', files: real.files, directories: real.directories });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(dir, `composer-input-files-${theme}-v1.png`) });
    await page.keyboard.press('Escape');
  }
}

async function checkComposerInput(page) {
  if (process.env.AF_COMPOSER_INPUT_REAL && process.env.AF_COMPOSER_INPUT_ARTIFACT_DIR) {
    await captureRealMenus(page, process.env.AF_COMPOSER_INPUT_ARTIFACT_DIR, JSON.parse(require('node:fs').readFileSync(process.env.AF_COMPOSER_INPUT_REAL, 'utf8')));
    return;
  }
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
  await page.reload();
  const post = async message => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  const text = (key, ...values) => page.evaluate(([k, v]) => globalThis.AgentFactoryI18n.format(k, 'ko', ...v), [key, values]);
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'work-verification'] };
  const input = {
    commands: [{ name: 'review', description: 'Review a change', kind: 'skill', argumentHint: '[file]' },
      { name: 'deploy:prod', description: 'Deploy to production', kind: 'command' }],
    fileReferences: true,
    images: { supported: true, delivery: 'file', mediaTypes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 1024, maxCount: 2 }
  };
  const capabilities = (extra = {}) => ({ submit: capability, send: capability, input, compact: false, ...extra });
  await post({ type: 'host.initialize', panelId: 'composer-input', role: 'main', conductorChat: false, agentId: 'single-1', title: '입력 검사',
    runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: capabilities() });
  const menu = page.locator('#prompt-shortcut-menu');
  const files = page.locator('#file-reference-menu');
  const prompt = page.locator('#prompt');
  const timeline = page.locator('#timeline');
  const shots = process.env.AF_COMPOSER_INPUT_ARTIFACT_DIR;

  // "/" at the start: app commands first, then the provider's Skills and commands, each with its source.
  await prompt.click();
  await page.keyboard.type('/');
  await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'promptShortcuts.list'));
  await post({ type: 'promptShortcuts.result', shortcuts: [] });
  assert.deepEqual(await menu.locator('[data-command]').evaluateAll(rows => rows.map(row => row.dataset.command)), [...APP, 'deploy:prod', 'review']);
  const sections = await menu.locator('.prompt-shortcut-section').allInnerTexts();
  assert.deepEqual(sections.slice(0, 2), [await text('composer.commands.group'), await text('composer.skills.group')]);
  // Not available now: shown disabled with the reason in a "?" tip, never hidden.
  for (const [name, key] of [['compact', 'composer.command.reason.compact'], ['rewind', 'composer.command.reason.rewind'], ['branch', 'composer.command.reason.branch']]) {
    const row = menu.locator(`[data-command="${name}"]`);
    assert.equal(await row.getAttribute('aria-disabled'), 'true', name + ' is disabled');
    assert.equal(await row.locator('.af-help-tip').count(), 1, name + ' carries a reason tip');
    assert.equal(await row.locator('.af-help-tip-bubble').textContent(), await text(key));
  }
  assert.notEqual(await menu.locator('[data-command="clear"]').getAttribute('aria-disabled'), 'true');
  assert.match(await menu.locator('[data-command="review"]').innerText(), /\[file\]/);
  // The open menu draws above the composer's run-status line.
  const box = await menu.boundingBox();
  assert.equal(await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('#prompt-shortcut-menu')), [box.x + box.width / 2, box.y + box.height - 6]), true);
  if (shots) await page.screenshot({ path: path.join(shots, 'composer-input-commands.png') });

  // Mid-prompt only name prefixes match; Tab inserts "/name " without sending.
  await prompt.fill('');
  await page.keyboard.type('/rev');
  assert.deepEqual(await menu.locator('[role="option"][data-command]').evaluateAll(rows => rows.map(row => row.dataset.command)), ['review']);
  await page.keyboard.press('Tab');
  assert.equal(await prompt.inputValue(), '/review ');
  // A disabled command chosen with Enter keeps the draft and says why.
  await prompt.fill('');
  await page.keyboard.type('/compact');
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), '/compact');
  assert.equal((await sent('conversation.compact')).length, 0);
  // Enter on a Skill sends "/name" for the plugin to expand.
  await prompt.fill('');
  await page.keyboard.type('/deploy');
  await page.keyboard.press('Enter');
  assert.equal((await sent('chat.send')).at(-1).text, '/deploy:prod');
  // "/compact" runs once the provider can compact; the result is one notice with the token counts.
  await post({ type: 'capabilities.updated', capabilities: capabilities({ compact: true }) });
  await prompt.fill('');
  await page.keyboard.type('/compact');
  await page.keyboard.press('Enter');
  assert.equal((await sent('conversation.compact')).length, 1);
  assert.equal(await prompt.inputValue(), '');
  await post({ type: 'conversation.compacted', status: 'compacted', before: 120000, after: 9000 });
  assert.match(await timeline.innerText(), /120k[\s\S]*9\.0k|120k[\s\S]*9k/);
  // A typed "/new" (alias of /clear) sent with Enter clears the conversation instead of reaching the provider.
  const sends = (await sent('chat.send')).length;
  await prompt.fill('/new');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  assert.equal((await sent('conversation.clear')).length, 1);
  assert.equal((await sent('chat.send')).length, sends);

  // "@": the working folder's files and folders, fuzzy matched; a path with spaces is quoted.
  await prompt.fill('');
  await page.keyboard.type('@');
  await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'fileReferences.list'));
  await post({ type: 'fileReferences.result', files: ['README.md', 'src/app.ts', 'src/auth/AuthService.ts', 'my docs/a b.md'], directories: ['my docs/', 'src/', 'src/auth/'] });
  assert.deepEqual(await files.locator('[data-path]').evaluateAll(rows => rows.map(row => row.dataset.path)), ['my docs/', 'src/', 'README.md']);
  if (shots) await page.screenshot({ path: path.join(shots, 'composer-input-files.png') });
  await page.keyboard.type('authserv');
  assert.equal(await files.locator('[data-path]').first().getAttribute('data-path'), 'src/auth/AuthService.ts');
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), '@src/auth/AuthService.ts ');
  assert.equal(await files.isHidden(), true);
  // Tab on a folder drills into it and keeps the list open.
  await page.keyboard.type('@sr');
  await page.keyboard.press('Tab');
  assert.equal(await prompt.inputValue(), '@src/auth/AuthService.ts @src/');
  assert.equal(await files.isVisible(), true);
  await page.keyboard.press('Escape');
  await prompt.fill('');
  await page.keyboard.type('@a b');
  await prompt.fill('');
  await page.keyboard.type('@"a b');
  await page.keyboard.press('Enter');
  assert.equal(await prompt.inputValue(), '@"my docs/a b.md" ');
  await prompt.fill('');

  // Images: a GIF and an image over the provider's size are refused at input with the reason; a PNG is staged.
  async function paste(name, base64, mimeType) {
    await page.evaluate(({ name, base64, mimeType }) => {
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], name, { type: mimeType }));
      document.getElementById('prompt').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, { name, base64, mimeType });
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 150)));
  }
  const creates = async () => (await sent('attachments.createImage')).length;
  const before = await creates();
  await paste('anim.gif', GIF, 'image/gif');
  assert.equal(await creates(), before, 'a GIF never reaches the host');
  assert.match(await timeline.innerText(), new RegExp('anim\\.gif'));
  assert.match(await timeline.innerText(), /GIF/);
  await paste('big.png', Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(2048)]).toString('base64'), 'image/png');
  assert.equal(await creates(), before, 'an image over the limit never reaches the host');
  assert.match(await timeline.innerText(), new RegExp(await text('composer.image.size', '0 MiB').then(value => value.split('0 MiB')[0].trim().slice(0, 6))));
  await paste('ok.png', PNG, 'image/png');
  assert.equal(await creates(), before + 1, 'an image within the rules is staged');
  assert.equal(await page.locator('.attachment-chip, .composer-attachment, [data-attachment-id]').count() > 0, true);

  // A conductor chat lists no single commands and keeps "@" for session mentions.
  await post({ type: 'host.initialize', panelId: 'composer-input', role: 'main', conductorChat: true, runtimeAvailable: true, capabilities: capabilities({ compact: true }) });
  await prompt.fill('');
  await prompt.click();
  await page.keyboard.type('/');
  await post({ type: 'promptShortcuts.result', shortcuts: [] });
  assert.equal(await menu.locator('[data-command]').count(), 0);
  await prompt.fill('');
  await page.keyboard.type('@');
  assert.equal(await files.isHidden(), true);
}

module.exports = { checkComposerInput, THEMES };
