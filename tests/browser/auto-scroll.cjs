const assert = require('node:assert/strict');

async function checkAutoScroll(page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async message => {
    await page.evaluate(value => window.dispatchEvent(new MessageEvent('message', { data: value })), message);
    await settle();
  };
  const toggle = page.locator('#auto-scroll-button');
  await emit({ type: 'chat.assistant', text: Array.from({ length: 60 }, (_, i) => 'Reading line ' + i).join('\n\n') });
  if (await toggle.getAttribute('aria-pressed') === 'true') await toggle.click();
  await toggle.click();
  await settle();
  const bottom = await page.locator('#timeline').evaluate(element => {
    window.scrollWrites = 0;
    window.readingNode = element.querySelector('.message');
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(element, 'scrollTop', {
      configurable: true,
      get() { return descriptor.get.call(this); },
      set(value) { window.scrollWrites++; descriptor.set.call(this, value); }
    });
    return { top: element.scrollTop, gap: element.scrollHeight - element.clientHeight - element.scrollTop };
  });
  assert.ok(bottom.top > 0 && Math.abs(bottom.gap) <= 1);
  await toggle.click();
  await settle();
  assert.equal(await page.locator('#timeline').evaluate(element => element.scrollTop), bottom.top, 'OFF at bottom must not jump');
  await emit({ type: 'chat.assistant', text: 'New content while OFF' });
  await emit({ type: 'chat.started', id: 'scroll-queued-input', text: 'Accepted queued input', attachments: [] });
  assert.equal(await page.evaluate(() => window.scrollWrites), 0, 'OFF must not write transcript scrollTop');
  assert.equal(await page.evaluate(() => window.readingNode === document.querySelector('#timeline .message')), true, 'Unchanged reading DOM must remain mounted');
  await page.locator('#timeline').evaluate(element => { element.scrollTop = 150; });
  await settle();
  // Skipped (content-visibility) messages the jump reaches settle to their real size, and the anchor keeps the reader's
  // content still (a framed code answer above, in the managed-agents scene): the reader is where that settled.
  const reading = await page.locator('#timeline').evaluate(element => { window.scrollWrites = 0; return element.scrollTop; });
  await emit({ type: 'run.activity', id: 'scroll-stream', category: 'command', phase: 'started', text: 'echo progress', output: 'first' });
  await emit({ type: 'run.activity', id: 'scroll-stream', category: 'command', phase: 'completed', text: 'echo progress', output: 'first\nsecond\nthird' });
  assert.equal(await page.evaluate(() => window.scrollWrites), 0);
  // Removing helpers an earlier scene listed redraws the answers above (their size estimate settles within the frame); the
  // anchor correction may write, but the reader stays where they were.
  await emit({ type: 'agents.list', agents: [] });
  assert.equal(await page.locator('#timeline').evaluate(element => element.scrollTop), reading);
  await page.evaluate(() => { window.scrollWrites = 0; });
  // Opening an action row grows the transcript below the reader; a paused view stays put.
  await page.locator('[data-id="scroll-stream"] .act-row').evaluate(element => element.click());
  await settle();
  assert.equal(await page.locator('[data-id="scroll-stream"] .act-row').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#timeline').evaluate(element => element.scrollTop), reading);
  assert.equal(await page.evaluate(() => window.scrollWrites), 0, 'Opening a row must not write transcript scrollTop');
  await emit({ type: 'host.initialize', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  // A viewport-persisted bot can cover the jump control after other fixtures resize the page.
  // Place it through its actual drag interaction before testing transcript controls.
  const bot = await page.locator('#factory-bot').boundingBox();
  if (bot) {
    await page.mouse.move(bot.x + bot.width / 2, bot.y + bot.height / 2);
    await page.mouse.down();
    await page.mouse.move(40, 40, { steps: 5 });
    await page.mouse.up();
    await settle();
  }
  for (const method of ['Enter', 'button']) {
    await page.locator('#prompt').fill('Send while automatic scrolling is OFF: ' + method);
    await page.locator('#timeline').evaluate(element => { element.scrollTop = 150; window.scrollWrites = 0; });
    await settle();
    const sendsBefore = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').length);
    if (method === 'Enter') await page.locator('#prompt').press('Enter');
    else await page.locator('#send-button').click();
    await settle();
    assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').length), sendsBefore + 1);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
    // OFF, sending leaves the reader in place (Human 2026-11-14, "엔터 쳤을때 자동으로 맨 아래로 되는것도 옵션이여야").
    assert.equal(await page.locator('#timeline').evaluate(element => element.scrollTop), 150, 'Sending while OFF keeps the reading position');
    assert.equal(await page.evaluate(() => window.scrollWrites), 0, 'Sending while OFF must not write transcript scrollTop');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.evaluate(() => window.saved.autoScroll), false);
    await page.evaluate(() => { window.scrollWrites = 0; });
    const sent = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1));
    await emit({ type: 'chat.started', id: sent.id, text: sent.text, attachments: [] });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
    assert.equal(await page.locator('#timeline').evaluate(element => element.scrollTop), 150, 'Acceptance while OFF keeps the reading position');
    assert.equal(await page.evaluate(() => window.scrollWrites), 0, 'Acceptance while OFF must not write transcript scrollTop');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    await page.evaluate(() => { window.scrollWrites = 0; });
    await emit({ type: 'chat.started', id: sent.id, text: sent.text, attachments: [] });
    assert.equal(await page.evaluate(() => window.scrollWrites), 0, 'Replayed acceptance must not jump again');
    await emit({ type: 'chat.assistant', text: 'Streaming after send\n\nMore content' });
    await emit({ type: 'run.activity', id: 'after-send-' + method, category: 'command', phase: 'started', text: 'echo progress', output: 'first' });
    assert.equal(await page.evaluate(() => window.scrollWrites), 0, 'Streaming after acceptance keeps automatic scrolling OFF');
  }
  await toggle.click();
  await settle();
  assert.ok(await page.locator('#timeline').evaluate(element => Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop) <= 1));
  const indicator = page.locator('#auto-scroll-state');
  assert.equal(await indicator.getAttribute('data-state'), 'following');
  const gap = () => page.locator('#timeline').evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop);
  // Upward input pauses following before the browser applies the scroll and before streaming renders.
  await page.locator('#timeline').evaluate(element => element.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true })));
  await emit({ type: 'chat.assistant', text: 'Streaming after upward wheel\n\nMore content' });
  assert.equal(await indicator.getAttribute('data-state'), 'paused', 'Upward wheel input must pause following');
  assert.ok(await gap() > 24, 'Streaming after upward wheel must not pull the transcript down');
  await page.locator('#jump-to-bottom').evaluate(button => button.click());
  await settle();
  assert.equal(await indicator.getAttribute('data-state'), 'following', 'Jump to bottom resumes following');
  // An upward scroll in the same frame as a viewport resize must not be undone by the resize handler.
  await page.locator('#timeline').evaluate(element => { element.style.maxHeight = element.clientHeight - 40 + 'px'; element.scrollTop -= 200; });
  await settle();
  await emit({ type: 'chat.assistant', text: 'Streaming after resize and upward scroll\n\nMore content' });
  assert.equal(await indicator.getAttribute('data-state'), 'paused', 'Upward scroll during a resize must pause following');
  assert.ok(await gap() > 24, 'Resize handling must not pull the transcript down after upward scroll');
  await page.locator('#timeline').evaluate(element => { element.style.maxHeight = ''; });
  await page.locator('#jump-to-bottom').evaluate(button => button.click());
  await settle();
  assert.equal(await indicator.getAttribute('data-state'), 'following');
  // Layout growth while following at the bottom keeps following.
  await page.locator('#timeline').evaluate(element => { element.style.maxHeight = element.clientHeight - 40 + 'px'; });
  await settle();
  await page.locator('#timeline').evaluate(element => { element.style.maxHeight = ''; });
  await emit({ type: 'chat.assistant', text: 'Streaming after layout changes\n\nMore content' });
  assert.equal(await indicator.getAttribute('data-state'), 'following', 'Layout changes at the bottom keep following');
  assert.ok(Math.abs(await gap()) <= 1);
  await page.locator('#timeline').evaluate(element => { element.scrollTop = 150; });
  await settle();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await indicator.getAttribute('data-state'), 'paused');
  // Selecting a live paragraph pauses following before the next update arrives.
  await page.locator('#jump-to-bottom').evaluate(button => button.click());
  await settle();
  assert.equal(await indicator.getAttribute('data-state'), 'following');
  // A selected streaming paragraph must survive both preview and final replacement.
  await emit({ type: 'chat.delta', runId: 'selection-run', stream: 'final', id: 'selection-block', text: '선택 보존 문장' });
  await page.locator('#timeline .message-assistant').last().locator('p').first().evaluate(node => {
    document.activeElement?.blur();
    const range = document.createRange(); range.selectNodeContents(node);
    window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
  });
  await settle();
  await page.waitForFunction(() => document.getElementById('auto-scroll-state').dataset.state === 'paused');
  const selectedText = await page.evaluate(() => window.getSelection().toString());
  assert.equal(selectedText, '선택 보존 문장');
  // Browsers can deliver a pending bottom-scroll event after selectionchange.
  await page.locator('#timeline').evaluate(node => node.dispatchEvent(new Event('scroll')));
  assert.equal(await indicator.getAttribute('data-state'), 'paused');
  const selectionTop = await page.locator('#timeline').evaluate(node => node.scrollTop);
  await emit({ type: 'chat.delta', runId: 'selection-run', stream: 'final', id: 'selection-block', text: '에 추가된 내용' });
  await emit({ type: 'chat.assistant', runId: 'selection-run', phase: 'final', text: '선택 보존 문장에 추가된 내용' });
  assert.equal(await page.evaluate(() => window.getSelection().toString()), selectedText, 'Streaming/final render must retain the selected text');
  assert.equal(await page.locator('#timeline').evaluate(node => node.scrollTop), selectionTop);
  await page.evaluate(() => window.getSelection().removeAllRanges());
  await settle();
  await page.waitForFunction(() => document.getElementById('timeline').textContent.includes('선택 보존 문장에 추가된 내용'), undefined, { timeout: 2000 });
  // Start a real mouse drag before a non-text background update reaches the chat.
  // A collapsed selection at pointerdown still owns the node where the drag began.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  for (const streaming of [false, true]) {
    const runId = streaming ? 'drag-streaming' : 'drag-completed';
    const text = 'Copy this answer.';
    await emit(streaming
      ? { type: 'chat.delta', runId, id: 'drag-block', stream: 'final', text }
      : { type: 'chat.assistant', runId, phase: 'final', text });
    const paragraph = page.locator('#timeline .message-assistant').last().locator('p').first();
    await paragraph.scrollIntoViewIfNeeded();
    const rect = await paragraph.evaluate(node => {
      window.dragStartNode = node;
      const range = document.createRange(); range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    });
    await page.mouse.move(rect.x + 1, rect.y + rect.height / 2);
    await page.mouse.down();
    await emit({ type: 'agents.list', agents: [{ agentId: runId + '-worker', role: 'work', status: 'completed' }] });
    assert.equal(await paragraph.evaluate(node => node === window.dragStartNode), true, 'background updates must preserve the drag anchor before text is selected');
    if (streaming) await emit({ type: 'chat.delta', runId, id: 'drag-block', stream: 'final', text: ' More text.' });
    await page.mouse.move(rect.x + rect.width - 1, rect.y + rect.height / 2, { steps: 12 });
    await page.mouse.up();
    await settle();
    const selected = await page.evaluate(() => window.getSelection().toString());
    assert.match(selected, /Copy this answer/);
    await emit({ type: 'agents.list', agents: [] });
    await emit({ type: 'run.state', running: false });
    if (streaming) await emit({ type: 'chat.assistant', runId, phase: 'final', text: text + ' More text.' });
    assert.equal(await page.evaluate(() => window.getSelection().toString()), selected, 'idle status and final updates must retain the selection');
    await page.keyboard.press('Control+c');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), selected);
    assert.equal(await page.evaluate(() => window.getSelection().toString()), selected, 'copy must not clear the selection');
    if (process.env.AF_SELECTION_SCREENSHOT) await page.screenshot({ path: process.env.AF_SELECTION_SCREENSHOT.replace(/\.png$/, streaming ? '-streaming.png' : '-completed.png') });
    await page.evaluate(() => window.getSelection().removeAllRanges());
    await settle();
    if (streaming) assert.match(await paragraph.textContent(), /More text\./, 'deferred text must appear after selection ends');
  }
  // A click without a drag and an interrupted pointer gesture must both release deferred updates.
  for (const interrupted of [false, true]) {
    const paragraph = page.locator('#timeline .message-assistant').last().locator('p').first();
    const point = await paragraph.evaluate(node => {
      window.dragStartNode = node;
      const box = node.getBoundingClientRect(); return { x: box.x + 1, y: box.y + box.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await emit({ type: 'agents.list', agents: [{ agentId: 'release-' + interrupted, role: 'work', status: 'completed' }] });
    if (interrupted) await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    else await page.mouse.up();
    await settle();
    assert.equal(await paragraph.evaluate(node => node === window.dragStartNode), false, 'finishing a gesture without selection must resume deferred rendering');
    if (interrupted) await page.mouse.up();
  }
  await page.locator('#timeline').evaluate(element => { element.scrollTop = 150; });
  await settle();
  // The jump is offered only for output below the reader (orca-keys, area 5), so its placement is measured with some.
  await emit({ type: 'chat.assistant', text: 'Output below the reader for the jump placement' });
  const originalViewport = page.viewportSize();
  for (const width of [360, 795]) {
    await page.setViewportSize({ width, height: 740 });
    await settle();
    const jump = await page.locator('#jump-to-bottom').boundingBox();
    const region = await page.locator('.timeline-region').boundingBox();
    assert.ok(jump && region);
    // The bot now retains a draggable viewport position. The jump control belongs to the transcript.
    const send = await page.locator('#send-button').boundingBox();
    assert.ok(Math.abs(send.x + send.width / 2 - (jump.x + jump.width / 2)) <= 1, 'Jump button is centered on the send-button column');
    // A floating status row reaches over the conversation's bottom band; the button rises above it, never under it.
    const statusOverlap = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.chat-shell')).getPropertyValue('--af-status-overlap')) || 0);
    assert.ok(Math.abs(region.y + region.height - statusOverlap - jump.y - jump.height - 3) <= 1, 'Jump button sits just above the composer');
    // The button sits on a plain band across the view's last lines, not on the conversation's words (single-uiux audit
    // #17): the words beside it are hidden behind the band, not overlaid by the button.
    const band = await page.locator('#jump-to-bottom').evaluate(button => {
      const style = getComputedStyle(button);
      return { shadow: style.boxShadow, clip: style.clipPath };
    });
    assert.ok(/ 0px 0px 0px \d{3,}(?:\.\d+)?px/.test(band.shadow) && band.clip.startsWith('inset('), JSON.stringify(band));
    assert.ok(jump.x >= 0 && jump.x + jump.width <= width && jump.y >= 0 && jump.y + jump.height <= 740, 'Jump control stays in the viewport');
  }
  // The button is opaque even when the theme's widget and hover colours carry alpha (Human 2026-11-14, message 47f7e971):
  // its inside looks the same whatever lies under it.
  const jumpInside = async () => {
    const box = await page.locator('#jump-to-bottom').boundingBox();
    return page.screenshot({ clip: { x: box.x + 9, y: box.y + 9, width: box.width - 18, height: box.height - 18 } });
  };
  await page.evaluate(() => {
    const root = document.documentElement.style;
    window.jumpThemeBefore = [root.getPropertyValue('--vscode-editorWidget-background'), root.getPropertyValue('--vscode-list-hoverBackground')];
    root.setProperty('--vscode-editorWidget-background', 'rgba(37, 37, 38, .35)');
    root.setProperty('--vscode-list-hoverBackground', 'rgba(90, 93, 94, .3)');
    document.querySelector('#jump-to-bottom svg').style.visibility = 'hidden';
  });
  // Colour everything under the button's centre, so whatever shows through it changes.
  const backdrop = color => page.locator('#jump-to-bottom').evaluate((button, color) => {
    const box = button.getBoundingClientRect();
    for (const element of document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)) if (!button.contains(element)) element.style.background = color;
  }, color);
  for (const hover of [false, true]) {
    if (hover) await page.locator('#jump-to-bottom').hover(); else await page.mouse.move(0, 0);
    await backdrop('rgb(255, 0, 0)'); await settle(); const red = await jumpInside();
    await backdrop('rgb(0, 0, 255)'); await settle(); const blue = await jumpInside();
    assert.ok(red.equals(blue), `The jump button shows nothing through it${hover ? ' while hovered' : ''}`);
  }
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    const root = document.documentElement.style, [widget, hover] = window.jumpThemeBefore;
    if (widget) root.setProperty('--vscode-editorWidget-background', widget); else root.removeProperty('--vscode-editorWidget-background');
    if (hover) root.setProperty('--vscode-list-hoverBackground', hover); else root.removeProperty('--vscode-list-hoverBackground');
    document.querySelector('#jump-to-bottom svg').style.removeProperty('visibility');
  });
  await page.locator('#jump-to-bottom').evaluate(button => {
    const box = button.getBoundingClientRect();
    for (const element of document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)) if (!button.contains(element)) element.style.removeProperty('background');
  });
  await page.setViewportSize(originalViewport);
  await settle();
  // The reader's settled position (a framed code answer above may have settled, as at the first jump) stays put.
  const readingOlder = await page.locator('#timeline').evaluate(element => element.scrollTop);
  await emit({ type: 'chat.assistant', text: 'New response while reading older content' });
  assert.equal(await page.locator('#timeline').evaluate(element => element.scrollTop), readingOlder);
  await page.locator('#jump-to-bottom').click();
  await settle();
  assert.equal(await indicator.getAttribute('data-state'), 'following');
  await emit({ type: 'chat.assistant', text: 'Following again\n\nMore content' });
  await page.waitForFunction(() => {
    const element = document.querySelector('#timeline');
    return Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop) <= 1;
  }, undefined, { timeout: 2000 });
  await toggle.click();
  assert.equal(await indicator.isVisible(), false);
  await page.locator('#timeline').evaluate(element => { element.scrollTop = 150; });
  await settle();
  // Reading upward with nothing new offers no jump; output arriving below does (orca-keys, area 5).
  assert.equal(await page.locator('#jump-to-bottom').isVisible(), false, 'No jump is offered without new output below');
  await emit({ type: 'chat.assistant', text: 'New output below while automatic scrolling is off' });
  await settle();
  await page.locator('#jump-to-bottom').click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await indicator.isVisible(), false);
  if (process.env.AF_SELECTION_SCREENSHOT) await page.screenshot({ path: process.env.AF_SELECTION_SCREENSHOT });
  // Clearing the conversation is explicit; a selection must not retain its old transcript.
  await page.locator('#timeline .message-assistant').last().locator('p').first().evaluate(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    window.getSelection().removeAllRanges(); window.getSelection().addRange(range);
  });
  await settle();
  await emit({ type: 'conversation.cleared', conversationId: 'cleared-after-selection' });
  assert.equal(await page.locator('#timeline .message').count(), 0);
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '');

  // OFF in a long conversation: a new message beyond the 200-message page must not move what the reader sees
  // (Human 2026-11-14, message fbd228ab: "자동 스크롤 껐는데 자동으로 스크롤이 된다").
  for (let index = 0; index < 205; index++) await page.evaluate(i => window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.assistant', text: 'Long message ' + i + '\n\n' + 'body '.repeat(20 + i % 7) } })), index);
  await settle(); await settle();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  const view = () => page.locator('#timeline').evaluate(timeline => {
    const box = timeline.getBoundingClientRect();
    const first = [...timeline.querySelectorAll('.message')].find(node => node.getBoundingClientRect().bottom > box.top + 1);
    return { id: first?.dataset.id, offset: Math.round(first ? first.getBoundingClientRect().top - box.top : 0), top: timeline.scrollTop };
  });
  for (const position of ['bottom', 'middle']) {
    await page.locator('#timeline').evaluate((timeline, where) => { timeline.scrollTop = where === 'bottom' ? timeline.scrollHeight : timeline.scrollHeight / 2; }, position);
    await settle(); await settle();
    const before = await view();
    await emit({ type: 'chat.assistant', text: 'Arrives while OFF at ' + position }); await settle();
    const after = await view();
    assert.ok(after.id === before.id && Math.abs(after.offset - before.offset) <= 1, 'OFF keeps the reader still at the ' + position + ': ' + JSON.stringify({ before, after }));
  }

  // A conductor answer is placed after its own query, in the middle of the conversation, and is created after the messages
  // below it. Reading it while not following must keep it still when more of that run arrives below it (Human 2026-11-15,
  // message 7c37101b: "지휘자 스크롤이 진짜 이상한데").
  await emit({ type: 'chat.started', id: 'mid-q', text: 'Middle query', attachments: [], submission: { runId: 'run-mid', taskMode: 'orchestrate' } });
  await emit({ type: 'chat.started', id: 'later-q', text: 'Later query', attachments: [], submission: { runId: 'run-later', taskMode: 'orchestrate' } });
  for (let index = 0; index < 30; index++) await page.evaluate(i => window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.assistant', text: 'After middle ' + i + '\n\n' + 'tail '.repeat(80) } })), index);
  await emit({ type: 'chat.assistant', runId: 'run-mid', phase: 'final', text: 'First part of the middle answer\n\n' + 'body '.repeat(200) });
  await settle(); await settle();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  const midView = () => page.locator('#timeline').evaluate(timeline => {
    const top = timeline.getBoundingClientRect().top, all = [...timeline.querySelectorAll('.message')];
    const answer = all.find(node => node.textContent.includes('First part of the middle answer'));
    return { index: all.indexOf(answer), query: all.findIndex(node => node.dataset.id === 'later-q') - 1, offset: answer ? Math.round(answer.getBoundingClientRect().top - top) : null };
  });
  await page.locator('#timeline').evaluate(timeline => {
    const answer = [...timeline.querySelectorAll('.message')].find(node => node.textContent.includes('First part of the middle answer'));
    timeline.scrollTop += answer.getBoundingClientRect().top - timeline.getBoundingClientRect().top - 20;
  });
  await settle(); await settle();
  const midBefore = await midView();
  assert.ok(midBefore.index === midBefore.query && Math.abs(midBefore.offset - 20) <= 2, 'The middle answer sits after its query at the top of the view: ' + JSON.stringify(midBefore));
  await emit({ type: 'chat.assistant', runId: 'run-mid', phase: 'final', text: 'Second part of the middle answer\n\n' + 'more '.repeat(200) });
  await settle(); await settle();
  const midAfter = await midView();
  assert.ok(Math.abs(midAfter.offset - midBefore.offset) <= 1, 'More of the run below the answer does not move the reader: ' + JSON.stringify({ midBefore, midAfter }));
}

module.exports = { checkAutoScroll };
