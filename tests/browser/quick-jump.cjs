const assert = require('node:assert/strict');

// Quick jump (Orca pattern 4) and empty states with a next step (Orca pattern 9), single-uiux G1: the sent-message list
// opens from the keyboard with its search focused, finds sent messages, answers and drawn helper boxes with a scope on
// each row, moves to the chosen one and gives focus back on Escape; empty lists say which empty they are.
async function checkQuickJump(page) {
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 0));
  }, data);
  const active = () => page.evaluate(() => {
    const node = document.activeElement;
    return node?.id || node?.dataset.jumpKey || node?.dataset.id || node?.dataset.rowKey || '';
  });
  const menuOpen = () => page.locator('#question-menu').isVisible();
  const rows = page.locator('#question-list [data-jump-key]');

  // The keyboard list names the action with its default key.
  assert.equal(await page.locator('[data-shortcut-action="quickJump"] .shortcut-binding').getAttribute('data-binding'), 'Alt+Shift+J');

  await emit({ type: 'session.bound', agentId: 'jump-main', conversationId: 'jump', reset: true });
  await emit({ type: 'conversation.history', agentId: 'jump-main', history: { conversationId: 'jump', messages: [
    { id: 'jump-u1', runId: 'jump-r1', type: 'user', text: 'Plan the alpha release' },
    { id: 'jump-a1', runId: 'jump-r1', type: 'assistant', phase: 'final', text: 'The **alpha** release ships [today](https://example.com).\n\n' + 'Long body. '.repeat(40) },
    { id: 'jump-u2', runId: 'jump-r2', type: 'user', text: 'gamma check' },
    { id: 'jump-a2', runId: 'jump-r2', type: 'assistant', phase: 'final', text: 'Gamma is done.' }
  ] } });
  await page.waitForSelector('[data-id="jump-a2"]');
  // A helper line as the timeline draws it under the answer that started it, in a chat without a helper dock.
  await page.evaluate(() => {
    const row = document.createElement('div');
    row.className = 'act-row-wrap helper-row helper-line';
    Object.assign(row.dataset, { kind: 'helper', rowKey: 'helper:jump-helper-run', helperAgent: 'jump-helper' });
    const head = document.createElement('div');
    head.className = 'act-row helper-head';
    head.setAttribute('aria-label', 'Helper 1 · Explore, alpha research, Done');
    head.textContent = 'Helper 1 · Explore alpha research';
    row.append(head);
    document.querySelector('[data-id="jump-a1"]').append(row);
  });

  // Open from the composer: the search has focus; Alt+Shift+J types nothing into the draft.
  await page.locator('#prompt').fill('');
  await page.locator('#prompt').focus();
  await page.keyboard.press('Alt+Shift+KeyJ');
  assert.equal(await menuOpen(), true);
  assert.equal(await active(), 'question-search');
  assert.equal(await page.locator('#prompt').inputValue(), '');
  assert.equal(await rows.count(), 2, 'Without words the list shows the sent messages only');
  assert.equal(await page.locator('#question-list .jump-scope').count(), 0);

  // Filter: messages, answers and helpers in timeline order, each with its scope.
  await page.keyboard.type('alpha');
  assert.equal(await page.locator('.question-search-count').innerText(), '3 matches · messages 1 · answers 1 · helpers 1');
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.dataset.jumpKind)), ['message', 'answer', 'helper']);
  assert.deepEqual(await page.locator('#question-list .jump-scope').allTextContents(), ['Message', 'Answer', 'Helper']);
  const answerRow = rows.nth(1);
  assert.doesNotMatch(await answerRow.innerText(), /\*\*|https:/, 'Answers are searched as readable words');
  assert.equal(await answerRow.locator('mark').first().innerText(), 'alpha');

  // Down to the answer and Enter: the list closes and the answer has focus in view.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await active(), 'answer:jump-a1');
  await page.keyboard.press('Enter');
  assert.equal(await menuOpen(), false);
  assert.equal(await active(), 'jump-a1');
  // Escape after reopening returns focus where the jump left it.
  await page.keyboard.press('Alt+Shift+KeyJ');
  assert.equal(await active(), 'question-search');
  assert.equal(await page.locator('#question-search').inputValue(), 'alpha');
  await page.keyboard.press('Escape');
  assert.equal(await menuOpen(), false);
  assert.equal(await active(), 'jump-a1');

  // The helper box: focused and scrolled into the timeline.
  await page.keyboard.press('Alt+Shift+KeyJ');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  assert.equal(await active(), 'helper:helper:jump-helper-run');
  await page.keyboard.press('Enter');
  assert.equal(await active(), 'helper:jump-helper-run');
  assert.equal(await page.evaluate(() => {
    const row = document.activeElement.getBoundingClientRect(), box = document.getElementById('timeline').getBoundingClientRect();
    return row.top >= box.top && row.bottom <= box.bottom;
  }), true);

  // Enter in the search goes to the first result; Up from the first result returns to the search.
  await page.keyboard.press('Alt+Shift+KeyJ');
  await page.locator('#question-search').fill('gamma');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  assert.equal(await active(), 'question-search');
  await page.keyboard.press('Enter');
  assert.equal(await active(), 'jump-u2');

  // No match: the empty state says so and clears the search.
  await page.keyboard.press('Alt+Shift+KeyJ');
  await page.locator('#question-search').fill('nothing-like-this');
  assert.equal(await rows.count(), 0);
  assert.equal(await page.locator('#question-list .question-empty .af-empty-text').innerText(), 'No message, answer or helper matches “nothing-like-this”.');
  await page.locator('#question-list .af-empty-action').click();
  assert.equal(await menuOpen(), true, 'Clearing keeps the list open');
  assert.equal(await page.locator('#question-search').inputValue(), '');
  assert.equal(await rows.count(), 2);
  assert.equal(await active(), 'question-search');
  await page.keyboard.press('Escape');

  // First conversation: the list and the timeline's first screen offer the first message.
  await emit({ type: 'host.initialize', panelId: 'quick-jump', role: 'main', conductorChat: false, runtimeAvailable: true, running: false });
  await emit({ type: 'conversation.cleared', conversationId: 'jump-empty' });
  assert.equal(await page.locator('#empty-state').isVisible(), true);
  assert.equal(await page.locator('#empty-state .empty-guide .af-empty').innerText(), 'No messages in this conversation yet.');
  assert.equal(await page.locator('#empty-state .af-empty-action').count(), 0, 'The composer below is the only place to start');
  // Starting requests fill the composer for editing and send nothing.
  const starters = page.locator('#empty-state .empty-starter');
  assert.equal(await starters.count(), 3);
  const sends = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').length);
  const sentBefore = await sends();
  await starters.first().click();
  assert.equal(await page.locator('#prompt').inputValue(), 'Review the recent changes.');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'prompt');
  assert.equal(await sends(), sentBefore, 'A starting request is not sent');
  await page.locator('#prompt').fill('');
  await page.locator('#question-button').click();
  assert.match(await page.locator('#question-list .question-empty').innerText(), /No sent messages yet\.\s*Write the first message/);
  await page.locator('#question-list .af-empty-action').click();
  assert.equal(await menuOpen(), false);
  assert.equal(await active(), 'prompt');

  // Loading: the host restores this agent's history; until it arrives the screens say so instead of "nothing yet".
  await emit({ type: 'host.initialize', panelId: 'quick-jump', role: 'main', conductorChat: false, runtimeAvailable: true, running: false, agentId: 'jump-load' });
  assert.equal(await page.locator('#empty-state .empty-guide .af-loading').innerText(), 'Loading this conversation…');
  await page.locator('#question-button').click();
  assert.equal(await page.locator('#question-list .question-empty').innerText(), 'Loading this conversation…');
  await page.keyboard.press('Escape');
  await emit({ type: 'conversation.history', agentId: 'jump-load', history: { conversationId: 'jump-load', messages: [] } });
  assert.match(await page.locator('#empty-state .empty-guide').innerText(), /No messages in this conversation yet\./);
  // A failed restore also ends the wait.
  await emit({ type: 'host.initialize', panelId: 'quick-jump', role: 'main', conductorChat: false, runtimeAvailable: true, running: false, agentId: 'jump-fail' });
  assert.equal(await page.locator('#empty-state .empty-guide .af-loading').count(), 1);
  await emit({ type: 'host.notice', level: 'error', text: 'Unable to restore conversation history: offline' });
  assert.equal(await page.locator('#empty-state .empty-guide .af-loading').count(), 0);

  // A long conversation (사용자님 2026-12-05, D): a message far above the mounted window is mounted with its neighbours and
  // shown; the window stays within 400 messages and scrolling on from there continues without page buttons.
  await emit({ type: 'session.bound', agentId: 'jump-long', conversationId: 'jump-long', reset: true });
  await emit({ type: 'conversation.history', agentId: 'jump-long', history: { conversationId: 'jump-long', messages: Array.from({ length: 1500 }, (_, i) => [
    { id: 'long-u' + i, runId: 'long-r' + i, type: 'user', text: 'Question ' + i + (i === 7 ? ' about the needle' : '') },
    { id: 'long-a' + i, runId: 'long-r' + i, type: 'assistant', phase: 'final', text: 'Answer ' + i + '. ' + 'Body text. '.repeat(10) }
  ]).flat() } });
  await page.waitForSelector('[data-id="long-a1499"]');
  assert.equal(await page.locator('[data-id="long-u7"]').count(), 0, 'The old message starts unmounted');
  await page.locator('#prompt').focus();
  await page.keyboard.press('Alt+Shift+KeyJ');
  await page.locator('#question-search').fill('needle');
  assert.equal(await rows.count(), 1);
  await page.keyboard.press('Enter');
  assert.equal(await active(), 'long-u7', 'The old message has focus');
  const shown = await page.evaluate(() => {
    const target = document.querySelector('[data-id="long-u7"]').getBoundingClientRect(), box = document.getElementById('timeline').getBoundingClientRect();
    return { inView: target.top >= box.top && target.bottom <= box.bottom, mounted: document.querySelectorAll('#timeline > .message').length,
      buttons: document.querySelectorAll('.history-pages, .history-older').length, latest: Boolean(document.querySelector('[data-id="long-a1499"]')) };
  });
  assert.deepEqual(shown, { inView: true, mounted: shown.mounted, buttons: 0, latest: false });
  assert.ok(shown.mounted <= 400 && shown.mounted >= 100, 'Its neighbours are mounted within the limit: ' + shown.mounted);
  // Scrolling down from there mounts the later messages by itself.
  const reached = await page.evaluate(async () => {
    const timeline = document.getElementById('timeline');
    for (let i = 0; i < 400 && !document.querySelector('[data-id="long-a1499"]'); i++) {
      timeline.scrollTop += timeline.clientHeight * 3;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    return { latest: Boolean(document.querySelector('[data-id="long-a1499"]')), mounted: document.querySelectorAll('#timeline > .message').length };
  });
  assert.equal(reached.latest, true, 'Scrolling down reaches the latest message');
  assert.ok(reached.mounted <= 400);
  console.log('Quick jump and empty states passed');
}

module.exports = { checkQuickJump };
