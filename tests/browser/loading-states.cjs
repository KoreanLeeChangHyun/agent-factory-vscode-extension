const assert = require('node:assert/strict');

// Shared loading states (static/js/loading-state.js) where the chat uses them: a list's first open is a labelled skeleton,
// a reopen keeps what is shown and only marks it as refreshing, each state is released by its data, and the shimmer stops
// for reduced motion and while the view is hidden. The tab's first loading screen is tab-loading.cjs, the running glyph
// main-progress.cjs.
async function checkLoadingStates(page) {
  const emit = message => page.evaluate(message => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, message);
  const loading = scope => page.evaluate(scope => {
    const kinds = '.af-skeleton, .af-loading, [data-af-refreshing], [data-af-refresh-bar]', root = document.querySelector(scope);
    return root.querySelectorAll(kinds).length + Number(root.matches(kinds));
  }, scope);
  const shimmer = () => page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('#session-list .af-skeleton-bar'));
    return [style.animationName, style.animationPlayState];
  });
  const setHidden = hidden => page.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  const list = page.locator('#session-list'), items = list.locator('.session-item');
  const sessions = Array.from({ length: 14 }, (_, index) => ({ agentId: 'main-session-' + String(index + 1).padStart(2, '0') }));
  // The list's scrolling box: the list itself or the menu around it.
  const scroll = top => list.evaluate((node, top) => {
    while (node && !(node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'visible')) node = node.parentElement;
    if (node && top !== undefined) node.scrollTop = top;
    return node ? node.scrollTop : undefined;
  }, top);

  for (const [theme, width] of [['vscode-dark', 795], ['vscode-light', 795], ['vscode-dark', 360]]) {
    const at = theme + ' ' + width + ': ';
    await page.setViewportSize({ width, height: 760 });
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await page.evaluate(theme => document.body.classList.add(theme), theme);
    await emit({ type: 'host.initialize', panelId: 'loading-states', role: 'main', botsEnabled: false, runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
    await emit({ type: 'run.state', running: false });

    // First open: a skeleton whose shimmer follows the view and the person's motion setting.
    await emit({ type: 'sessions.open' });
    assert.equal(await list.locator('.af-skeleton').count(), 1, at + 'the first open is a skeleton');
    assert.ok(await list.locator('.af-skeleton').getAttribute('aria-label'), at + 'the skeleton says what is loading');
    assert.deepEqual(await shimmer(), ['af-loading-shimmer', 'running']);
    await setHidden(true);
    assert.deepEqual(await shimmer(), ['af-loading-shimmer', 'paused'], at + 'a hidden view pauses');
    await setHidden(false);
    assert.deepEqual(await shimmer(), ['af-loading-shimmer', 'running'], at + 'a visible one resumes');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal((await shimmer())[0], 'none', at + 'reduced motion stops the shimmer');
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    await emit({ type: 'sessions.list', sessions });
    assert.equal(await items.count(), 14);
    assert.equal(await loading('#session-menu'), 0, at + 'the list releases its skeleton');

    // Reopening keeps the list and its scroll, and marks it as refreshing until the new list arrives.
    const scrolled = await scroll(120);
    assert.ok(scrolled > 0, at + 'the list scrolls');
    await emit({ type: 'sessions.open' });
    assert.equal(await items.count(), 14, at + 'reopening keeps the listed sessions');
    assert.equal(await list.getAttribute('aria-busy'), 'true');
    assert.equal(await page.locator('#session-menu').getAttribute('data-af-refresh-bar'), 'true', at + 'the bar sits on the scrolled menu, visible at its top');
    await emit({ type: 'sessions.list', sessions });
    assert.equal(await loading('#session-menu'), 0, at + 'the refresh is released');
    assert.equal(await list.getAttribute('aria-busy'), null);
    assert.equal(await scroll(), scrolled, at + 'the refresh keeps the scroll');
    await page.keyboard.press('Escape');
  }

  // The settings window: providers wait as a skeleton, not as "not installed", and are usable once their status arrives.
  await page.setViewportSize({ width: 795, height: 760 });
  await page.goto(new URL('/center?view=home&lang=ko', page.url()).href);
  await page.locator('#settings-tab-providers').click();
  assert.equal(await page.locator('#provider-settings .af-skeleton[aria-label="감지 중…"]').count(), 1, 'providers wait as a skeleton');
  await emit({ type: 'providers.status', busy: false, versions: { codex: { cli: '0.159.2', plugin: '1.0.31', pluginCurrent: true } },
    providers: [{ id: 'codex', detected: true, path: '/home/user/.local/bin/codex', source: 'path' }, { id: 'claude', detected: false }, { id: 'antigravity', detected: false }] });
  assert.equal(await loading('#provider-settings'), 0, 'providers arrived');
  assert.ok(await page.locator('#provider-settings select, #provider-settings button').count() > 0, 'provider controls are usable');
}

module.exports = { checkLoadingStates };
