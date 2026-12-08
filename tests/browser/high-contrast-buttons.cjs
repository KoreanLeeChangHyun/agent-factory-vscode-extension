const assert = require('node:assert/strict');
const { applyTheme, themeShots } = require('./theme-shots.cjs');
const { settleTransitions } = require('../support/settle-transitions.cjs');

// High contrast (research 2026-12-08 #6): a primary button keeps the theme's contrast border, enabled or disabled, like
// VS Code's own buttons; the interview box's disabled "보내기" once read as plain text there.
exports.checkHighContrastButtons = async function (page) {
  const emit = async value => {
    await page.evaluate(value => window.postMessage(value, '*'), value);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const capability = { model: true, taskModes: ['direct'] };
  await page.setViewportSize({ width: 760, height: 620 });
  // The bot stays out of the way of the box's send button in the capture.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false, botsEnabled: false, botVisible: false })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'high-contrast', role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  const table = '| 선택지 | 결정 | 장점 | 단점 |\n|---|---|---|---|\n| 1 | 집 | 조용함 | 고립 |\n| 2 | 사무실 | 협업 | 소음 |';
  await emit({ type: 'chat.assistant', text: '**질문 [1/2]:** 어디에서 일하시겠습니까?\n\n' + table, phase: 'final', runId: 'contrast-question' });
  const send = page.locator('#interview-dock .interview-dock-send');
  await send.waitFor();
  await applyTheme(page, 'high-contrast');
  await settleTransitions(page);
  await themeShots(page, process.env.AF_HIGH_CONTRAST_SHOT, ['high-contrast'], page.locator('#interview-dock'));
  const border = async () => { await settleTransitions(page); return send.evaluate(button => { const style = getComputedStyle(button); return { width: style.borderTopWidth, color: style.borderTopColor, disabled: button.disabled }; }); };
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--vscode-contrastBorder').trim()), '#6fc3df');
  assert.deepEqual(await border(), { width: '1px', color: 'rgb(111, 195, 223)', disabled: false }, 'The primary button shows the contrast border');
  await send.evaluate(button => { button.disabled = true; });
  assert.deepEqual(await border(), { width: '1px', color: 'rgb(111, 195, 223)', disabled: true }, 'So does a disabled one');
  await send.evaluate(button => { button.disabled = false; });
  // Ordinary dark theme: the primary button keeps its borderless fill.
  await applyTheme(page, 'dark');
  assert.equal((await border()).color, 'rgba(0, 0, 0, 0)');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
};
