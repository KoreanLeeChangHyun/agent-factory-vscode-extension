const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function settleSettings(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
}
// Settings panels scroll; a "page" in these checks is one panel-height scroll position.
const visiblePanel = page => page.locator('.settings-panel:not([hidden])');
async function scrollPages(page) {
  return visiblePanel(page).evaluate(node => Math.max(1, Math.ceil((node.scrollHeight - 1) / node.clientHeight)));
}
async function scrollToPage(page, index) {
  await visiblePanel(page).evaluate((node, index) => { node.scrollTop = index * node.clientHeight; }, index);
  await settleSettings(page);
}
async function horizontalOverflow(page) {
  return String(await visiblePanel(page).evaluate(node => node.scrollWidth > node.clientWidth + 1));
}
async function revealSetting(page, target) {
  await settleSettings(page);
  await target.scrollIntoViewIfNeeded();
  await settleSettings(page);
  if (!await target.isVisible()) assert.fail('Setting is unreachable by scrolling: ' + target);
}

async function checkSettingsFit(page) {
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { providerFallbackModels } = await importTypeScript('src/modules/chat/provider-switch.ts');
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  await page.goto(new URL('/center?view=home&lang=ko', page.url()).href);
  const prompt = ['첫 번째 줄부터 온전히 보이는 봇 프롬프트입니다.', ...Array.from({ length: 18 }, (_, index) => (index + 1) + '. 대화의 흐름을 읽고 현재 상태에 맞게 자연스럽게 응답합니다.')].join('\n');
  await emit({ type: 'host.initialize', panelId: 'settings-fit', role: 'main', title: 'Settings', projectName: 'Project', runtimeAvailable: false, running: false, statusItems: [], queueCount: 0, botsAvailable: true, botsEnabled: true, botCharacter: 'factory', companionAvailable: false, botPrompt: prompt, botDefaultPrompt: prompt });
  await emit({ type: 'control.center.project', projectRoot: '/projects/sandbox', view: 'home' });
  const roles = ['main', 'work', 'workLight', 'explore', 'scribe', 'verification', 'designer', 'resolver'];
  const models = ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1'];
  const agentSettings = Object.fromEntries(roles.map(role => [role, { model: role === 'work' ? 'claude-opus-5-5' : role === 'designer' ? 'gpt-6.1-sol' : 'gpt-6-astra', reasoningEffort: 'medium', fastMode: true }]));
  await emit({ type: 'models.list', models, fallbacks: providerFallbackModels(models) });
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
  await emit({ type: 'project.domains', domains: { revision: 2, domains: ['작업 조율', '확장 UI', '플러그인 런타임', '문서 관리', '테스트 도구', '외부 도구 연동', 'Python 웹 프레임워크', 'JavaScript 런타임', '프런트엔드 빌드 도구'].map((name, index) => ({ id: 'initial-domain-' + index, name, maxSessions: 5 })), assignments: {} } });
  const artifactDir = artifactDirectory('settings-fit', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifactDir, { recursive: true });
  const measurements = [];
  const geometry = () => page.evaluate(() => Object.fromEntries(['#status-settings', '.settings-tabs'].map(selector => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return [selector, { x, y, width, height }];
  })));
  for (const size of [{ width: 1280, height: 900 }, { width: 850, height: 979 }, { width: 721, height: 402 }, { width: 465, height: 556 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(size);
    let frameGeometry;
    for (const tab of ['general', 'agents', 'providers', 'bot', 'status', 'domains']) {
      await page.locator('#settings-tab-' + tab).click();
      await settleSettings(page);
      const panel = page.locator('#settings-panel-' + tab);
      assert.equal(await panel.isVisible(), true);
      const box = await page.locator('#status-settings').boundingBox();
      frameGeometry ??= await geometry();
      assert.deepEqual(await geometry(), frameGeometry, 'the frame, tab strip and footer stay in place across categories');
      // The frame fills the editor height so tall tabs need no inner scroll (Human request 2026-10-28, message 8f900df9).
      assert.ok(size.height - (box.y + box.height) <= 16, 'the common frame uses the editor height below the launchers: ' + JSON.stringify({ size, box }));
      assert.ok(box.y + box.height <= size.height + 1, 'settings fit inside the editor');
      assert.equal(await page.locator('.settings-tabs').getAttribute('aria-orientation'), 'horizontal');
      assert.equal(await page.locator('.settings-tabs button:visible svg[aria-hidden="true"]').count(), 6);
      assert.ok((await page.locator('.settings-tabs').boundingBox()).height < 42, 'icon categories keep a compact row');
      assert.equal(await page.locator('.status-settings-heading').isVisible(), false, 'the toolbar shows icon tabs without a separate category title');
      const frameBounds = await page.locator('#status-settings').boundingBox(), tabBounds = await page.locator('.settings-tabs').boundingBox();
      assert.ok(Math.abs(tabBounds.x - frameBounds.x) <= 2 && Math.abs(tabBounds.width - frameBounds.width) <= 2, 'the tab strip spans the full toolbar width');
      const clippedTabs = await page.locator('.settings-tabs').evaluate(node => {
        const bounds = node.getBoundingClientRect();
        return [...node.querySelectorAll('button')].filter(button => button.getClientRects().length).filter(button => { const r = button.getBoundingClientRect(); return r.left < bounds.left || r.right > bounds.right; }).map(button => button.id);
      });
      assert.deepEqual(clippedTabs, [], 'every category fits without clipping');
      if (size.width > 1000) assert.equal(await page.locator('.settings-tab-caption').first().evaluate(node => getComputedStyle(node).position), 'static', 'wide editors show the category names beside SVG icons');
      const shortcuts = await page.locator('.control-home-shortcuts').boundingBox();
      const shortcutRows = size.width > 840 ? 1 : size.width > 440 ? 2 : 3;
      assert.ok(shortcuts.height <= shortcutRows * 34 + (shortcutRows - 1) * 6, 'panel launchers retain their compact responsive rows');
      if (tab === 'bot') {
        const editor = page.locator('#bot-prompt');
        await revealSetting(page, editor);
        const space = await panel.evaluate(node => {
          const editor = node.querySelector('textarea'), actions = node.querySelector('.bot-prompt-actions');
          const r = node.getBoundingClientRect(), a = actions.getBoundingClientRect();
          return { remaining: r.bottom - a.bottom, height: editor.clientHeight, panelHeight: node.clientHeight, scrollTop: editor.scrollTop, padding: parseFloat(getComputedStyle(editor).paddingTop) };
        });
        await page.screenshot({ path: path.join(artifactDir, size.width + '-' + size.height + '-bot-editor.png') });
        assert.ok(space.height >= 60, 'the prompt editor retains an editable area: ' + JSON.stringify(space));
        if (size.width === 850) assert.ok(space.height > 250, 'the prompt editor expands beyond the previous 100px cap');
        assert.ok(space.remaining <= 8, 'save actions leave no empty region below the editor');
        assert.ok(space.padding >= 6, 'first text line has room inside the editor');
        assert.equal(space.scrollTop, 0, 'opening the bot tab starts with the complete first line');
        assert.equal(await editor.inputValue(), prompt);
      }
      if (tab === 'agents') {
        assert.equal(await page.locator('#global-agent-settings [data-field="model"]').first().textContent(), 'gpt-6-astra');
        assert.equal(await page.locator('#global-agent-settings .agent-preset-caption').textContent(), '세트 복제');
        assert.deepEqual(await page.locator('.agent-settings-columns span').allTextContents(), ['에이전트', '모델', '대체 모델', '추론', '빠른 모드']);
        assert.equal(await page.locator('.agent-fallback-model[data-agent-role="main"] .agent-fallback-value').textContent(), 'claude-opus-5-5');
        assert.equal(await page.locator('.agent-fallback-model[data-agent-role="work"] .agent-fallback-value').textContent(), 'gpt-6-astra');
        assert.equal(await page.locator('.agent-fallback-model[data-agent-role="designer"] .agent-fallback-value').textContent(), '사용 가능 모델 없음');
        if (size.width === 850) {
          await page.locator('#control-launcher').evaluate(node => { node.scrollTop = 0; });
          await page.screenshot({ path: path.join(artifactDir, 'overview-agents-850.png') });
        }
      }
      const expected = await panel.evaluate(node => {
        const hidden = [...node.querySelectorAll('[data-settings-page-off]')]; hidden.forEach(item => item.removeAttribute('data-settings-page-off'));
        const controls = [...node.querySelectorAll('button,input,select,textarea,summary')];
        controls.forEach((item, index) => { item.dataset.fitControl = String(index); });
        const ids = controls.filter(item => {
          if (!item.getClientRects().length) return false;
          for (let parent = item.parentElement; parent; parent = parent.parentElement) if (parent.matches('details:not([open])') && !parent.querySelector(':scope > summary')?.contains(item)) return false;
          return true;
        }).map(item => item.dataset.fitControl);
        hidden.forEach(item => item.setAttribute('data-settings-page-off', '')); return ids;
      });
      const seen = new Set();
      await scrollToPage(page, 0);
      const count = await scrollPages(page);
      if (size.width === 850 && ['general', 'providers', 'status'].includes(tab)) assert.equal(count, 1, 'the full settings list fits without adding pages: ' + tab);
      if (tab === 'agents' && size.width === 721) assert.ok(count <= 3, 'the fallback column keeps the short desktop layout compact');

      for (let index = 0; index < count; index++) {
        const metrics = await panel.evaluate(node => {
          const bounds = node.getBoundingClientRect();
          const bottom = Math.max(bounds.top, ...[...node.children].filter(item => item.getClientRects().length && getComputedStyle(item).display !== 'none').map(item => item.getBoundingClientRect().bottom));
          const controls = [...node.querySelectorAll('[data-fit-control]')].filter(item => {
            if (!item.getClientRects().length) return false;
            for (let parent = item.parentElement; parent; parent = parent.parentElement) if (parent.matches('details:not([open])') && !parent.querySelector(':scope > summary')?.contains(item)) return false;
            return true;
          });
          // The frame now fills the window, so compactness is measured against the former 484px panel height.
          return { width: node.clientWidth, contentWidth: node.scrollWidth, height: node.clientHeight, contentHeight: node.scrollHeight, blankBelow: Math.min(bounds.bottom, bounds.top + 484) - bottom,
            controls: controls.map(item => item.dataset.fitControl), clipped: controls.filter(item => { const r = item.getBoundingClientRect(); return r.left < bounds.left - 1 || r.right > bounds.right + 1; }).map(item => item.outerHTML.slice(0, 160)) };
        });
        measurements.push({ size, tab, page: index + 1, count, ...metrics });
        assert.ok(metrics.contentWidth <= metrics.width + 1, JSON.stringify(measurements.at(-1)));
        assert.deepEqual(metrics.clipped, [], JSON.stringify(measurements.at(-1)));
        assert.deepEqual(await geometry(), frameGeometry, 'paging preserves the shared header and footer positions');
        // The testing tab now lists only short records, so its spare space is not a layout defect.
        if (size.width === 850 && ['general', 'providers', 'status'].includes(tab)) {
          // The removed 28px page footer now belongs to the panel itself.
          assert.ok(metrics.blankBelow < ({ general: 120, providers: 150, status: 40 })[tab] + 28, 'internal list layout reduces the reported blank region: ' + JSON.stringify(measurements.at(-1)));
        }
        if (tab === 'agents' && size.width === 320 && index === 0) assert.ok(await page.locator('.agent-model-row:visible').count() >= 2, 'the first page packs role rows alongside the preset toolbar');

        metrics.controls.forEach(id => seen.add(id));
        await page.screenshot({ path: path.join(artifactDir, size.width + '-' + size.height + '-' + tab + '-page-' + (index + 1) + '.png') });
        if (index + 1 < count) await scrollToPage(page, index + 1);
      }
      assert.deepEqual([...seen].sort(), expected.sort(), 'every original control is reachable in the panel');
      assert.equal(await page.locator('#control-launcher').evaluate(node => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1), true);
      await page.screenshot({ path: path.join(artifactDir, size.width + '-' + size.height + '-' + tab + '.png') });
    }
  }
  await page.locator('#settings-tab-agents').click();
  await emit({ type: 'models.list', models, fallbacks: providerFallbackModels(models, new Set(['claude'])) });
  assert.equal(await page.locator('.agent-fallback-model[data-agent-role="main"] .agent-fallback-value').textContent(), '사용 가능 모델 없음', 'the display does not promise an already exhausted provider');
  await emit({ type: 'models.list', models });
  assert.equal(await page.locator('.agent-fallback-model[data-agent-role="main"] .agent-fallback-value').textContent(), '—', 'an older host without preview metadata remains an unknown, not an invented model');
  await emit({ type: 'models.list', models, fallbacks: providerFallbackModels(models) });
  await page.setViewportSize({ width: 850, height: 979 });
  await page.locator('#settings-tab-bot').click();
  const promptEditor = page.locator('#bot-prompt');
  await revealSetting(page, promptEditor);
  const draftGeometry = await geometry();
  await promptEditor.fill(prompt + '\n편집 중인 내용');
  await promptEditor.press('Control+End');
  await promptEditor.press('Control+Home');
  assert.equal(await promptEditor.evaluate(node => node.selectionStart === 0 && node.scrollTop < parseFloat(getComputedStyle(node).paddingTop)), true, 'the complete first line can be revisited by keyboard');
  await page.locator('#settings-tab-general').click();
  await page.locator('#settings-tab-bot').click();
  await settleSettings(page);
  assert.equal(await promptEditor.inputValue(), prompt + '\n편집 중인 내용', 'layout changes preserve the prompt draft');
  assert.deepEqual(await geometry(), draftGeometry, 'editing a draft and switching tabs do not resize the settings');
  await page.screenshot({ path: path.join(artifactDir, 'bot-edited-first-line.png') });
  // Long real lists remain complete and local drafts survive visiting other pages.
  await page.setViewportSize({ width: 360, height: 640 });
  await page.locator('#settings-tab-domains').click();
  await emit({ type: 'project.domains', domains: { revision: 3, domains: Array.from({ length: 120 }, (_, index) => ({ id: 'domain-' + index, name: '도메인 ' + index, maxSessions: 2 })), assignments: {} } });
  await settleSettings(page);
  assert.equal(await page.locator('.domain-setting').count(), 120);
  const domainSeen = new Set();
  await scrollToPage(page, 0);
  const domainPages = await scrollPages(page);
  const domainCounts = [];
  for (let index = 0; index < domainPages; index++) {
    const ids = await page.locator('.domain-setting:visible').evaluateAll(nodes => nodes.map(node => node.dataset.domainId));
    domainCounts.push(ids.length);
    for (const id of ids) domainSeen.add(id);
    assert.equal(await horizontalOverflow(page), 'false');
    await page.screenshot({ path: path.join(artifactDir, 'domains-120-page-' + (index + 1) + '.png') });
    if (index + 1 < domainPages) await scrollToPage(page, index + 1);
  }
  assert.equal(domainSeen.size, 120);
  if (domainCounts.length > 1) assert.ok(Math.abs(domainCounts.at(-1) - domainCounts.at(-2)) <= 1, 'the final domain pages share the remaining rows instead of leaving a one-row last page');
  const lastDomain = page.locator('[data-domain-id="domain-119"] input');
  await lastDomain.fill('7');
  await revealSetting(page, page.locator('[data-domain-id="domain-0"] input'));
  await revealSetting(page, lastDomain); assert.equal(await lastDomain.inputValue(), '7');
  fs.writeFileSync(path.join(artifactDir, 'measurements.json'), JSON.stringify(measurements, null, 2));
}
module.exports = { checkSettingsFit, settleSettings, revealSetting, scrollPages, scrollToPage, horizontalOverflow };
