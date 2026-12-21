const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { revealSetting } = require('./settings-fit.cjs');
const { settleTransitions } = require('../support/settle-transitions.cjs');

// The conductor's top row opens the six screens in the agreed order, then the settings gear at the row's right end
// (Human 2026-11-30: "지휘자에 상단에 한줄 만들어서 저거 부를 수 있게").
async function checkConductorPanelBar(page, artifact, views) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const capability = { model: true, reasoningEffort: true, fast: true, agentModels: true, agentPermissions: true, taskMode: true };
  const initialize = fields => emit({ type: 'host.initialize', panelId: 'panel-bar', agentId: 'main-chat', conversationId: 'panel-bar', role: 'main', title: '지휘자',
    model: 'main-model', reasoning: 'medium', runtimeAvailable: true, capabilities: { submit: capability, send: capability }, ...fields });
  const bar = page.locator('#conductor-panel-bar');
  const opened = before => page.evaluate(before => window.sentMessages.slice(before).filter(message => ['control.view.open', 'control.home.settings'].includes(message.type)), before);
  for (const [width, height, labelled] of [[1280, 860, true], [795, 700, true], [520, 700, true], [360, 640, false], [280, 520, false]]) {
    await page.setViewportSize({ width, height });
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await initialize({});
    assert.equal(await bar.isVisible(), true, 'the owner chat shows the screen row at ' + width);
    assert.equal(await bar.getAttribute('aria-label'), '기능 화면 열기');
    const buttons = bar.locator('button');
    assert.deepEqual(await bar.locator('[data-control-open]').evaluateAll(items => items.map(item => item.dataset.controlOpen)), views, 'the agreed order');
    assert.deepEqual(await bar.locator('[data-control-open]').evaluateAll(items => items.map(item => item.title)), ['담당자', '대시보드', '메모리', '노트', '연결', '변수 관리']);
    // The artifact panel's toggle joins the screens before the gear (artifacts.js).
    assert.deepEqual(await buttons.evaluateAll(items => items.map(item => item.dataset.controlOpen || item.dataset.artifactToggle || item.dataset.homeSettings)), [...views, 'panel', 'general'], 'the gear closes the row');
    const boxes = await buttons.evaluateAll(items => items.map(item => { const r = item.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));
    const barBox = await bar.boundingBox();
    assert.ok(barBox.y <= 1 && barBox.height <= 36, 'one compact row at the top of the chat: ' + JSON.stringify(barBox));
    assert.ok(boxes.every(box => Math.abs(box.top - boxes[0].top) <= 1 && box.left >= 0 && box.right <= width), 'every entry shares one row inside the chat width at ' + width + ': ' + JSON.stringify(boxes));
    assert.ok(boxes.slice(0, -1).every(box => box.right <= boxes.at(-1).left), 'the gear sits right of the screens at ' + width + ': ' + JSON.stringify(boxes));
    assert.ok(Math.abs(boxes.at(-1).right - (barBox.x + barBox.width - 8)) <= 1, 'the gear ends the row on its right side');
    const labels = await bar.locator('[data-control-open] > span').evaluateAll(spans => spans.map(span => span.getClientRects().length > 0));
    assert.deepEqual(labels, views.map(() => labelled), (labelled ? 'labels show' : 'only icons show') + ' at ' + width);
    assert.equal(await buttons.evaluateAll(items => items.every(item => item.title && item.querySelector('svg[aria-hidden="true"]'))), true, 'every entry keeps its name with a decorative icon');
    const timeline = await page.locator('.timeline-region').boundingBox(), composer = await page.locator('.composer-region').boundingBox();
    assert.ok(barBox.y + barBox.height <= timeline.y + 1, 'the row sits above the conversation');
    assert.ok(composer.y + composer.height <= height, 'the composer stays inside the chat');
    if (width === 795) {
      for (const view of views) {
        const before = await page.evaluate(() => window.sentMessages.length);
        await bar.locator('[data-control-open="' + view + '"]').click();
        assert.deepEqual(await opened(before), [{ type: 'control.view.open', view }], view + ' opens its own screen');
      }
      const before = await page.evaluate(() => window.sentMessages.length);
      await bar.locator('[data-control-open="secrets"]').focus(); await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.dataset.artifactToggle), 'panel', 'Tab reaches the artifact toggle after the screens');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'conductor-settings-button', 'Tab reaches the gear last');
      await page.keyboard.press('Enter');
      assert.deepEqual(await opened(before), [{ type: 'control.home.settings', section: 'general' }], 'the gear opens the existing settings');
      assert.notEqual(await page.locator('#conductor-settings-button').evaluate(element => getComputedStyle(element).outlineStyle), 'none', 'the keyboard focus shows');
    }
    await page.screenshot({ path: path.join(artifact, 'conductor-row-' + width + '.png') });
  }
  // Helper chats have no screen row.
  await initialize({ role: 'work' });
  assert.equal(await bar.isVisible(), false, 'a helper chat shows no screen row');
  for (const [theme, background, foreground] of [['vscode-light', '#ffffff', '#333333'], ['vscode-high-contrast', '#000000', '#ffffff']]) {
    await page.setViewportSize({ width: 795, height: 700 });
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await initialize({});
    await page.evaluate(({ theme, background, foreground }) => {
      document.body.className = theme;
      for (const [key, value] of Object.entries({ '--vscode-editor-background': background, '--vscode-foreground': foreground, '--vscode-editor-foreground': foreground, '--vscode-focusBorder': '#007acc' })) document.documentElement.style.setProperty(key, value);
    }, { theme, background, foreground });
    await settleTransitions(page);
    const contrast = await bar.locator('[data-control-open="flow"]').evaluate(element => {
      const luminance = color => { const rgb = color.match(/[0-9.]+/g).slice(0, 3).map(Number).map(value => { const channel = value / 255; return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4; }); return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722; };
      let surface = element; while (surface && getComputedStyle(surface).backgroundColor.replace(/\s/g, '').endsWith(',0)')) surface = surface.parentElement;
      const a = luminance(getComputedStyle(element).color), b = luminance(getComputedStyle(surface || document.body).backgroundColor);
      return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), fg: getComputedStyle(element).color, bg: getComputedStyle(surface || document.body).backgroundColor, surface: surface?.tagName + '.' + surface?.className };
    });
    assert.ok(contrast.ratio >= 4.5, theme + ': the screen names stay readable ' + JSON.stringify(contrast));
    await page.screenshot({ path: path.join(artifact, 'conductor-row-' + theme + '.png') });
  }
}

async function checkControlLauncher(page) {
  const artifact = artifactDirectory('control-launcher', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifact, { recursive: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // The six screens open from the conductor's top row, so the settings tab holds settings only (Human 2026-11-30).
  const views = ['flow', 'dashboard', 'docs', 'notes', 'connections', 'secrets'];
  const feature = { flow: '#control-flow', dashboard: '#control-dashboard', docs: '#control-docs', notes: '#notes-panel', connections: '#control-connections-panel' };
  await checkConductorPanelBar(page, artifact, views);
  for (const [width, height] of [[879, 1049], [841, 700], [840, 700], [1280, 860], [721, 402], [465, 556], [320, 402]]) {
    await page.setViewportSize({ width, height });
    await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
    assert.equal(await page.title(), '설정');
    assert.equal(await page.locator('#control-home-title').innerText(), '설정');
    assert.equal(await page.locator('#settings-tab-usage, #settings-panel-usage, #account-usage').count(), 0, 'usage belongs to the independent dashboard');
    assert.equal(await page.evaluate(() => window.sentMessages.some(message => ['usage.refresh', 'usage.request', 'usage.account.request'].includes(message.type))), false, 'settings does not poll usage');
    assert.equal(await page.locator('.maestro-views').count(), 0, 'the old tabs are removed');
    assert.equal(await page.locator('.maestro-header').isVisible(), false);
    assert.equal(await page.locator('#control-launcher [data-control-open], .control-home-shortcuts').count(), 0, 'the settings tab no longer repeats the screen launchers');
    assert.equal(await page.locator('#conductor-panel-bar').isVisible(), false, 'the settings document shows no conductor row');
    const geometry = () => page.locator('#control-home-settings').boundingBox();
    const loadingPosition = await geometry();
    await page.evaluate(() => {
      const post = data => window.dispatchEvent(new MessageEvent('message', { data }));
      post({ type: 'control.center.project', projectRoot: '/projects/제어화면 프로젝트', view: 'home' });
    });
    assert.equal(await page.locator('#control-home-project').textContent(), '제어화면 프로젝트');
    for (const id of ['control-home-summary', 'control-home-status', 'control-home-refresh']) assert.equal(await page.locator('#' + id).count(), 0, 'the home has no session summary line');
    assert.equal(await page.locator('[data-home-count], .control-home-role-values').count(), 0, 'the home has no session counts');
    assert.equal((await geometry()).y, loadingPosition.y, 'project connection must not move the settings');
    const centered = await page.locator('.control-home-content').boundingBox();
    assert.ok(centered.width >= width - 20 && centered.width <= width, 'settings use the editor width with small outer margins');
    assert.ok(Math.abs(centered.x + centered.width / 2 - width / 2) <= 1, 'project content is horizontally centered');
    assert.ok(centered.y < 40, 'content starts at the top of the editor');
    const header = await page.locator('.control-home-header').boundingBox();
    const settings = await geometry();
    assert.ok(header.y + header.height <= settings.y, 'the project title directly precedes the settings');
    assert.ok(settings.y - (header.y + header.height) <= 12, 'no launcher row remains between the title and the settings');
    await page.screenshot({ path: path.join(artifact, 'settings-' + width + '.png') });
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
    const tab = page.locator('#settings-tab-general');
    await tab.focus();
    assert.equal(await tab.evaluate(element => element.matches(':focus')), true, theme + ': the settings tabs stay keyboard reachable');
    await page.screenshot({ path: path.join(artifact, 'settings-' + theme + '.png') });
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
  const reasoning = page.locator('#global-agent-settings .agent-model-row[data-agent-role="direct"] input[data-field="reasoningEffort"]');
  await reasoning.focus(); await reasoning.press('ArrowRight');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'agent.preset.field').at(-1)), { type: 'agent.preset.field', scope: 'global', name: 'Editable', role: 'direct', field: 'reasoningEffort', value: 'high' });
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
