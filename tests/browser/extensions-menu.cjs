const assert = require('node:assert/strict');
const path = require('node:path');

// "/mcp", "/hooks" and "/skills" in a single's composer (design-main-chat 30): the provider's servers with their status,
// a switch and a reconnect button, Agent Factory's own server shown but locked, a server's tools as the next page; hooks
// by event with Agent Factory's runtime hooks apart; Skills with their source and providers. What cannot be done is
// disabled with its reason in a ? tip. AF_EXTENSIONS_REAL=<exec.py extensions JSON> with AF_EXTENSIONS_ARTIFACT_DIR
// captures the three menus with that real document in the dark and light themes.
const THEMES = require('./composer-input.cjs').THEMES;

const DOCUMENT = {
  kind: 'provider-extensions', provider: 'claude', projectRoot: '/w', workingDirectory: '/w',
  mcp: {
    configFiles: ['/home/u/.claude.json', '/w/.mcp.json'], supports: { list: true, toggle: true, reconnect: true, approval: true, login: true },
    reasons: { reconnect: 'Claude reconnects every server when a run starts; this checks the connection now' },
    servers: [
      { name: 'github', scope: 'project', transport: 'stdio', enabled: true, status: 'connected', toolCount: 2,
        tools: [{ name: 'search_issues', description: 'Search issues' }, { name: 'create_issue', description: 'Create an issue' }] },
      { name: 'claude.ai Gmail', scope: 'claude.ai', transport: 'http', enabled: true, status: 'needs-auth', login: 'claude /mcp' },
      { name: 'old', scope: 'user', transport: 'stdio', enabled: false, status: 'disabled' },
      { name: 'agent-factory', scope: 'agent-factory', transport: 'stdio', enabled: true, status: 'managed', toolCount: 74, protected: true,
        reason: 'Agent Factory needs this server; it is attached to every run and cannot be switched off' }
    ]
  },
  hooks: {
    configFiles: ['/w/.claude/settings.json'], supports: { list: true, runs: true, edit: false }, reasons: {},
    items: [
      { event: 'PreToolUse', matcher: 'Bash', command: './guard.sh', source: 'project', enabled: true },
      { event: 'PostToolUse', command: 'af team inbox', source: 'agent-factory', internal: true, enabled: true,
        reason: 'Agent Factory runs this hook for its own work (team messages, role rules); it cannot be switched off here' }
    ]
  },
  skills: { items: [
    { name: 'review', source: 'project', description: 'Review a change', providers: ['claude', 'codex', 'antigravity'], modelInvocation: true, available: true },
    { name: 'deploy', source: 'user', description: 'Deploy', providers: ['codex'], modelInvocation: false, available: false,
      reason: 'This provider does not read the folder this Skill is in' }
  ] }
};

async function setup(page, extensions) {
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
  await page.reload();
  const post = async message => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'work-verification'] };
  await post({ type: 'host.initialize', panelId: 'extensions-menu', role: 'main', conductorChat: false, agentId: 'single-1', title: 'extensions',
    runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write',
    capabilities: { submit: capability, send: capability, input: { commands: [], fileReferences: false }, compact: false, ...(extensions ? { extensions } : {}) } });
  return post;
}

async function run(page, post, name) {
  const prompt = page.locator('#prompt');
  await prompt.fill('');
  await prompt.click();
  await page.keyboard.type('/' + name);
  await post({ type: 'promptShortcuts.result', shortcuts: [] });
  await page.keyboard.press('Enter');
}

async function checkExtensionsMenu(page) {
  if (process.env.AF_EXTENSIONS_REAL && process.env.AF_EXTENSIONS_ARTIFACT_DIR) {
    await captureReal(page, process.env.AF_EXTENSIONS_ARTIFACT_DIR, JSON.parse(require('node:fs').readFileSync(process.env.AF_EXTENSIONS_REAL, 'utf8')));
    return;
  }
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  const text = (key, ...values) => page.evaluate(([k, v]) => globalThis.AgentFactoryI18n.format(k, 'ko', ...v), [key, values]);
  const menu = page.locator('#extensions-menu');
  const prompt = page.locator('#prompt');

  // A plugin without the command: the three commands stay in "/" but disabled with the reason.
  let post = await setup(page, undefined);
  await prompt.click();
  await page.keyboard.type('/');
  await post({ type: 'promptShortcuts.result', shortcuts: [] });
  for (const name of ['mcp', 'hooks', 'skills']) {
    const row = page.locator(`#prompt-shortcut-menu [data-command="${name}"]`);
    assert.equal(await row.getAttribute('aria-disabled'), 'true', name);
    assert.equal(await row.locator('.af-help-tip-bubble').textContent(), await text('extensions.unsupported'));
  }
  await page.keyboard.press('Escape');

  post = await setup(page, { skills: true, mcp: true, hooks: true, hookRuns: true, mcpApproval: true });
  // "/mcp" asks the plugin to check the servers and shows them with their status.
  await run(page, post, 'mcp');
  assert.equal(await menu.isVisible(), true);
  assert.deepEqual((await sent('extensions.request')).at(-1), { type: 'extensions.request', check: true });
  await post({ type: 'extensions.result', document: DOCUMENT });
  const rows = menu.locator('[role="option"]');
  assert.deepEqual(await rows.evaluateAll(items => items.map(item => item.dataset.server)), ['github', 'claude.ai Gmail', 'old', 'agent-factory']);
  assert.match(await rows.nth(0).innerText(), new RegExp(await text('extensions.status.connected')));
  assert.match(await rows.nth(0).innerText(), new RegExp(await text('extensions.tools.count', 2)));
  assert.equal(await rows.nth(0).locator('.af-status-dot').getAttribute('data-tone'), 'success');
  assert.equal(await rows.nth(1).locator('.af-status-dot').getAttribute('data-tone'), 'attention');
  assert.equal(await rows.nth(1).locator('.af-help-tip-bubble').textContent(), await text('extensions.login', 'claude /mcp'));
  assert.equal(await rows.nth(2).locator('.extensions-switch').isChecked(), false);
  // Agent Factory's own server is shown, switched on and locked, with the reason.
  const own = rows.nth(3);
  assert.equal(await own.locator('.extensions-switch').isDisabled(), true);
  assert.equal(await own.locator('.extensions-switch').isChecked(), true);
  assert.equal(await own.locator('.extensions-reconnect').isDisabled(), true);
  assert.equal(await own.locator('.af-help-tip-bubble').textContent(), await text('extensions.reason.protected'));
  // No coloured border on the rows (rule-ui-design).
  assert.equal(await rows.nth(0).evaluate(row => getComputedStyle(row).borderLeftWidth), '0px');

  // Switching and reconnecting a server go to the plugin; the row shows it is being checked until the answer.
  await rows.nth(0).locator('.extensions-switch').click();
  assert.deepEqual((await sent('extensions.mcp.toggle')).at(-1), { type: 'extensions.mcp.toggle', server: 'github', enabled: false });
  assert.equal(await menu.locator('[data-server="github"] .extensions-switch').isDisabled(), true);
  await post({ type: 'extensions.result', server: 'github', document: { ...DOCUMENT, mcp: { ...DOCUMENT.mcp,
    servers: DOCUMENT.mcp.servers.map(entry => entry.name === 'github' ? { ...entry, enabled: false, status: 'disabled' } : entry) } } });
  assert.equal(await menu.locator('[data-server="github"] .extensions-switch').isChecked(), false);
  assert.equal(await menu.locator('[data-server="github"] .extensions-switch').isDisabled(), false);
  await post({ type: 'extensions.result', document: DOCUMENT });
  await menu.locator('[data-server="github"] .extensions-reconnect').click();
  assert.deepEqual((await sent('extensions.mcp.reconnect')).at(-1), { type: 'extensions.mcp.reconnect', server: 'github' });
  // A refused change is said in the menu.
  await post({ type: 'extensions.result', server: 'github', error: '거부됨' });
  assert.equal(await menu.locator('.prompt-shortcut-status').textContent(), '거부됨');

  // Enter opens a server's tools as the next page; Esc goes back, then closes.
  await prompt.focus();
  await page.keyboard.press('Enter');
  assert.match(await menu.locator('.prompt-shortcut-heading').innerText(), /github/);
  assert.deepEqual(await menu.locator('[role="option"] strong').allInnerTexts(), ['search_issues', 'create_issue']);
  assert.equal(await menu.locator('.prompt-shortcut-option .prompt-shortcut-option').count(), 0, 'no fold inside the menu');
  await page.keyboard.press('Escape');
  assert.equal(await menu.locator('[data-server]').count(), 4);
  await page.keyboard.press('Escape');
  assert.equal(await menu.isHidden(), true);

  // "/hooks": by event, Agent Factory's runtime hooks named apart with their reason.
  await run(page, post, 'hooks');
  assert.deepEqual((await sent('extensions.request')).at(-1), { type: 'extensions.request' });
  await post({ type: 'extensions.result', document: DOCUMENT });
  assert.deepEqual(await menu.locator('.prompt-shortcut-section').allInnerTexts(), ['PreToolUse', 'PostToolUse']);
  const hooks = menu.locator('[role="option"]');
  assert.match(await hooks.nth(0).innerText(), /Bash/);
  assert.match(await hooks.nth(0).innerText(), /\.\/guard\.sh/);
  assert.match(await hooks.nth(1).innerText(), new RegExp(await text('extensions.source.agent-factory')));
  assert.equal(await hooks.nth(1).locator('.af-help-tip-bubble').textContent(), await text('extensions.reason.hook.internal'));
  await page.keyboard.press('Escape');

  // "/skills": source, model use and providers; an unavailable Skill is disabled with why; choosing one inserts it.
  await run(page, post, 'skills');
  await post({ type: 'extensions.result', document: DOCUMENT });
  const skills = menu.locator('[role="option"]');
  assert.equal(await skills.nth(1).getAttribute('aria-disabled'), 'true');
  assert.equal(await skills.nth(1).locator('.af-help-tip-bubble').textContent(), await text('extensions.reason.skill.folder'));
  assert.equal(await skills.nth(1).locator('.extensions-provider[data-absent="true"]').count(), 2);
  assert.match(await skills.nth(0).innerText(), new RegExp(await text('extensions.skills.model')));
  await skills.nth(1).click({ force: true });
  assert.equal(await menu.isVisible(), true, 'a disabled Skill is not inserted');
  await skills.nth(0).click();
  assert.equal(await menu.isHidden(), true);
  assert.equal(await prompt.inputValue(), '/review ');
}

async function captureReal(page, dir, document) {
  const post = await setup(page, { skills: true, mcp: true, hooks: true, hookRuns: document.provider !== 'antigravity', mcpApproval: document.provider !== 'antigravity' });
  const provider = document.provider || 'provider';
  for (const theme of ['dark', 'light']) {
    await page.evaluate(({ theme, colors }) => {
      document.body.classList.remove('vscode-dark', 'vscode-light');
      document.body.classList.add('vscode-' + theme);
      const root = document.documentElement;
      for (const [name, value] of Object.entries(colors)) if (name !== 'colorScheme') root.style.setProperty('--vscode-' + name, value);
      root.style.colorScheme = colors.colorScheme;
    }, { theme, colors: THEMES[theme] });
    for (const view of (process.env.AF_EXTENSIONS_VIEWS || 'mcp,hooks,skills').split(',')) {
      await run(page, post, view);
      await post({ type: 'extensions.result', document });
      const tip = page.locator('#extensions-menu [aria-disabled="true"] .af-help-tip-button, #extensions-menu .extensions-switch:disabled ~ .af-help-tip .af-help-tip-button').first();
      if (await tip.count()) { await tip.hover(); await page.waitForTimeout(300); }
      await page.screenshot({ path: path.join(dir, `skills-mcp-hooks-${provider}-${view}-${theme}-v1.png`) });
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
  }
}

module.exports = { checkExtensionsMenu };
