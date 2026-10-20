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
  await page.locator('#status-settings-button').click();
  await page.locator('#ui-language').selectOption('ko');
  await page.locator('#settings-tab-providers').click();
  const editor = page.locator('.provider-dependency-editor');
  const selector = editor.locator('select');
  assert.equal(await editor.isVisible(), true, 'Software controls are available before dependency detection');
  await page.screenshot({ path: path.join(evidence, 'dependencies-initial.png') });
  await editor.locator('input').fill('/initial/python');
  await emit({ type: 'providers.setup.state', dependencies: [] });
  assert.equal(await editor.locator('input').inputValue(), '/initial/python', 'Detection failure preserves initial input');
  await editor.locator('input').fill('');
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
  assert.equal(await editor.locator('input').inputValue(), '', 'Even an empty unsaved draft survives initial detection');
  await emit({ type: 'providers.setup.state', dependencies: dependencies.map(item => item.id === 'python' ? { ...item, configuredPath: '/saved/python' } : item) });
  assert.equal(await editor.locator('input').inputValue(), '', 'Initial saved settings also preserve an unsaved draft');
  await page.locator('[data-provider-control="dependency:save"]').click();
  await emit({ type: 'providers.setup.state', dependencies });
  for (const id of ['python', 'git', 'node', 'npm']) {
    await selector.selectOption(id);
    assert.equal(await editor.locator('input').inputValue(), '/detected/' + (id === 'python' ? 'python3' : id));
    await emit({ type: 'providers.setup.state', dependencies: dependencies.map(item => item.id === id ? { ...item, configuredPath: '/saved/' + id } : item) });
    assert.equal(await editor.locator('input').inputValue(), '/saved/' + id, 'Saved path takes priority for ' + id);
    await emit({ type: 'providers.setup.state', dependencies });
  }
  assert.equal(await page.locator('[data-provider-control="dependencies:software"]').count(), 0, 'No extra expand action');
  assert.deepEqual(await page.locator('.provider-dependencies-title').allTextContents(), ['소프트웨어', '라이브러리']);
  assert.deepEqual(await page.locator('.provider-dependency').allTextContents(), ['Python 3.12.3', 'Git 2.43.0', 'Node.js 24.21.0', 'npm 11.19.0', 'PyYAML 6.0.1']);
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: dependencies.map(item =>
    item.id === 'git' || item.id === 'npm' ? { id: item.id, kind: item.kind, required: item.required } : item) });
  assert.equal(await page.locator('[data-dependency="git"]').textContent(), 'Git 없음');
  assert.equal(await page.locator('[data-dependency="git"]').getAttribute('data-state'), 'missing');
  assert.equal(await page.locator('[data-dependency="npm"]').getAttribute('data-state'), 'optional-missing');
  await selector.selectOption('git');
  assert.equal(await editor.locator('input').inputValue(), '', 'Missing software still has a manual input');
  // Rescanning dependencies is read-only and does not trigger provider/plugin installation.
  await page.locator('[data-provider-control="dependencies:detect"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.detect' });
  assert.equal(await page.locator('[data-provider-control="dependencies:detect"]').isDisabled(), true);
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  await selector.selectOption('git');
  await editor.locator('input').fill('/tools with spaces/git');
  await selector.selectOption('node');
  await editor.locator('input').fill('/draft/node');
  await selector.selectOption('git');
  await editor.locator('input').focus();
  await emit({ type: 'providers.auth', checking: false, signingIn: [], auth: {} });
  assert.equal(await editor.locator('input').inputValue(), '/tools with spaces/git');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.providerControl), 'dependency:input', 'Background provider status does not interrupt path entry');
  await editor.locator('input').press('Enter');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.configure', dependency: 'git', path: '/tools with spaces/git' });
  const configured = dependencies.map(item => item.id === 'git' ? { ...item, configuredPath: '/tools with spaces/git' } : item);
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: configured });
  assert.equal(await editor.locator('input').inputValue(), '/tools with spaces/git');
  await editor.locator('input').fill('/invalid/git');
  await page.locator('[data-provider-control="dependency:save"]').click();
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: configured,
    dependencyErrors: { git: '지정한 Git 실행 파일을 확인할 수 없습니다. 기존 설정을 유지했습니다.' } });
  assert.match(await editor.locator('.provider-error').textContent(), /기존 설정을 유지/);
  assert.equal(await editor.locator('input').inputValue(), '/invalid/git');
  await page.locator('[data-provider-control="dependency:clear"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.configure', dependency: 'git', path: '' });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  assert.equal(await editor.locator('input').inputValue(), '/detected/git', 'Automatic reset restores detection');
  await editor.locator('input').fill('/cancelled/git');
  await page.locator('[data-provider-control="dependency:pick"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'providers.dependencies.pick', dependency: 'git' });
  // Cancellation also returns setup state, so the editor becomes usable again.
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies });
  assert.equal(await page.locator('[data-provider-control="dependency:pick"]').isDisabled(), false);
  assert.equal(await editor.locator('input').inputValue(), '/cancelled/git', 'Picker cancellation preserves the draft');
  await page.locator('[data-provider-control="dependency:pick"]').click();
  await emit({ type: 'providers.setup.state', dependencies: dependencies.map(item => item.id === 'git' ? { ...item, configuredPath: '/picked/git' } : item) });
  assert.equal(await editor.locator('input').inputValue(), '/picked/git', 'Successful selection replaces the draft');
  await selector.selectOption('node');
  assert.equal(await editor.locator('input').inputValue(), '/draft/node');
  await page.locator('[data-provider-control="dependencies:library"]').click();
  assert.equal(await selector.inputValue(), 'python');
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: dependencies.map(item =>
    item.id === 'pyyaml' ? { id: item.id, kind: item.kind, required: item.required } : item) });
  assert.match(await editor.locator('.provider-error').textContent(), /선택한 Python 환경에서 PyYAML/);
  const originalViewport = page.viewportSize();
  for (const viewport of [{ width: 360, height: 556 }, { width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    await editor.locator('input').scrollIntoViewIfNeeded();
    for (const control of await editor.locator('input, select, button').all()) {
      const box = await control.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= viewport.width + 1, 'Dependency controls fit the narrow settings panel');
      assert.ok(box.y >= 0 && box.y + box.height <= viewport.height + 1, 'Dependency controls remain visible');
    }
    assert.equal(await page.locator('.provider-factory-row').evaluate(el => el.scrollWidth <= el.clientWidth), true, 'Factory card has no horizontal overflow');
    assert.ok((await editor.locator('input').boundingBox()).width >= 120, 'Path input stays usable within a narrow card');
    assert.equal(await page.locator('[data-provider-control="dependencies:detect"]').evaluate(el => el.parentElement.classList.contains('provider-row-head')), true);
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
    await editor.locator('input').focus();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.providerControl), 'dependency:input');
    await page.screenshot({ path: path.join(evidence, 'dependencies-' + mode + '.png') });
    await page.evaluate(previous => {
      document.documentElement.style.cssText = previous.style || '';
      document.body.className = previous.classes;
    }, previous);
  }
  // Leave the reported state on screen for the captured page.
  await emit({ type: 'providers.status', busy: false, errors: {}, providers, versions: {
    codex: { cli: '0.163.0', pluginError: stale },
    claude: { cli: '2.1.304', plugin: '1.0.31', pluginCurrent: true },
    antigravity: { cli: '1.4.3', plugin: '1.0.31', pluginCurrent: true }
  } });
}

module.exports = { checkProviderVersions };
