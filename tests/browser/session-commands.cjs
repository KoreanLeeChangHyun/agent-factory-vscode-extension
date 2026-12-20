const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Output styles, side questions, recaps, usage limits and command arguments as Claude Code has them (design-main-chat 31):
// "/output-style" lists the styles with the current one marked and applies the choice from the next message; "/btw" asks
// beside a running answer without queueing and shows the answer apart from the conversation; "/recap" and the automatic
// recap after being away show one line; "/usage" and the near, reached and reset lines follow the account windows;
// "/model opus", "/effort high" and "/fast on" choose directly. Every provider uses the same view; only capabilities differ.
const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work', 'work-verification'] };
const STYLES = [{ name: 'default', source: 'builtin', keepCodingInstructions: true },
  ...['Proactive', 'Concise', 'Explanatory', 'Learning'].map(name => ({ name, source: 'builtin', keepCodingInstructions: true, description: name })),
  { name: 'Pirate', source: 'project', keepCodingInstructions: false, description: 'Talks like a pirate' }];
const PROVIDERS = {
  claude: { model: 'claude-opus-5-5', application: 'native', mode: 'fork' },
  codex: { model: 'gpt-6-luna', application: 'prompt', mode: 'transcript', reason: 'codex has no output styles; the style\'s instructions follow each request' },
  antigravity: { model: 'gemini-3-pro', application: 'prompt', mode: 'transcript', reason: 'antigravity has no output styles; the style\'s instructions follow each request' }
};
const capabilities = (provider, extra = {}) => ({ submit: capability, send: capability, compact: true,
  outputStyles: { items: STYLES, default: 'default', application: PROVIDERS[provider].application, ...(PROVIDERS[provider].reason ? { reason: PROVIDERS[provider].reason } : {}) },
  sessionRecap: { supported: true, auto: true }, sideQuestions: { supported: true, mode: PROVIDERS[provider].mode }, ...extra });
// VS Code's Default Dark Modern and Light Modern colours for the tokens the chat reads (as composer-input.cjs).
const THEMES = {
  dark: { foreground: '#cccccc', 'editor-foreground': '#cccccc', 'editor-background': '#1f1f1f', 'editorWidget-background': '#202020', 'input-background': '#313131',
    'input-foreground': '#cccccc', 'input-border': '#3c3c3c', descriptionForeground: '#9d9d9d', 'panel-border': '#2b2b2b', focusBorder: '#0078d4',
    'textLink-foreground': '#4daafc', 'editorHoverWidget-background': '#202020', 'button-background': '#0078d4', 'button-foreground': '#ffffff',
    'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc', 'toolbar-hoverBackground': '#5a5d5e50', 'icon-foreground': '#cccccc',
    'list-activeSelectionBackground': '#04395e', 'list-activeSelectionForeground': '#ffffff', 'list-hoverBackground': '#2a2d2e', colorScheme: 'dark' },
  light: { foreground: '#3b3b3b', 'editor-foreground': '#3b3b3b', 'editor-background': '#ffffff', 'editorWidget-background': '#f8f8f8', 'input-background': '#ffffff',
    'input-foreground': '#3b3b3b', 'input-border': '#cecece', descriptionForeground: '#3b3b3b', 'panel-border': '#e5e5e5', focusBorder: '#005fb8',
    'textLink-foreground': '#005fb8', 'editorHoverWidget-background': '#f8f8f8', 'button-background': '#005fb8', 'button-foreground': '#ffffff',
    'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b', 'toolbar-hoverBackground': '#b8b8b850', 'icon-foreground': '#3b3b3b',
    'list-activeSelectionBackground': '#e8e8e8', 'list-activeSelectionForeground': '#000000', 'list-hoverBackground': '#f2f2f2', colorScheme: 'light' }
};

async function setup(page, provider, options = {}) {
  await page.evaluate(timeline => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ uiLanguage: 'ko', botVisible: false, timeline })), options.timeline || []);
  await page.reload();
  const post = async message => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  await post({ type: 'host.initialize', panelId: 'session-commands', role: 'main', conductorChat: false, agentId: options.agentId === undefined ? 'single-style' : options.agentId,
    title: '스타일 검사', conversationId: 'conversation-style', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false,
    executionMode: 'workspace-write', model: PROVIDERS[provider].model, capabilities: capabilities(provider, options.capabilities) });
  if (options.history) await post({ type: 'conversation.history', agentId: 'single-style', history: { conversationId: 'conversation-style', messages: options.history } });
  await post({ type: 'models.list', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'gpt-6-luna', 'gemini-3-pro'], fastProviders: ['codex'] });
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

async function checkSessionCommands(page) {
  if (process.env.AF_SESSION_COMMANDS_REAL && process.env.AF_SESSION_COMMANDS_ARTIFACT_DIR) {
    await captureReal(page, process.env.AF_SESSION_COMMANDS_ARTIFACT_DIR, JSON.parse(fs.readFileSync(process.env.AF_SESSION_COMMANDS_REAL, 'utf8')));
    return;
  }
  const text = (key, ...values) => page.evaluate(([k, v]) => globalThis.AgentFactoryI18n.format(k, 'ko', ...v), [key, values]);
  const sent = type => page.evaluate(kind => window.sentMessages.filter(message => message.type === kind), type);
  const notices = level => page.locator(`#timeline article.message[data-level="${level}"] .notice-text`).allInnerTexts();
  const prompt = page.locator('#prompt');
  const styleMenu = page.locator('#output-style-menu');

  // Codex: "/output-style" lists Claude Code's styles with the current one marked, and a ? tip says how Codex gets them.
  let post = await setup(page, 'codex');
  await command(page, '/output-style');
  await styleMenu.waitFor({ state: 'visible' });
  assert.deepEqual(await styleMenu.locator('[role="option"] strong').allInnerTexts(), ['Default', 'Proactive', 'Concise', 'Explanatory', 'Learning', 'Pirate']);
  assert.equal(await styleMenu.locator('[aria-selected="true"] .output-style-current').count(), 1, 'Default is current and highlighted');
  assert.equal(await styleMenu.locator('.af-help-tip-bubble').textContent(), await text('outputStyle.reason.prompt'));
  await prompt.press('ArrowDown');
  await prompt.press('ArrowDown');
  await prompt.press('ArrowDown');
  await prompt.press('Enter');
  assert.equal(await styleMenu.isHidden(), true);
  assert.deepEqual((await notices('info')).at(-1), await text('outputStyle.selected', 'Explanatory'));
  // The style travels with the next message; an unknown name keeps the draft with the reason.
  await prompt.fill('설명해 줘');
  await prompt.press('Enter');
  assert.equal((await sent('chat.send')).at(-1).execution.outputStyle, 'Explanatory');
  await command(page, '/output-style pIrAtE');
  assert.deepEqual((await notices('info')).at(-1), await text('outputStyle.selected', 'Pirate'));
  await command(page, '/output-style Shouty');
  assert.equal((await notices('warning')).at(-1), await text('outputStyle.unknown', 'Shouty'));
  assert.equal(await prompt.inputValue(), '/output-style Shouty');

  // "/btw" while an answer runs: asked at once, not queued, shown apart and closed with ×.
  await prompt.fill('');
  await post({ type: 'run.state', running: true });
  const sends = (await sent('chat.send')).length;
  await command(page, '/btw 지금 어떤 파일을 고치고 있어?');
  assert.equal((await sent('chat.send')).length, sends, 'a side question is never queued behind the run');
  const ask = (await sent('sideQuestion.ask')).at(-1);
  assert.equal(ask.question, '지금 어떤 파일을 고치고 있어?');
  const row = page.locator(`#timeline [data-side-id="${ask.id}"]`);
  assert.equal(await row.locator('.side-question-label').innerText(), await text('sideQuestion.label'));
  assert.equal(await row.locator('.side-question-waiting').count(), 1);
  await post({ type: 'sideQuestion.answer', id: ask.id, answer: '`src/app.ts`를 **고치는 중**입니다.' });
  assert.match(await row.locator('.side-question-body').innerText(), /src\/app\.ts를 고치는 중입니다/);
  assert.equal(await row.locator('.side-question-body strong').count(), 1, 'the answer is Markdown');
  const background = await row.evaluate(node => getComputedStyle(node).backgroundColor);
  const answerBorder = await row.evaluate(node => getComputedStyle(node).borderTopWidth);
  assert.notEqual(background, 'rgba(0, 0, 0, 0)', 'the side row stands apart from the conversation');
  assert.equal(answerBorder, '0px', 'no border of its own');
  await row.locator('.side-question-close').click();
  assert.equal(await page.locator(`#timeline [data-side-id="${ask.id}"]`).count(), 0);
  // A failed side question says why.
  await command(page, '/btw 실패?');
  const failed = (await sent('sideQuestion.ask')).at(-1);
  await post({ type: 'sideQuestion.answer', id: failed.id, error: 'codex exited 1' });
  assert.equal(await page.locator(`#timeline [data-side-id="${failed.id}"] .side-question-error`).innerText(), 'codex exited 1');
  await post({ type: 'run.state', running: false });

  // "/recap": one line, as a recap row.
  await command(page, '/recap');
  const recap = (await sent('sideQuestion.ask')).at(-1);
  assert.equal(recap.recap, true);
  await post({ type: 'sideQuestion.answer', id: recap.id, answer: '로그인 버그를 고쳤고 테스트가 남았습니다.' });
  assert.equal(await page.locator(`#timeline [data-side-id="${recap.id}"] .side-question-label`).innerText(), await text('recap.label'));

  // "/model sonnet", "/effort high", "/fast on" choose directly and travel with the next message.
  await command(page, '/model luna');
  assert.match((await notices('info')).at(-1), /^모델: .*luna.* · 다음 메시지부터 적용$/i);
  await command(page, '/effort high');
  assert.equal((await notices('info')).at(-1), await text('command.effort.selected', 'high'));
  await command(page, '/fast on');
  assert.equal((await notices('info')).at(-1), await text('command.fast.on'));
  await command(page, '/effort extreme');
  assert.equal((await notices('warning')).at(-1), await text('command.effort.unknown', 'extreme'));
  await prompt.fill('다음 메시지');
  await prompt.press('Enter');
  const execution = (await sent('chat.send')).at(-1).execution;
  assert.deepEqual([execution.model, execution.reasoningEffort, execution.fast], ['gpt-6-luna', 'high', true]);
  await command(page, '/model nothing-like-this');
  assert.equal((await notices('warning')).at(-1), await text('command.model.unknown', 'nothing-like-this'));

  // "/usage" and the near, reached and reset lines follow the chat's account windows.
  await prompt.fill('');
  await command(page, '/usage');
  assert.equal((await notices('info')).at(-1), await text('usage.none'));
  const now = Math.floor(Date.now() / 1000);
  await post({ type: 'usage.accounts', accounts: { codex: { fiveHourUsedPercent: 86, fiveHourResetsAt: now + 3600, weeklyUsedPercent: 20, weeklyResetsAt: now + 86400 * 3 } } });
  assert.match((await notices('warning')).at(-1), /5시간 한도의 86%를 썼습니다/);
  await post({ type: 'usage.accounts', accounts: { codex: { fiveHourUsedPercent: 90, fiveHourResetsAt: now + 3600, weeklyUsedPercent: 20, weeklyResetsAt: now + 86400 * 3 } } });
  assert.equal((await notices('warning')).filter(line => /5시간 한도의/.test(line)).length, 1, 'warned once per window and refill');
  await command(page, '/usage');
  assert.match((await notices('info')).at(-1), /^사용 한도 · 5시간 한도 86% 사용|^사용 한도 · 5시간 한도 90% 사용/);
  await post({ type: 'usage.accounts', accounts: { codex: { fiveHourUsedPercent: 100, fiveHourResetsAt: now + 2, weeklyUsedPercent: 20, weeklyResetsAt: now + 86400 * 3 } } });
  assert.match((await notices('warning')).at(-1), /5시간 한도에 도달했습니다/);
  await page.waitForTimeout(2500);
  await post({ type: 'usage.accounts', accounts: { codex: { fiveHourUsedPercent: 100, fiveHourResetsAt: now + 2, weeklyUsedPercent: 20, weeklyResetsAt: now + 86400 * 3 } } });
  assert.equal((await notices('info')).at(-1), await text('usage.reset', await text('usage.window.fiveHour')));
  // A window past its refill time has no current reading; "/usage" says so instead of showing the old percentage.
  await command(page, '/usage');
  assert.match((await notices('info')).at(-1), new RegExp('^사용 한도 · ' + await text('usage.window.stale', await text('usage.window.fiveHour')) + ' · 주간 한도 20% 사용'));

  // Antigravity: Fast is disabled with its reason; the style applies by prompt the same way.
  await setup(page, 'antigravity');
  await command(page, '/fast on');
  assert.match((await notices('warning')).at(-1), /\/fast/);
  await command(page, '/output-style learning');
  assert.equal((await notices('info')).at(-1), await text('outputStyle.selected', 'Learning'));

  // Claude: the automatic recap after being away (3 turns, 3 minutes, window unfocused), once. Restored history has no
  // arrival time, so its answers count as older than three minutes.
  const turns = [1, 2, 3].flatMap(index => [{ type: 'user', id: 'q' + index, runId: 'run-' + index, text: '질문 ' + index },
    { type: 'assistant', id: 'a' + index, runId: 'run-' + index, phase: 'final', text: '답 ' + index }]);
  await setup(page, 'claude', { history: turns.slice(0, 4) });
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
  assert.equal((await sent('sideQuestion.ask')).length, 0, 'two turns are too few');
  post = await setup(page, 'claude', { history: turns });
  const before = (await sent('sideQuestion.ask')).length;
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
  const auto = await sent('sideQuestion.ask');
  assert.equal(auto.length, before + 1);
  assert.equal(auto.at(-1).recap, true);
  await post({ type: 'sideQuestion.answer', id: auto.at(-1).id, answer: '세 질문에 답했습니다.' });
  await page.evaluate(() => { window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus')); });
  assert.equal((await sent('sideQuestion.ask')).length, before + 1, 'never two recaps in a row');

  // Without a conversation the side commands are disabled with the reason in the "/" menu; without the capability too.
  post = await setup(page, 'claude', { agentId: '', capabilities: { outputStyles: undefined } });
  await prompt.click();
  await page.keyboard.type('/');
  await post({ type: 'promptShortcuts.result', shortcuts: [] });
  const menu = page.locator('#prompt-shortcut-menu');
  for (const [name, reason] of [['btw', await text('sideQuestion.empty')], ['recap', await text('sideQuestion.empty')], ['output-style', await text('outputStyle.unsupported')]]) {
    const item = menu.locator(`[data-command="${name}"]`);
    assert.equal(await item.getAttribute('aria-disabled'), 'true', name);
    assert.equal(await item.locator('.af-help-tip-bubble').textContent(), reason);
  }
  await prompt.press('Escape');
}

// AF_SESSION_COMMANDS_REAL=<json> ({ provider, messages, style, side: {question, answer}, recap, accounts }) from a real chat,
// with AF_SESSION_COMMANDS_ARTIFACT_DIR, captures the chat in the dark and light themes for direct review.
async function captureReal(page, dir, real) {
  const post = await setup(page, real.provider);
  if (real.messages) await post({ type: 'conversation.history', agentId: 'single-style', history: { conversationId: 'conversation-style', messages: real.messages } });
  if (real.style) await command(page, '/output-style ' + real.style);
  if (real.accounts) await post({ type: 'usage.accounts', accounts: real.accounts });
  await command(page, '/usage');
  const answer = async (body, entry) => {
    const ask = (await page.evaluate(() => window.sentMessages.filter(message => message.type === 'sideQuestion.ask'))).at(-1);
    await post({ type: 'sideQuestion.answer', id: ask.id, ...entry });
  };
  if (real.recap) { await command(page, '/recap'); await answer('recap', { answer: real.recap }); }
  if (real.side) { await command(page, '/btw ' + real.side.question); await answer('btw', { answer: real.side.answer }); }
  for (const theme of ['dark', 'light']) {
    await page.evaluate(({ theme, colors }) => {
      document.body.classList.remove('vscode-dark', 'vscode-light');
      document.body.classList.add('vscode-' + theme);
      const root = document.documentElement;
      for (const [name, value] of Object.entries(colors)) if (name !== 'colorScheme') root.style.setProperty('--vscode-' + name, value);
      root.style.colorScheme = colors.colorScheme;
    }, { theme, colors: THEMES[theme] });
    await page.locator('#prompt').fill('');
    await page.locator('#timeline').evaluate(element => { element.scrollTop = element.scrollHeight; });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(dir, `session-commands-${real.provider}-chat-${theme}-v1.png`) });
    await command(page, '/output-style');
    await page.locator('#output-style-menu').waitFor({ state: 'visible' });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(dir, `session-commands-${real.provider}-styles-${theme}-v1.png`) });
    await page.locator('#prompt').press('Escape');
  }
}

module.exports = { checkSessionCommands };
