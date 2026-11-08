const { artifactDirectory } = require('../support/artifact-output.cjs');
const fs = require('node:fs');
const path = require('node:path');
// Renders the control center's work screen from real records, so the conductor sessions, their queries and the
// performers they called are checked against what the user actually sees (Human request 2026-11-07, message d8bdae8d).
// AF_REAL_WORK_TREE names a JSON file with { chats, tasks } where tasks is a project.tasks message body.
async function renderRealWorkTree(page) {
  const file = process.env.AF_REAL_WORK_TREE;
  if (!file) throw new Error('Set AF_REAL_WORK_TREE to a JSON file with { chats, tasks }');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = artifactDirectory('real-work-tree', process.env.AF_REAL_ARTIFACT_DIR);
  fs.mkdirSync(out, { recursive: true });
  await page.setViewportSize({ width: Number(process.env.AF_REAL_WIDTH) || 840, height: Number(process.env.AF_REAL_HEIGHT) || 960 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats: data.chats });
  await emit({ type: 'project.tasks', ...data.tasks });
  await page.evaluate(() => document.fonts.ready);
  // Rows fade in one after another; capture once every entering animation has finished.
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  await page.screenshot({ path: path.join(out, 'work-tree.png') });
  console.log('Rendered the real work screen to ' + out);
}
module.exports = { renderRealWorkTree };
