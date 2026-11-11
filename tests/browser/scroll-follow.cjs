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
};
