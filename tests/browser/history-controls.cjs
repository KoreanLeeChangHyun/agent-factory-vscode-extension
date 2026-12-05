const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function checkHistoryControls(page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const fixture = { agentId: 'history-ui-agent', conversationId: 'history-ui-conversation', autoScroll: false, botsEnabled: false, historyNextBefore: 'earlier-boundary', timeline: Array.from({ length: 401 }, (_, i) => ({ type: 'assistant', phase: 'final', id: 'history-ui-' + i, runId: 'history-run-' + i, text: 'Retained message ' + i })) };
  const themes = {
    dark: ['#d4d4d4', '#1e1e1e', '#252526', '#454545', '#3a3a3a', '#007acc', 'dark'],
    light: ['#333333', '#ffffff', '#f3f3f3', '#cccccc', '#e5e5e5', '#005fb8', 'light'],
    'high-contrast': ['#ffffff', '#000000', '#000000', '#ffffff', '#333333', '#ffff00', 'dark'],
    'high-contrast-light': ['#000000', '#ffffff', '#ffffff', '#000000', '#cccccc', '#0000ff', 'light']
  };
  const report = [];
  for (const [theme, colors] of Object.entries(themes)) {
    for (const width of [320, 795]) {
      await page.setViewportSize({ width, height: 740 });
      await page.evaluate(value => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(value)), fixture);
      await page.goto(new URL('/?lang=ko', page.url()).href);
      await page.waitForSelector('[data-id="history-ui-400"]');
      await page.evaluate(({ theme, colors }) => {
        document.body.className = 'vscode-' + theme;
        const root = document.documentElement;
        ['foreground', 'editor-foreground', 'terminal-foreground'].forEach(name => root.style.setProperty('--vscode-' + name, colors[0]));
        ['editor-background', 'terminal-background'].forEach(name => root.style.setProperty('--vscode-' + name, colors[1]));
        root.style.setProperty('--vscode-editorWidget-background', colors[2]);
        root.style.setProperty('--vscode-button-secondaryBackground', colors[2]);
        root.style.setProperty('--vscode-button-secondaryForeground', colors[0]);
        root.style.setProperty('--vscode-button-secondaryHoverBackground', colors[4]);
        root.style.setProperty('--vscode-panel-border', colors[3]);
        root.style.setProperty('--vscode-toolbar-hoverBackground', colors[4]);
        root.style.setProperty('--vscode-focusBorder', colors[5]);
        root.style.colorScheme = colors[6];
      }, { theme, colors });
      await settle();
      // No page or load buttons (사용자님 2026-12-05, D): scrolling reaches every message and the host's older page.
      assert.equal(await page.locator('.history-pages, .history-older').count(), 0);
      const artifactDir = process.env.AF_HISTORY_CONTROLS_ARTIFACT_DIR;
      const walkUp = () => page.evaluate(async () => {
        const timeline = document.getElementById('timeline');
        const seen = new Map();
        for (let i = 0; i < 60; i++) {
          for (const node of timeline.querySelectorAll(':scope > .message')) seen.set(node.dataset.id, node.querySelector('.message-content').textContent.trim());
          if (window.sentMessages.some(message => message.type === 'history.request')) break;
          const first = timeline.querySelector(':scope > .message');
          timeline.scrollTop += first.getBoundingClientRect().top - timeline.getBoundingClientRect().top - 50;
          timeline.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }));
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
        return Object.fromEntries(seen);
      });
      const retained = await walkUp();
      assert.equal(Object.keys(retained).length, 401, 'Every retained message is reached by scrolling up');
      for (let i = 0; i < 401; i++) assert.equal(retained['history-ui-' + i], 'Retained message ' + i);
      assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'history.request')), [{ type: 'history.request', before: 'earlier-boundary', session: undefined }]);
      const status = page.locator('#timeline > .history-feedback');
      assert.equal(await status.textContent(), '이력 응답 대기');
      const box = await status.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, 'The waiting line stays inside the narrow viewport');
      const measured = [await status.evaluate(node => { const style = getComputedStyle(node), box = node.getBoundingClientRect(); return { text: node.textContent, width: box.width, color: style.color }; })];
      if (artifactDir && ['dark', 'light'].includes(theme)) {
        fs.mkdirSync(artifactDir, { recursive: true });
        await page.screenshot({ path: path.join(artifactDir, 'after-' + theme + '-' + width + '.png') });
      }
      await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'conversation.history', agentId: 'history-ui-agent', history: { conversationId: 'history-ui-conversation', messages: [{ type: 'assistant', phase: 'final', id: 'history-ui-earlier', runId: 'history-run-earlier', text: 'Earlier provider content preserved' }] } } })));
      await page.waitForSelector('[data-id="history-ui-earlier"]');
      assert.equal(await page.locator('[data-id="history-ui-earlier"] .message-content').textContent().then(text => text.trim()), 'Earlier provider content preserved');
      await page.waitForFunction(() => window.saved.historyNextBefore === undefined);
      assert.ok(await page.locator('#timeline > .message').count() <= 400, 'The window stays within 400 messages');
      report.push({ theme, width, status: measured, scrollingAndLoading: 'passed' });
    }
  }
  if (process.env.AF_HISTORY_CONTROLS_REPORT) fs.writeFileSync(process.env.AF_HISTORY_CONTROLS_REPORT, JSON.stringify(report, null, 2));
  console.log('History controls own checks passed: ' + JSON.stringify(report.map(({ theme, width, status }) => ({ theme, width, status: status[0] }))));
}

module.exports = { checkHistoryControls };
