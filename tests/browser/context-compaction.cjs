const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Context usage, compaction and the rewind key as Claude Code has them (design-main-chat 28): "/context" leaves one line
// with the used tokens, the window and how the provider compacts automatically; the first observation at 80% or more
// warns once until the conversation drops below it again; "/compact [instructions]" passes the instructions only to a
// provider that takes them and keeps the draft with the reason otherwise; a compaction stays in the chat as the
// compaction row with its instructions and summary, or a ? tip naming why there is no summary; Esc twice on an empty
// composer opens the rewind list. Every provider uses the same view; only the capability differs.
const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'work-verification'] };
const PROVIDERS = {
  claude: { supported: true, mode: 'in-place', instructions: true, summary: true, auto: true, window: true },
  codex: { supported: true, mode: 'in-place', instructions: false, instructionsReason: 'Codex compaction (thread/compact/start) takes no summary instructions',
    summary: false, summaryReason: 'Codex keeps the compaction summary encrypted', auto: true, window: true },
  antigravity: { supported: true, mode: 'continue', instructions: true, summary: true, auto: false,
    autoReason: 'Antigravity reports no context window, so the point near the limit is unknown', window: false, windowReason: 'Antigravity reports no context window' }
};
const capabilities = provider => ({ submit: capability, send: capability, compact: true, compaction: PROVIDERS[provider] });

// VS Code's Default Dark Modern and Light Modern colours for the tokens the chat reads (as composer-input.cjs).
const THEMES = {
  dark: { foreground: '#cccccc', 'editor-foreground': '#cccccc', 'editor-background': '#1f1f1f', 'editorWidget-background': '#202020', 'input-background': '#313131',
    'input-foreground': '#cccccc', 'input-border': '#3c3c3c', descriptionForeground: '#9d9d9d', 'panel-border': '#2b2b2b', focusBorder: '#0078d4',
    'textLink-foreground': '#4daafc', 'editorHoverWidget-background': '#202020', 'button-background': '#0078d4', 'button-foreground': '#ffffff',
    'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc', 'toolbar-hoverBackground': '#5a5d5e50', 'icon-foreground': '#cccccc', colorScheme: 'dark' },
  light: { foreground: '#3b3b3b', 'editor-foreground': '#3b3b3b', 'editor-background': '#ffffff', 'editorWidget-background': '#f8f8f8', 'input-background': '#ffffff',
    'input-foreground': '#3b3b3b', 'input-border': '#cecece', descriptionForeground: '#3b3b3b', 'panel-border': '#e5e5e5', focusBorder: '#005fb8',
    'textLink-foreground': '#005fb8', 'editorHoverWidget-background': '#f8f8f8', 'button-background': '#005fb8', 'button-foreground': '#ffffff',
    'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b', 'toolbar-hoverBackground': '#b8b8b850', 'icon-foreground': '#3b3b3b', colorScheme: 'light' }
};

async function setup(page, provider, timeline = []) {
  await page.evaluate(timeline => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false, timeline })), timeline);
  await page.reload();
  const post = async message => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  await post({ type: 'host.initialize', panelId: 'context-compaction', role: 'main', conductorChat: false, agentId: 'single-ctx', title: '컨텍스트 검사',
    conversationId: 'conversation-ctx', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false,
    executionMode: 'workspace-write', capabilities: capabilities(provider) });
  return post;
}

async function command(page, text) {
  const prompt = page.locator('#prompt');
  await prompt.fill(text);
  await prompt.press('End');
  await prompt.press('Escape');
  await prompt.press('Enter');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function checkContextCompaction(page) {
  if (process.env.AF_CONTEXT_COMPACTION_REAL && process.env.AF_CONTEXT_COMPACTION_ARTIFACT_DIR) {
    await captureReal(page, process.env.AF_CONTEXT_COMPACTION_ARTIFACT_DIR, JSON.parse(fs.readFileSync(process.env.AF_CONTEXT_COMPACTION_REAL, 'utf8')));
    return;
  }
  const text = (key, ...values) => page.evaluate(([k, v]) => globalThis.AgentFactoryI18n.format(k, 'ko', ...v), [key, values]);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  const notices = level => page.locator(`#timeline article.message[data-level="${level}"] .notice-text`).allInnerTexts();
  const prompt = page.locator('#prompt');

  // Codex: the window is known. Before any observation "/context" says so.
  let post = await setup(page, 'codex');
  await command(page, '/context');
  assert.deepEqual(await notices('info'), [await text('context.none')]);
  // The first observation at 80% or more warns once; it re-arms below 80% (after a compaction or /clear).
  await post({ type: 'context.usage', usedTokens: 82000, contextWindowTokens: 100000 });
  await post({ type: 'context.usage', usedTokens: 85000, contextWindowTokens: 100000 });
  assert.deepEqual(await notices('warning'), [await text('context.near.limit', '82%', '18%')]);
  await command(page, '/context');
  const line = (await notices('info')).at(-1);
  assert.equal(line, await text('context.used', '85,000', '100,000', '85%', '15%', await text('context.auto.on')));
  await post({ type: 'context.usage', usedTokens: 10000, contextWindowTokens: 100000 });
  await post({ type: 'context.usage', usedTokens: 91000, contextWindowTokens: 100000 });
  assert.equal((await notices('warning')).length, 2, 'a conversation that grows again past 80% is warned again');
  // "/compact <instructions>": Codex takes none, so nothing is sent and the draft stays with the reason.
  await command(page, '/compact 테스트 결과 위주로');
  assert.equal((await sent('conversation.compact')).length, 0);
  assert.equal(await prompt.inputValue(), '/compact 테스트 결과 위주로');
  assert.match((await notices('warning')).at(-1), new RegExp(await text('compaction.reason.instructions.codex').then(value => value.slice(0, 12).replace(/[()/]/g, '.'))));
  // "/compact" alone runs; Codex keeps its summary encrypted, so the row names that in a ? tip.
  await command(page, '/compact');
  assert.deepEqual((await sent('conversation.compact')).at(-1), { type: 'conversation.compact' });
  await post({ type: 'conversation.compacted', status: 'compacted', mode: 'in-place', before: 182000, after: 41000 });
  let row = page.locator('#timeline article.message-compaction').last();
  assert.equal(await row.locator('.message-content > span').nth(1).innerText(), await text('compaction.done.tokens', '182k', '41k'));
  assert.equal(await row.locator('.af-help-tip-bubble').textContent(), await text('compaction.reason.summary.codex'));
  assert.equal(await row.locator('.compaction-summary').count(), 0);

  // Claude: the instructions reach the host and the row keeps them with Claude's summary; it survives a reload.
  post = await setup(page, 'claude');
  await command(page, '/compact 테스트 결과 위주로');
  assert.deepEqual((await sent('conversation.compact')).at(-1), { type: 'conversation.compact', instructions: '테스트 결과 위주로' });
  assert.equal(await prompt.inputValue(), '');
  await post({ type: 'conversation.compacted', status: 'compacted', mode: 'in-place', before: 24364, after: 7295, instructions: '테스트 결과 위주로',
    summary: '1. **요청**: ORCHID를 기억하기.\n2. 테스트는 모두 통과.' });
  row = page.locator('#timeline article.message-compaction').last();
  assert.equal(await row.locator('.compaction-instructions').innerText(), await text('compaction.instructions', '테스트 결과 위주로'));
  assert.match(await row.locator('.compaction-summary').innerText(), /ORCHID를 기억하기[\s\S]*테스트는 모두 통과/);
  assert.equal(await row.locator('.compaction-summary strong').count(), 1, 'the summary is rendered as Markdown');
  assert.equal(await row.locator('.af-help-tip').count(), 0);
  const saved = await page.evaluate(() => window.savedState?.timeline || JSON.parse(sessionStorage.getItem('agent-factory-chat-state') || 'null')?.timeline);
  if (saved) assert.ok(saved.some(item => item.compactionRecord && item.summary), 'the compaction row is part of the saved chat');
  // A failed compaction is one error notice.
  await command(page, '/compact');
  await post({ type: 'conversation.compacted', status: 'failed', reason: 'claude exited 1' });
  assert.match((await notices('error')).at(-1), /claude exited 1/);

  // Antigravity: no window. "/context" shows the size, the unknown window and why auto-compaction is unavailable; no warning.
  post = await setup(page, 'antigravity');
  await post({ type: 'context.usage', usedTokens: 912818, contextWindowTokens: 0 });
  assert.deepEqual(await notices('warning'), []);
  await command(page, '/context');
  assert.equal((await notices('info')).at(-1), await text('context.used.only', '912,818', await text('compaction.reason.window.antigravity'),
    await text('context.auto.off', await text('compaction.reason.auto.antigravity'))));
  await command(page, '/compact 코드 경로만');
  assert.deepEqual((await sent('conversation.compact')).at(-1), { type: 'conversation.compact', instructions: '코드 경로만' });
  await post({ type: 'conversation.compacted', status: 'compacted', mode: 'continue', before: 12818, instructions: '코드 경로만', summary: '요약: src/app.ts를 고침.' });
  row = page.locator('#timeline article.message-compaction').last();
  assert.equal(await row.locator('.message-content > span').nth(1).innerText(), await text('compaction.done.before', '13k'));
  assert.match(await row.locator('.compaction-summary').innerText(), /src\/app\.ts/);

  // Esc twice on an empty composer opens the rewind list; with a draft it does nothing.
  post = await setup(page, 'claude');
  await post({ type: 'conversation.history', agentId: 'single-ctx', history: { conversationId: 'conversation-ctx', messages: [
    { id: 'q-1', type: 'user', runId: 'run-1', text: 'APPLE 질문' }, { id: 'a-1', type: 'assistant', runId: 'run-1', phase: 'final', text: 'APPLE 답변' }] } });
  const menu = page.locator('#prompt-shortcut-menu');
  await prompt.fill('초안');
  await prompt.press('Escape');
  await prompt.press('Escape');
  assert.equal(await menu.isHidden(), true);
  assert.equal(await prompt.inputValue(), '초안');
  await prompt.fill('');
  await prompt.press('Escape');
  await prompt.press('Escape');
  await menu.waitFor({ state: 'visible' });
  assert.match(await menu.innerText(), /APPLE 질문/);
  await page.keyboard.press('Enter');
  assert.deepEqual((await sent('chat.rewind')).at(-1), { type: 'chat.rewind', runId: 'run-1' });
}

// AF_CONTEXT_COMPACTION_REAL=<json> ({ provider, messages, usage, compaction }) from a real chat and its real compaction,
// with AF_CONTEXT_COMPACTION_ARTIFACT_DIR, captures the chat in the dark and light themes for direct review.
async function captureReal(page, dir, real) {
  const post = await setup(page, real.provider);
  if (real.messages) await post({ type: 'conversation.history', agentId: 'single-ctx', history: { conversationId: 'conversation-ctx', messages: real.messages } });
  if (real.usage) await post({ type: 'context.usage', ...real.usage });
  await command(page, '/context');
  if (real.compaction) await post({ type: 'conversation.compacted', ...real.compaction });
  for (const theme of ['dark', 'light']) {
    await page.evaluate(({ theme, colors }) => {
      document.body.classList.remove('vscode-dark', 'vscode-light');
      document.body.classList.add('vscode-' + theme);
      const root = document.documentElement;
      for (const [name, value] of Object.entries(colors)) if (name !== 'colorScheme') root.style.setProperty('--vscode-' + name, value);
      root.style.colorScheme = colors.colorScheme;
    }, { theme, colors: THEMES[theme] });
    await page.locator('#timeline').evaluate(element => { element.scrollTop = element.scrollHeight; });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(dir, `context-compaction-${real.provider}-${theme}-v1.png`) });
  }
}

module.exports = { checkContextCompaction };
