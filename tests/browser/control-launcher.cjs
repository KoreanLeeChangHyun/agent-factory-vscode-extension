const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkControlLauncher(page) {
  const artifact = artifactDirectory('control-launcher', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifact, { recursive: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const views = ['flow', 'performers', 'dashboard', 'logs', 'docs', 'notes'];
  const feature = { flow: '#control-flow', performers: '#domain-center', dashboard: '#control-dashboard', logs: '#control-logs', docs: '#control-docs', notes: '#notes-panel' };
  for (const [width, height] of [[1280, 860], [721, 402], [465, 556], [320, 402]]) {
    await page.setViewportSize({ width, height });
    await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
    assert.equal(await page.locator('.maestro-views').count(), 0, 'the old tabs are removed');
    assert.equal(await page.locator('.maestro-header').isVisible(), false);
    await page.evaluate(() => {
      const post = data => window.dispatchEvent(new MessageEvent('message', { data }));
      post({ type: 'control.center.project', projectRoot: '/projects/제어화면 프로젝트', view: 'home' });
      post({ type: 'control.home.state', summary: { running: 0, waiting: 0, failed: 0 } });
    });
    assert.equal(await page.locator('#control-home-project').textContent(), '제어화면 프로젝트');
    assert.deepEqual(await page.locator('.control-home-group h2').allTextContents(), ['작업', '현황', '자료']);
    assert.deepEqual((await page.locator('.control-home-link span').allTextContents()).map(value => value.trim()), ['지휘자', '수행자', '대시보드', '로그', '문서', '노트']);
    assert.equal(await page.locator('.control-home-link svg[aria-hidden="true"]').count(), 6);
    assert.equal(await page.locator('#control-home-status').isVisible(), false);
    const centered = await page.locator('.control-home-content').boundingBox();
    assert.ok(Math.abs(centered.x + centered.width / 2 - width / 2) <= 1, 'project content is horizontally centered');
    const bounds = await page.locator('.control-home-link').evaluateAll(buttons => buttons.map(button => {
      const r = button.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }));
    assert.ok(bounds.every(r => r.left >= 0 && r.right <= width), 'every launcher button fits the editor width');
    if (width >= 465) assert.ok(bounds.every(r => r.top >= 0 && r.bottom <= height), 'primary buttons fit the short editor');
    for (const view of views) {
      const button = page.locator('.control-home-link[data-control-open="' + view + '"]');
      const before = await page.evaluate(() => window.sentMessages.length);
      await button.focus(); await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(before => window.sentMessages.slice(before).filter(message => message.type === 'control.view.open'), before), [{ type: 'control.view.open', view }]);
      assert.equal(await page.locator('#control-launcher').isVisible(), true, 'opening another editor leaves the launcher in place');
    }
    await page.screenshot({ path: path.join(artifact, 'launcher-' + width + '.png') });
  }
  // The home receives counts only. Per-request records stay in the feature panels.
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
  const post = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await post({ type: 'control.center.project', projectRoot: '/projects/제어화면 프로젝트', view: 'home' });
  assert.deepEqual(await page.locator('[data-home-summary] strong').allTextContents(), ['—', '—', '—'], 'initial unknown state is never a fake zero');
  const state = { type: 'control.home.state', summary: { running: 3, waiting: 2, failed: 1 } };
  await post(state);
  for (const id of ['control-home-query', 'control-home-pinned', 'control-home-recent', 'control-home-attention', 'control-home-progress']) assert.equal(await page.locator('#' + id).count(), 0);
  assert.deepEqual(await page.locator('[data-home-summary] strong').allTextContents(), ['3', '2', '1']);
  assert.deepEqual(await page.locator('[data-home-summary] span').allTextContents(), ['실행 중', '응답 대기', '오류']);
  const buttons = page.locator('[data-home-summary]');
  for (const [index, view] of ['flow', 'flow', 'logs'].entries()) {
    await buttons.nth(index).focus(); await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.view.open').at(-1)), { type: 'control.view.open', view });
  }
  await post(structuredClone(state));
  assert.equal(await buttons.nth(2).evaluate(element => element === document.activeElement), true, 'live summary preserves keyboard focus');
  // Historical task/request messages must never alter the aggregate counts or introduce detail rows.
  await post({ type: 'requests.state', requests: Array.from({ length: 138 }, (_, id) => ({ id, stage: 'result-check', next: 'user' })) });
  assert.deepEqual(await page.locator('[data-home-summary] strong').allTextContents(), ['3', '2', '1']);
  for (const section of ['general', 'providers']) {
    await page.locator('[data-home-settings="' + section + '"]').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.home.settings').at(-1)), { type: 'control.home.settings', section });
  }
  for (const [width, height] of [[1280, 860], [721, 402], [465, 556], [320, 402]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.locator('#control-launcher').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, 'summary fits ' + width);
    const summaryBox = await page.locator('#control-home-summary').boundingBox();
    assert.ok(summaryBox.y >= 0 && summaryBox.y + summaryBox.height <= height, 'summary fits vertically ' + width);
    await page.screenshot({ path: path.join(artifact, 'summary-' + width + '.png') });
  }
  await post({ type: 'control.home.state', error: 'Read failed <script>unsafe</script>' });
  assert.match(await page.locator('#control-home-status').textContent(), /Read failed <script>unsafe<\/script>/);
  assert.equal(await page.locator('#control-home-status script').count(), 0);
  assert.deepEqual(await page.locator('[data-home-summary] strong').allTextContents(), ['—', '—', '—'], 'failed reads cannot masquerade as current counts');
  await page.locator('#control-home-refresh').click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'control.home.request')));
  await post(state);
  assert.equal(await page.locator('#control-home-status').isVisible(), false);
  await post({ type: 'control.home.state', summary: { running: 0, waiting: 0, failed: 0 } });
  assert.deepEqual(await page.locator('[data-home-summary] strong').allTextContents(), ['0', '0', '0'], 'an empty project has real zero counts');
  for (const [theme, background, foreground] of [['vscode-light', '#ffffff', '#333333'], ['vscode-high-contrast', '#000000', '#ffffff']]) {
    await page.setViewportSize({ width: 795, height: 700 });
    await page.evaluate(({ theme, background, foreground }) => {
      document.body.className = theme;
      document.documentElement.style.setProperty('--vscode-editor-background', background);
      document.documentElement.style.setProperty('--vscode-foreground', foreground);
      document.documentElement.style.setProperty('--vscode-focusBorder', '#007acc');
    }, { theme, background, foreground });
    await page.locator('.control-home-link[data-control-open="flow"]').focus();
    assert.notEqual(await page.locator('.control-home-link[data-control-open="flow"]').evaluate(element => getComputedStyle(element).outlineStyle), 'none');
    await page.screenshot({ path: path.join(artifact, 'launcher-' + theme + '.png') });
  }
  // Each editor starts on its bound screen without waiting for the host ready response.
  for (const view of views) {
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
      assert.equal(await page.locator('#notes-body').inputValue(), '창을 다시 열어도 초안을 보존합니다.');
      assert.match(await page.locator('#notes-status').textContent(), /초안|작업|저장/);
      const saved = await page.evaluate(() => window.saved);
      assert.equal(saved.controlView, 'notes');
      assert.equal(saved.noteDraft.body, '창을 다시 열어도 초안을 보존합니다.');
    }
    await page.screenshot({ path: path.join(artifact, 'screen-' + view + '.png') });
  }
  await page.goto(new URL('/?lang=ko', page.url()).href);
  for (const section of ['providers', 'general']) {
    await page.evaluate(section => window.dispatchEvent(new MessageEvent('message', { data: { type: 'settings.open', section } })), section);
    assert.equal(await page.locator('#status-settings').isVisible(), true);
    assert.equal(await page.locator('#settings-panel-' + section).isVisible(), true);
  }
  assert.deepEqual(errors, []);
  console.log('Control home: six independent panels, compact current-state summary, navigation, unknown/zero/error recovery, keyboard focus, themes and responsive layout passed.');
}
module.exports = { checkControlLauncher };
