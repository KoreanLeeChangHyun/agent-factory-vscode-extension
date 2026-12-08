const assert = require('node:assert/strict');
const { themeShots } = require('./theme-shots.cjs');

// A reopened chat whose saved screen state holds an interview question without its number (real record main-c2146e4d,
// 2026-12-08): the first render numbers it and saves the state while chat.js is still starting. That save once read a
// variable declared later in chat.js (TDZ) and the screen stayed empty.
exports.checkRestoredInterview = async function (page) {
  const emit = async value => {
    await page.evaluate(value => window.postMessage(value, '*'), value);
    await page.evaluate(() => new Promise(requestAnimationFrame));
  };
  const capability = { model: true, taskModes: ['direct'] };
  await emit({ type: 'host.initialize', panelId: 'restored-interview', role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  const table = '| 선택지 | 결정 | 장점 | 단점 |\n|---|---|---|---|\n| 1 | 집 | 조용함 | 고립 |\n| 2 | 사무실 | 협업 | 소음 |';
  await emit({ type: 'chat.assistant', text: '**질문 [1/3]:** 어디에서 일하시겠습니까?\n\n' + table, phase: 'final', runId: 'restored-question' });
  await page.locator('#interview-dock .interview-dock-question').waitFor();

  // The saved state as the record has it: the question event without interviewNumber.
  const numbered = await page.evaluate(() => {
    const saved = structuredClone(window.saved);
    const count = saved.timeline.filter(event => 'interviewNumber' in event).length;
    for (const event of saved.timeline) delete event.interviewNumber;
    sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved));
    return count;
  });
  assert.equal(numbered, 1, 'The live render numbered the interview once');

  // AF_RESTORED_INTERVIEW_CHAT: another chat.js to reopen with (e.g. the one before the fix, to see the check fail).
  if (process.env.AF_RESTORED_INTERVIEW_CHAT) await page.route('**/static/js/chat.js', route =>
    route.fulfill({ contentType: 'text/javascript', body: require('node:fs').readFileSync(process.env.AF_RESTORED_INTERVIEW_CHAT, 'utf8') }));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.reload();
  // A startup exception leaves the screen empty; stop waiting as soon as either appears.
  await page.waitForFunction(() => document.querySelector('#interview-dock .interview-dock-question'), null, { timeout: 5000 }).catch(() => {});
  await themeShots(page, process.env.AF_RESTORED_INTERVIEW_SHOT);
  assert.deepEqual(errors, [], 'Reopening the chat runs chat.js to the end');
  assert.equal(await page.locator('#interview-dock .interview-dock-question').textContent(), '어디에서 일하시겠습니까?');
  assert.ok(await page.locator('#timeline .message', { hasText: '어디에서 일하시겠습니까?' }).count() >= 1, 'The restored answer is shown');
  assert.equal(await page.evaluate(() => window.saved.timeline.filter(event => event.interviewNumber === 1).length), 1,
    'The first render numbered the restored interview and saved it');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
};
