const assert = require('node:assert/strict');
exports.checkControlUsage = async function (page) {
  const emit = message => page.evaluate(message => new Promise(resolve => { window.postMessage(message, '*'); requestAnimationFrame(() => requestAnimationFrame(resolve)); }), message);
  const latest = type => page.evaluate(type => window.sentMessages.filter(item => item.type === type).at(-1), type);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.locator('#control-usage-view').click();
  assert.equal(await page.locator('#control-usage').isVisible(), true);
  assert.equal(await page.locator('#domain-center').isVisible(), false);
  let request = await latest('usage.request');
  const counters = { inputTokens: 300, cachedInputTokens: 40, outputTokens: 20, reasoningOutputTokens: null };
  const runs = [{ agentId: 'work-a', runId: 'run-old', role: 'work', status: 'failed', at: '2026-10-15T10:00:00Z', title: '<img src=x onerror=alert(1)>', workflowId: 'flow-a', taskId: 'task-a', measurement: {
    provider: 'codex', model: 'test-model', promptVersions: ['hash-one'], tokens: counters,
    partial: { inputTokens: false, cachedInputTokens: false, outputTokens: false, reasoningOutputTokens: true }, retries: 1,
    attempts: [1, 2].map(attempt => ({ attempt, model: 'test-model', promptVersion: 'hash-one', tokens: { ...counters, inputTokens: 150 }, metrics: { fixedUtf8Bytes: 1000, dynamicUtf8Bytes: 500, toolCalls: 2, providerTurns: 1, toolOutputUtf8Bytes: 700, inferenceCalls: null } }))
  } }, { agentId: 'main-a', runId: 'run-legacy', role: 'main', status: 'completed', at: '2026-10-16T10:00:00Z' }];
  const response = { type: 'usage.report', requestId: request.requestId, runs, issues: [] };
  await emit(response);
  const total = page.locator('.usage-body > .usage-table-wrap tbody tr').first();
  assert.match(await total.locator('td').nth(2).innerText(), /^300/);
  assert.match(await total.locator('td').nth(5).innerText(), /미확인/);
  assert.equal(await page.locator('#control-usage img').count(), 0);
  await page.locator('[data-usage-field="group"]').selectOption('task');
  assert.match(await page.locator('.usage-body > .usage-table-wrap').innerText(), /flow-a\/task-a/);
  await page.locator('[data-usage-field="role"]').selectOption('work');
  assert.equal(await page.locator('.usage-body > details').count(), 1);
  await page.locator('.usage-body > details summary').click();
  assert.match(await page.locator('.usage-body > details').innerText(), /시도 2/);
  for (const width of [360, 1100]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.locator('#control-usage').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'Usage tables fit narrow windows through local scrolling');
  }
  const before = request.requestId;
  await page.waitForFunction(before => window.sentMessages.filter(item => item.type === 'usage.request').at(-1)?.requestId > before, before, { timeout: 10000 });
  request = await latest('usage.request');
  await emit({ ...response, requestId: before, runs: [] });
  assert.equal(await page.locator('.usage-body > details').count(), 1, 'Stale response must not clear the current report');
  await emit({ ...response, requestId: request.requestId });
  assert.equal(await page.locator('.usage-body > details[open]').count(), 1);
  await page.locator('.usage-body > details button').click();
  const log = await latest('logs.read.request');
  assert.equal(log.query.agentId, 'work-a'); assert.equal(log.query.runId, 'run-old');
  assert.equal(await page.locator('#control-usage').isVisible(), false);
  await page.locator('#control-usage-view').click();
  request = await latest('usage.request');
  await emit({ ...response, requestId: request.requestId });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('#control-usage').isVisible(), true);
  request = await latest('usage.request');
  await emit({ ...response, requestId: request.requestId });
  assert.equal(await page.locator('[data-usage-field="role"]').inputValue(), 'work');
  assert.equal(await page.locator('[data-usage-field="group"]').inputValue(), 'task');
  await page.locator('#domain-center-view').click();
  assert.equal(await page.locator('#control-usage').isVisible(), false);
  const count = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'usage.request').length);
  await page.waitForTimeout(5200);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'usage.request').length), count, 'Hidden usage view must not poll');
  console.log('Control usage: totals, unknowns, grouping, filters, live refresh, exact logs, saved view and responsive layout passed');
};
