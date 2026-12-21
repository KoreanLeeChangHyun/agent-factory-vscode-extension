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
  // Startup frames of a busy machine may be pending when the probe runs; their batch can leave on its own two-second
  // timer before the probe's (2026-12-21). The probe's burst is the report that names the probe. A report longer than
  // the host's detail limit arrives as json-fragment parts, joined here as the host log reader joins them.
  const reports = () => page.evaluate(() => {
    const whole = [], parts = new Map();
    for (const message of window.sentMessages) {
      if (message.type !== 'client.log' || message.event !== 'ui.performance.slow') continue;
      let value; try { value = JSON.parse(message.detail); } catch { continue; }
      if (value.format !== 'json-fragment') { whole.push({ message, detail: message.detail }); continue; }
      const list = parts.get(value.id) || []; list[value.part] = value.fragment; parts.set(value.id, list);
      if (list.filter(part => part !== undefined).length === value.total) whole.push({ message, detail: list.join('') });
    }
    return whole.filter(report => report.detail.includes('perf-monitor-probe'));
  });
  // The monitor flushes a batch two seconds after its first record and never postpones it for a continuing stream, so on
  // a busy machine the probe's input and frame can land in two consecutive reports. Each entry is reported once.
  const probe = entry => entry.target?.startsWith('button#perf-monitor-probe')
    || entry.scripts?.some(script => script.fn === 'blockForProbe' || script.invoker.includes('perf-monitor-probe'));
  const longFrames = entries => entries.filter(entry => (entry.kind === 'frame' || entry.kind === 'task') && entry.ms >= 300);
  let logs = [], entries = [];
  for (const end = Date.now() + 10000; Date.now() < end; await page.waitForTimeout(100)) {
    logs = await reports();
    entries = logs.flatMap(report => JSON.parse(report.detail).entries);
    const frames = longFrames(entries);
    // Long-animation-frame reports name their scripts; the longtask fallback has none to attribute.
    if (entries.some(entry => entry.kind === 'input' && probe(entry)) && (frames.some(entry => entry.kind === 'frame' && probe(entry)) || frames.some(entry => entry.kind === 'task'))) break;
  }
  assert.ok(logs.length >= 1 && logs.length <= 2, 'One burst is sent in at most its batch and the next: ' + logs.length);
  for (const report of logs) {
    assert.equal(report.message.level, 'warn');
    assert.ok(report.message.detail.length <= 4000, 'The detail fits the host log without truncation');
    assert.match(JSON.parse(report.detail).screen, /^chat:/);
  }
  const keys = entries.map(entry => JSON.stringify([entry.kind, entry.at, entry.ms, entry.event]));
  assert.equal(new Set(keys).size, keys.length, 'No entry is reported twice');
  const frames = longFrames(entries);
  assert.ok(frames.length, 'The stalled frame is reported: ' + JSON.stringify(entries));
  if (frames.some(entry => entry.kind === 'frame')) assert.ok(frames.some(entry => entry.kind === 'frame' && probe(entry)), 'The blocking script is attributed: ' + JSON.stringify(entries));
  const input = entries.find(entry => entry.kind === 'input' && probe(entry));
  assert.ok(input && input.ms >= 200, 'The slow click is reported');
  console.log('Performance monitor reported: ' + logs.map(report => report.detail).join(' | '));
}

module.exports = { checkPerfMonitor };
