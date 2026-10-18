const { artifactDirectory } = require('../support/artifact-output.cjs');
const fs = require('node:fs');
const path = require('node:path');
// Renders the control center's performer screen from a real project.tasks payload, so performer rows and details are
// checked against real records (Human feedback 2026-10-18: the screen never showed what a performer was doing).
// AF_REAL_PERFORMERS names a JSON file with { team, domains?, entries? }; AF_REAL_FOCUS selects the line whose detail opens.
async function renderRealPerformers(page) {
  const file = process.env.AF_REAL_PERFORMERS;
  if (!file) throw new Error('Set AF_REAL_PERFORMERS to a JSON file with the control center project.tasks fields');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = artifactDirectory('real-performers', process.env.AF_REAL_ARTIFACT_DIR);
  fs.mkdirSync(out, { recursive: true });
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })),
    { type: 'project.tasks', entries: data.entries || [], ...(data.domains ? { domains: data.domains } : {}), team: data.team });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(out, 'performers-list.png') });
  const lines = page.locator('#domain-center .domain-task-preview');
  const focus = process.env.AF_REAL_FOCUS;
  await (focus ? page.locator(`#domain-center .domain-task-preview[data-agent-id="${focus}"]`) : lines).first().click();
  await page.screenshot({ path: path.join(out, 'performers-detail.png') });
  console.log('Rendered the real performer screen to ' + out);
}
module.exports = { renderRealPerformers };
