const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openControlView } = require('./control-view.cjs');

// Renders the Document viewer from a real document list, so the explorer tree, its resizable width, lesson dates and
// reloads are looked at with the Human's own Documents (Human feedback 2026-10-18: an explorer like the editor's).
// AF_REAL_DOCS names a JSON file with { groups, texts: { "<source>:<path>": text } } read by DocumentLibrary.
exports.renderRealDocs = async function (page) {
  const file = process.env.AF_REAL_DOCS;
  if (!file) throw new Error('Set AF_REAL_DOCS to a JSON file with the document list groups and document texts');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = process.env.AF_BROWSER_EVIDENCE_DIR;
  if (!out) throw new Error('Set AF_BROWSER_EVIDENCE_DIR to the visual evidence directory');
  const send = message => page.evaluate(item => window.dispatchEvent(new MessageEvent('message', { data: item })), message);
  const last = type => page.evaluate(kind => window.sentMessages.filter(item => item.type === kind).at(-1), type);
  const answerList = async () => send({ type: 'docs.list', requestId: (await last('docs.list.request')).requestId, groups: data.groups });
  const answerRead = async () => {
    const request = await last('docs.read.request');
    await send({ type: 'docs.read', requestId: request.requestId, source: request.source, path: request.path, text: data.texts[request.source + ':' + request.path] ?? '# ?' });
  };
  const row = key => page.locator(`.docs-row[data-key="${key}"]`);
  const scope = id => page.locator(`.docs-scope[data-scope="${id}"]`);
  const rootsOf = id => data.groups.filter(group => group.scope === id && group.entries.length && !(id === 'project' && group.id === 'docs')).length;
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 883, height: 1019 });
  await openControlView(page, 'docs');
  await answerList();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.docs-toolbar button').count(), 0, 'documents reload on change without a refresh button');
  // Project is the first view: every docs/ top-level folder is a root; lessons hold only records and start folded.
  assert.equal(await scope('project').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.docs-root').count(), rootsOf('project'));
  // Files directly under docs/ are top-level rows beside the folders.
  for (const entry of data.groups.find(group => group.id === 'docs')?.entries || []) assert.equal(await row('project:' + entry.path).getAttribute('aria-level'), '1');
  assert.equal(await row('g:project:docs/lessons-learned').getAttribute('aria-expanded'), 'false');
  assert.ok(await page.locator('.docs-recent-entry').count() > 0, 'the empty viewer lists recently changed project documents');
  await page.screenshot({ path: path.join(out, 'docs-project.png') });

  // Lessons unfold to record folders whose files are newest first with a date.
  await row('g:project:docs/lessons-learned').click();
  await page.locator('.docs-row[data-key^="project:docs/lessons-learned/"][aria-level="2"]').first().click();
  await page.locator('.docs-row-date').first().waitFor({ timeout: 2000 });
  await page.screenshot({ path: path.join(out, 'docs-lessons.png') });

  // Global lists installed skills by where they come from; Codex includes OpenAI's .system skills.
  await scope('global').click();
  assert.equal(await scope('global').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.docs-root').count(), rootsOf('global'));
  assert.equal(await page.locator('.docs-home-title').innerText(), '최근 수정된 스킬');
  await page.screenshot({ path: path.join(out, 'docs-global.png') });
  await row('plugin:skills/agent').click();
  await row('plugin:skills/agent/SKILL.md').click();
  await answerRead();
  assert.equal(await row('plugin:skills/agent/SKILL.md').getAttribute('aria-selected'), 'true');
  // The header shows the file name on one line with its actions; the full path is the tooltip.
  assert.equal(await page.locator('.docs-path').innerText(), 'SKILL.md');
  assert.equal(await page.locator('.docs-path').getAttribute('title'), 'Agent Factory 플러그인 · skills/agent/SKILL.md');
  if (data.groups.some(group => group.id === 'codex')) {
    await row('codex:.system').click();
    assert.ok(await page.locator('.docs-row[data-key^="codex:.system/"]').count() > 0, 'OpenAI system skills are listed');
  }
  await page.screenshot({ path: path.join(out, 'docs-global-open.png') });
  // The tab is kept with the other viewer state.
  assert.ok(await page.evaluate(() => JSON.stringify(window.saved).includes('"scope":"global"')));

  // The sash drags the explorer width and restores the default on a double click.
  const sash = page.locator('.docs-sash');
  const box = await sash.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down(); await page.mouse.move(box.x + 140, box.y + 200, { steps: 5 }); await page.mouse.up();
  const wide = await page.locator('.docs-list').evaluate(node => node.getBoundingClientRect().width);
  assert.ok(wide > 380 && wide < 440, 'the explorer follows the drag: ' + wide);
  await sash.dblclick();
  assert.equal(Math.round(await page.locator('.docs-pane').evaluate(node => node.getBoundingClientRect().width)), 280);

  // A file change reads the list and the open document again; the reader's scroll position stays.
  const view = page.locator('.docs-view');
  await view.evaluate(node => { node.scrollTop = Math.min(120, node.scrollHeight); });
  const scrolled = await view.evaluate(node => node.scrollTop);
  const before = await page.evaluate(() => window.sentMessages.length);
  await send({ type: 'docs.changed' });
  assert.deepEqual(await page.evaluate(count => window.sentMessages.slice(count).map(item => item.type), before), ['docs.list.request', 'docs.read.request']);
  await answerList(); await answerRead();
  assert.equal(await view.evaluate(node => node.scrollTop), scrolled, 'a reload keeps the scroll position');

  await page.locator('.docs-actions button', { hasText: '닫기' }).click();
  assert.ok(await page.locator('.docs-recent-entry').count() > 0, 'closing a document returns to the recent list');
  console.log('Rendered the real Document viewer to ' + out);
};
