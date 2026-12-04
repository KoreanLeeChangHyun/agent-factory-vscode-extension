const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Renders a soloist chat and its helpers from real records (single-uiux L, Orca layout with the helper column), so the
// layout is judged on what the user's own sessions show. Not a check: it needs input and writes captures to look at.
//   AF_REAL_HELPERS  JSON { agentId, history: { conversationId?, messages }, agents, workflows, helperNumbers }, the chat's
//                    history page and the host's `agents.list` body as the extension client reads them
//   AF_REAL_SCENE    wide | question | failed | unread | starting | jump | notify | restore (default wide); notify lists the
//                    helpers as recorded, then the question scene's change, so the chat tells the change
//   AF_REAL_WIDTH / AF_REAL_HEIGHT, AF_REAL_THEME (dark | light | high-contrast), AF_REAL_OUT (the PNG to write),
//   AF_REAL_SAVED (JSON merged into the saved chat state), AF_REAL_CLICK (a selector to press before the capture)
// The question, failed and starting scenes change one real helper's state the way the runtime records it, because the
// records hold no helper in that state; the report of each capture says which helper was changed.
const THEMES = {
  dark: { '--vscode-foreground': '#cccccc', '--vscode-editor-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-editorWidget-background': '#202020',
    '--vscode-panel-border': '#2b2b2b', '--vscode-widget-border': '#313131', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-focusBorder': '#0078d4',
    '--vscode-errorForeground': '#f85149', '--vscode-textLink-foreground': '#4daafc', '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-list-activeSelectionBackground': '#04395e',
    '--vscode-list-activeSelectionForeground': '#ffffff', '--vscode-list-inactiveSelectionBackground': '#37373d', '--vscode-input-background': '#313131', '--vscode-input-border': '#3c3c3c',
    '--vscode-input-foreground': '#cccccc', '--vscode-badge-background': '#616161', '--vscode-badge-foreground': '#f8f8f8', '--vscode-toolbar-hoverBackground': '#5a5d5e50',
    '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-button-secondaryBackground': '#313131', '--vscode-button-secondaryForeground': '#cccccc',
    '--vscode-charts-green': '#89d185', '--vscode-charts-blue': '#3794ff', '--vscode-charts-orange': '#d18616', '--vscode-charts-red': '#f14c4c', '--vscode-testing-iconPassed': '#73c991',
    '--vscode-editorWarning-foreground': '#cca700', '--vscode-progressBar-background': '#0078d4', '--vscode-sideBar-background': '#181818', '--vscode-scrollbarSlider-background': '#79797966' },
  light: { '--vscode-foreground': '#3b3b3b', '--vscode-editor-foreground': '#3b3b3b', '--vscode-editor-background': '#ffffff', '--vscode-editorWidget-background': '#f8f8f8',
    '--vscode-panel-border': '#e5e5e5', '--vscode-widget-border': '#e5e5e5', '--vscode-descriptionForeground': '#3b3b3b', '--vscode-focusBorder': '#005fb8',
    '--vscode-errorForeground': '#f85149', '--vscode-textLink-foreground': '#005fb8', '--vscode-list-hoverBackground': '#f2f2f2', '--vscode-list-activeSelectionBackground': '#e8e8e8',
    '--vscode-list-activeSelectionForeground': '#000000', '--vscode-list-inactiveSelectionBackground': '#e4e6f1', '--vscode-input-background': '#ffffff', '--vscode-input-border': '#cecece',
    '--vscode-input-foreground': '#3b3b3b', '--vscode-badge-background': '#cccccc', '--vscode-badge-foreground': '#3b3b3b', '--vscode-toolbar-hoverBackground': '#b8b8b850',
    '--vscode-button-background': '#005fb8', '--vscode-button-foreground': '#ffffff', '--vscode-button-secondaryBackground': '#e5e5e5', '--vscode-button-secondaryForeground': '#3b3b3b',
    '--vscode-charts-green': '#388a34', '--vscode-charts-blue': '#1a85ff', '--vscode-charts-orange': '#d18616', '--vscode-charts-red': '#e51400', '--vscode-testing-iconPassed': '#388a34',
    '--vscode-editorWarning-foreground': '#bf8803', '--vscode-progressBar-background': '#005fb8', '--vscode-sideBar-background': '#f8f8f8', '--vscode-scrollbarSlider-background': '#64646466' },
  'high-contrast': { '--vscode-foreground': '#ffffff', '--vscode-editor-foreground': '#ffffff', '--vscode-editor-background': '#000000', '--vscode-editorWidget-background': '#0c141f',
    '--vscode-panel-border': '#6fc3df', '--vscode-widget-border': '#6fc3df', '--vscode-descriptionForeground': '#ffffff', '--vscode-focusBorder': '#f38518',
    '--vscode-contrastBorder': '#6fc3df', '--vscode-contrastActiveBorder': '#f38518', '--vscode-errorForeground': '#f48771', '--vscode-textLink-foreground': '#21a6ff',
    '--vscode-list-hoverBackground': '#000000', '--vscode-list-activeSelectionBackground': '#000000', '--vscode-list-activeSelectionForeground': '#ffffff',
    '--vscode-list-inactiveSelectionBackground': '#000000', '--vscode-input-background': '#000000', '--vscode-input-border': '#6fc3df', '--vscode-input-foreground': '#ffffff',
    '--vscode-badge-background': '#000000', '--vscode-badge-foreground': '#ffffff', '--vscode-toolbar-hoverBackground': '#000000', '--vscode-button-background': '#000000',
    '--vscode-button-foreground': '#ffffff', '--vscode-button-border': '#6fc3df', '--vscode-button-secondaryBackground': '#000000', '--vscode-button-secondaryForeground': '#ffffff',
    '--vscode-charts-green': '#89d185', '--vscode-charts-blue': '#3794ff', '--vscode-charts-orange': '#d18616', '--vscode-charts-red': '#f14c4c', '--vscode-testing-iconPassed': '#73c991',
    '--vscode-editorWarning-foreground': '#ffd700', '--vscode-progressBar-background': '#6fc3df', '--vscode-sideBar-background': '#000000', '--vscode-scrollbarSlider-background': '#6fc3df99' }
};

// The real helper a derived scene changes, and how the runtime records that state.
function deriveScene(data, scene) {
  const workflows = structuredClone(data.workflows), agents = structuredClone(data.agents);
  const active = workflows.filter(flow => flow.status === 'active');
  const change = (flow, status, loop) => {
    if (!flow) return undefined;
    Object.assign(flow, loop);
    const task = flow.workflow.tasks[0];
    if (status) task.workStatus = status;
    const child = agents.find(agent => agent.agentId === flow.workAgentId && agent.runId === task.workRunId);
    if (child) child.status = loop.childStatus || child.status;
    delete flow.childStatus;
    return flow.workAgentId;
  };
  const changed = [];
  if (['question', 'jump', 'notify'].includes(scene)) changed.push(change(active[1] || workflows[0], 'running', { status: 'needs-human-decision', phase: 'needs-human-decision', childStatus: 'needs-human-decision',
    pendingDecision: { status: 'pending', question: '작성기 위 보조자 줄에 질문 수를 칩으로 보일까요, 아니면 질문마다 칩 하나씩 보일까요?' } }));
  if (scene === 'failed') changed.push(change(active[2] || workflows[1], 'failed', { status: 'failed', phase: 'ended', childStatus: 'failed',
    terminalReason: { message: 'npm run check:boundaries failed: static/js/chat.js 801 lines (limit 800)' } }));
  if (scene === 'starting') changed.push(change(active[3] || workflows[2], 'pending', { status: 'active', phase: 'work-starting', childStatus: 'starting' }));
  return { workflows, agents, changed: changed.filter(Boolean) };
}

// A helper box is drawn under the command of the owner run that started it; the history page has no commands, so the
// live scenes add one start command per helper to its owner run (the timeline matches it by the helper's ID).
function liveTimeline(messages, workflows) {
  const timeline = [];
  for (const message of messages) {
    timeline.push(message);
    if (message.type !== 'user') continue;
    workflows.filter(flow => flow.parentRunId === message.runId).forEach((flow, index) => timeline.push({ type: 'activity', id: message.runId + ':helper-start-' + index,
      runId: message.runId, category: 'command', phase: 'completed', exitCode: 0,
      text: 'python3 "$P/scripts/loop.py" start --work-agent ' + flow.workAgentId + ' --brief-file brief.md', output: JSON.stringify({ loopId: flow.loopId, workAgentId: flow.workAgentId }) }));
  }
  return timeline;
}

async function renderRealHelpers(page) {
  const file = process.env.AF_REAL_HELPERS;
  if (!file) throw new Error('Set AF_REAL_HELPERS to the JSON of a chat history page and its agents.list');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const scene = process.env.AF_REAL_SCENE || 'wide', theme = process.env.AF_REAL_THEME || 'dark';
  const out = process.env.AF_REAL_OUT || path.join(artifactDirectory('real-helpers'), scene + '.png');
  const { workflows, agents, changed } = deriveScene(data, scene);
  const messages = data.history.messages;
  const restored = scene === 'restore';
  await page.setViewportSize({ width: Number(process.env.AF_REAL_WIDTH) || 1400, height: Number(process.env.AF_REAL_HEIGHT) || 900 });
  const saved = { panelId: 'real-helpers', role: 'main', agentId: data.agentId, conversationId: data.history.conversationId, runtimeAvailable: true, botVisible: false,
    timeline: restored ? [] : liveTimeline(messages, workflows), ...(process.env.AF_REAL_SAVED ? JSON.parse(process.env.AF_REAL_SAVED) : {}) };
  await page.evaluate(saved => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved)), saved);
  // The user's own UI language; the bot stays out of the way of the composer and the column.
  await page.goto(new URL('/?lang=ko', page.url()).href);
  // AF_REAL_EXTRA_CSS: rules to add to the page (e.g. ones another session's unfinished change removed), named in the report.
  if (process.env.AF_REAL_EXTRA_CSS) await page.evaluate(css => {
    const style = document.createElement('style');
    style.nonce = 'browser-regression';
    style.textContent = css;
    document.head.append(style);
  }, fs.readFileSync(process.env.AF_REAL_EXTRA_CSS, 'utf8'));
  await page.evaluate(({ theme, values }) => {
    document.body.classList.remove('vscode-dark', 'vscode-light', 'vscode-high-contrast');
    document.body.classList.add('vscode-' + theme);
    for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
  }, { theme, values: THEMES[theme] });
  const emit = message => page.evaluate(message => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
    return new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 0));
  }, message);
  await emit({ type: 'host.initialize', panelId: 'real-helpers', role: 'main', conductorChat: false, runtimeAvailable: true, running: false, agentId: data.agentId,
    ...(data.history.conversationId ? { conversationId: data.history.conversationId } : {}) });
  if (restored) await emit({ type: 'conversation.history', agentId: data.agentId, history: data.history });
  if (scene === 'notify') await emit({ type: 'agents.list', agents: data.agents, workflows: data.workflows, workflowsComplete: true, helperNumbers: data.helperNumbers });
  await emit({ type: 'agents.list', agents, workflows, workflowsComplete: true, helperNumbers: data.helperNumbers });
  await page.evaluate(() => document.fonts.ready);
  if (scene === 'jump') {
    // Alt+Shift+J (G1) finds a helper by its title; Enter goes to it.
    const title = workflows.find(flow => flow.status === 'needs-human-decision')?.workflow.title || workflows[0].workflow.title;
    await page.keyboard.press('Alt+Shift+J');
    await page.locator('#question-search').fill(title.slice(0, 12));
    await page.waitForTimeout(300);
    if (process.env.AF_REAL_JUMP_ENTER === '1') { await page.keyboard.press('Enter'); await page.waitForTimeout(400); }
  }
  // A selector the screen does not have (an earlier version's) is reported and the capture taken as it is.
  const click = process.env.AF_REAL_CLICK && page.locator(process.env.AF_REAL_CLICK).first();
  if (click && await click.count()) { await click.click(); await page.waitForTimeout(300); }
  else if (click) console.log('AF_REAL_CLICK matched nothing: ' + process.env.AF_REAL_CLICK);
  await page.waitForTimeout(500);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  if (process.env.AF_REAL_DEBUG) console.log(JSON.stringify(await page.evaluate(() => Object.fromEntries(['html', 'body', '.chat-shell', '#conductor-panel-bar', '.timeline-region', '#helper-column', '.composer-region', '.status-footer']
    .map(selector => { const node = document.querySelector(selector), rect = node?.getBoundingClientRect(); return [selector, rect ? [Math.round(rect.top), Math.round(rect.height), Math.round(rect.left), Math.round(rect.width), node.style.gridArea || getComputedStyle(node).gridRow] : null]; })))));
  const summary = await page.evaluate(() => ({ helperBoxes: document.querySelectorAll('#timeline .helper-row').length,
    columnRows: document.querySelectorAll('.helper-column-list [data-helper-key]').length, stripChips: document.querySelectorAll('#helper-strip [data-helper-key]').length }));
  console.log(JSON.stringify({ scene, theme, out, changed, ...summary }));
}
module.exports = { renderRealHelpers };
