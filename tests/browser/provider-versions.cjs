const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// A Codex plugin list that fails (for example, a configured marketplace whose folder was removed) is an error to
// fix, not an outdated plugin; the plugin version row says why no single version is shown.
async function checkProviderVersions(page) {
  const evidence = artifactDirectory('dependency-path-visible-v1');
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const stale = 'failed. Codex configuration is invalid. Fix ~/.codex/config.toml: Error: failed to load configured marketplace snapshot(s): '
    + '`agent-factory-local` at /home/user/workspace/docs/artifact/release/1.0.27/codex: marketplace root does not contain a supported manifest';
  const providers = [
    { id: 'codex', detected: true, path: '/home/user/.local/bin/codex', source: 'path' },
    { id: 'claude', detected: true, path: '/home/user/.local/bin/claude', source: 'path' },
    { id: 'antigravity', detected: true, path: '/home/user/.local/bin/agy', source: 'path' }
  ];
  // Provider settings live in the shared settings of the control home.
  await page.goto(new URL('/center?view=home&lang=ko', page.url()).href);
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'host.initialize', panelId: 'configuration', role: 'main',
    title: 'Settings', projectName: 'Project', runtimeAvailable: false, running: false, queueCount: 0, statusItems: [] } })));
  await page.locator('#settings-tab-providers').click();
  const editor = page.locator('#provider-settings');
  const input = id => page.locator('[data-provider-control="dependency:' + id + ':input"]');
  const control = (id, action) => page.locator('[data-provider-control="dependency:' + id + ':' + action + '"]');
  const versions = editor.locator('.provider-dependency-version > :first-child');
  assert.deepEqual(await versions.evaluateAll(items => items.map(item => item.dataset.dependency)), ['python', 'git', 'node', 'npm', 'playwright', 'chromium'], 'Every software path is shown at once');
  assert.equal(await page.locator('[data-factory-card] select').count(), 0, 'Software versions that cannot be chosen are text, not dimmed selects');
  // Agent Factory is split into its plugin, the software it runs on and its test tools, under one group title.
  assert.deepEqual(await page.locator('[data-factory-card] .provider-card-title').allTextContents(), ['실행 환경', '테스트 도구']);
  assert.equal(await page.locator('.provider-factory-row .provider-factory-title').textContent(), '플러그인');
  assert.equal(await page.locator('[data-group="factory"] .provider-group-title').textContent(), 'Agent Factory');
  assert.equal(await editor.isVisible(), true, 'Software controls are available before dependency detection');
  await page.screenshot({ path: path.join(evidence, 'dependencies-initial.png') });
  await input('python').fill('/initial/python');
  await emit({ type: 'providers.setup.state', dependencies: [] });
  assert.equal(await input('python').inputValue(), '/initial/python', 'Detection failure preserves initial input');
  await input('python').fill('');
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: {
    codex: { cli: '0.163.0', pluginError: stale },
    claude: { cli: '2.1.304', plugin: '1.0.31', pluginCurrent: true },
    antigravity: { cli: '1.4.3', plugin: '1.0.31', pluginCurrent: true }
  } });
  await emit({ type: 'providers.catalog', catalog: { factory: ['1.0.31', '1.0.30'], cli: { codex: ['0.163.0'], claude: ['2.1.304'] }, errors: {} } });
  const factory = page.locator('[data-provider-control="factory-install-version-select"]');
  assert.equal(await factory.locator('option:checked').textContent(), '설치 버전 확인 불가');
  assert.equal(await page.locator('#provider-settings .provider-update-state').count(), 0, 'An unreadable version is not reported as an update');
  assert.equal(await page.locator('[data-provider-control="update-now"]').count(), 0);
  assert.match(await page.locator('#provider-settings .provider-error').allTextContents().then(texts => texts.join('\n')),
    /^설치된 플러그인 버전을 읽을 수 없음: .*config\.toml.*agent-factory-local/);

  // Every version read but different: the row says so instead of a bare "select".
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: {
    codex: { cli: '0.163.0', plugin: '1.0.30+codex.1', pluginCurrent: false },
    claude: { cli: '2.1.304', plugin: '1.0.31', pluginCurrent: true },
    antigravity: { cli: '1.4.3', plugin: '1.0.31', pluginCurrent: true }
  } });
  assert.equal(await factory.locator('option:checked').textContent(), '공급자별 버전 다름');
  assert.deepEqual(await page.locator('#provider-settings .provider-update-state').allTextContents(), ['업데이트 필요']);
  assert.equal(await page.locator('#provider-settings .provider-error').count(), 0);

  // One shared version is shown as installed.
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: {
    codex: { cli: '0.163.0', plugin: '1.0.31+codex.20261018192038', pluginCurrent: true },
    claude: { cli: '2.1.304', plugin: '1.0.31', pluginCurrent: true },
    antigravity: { cli: '1.4.3', plugin: '1.0.31', pluginCurrent: true }
  } });
  assert.equal(await factory.locator('option:checked').textContent(), '1.0.31 (설치됨)');
  assert.equal(await page.locator('#provider-settings .provider-update-state').count(), 0);

  // A newer release is marked on its card; choosing the mark selects it, and a pressed install shows its progress
  // until the run that it started reports back.
  const installed = { codex: { cli: '0.163.0', plugin: '1.0.31', pluginCurrent: true },
    claude: { cli: '2.1.304', plugin: '1.0.31', pluginCurrent: true }, antigravity: { cli: '1.4.3', plugin: '1.0.31', pluginCurrent: true } };
  await emit({ type: 'providers.catalog', catalog: { factory: ['1.0.32', '1.0.31'], cli: { codex: ['0.164.0', '0.163.0'], claude: ['2.1.304'] }, errors: {} } });
  assert.equal(await page.locator('[data-provider-control="codex:new-version"]').textContent(), '새 버전 0.164.0');
  assert.equal(await page.locator('[data-provider-control="factory-new-version"]').textContent(), '새 버전 1.0.32');
  assert.equal(await page.locator('[data-provider-control="claude:new-version"]').count(), 0, 'An installed latest version has no mark');
  assert.equal(await page.locator('[data-provider-control="antigravity:new-version"]').count(), 0);
  await page.screenshot({ path: path.join(evidence, 'new-version-marked.png') });
  await page.locator('[data-provider-control="codex:new-version"]').click();
  assert.equal(await page.locator('[data-provider-control="codex:install-version-select"]').inputValue(), '0.164.0');
  const install = page.locator('[data-provider-control="codex:install-version"]');
  assert.equal(await install.isVisible(), true);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.providerControl), 'codex:install-version');
  await install.click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.cli.install', provider: 'codex', version: '0.164.0' });
  assert.equal(await install.textContent(), '설치 중…');
  assert.equal(await install.getAttribute('aria-busy'), 'true');
  assert.equal(await page.locator('[data-provider-control="factory-install-version"]').isDisabled(), true, 'Another install waits');
  // A status that arrives before the install starts does not end its progress.
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: installed });
  assert.equal(await install.getAttribute('aria-busy'), 'true');
  await emit({ type: 'providers.status', busy: true, errors: {}, providers, versions: installed });
  assert.equal(await install.isVisible(), true);
  assert.equal(await install.locator('.af-spinner').count(), 1, 'The install shows the shared spinner');
  assert.equal(await install.locator('.af-spinner').evaluate(el => getComputedStyle(el).animationName), 'af-spin');
  assert.equal(await install.evaluate(el => getComputedStyle(el, '::after').animationName), 'af-loading-sweep');
  assert.equal(await install.evaluate(el => getComputedStyle(el).opacity), '1', 'A running install is not shown as a dim disabled button');
  await install.screenshot({ path: path.join(evidence, 'cli-installing-button.png') });
  await page.screenshot({ path: path.join(evidence, 'cli-installing.png') });
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: { ...installed, codex: { ...installed.codex, cli: '0.164.0' } } });
  assert.equal(await install.isVisible(), false, 'The finished install leaves no progress');
  assert.equal(await page.locator('[data-provider-control="codex:new-version"]').count(), 0, 'The installed latest version clears the mark');
  assert.equal(await page.locator('[data-provider-control="codex:install-version-select"] option:checked').textContent(), '0.164.0 (설치됨)');
  await page.locator('[data-provider-control="factory-new-version"]').click();
  await page.locator('[data-provider-control="factory-install-version"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.update', version: '1.0.32' });
  assert.equal(await page.locator('[data-provider-control="factory-install-version"]').textContent(), '설치 중…');
  await emit({ type: 'providers.status', busy: true, errors: {}, providers, versions: installed });
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: installed });
  assert.equal(await page.locator('#provider-settings .provider-progress').count(), 0);
  await emit({ type: 'providers.catalog', catalog: { factory: ['1.0.31', '1.0.30'], cli: { codex: ['0.163.0'], claude: ['2.1.304'] }, errors: {} } });

  // Sign-in answers that already arrived are shown while a slower CLI is still being checked.
  await emit({ type: 'providers.auth', checking: true, signingIn: [], auth: {
    codex: { state: 'signed-in', method: 'account', path: '/home/user/.local/bin/codex' },
    claude: { state: 'signed-in', method: 'account', path: '/home/user/.local/bin/claude' }
  } });
  assert.deepEqual(await page.locator('#provider-settings .provider-auth-state').allTextContents(), ['로그인됨', '로그인됨', '로그인 확인 중…']);
  // Agent Factory's own software and libraries sit under the plugin version with their installed versions.
  const dependencies = [
    { id: 'python', kind: 'software', required: true, version: '3.12.3', detectedPath: '/detected/python3' },
    { id: 'git', kind: 'software', required: true, version: '2.43.0', detectedPath: '/detected/git' },
    { id: 'node', kind: 'software', required: false, version: '24.21.0', detectedPath: '/detected/node' },
    { id: 'npm', kind: 'software', required: false, version: '11.19.0', detectedPath: '/detected/npm' },
    { id: 'pyyaml', kind: 'library', required: true, version: '6.0.1' }
  ];
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  assert.equal(await input('python').inputValue(), '', 'Even an empty unsaved draft survives initial detection');
  await emit({ type: 'providers.setup.state', dependencies: dependencies.map(item => item.id === 'python' ? { ...item, configuredPath: '/saved/python' } : item) });
  assert.equal(await input('python').inputValue(), '', 'Initial saved settings also preserve an unsaved draft');
  await control('python', 'save').click();
  await emit({ type: 'providers.setup.state', dependencies });
  for (const id of ['python', 'git', 'node', 'npm']) {
    assert.equal(await input(id).inputValue(), '/detected/' + (id === 'python' ? 'python3' : id));
    await emit({ type: 'providers.setup.state', dependencies: dependencies.map(item => item.id === id ? { ...item, configuredPath: '/saved/' + id } : item) });
    assert.equal(await input(id).inputValue(), '/saved/' + id, 'Saved path takes priority for ' + id);
    await emit({ type: 'providers.setup.state', dependencies });
  }
  assert.equal(await page.locator('[data-provider-control="dependencies:software"]').count(), 0, 'No extra expand action');
  assert.equal(await page.locator('[data-provider-control="dependencies:library"]').count(), 0, 'The Python row already selects the environment');
  assert.deepEqual(await versions.allTextContents(), ['Python 3.12.3', 'Git 2.43.0', 'Node.js 24.21.0', 'npm 11.19.0', 'Playwright', 'Chromium']);
  assert.deepEqual(await editor.locator('.provider-dependency-version').first().locator('.provider-dependency-state').allTextContents(), ['Python 3.12.3', 'PyYAML 6.0.1'],
    'PyYAML is read on the Python row it belongs to');
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: dependencies.map(item =>
    item.id === 'git' || item.id === 'npm' ? { id: item.id, kind: item.kind, required: item.required } : item) });
  assert.equal(await page.locator('[data-dependency="git"]').textContent(), 'Git 없음');
  assert.equal(await page.locator('[data-dependency="git"]').getAttribute('data-state'), 'missing');
  assert.equal(await page.locator('[data-dependency="npm"]').getAttribute('data-state'), 'optional-missing');
  assert.equal(await input('git').inputValue(), '', 'Missing software still has a manual input');
  assert.equal(await editor.locator('[data-dependency-error="git"]').count(), 1, 'Missing required software asks for its path');
  assert.equal(await editor.locator('[data-dependency-error="npm"]').count(), 0, 'Missing optional software needs no action');
  // Rescanning dependencies is read-only and does not trigger provider/plugin installation.
  await page.locator('[data-provider-control="dependencies:detect"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.slice(-2)), [{ type: 'providers.dependencies.detect' }, { type: 'providers.testTools.detect' }],
    'Detect again also rechecks the test tools');
  assert.equal(await page.locator('[data-provider-control="dependencies:detect"]').isDisabled(), true);
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  await input('git').fill('/tools with spaces/git');
  await input('node').fill('/draft/node');
  await input('git').focus();
  await emit({ type: 'providers.auth', checking: false, signingIn: [], auth: {} });
  assert.equal(await input('git').inputValue(), '/tools with spaces/git');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.providerControl), 'dependency:git:input', 'Background provider status does not interrupt path entry');
  await input('git').press('Enter');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.configure', dependency: 'git', path: '/tools with spaces/git' });
  const configured = dependencies.map(item => item.id === 'git' ? { ...item, configuredPath: '/tools with spaces/git' } : item);
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: configured });
  assert.equal(await input('git').inputValue(), '/tools with spaces/git');
  await input('git').fill('/invalid/git');
  await control('git', 'save').click();
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: configured,
    dependencyErrors: { git: '지정한 Git 실행 파일을 확인할 수 없습니다. 기존 설정을 유지했습니다.' } });
  assert.match(await editor.locator('[data-dependency-error="git"]').textContent(), /기존 설정을 유지/);
  assert.equal(await input('git').inputValue(), '/invalid/git');
  await control('git', 'clear').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.configure', dependency: 'git', path: '' });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  assert.equal(await input('git').inputValue(), '/detected/git', 'Automatic reset restores detection');
  await input('git').fill('/cancelled/git');
  await control('git', 'pick').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.pick', dependency: 'git' });
  // Cancellation also returns setup state, so the editor becomes usable again.
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  assert.equal(await control('git', 'pick').isDisabled(), false);
  assert.equal(await input('git').inputValue(), '/cancelled/git', 'Picker cancellation preserves the draft');
  await control('git', 'pick').click();
  await emit({ type: 'providers.setup.state', dependencies: dependencies.map(item => item.id === 'git' ? { ...item, configuredPath: '/picked/git' } : item) });
  assert.equal(await input('git').inputValue(), '/picked/git', 'Successful selection replaces the draft');
  assert.equal(await input('node').inputValue(), '/draft/node');
  // A CLI or plugin version that cannot be changed is text in the same column; a choosable one stays a select.
  assert.equal(await page.locator('[data-provider-control="antigravity:install-version-select"]').evaluate(el => el.tagName), 'SPAN');
  assert.equal(await page.locator('[data-provider-control="antigravity:install-version-select"]').textContent(), '1.4.3 (설치됨)');
  assert.equal(await page.locator('[data-provider-control="codex:install-version-select"]').evaluate(el => el.tagName), 'SPAN');
  assert.equal(await page.locator('[data-provider-control="factory-install-version-select"]').evaluate(el => el.tagName), 'SELECT');
  // In a roomy window the Agent Factory card uses the provider cards' version and path columns.
  const columns = await page.evaluate(() => {
    const left = selector => document.querySelector(selector).getBoundingClientRect().left;
    return { codex: left('[data-provider-control="codex:input"]'), python: left('[data-provider-control="dependency:python:input"]'),
      codexVersion: left('[data-provider-control="codex:install-version-select"]'), pythonVersion: left('.provider-dependency-version') };
  });
  assert.ok(Math.abs(columns.codex - columns.python) < 1 && Math.abs(columns.codexVersion - columns.pythonVersion) < 1, JSON.stringify(columns));
  // The path actions line up vertically too: every path ends, and every 찾기 starts, at the same x in every card
  // (a manual path's extra 자동 button is the only exception).
  const edges = await page.evaluate(() => [...document.querySelectorAll('#provider-settings .provider-path-edit')]
    .filter(edit => edit.offsetParent && !edit.querySelector('[data-provider-control$=":clear"]'))
    .map(edit => ({ input: edit.querySelector('input').getBoundingClientRect().right, pick: edit.querySelector('[data-provider-control$=":pick"]').getBoundingClientRect().left })));
  assert.ok(edges.length >= 6 && edges.every(edge => Math.abs(edge.input - edges[0].input) < 1 && Math.abs(edge.pick - edges[0].pick) < 1), JSON.stringify(edges));
  assert.notEqual(await page.locator('.provider-dependency-version').first().evaluate(el => getComputedStyle(el).borderTopStyle), 'none', 'A fixed version keeps its box');
  await page.screenshot({ path: path.join(evidence, 'dependencies-aligned.png') });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: dependencies.map(item =>
    item.id === 'pyyaml' ? { id: item.id, kind: item.kind, required: item.required } : item) });
  assert.match(await editor.locator('[data-dependency-error="python"]').textContent(), /선택한 Python 환경에서 PyYAML/);
  const originalViewport = page.viewportSize();
  for (const viewport of [{ width: 360, height: 556 }, { width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    // Each software row, like each provider card, is fully visible once scrolled to; a short half-width card stacks
    // the version above the path, so all four rows together may need scrolling.
    for (const row of await editor.locator('.provider-dependency-row').all()) {
      await row.scrollIntoViewIfNeeded();
      for (const control of await row.locator('select, input, button').all()) {
        const box = await control.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width + 1, 'Dependency controls fit the narrow settings panel');
        assert.ok(box.y >= 0 && box.y + box.height <= viewport.height + 1, 'Dependency controls remain visible ' + JSON.stringify({ viewport, box }));
      }
    }
    assert.equal(await page.locator('.provider-factory-row').evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Factory card has no horizontal overflow');
    for (const id of ['python', 'git', 'node', 'npm']) {
      assert.ok((await input(id).boundingBox()).width >= 120, 'Path input stays usable within a narrow card');
    }
    assert.equal(await page.locator('[data-provider-control="dependencies:detect"]').evaluate(el => el.parentElement.dataset.group), 'factory', 'Detect again sits on the Agent Factory group title');
    await page.screenshot({ path: path.join(evidence, 'dependencies-' + viewport.width + '.png') });
  }
  await page.setViewportSize(originalViewport);
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  await page.screenshot({ path: path.join(evidence, 'dependencies-ready.png') });
  for (const mode of ['light', 'high-contrast']) {
    const previous = await page.evaluate(mode => {
      const previous = { style: document.documentElement.getAttribute('style'), classes: document.body.className };
      document.body.classList.add('vscode-' + mode);
      const light = mode === 'light';
      for (const [key, value] of Object.entries({
        '--vscode-editor-background': light ? '#ffffff' : '#000000', '--vscode-editorWidget-background': light ? '#f3f3f3' : '#000000',
        '--vscode-foreground': light ? '#222222' : '#ffffff', '--vscode-editor-foreground': light ? '#222222' : '#ffffff',
        '--vscode-descriptionForeground': light ? '#555555' : '#ffffff', '--vscode-input-background': light ? '#ffffff' : '#000000',
        '--vscode-input-foreground': light ? '#222222' : '#ffffff', '--vscode-panel-border': light ? '#888888' : '#ffffff',
        '--vscode-button-secondaryBackground': light ? '#e5e5e5' : '#222222', '--vscode-button-secondaryForeground': light ? '#222222' : '#ffffff'
      })) document.documentElement.style.setProperty(key, value);
      return previous;
    }, mode);
    await input('git').focus();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.providerControl), 'dependency:git:input');
    await page.screenshot({ path: path.join(evidence, 'dependencies-' + mode + '.png') });
    await page.evaluate(previous => {
      document.documentElement.style.cssText = previous.style || '';
      document.body.className = previous.classes;
    }, previous);
  }
  // The plugin's test tools are optional software rows of the Agent Factory card; opening the tab checked them once.
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'providers.testTools.detect').length), 2, 'Opening the tab and Detect again each checked once');
  await emit({ type: 'providers.testTools', busy: true });
  assert.deepEqual(await editor.locator('[data-dependency="playwright"], [data-dependency="chromium"]').allTextContents(), ['Playwright 확인 중…', 'Chromium 확인 중…']);
  await emit({ type: 'providers.testTools', busy: false, tools: [
    { id: 'playwright', available: true, version: '1.61.1', path: '/home/user/.agent-factory/tools/testing/node_modules/playwright' },
    { id: 'chromium', available: false, error: 'Node.js and Playwright are required' }
  ] });
  assert.equal(await editor.locator('[data-dependency="playwright"]').textContent(), 'Playwright 1.61.1');
  assert.equal(await input('playwright').inputValue(), '/home/user/.agent-factory/tools/testing/node_modules/playwright');
  assert.equal(await control('playwright', 'install').count(), 0, 'An installed tool offers no install');
  // Detection and install come first; 찾기·저장 replaces a detection that failed, and 자동 returns to it.
  assert.equal(await control('playwright', 'pick').isVisible(), true);
  assert.equal(await control('playwright', 'save').isVisible(), true);
  assert.equal(await control('playwright', 'clear').count(), 0, 'A detected path has nothing to return to');
  assert.equal(await editor.locator('[data-dependency="chromium"]').textContent(), 'Chromium 없음');
  assert.equal(await editor.locator('[data-dependency="chromium"]').getAttribute('data-state'), 'optional-missing', 'A missing test tool is not an error');
  const toolInstall = control('chromium', 'install');
  await toolInstall.click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.testTools.setup' });
  assert.equal(await toolInstall.textContent(), '설치 중…');
  await emit({ type: 'providers.testTools', busy: true });
  assert.equal(await toolInstall.getAttribute('aria-busy'), 'true');
  await page.screenshot({ path: path.join(evidence, 'test-tools-installing.png') });
  await emit({ type: 'providers.testTools', busy: false, tools: [
    { id: 'playwright', available: true, version: '1.61.1', path: '/home/user/.agent-factory/tools/testing/node_modules/playwright' },
    { id: 'chromium', available: true, version: '149.0.7827.55', path: '/home/user/.cache/ms-playwright/chromium-1200/chrome-linux/chrome' }
  ] });
  assert.equal(await editor.locator('[data-dependency="chromium"]').textContent(), 'Chromium 149.0.7827.55');
  // Test tool rows have the same shape as the other software rows.
  const shape = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    return { chromium: box('[data-provider-control="dependency:chromium:input"]').right, npm: box('[data-provider-control="dependency:npm:input"]').right,
      chromiumPick: box('[data-provider-control="dependency:chromium:pick"]').left, npmPick: box('[data-provider-control="dependency:npm:pick"]').left };
  });
  assert.ok(Math.abs(shape.chromium - shape.npm) < 1 && Math.abs(shape.chromiumPick - shape.npmPick) < 1, JSON.stringify(shape));
  // A path chosen by hand is saved like any other row, and 자동 returns it to detection.
  await input('chromium').fill('/opt/chrome/chrome');
  await control('chromium', 'save').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.configure', dependency: 'chromium', path: '/opt/chrome/chrome' });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  await emit({ type: 'providers.testTools', busy: false, tools: [
    { id: 'playwright', available: true, version: '1.61.1', path: '/home/user/.agent-factory/tools/testing/node_modules/playwright' },
    { id: 'chromium', available: true, version: '150.0.1.0', path: '/opt/chrome/chrome', configuredPath: '/opt/chrome/chrome' }
  ] });
  assert.equal(await input('chromium').inputValue(), '/opt/chrome/chrome');
  await control('chromium', 'clear').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.configure', dependency: 'chromium', path: '' });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  await emit({ type: 'providers.testTools', busy: false, tools: [
    { id: 'playwright', available: true, version: '1.61.1', path: '/home/user/.agent-factory/tools/testing/node_modules/playwright' },
    { id: 'chromium', available: true, version: '149.0.7827.55', path: '/home/user/.cache/ms-playwright/chromium-1200/chrome-linux/chrome' }
  ] });
  // Missing software is installed together into the recommended tools folder, without administrator rights.
  const root = '/home/user/.agent-factory/tools';
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], managed: { root, state: 'ready' },
    dependencies: dependencies.map(item => item.id === 'git' || item.id === 'npm' || item.id === 'pyyaml' ? { id: item.id, kind: item.kind, required: item.required } : item) });
  for (const id of ['git', 'npm', 'python']) {
    await control(id, 'install').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.managed.install' }, id + ' installs into the recommended folder');
  }
  assert.equal(await control('node', 'install').count(), 0, 'Installed software offers no install');
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], managed: { root, state: 'installing', step: 'environment' },
    dependencies: dependencies.map(item => item.id === 'git' ? { id: item.id, kind: item.kind, required: item.required } : item) });
  assert.equal(await editor.locator('[data-managed-state="installing"]').textContent(), '/home/user/.agent-factory/tools에 Python·Git·Node.js·PyYAML 설치 중…');
  assert.equal(await control('git', 'install').getAttribute('aria-busy'), 'true');
  await page.screenshot({ path: path.join(evidence, 'managed-installing.png') });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], managed: { root, state: 'failed', error: 'Download failed (503)' },
    dependencies: dependencies.map(item => item.id === 'git' ? { id: item.id, kind: item.kind, required: item.required } : item) });
  assert.match(await editor.locator('[data-managed-state="failed"]').textContent(), /권장 경로에 설치하지 못했습니다: Download failed \(503\)/);
  await page.locator('[data-provider-control="managed:retry"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.managed.install' });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], managed: { root, state: 'ready' }, dependencies });
  assert.equal(await editor.locator('[data-managed-state]').count(), 0, 'A finished install leaves no status line');
  // A downloaded Chromium that cannot start installs its Linux system libraries in the visible terminal instead.
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: ['browser-libraries'], dependencies });
  await emit({ type: 'providers.testTools', busy: false, tools: [
    { id: 'playwright', available: true, version: '1.61.1', path: '/home/user/.agent-factory/tools/testing/node_modules/playwright' },
    { id: 'chromium', available: false, systemLibraries: true, error: 'chrome-headless-shell: error while loading shared libraries: libnspr4.so' }
  ] });
  await control('chromium', 'install').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.setup', targets: ['browser-libraries'] });
  await emit({ type: 'providers.testTools', busy: false, tools: [
    { id: 'playwright', available: true, version: '1.61.1', path: '/home/user/.agent-factory/tools/testing/node_modules/playwright' },
    { id: 'chromium', available: true, version: '149.0.7827.55', path: '/home/user/.cache/ms-playwright/chromium-1200/chrome-linux/chrome' }
  ] });
  await page.screenshot({ path: path.join(evidence, 'dependency-installs.png') });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  assert.equal(await page.locator('#provider-settings .provider-progress').count(), 0);
  await emit({ type: 'providers.testTools', busy: false, error: 'Runtime unavailable' });
  assert.equal(await editor.locator('[data-dependency-error="testTools"]').textContent(), 'Runtime unavailable');
  assert.equal(await editor.locator('[data-dependency="chromium"]').textContent(), 'Chromium 149.0.7827.55', 'A failed recheck keeps the last known tools');
  // The Agent Factory copy chats actually run is shown read-only in the path column; a missing one says why.
  const runtimePath = '/home/user/.claude/plugins/cache/agent-factory/agent-factory/1.0.31';
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies, runtime: { path: runtimePath } });
  const runtimeBox = page.locator('[data-provider-control="factory-runtime-path"]');
  assert.equal(await runtimeBox.textContent(), runtimePath);
  assert.equal(await runtimeBox.evaluate(el => el.tagName), 'SPAN', 'The runtime path is read-only');
  // The plugin card holds only read-only paths: they start in the path column with the inputs' text inset and run to the
  // card's edge (where the other cards' last button ends) instead of leaving empty action columns.
  const readOnly = await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const inset = selector => { const el = document.querySelector(selector), style = getComputedStyle(el); return parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth); };
    return { path: box('[data-provider-control="factory-runtime-path"]').right, input: box('[data-provider-control="dependency:npm:save"]').right,
      left: box('[data-provider-control="factory-runtime-path"]').left, inputLeft: box('[data-provider-control="dependency:npm:input"]').left,
      pathInset: inset('[data-provider-control="factory-runtime-path"]'), inputInset: inset('[data-provider-control="dependency:npm:input"]') };
  });
  assert.ok(Math.abs(readOnly.path - readOnly.input) < 1 && Math.abs(readOnly.left - readOnly.inputLeft) < 1
    && Math.abs(readOnly.pathInset - readOnly.inputInset) < 0.5, JSON.stringify(readOnly));
  assert.equal(await page.locator('.provider-factory-row [data-provider-control="factory-runtime-path"] ~ button').count(), 0);
  const runtimeColumns = await page.evaluate(() => ({
    runtime: document.querySelector('[data-provider-control="factory-runtime-path"]').getBoundingClientRect(),
    python: document.querySelector('[data-provider-control="dependency:python:input"]').getBoundingClientRect(),
    version: document.querySelector('[data-provider-control="factory-install-version-select"]').getBoundingClientRect()
  }));
  assert.ok(Math.abs(runtimeColumns.runtime.left - runtimeColumns.python.left) < 1 && Math.abs(runtimeColumns.runtime.top - runtimeColumns.version.top) < 1,
    'The runtime path sits beside the plugin version, in the path column ' + JSON.stringify(runtimeColumns));
  await page.screenshot({ path: path.join(evidence, 'runtime-path.png') });
  // Each provider's own plugin copy is listed read-only in the same version and path columns.
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies, runtime: { path: runtimePath, copies: [
    { provider: 'claude', version: '1.0.31', path: '/home/user/.claude/plugins/cache/agent-factory/agent-factory/1.0.31' },
    { provider: 'codex', version: '1.0.31+codex.20261018192038', path: '/home/user/.codex/plugins/cache/agent-factory/agent-factory/1.0.31+codex.20261018192038' },
    { provider: 'antigravity', version: '1.0.31' }
  ], toolServer: 'present' } });
  const copies = editor.locator('.provider-plugin-copy');
  assert.deepEqual(await copies.locator('.provider-dependency-state:not([data-dependency="tool-server"])').allTextContents(), ['Claude Code용 1.0.31', 'Codex용 1.0.31', 'Antigravity용 1.0.31'],
    'Copies read as Agent Factory for each provider, not as the provider itself');
  // Agent Factory's own card comes first; the external CLIs follow under their group title.
  assert.equal(await page.locator('[data-group="external"] .provider-group-title').textContent(), '외부 공급자');
  const order = await page.evaluate(() => {
    const top = selector => document.querySelector(selector).getBoundingClientRect().top;
    return { factory: top('[data-factory-card="testing"]'), title: top('[data-group="external"]'), first: top('.provider-row:not(.provider-factory-card)') };
  });
  assert.ok(order.factory < order.title && order.title < order.first, JSON.stringify(order));
  assert.equal(await page.locator('[data-provider-control="plugin-copy:codex"]').textContent(), '/home/user/.codex/plugins/cache/agent-factory/agent-factory/1.0.31+codex.20261018192038');
  assert.equal(await page.locator('[data-provider-control="plugin-copy:antigravity"]').getAttribute('data-state'), 'missing');
  assert.equal(await copies.locator('button').count(), 0, 'Plugin copies are read-only');
  // Every run uses the one tool server of the copy chats run, so only that row tells its state.
  assert.equal(await copies.locator('[data-dependency="tool-server"]').count(), 0);
  assert.equal(await runtimeBox.locator('.provider-runtime-text').textContent(), runtimePath);
  assert.equal(await runtimeBox.locator('[data-dependency="tool-server"]').textContent(), '도구 서버');
  const copyEdges = await page.evaluate(() => ({
    copy: document.querySelector('[data-provider-control="plugin-copy:claude"]').getBoundingClientRect(),
    input: document.querySelector('[data-provider-control="dependency:python:input"]').getBoundingClientRect(),
    edge: document.querySelector('[data-provider-control="dependency:python:save"]').getBoundingClientRect()
  }));
  assert.ok(Math.abs(copyEdges.copy.left - copyEdges.input.left) < 1 && Math.abs(copyEdges.copy.right - copyEdges.edge.right) < 1, JSON.stringify(copyEdges));
  await page.screenshot({ path: path.join(evidence, 'plugin-copies.png') });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies, runtime: { path: runtimePath, toolServer: 'outdated' } });
  assert.equal(await runtimeBox.locator('[data-dependency="tool-server"]').textContent(), '도구 서버 없음 · 플러그인 업데이트 중');
  assert.equal(await runtimeBox.locator('[data-dependency="tool-server"]').getAttribute('data-state'), 'missing');
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies, runtime: { error: 'Agent Factory plugin not found' } });
  assert.equal(await runtimeBox.textContent(), 'Agent Factory plugin not found');
  assert.equal(await runtimeBox.getAttribute('data-state'), 'missing');
  // Leave the reported state on screen for the captured page.
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: {
    codex: { cli: '0.163.0', pluginError: stale },
    claude: { cli: '2.1.304', plugin: '1.0.31', pluginCurrent: true },
    antigravity: { cli: '1.4.3', plugin: '1.0.31', pluginCurrent: true }
  } });
}

module.exports = { checkProviderVersions };
