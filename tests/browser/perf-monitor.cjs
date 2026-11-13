const assert = require('node:assert/strict');

// A click that blocks the page for 300 ms must reach the host log as one "ui.performance.slow" message naming the
// stalled frame (with the script the browser attributes it to) and the slow interaction.
async function checkPerfMonitor(page) {
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.id = 'perf-monitor-probe';
    button.textContent = 'probe';
    button.addEventListener('click', function blockForProbe() {
      const end = performance.now() + 300;
      while (performance.now() < end) { /* busy */ }
    });
    document.body.append(button);
    window.sentMessages.length = 0;
  });
  await page.click('#perf-monitor-probe');
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'client.log' && message.event === 'ui.performance.slow'), null, { timeout: 10000 });
  const logs = await page.evaluate(() => window.sentMessages.filter(message => message.event === 'ui.performance.slow'));
  assert.equal(logs.length, 1, 'One burst is sent as one message');
  assert.equal(logs[0].level, 'warn');
  assert.ok(logs[0].detail.length <= 4000, 'The detail fits the host log without truncation');
  const detail = JSON.parse(logs[0].detail);
  assert.match(detail.screen, /^chat:/);
  const frame = detail.entries.find(entry => (entry.kind === 'frame' || entry.kind === 'task') && entry.ms >= 300);
  assert.ok(frame, 'The stalled frame is reported: ' + logs[0].detail);
  if (frame.kind === 'frame') assert.ok(frame.scripts.some(script => script.fn === 'blockForProbe' || script.invoker.includes('perf-monitor-probe')), 'The blocking script is attributed');
  const input = detail.entries.find(entry => entry.kind === 'input');
  assert.ok(input && input.ms >= 200 && input.target.startsWith('button#perf-monitor-probe'), 'The slow click is reported');
  console.log('Performance monitor reported: ' + logs[0].detail);
}

module.exports = { checkPerfMonitor };
