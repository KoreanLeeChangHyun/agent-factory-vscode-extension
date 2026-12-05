const assert = require('node:assert/strict');
const fs = require('node:fs');

// A 10,000-message conversation scrolls without page buttons (사용자님 2026-12-05, "싹다 랜더링 최신화 진행", D): moving up
// mounts the previous messages above and, at the chat's first message, asks the host for its older page; the message the
// reader sees stays within 1px each time; never more than 400 messages are mounted; moving back down reaches the latest
// message, which is followed again.
async function checkLongHistory(page) {
  const LIMIT = 400;
  await page.evaluate(() => {
    const timeline = Array.from({ length: 10000 }, (_, i) => ({
      type: 'assistant', phase: 'final', id: 'long-' + i, runId: 'long-run-' + i,
      text: 'History ' + i + ' 한글 <raw> ' + 'retained content '.repeat(20)
    }));
    sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ agentId: 'long-agent', conversationId: 'long-conversation', historyNextBefore: 'long-older', timeline }));
  });
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#timeline .message').length === 200);
  assert.equal(await page.locator('.history-pages, .history-older').count(), 0, 'No page buttons');
  const session = await page.context().newCDPSession(page);
  await session.send('HeapProfiler.collectGarbage');
  const before = await session.send('Runtime.getHeapUsage');
  const walk = direction => page.evaluate(async ({ direction }) => {
    const timeline = document.getElementById('timeline');
    const jump = document.getElementById('jump-to-bottom');
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const mounted = () => [...timeline.querySelectorAll(':scope > .message')];
    // The host's older page (older-0…49) comes before long-0.
    const index = node => node.dataset.id.startsWith('older-') ? Number(node.dataset.id.slice(6)) - 50 : Number(node.dataset.id.slice(5));
    const text = i => i < 0 ? 'Older page ' + (i + 50) : ('History ' + i + ' 한글 <raw> ' + 'retained content '.repeat(20)).trim();
    const seen = new Set();
    let maxShift = 0, otherShift = 0, maxMounted = 0, moves = 0, unseenCount = 0;
    const steps = [], frames = [], attaches = [];
    let last = performance.now(), sampling = true;
    (function sample(now) { frames.push(now - last); last = now; if (sampling) requestAnimationFrame(sample); })(performance.now());
    const check = () => {
      const nodes = mounted();
      maxMounted = Math.max(maxMounted, nodes.length);
      nodes.forEach((node, j) => {
        const i = index(node);
        if (j && i !== index(nodes[j - 1]) + 1) throw Error('Mounted messages are not one run: ' + nodes[j - 1].dataset.id + ' → ' + node.dataset.id);
        if (!node.textContent.includes(text(i))) throw Error('Lost content ' + i);
        seen.add(i);
      });
      return nodes;
    };
    check();
    for (let guard = 0; guard < 2000; guard++) {
      const nodes = mounted();
      const view = timeline.getBoundingClientRect();
      const done = direction < 0 ? index(nodes[0]) <= 0 && timeline.scrollTop <= 0
        : index(nodes.at(-1)) === 9999 && timeline.scrollHeight - timeline.clientHeight - timeline.scrollTop <= 1;
      if (done) break;
      // The reader keeps scrolling: each move lands a little inside the mounted end, where the next messages attach.
      // How far the mounted end is from the view: the move stops 200px inside it, at most four screens at a time.
      const room = direction < 0 ? view.top - nodes[0].getBoundingClientRect().top - 200 : nodes.at(-1).getBoundingClientRect().bottom - view.bottom - 200;
      timeline.scrollTop += direction * Math.max(1, Math.min(room, 4 * view.height));
      // The message the reader sees as the move ends.
      const anchor = mounted().find(node => node.getBoundingClientRect().top >= view.top - 1);
      const anchorTop = anchor.getBoundingClientRect().top;
      const firstBefore = mounted()[0], lastBefore = mounted().at(-1);
      const started = performance.now();
      await frame();
      const stepMs = performance.now() - started;
      steps.push(stepMs);
      const after = check();
      const moved = after[0] !== firstBefore || after.at(-1) !== lastBefore;
      if (moved) attaches.push(stepMs);
      if (!anchor.isConnected) throw Error('The message in view was removed: ' + anchor.dataset.id);
      const shift = Math.abs(anchor.getBoundingClientRect().top - anchorTop);
      // Attaching messages is this check's subject; other steps only re-size messages that come into view (their
      // content-visibility estimate), reported beside it.
      if (moved) { moves++; maxShift = Math.max(maxShift, shift); } else otherShift = Math.max(otherShift, shift);
      unseenCount = Math.max(unseenCount, Number(jump.dataset.count || 0));
    }
    sampling = false;
    steps.sort((a, b) => a - b);
    frames.sort((a, b) => a - b);
    attaches.sort((a, b) => a - b);
    const pick = (list, p) => Math.round(list[Math.min(list.length - 1, Math.floor(list.length * p))] * 10) / 10;
    return { seen: seen.size, moves, maxShift, otherShift: Math.round(otherShift), maxMounted, unseenCount, stepMedianMs: pick(steps, 0.5), stepP95Ms: pick(steps, 0.95), attachMedianMs: pick(attaches, 0.5), attachP95Ms: pick(attaches, 0.95),
      frameMedianMs: pick(frames, 0.5), frameP95Ms: pick(frames, 0.95), frameMaxMs: pick(frames, 1), steps: steps.length,
      mountedFirst: mounted()[0].dataset.id, mountedLast: mounted().at(-1).dataset.id };
  }, { direction, LIMIT });

  const up = await walk(-1);
  assert.equal(up.seen, 10000, 'Every message is reached by scrolling up: ' + JSON.stringify(up));
  assert.ok(up.moves >= 90, 'The window moved by itself as the reader scrolled: ' + up.moves);
  assert.ok(up.maxShift <= 1, 'The message in view moved ' + up.maxShift + 'px as messages attached above');
  assert.ok(up.maxMounted <= LIMIT, 'Mounted messages stay within ' + LIMIT + ': ' + up.maxMounted);
  assert.equal(up.mountedFirst, 'long-0');

  // At the chat's first message the host's older page was asked for by itself, once, and joins above the reader.
  const requests = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'history.request'));
  assert.deepEqual(requests, [{ type: 'history.request', before: 'long-older', session: undefined }]);
  assert.equal(await page.locator('#timeline .history-feedback').textContent(), 'Waiting for history response');
  const older = await page.evaluate(async () => {
    const timeline = document.getElementById('timeline');
    timeline.scrollTop = 40;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const anchor = document.querySelector('[data-id="long-0"]');
    const top = anchor.getBoundingClientRect().top;
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'conversation.history', agentId: 'long-agent', history: { conversationId: 'long-conversation',
      messages: Array.from({ length: 50 }, (_, i) => ({ type: 'assistant', phase: 'final', id: 'older-' + i, runId: 'older-run-' + i, text: 'Older page ' + i })) } } }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { shift: Math.abs(anchor.getBoundingClientRect().top - top), first: document.querySelector('#timeline > .message').dataset.id,
      mounted: document.querySelectorAll('#timeline > .message').length, status: document.querySelector('#timeline .history-feedback').textContent };
  });
  assert.equal(older.first, 'older-0', 'The older page is mounted above: ' + JSON.stringify(older));
  assert.ok(older.shift <= 1, 'The message in view stays as the older page attaches: ' + older.shift);
  assert.ok(older.mounted <= LIMIT);
  assert.equal(older.status, 'Applied 50 history entries');
  // Without a further cursor nothing more is asked for.
  await page.evaluate(async () => {
    const timeline = document.getElementById('timeline');
    timeline.scrollTop = 0;
    timeline.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'history.request').length), 1);

  // Back down to the latest: the later messages attach below without moving the reader, none counts as new output, and the
  // latest message is followed again.
  const down = await walk(1);
  assert.equal(down.seen, 10050, 'Every message is reached scrolling down: ' + JSON.stringify(down));
  assert.ok(down.maxShift <= 1, 'The message in view moved ' + down.maxShift + 'px as messages attached below: ' + JSON.stringify(down));
  assert.ok(down.maxMounted <= LIMIT, 'Mounted messages stay within ' + LIMIT + ': ' + down.maxMounted);
  assert.equal(down.unseenCount, 0, 'History coming into view is not counted as new messages');
  assert.equal(down.mountedLast, 'long-9999');
  // The reader's last move down at the bottom (a wheel turn) resumes following, also when sizes were still settling.
  await page.mouse.move(400, 300);
  await page.mouse.wheel(0, 200);
  await page.waitForFunction(() => document.getElementById('auto-scroll-state').dataset.state === 'following', null, { timeout: 2000 })
    .catch(() => assert.fail('Reaching the latest message resumes following'));
  await page.evaluate(() => window.postMessage({ type: 'chat.assistant', phase: 'final', text: 'New final preserved' }, '*'));
  await page.waitForFunction(() => document.querySelector('#timeline > .message-assistant:last-of-type')?.textContent.includes('New final preserved'));
  await page.waitForFunction(() => { const t = document.getElementById('timeline'); return t.scrollHeight - t.clientHeight - t.scrollTop <= 1; }, null, { timeout: 3000 })
    .catch(async () => assert.fail('The latest message is followed again at the bottom: ' + await page.evaluate(() => { const t = document.getElementById('timeline'); return [t.scrollHeight - t.clientHeight - t.scrollTop, document.getElementById('auto-scroll-state').dataset.state]; })));
  assert.ok(await page.locator('#timeline > .message').count() <= LIMIT);
  await page.waitForTimeout(200);
  await session.send('HeapProfiler.collectGarbage');
  const result = { up, down, olderPage: older, heapBefore: before.usedSize, heapAfter: (await session.send('Runtime.getHeapUsage')).usedSize };
  // Reopening shows the latest 200 again.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#timeline > .message-assistant:last-of-type')?.textContent.includes('New final preserved'));
  assert.equal(await page.locator('#timeline .message').count(), 200);
  result.reopenedLatest200 = true;
  // Control: 200 messages mount at once, so nothing attaches; the same downward moves show what messages settling their
  // content-visibility size alone does to the message in view.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: Array.from({ length: 200 }, (_, i) => ({
    type: 'assistant', phase: 'final', id: 'long-' + i, runId: 'long-run-' + i, text: 'History ' + i + ' 한글 <raw> ' + 'retained content '.repeat(20) })) })));
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#timeline .message').length === 200);
  await page.evaluate(async () => { const t = document.getElementById('timeline'); t.scrollTop = 0; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
  const control = await walk(1);
  result.controlWithoutAttaching = { moves: control.moves, otherShift: control.otherShift, stepMedianMs: control.stepMedianMs, frameP95Ms: control.frameP95Ms };
  // A real conversation for looking at the screen (AF_LONG_HISTORY_REAL: its messages as JSON; AF_LONG_HISTORY_CAPTURES:
  // where the screenshots go): the latest, the middle after moving up, and the top where the host's page is asked for.
  if (process.env.AF_LONG_HISTORY_REAL && process.env.AF_LONG_HISTORY_CAPTURES) {
    const messages = JSON.parse(fs.readFileSync(process.env.AF_LONG_HISTORY_REAL, 'utf8'));
    // Too large for the fixture's session storage: the host's history message brings it, as when the chat opens.
    await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
    await page.goto(new URL('/?lang=ko', page.url()).href);
    await page.evaluate(messages => {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'session.bound', agentId: 'real', conversationId: 'real', reset: true } }));
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'conversation.history', agentId: 'real', history: { conversationId: 'real', nextBefore: 'real-older', messages } } }));
    }, messages);
    await page.waitForFunction(() => document.querySelectorAll('#timeline > .message').length >= 150);
    const shot = name => page.screenshot({ path: require('node:path').join(process.env.AF_LONG_HISTORY_CAPTURES, name + '.png') });
    await page.waitForTimeout(300);
    await shot('real-1-latest');
    const climb = until => page.evaluate(async until => {
      const timeline = document.getElementById('timeline');
      const states = [];
      for (let i = 0; i < 1500; i++) {
        const nodes = timeline.querySelectorAll(':scope > .message');
        const state = { mounted: nodes.length, first: nodes[0].dataset.id, spacers: [...timeline.querySelectorAll('.timeline-spacer')].map(node => node.style.height), requested: window.sentMessages.some(m => m.type === 'history.request') };
        states.push(state);
        if (until === 'limit' ? state.mounted >= 400 && state.spacers.length : state.requested) break;
        // The reader scrolls up most of a screen at a time.
        timeline.scrollTop -= timeline.clientHeight * 0.8;
        timeline.dispatchEvent(new WheelEvent('wheel', { deltaY: -120 }));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }
      return states.at(-1);
    }, until);
    const middle = await climb('limit');
    await page.waitForTimeout(300);
    await shot('real-2-middle');
    const top = await climb('top');
    await page.waitForTimeout(300);
    await shot('real-3-top');
    result.realConversation = { messages: messages.length, middle, top };
  }
  if (process.env.AF_LONG_HISTORY_REPORT) fs.writeFileSync(process.env.AF_LONG_HISTORY_REPORT, JSON.stringify(result, null, 2));
  console.log('Long history browser checks passed: ' + JSON.stringify(result));
}
module.exports = { checkLongHistory };
