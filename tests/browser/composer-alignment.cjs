const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Composer alignment at the attached width (795px) and narrow panels, in the attached state: a run in progress
// with one queued message, Orchestrator on, Isolation off, Scroll on.
async function measure(page) {
  return page.evaluate(() => {
    const box = selector => { const n = document.querySelector(selector); if (!n || n.offsetParent === null) return null; const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, cy: (r.top + r.bottom) / 2, h: r.height, w: r.width }; };
    const ink = selector => { const n = document.querySelector(selector); if (!n || n.offsetParent === null) return null; const r = n.getBoundingClientRect(); return { cy: (r.top + r.bottom) / 2, left: r.left, h: r.height }; };
    const textStart = selector => { const n = document.querySelector(selector); if (!n || n.offsetParent === null) return null; const range = document.createRange(); range.selectNodeContents(n); const r = range.getBoundingClientRect(); return { left: r.left, cy: (r.top + r.bottom) / 2 }; };
    const prompt = document.getElementById('prompt');
    const style = getComputedStyle(prompt);
    const composer = box('.composer');
    return {
      composer, region: box('.composer-region'),
      promptTextLeft: prompt.getBoundingClientRect().left + parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth),
      queuePadEnd: getComputedStyle(document.getElementById('pending-queue-toggle')).paddingRight,
      statusText: textStart('#run-status-label'), statusDot: ink('.run-status-pulse'), queue: box('#pending-queue-toggle'), queueText: textStart('#pending-queue-label'),
      model: box('#model-button'), modelText: textStart('#model-label'), orchestrate: box('#orchestrate-mode-button'), isolation: box('#work-isolation-button'),
      scroll: box('#auto-scroll-button'), clear: box('#conversation-clear-button'), question: box('#question-button'),
      submission: box('#submission-button'), send: box('#send-button'), actions: box('.composer-actions'),
      // SVG elements have no offsetParent; client rects tell whether they render.
      toggles: [...document.querySelectorAll('.composer-actions-start .toggle-icon')].filter(n => n.getClientRects().length).map(n => { const r = n.getBoundingClientRect(), b = n.closest('button').getBoundingClientRect(); return (r.top + r.bottom) / 2 - (b.top + b.bottom) / 2; }),
      // Visible ink of each toolbar control: text runs and drawn glyph extents (minus each glyph's documented blank).
      ink: ['model-button', 'orchestrate-mode-button', 'work-isolation-button', 'auto-scroll-button'].map(id => {
        const n = document.getElementById(id); if (!n || !n.getClientRects().length) return null;
        const parts = [];
        const blank = { 'chevron-icon': 14 * 3.25 / 16, 'scroll-state-icon': 16 * 6 / 24, 'toggle-icon': 1 };
        for (const c of n.querySelectorAll('span, svg')) {
          if (!c.getClientRects().length || c.closest('svg') !== (c.tagName.toLowerCase() === 'svg' ? c : null) && c.tagName.toLowerCase() !== 'span') continue;
          const r = c.getBoundingClientRect(), b = blank[c.getAttribute('class')] || 0;
          parts.push({ l: r.left + b, r: r.right - b, cls: c.getAttribute('class') || c.tagName });
        }
        return { id, l: Math.min(...parts.map(p => p.l)), r: Math.max(...parts.map(p => p.r)), parts };
      }),
      labels: [...document.querySelectorAll('.composer-actions-start .toggle-control > span')].filter(n => n.offsetParent).map(n => { const r = n.getBoundingClientRect(); return (r.top + r.bottom) / 2; }),
      overflow: document.querySelector('.composer-region').scrollWidth - document.querySelector('.composer-region').clientWidth
    };
  });
}

async function setup(page) {
  const capability = { model: true, reasoning: true, fast: true, goal: true, taskModes: ['direct', 'work'] };
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  await post({ type: 'host.initialize', panelId: 'alignment', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, executionMode: 'workspace-write', capabilities: { submit: capability, send: capability }, model: 'gpt-6-astra', reasoning: 'high' });
  await page.locator('#prompt').fill('running');
  await page.locator('#send-button').click();
  const [running] = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send'));
  await post({ ...running, type: 'chat.started' });
  await post({ type: 'run.state', running: true });
  await page.locator('#prompt').fill('queued');
  await page.locator('#send-button').click();
  const queued = (await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send'))).at(-1);
  await post({ type: 'chat.pending', id: queued.id });
  await page.locator('#prompt').fill('');
  await page.evaluate(() => document.activeElement?.blur());
}

async function checkComposerAlignment(page) {
  await setup(page);
  const artifact = process.env.AF_ALIGNMENT_ARTIFACT_DIR;
  const results = {};
  for (const width of [795, 767, 600, 465, 320]) {
    await page.setViewportSize({ width, height: 700 });
    await page.waitForTimeout(150);
    const m = await measure(page);
    results[width] = m;
    if (artifact) { fs.mkdirSync(artifact, { recursive: true }); await page.locator('.composer-region').screenshot({ path: path.join(artifact, 'composer-' + width + '.png') }); }
    if (process.env.AF_ALIGNMENT_PRINT) { console.log(width, JSON.stringify(await require(process.env.AF_ALIGNMENT_PRINT)(page))); continue; }
    const tol = 1;
    // One toolbar row: every control in a row shares one vertical centre.
    const first = [m.model, m.orchestrate, m.isolation, m.scroll, m.clear, m.question].filter(Boolean);
    const firstRow = first.filter(c => Math.abs(c.cy - m.model.cy) < 8);
    for (const c of firstRow) assert.ok(Math.abs(c.cy - m.model.cy) <= tol, width + 'px: toolbar centres differ ' + c.cy + ' vs ' + m.model.cy);
    for (const offset of m.toggles) assert.ok(Math.abs(offset) <= tol, width + 'px: switch is ' + offset + 'px off its chip centre');
    // The send group shares the centre of the toolbar's last row (the only row when nothing wraps).
    const lastRow = Math.max(...[m.model, m.orchestrate, m.isolation, m.scroll, m.clear, m.question].filter(Boolean).map(c => c.cy));
    assert.ok(Math.abs(m.send.cy - lastRow) <= tol, width + 'px: send centre ' + m.send.cy + ' vs last toolbar row ' + lastRow);
    assert.ok(Math.abs(m.submission.cy - m.send.cy) <= tol);
    // Shared left edge: prompt text and model label text start on one line. With a message queued, the status dot
    // starts on the composer's outer border instead (the queue header spans the border).
    assert.ok(Math.abs(m.statusDot.left - m.composer.left) <= tol + 1, width + 'px: status dot ' + m.statusDot.left + ' vs composer border ' + m.composer.left);
    assert.ok(Math.abs(m.modelText.left - m.promptTextLeft) <= tol + 0.5, width + 'px: model text ' + m.modelText.left + ' vs prompt ' + m.promptTextLeft);
    // Visible gaps: between neighbouring chips on one row, and inside each chip between its parts.
    const chips = m.ink.filter(Boolean);
    const gaps = [];
    for (let i = 1; i < chips.length; i++) if (Math.abs(chips[i].l - chips[i - 1].r) < 60 && chips[i].l > chips[i - 1].r) gaps.push(chips[i].l - chips[i - 1].r);
    if (gaps.length > 1) assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1.5, width + 'px: chip gaps ' + gaps.map(g => g.toFixed(1)));
    const inner = [];
    for (const chip of chips) for (let i = 1; i < chip.parts.length; i++) if (chip.id !== 'model-button') inner.push(chip.parts[i].l - chip.parts[i - 1].r);
    assert.ok(Math.max(...inner) - Math.min(...inner) <= 1.5, width + 'px: gaps inside chips ' + inner.map(g => g.toFixed(1)));
    // Margins: the send circle ends as far inside the right border as the text starts inside the left border.
    const leftInset = m.promptTextLeft - m.composer.left, rightInset = m.composer.right - m.send.right;
    assert.ok(Math.abs(leftInset - rightInset) <= 1.5, width + 'px: left text inset ' + leftInset + ' vs right inset ' + rightInset);
    const bottomInset = m.composer.bottom - m.send.bottom;
    assert.ok(Math.abs(bottomInset - rightInset) <= 1.5, width + 'px: bottom inset ' + bottomInset + ' vs right inset ' + rightInset);
    // Right edge: the queue chevron's ink ends on the composer's outer border.
    const queueInk = m.queue.right - (parseFloat(m.queuePadEnd) || 0) - 14 * 3.25 / 16;
    assert.ok(Math.abs(m.composer.right - queueInk) <= 1.5, width + 'px: queue chevron ' + queueInk + ' vs composer border ' + m.composer.right);
    assert.ok(m.overflow <= 0, width + 'px: composer overflows by ' + m.overflow);
  }
  return results;
}
module.exports = { checkComposerAlignment, measure, setup };
