const { artifactDirectory } = require('../support/artifact-output.cjs');
const fs = require('node:fs');
const path = require('node:path');
// Renders the control center's work screen from real records, so the conductor sessions, their queries and the
// performers they called are checked against what the user actually sees (Human request 2026-11-07, message d8bdae8d).
// AF_REAL_WORK_TREE names a JSON file with { chats, tasks } where tasks is a project.tasks message body; optional `owners`
// (the control.flow.owners chats: each chat's primary session, so the owner header shows its buttons) and `sessionDisplay`
// (the snapshot's owner display count and shown sessions).
//   AF_REAL_THEME (dark | light): VS Code's default Dark Modern or Light Modern colours and its UI font, instead of the
//                 fixture's monospace theme, so fonts and colours are judged as the editor shows them
//   AF_REAL_OUT (the PNG to write), AF_REAL_WIDTH / AF_REAL_HEIGHT, AF_REAL_PER_SESSION (query lines per owner),
//   AF_REAL_HOVER (a selector the pointer rests on during the capture)
const UI_FONT = { '--vscode-font-family': '-apple-system, BlinkMacSystemFont, "Segoe WPC", "Segoe UI", "Ubuntu", "Droid Sans", "Noto Sans CJK KR", sans-serif', '--vscode-font-size': '13px',
  '--vscode-editor-font-family': '"Droid Sans Mono", "monospace", monospace', '--vscode-editor-font-size': '14px' };
const THEMES = {
  dark: { ...UI_FONT, '--vscode-foreground': '#cccccc', '--vscode-editor-foreground': '#cccccc', '--vscode-editor-background': '#1f1f1f', '--vscode-editorWidget-background': '#202020',
    '--vscode-panel-border': '#2b2b2b', '--vscode-widget-border': '#313131', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-focusBorder': '#0078d4',
    '--vscode-errorForeground': '#f85149', '--vscode-textLink-foreground': '#4daafc', '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-list-inactiveSelectionBackground': '#37373d',
    '--vscode-input-background': '#313131', '--vscode-input-foreground': '#cccccc', '--vscode-badge-background': '#616161', '--vscode-badge-foreground': '#f8f8f8',
    '--vscode-toolbar-hoverBackground': '#5a5d5e50', '--vscode-button-background': '#0078d4', '--vscode-button-foreground': '#ffffff', '--vscode-charts-green': '#89d185',
    '--vscode-testing-iconPassed': '#73c991', '--vscode-editorWarning-foreground': '#cca700', '--vscode-progressBar-background': '#0078d4', '--vscode-sideBar-background': '#181818',
    '--vscode-scrollbarSlider-background': '#79797966', '--vscode-activityWarningBadge-background': '#cca700', '--vscode-activityWarningBadge-foreground': '#000000' },
  light: { ...UI_FONT, '--vscode-foreground': '#3b3b3b', '--vscode-editor-foreground': '#3b3b3b', '--vscode-editor-background': '#ffffff', '--vscode-editorWidget-background': '#f8f8f8',
    '--vscode-panel-border': '#e5e5e5', '--vscode-widget-border': '#e5e5e5', '--vscode-descriptionForeground': '#3b3b3b', '--vscode-focusBorder': '#005fb8',
    '--vscode-errorForeground': '#f85149', '--vscode-textLink-foreground': '#005fb8', '--vscode-list-hoverBackground': '#f2f2f2', '--vscode-list-inactiveSelectionBackground': '#e4e6f1',
    '--vscode-input-background': '#ffffff', '--vscode-input-foreground': '#3b3b3b', '--vscode-badge-background': '#cccccc', '--vscode-badge-foreground': '#3b3b3b',
    '--vscode-toolbar-hoverBackground': '#b8b8b850', '--vscode-button-background': '#005fb8', '--vscode-button-foreground': '#ffffff', '--vscode-charts-green': '#388a34',
    '--vscode-testing-iconPassed': '#388a34', '--vscode-editorWarning-foreground': '#bf8803', '--vscode-progressBar-background': '#005fb8', '--vscode-sideBar-background': '#f8f8f8',
    '--vscode-scrollbarSlider-background': '#64646466', '--vscode-activityWarningBadge-background': '#bf8803', '--vscode-activityWarningBadge-foreground': '#ffffff' }
};
async function renderRealWorkTree(page) {
  const file = process.env.AF_REAL_WORK_TREE;
  if (!file) throw new Error('Set AF_REAL_WORK_TREE to a JSON file with { chats, tasks }');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = artifactDirectory('real-work-tree', process.env.AF_REAL_ARTIFACT_DIR);
  fs.mkdirSync(out, { recursive: true });
  await page.setViewportSize({ width: Number(process.env.AF_REAL_WIDTH) || 840, height: Number(process.env.AF_REAL_HEIGHT) || 960 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const theme = THEMES[process.env.AF_REAL_THEME];
  if (process.env.AF_REAL_THEME && !theme) throw new Error('AF_REAL_THEME is dark or light');
  if (theme) await page.evaluate(([name, values]) => {
    document.body.classList.remove('vscode-dark', 'vscode-light'); document.body.classList.add('vscode-' + name);
    for (const [key, value] of Object.entries(values)) document.documentElement.style.setProperty(key, value);
  }, [process.env.AF_REAL_THEME, theme]);
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  await emit({ type: 'control.center.project', view: 'flow' });
  if (process.env.AF_REAL_PER_SESSION) await page.locator('[data-flow-focus="session-question-limit"]').fill(process.env.AF_REAL_PER_SESSION);
  if (data.owners) await emit({ type: 'control.flow.owners', chats: data.owners });
  await emit({ type: 'control.flow.snapshot', chats: data.chats, ...(data.sessionDisplay ? { sessionDisplay: data.sessionDisplay } : {}) });
  await emit({ type: 'project.tasks', ...data.tasks });
  await page.evaluate(() => document.fonts.ready);
  // Rows fade in one after another; capture once every entering animation has finished.
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  if (process.env.AF_REAL_HOVER) await page.locator(process.env.AF_REAL_HOVER).first().hover();
  const target = process.env.AF_REAL_OUT || path.join(out, 'work-tree.png');
  await page.screenshot({ path: target });
  console.log('Rendered the real work screen to ' + target);
}
module.exports = { renderRealWorkTree };
