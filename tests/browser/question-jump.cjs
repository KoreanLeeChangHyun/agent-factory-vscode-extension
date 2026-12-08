const assert = require('node:assert/strict');
const { themeShots } = require('./theme-shots.cjs');

// Previous/next sent message keys (research 2026-12-08 #2): bindable in the keyboard settings, Alt+Shift+Up/Down by default,
// moving from the message being read (focused, else first in view) to the sent message before or after it.
exports.checkQuestionJump = async function (page) {
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  await page.setViewportSize({ width: 800, height: 700 });
  await emit({ type: 'host.initialize', panelId: 'question-jump', role: 'main', runtimeAvailable: true, agentId: 'jump-main', conversationId: 'jump' });
  const long = 'A long answer line.\n\n'.repeat(12);
  const messages = Array.from({ length: 12 }, (_, i) => ({ id: 'jump-' + i, runId: 'run-' + (i >> 1), type: i % 2 ? 'assistant' : 'user',
    phase: 'final', text: i % 2 ? 'Answer ' + i + '\n\n' + long : 'Question ' + i }));
  await emit({ type: 'conversation.history', agentId: 'jump-main', history: { conversationId: 'jump', messages } });
  await page.waitForSelector('[data-id="jump-11"]');
  await page.locator('#timeline').evaluate(timeline => { timeline.scrollTop = timeline.scrollHeight; });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const focused = () => page.evaluate(() => document.activeElement?.closest?.('.message')?.dataset.id);
  const inView = id => page.locator('[data-id="' + id + '"]').evaluate(element => {
    const box = element.getBoundingClientRect(), view = document.getElementById('timeline').getBoundingClientRect();
    return box.bottom > view.top && box.top < view.bottom;
  });

  // Unfocused, the message at the top of the view is the one being read: up goes to the question it answers, then the one
  // before; down comes back. A jumped-to message is focused, so the next press starts from it.
  const top = await page.evaluate(() => {
    const view = document.getElementById('timeline').getBoundingClientRect();
    return [...document.querySelectorAll('#timeline .message[data-id]')].find(element => element.getBoundingClientRect().bottom > view.top + 1).dataset.id;
  });
  const reading = Number(top.slice(5)), question = reading - (reading % 2 ? 1 : 2);
  await page.keyboard.press('Alt+Shift+ArrowUp');
  assert.equal(await focused(), 'jump-' + question, 'From ' + top);
  assert.equal(await inView('jump-' + question), true);
  await page.keyboard.press('Alt+Shift+ArrowUp');
  assert.equal(await focused(), 'jump-' + (question - 2));
  assert.equal(await inView('jump-' + (question - 2)), true);
  await page.keyboard.press('Alt+Shift+ArrowDown');
  assert.equal(await focused(), 'jump-' + question);
  // The first question is the end: up stays there.
  for (let i = 0; i < 8; i++) await page.keyboard.press('Alt+Shift+ArrowUp');
  assert.equal(await focused(), 'jump-0');
  // Typing in the composer, the key still moves through the conversation and the draft is kept.
  await page.locator('#prompt').fill('draft');
  await page.keyboard.press('Alt+Shift+ArrowDown');
  assert.equal(await focused(), 'jump-2', 'From the composer the first message in view is the start');
  assert.equal(await page.locator('#prompt').inputValue(), 'draft');

  // Both actions are in the bindable list with their default keys.
  await require('./settings-fit.cjs').openRecoveryPreferences(page);
  await page.locator('#settings-tab-keyboard').click();
  assert.equal(await page.locator('#shortcut-questionPrevious').getAttribute('data-binding'), 'Alt+Shift+ArrowUp');
  assert.equal(await page.locator('#shortcut-questionNext').getAttribute('data-binding'), 'Alt+Shift+ArrowDown');
  assert.equal(await page.locator('[data-shortcut-action="questionPrevious"]').evaluate(row => row.closest('[data-shortcut-group]').dataset.shortcutGroup), 'history');
  await page.locator('[data-shortcut-action="questionNext"]').scrollIntoViewIfNeeded();
  await themeShots(page, process.env.AF_QUESTION_JUMP_SHOT);
};
