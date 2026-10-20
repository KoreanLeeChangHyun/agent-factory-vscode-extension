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
      post({ type: 'control.home.state', resources: [], pinned: [], recent: [] });
    });
    assert.equal(await page.locator('#control-home-project').textContent(), '제어화면 프로젝트');
    assert.deepEqual(await page.locator('.control-home-group h2').allTextContents(), ['작업', '현황', '자료']);
    assert.deepEqual((await page.locator('[data-control-open] span').allTextContents()).map(value => value.trim()), ['지휘자', '수행자', '대시보드', '로그', '문서', '노트']);
    assert.equal(await page.locator('[data-control-open] svg[aria-hidden="true"]').count(), 6);
    assert.equal(await page.locator('#control-home-status').isVisible(), false);
    const centered = await page.locator('.control-home-content').boundingBox();
    assert.ok(Math.abs(centered.x + centered.width / 2 - width / 2) <= 1, 'project content is horizontally centered');
    const bounds = await page.locator('[data-control-open]').evaluateAll(buttons => buttons.map(button => {
      const r = button.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }));
    assert.ok(bounds.every(r => r.left >= 0 && r.right <= width), 'every launcher button fits the editor width');
    if (width >= 465) assert.ok(bounds.every(r => r.top >= 0 && r.bottom <= height), 'primary buttons fit the short editor');
    for (const view of views) {
      const button = page.locator('[data-control-open="' + view + '"]');
      const before = await page.evaluate(() => window.sentMessages.length);
      await button.focus(); await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(before => window.sentMessages.slice(before).filter(message => message.type === 'control.view.open'), before), [{ type: 'control.view.open', view }]);
      assert.equal(await page.locator('#control-launcher').isVisible(), true, 'opening another editor leaves the launcher in place');
    }
    await page.screenshot({ path: path.join(artifact, 'launcher-' + width + '.png') });
  }
  // Metadata-shaped resources exercise real protocol actions without creating runtime sessions.
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
  const post = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const doc = { kind: 'document', source: 'project', path: 'docs/design.md', title: '<script>화면 설계</script>', detail: 'project · docs/design.md' };
  const note = { kind: 'note', scope: 'workspace', id: 'note-a', title: '설계 메모', detail: '워크스페이스 · 디자인' };
  const folder = { kind: 'folder', path: 'docs', title: 'docs', detail: 'docs' };
  const key = item => item.kind === 'document' ? JSON.stringify([item.kind, item.source, item.path]) : item.kind === 'note' ? JSON.stringify([item.kind, item.scope, item.id]) : JSON.stringify([item.kind, item.path]);
  const state = { type: 'control.home.state', resources: [doc, note], pinned: [folder], recent: [note, doc] };
  await post({ type: 'control.center.project', projectRoot: '/projects/제어화면 프로젝트', view: 'home' });
  await post(state);
  assert.equal(await page.locator('#control-home-attention').count(), 0);
  assert.equal(await page.locator('#control-home-progress').count(), 0);
  assert.equal(await page.locator('#control-home-recent-list .control-home-row').count(), 2);
  assert.equal(await page.locator('#control-home-recent-list script').count(), 0, 'resource titles are inert text');
  await page.locator('#control-home-query').fill('design.md');
  assert.equal(await page.locator('#control-home-matches .control-home-row').count(), 1);
  const result = page.locator('#control-home-matches .control-home-resource');
  await result.focus(); await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.home.open').at(-1)), { type: 'control.home.open', key: key(doc) });
  await post(structuredClone(state));
  assert.equal(await result.evaluate(element => element === document.activeElement), true, 'metadata refresh preserves focus');
  await page.locator('#control-home-matches .control-home-pin').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.home.pin').at(-1)), { type: 'control.home.pin', key: key(doc), pinned: true });
  state.pinned.push(doc); await post(state);
  assert.equal(await page.locator('#control-home-matches .control-home-pin').getAttribute('aria-pressed'), 'true');
  await page.locator('#control-home-matches .control-home-pin').click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.home.pin').at(-1).pinned), false);
  await page.locator('#control-home-query').fill('메모');
  assert.equal(await page.locator('#control-home-matches .control-home-row').count(), 1);
  await page.locator('#control-home-query').fill('없는 자료');
  assert.match(await page.locator('#control-home-matches').textContent(), /일치하는/);
  await page.locator('#control-home-query').fill('');
  assert.equal(await page.locator('#control-home-search-results').isVisible(), false);
  for (const section of ['general', 'providers']) {
    await page.locator('[data-home-settings="' + section + '"]').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.home.settings').at(-1)), { type: 'control.home.settings', section });
  }
  await page.locator('#control-home-add-folder').click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'control.home.folder')));
  for (const [width, height] of [[1280, 860], [721, 402], [465, 556], [320, 402]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.locator('#control-launcher').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, 'resources fit ' + width);
    await page.locator('#control-home-query').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(artifact, 'resources-' + width + '.png') });
  }
  state.recent = Array.from({ length: 75 }, (_, index) => ({ ...note, id: 'note-' + index, title: '메모 ' + index }));
  await post(state);
  assert.equal(await page.locator('#control-home-recent-list .control-home-row').count(), 75, 'all visits remain available');
  assert.equal(await page.locator('#control-home-recent-list').evaluate(element => element.scrollHeight > element.clientHeight), true);
  await post({ ...state, error: 'Read failed' });
  assert.match(await page.locator('#control-home-status').textContent(), /Read failed/);
  await page.locator('#control-home-refresh').click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'control.home.request')));
  state.recent = [note, doc]; await post(state);
  assert.equal(await page.locator('#control-home-status').isVisible(), false);
  for (const [theme, background, foreground] of [['vscode-light', '#ffffff', '#333333'], ['vscode-high-contrast', '#000000', '#ffffff']]) {
    await page.setViewportSize({ width: 795, height: 700 });
    await page.evaluate(({ theme, background, foreground }) => {
      document.body.className = theme;
      document.documentElement.style.setProperty('--vscode-editor-background', background);
      document.documentElement.style.setProperty('--vscode-foreground', foreground);
      document.documentElement.style.setProperty('--vscode-focusBorder', '#007acc');
    }, { theme, background, foreground });
    await page.locator('[data-control-open="flow"]').focus();
    assert.notEqual(await page.locator('[data-control-open="flow"]').evaluate(element => getComputedStyle(element).outlineStyle), 'none');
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
      assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'docs.read.request' && message.path === 'docs/design.md' && message.recordRecent === true)));
    }
    if (view === 'notes') {
      assert.equal(await page.locator('#notes-panel').getAttribute('role'), null, 'notes are a screen rather than a dialog');
      assert.equal(await page.locator('#notes-close').count(), 0, 'the VS Code tab owns closing');
      assert.equal(await page.locator('.maestro-header').isVisible(), false);
      const postNote = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
      await postNote({ type: 'control.notes.select', scope: 'global', id: 'saved-note' });
      await postNote({ type: 'notes.list.result', scope: 'global', notes: [{ id: 'saved-note', title: '고정 노트', body: '기존 내용', revision: 1 }], folders: [] });
      assert.equal(await page.locator('#notes-body').inputValue(), '기존 내용');
      assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'control.home.visit' && message.id === 'saved-note')));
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
  console.log('Control home: resource search, pins, truthful visits, exact document/note navigation, draft preservation, safe text, focus, uncapped lists, retry, themes and responsive layout passed.');
}
module.exports = { checkControlLauncher };
