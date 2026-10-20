const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function checkSettingsFit(page) {
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  await page.locator('#status-settings-button').click();
  await page.locator('#ui-language').selectOption('ko');
  const roles = ['main', 'work', 'workLight', 'explore', 'scribe', 'verification'];
  const agentSettings = Object.fromEntries(roles.map(role => [role, { model: 'gpt-6-astra', reasoningEffort: 'medium', fastMode: true }]));
  await emit({ type: 'models.list', models: ['gpt-6-astra'] });
  await emit({ type: 'agent.defaults', settings: { global: {}, project: {}, projectAvailable: true, defaultSetId: 'codex', presets: [{ id: 'codex', scope: 'global', name: 'Codex', builtIn: true, isDefault: true, settings: agentSettings }] } });
  await emit({ type: 'providers.status', busy: false, versions: { codex: { cli: '0.159.2', plugin: '1.0.26', pluginCurrent: true }, claude: { cli: '2.1.285', plugin: '1.0.26', pluginCurrent: true } }, providers: [
    { id: 'codex', detected: true, path: '/home/user/.local/bin/codex', source: 'path' },
    { id: 'claude', detected: true, path: '/opt/claude/bin/claude', source: 'path' },
    { id: 'antigravity', detected: true, path: '/opt/antigravity/bin/agy', source: 'path' }
  ] });
  await emit({ type: 'providers.catalog', catalog: { factory: ['1.0.26'], cli: { codex: ['0.159.2'], claude: ['2.1.285'] }, errors: {} } });
  await emit({ type: 'providers.setup.state', python: true, running: false, installable: [], dependencies: [
    { id: 'python', kind: 'software', required: true, version: '3.12.3' }, { id: 'git', kind: 'software', required: true, version: '2.43.0' },
    { id: 'node', kind: 'software', required: false, version: '24.21.0' }, { id: 'npm', kind: 'software', required: false, version: '11.19.0' },
    { id: 'pyyaml', kind: 'library', required: true, version: '6.0.1' }
  ] });
  const now = Date.UTC(2026, 9, 5, 18, 9);
  await emit({ type: 'usage.accounts', accounts: Object.fromEntries(['codex', 'claude', 'antigravity-gemini', 'antigravity-claude-gpt'].map((id, index) => [id, {
    reportedAt: now, weeklyUsedPercent: 61 - index * 10, weeklyResetsAt: (now + 86400000) / 1000,
    ...(index ? { fiveHourUsedPercent: 10, fiveHourResetsAt: (now + 3600000) / 1000 } : {})
  }])) });
  const artifactDir = artifactDirectory('settings-fit', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const measurements = [];
  for (const size of [{ width: 564, height: 900 }, { width: 465, height: 1000 }, { width: 320, height: 1400 }, { width: 1000, height: 700 }, { width: 1280, height: 900 }, { width: 564, height: 640 }, { width: 622, height: 680 }, { width: 572, height: 550 }, { width: 465, height: 556 }, { width: 721, height: 402 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(size);
    let fixedWindow;
    for (const tab of ['general', 'agents', 'providers', 'usage', 'bot', 'status', 'keyboard']) {
      await page.locator('#settings-tab-' + tab).click();
      if (tab === 'agents') assert.equal(await page.locator('#global-agent-settings [data-field="model"]').first().textContent(), 'gpt-6-astra');
      if (tab === 'providers') await emit({ type: 'providers.catalog', catalog: { factory: ['1.0.26'], cli: { codex: ['0.159.2'], claude: ['2.1.285'] }, errors: {} } });
      const panel = page.locator('#settings-panel-' + tab);
      const metrics = await panel.evaluate(node => ({ scrollable: /auto|scroll/.test(getComputedStyle(node).overflowY), height: node.clientHeight, content: node.scrollHeight, width: node.clientWidth, contentWidth: node.scrollWidth,
        windowHeight: node.parentElement.getBoundingClientRect().height, windowWidth: node.parentElement.getBoundingClientRect().width,
        lastRowGap: (() => {
          const rows = node.querySelectorAll('.agent-model-row, .provider-row, .usage-group');
          return rows.length ? node.getBoundingClientRect().bottom - rows[rows.length - 1].getBoundingClientRect().bottom : null;
        })(),
        bottomGap: node.getBoundingClientRect().bottom - Math.max(node.getBoundingClientRect().top, ...[...node.children].filter(el => el.getClientRects().length).map(el => el.getBoundingClientRect().bottom)),
        clippedControls: [...node.querySelectorAll('button,input,select,textarea')].filter(el => el.getClientRects().length && !el.closest('details:not([open])')).filter(el => {
          const box = el.getBoundingClientRect(), bounds = node.getBoundingClientRect();
          return box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1 || box.left < bounds.left - 1 || box.right > bounds.right + 1;
        }).map(el => el.id || el.className) }));
      measurements.push({ viewport: size, tab, ...metrics });
      // One fixed window for every tab: switching tabs never changes its width or height; longer content scrolls in the panel.
      fixedWindow ??= { height: metrics.windowHeight, width: metrics.windowWidth };
      assert.ok(Math.abs(metrics.windowHeight - Math.min(600, size.height - 38)) <= 1, 'The window has the fixed height: ' + JSON.stringify({ size, tab, ...metrics }));
      assert.ok(Math.abs(metrics.windowHeight - fixedWindow.height) <= 1 && Math.abs(metrics.windowWidth - fixedWindow.width) <= 1,
        'Every tab keeps the same window size: ' + JSON.stringify({ size, tab, fixedWindow, ...metrics }));
      await page.locator('#status-settings').screenshot({ path: path.join(artifactDir, `${tab}-${size.width}x${size.height}.png`) });
    }
  }
  fs.writeFileSync(path.join(artifactDir, 'measurements.json'), JSON.stringify(measurements, null, 2));
  // Tabs whose content is longer than the fixed window (WxH:tab): the shortcut list everywhere, and the narrowest or shortest
  // viewports. Every other size and tab must show its whole content with no scrolling.
  const knownLimits = new Set(['564x900:keyboard', '465x1000:keyboard', '320x1400:agents', '320x1400:usage', '320x1400:status', '320x1400:keyboard',
    '1000x700:keyboard', '1280x900:keyboard', '564x640:keyboard', '622x680:keyboard', '572x550:status', '572x550:keyboard', '465x556:status', '465x556:keyboard',
    '721x402:general', '721x402:status', '721x402:keyboard', '320x640:agents', '320x640:usage', '320x640:status', '320x640:keyboard']);
  const limits = [];
  if (!process.env.AF_SETTINGS_MEASURE_ONLY) {
    for (const item of measurements) {
      assert.ok(item.contentWidth <= item.width + 1, JSON.stringify(item));
      const key = `${item.viewport.width}x${item.viewport.height}:${item.tab}`;
      if (knownLimits.has(key)) {
        // A real space limit, not a relaxed expectation: the tab needs more than the fixed window. The panel keeps every control
        // reachable by scrolling, and the window height it would need is recorded.
        const needed = Math.ceil(item.windowHeight + item.content - item.height);
        assert.ok(item.content > item.height + 1 && item.scrollable, 'Listed limit no longer applies; remove it: ' + JSON.stringify(item));
        limits.push({ viewport: item.viewport, tab: item.tab, windowHeightNeeded: needed, viewportHeightNeeded: needed + 38, windowHeightAvailable: Math.round(item.windowHeight) });
        continue;
      }
      assert.ok(item.content <= item.height + 1, JSON.stringify(item));
      assert.deepEqual(item.clippedControls, [], JSON.stringify(item));
      if (['agents', 'providers', 'usage'].includes(item.tab)) {
        assert.ok(item.bottomGap <= 10, JSON.stringify(item));
        assert.ok(Math.abs(item.lastRowGap) <= 10, 'Rows fill the fixed panel: ' + JSON.stringify(item));
      }
    }
  }
  fs.writeFileSync(path.join(artifactDir, 'limits.json'), JSON.stringify(limits, null, 2));
  if (!process.env.AF_SETTINGS_MEASURE_ONLY) {
    await page.setViewportSize({ width: 320, height: 300 });
    await page.locator('#settings-tab-usage').click();
    const panel = page.locator('#settings-panel-usage');
    const windowBox = await page.locator('#status-settings').boundingBox();
    assert.ok(windowBox.y >= 15 && windowBox.y + windowBox.height <= 279, 'Settings stays inside a short viewport');
    assert.ok(await panel.evaluate(node => node.scrollHeight > node.clientHeight), 'Overflow remains scrollable');
    await panel.focus();
    await page.keyboard.press('PageDown');
    await page.waitForFunction(() => document.querySelector('#settings-panel-usage').scrollTop > 0);
  }
}
module.exports = { checkSettingsFit };
