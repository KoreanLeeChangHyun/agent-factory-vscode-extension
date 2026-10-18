const assert = require('node:assert/strict');
const path = require('node:path');

const DEFAULT = ['performers', 'dashboard', 'flow', 'logs', 'docs', 'notes'];
async function checkControlTabsDnD(chatPage) {
  const results = [];
  for (const { width, forcedColors } of [{ width: 1100 }, { width: 465 }, { width: 320 }, { width: 465, forcedColors: 'active' }]) {
    const label = width + (forcedColors ? '-high-contrast' : '');
    const context = await chatPage.context().browser().newContext({ viewport: { width, height: 700 }, forcedColors });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.addInitScript(() => {
      window.sentMessages = [];
      window.acquireVsCodeApi = () => ({
        getState: () => JSON.parse(localStorage.getItem('tabs-panel') || '{}'),
        setState: value => localStorage.setItem('tabs-panel', JSON.stringify(value)),
        postMessage: message => {
          window.sentMessages.push(message);
          const post = data => queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', { data })));
          if (message.type === 'client.ready') post({ type: 'control.center.project', projectRoot: '/fixture', view: 'performers', tabOrder: JSON.parse(localStorage.getItem('tabs-order') || '[]') });
          if (message.type === 'control.tabs.order') {
            localStorage.setItem('tabs-order', JSON.stringify(message.order));
            post({ type: 'control.tabs.order.result', order: message.order });
          }
        }
      });
    });
    await page.goto(new URL('/center?lang=ko', chatPage.url()).href);
    const strip = page.locator('.maestro-views');
    const tab = id => page.locator('[data-control-tab="' + id + '"]');
    const order = () => strip.locator('button').evaluateAll(tabs => tabs.map(tab => tab.dataset.controlTab));
    const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.tabs.order'));
    assert.deepEqual(await order(), DEFAULT);
    assert.equal(await strip.locator('[draggable="true"]').count(), 6);
    const start = async id => {
      await tab(id).scrollIntoViewIfNeeded();
      const box = await tab(id).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 8, box.y + box.height / 2, { steps: 4 });
    };
    const hover = async (id, after) => {
      const box = await tab(id).boundingBox();
      const x = box.x + (after ? box.width - 5 : 5), y = box.y + box.height / 2;
      await page.mouse.move(x, y, { steps: 12 });
      await page.mouse.move(x + 1, y, { steps: 2 });
      await page.waitForFunction(() => document.querySelector('[data-tab-drop]'));
    };
    // Last -> first, with the insertion position visible before mouseup and no optimistic DOM move.
    await start('notes');
    await strip.evaluate(element => { element.scrollLeft = 0; });
    await hover('performers', false);
    assert.equal(await tab('performers').getAttribute('data-tab-drop'), 'before');
    const marker = await tab('performers').evaluate(element => {
      const style = getComputedStyle(element, '::after');
      return { width: style.width, background: style.backgroundColor, content: style.content, height: element.clientHeight };
    });
    assert.equal(marker.width, '3px'); assert.notEqual(marker.background, 'rgba(0, 0, 0, 0)'); assert.equal(marker.content, '""');
    assert.deepEqual(await order(), DEFAULT, 'hover does not reorder until drop');
    assert.equal((await sends()).length, 0);
    await strip.screenshot({ path: path.join(process.env.AF_BROWSER_EVIDENCE_DIR, 'hover-before-' + label + '.png') });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('.maestro-views').firstElementChild.dataset.controlTab === 'notes');
    assert.deepEqual(await order(), ['notes', ...DEFAULT.slice(0, -1)]);
    assert.equal((await sends()).length, 1);
    assert.equal(await page.locator('[data-tab-drop], .control-tab-dragging').count(), 0);
    assert.equal(await page.locator('#notes-panel').isVisible(), false, 'dragging notes does not toggle the panel');
    assert.equal(await tab('performers').getAttribute('aria-current'), 'page');

    // First -> last; narrow panes must scroll while hovering the right edge.
    await strip.evaluate(element => { element.scrollLeft = 0; });
    await start('notes');
    if (width === 320) {
      const box = await strip.boundingBox();
      await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 12 });
      await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
      await page.waitForFunction(() => { const element = document.querySelector('.maestro-views'); return element.scrollLeft >= element.scrollWidth - element.clientWidth - 1; });
    }
    await hover('docs', true);
    assert.equal(await tab('docs').getAttribute('data-tab-drop'), 'after');
    await strip.screenshot({ path: path.join(process.env.AF_BROWSER_EVIDENCE_DIR, 'hover-after-' + label + '.png') });
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('.maestro-views').lastElementChild.dataset.controlTab === 'notes');
    assert.deepEqual(await order(), DEFAULT);
    assert.equal((await sends()).length, 2);

    // Middle insertion followed by reload restores the saved order.
    await start('logs'); await hover('flow', false); await page.mouse.up();
    const moved = ['performers', 'dashboard', 'logs', 'flow', 'docs', 'notes'];
    assert.deepEqual(await order(), moved);
    assert.equal((await sends()).length, 3);
    await page.reload();
    assert.deepEqual(await order(), moved);
    // No-op and cancelled drops neither save nor leave an indicator behind.
    await start('logs'); await hover('flow', false); await page.mouse.up();
    assert.equal((await sends()).length, 0);
    await start('logs'); await hover('performers', false);
    await page.mouse.move(20, 500, { steps: 8 }); await page.mouse.up();
    assert.deepEqual(await order(), moved);
    assert.equal((await sends()).length, 0);
    assert.equal(await page.locator('[data-tab-drop], .control-tab-dragging').count(), 0);
    await start('logs'); await hover('performers', false);
    await page.keyboard.press('Escape'); await page.mouse.up();
    assert.deepEqual(await order(), moved);
    assert.equal((await sends()).length, 0);
    assert.equal(await page.locator('[data-tab-drop], .control-tab-dragging').count(), 0);
    // Foreign drags are ignored, and ordinary click and keyboard navigation remain usable.
    await tab('flow').dispatchEvent('dragover', { clientX: 50, dataTransfer: await page.evaluateHandle(() => new DataTransfer()) });
    assert.equal(await page.locator('[data-tab-drop]').count(), 0);
    await tab('notes').click(); assert.equal(await page.locator('#notes-panel').isVisible(), true);
    await tab('notes').click(); assert.equal(await page.locator('#notes-panel').isVisible(), false);
    // Docs stays selected while Notes opens over it; both indicators share the same baseline.
    await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.center.project', view: 'docs' } })));
    await tab('notes').click();
    const alignment = await strip.evaluate(element => ['docs', 'notes'].map(id => {
      const node = element.querySelector('[data-control-tab="' + id + '"]'), rect = node.getBoundingClientRect(), style = getComputedStyle(node);
      const text = document.createRange(); text.selectNodeContents(node); const glyphs = text.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, height: rect.height, textTop: glyphs.top, textBottom: glyphs.bottom,
        borderWidth: style.borderBottomWidth, borderColor: style.borderBottomColor, shadow: style.boxShadow };
    }));
    assert.equal(await tab('docs').getAttribute('aria-current'), 'page');
    assert.equal(await tab('notes').getAttribute('aria-expanded'), 'true');
    await strip.screenshot({ path: path.join(process.env.AF_BROWSER_EVIDENCE_DIR, 'docs-notes-' + label + '.png') });
    assert.deepEqual(alignment[1], alignment[0], 'Notes and Docs text and selected indicators align at ' + label);
    assert.equal(alignment[1].shadow, 'none', 'Notes uses the same border indicator as the selected screen');
    await tab('notes').click();
    await tab('dashboard').click();
    assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'control.view.open').at(-1).view), 'dashboard');
    await tab('logs').focus(); await page.keyboard.press('Alt+ArrowLeft');
    assert.deepEqual(await order(), ['performers', 'logs', 'dashboard', 'flow', 'docs', 'notes']);
    assert.equal(await tab('logs').evaluate(element => element === document.activeElement), true);
    assert.deepEqual(errors, []);
    results.push({ width, forcedColors, marker, alignment, order: await order(), errors });
    await context.close();
  }
  console.log('Control tab native DnD, hover markers, scrolling, restoration and click/keyboard checks: ' + JSON.stringify(results));
}
module.exports = { checkControlTabsDnD };
