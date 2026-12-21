const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Tokens and cost of answers, helpers and the conversation (design-main-chat 32.4; Claude Code `/cost`) and where a
// notification's action leads (32.2). An answer of a single chat shows one muted line under it with a ? tip: the cost when
// the provider reports one (Claude), otherwise tokens only and why. A helper's detail shows all its runs; the status bar
// and `/usage` (`/cost`) show the conversation's total. A notification's action scrolls to the card that asks and focuses it.
const capability = { model: true, reasoning: true, fast: false, goal: false, taskModes: ['direct', 'work'] };
const THEMES = {
  dark: { foreground: '#cccccc', 'editor-foreground': '#cccccc', 'editor-background': '#1f1f1f', 'editorWidget-background': '#202020', 'input-background': '#313131',
    'input-foreground': '#cccccc', 'input-border': '#3c3c3c', descriptionForeground: '#9d9d9d', 'panel-border': '#2b2b2b', focusBorder: '#0078d4',
    'textLink-foreground': '#4daafc', 'editorHoverWidget-background': '#202020', 'button-background': '#0078d4', 'button-foreground': '#ffffff',
    'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc', 'toolbar-hoverBackground': '#5a5d5e50', 'icon-foreground': '#cccccc',
    'list-activeSelectionBackground': '#04395e', 'list-activeSelectionForeground': '#ffffff', 'list-hoverBackground': '#2a2d2e', colorScheme: 'dark' },
  light: { foreground: '#3b3b3b', 'editor-foreground': '#3b3b3b', 'editor-background': '#ffffff', 'editorWidget-background': '#f8f8f8', 'input-background': '#ffffff',
    'input-foreground': '#3b3b3b', 'input-border': '#cecece', descriptionForeground: '#616161', 'panel-border': '#e5e5e5', focusBorder: '#005fb8',
    'textLink-foreground': '#005fb8', 'editorHoverWidget-background': '#f8f8f8', 'button-background': '#005fb8', 'button-foreground': '#ffffff',
    'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b', 'toolbar-hoverBackground': '#b8b8b850', 'icon-foreground': '#3b3b3b',
    'list-activeSelectionBackground': '#e8e8e8', 'list-activeSelectionForeground': '#000000', 'list-hoverBackground': '#f2f2f2', colorScheme: 'light' }
};

async function setup(page, options = {}) {
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false })));
  await page.reload();
  const post = async message => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  await page.setViewportSize({ width: options.width || 900, height: options.height || 820 });
  await post({ type: 'host.initialize', panelId: 'run-usage', role: 'main', agentId: 'main-usage', title: options.title || '사용량 검사',
    conversationId: 'conversation-usage', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false,
    executionMode: 'workspace-write', model: options.model || 'claude-opus-5-5', capabilities: { submit: capability, send: capability } });
  if (options.history) await post({ type: 'conversation.history', agentId: 'main-usage', history: { conversationId: 'conversation-usage', messages: options.history } });
  return post;
}
const usageMessage = (answers, helpers = {}, total) => ({ type: 'usage.conversation', agentId: 'main-usage', conversationId: 'conversation-usage', answers, helpers,
  total: total || { inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: null, outputTokens: 0, costUsd: null, runs: 0, unreportedRuns: 0, costUnknownRuns: 0 } });

async function checkRunUsage(page) {
  if (process.env.AF_RUN_USAGE_REAL && process.env.AF_RUN_USAGE_ARTIFACT_DIR) {
    await captureReal(page, process.env.AF_RUN_USAGE_ARTIFACT_DIR, JSON.parse(fs.readFileSync(process.env.AF_RUN_USAGE_REAL, 'utf8')));
    return;
  }
  const text = (key, ...values) => page.evaluate(([k, v]) => globalThis.AgentFactoryI18n.format(k, 'ko', ...v), [key, values]);
  const history = [
    { type: 'user', id: 'q1', runId: 'run-1', text: '첫 질문' }, { type: 'assistant', id: 'a1', runId: 'run-1', phase: 'final', text: '첫 답' },
    { type: 'user', id: 'q2', runId: 'run-2', text: '둘째 질문' }, { type: 'assistant', id: 'a2', runId: 'run-2', phase: 'final', text: '둘째 답' }];
  const post = await setup(page, { history });
  // Nothing reported yet: no usage line and no status item (an empty screen is unchanged).
  assert.equal(await page.locator('.answer-usage').count(), 0);
  assert.equal(await page.locator('#status-bar [data-item-id="conversationUsage"]').count(), 0);

  const claude = { inputTokens: 27_523, cachedInputTokens: 24_656, cacheWriteInputTokens: 2_865, outputTokens: 46, costUsd: 0.00084, provider: 'claude' };
  const codex = { inputTokens: 5_000, cachedInputTokens: 0, cacheWriteInputTokens: null, outputTokens: 300, costUsd: null, provider: 'codex' };
  const total = { inputTokens: 32_523, cachedInputTokens: 24_656, cacheWriteInputTokens: null, outputTokens: 346, costUsd: 0.00084, runs: 2, unreportedRuns: 0, costUnknownRuns: 1 };
  await post(usageMessage({ 'run-1': claude, 'run-2': codex }, {}, total));
  const lines = page.locator('.answer-usage');
  assert.equal(await lines.count(), 2);
  assert.equal(await lines.nth(0).locator('.run-usage-text').textContent(), '입력 2 · 출력 46 · 캐시 읽기 25k · 캐시 쓰기 2.9k · $0.0008');
  assert.equal(await lines.nth(0).locator('.af-help-tip-bubble').textContent(), await text('usage.run.cost.estimate'));
  assert.equal(await lines.nth(1).locator('.run-usage-text').textContent(), '입력 5k · 출력 300');
  assert.equal(await lines.nth(1).locator('.af-help-tip-bubble').textContent(), await text('usage.run.cost.none', 'Codex'));
  // The line is muted and draws no border of its own.
  const style = await lines.nth(0).evaluate(node => { const css = getComputedStyle(node); return { border: css.borderTopWidth, color: css.color, body: getComputedStyle(document.body).color }; });
  assert.equal(style.border, '0px');
  assert.notEqual(style.color, style.body);

  // The conversation's total: on the status bar (cost when known) and in /usage (alias /cost) before the limits.
  const item = page.locator('#status-bar [data-item-id="conversationUsage"]');
  await item.waitFor();
  assert.equal(await item.textContent(), await text('usage.status.cost', '$0.0008'));
  assert.match(await item.getAttribute('title'), new RegExp((await text('usage.run.cost.partial', 1)).replace(/[.()]/g, '\\$&')));
  const prompt = page.locator('#prompt');
  await prompt.fill('/cost');
  await prompt.press('End'); await prompt.press('Escape'); await prompt.press('Enter');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const infos = await page.locator('#timeline article.message[data-level="info"] .notice-text').allInnerTexts();
  assert.ok(infos.includes(await text('usage.total.line', '입력 7.9k · 출력 346 · 캐시 읽기 25k · $0.0008')), JSON.stringify(infos));

  // Another conversation's record (after /clear) is not shown.
  await post({ ...usageMessage({ 'run-1': claude }), conversationId: 'conversation-old' });
  assert.equal(await page.locator('.answer-usage').count(), 0);

  // A helper's detail shows all its runs; a loop status newer than the record wins while it runs.
  await post(usageMessage({ 'run-1': claude }, { 'helper-usage/loop-usage': { inputTokens: 1_200, cachedInputTokens: 0, cacheWriteInputTokens: null, outputTokens: 80, costUsd: null, runs: 1, unreportedRuns: 0, costUnknownRuns: 1 } }, total));
  const run = { agentId: 'helper-usage', runId: 'run-h', role: 'work', status: 'completed', workProfile: 'explore', startedAt: new Date(Date.now() - 60000).toISOString(), finishedAt: new Date().toISOString() };
  await post({ type: 'agents.list', agents: [], workflowsComplete: true, workflows: [{ loopId: 'loop-usage', workAgentId: 'helper-usage', taskMode: 'work', status: 'completed',
    parentAgentId: 'main-usage', parentConversationId: 'conversation-usage', dispatchedAt: run.startedAt, updatedAt: run.finishedAt,
    workflow: { id: 'flow-usage', title: '사용량 보조자', index: 0, tasks: [{ id: 'task-usage', title: '사용량 보조자', workRunId: 'run-h', workStatus: 'completed', workRun: run, workProfile: 'explore' }] } }] });
  await page.locator('#helper-dock-list .af-list-row').first().click();
  const spent = page.locator('#helper-dock-detail .helper-usage');
  await spent.waitFor();
  assert.equal(await spent.locator('.run-usage-text').textContent(), '입력 1.2k · 출력 80');
  assert.equal(await spent.locator('.af-help-tip-bubble').textContent(), await text('usage.run.cost.noneAll'));

  // A notification's action: the permission card that asks is scrolled into view and its first choice focused.
  await page.locator('#helper-dock-back').click();
  await post({ type: 'permission.event', runId: 'run-2', event: { kind: 'request', request: { id: 'perm-plan', kind: 'plan', category: 'plan', title: '계획', plan: '1. 고치기',
    choices: ['approve', 'keepPlanning'], disabled: {}, agentId: 'main-usage', runId: 'run-2', provider: 'claude' } } });
  await page.setViewportSize({ width: 900, height: 420 });
  await page.locator('#timeline').evaluate(node => { node.scrollTop = 0; });
  await post({ type: 'notification.focus', runId: 'run-2', card: 'permission', id: 'perm-plan', ask: 'plan' });
  await page.waitForFunction(() => document.activeElement?.closest('[data-id="permission-perm-plan"]'));
  const inView = await page.locator('[data-id="permission-perm-plan"]').evaluate(node => {
    const box = node.getBoundingClientRect(), view = document.getElementById('timeline').getBoundingClientRect();
    return box.bottom > view.top && box.top < view.bottom;
  });
  assert.equal(inView, true);
  // A card that is gone leads to the run's answer.
  await page.locator('#prompt').focus();
  await post({ type: 'notification.focus', runId: 'run-1', card: 'permission', id: 'missing' });
  await page.waitForFunction(() => document.activeElement?.closest('[data-id="a1"]'));
}

// AF_RUN_USAGE_REAL=<json> ({ title, model, messages, usage, workflows?, permission? }) from a real chat, with AF_RUN_USAGE_ARTIFACT_DIR,
// captures the chat and a helper's detail in the dark and light themes for direct review.
async function captureReal(page, dir, real) {
  const post = await setup(page, { title: real.title, model: real.model, history: real.messages, width: 960, height: 900 });
  if (real.workflows) await post({ type: 'agents.list', agents: [], workflowsComplete: true, workflows: real.workflows });
  await post(real.usage);
  for (const theme of ['dark', 'light']) {
    await page.evaluate(({ theme, colors }) => {
      document.body.classList.remove('vscode-dark', 'vscode-light');
      document.body.classList.add('vscode-' + theme);
      const root = document.documentElement;
      for (const [name, value] of Object.entries(colors)) if (name !== 'colorScheme') root.style.setProperty('--vscode-' + name, value);
      root.style.colorScheme = colors.colorScheme;
    }, { theme, colors: THEMES[theme] });
    if (await page.locator('#helper-dock-back').isVisible()) await page.locator('#helper-dock-back').click();
    await page.locator('#timeline').evaluate(element => { element.scrollTop = element.scrollHeight; });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(dir, `run-usage-chat-${theme}-v1.png`) });
    if (real.workflows?.length) {
      await page.locator('#helper-dock-list .af-list-row').first().click();
      await page.locator('#helper-dock-detail .helper-detail-panel').waitFor();
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(dir, `run-usage-helper-${theme}-v1.png`) });
    }
  }
}

module.exports = { checkRunUsage };
