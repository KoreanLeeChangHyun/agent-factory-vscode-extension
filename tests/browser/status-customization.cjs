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
  const button = page.locator('#status-settings-button');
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
      await button.click();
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
      const source = settings.locator('[data-item-id="agents"]');
      const target = settings.locator('[data-item-id="status"]');
      await source.dragTo(target, { targetPosition: { x: 12, y: 4 } });
      await page.waitForFunction(() => window.saved.statusItems[0] === 'agents');
      assert.deepEqual(await page.evaluate(() => window.saved.statusItems.slice(0, 2)), ['agents', 'status']);
      const down = settings.locator('[data-item-id="agents"] button').last();
      assert.equal(await down.locator('svg[aria-hidden="true"]').count(), 1);
      assert.equal((await down.textContent()).trim(), '');
      await down.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.saved.statusItems.slice(0, 2)), ['status', 'agents']);
      assert.equal(await settings.locator('[data-item-id="agents"] button').last().evaluate(element => document.activeElement === element), true);
      assert.ok(await settings.locator('[data-item-id="agents"]').evaluate(element => element.getBoundingClientRect().height < 60), 'Selected rows must stay compact');
      await settings.locator('[data-item-id="goalBudget"] input').scrollIntoViewIfNeeded();
      assert.equal(await settings.locator('.status-settings-heading').evaluate(element => {
        const rect = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(rect.x + 2, rect.y + rect.height / 2));
      }), true, 'Settings heading must stay visible while the content scrolls');
      assert.equal(await settings.locator('#settings-tab-bot').evaluate(element => {
        const rect = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), true, 'Settings tabs must stay clickable while the content scrolls');
      await settings.locator('[data-item-id="goalBudget"] input').check();
      assert.ok(await page.evaluate(() => window.saved.statusItems.includes('goalBudget')));
      await settings.locator('#settings-tab-usage').click();
      assert.equal(await settings.locator('.usage-group').count(), 5);
      assert.equal(await settings.locator('.usage-group[data-provider="antigravity-gemini-argon"]').getAttribute('data-state'), 'empty');
      assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'usage.refresh')),
        'Opening settings asks the host for fresh Antigravity quota');
      assert.deepEqual(await settings.locator('.usage-meter').evaluateAll(elements => elements.map(element => element.value)), [40, 28, 75]);
      assert.equal(await settings.locator('.usage-limit[data-level="medium"]').count(), 2);
      assert.equal(await settings.locator('.usage-limit[data-level="healthy"]').count(), 1);
      assert.equal(await settings.locator('#account-usage').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length), 1,
        'Providers stay in one scan-friendly column');
      const limitColumns = await settings.locator('.usage-group[data-provider="claude"] .usage-limits').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
      // Two limit columns at every width keep the fixed-height settings window free of scrolling (settings-fit).
      assert.equal(limitColumns, 2, 'Limits stay side by side inside each provider card');
      assert.equal(await settings.locator('.usage-group[data-provider="claude"] .usage-group-heading > .usage-reported').count(), 1,
        'Last report time stays with the provider heading');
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
  await emit({ type: 'host.initialize', runtimeAvailable: true, statusItems: items, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'goal.updated', goal: null });
  await page.locator('#status-settings-button').click();
  await page.locator('#settings-tab-status').click();
  const bar = page.locator('#status-bar');
  // Unavailable metrics leave the status bar; the settings list keeps them, marked unavailable.
  for (const id of items.slice(1)) {
    assert.equal(await bar.locator(`[data-item-id="${id}"]`).count(), 0);
    assert.equal(await page.locator(`#status-settings [data-item-id="${id}"]`).getAttribute('data-available'), 'false');
  }
  assert.equal(await page.getByText('Some metrics are unavailable', { exact: true }).count(), 0);
  await emit({ type: 'goal.updated', goal: { status: 'active', tokensUsed: 0, timeUsedSeconds: 0, tokenBudget: 500 } });
  for (const id of ['goalTokens', 'goalBudget', 'goalTime']) {
    assert.equal(await bar.locator(`[data-item-id="${id}"]`).count(), 1, 'Zero is a provided value');
    assert.equal(await page.locator(`#status-settings [data-item-id="${id}"]`).getAttribute('data-available'), 'true');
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
  await emit({ type: 'host.initialize', runtimeAvailable: true, model: 'gpt-6.1-sol', locale: 'ko', projectName: 'factory', branch: 'main',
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

// Either chat edits both status bars from the settings' status tab (Human request 2026-10-19, message 5a31f38b): the
// common select picks the edited list only, the other list and the chat's role and mode stay, and the shown status bar
// follows the chat's own role.
async function checkStatusRoleSettings(page) {
  const fs = require('node:fs'), path = require('node:path');
  const artifactDir = artifactDirectory('status-role-settings', process.env.AF_STATUS_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const log = [];
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const capabilities = { model: true, reasoning: true, goal: true, taskModes: ['direct', 'orchestrate'] };
  const conductorItems = ['status', 'agents', 'project', 'queue'];
  const performerItems = ['status', 'model', 'elapsed'];
  const initialize = (extra = {}) => emit({ type: 'host.initialize', panelId: 'status-roles', role: 'main', locale: 'ko', runtimeAvailable: true,
    running: false, model: 'gpt-6-astra', reasoning: 'medium', projectName: 'factory', branch: 'main', queueCount: 0,
    statusItems: conductorItems, performerStatusItems: performerItems, capabilities: { submit: capabilities, send: capabilities }, ...extra });
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'bots.updated', enabled: false } })));
  await page.evaluate(() => { document.documentElement.dataset.hostLanguage = 'ko'; });
  await page.setViewportSize({ width: 795, height: 760 });
  await initialize();
  await emit({ type: 'workUnits.summary', activeUnits: 0, totalCalled: 0 });
  const mode = page.locator('#orchestrate-mode-button');
  if (await mode.getAttribute('data-mode') !== 'conductor') await mode.click();
  const settings = page.locator('#status-settings');
  const picker = settings.locator('.status-scope-picker select');
  const bar = () => page.locator('#status-bar [data-item-id]').evaluateAll(nodes => nodes.map(node => node.dataset.itemId));
  const rows = () => settings.locator('#status-catalog .status-catalog-row[data-selected="true"]').evaluateAll(nodes => nodes.map(node => node.dataset.itemId));
  const reorders = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'status.reorder'));
  const open = async () => {
    await page.locator('#status-settings-button').click();
    await page.locator('#settings-tab-status').click();
  };
  const shot = name => settings.screenshot({ path: path.join(artifactDir, name) });
  const step = async (name, data) => { log.push({ step: name, ...data, shownBar: await bar(), mode: await mode.getAttribute('data-mode') }); };

  // Conductor chat: opens on the conductor list, switches to the performer list and back.
  const shownBefore = await bar();
  await open();
  assert.equal(await picker.inputValue(), 'conductor', 'opening starts with the status bar this chat shows');
  assert.deepEqual(await rows(), conductorItems);
  assert.deepEqual(await picker.locator('option').allTextContents(), ['지휘자 상태바', '수행자 상태바']);
  await shot('conductor-chat-conductor.png');
  // Keyboard: the common select opens its list with ArrowDown (customizable select) or changes at once (classic).
  await picker.focus();
  await page.keyboard.press('ArrowDown');
  const openedList = await picker.evaluate(element => CSS.supports('selector(select:open)') && element.matches(':open'));
  if (openedList) { await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); }
  log.push({ step: 'keyboard picker', openedList });
  assert.equal(await picker.inputValue(), 'performer', 'the keyboard switches the edited status bar');
  assert.deepEqual(await rows(), performerItems);
  assert.equal(await mode.getAttribute('data-mode'), 'conductor', 'choosing the performer list does not switch the chat mode');
  assert.deepEqual(await bar(), shownBefore, 'the shown bar stays the conductor list');
  const previews = await settings.locator('#status-catalog .status-preview').evaluateAll(nodes => [...new Set(nodes.map(node => node.textContent))]);
  assert.deepEqual(previews, ['다른 역할 상태바'], 'another role\'s previews never show this chat\'s values');
  // Check, reorder with the keyboard and confirm only the performer list changes.
  await settings.locator('[data-item-id="project"] input').check();
  await settings.locator('[data-item-id="project"] .status-order-actions button').first().focus();
  await page.keyboard.press('Enter');
  assert.deepEqual(await rows(), ['status', 'model', 'project', 'elapsed']);
  assert.deepEqual((await reorders()).at(-1), { type: 'status.reorder', items: ['status', 'model', 'project', 'elapsed'], scope: 'performer' });
  assert.deepEqual(await page.evaluate(() => window.saved.statusItems), conductorItems, 'the conductor list is kept');
  await step('conductor chat edits performer list', { performer: await rows() });
  await shot('conductor-chat-performer.png');
  await picker.selectOption('conductor');
  assert.deepEqual(await rows(), conductorItems, 'the conductor list is unchanged');
  await settings.locator('[data-item-id="queue"] input').uncheck();
  assert.equal((await bar()).includes('queue'), false, 'editing the shown list updates the status bar at once');
  assert.deepEqual((await reorders()).at(-1), { type: 'status.reorder', items: ['status', 'agents', 'project'] });
  await step('conductor chat edits conductor list', { conductor: await rows() });
  // Close and reopen: starts again on the shown list; the performer edit is kept.
  await page.keyboard.press('Escape');
  await open();
  assert.equal(await picker.inputValue(), 'conductor');
  await picker.selectOption('performer');
  assert.deepEqual(await rows(), ['status', 'model', 'project', 'elapsed'], 'the performer edit is kept across reopening');
  await page.keyboard.press('Escape');
  // The performer list appears on the performer side: the chat's own performer mode shows it.
  await mode.click();
  assert.equal(await mode.getAttribute('data-mode'), 'performer');
  assert.deepEqual(await bar(), ['status', 'model', 'project'], 'performer mode shows the edited performer list (elapsed only while running)');
  await page.locator('.status-footer').screenshot({ path: path.join(artifactDir, 'performer-mode-status-bar.png') });
  await step('performer mode shows performer list', {});
  await mode.click();

  // A restart: the host sends back the saved lists (VS Code settings) and each status bar shows its own.
  const saved = await reorders();
  const savedConductor = saved.filter(message => !message.scope).at(-1).items;
  const savedPerformer = saved.filter(message => message.scope === 'performer').at(-1).items;
  await initialize({ statusItems: savedConductor, performerStatusItems: savedPerformer });
  if (await mode.getAttribute('data-mode') !== 'conductor') await mode.click();
  assert.deepEqual(await bar(), ['status', 'agents', 'project']);
  await step('restart restores conductor list', { savedConductor, savedPerformer });

  // A performer chat opens on the performer list and can edit the conductor's, which it never shows.
  await initialize({ role: 'work', panelId: 'status-roles-performer', title: '수행자테스트', statusItems: savedConductor, performerStatusItems: savedPerformer });
  await open();
  assert.equal(await picker.inputValue(), 'performer');
  await picker.selectOption('conductor');
  assert.ok(await settings.locator('[data-item-id="agents"]').count(), 'conductor-only items are offered when editing the conductor list');
  await settings.locator('[data-item-id="queue"] input').check();
  assert.deepEqual((await reorders()).at(-1), { type: 'status.reorder', items: ['status', 'agents', 'project', 'queue'] });
  assert.equal((await bar()).includes('agents'), false, 'the performer chat still shows its performer list');
  await step('performer chat edits conductor list', { conductor: await rows() });
  await shot('performer-chat-conductor.png');
  // Narrow window: the picker and rows stay inside the settings without horizontal overflow.
  await page.setViewportSize({ width: 320, height: 640 });
  const fit = await settings.evaluate(element => {
    const panel = element.querySelector('#settings-panel-status');
    const select = element.querySelector('.status-scope-picker select').getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return { overflow: panel.scrollWidth - panel.clientWidth, selectInside: select.left >= box.left && select.right <= box.right };
  });
  assert.ok(fit.overflow <= 1 && fit.selectInside, JSON.stringify(fit));
  await shot('performer-chat-conductor-320.png');
  await page.keyboard.press('Escape');
  fs.writeFileSync(path.join(artifactDir, 'status-role-settings.json'), JSON.stringify({ steps: log, reorders: await reorders() }, null, 2));
}
module.exports.checkStatusRoleSettings = checkStatusRoleSettings;
