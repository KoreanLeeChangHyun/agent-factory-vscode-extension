const assert = require('node:assert/strict');
exports.checkControlLogs = async function (page) {
  const view = page.locator('#control-logs');
  const emit = message => page.evaluate(message => new Promise(resolve => { window.postMessage(message, '*'); requestAnimationFrame(() => requestAnimationFrame(resolve)); }), message);
  const latest = type => page.evaluate(type => window.sentMessages.filter(item => item.type === type).at(-1), type);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.locator('#control-logs-view').click();
  assert.equal(await page.locator('#control-logs').isVisible(), true);
  assert.equal(await page.locator('#domain-center').isVisible(), false);
  let request = await latest('logs.runs.request');
  await emit({ type: 'logs.runs', requestId: request.requestId, runs: [
    { agentId: 'worker-a', runId: 'run-a', role: 'work', at: '2026-10-15T10:00:00Z', workflowId: 'flow-a', taskId: 'task-a', title: '상세 로그 구현' },
    { agentId: 'main-a', runId: 'run-main', role: 'main', at: '2026-10-15T09:00:00Z' }
  ], issues: [] });
  request = await latest('logs.read.request');
  assert.equal(request.query.runId, 'run-a');
  const row = (id, body = '{"tool":"read","output":"<img src=x onerror=alert(1)>"}') => ({ id, agentId: 'worker-a', runId: 'run-a', source: 'trace.jsonl', line: 1, at: '2026-10-15T10:01:00Z', event: 'tool.completed', severity: 'INFO', body });
  const response = { type: 'logs.page', requestId: request.requestId, total: 101, next: 100, rows: [row('row-1')], issues: [{ agentId: 'worker-a', runId: 'run-a', source: 'provider.jsonl', status: 'missing' }, { source: 'receipt.json', status: 'error', error: 'invalid record' }] };
  await emit(response);
  assert.equal(await page.locator('.logs-row').count(), 1);
  await page.locator('.logs-row summary').focus(); await page.keyboard.press('Enter');
  assert.match(await page.locator('.logs-row pre').innerText(), /<img/);
  assert.equal(await page.locator('.logs-row img').count(), 0);
  await page.locator('.logs-issues summary').click();
  assert.match(await view.locator('.logs-issues').innerText(), /미기록/);
  assert.match(await view.locator('.logs-issues').innerText(), /조회 실패/);
  await page.getByRole('button', { name: '다음', exact: true }).click();
  request = await latest('logs.read.request'); assert.equal(request.query.offset, 100);
  await emit({ ...response, requestId: request.requestId, rows: [row('row-101')], next: undefined });
  assert.equal(await page.getByRole('button', { name: '다음', exact: true }).isDisabled(), true);
  await page.locator('[data-log-field="search"]').fill('exact input');
  await page.waitForFunction(() => window.sentMessages.filter(item => item.type === 'logs.read.request').at(-1)?.query.search === 'exact input');
  const searchRequest = await latest('logs.read.request'); assert.equal(searchRequest.query.offset, 0);
  await emit({ ...response, requestId: request.requestId, rows: [row('stale')] });
  assert.equal(await page.locator('.logs-row').count(), 0, 'Stale page must not render under a newer filter');
  await emit({ type: 'logs.page', requestId: searchRequest.requestId, rows: [], total: 0, issues: [] });
  assert.match(await view.locator('.logs-status').innerText(), /조건에 맞는 기록이 없습니다/);
  await emit({ type: 'control.logs.selection', selection: { agentId: 'main-a', runId: 'run-exact-old' } });
  request = await latest('logs.read.request');
  assert.equal(request.query.runId, 'run-exact-old'); assert.equal(request.query.search, undefined);
  await emit({ type: 'logs.page', requestId: request.requestId, error: 'permission denied' });
  assert.match(await view.locator('.logs-status').innerText(), /조회 실패.*permission denied/);
  assert.equal(await page.locator('[data-log-field="run"]').inputValue(), 'main-a/run-exact-old');
  await page.getByRole('button', { name: '로그 새로고침', exact: true }).click();
  request = await latest('logs.read.request');
  await emit({ ...response, requestId: request.requestId, rows: [{ ...row('row-current', '전달 명령서와 도구 실행 결과 원문입니다.\n' + '기록 내용 '.repeat(100)), agentId: 'main-a', runId: 'run-exact-old' }], issues: [] });
  const before = request.requestId;
  await page.waitForFunction(before => window.sentMessages.filter(item => item.type === 'logs.read.request').at(-1)?.requestId > before, before, { timeout: 10000 });
  request = await latest('logs.read.request');
  await emit({ ...response, requestId: request.requestId, rows: [{ ...row('row-current', '전달 명령서와 도구 실행 결과 원문입니다.\n' + '기록 내용 '.repeat(100)), agentId: 'main-a', runId: 'run-exact-old' }], issues: [] });
  await page.locator('.logs-row summary').click();
  for (const width of [360, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.locator('#control-logs').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'Log controls and source body fit narrow windows');
  }
  if (process.env.AF_LOGS_SCREENSHOT) await page.locator('#maestro-center').screenshot({ path: process.env.AF_LOGS_SCREENSHOT });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('#control-logs').isVisible(), true, 'Reload restores the log tab');
  request = await latest('logs.runs.request');
  await emit({ type: 'logs.runs', requestId: request.requestId, runs: [{ agentId: 'worker-new', runId: 'run-new', at: '2026-10-16T10:00:00Z' }], issues: [] });
  request = await latest('logs.read.request');
  assert.equal(request.query.agentId, 'main-a'); assert.equal(request.query.runId, 'run-exact-old', 'Reload never replaces the chosen historical run with a newer run');
  await page.locator('#domain-center-view').click();
  assert.equal(await page.locator('#control-logs').isVisible(), false);
  assert.equal(await page.locator('#domain-center').isVisible(), true);
  console.log('Control logs: run binding, filters, pagination, raw text, stale responses, live refresh, navigation and narrow layout passed');
};
