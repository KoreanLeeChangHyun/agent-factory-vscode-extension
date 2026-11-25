const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { revealSetting } = require('./settings-fit.cjs');

async function checkControlLauncher(page) {
  const artifact = artifactDirectory('control-launcher', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifact, { recursive: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // The logs are a tab of the dashboard, so the home has no separate logs launcher.
  const views = ['flow', 'dashboard', 'docs', 'notes', 'connections', 'secrets'];
  const feature = { flow: '#control-flow', dashboard: '#control-dashboard', docs: '#control-docs', notes: '#notes-panel', connections: '#control-connections-panel' };
  for (const [width, height] of [[879, 1049], [841, 700], [840, 700], [1280, 860], [721, 402], [465, 556], [320, 402]]) {
    await page.setViewportSize({ width, height });
    await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
    assert.equal(await page.title(), '설정');
    assert.equal(await page.locator('#control-home-title').innerText(), '설정');
    assert.equal(await page.locator('#settings-tab-usage, #settings-panel-usage, #account-usage').count(), 0, 'usage belongs to the independent dashboard');
    assert.equal(await page.evaluate(() => window.sentMessages.some(message => ['usage.refresh', 'usage.request', 'usage.account.request'].includes(message.type))), false, 'settings does not poll usage');
    assert.equal(await page.locator('.maestro-views').count(), 0, 'the old tabs are removed');
    assert.equal(await page.locator('.maestro-header').isVisible(), false);
    const geometry = () => page.locator('.control-home-shortcuts').boundingBox();
    const loadingPosition = await geometry();
    await page.evaluate(() => {
      const post = data => window.dispatchEvent(new MessageEvent('message', { data }));
      post({ type: 'control.center.project', projectRoot: '/projects/제어화면 프로젝트', view: 'home' });
    });
    assert.equal(await page.locator('#control-home-project').textContent(), '제어화면 프로젝트');
    assert.deepEqual(await page.locator('.control-home-group h2').allTextContents(), ['도구 및 자료']);
    assert.deepEqual(await page.locator('.control-home-session h2 span').allTextContents(), ['담당자']);
    // The 채팅 item is gone from the home (Human 2026-11-10, message 14644f45: "채팅 항목은 필요 없으니 제거").
    assert.deepEqual(await page.locator('.control-home-secondary-link span').allTextContents(), ['대시보드', '메모리', '노트', '연결', '변수 관리'], 'the secure key tile is now Variables (Human 2026-11-15, message c06d8830)');
    assert.equal(await page.locator('.control-home-secondary-link .control-home-icon[aria-hidden="true"]').count(), 5);
    assert.equal(await page.locator('.control-home-icon').evaluateAll(icons => icons.every(icon => icon.getAttribute('aria-hidden') === 'true')), true);
    for (const id of ['control-home-summary', 'control-home-status', 'control-home-refresh']) assert.equal(await page.locator('#' + id).count(), 0, 'the home has no session summary line');
    assert.equal(await page.locator('[data-home-count], .control-home-role-values').count(), 0, 'the home has no session counts');
    assert.equal((await geometry()).y, loadingPosition.y, 'project connection must not move the launcher');
    const primary = await page.locator('.control-home-session').first().boundingBox();
    const secondary = await page.locator('.control-home-secondary-link').first().boundingBox();
    assert.ok(Math.abs(primary.height - secondary.height) <= 2, 'work and auxiliary panels share compact launcher sizing');
    assert.equal(primary.y, secondary.y, 'all panel launchers share one row');
    assert.deepEqual(await page.locator('.control-home-description').allTextContents(), ['요청·보조자·결과를 한 화면에서 확인합니다.']);
    const centered = await page.locator('.control-home-content').boundingBox();
    assert.ok(centered.width >= width - 20 && centered.width <= width, 'settings use the editor width with small outer margins');
    assert.ok(Math.abs(centered.x + centered.width / 2 - width / 2) <= 1, 'project content is horizontally centered');
    assert.ok(centered.y < 40, 'content starts at the top of the editor');
    const header = await page.locator('.control-home-header').boundingBox();
    const nav = await page.locator('.control-home-shortcuts').boundingBox();
    assert.ok(header.y + header.height <= nav.y, 'the project title precedes feature navigation');
    const bounds = await page.locator('.control-home-link').evaluateAll(buttons => buttons.map(button => {
      const r = (button.closest(".control-home-session") || button).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }));
    assert.ok(bounds.every(r => r.left >= 0 && r.right <= width), 'every launcher button fits the editor width');
    const columns = width > 1040 ? 6 : width > 440 ? 3 : 2;
    assert.equal(bounds.length, 6, 'all six menus share the responsive grid');
    for (const [index, box] of bounds.entries()) {
      assert.ok(Math.abs((box.right - box.left) - (bounds[0].right - bounds[0].left)) <= 2, 'menu widths match at ' + width + ': ' + JSON.stringify(bounds));
      assert.ok(Math.abs(box.top - bounds[Math.floor(index / columns) * columns].top) <= 1, 'each row is aligned');
    }
    assert.equal(await page.locator('.control-home-secondary-link > span').evaluateAll(labels => labels.every(label => {
      const a = label.getBoundingClientRect(), b = label.parentElement.getBoundingClientRect();
      return a.width > 1 && a.left >= b.left && a.right <= b.right && a.bottom <= b.bottom;
    })), true, 'labels remain visible inside their buttons, including Variables');
    if (width >= 465) assert.ok(bounds.every(r => r.top >= 0 && r.bottom <= height), 'primary buttons fit the short editor');
    const beforeClick = await page.evaluate(() => window.sentMessages.length);
    await page.mouse.click(primary.x + primary.width / 2, primary.y + primary.height / 2);
    assert.deepEqual(await page.evaluate(before => window.sentMessages.slice(before).filter(message => message.type === 'control.view.open'), beforeClick), [{ type: 'control.view.open', view: 'flow' }], 'the work tile opens from its full clickable area');
    for (const view of views.filter(view => view !== 'chat')) {
      const button = page.locator('.control-home-link[data-control-open="' + view + '"]');
      const before = await page.evaluate(() => window.sentMessages.length);
      await button.focus(); await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(before => window.sentMessages.slice(before).filter(message => message.type === 'control.view.open'), before), [{ type: 'control.view.open', view }]);
      assert.equal(await page.locator('#control-launcher').isVisible(), true, 'opening another editor leaves the launcher in place');
    }
    await page.screenshot({ path: path.join(artifact, 'launcher-' + width + '.png') });
  }
  // The home shows no session counts. Per-request records stay in the feature panels.
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ ...window.saved, homeSettingsSection: 'usage', settingsTabOrder: ['usage', 'bot', 'general', 'providers'] })));
  await page.reload();
  assert.equal(await page.locator('#settings-panel-general').isVisible(), true, 'an old usage selection restores to general settings');
  assert.equal(await page.evaluate(() => window.saved.settingsTabOrder.includes('usage')), false, 'removed usage is dropped from the saved tab order');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  const post = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await post({ type: 'control.center.project', projectRoot: '/projects/제어화면 프로젝트', view: 'home' });
  // Historical task/request messages must never introduce detail rows.
  await post({ type: 'requests.state', requests: Array.from({ length: 138 }, (_, id) => ({ id, stage: 'result-check', next: 'user' })) });
  for (const id of ['control-home-query', 'control-home-pinned', 'control-home-recent', 'control-home-attention', 'control-home-progress']) assert.equal(await page.locator('#' + id).count(), 0);
  for (const section of ['general', 'providers']) {
    await post({ type: 'settings.open', section });
    assert.equal(await page.locator('#settings-panel-' + section).isVisible(), true);
  }
  for (const [width, height] of [[1280, 860], [721, 402], [465, 556], [320, 402]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.locator('#control-launcher').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, 'header fits ' + width);
    const headerBox = await page.locator('.control-home-header').boundingBox();
    assert.ok(headerBox.y >= 0 && headerBox.y + headerBox.height <= height, 'header fits vertically ' + width);
    await page.screenshot({ path: path.join(artifact, 'header-' + width + '.png') });
  }
  await page.setViewportSize({ width: 914, height: 986 });
  await page.screenshot({ path: path.join(artifact, 'home-hierarchy-current.png') });
  for (const [theme, background, foreground] of [['vscode-light', '#ffffff', '#333333'], ['vscode-high-contrast', '#000000', '#ffffff']]) {
    await page.setViewportSize({ width: 795, height: 700 });
    await page.evaluate(({ theme, background, foreground }) => {
      document.body.className = theme;
      document.documentElement.style.setProperty('--vscode-editor-background', background);
      document.documentElement.style.setProperty('--vscode-editorWidget-background', theme === 'vscode-light' ? '#f8f8f8' : '#000000');
      document.documentElement.style.setProperty('--vscode-foreground', foreground);
      document.documentElement.style.setProperty('--vscode-editor-foreground', foreground);
      document.documentElement.style.setProperty('--vscode-focusBorder', '#007acc');
      document.documentElement.style.setProperty('--vscode-descriptionForeground', theme === 'vscode-light' ? '#616161' : '#ffffff');
      document.documentElement.style.setProperty('--vscode-errorForeground', theme === 'vscode-light' ? '#a1260d' : '#f48771');
    }, { theme, background, foreground });
    await page.keyboard.press('Tab');
    await page.locator('.control-home-link[data-control-open="flow"]').focus();
    assert.notEqual(await page.locator('.control-home-link[data-control-open="flow"]').evaluate(element => getComputedStyle(element).outlineStyle), 'none');
    const contrast = await page.locator('.control-home-session').first().evaluate(element => {
      const luminance = color => {
        const rgb = color.match(/[0-9.]+/g).slice(0, 3).map(Number).map(value => {
          const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
        });
        return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
      };
      const foreground = luminance(getComputedStyle(element.querySelector('h2')).color);
      const background = luminance(getComputedStyle(element).backgroundColor);
      return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
    });
    assert.ok(contrast >= 4.5, theme + ': session headings remain readable on the shared surface');
    await page.screenshot({ path: path.join(artifact, 'launcher-' + theme + '.png') });
  }
  // Each editor starts on its bound screen without waiting for the host ready response.
  for (const view of views.filter(view => view !== 'secrets')) {
    await page.goto(new URL('/center?lang=ko&view=' + view, page.url()).href);
    assert.equal(await page.locator('#control-launcher').isVisible(), false);
    assert.equal(await page.locator(feature[view]).isVisible(), true, view + ' owns its editor surface');
    assert.equal(await page.locator('.maestro-views').count(), 0);
    if (view === 'docs') {
      await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.docs.open', source: 'project', path: 'docs/design.md' } })));
      assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'docs.read.request' && message.path === 'docs/design.md')));
    }
    if (view === 'notes') {
      assert.equal(await page.locator('#notes-panel').getAttribute('role'), null, 'notes are a screen rather than a dialog');
      assert.equal(await page.locator('#notes-close').count(), 0, 'the VS Code tab owns closing');
      assert.equal(await page.locator('.maestro-header').isVisible(), false);
      const postNote = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
      await postNote({ type: 'control.notes.select', scope: 'global', id: 'saved-note' });
      await postNote({ type: 'notes.list.result', scope: 'global', notes: [{ id: 'saved-note', title: '고정 노트', body: '기존 내용', revision: 1 }], folders: [] });
      assert.equal(await page.locator('#notes-body').inputValue(), '기존 내용');
      await page.locator('#notes-new').click();
      await page.locator('#notes-title').fill('독립 노트');
      await page.locator('#notes-body').fill('창을 다시 열어도 초안을 보존합니다.');
      await page.locator('#notes-body').blur();
      await postNote({ type: 'control.notes.select', scope: 'workspace', id: 'other-note' });
      // Opening another note waits for this draft's write; while the write is unacknowledged the draft stays open.
      assert.equal(await page.locator('#notes-body').inputValue(), '창을 다시 열어도 초안을 보존합니다.');
      assert.equal(await page.locator('#notes-title').inputValue(), '독립 노트');
      const saved = await page.evaluate(() => window.saved);
      assert.equal(saved.controlView, 'notes');
      assert.equal(saved.noteDraft.body, '창을 다시 열어도 초안을 보존합니다.');
    }
    await page.screenshot({ path: path.join(artifact, 'screen-' + view + '.png') });
  }
  await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
  for (const section of ['providers', 'general']) {
    await page.evaluate(section => window.dispatchEvent(new MessageEvent('message', { data: { type: 'settings.open', section } })), section);
    assert.equal(await page.locator('#status-settings').isVisible(), true);
    assert.equal(await page.locator('.chat-shell').isVisible(), false);
    assert.equal(await page.locator('#settings-panel-' + section).isVisible(), true);
  }
  // The same shared configuration controls save through their original messages, without a chat context.
  const initialize = { type: 'host.initialize', panelId: 'configuration', title: 'Settings', projectName: 'Project', role: 'main',
    runtimeAvailable: false, running: false, queueCount: 0, statusItems: ['project'], performerStatusItems: ['status'], maestroMode: true,
    botsAvailable: true, botsEnabled: true, localCompanionAvailable: false, botCharacter: 'factory', botModel: 'gpt-6-astra', botPrompt: 'Original prompt', botDefaultPrompt: 'Default prompt',
    generalSettings: { colorTheme: 'auto', startup: 'restore', notifyCompleted: true, notifyFailed: true, notifyDecision: true, notifyBackgroundOnly: true, notifySound: false } };
  await post(initialize);
  await post({ type: 'models.list', models: ['gpt-6-astra'] });
  await post({ type: 'agent.defaults', settings: { projectAvailable: true, global: {}, project: {}, defaultSetId: 'editable', presets: [{ id: 'editable', scope: 'global', name: 'Editable', builtIn: false, isDefault: true, settings: { main: { model: 'gpt-6-astra', reasoningEffort: 'medium' } } }] } });
  await page.locator('#settings-tab-general').click();
  assert.equal(await page.locator('#status-settings').getAttribute('role'), null, 'configuration is inline, not a modal');
  assert.equal(await page.locator('label[for="ui-language"]').isVisible(), false, 'chat language remains in the chat');
  assert.equal(await page.locator('#general-permissions .agent-permissions-row:has([data-setting="permissions"])').isVisible(), false, 'configuration cannot select a chat execution permission');
  await require('./settings-fit.cjs').revealSetting(page, page.locator('[data-general-setting="notifySound"]'));
  await page.locator('[data-general-setting="notifySound"]').check();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'general.set').at(-1)), { type: 'general.set', key: 'notifySound', value: true });
  await post({ type: 'general.updated', settings: initialize.generalSettings, error: 'Save failed' });
  assert.equal(await page.locator('#general-settings-status').textContent(), 'Save failed');
  await post({ type: 'general.updated', settings: { ...initialize.generalSettings, notifySound: true } });
  assert.equal(await page.locator('#general-settings-status').isVisible(), false);
  await page.locator('#settings-tab-agents').click();
  const reasoning = page.locator('#global-agent-settings .agent-model-row[data-agent-role="main"] input[data-field="reasoningEffort"]');
  await reasoning.focus(); await reasoning.press('ArrowRight');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'agent.preset.field').at(-1)), { type: 'agent.preset.field', scope: 'global', name: 'Editable', role: 'main', field: 'reasoningEffort', value: 'high' });
  // The plugin tool catalog moved from its own editor into this settings tab.
  assert.equal(await page.evaluate(() => window.sentMessages.some(message => message.type === 'tools.request')), false, 'the catalog loads only when its tab opens');
  await page.locator('#settings-tab-tools').click();
  assert.equal(await page.locator('#settings-panel-tools').isVisible(), true);
  assert.equal(await page.locator('#image-tool').count(), 0, 'the image conversion panel is removed from settings');
  assert.equal(await page.locator('.settings-tools-heading').textContent(), '에이전트 도구');
  {
    const request = await page.evaluate(() => window.sentMessages.find(message => message.type === 'tools.request'));
    assert.ok(request && Number.isSafeInteger(request.requestId), 'the tools tab asks the host for the catalog once it is shown');
    // AF_TOOL_CATALOG points at a plugin's tool_catalog.json to render the real catalog instead of the fixture.
    const source = process.env.AF_TOOL_CATALOG ? JSON.parse(fs.readFileSync(process.env.AF_TOOL_CATALOG, 'utf8')).tools : [
      { name: 'messages_send', script: 'messages.py', command: 'send', description: 'Send a message to another agent', roles: ['main', 'work', 'explore', 'verification'], effect: 'records',
        inputSchema: { properties: { to: { type: 'string', description: 'Recipient agent id' }, message: { type: 'string' } }, required: ['to'] } },
      { name: 'commit', script: 'commit.py', description: 'Commit the bound paths', roles: ['main'], effect: 'project', inputSchema: { properties: {} } }];
    const tools = source.map(tool => ({ name: tool.name, script: tool.script.replace(/\.py$/, ''), ...(tool.command ? { command: tool.command } : {}), description: tool.description, roles: tool.roles, effect: tool.effect,
      arguments: Object.entries(tool.inputSchema.properties || {}).map(([name, value]) => ({ name, kind: value.type || '', required: (tool.inputSchema.required || []).includes(name), ...(value.description ? { description: value.description } : {}) })) }));
    await post({ type: 'tools.catalog', requestId: request.requestId, tools });
    const panel = page.locator('#settings-panel-tools');
    assert.equal(await panel.locator('.control-tools-row').count(), tools.length);
    assert.equal(await panel.locator('.control-tools-count').textContent(), '도구 ' + tools.length + '개');
    await page.screenshot({ path: path.join(artifact, 'settings-tools.png') });
    if (!process.env.AF_TOOL_CATALOG) {
      assert.deepEqual(await panel.locator('.control-tools-group > h2').evaluateAll(nodes => nodes.map(node => node.firstChild.textContent)), ['팀 메시지', '담당자 작업 흐름']);
      assert.equal(await panel.locator('.control-tools-roles').first().textContent(), '모든 역할');
      await panel.locator('.control-tools-row summary').first().click();
      assert.equal(await panel.locator('.control-tools-arguments li').count(), 2);
      assert.equal(await panel.locator('.control-tools-required').count(), 1);
      await page.screenshot({ path: path.join(artifact, 'settings-tools-detail.png') });
      await panel.locator('.control-tools-search').fill('commit');
      assert.equal(await panel.locator('.control-tools-row').count(), 1);
      await panel.locator('.control-tools-search').fill('');
    }
  }
  {
    // The developer tab belongs to the Agent Factory source workspace: hidden until the host announces it.
    const tab = page.locator('#settings-tab-developer'), tools = page.locator('#developer-tools');
    const sentCount = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type).length, type);
    assert.equal(await tab.isVisible(), false, 'other projects never see the developer tab');
    await post({ type: 'developer.tools', running: false });
    assert.equal(await tab.isVisible(), true);
    assert.equal(await tab.getAttribute('aria-label'), '개발자');
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 914, height: 620 });
    await tab.click();
    assert.equal(await page.locator('#settings-panel-developer').isVisible(), true);
    assert.equal(await tools.locator('.developer-apply').innerText(), '샌드박스 환경을 이 프로젝트에 즉시 반영');
    assert.equal(await tools.locator('.developer-reload').isVisible(), false, 'nothing to reload before an apply');
    await page.screenshot({ path: path.join(artifact, 'settings-developer.png') });
    await tools.locator('.developer-apply').click();
    assert.equal(await sentCount('developer.apply'), 1);
    assert.equal(await tools.locator('.developer-apply').isDisabled(), true, 'one apply at a time');
    await post({ type: 'developer.apply.progress', stage: 'install' });
    assert.equal(await tools.locator('.developer-status').textContent(), '익스텐션을 설치하는 중…');
    await page.screenshot({ path: path.join(artifact, 'settings-developer-running.png') });
    await post({ type: 'developer.apply.result', error: 'vsce package failed' });
    assert.equal(await tools.locator('.developer-status').textContent(), '반영하지 못했습니다: vsce package failed');
    assert.equal(await tools.locator('.developer-status').getAttribute('data-error'), 'true');
    assert.equal(await tools.locator('.developer-reload').isVisible(), false, 'a failed apply leaves nothing to reload');
    await tools.locator('.developer-apply').click();
    assert.equal(await sentCount('developer.apply'), 2, 'a failed apply can be retried');
    await post({ type: 'developer.apply.result' });
    assert.equal(await tools.locator('.developer-status').textContent(), '반영했습니다. 창을 다시 불러오면 적용됩니다.');
    assert.equal(await tools.locator('.developer-apply').isDisabled(), false);
    await page.screenshot({ path: path.join(artifact, 'settings-developer-applied.png') });
    await tools.locator('.developer-reload').click();
    assert.equal(await sentCount('developer.reload'), 1);
    await page.setViewportSize(viewport);
  }
  for (const category of ['providers', 'status', 'bot']) {
    await page.locator('#settings-tab-' + category).click();
    assert.equal(await page.locator('#settings-panel-' + category).isVisible(), true, category + ' remains available');
  }
  assert.equal(await page.locator('#settings-tab-keyboard').isVisible(), false, 'per-chat bindings stay in the chat');
  await revealSetting(page, page.locator('#bot-prompt'));
  await page.locator('#bot-prompt').fill('Shared bot prompt');
  await revealSetting(page, page.locator('#bot-prompt-save'));
  await page.locator('#bot-prompt-save').click();
  const promptSave = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'bot.prompt.save').at(-1));
  assert.equal(promptSave.prompt, 'Shared bot prompt'); assert.equal(promptSave.character, 'factory');
  await post({ type: 'bot.prompt.saved', requestId: promptSave.requestId, prompt: 'Shared bot prompt' });
  assert.equal(await page.evaluate(() => window.sentMessages.some(m => ['chat.send', 'composer.settings', 'execution.select', 'session.switch'].includes(m.type))), false, 'settings never dispatch or modify a conversation');
  const savedConfiguration = await page.evaluate(() => window.saved);
  assert.equal(savedConfiguration.controlView, 'home'); assert.equal(savedConfiguration.homeSettingsSection, 'bot');
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload(); await post(initialize);
  assert.equal(await page.locator('#settings-panel-bot').isVisible(), true, 'selected category is restored');
  await page.setViewportSize({ width: 914, height: 986 });
  await post({ type: 'control.center.project', projectRoot: '/projects/제어화면 프로젝트', view: 'home' });
  await page.locator('#settings-tab-general').click();
  await page.locator('#control-launcher').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: path.join(artifact, 'settings-home-current.png') });
  assert.deepEqual(errors, []);
  console.log('Control home: unified work entry without session counts, navigation, keyboard focus, themes and responsive layout passed.');
}
module.exports = { checkControlLauncher };
