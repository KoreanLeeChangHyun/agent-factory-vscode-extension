const assert = require('node:assert/strict');

// Reproduced 2026-11-08 (Human report "스크롤 내리는게 버그"): with an existing transcript, following paused on the first
// streamed chunk because a scroll event for content grown below an unmoved position read as the reader leaving the bottom.
// Each case starts from a freshly loaded transcript that already has history.
exports.checkScrollFollow = async function (page) {
  const settle = (frames = 3) => page.evaluate(count => new Promise(resolve => {
    const next = left => left ? requestAnimationFrame(() => next(left - 1)) : resolve();
    next(count);
  }), frames);
  const emit = message => page.evaluate(value => window.dispatchEvent(new MessageEvent('message', { data: value })), message);
  const position = () => page.locator('#timeline').evaluate(element => ({
    top: Math.round(element.scrollTop),
    gap: Math.round(element.scrollHeight - element.clientHeight - element.scrollTop),
    state: document.getElementById('auto-scroll-state').dataset.state
  }));
  const fresh = async () => {
    await page.reload();
    await emit({ type: 'host.initialize', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
    for (let index = 0; index < 6; index++) await emit({ type: 'chat.assistant', text: Array.from({ length: 10 }, (_, line) => `History ${index}-${line}`).join('\n\n') });
    await settle(6);
    if (await page.locator('#auto-scroll-button').getAttribute('aria-pressed') !== 'true') await page.locator('#auto-scroll-button').click();
    await settle();
    assert.equal((await position()).state, 'following');
  };
  const stream = async (run, count) => {
    for (let index = 0; index < count; index++) {
      await emit({ type: 'chat.delta', runId: run, stream: 'final', id: run, text: `Chunk ${index}. `.repeat(7) + '\n\n' });
      await settle(1);
      assert.equal((await position()).state, 'following', `${run}: chunk ${index} keeps following`);
    }
    await settle(4);
    assert.ok((await position()).gap <= 2, `${run}: the latest content stays visible`);
  };

  await fresh();
  await stream('history', 20);

  // Returning to the bottom with the jump control keeps following later responses.
  await page.locator('#timeline').evaluate(element => element.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true })));
  await page.locator('#timeline').evaluate(element => { element.scrollTop -= 400; });
  await settle();
  assert.equal((await position()).state, 'paused');
  await page.locator('#jump-to-bottom').evaluate(button => button.click());
  await settle();
  await stream('after-jump', 10);

  // Growth without a render (opened rows, images, highlighting) is followed.
  await fresh();
  await page.locator('#timeline').evaluate(element => { window.growing = element.lastElementChild.appendChild(document.createElement('div')); });
  await settle();
  await page.evaluate(() => { window.growing.style.height = '320px'; });
  await settle(4);
  assert.ok((await position()).gap <= 2, 'content grown without a render is followed');

  // A taller composer measures at "auto" first; that transient clamp is not the reader scrolling up.
  await fresh();
  await page.locator('#prompt').fill('line\n'.repeat(8));
  await page.locator('#prompt').dispatchEvent('input');
  await settle(6);
  assert.deepEqual(await position().then(value => [value.state, value.gap <= 2]), ['following', true], 'a growing composer keeps following');

  // Moving up without a wheel (scrollbar drag) pauses, and later chunks never pull the reader down.
  await fresh();
  const tops = [];
  for (let index = 0; index < 6; index++) {
    await page.locator('#timeline').evaluate(element => { element.scrollTop -= 40; });
    await emit({ type: 'chat.delta', runId: 'drag', stream: 'final', id: 'drag', text: 'Dragging. '.repeat(10) + '\n\n' });
    await settle(1);
    tops.push((await position()).top);
  }
  assert.ok(tops.every((top, index) => !index || top < tops[index - 1]), 'dragging up is never pulled down: ' + tops.join(','));
  assert.equal((await position()).state, 'paused');

  await exports.checkConductorScroll(page);
};

// The conductor chat leaves the transcript's position to the reader and the browser's scroll anchoring (Human 2026-11-15:
// "지휘자에 대해서 스크롤 조작 스크립트를 전부 제거 하면 안되나?"). Nothing that arrives writes scrollTop, and the message
// being read stays within 1px whether the reader is at the bottom or in the middle of a conversation longer than one page.
exports.checkConductorScroll = async function (page) {
  const settle = (frames = 3) => page.evaluate(count => new Promise(resolve => {
    const next = left => left ? requestAnimationFrame(() => next(left - 1)) : resolve();
    next(count);
  }), frames);
  const emit = message => page.evaluate(value => window.dispatchEvent(new MessageEvent('message', { data: value })), message);
  const timeline = page.locator('#timeline');
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'conductor-scroll', role: 'main', conductorChat: true, runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  await settle();
  assert.equal(await page.locator('#auto-scroll-button').isVisible(), false, 'the conductor chat shows no scroll toggle');
  assert.equal(await timeline.evaluate(element => getComputedStyle(element).overflowAnchor), 'auto', 'the conductor transcript uses browser anchoring');
  await page.evaluate(() => {
    for (let index = 0; index < 205; index++) window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.assistant', text: 'Conductor message ' + index + '\n\n' + 'body '.repeat(20 + index % 9 * 12) } }));
  });
  await settle(6);
  assert.equal(await timeline.locator(':scope > .message').count(), 200, 'one page holds 200 messages');
  assert.ok(await timeline.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop) <= 2, 'a conductor chat opens at its latest message');
  // Script writes are counted; the browser's own anchoring and the reader's scrolling do not pass through this setter.
  await timeline.evaluate(element => {
    const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    window.placeTimeline = value => descriptor.set.call(element, value);
    window.scrollWrites = 0;
    Object.defineProperty(element, 'scrollTop', {
      configurable: true,
      get() { return descriptor.get.call(this); },
      set(value) { window.scrollWrites++; descriptor.set.call(this, value); }
    });
  });
  // The reader's message: the first one starting in view, else the one across the top.
  const mark = () => timeline.evaluate(element => {
    const top = element.getBoundingClientRect().top, messages = [...element.querySelectorAll(':scope > .message')];
    window.readingNode = messages.find(node => node.getBoundingClientRect().top >= top - 1) || messages.find(node => node.getBoundingClientRect().bottom > top + 1);
    window.readingOffset = window.readingNode.getBoundingClientRect().top - top;
  });
  const drift = () => timeline.evaluate(element => window.readingNode.isConnected
    ? Math.abs(window.readingNode.getBoundingClientRect().top - element.getBoundingClientRect().top - window.readingOffset) : Infinity);
  const steady = async (label, action) => {
    await action();
    await settle(4);
    assert.ok(await drift() <= 1, label + ' keeps the read message still: ' + await drift());
    assert.equal(await page.evaluate(() => window.scrollWrites), 0, label + ' writes no transcript scrollTop');
  };
  for (const where of ['bottom', 'middle']) {
    await timeline.evaluate((element, at) => window.placeTimeline(at === 'bottom' ? element.scrollHeight : element.scrollHeight / 2), where);
    await settle(8);
    await mark();
    await page.evaluate(() => { window.scrollWrites = 0; });
    await steady(where + ': streamed answer', async () => {
      for (let index = 0; index < 6; index++) {
        await emit({ type: 'chat.delta', runId: 'stream-' + where, stream: 'final', id: 'stream-' + where, text: `Chunk ${index}. `.repeat(12) + '\n\n' });
        await settle(1);
      }
    });
    if (where === 'bottom') {
      assert.ok(await page.locator('#jump-to-bottom').isVisible(), 'an answer arriving below the reader offers the jump button');
      assert.equal(await page.locator('#jump-to-bottom').getAttribute('data-count'), '1', 'the streamed answer counts once as new');
      if (process.env.AF_CONDUCTOR_SCROLL_SCREENSHOT) {
        // The fixture's companion sits over the jump button; the capture shows the button and its count.
        await page.evaluate(() => { document.getElementById('companion-layer').style.visibility = 'hidden'; });
        await page.screenshot({ path: process.env.AF_CONDUCTOR_SCROLL_SCREENSHOT });
        await page.evaluate(() => { document.getElementById('companion-layer').style.removeProperty('visibility'); });
      }
      // Starting to read upward does not make the answer below read.
      await timeline.evaluate(element => element.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true })));
      await settle();
      assert.equal(await page.locator('#jump-to-bottom').getAttribute('data-count'), '1', 'reading upward keeps the unread count');
    }
    await steady(where + ': activity', async () => {
      await emit({ type: 'run.activity', id: 'activity-' + where, category: 'command', phase: 'started', text: 'echo progress', output: 'first' });
      await settle(1);
      await emit({ type: 'run.activity', id: 'activity-' + where, category: 'command', phase: 'completed', text: 'echo progress', output: 'first\nsecond\nthird' });
    });
    await steady(where + ': send and acceptance', async () => {
      await page.locator('#prompt').fill('Conductor request at the ' + where);
      await page.locator('#prompt').press('Enter');
      await settle(2);
      const sent = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'chat.send').at(-1));
      assert.equal(sent?.text, 'Conductor request at the ' + where);
      await emit({ type: 'chat.started', id: sent.id, text: sent.text, attachments: [] });
    });
    // Each new message beyond the page drops the oldest one above the reader.
    await steady(where + ': older message leaves the page', () => emit({ type: 'chat.assistant', text: 'Beyond the page at the ' + where }));
    await steady(where + ': a message above grows', () => timeline.evaluate(() => {
      const grown = document.createElement('div');
      grown.style.height = '300px';
      window.readingNode.previousElementSibling.previousElementSibling.appendChild(grown);
    }));
    if (where === 'middle') {
      assert.ok(await page.locator('#jump-to-bottom').isVisible(), 'the jump button is offered away from the bottom');
      assert.ok(Number(await page.locator('#jump-to-bottom').getAttribute('data-count')) > 0, 'new messages below are counted');
    }
  }
  // Opening an activity row above the reader grows the conversation above the message being read.
  await timeline.evaluate(element => {
    const activity = element.querySelector('[data-id="activity-bottom"]');
    window.placeTimeline(element.scrollTop + activity.getBoundingClientRect().bottom - element.getBoundingClientRect().top + 60);
  });
  await settle(6);
  await mark();
  await steady('opening a row above', async () => {
    await page.locator('[data-id="activity-bottom"] .act-row').evaluate(row => row.click());
    await settle(2);
    assert.equal(await page.locator('[data-id="activity-bottom"] .act-row').getAttribute('aria-expanded'), 'true');
  });
  // Reading upward: messages entering the view from above settle without moving the message on screen.
  for (let step = 0; step < 6; step++) {
    await timeline.evaluate(element => element.scrollBy(0, -700));
    await settle(1);
    await mark();
    await settle(6);
    assert.ok(await drift() <= 1, 'reading upward, step ' + step + ', keeps the message still: ' + await drift());
  }
  assert.equal(await page.evaluate(() => window.scrollWrites), 0);
  // The reader's own jump still reaches the latest message and clears the count.
  // (The fixture's companion sprite can sit over the button, so it is clicked directly.)
  await page.locator('#jump-to-bottom').evaluate(button => button.click());
  await settle(6);
  assert.ok(await timeline.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop) <= 24, 'the jump button reaches the bottom');
  assert.equal(await page.locator('#jump-to-bottom').isVisible(), false);
};
