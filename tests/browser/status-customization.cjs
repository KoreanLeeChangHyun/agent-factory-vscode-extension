const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');

// Uses the real chat template/CSS and the existing fixture's VS Code state bridge.
// Exported separately so Main can also run this focused check in its browser fixture.
async function checkStatusCustomizationLayout(page) {
  // The free-floating companion can rest over the status bar after a resize; this layout check is about the status settings only.
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'bots.updated', enabled: false } })));
  const originalViewport = page.viewportSize();
  const originalItems = await page.evaluate(() => window.saved.statusItems ??
    Array.from(document.querySelectorAll('#status-bar [data-item-id]'), element => element.dataset.itemId));
  const settings = page.locator('#status-settings');
  const button = page.locator('#model-button');
  const layout = () => page.evaluate(() => {
    const rect = selector => {
      const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
      return { x, y, width, height };
    };
    return { composer: rect('.composer-region'), footer: rect('.status-footer') };
  });
  const sameLayout = (actual, expected) => {
    for (const element of ['composer', 'footer']) {
      for (const dimension of ['x', 'y', 'width', 'height']) {
        assert.ok(Math.abs(actual[element][dimension] - expected[element][dimension]) <= 1,
          `${element} ${dimension} must remain stable when customization opens/closes`);
      }
    }
  };
  const setItems = async items => {
    await page.evaluate(items => window.postMessage({ type: 'status.updated', items }, '*'), items);
    await page.waitForFunction(items => JSON.stringify(window.saved.statusItems) === JSON.stringify(items), items);
  };
  // This check edits the conductor status bar, which a Main chat shows in conductor mode.
  await page.evaluate(() => {
    const capabilities = { model: true, reasoning: true, goal: true, taskModes: ['direct', 'orchestrate'] };
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'runtime.updated', runtimeAvailable: true, capabilities: { submit: capabilities, send: capabilities } } }));
  });
  await page.evaluate(() => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'workUnits.summary', activeUnits: 0, totalCalled: 0 } }));
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'goal.updated', goal: { status: 'active', tokensUsed: 0, timeUsedSeconds: 0, tokenBudget: 1000 } } }));
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'usage.accounts', accounts: {
      codex: { weeklyUsedPercent: 60, weeklyResetsAt: Date.now() / 1000 + 86400, reportedAt: Date.now() },
      claude: { fiveHourUsedPercent: 72, fiveHourResetsAt: Date.now() / 1000 + 3600, weeklyUsedPercent: 25, reportedAt: Date.now() }
    } } }));
  });
  try {
    for (const width of [420, 900]) {
      await page.setViewportSize({ width, height: 740 });
      await setItems(['status', 'agents', 'project', 'branch', 'context', 'queue']);
      assert.equal(await settings.isHidden(), true);
      const before = await layout();
      await require('./settings-fit.cjs').openRecoveryPreferences(page, 'status');
      await page.locator("#settings-tab-status").click();
      await settings.locator('#settings-panel-status').evaluate(element => { element.scrollTop = 0; });
      const box = await settings.boundingBox();
      assert.ok(box && box.height > 200, 'Catalog must be usable, not squeezed into the footer track');
      assert.ok(box.x >= 0 && box.x + box.width <= width);
      assert.ok(box.y >= 0 && box.y + box.height <= before.footer.y + 1, 'Overlay must fit above the footer');
      sameLayout(await layout(), before);
      const appearance = await settings.evaluate(element => {
        const style = getComputedStyle(element);
        const panel = element.querySelector('#settings-panel-status');
        return {
          // Every row is either fully shown (the window grew to fit it) or, when the viewport is too short, reachable by scrolling.
          scrollable: panel.scrollHeight <= panel.clientHeight + 1 || ['auto', 'scroll'].includes(getComputedStyle(panel).overflowY),
          background: style.backgroundColor
        };
      });
      assert.ok(appearance.scrollable, 'All catalog rows must be shown or reachable by scrolling');
      assert.notEqual(appearance.background, 'rgba(0, 0, 0, 0)', 'Overlay must have an opaque themed surface');
      // Hit testing detects a panel painted behind the composer even when its box is correct.
      // The status bar tab's own first row; other tabs (e.g. General notifications) also hold checkboxes.
      const firstCheckbox = settings.locator('#settings-panel-status input[type="checkbox"]').first();
      assert.equal(await firstCheckbox.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) === element;
      }), true);
      const source = settings.locator('[data-scope="conductor"][data-item-id="agents"]');
      const target = settings.locator('[data-scope="conductor"][data-item-id="status"]');
      await source.dragTo(target, { targetPosition: { x: 12, y: 4 } });
      await page.waitForFunction(() => window.saved.statusItems[0] === 'agents');
      assert.deepEqual(await page.evaluate(() => window.saved.statusItems.slice(0, 2)), ['agents', 'status']);
      const down = settings.locator('[data-scope="conductor"][data-item-id="agents"] button').last();
      assert.equal(await down.locator('svg[aria-hidden="true"]').count(), 1);
      assert.equal((await down.textContent()).trim(), '');
      await down.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.saved.statusItems.slice(0, 2)), ['status', 'agents']);
      assert.equal(await settings.locator('[data-scope="conductor"][data-item-id="agents"] button').last().evaluate(element => document.activeElement === element), true);
      assert.ok(await settings.locator('[data-scope="conductor"][data-item-id="agents"]').evaluate(element => element.getBoundingClientRect().height < 60), 'Selected rows must stay compact');
      await settings.locator('[data-scope="conductor"][data-item-id="goalBudget"] input').scrollIntoViewIfNeeded();
      assert.equal(await settings.locator('.status-settings-heading').evaluate(element => {
        const rect = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(rect.x + 2, rect.y + rect.height / 2));
      }), true, 'Settings heading must stay visible while the content scrolls');
      assert.equal(await settings.locator('#settings-tab-bot').evaluate(element => {
        const rect = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), true, 'Settings tabs must stay clickable while the content scrolls');
      await settings.locator('[data-scope="conductor"][data-item-id="goalBudget"] input').check();
      assert.ok(await page.evaluate(() => window.saved.statusItems.includes('goalBudget')));
      assert.equal(await settings.locator('#settings-tab-usage, #account-usage').count(), 0, 'usage is available in the separate dashboard');
      await page.keyboard.press('Escape');
      assert.equal(await settings.isHidden(), true);
      assert.equal(await button.evaluate(element => document.activeElement === element), true);
      sameLayout(await layout(), before);
    }
  } finally {
    if (await settings.isVisible()) await page.locator('#status-settings-close').click();
    await setItems(originalItems);
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
}

module.exports = { checkStatusCustomizationLayout };

async function checkStatusAvailability(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const items = ['status', 'goalTokens', 'goalBudget', 'goalTime', 'contextUsed', 'weekly'];
  await emit({ type: 'host.initialize', role: 'main', conductorChat: true, runtimeAvailable: true, statusItems: items, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'goal.updated', goal: null });
  await require('./settings-fit.cjs').openRecoveryPreferences(page, 'status');
  await page.locator('#settings-tab-status').click();
  const bar = page.locator('#status-bar');
  // Unavailable metrics leave the status bar; the settings list keeps them, marked unavailable.
  for (const id of items.slice(1)) {
    assert.equal(await bar.locator(`[data-item-id="${id}"]`).count(), 0);
    assert.equal(await page.locator(`#status-settings [data-scope="conductor"][data-item-id="${id}"]`).getAttribute('data-available'), 'false');
  }
  assert.equal(await page.getByText('Some metrics are unavailable', { exact: true }).count(), 0);
  await emit({ type: 'goal.updated', goal: { status: 'active', tokensUsed: 0, timeUsedSeconds: 0, tokenBudget: 500 } });
  for (const id of ['goalTokens', 'goalBudget', 'goalTime']) {
    assert.equal(await bar.locator(`[data-item-id="${id}"]`).count(), 1, 'Zero is a provided value');
    assert.equal(await page.locator(`#status-settings [data-scope="conductor"][data-item-id="${id}"]`).getAttribute('data-available'), 'true');
  }
  await emit({ type: 'goal.updated', goal: null });
  assert.equal(await bar.locator('[data-item-id="goalBudget"]').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.saved.statusItems), items, 'Hidden selections retain their saved order');
  await page.locator('#status-settings-close').click();
  await checkStatusAccountWindows(page);
}
module.exports.checkStatusAvailability = checkStatusAvailability;

// By default the bar shows the chat provider's 5-hour and weekly windows, each with a meter, instead of context
// remaining (Human decision 2026-10-17, message a5c4ac86).
async function checkStatusAccountWindows(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('status-account-windows', process.env.AF_STATUS_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'host.initialize', role: 'main', conductorChat: false, performerStatusItems: ['status', 'project', 'branch', 'fiveHourRemaining', 'weeklyRemaining', 'queue'], runtimeAvailable: true, model: 'gpt-6.1-sol', locale: 'ko', projectName: 'factory', branch: 'main',
    contextUsedTokens: 10000, contextWindowTokens: 200000, capabilities: { submit: {}, send: {} } });
  const bar = page.locator('#status-bar');
  assert.deepEqual(await page.evaluate(() => window.saved.statusItems), ['status', 'project', 'branch', 'fiveHourRemaining', 'weeklyRemaining', 'queue']);
  assert.equal(await bar.locator('[data-item-id="agents"]').count(), 0, 'Performer counts are not a default item');
  assert.equal(await bar.locator('[data-item-id="context"]').count(), 0, 'Context remaining is no longer a default item');
  assert.equal(await bar.locator('[data-item-id="fiveHourRemaining"]').count(), 0, 'No window is shown before any report');
  const resetsAt = Math.floor(Date.now() / 1000) + 2 * 3600;
  await emit({ type: 'usage.accounts', accounts: { codex: { fiveHourUsedPercent: 28, fiveHourResetsAt: resetsAt, weeklyUsedPercent: 76, reportedAt: Date.now() },
    claude: { fiveHourUsedPercent: 90, weeklyUsedPercent: 90, reportedAt: Date.now() } } });
  const item = id => bar.locator(`[data-item-id="${id}"]`);
  assert.match(await item('fiveHourRemaining').locator('.context-token-label').textContent(), /72%/);
  assert.match(await item('weeklyRemaining').locator('.context-token-label').textContent(), /24%/);
  assert.equal(await item('fiveHourRemaining').locator('[role="progressbar"]').getAttribute('aria-valuenow'), '72');
  assert.equal(await item('weeklyRemaining').locator('.context-token-meter-fill').getAttribute('data-level'), 'warning');
  assert.match(await item('fiveHourRemaining').getAttribute('title'), /\d{1,2}:\d{2}/, 'The tooltip names the next reset');
  await bar.screenshot({ path: path.join(artifactDir, 'status-bar-account-windows.png') });
}

// The control screen's status settings show the conductor and performer status bars side by side (Human request
// 2026-10-28, message 6b9c1eda): each column numbers its items in status bar order and the shared list below adds an
// item to either bar. The lists and usage are the Human's own, as shown in that message's screenshots.
async function checkStatusRoleSettings(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('status-role-settings', process.env.AF_STATUS_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const conductorItems = ['status', 'project', 'branch', 'fiveHourRemaining', 'weeklyRemaining', 'queue'];
  const performerItems = ['status', 'project', 'branch', 'elapsed', 'context', 'fiveHourRemaining', 'weeklyRemaining'];
  // The Human's control screen size (message 54b4ae50 screenshot).
  await page.setViewportSize({ width: 893, height: 943 });
  await page.goto(new URL('/center?lang=ko&view=home', page.url()).href);
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  await emit({ type: 'host.initialize', panelId: 'configuration', title: 'Settings', projectName: 'agent-factory', role: 'main', locale: 'ko',
    runtimeAvailable: false, running: false, queueCount: 0, branch: 'main', statusItems: conductorItems, performerStatusItems: performerItems,
    capabilities: { submit: {}, send: {} } });
  await emit({ type: 'usage.accounts', accounts: { codex: { weeklyUsedPercent: 5, weeklyResetsAt: Date.parse('2026-11-04T15:23:00Z') / 1000, reportedAt: Date.now() } } });
  await emit({ type: 'control.center.project', projectRoot: '/home/deus/workspace/agent-factory', view: 'home' });
  await emit({ type: 'settings.open', section: 'status' });
  const settings = page.locator('#status-settings');
  const column = scope => settings.locator(`.status-scope-column[data-scope="${scope}"]`);
  const shown = scope => column(scope).locator('.status-catalog-row').evaluateAll(nodes => nodes.map(node => node.dataset.itemId));
  const numbers = scope => column(scope).locator('.status-order-number').allTextContents();
  const reorders = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'status.reorder'));
  const shot = name => page.locator('#settings-panel-status').screenshot({ path: path.join(artifactDir, name) });

  assert.equal(await settings.locator('.status-scope-picker').count(), 0, 'no picker hides one of the two lists');
  assert.deepEqual(await shown('conductor'), conductorItems);
  assert.deepEqual(await shown('performer'), performerItems);
  assert.deepEqual(await numbers('performer'), ['1', '2', '3', '4', '5', '6', '7']);
  assert.deepEqual(await settings.locator('.status-scope-column .status-catalog-heading').allTextContents(), ['지휘자 상태바 · 6', '단독자·보조자 상태바 · 7']);
  const [left, right] = await Promise.all(['conductor', 'performer'].map(scope => column(scope).boundingBox()));
  assert.ok(left.x + left.width <= right.x && Math.abs(left.y - right.y) <= 1, 'conductor on the left, performer on the right');
  assert.equal(await settings.locator('.status-preview').filter({ hasText: '다른 역할 상태바' }).count(), 0);
  await shot('status-settings-split.png');
  // The frame fills the window, so the whole tab, Restore defaults included, fits without scrolling (message 8f900df9).
  const panelScroll = () => page.locator('#settings-panel-status').evaluate(panel => panel.scrollHeight - panel.clientHeight);
  assert.ok(await panelScroll() <= 1, 'status settings must not scroll at the Human\'s window size: ' + await panelScroll());
  assert.deepEqual(await settings.locator('.status-available-column').evaluateAll(nodes => nodes.map(node => node.dataset.scope)), ['conductor', 'performer']);
  const [availableLeft, availableRight] = await Promise.all(['conductor', 'performer'].map(scope => settings.locator(`.status-available-column[data-scope="${scope}"]`).boundingBox()));
  assert.ok(Math.abs(availableLeft.y - availableRight.y) <= 1 && availableLeft.x + availableLeft.width <= availableRight.x, 'available lists sit side by side');
  // The available lists show names only; a value appears once the item is chosen (message 4e1464e1).
  assert.equal(await settings.locator('.status-available-column .status-preview').count(), 0);
  // Only unselected items are offered, so no checkbox below is checked.
  assert.equal(await settings.locator('.status-available-list input:checked').count(), 0);
  await page.screenshot({ path: path.join(artifactDir, 'status-settings-split-window.png') });
  // The roomy layout separates the sides and their lists and gives each side its own actions (message dd014674).
  assert.equal(await column('performer').evaluate(node => getComputedStyle(node).borderLeftStyle), 'solid');
  assert.equal(await settings.locator('.status-available-column').first().evaluate(node => getComputedStyle(node).borderTopStyle), 'solid');
  assert.ok(await column('conductor').locator('.status-catalog-row').first().evaluate(node => node.getBoundingClientRect().height >= 30));
  const sideActions = scope => settings.locator(`.status-side-actions[data-scope="${scope}"] button`);
  assert.deepEqual(await sideActions('conductor').allTextContents(), ['기본값으로', '모두 해제', '단독자·보조자 상태바에 복사']);
  assert.deepEqual(await sideActions('performer').allTextContents(), ['기본값으로', '모두 해제', '지휘자 상태바에 복사']);
  assert.equal(await sideActions('conductor').first().isDisabled(), true, 'a list at its defaults has nothing to restore');

  // Reordering in one column renumbers it and saves only that list.
  await column('performer').locator('[data-item-id="weeklyRemaining"] .status-order-actions button').first().click();
  assert.deepEqual((await reorders()).at(-1), { type: 'status.reorder', scope: 'performer',
    items: ['status', 'project', 'branch', 'elapsed', 'context', 'weeklyRemaining', 'fiveHourRemaining'] });
  assert.deepEqual(await column('performer').locator('[data-item-id="weeklyRemaining"] .status-order-number').textContent(), '6');
  assert.deepEqual(await shown('conductor'), conductorItems, 'the conductor list is kept');
  // Checking an item below moves it to the end of that side's shown list and out of its available list.
  const available = scope => settings.locator(`.status-available-column[data-scope="${scope}"]`);
  assert.equal(await available('conductor').locator('[data-item-id="queue"]').count(), 0);
  // The checked row moves up at once, so click instead of check(), which would wait for this input to stay checked.
  await available('conductor').locator('[data-item-id="model"] input').click();
  assert.deepEqual((await reorders()).at(-1), { type: 'status.reorder', items: [...conductorItems, 'model'] });
  assert.deepEqual(await numbers('conductor'), ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal(await available('conductor').locator('[data-item-id="model"]').count(), 0);
  assert.equal(await available('performer').locator('[data-item-id="model"]').count(), 1, 'the other side is unchanged');
  assert.equal(await available('performer').locator('[data-item-id="agents"]').count(), 0, 'conductor-only items are not offered to the performer');
  // Dragging stays inside one column.
  await column('conductor').locator('[data-item-id="model"]').dragTo(column('conductor').locator('[data-item-id="status"]'), { targetPosition: { x: 12, y: 4 } });
  assert.deepEqual((await reorders()).at(-1).items.slice(0, 2), ['model', 'status']);
  await shot('status-settings-split-edited.png');
  // Copying the performer list to the conductor's and clearing it act on one side each.
  await sideActions('performer').nth(2).click();
  assert.deepEqual(await shown('conductor'), await shown('performer'));
  await sideActions('performer').nth(1).click();
  assert.deepEqual(await shown('performer'), []);
  assert.equal(await settings.locator('.status-available-column[data-scope="performer"] .status-catalog-row').count() > 20, true);
  // Each side restores its own defaults; there is no second, combined restore button (message 9f9e2327).
  assert.equal(await settings.locator('#status-reset').count(), 0);
  await sideActions('conductor').first().click();
  await sideActions('performer').first().click();
  assert.deepEqual(await shown('conductor'), ['status', 'project', 'branch', 'fiveHourRemaining', 'weeklyRemaining', 'queue']);
  assert.deepEqual(await shown('performer'), performerItems);

  // A narrow screen stacks the columns and keeps every row inside the panel.
  await page.setViewportSize({ width: 420, height: 760 });
  const fit = await page.locator('#settings-panel-status').evaluate(panel => ({ overflow: panel.scrollWidth - panel.clientWidth }));
  assert.ok(fit.overflow <= 1, JSON.stringify(fit));
  const [top, bottom] = await Promise.all(['conductor', 'performer'].map(scope => column(scope).boundingBox()));
  assert.ok(top.y + top.height <= bottom.y + 1, 'columns stack on a narrow screen');
  await shot('status-settings-split-420.png');
  assert.deepEqual(errors, []);
}
module.exports.checkStatusRoleSettings = checkStatusRoleSettings;
