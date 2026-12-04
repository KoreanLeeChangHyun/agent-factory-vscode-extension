const { openControlView } = require('./control-view.cjs');
const assert = require('node:assert/strict');
exports.checkControlLogs = async function (page) {
  // The log toolbar lives in the shared header; work-detail owns a separate log reader.
  // The logs are the dashboard's last tab; the dashboard's refresh button reads them again.
  const view = page.locator('#dashboard-panel-logs, #control-tools > .logs-toolbar:has([data-log-field="request"])');
  const emit = message => page.evaluate(message => new Promise(resolve => { window.postMessage(message, '*'); requestAnimationFrame(() => requestAnimationFrame(resolve)); }), message);
  const latest = type => page.evaluate(type => window.sentMessages.filter(item => item.type === type).at(-1), type);
  for (const lang of ['en', 'ko']) {
    await page.goto(new URL('/center?lang=' + lang, page.url()).href);
    await openControlView(page, 'logs');
    for (const width of [320, 465, 1000]) {
      await page.setViewportSize({ width, height: 556 });
      const field = view.locator('[data-log-field="request"]');
      if (process.env.AF_LOGS_PLACEHOLDER_SCREENSHOT) await field.locator('..').screenshot({ path: process.env.AF_LOGS_PLACEHOLDER_SCREENSHOT + '-' + lang + '-' + width + '.png' });
      const layout = await field.evaluate(input => {
        const style = getComputedStyle(input), canvas = document.createElement('canvas'), context = canvas.getContext('2d');
        context.font = style.font;
        return { textWidth: context.measureText(input.placeholder).width, available: input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), left: input.getBoundingClientRect().left, right: input.getBoundingClientRect().right };
      });
      assert.ok(layout.textWidth <= layout.available, lang + ' request placeholder must be fully readable at ' + width + 'px: ' + JSON.stringify(layout));
      assert.ok(layout.left >= 0 && layout.right <= width, 'Request field stays inside the viewport');
    }
  }
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await openControlView(page, 'logs');
  assert.equal(await page.locator('#dashboard-panel-logs').isVisible(), true);
  assert.equal(await page.locator('#domain-center').isVisible(), false);
  let request = await latest('logs.runs.request');
  await emit({ type: 'logs.runs', requestId: request.requestId, runs: [
    { agentId: 'worker-a', runId: 'run-a', role: 'work', at: '2026-10-15T10:00:00Z', workflowId: 'flow-a', taskId: 'task-a', title: '상세 로그 구현' },
    { agentId: 'main-a', runId: 'run-main', role: 'main', at: '2026-10-15T09:00:00Z' }
  ], issues: [] });
  request = await latest('logs.read.request');
  // An empty request field reads every run's logs; the header has one request ID field.
  assert.equal(request.query.request, undefined); assert.equal(request.query.runId, undefined);
  assert.equal(await view.locator('[data-log-field="request"]').inputValue(), '');
  assert.equal(await view.getByRole('button', { name: 'AI에게 설명 요청' }).count(), 0, 'asking the conductor needs no button');
  assert.equal(await view.locator('select[data-log-field], [data-log-field="raw"], .logs-more').count(), 0, 'no run selects or filter popover');
  const row = (id, body = '{"tool":"read","output":"<img src=x onerror=alert(1)>"}') => ({ id, agentId: 'worker-a', runId: 'run-a', source: 'trace.jsonl', line: 1, at: '2026-10-15T10:01:00Z', event: 'tool.completed', severity: 'INFO', body });
  const response = { type: 'logs.page', requestId: request.requestId, total: 101, next: 100, rows: [row('row-1')], issues: [{ agentId: 'worker-a', runId: 'run-a', source: 'provider.jsonl', status: 'missing' }, { source: 'receipt.json', status: 'error', error: 'invalid record' }] };
  await emit(response);
  assert.equal(await view.locator('.logs-row').count(), 1);
  await view.locator('.logs-row summary').focus(); await page.keyboard.press('Enter');
  assert.match(await view.locator('.logs-row pre').innerText(), /<img/);
  // A JSON record reads as one key per line; nested groups fold.
  assert.deepEqual(await view.locator('.logs-row .logs-json > .logs-json-line .logs-json-key').allInnerTexts(), ['tool', 'output']);
  assert.equal(await view.locator('.logs-row img').count(), 0);
  await view.locator('.logs-issues summary').click();
  assert.match(await view.locator('.logs-issues').innerText(), /미기록/);
  assert.match(await view.locator('.logs-issues').innerText(), /조회 실패/);
  await view.getByRole('button', { name: '다음', exact: true }).click();
  request = await latest('logs.read.request'); assert.equal(request.query.offset, 100);
  await emit({ ...response, requestId: request.requestId, rows: [row('row-101')], next: undefined });
  assert.equal(await view.getByRole('button', { name: '다음', exact: true }).isDisabled(), true);
  // Typing a request ID (message reference or run ID) reads that request and the runs it started.
  await view.locator('[data-log-field="request"]').fill('9bfb2b5f-284a-4400-ae9f-b6f03429fb86');
  await page.waitForFunction(() => window.sentMessages.filter(item => item.type === 'logs.read.request').at(-1)?.query.request === '9bfb2b5f-284a-4400-ae9f-b6f03429fb86');
  const searchRequest = await latest('logs.read.request'); assert.equal(searchRequest.query.offset, 0);
  await emit({ ...response, requestId: request.requestId, rows: [row('stale')] });
  assert.equal(await view.locator('.logs-row').count(), 0, 'Stale page must not render under a newer filter');
  await emit({ type: 'logs.page', requestId: searchRequest.requestId, rows: [], total: 0, issues: [] });
  assert.match(await view.locator('.logs-status').innerText(), /조건에 맞는 기록이 없습니다/);
  await emit({ type: 'control.logs.selection', selection: { agentId: 'main-a', runId: 'run-exact-old' } });
  request = await latest('logs.read.request');
  assert.equal(request.query.runId, 'run-exact-old'); assert.equal(request.query.request, undefined);
  await emit({ type: 'logs.page', requestId: request.requestId, error: 'permission denied' });
  assert.match(await view.locator('.logs-status').innerText(), /조회 실패.*permission denied/);
  assert.equal(await view.locator('[data-log-field="request"]').inputValue(), 'run-exact-old', 'navigation shows the run it opened');
  await page.locator('.dashboard-refresh').click();
  request = await latest('logs.read.request');
  await emit({ ...response, requestId: request.requestId, rows: [{ ...row('row-current', '전달 명령서와 도구 실행 결과 원문입니다.\n' + '기록 내용 '.repeat(100)), agentId: 'main-a', runId: 'run-exact-old' }], issues: [] });
  const before = request.requestId;
  const catalogReads = () => page.evaluate(() => window.sentMessages.filter(item => item.type === 'logs.runs.request').length);
  const catalogsBeforePoll = await catalogReads();
  await page.waitForFunction(before => window.sentMessages.filter(item => item.type === 'logs.read.request').at(-1)?.requestId > before, before, { timeout: 10000 });
  // The poll follows the page only; the run catalogue is not read again on every tick (helper screens L19).
  assert.equal(await catalogReads(), catalogsBeforePoll, 'The 5 s poll reads the page, not the run catalogue');
  request = await latest('logs.read.request');
  await emit({ ...response, requestId: request.requestId, rows: [{ ...row('row-current', '전달 명령서와 도구 실행 결과 원문입니다.\n' + '기록 내용 '.repeat(100)), agentId: 'main-a', runId: 'run-exact-old' }], issues: [] });
  await view.locator('.logs-row summary').click();
  const step = (id, line, fields) => ({ id, agentId: 'main-a', runId: 'run-exact-old', role: 'main', source: 'events.jsonl', line, at: `2026-10-15T10:01:0${line}Z`, timeKind: 'recorded', event: 'item.completed', severity: 'INFO', body: JSON.stringify({ type: 'item.completed', line }), ...fields });
  const steps = [
    step('s-1', 1, { source: 'request.md', event: 'request.md', kind: 'request', summary: '로그 화면 구성을 적용해 주세요.' }),
    step('s-2', 2, { kind: 'tool', summary: 'git status --short', durationMs: 1250 }),
    step('s-3', 3, { kind: 'error', severity: 'ERROR', summary: 'npm test · exit 1' }),
    step('s-4', 4, { event: 'token.usage', kind: 'usage', tokens: { input: 29275, output: 133, context: 29408, window: 475000 } }),
    step('s-5', 5, { kind: 'message', summary: '물은 표준 대기압에서 섭씨 약 100도에 끓습니다.' })
  ];
  request = await latest('logs.read.request');
  await emit({ type: 'logs.page', requestId: request.requestId, rows: steps, total: steps.length, issues: [] });
  assert.deepEqual(await view.locator('.logs-kind').allInnerTexts(), ['요청', '도구', '오류', '사용량', '응답']);
  assert.match(await view.locator('.logs-row').nth(1).locator('.logs-duration').innerText(), /1\.3 s/);
  assert.match(await view.locator('.logs-row').nth(3).locator('.logs-summary').innerText(), /입력 29,275 · 출력 133 · 컨텍스트 29,408 \/ 475,000/);
  assert.equal(await view.locator('.logs-row').nth(2).locator('.logs-severity').innerText(), 'ERROR');
  assert.equal(await view.locator('.logs-row').nth(0).locator('.logs-severity').count(), 0, 'Ordinary severities are not repeated on every row');
  request = await latest('logs.read.request');
  await emit({ type: 'logs.page', requestId: request.requestId, rows: steps, total: steps.length, issues: [] });
  assert.equal(await view.getByRole('button', { name: 'AI용 JSONL 복사', exact: true }).count(), 0);
  // A helper's run reads as its profile, the actor column never runs into the next one, and a step recorded at the run's
  // start shows no "0 ms" (helper screens L6, L18).
  const helperRow = (id, line, fields) => ({ ...step(id, line, fields), agentId: 'helper-x', runId: 'run-helper', role: 'work', profile: 'explore' });
  request = await latest('logs.read.request');
  await emit({ type: 'logs.page', requestId: request.requestId, total: 2, issues: [], rows: [
    helperRow('h-1', 1, { source: 'request.md', event: 'request.md', kind: 'request', summary: '보조자 화면 UI 코드 전수 분석', at: '2026-10-15T10:01:01Z' }),
    helperRow('h-2', 2, { kind: 'tool', summary: 'git status --short', at: '2026-10-15T10:01:01Z' })] });
  assert.match(await view.locator('.logs-run-head').first().innerText(), /보조자 · 탐색/);
  assert.deepEqual(await view.locator('.logs-role').allInnerTexts(), ['보조자 · 탐색', '보조자 · 탐색']);
  assert.deepEqual(await view.locator('.logs-duration').allInnerTexts(), ['', ''], 'Steps recorded at the same moment show no 0 ms');
  for (const width of [1000, 465]) {
    await page.setViewportSize({ width, height: 900 });
    const overlap = await view.locator('.logs-row summary').first().evaluate(summary => {
      const role = summary.querySelector('.logs-role'), next = summary.querySelector('.logs-summary');
      return role.offsetParent && getComputedStyle(role).display !== 'none' ? role.getBoundingClientRect().left + role.scrollWidth > next.getBoundingClientRect().left + 1 && role.scrollWidth > role.clientWidth + 1 ? 'clipped' : role.getBoundingClientRect().right > next.getBoundingClientRect().left + 1 ? 'overlap' : 'ok' : 'hidden';
    });
    assert.ok(['ok', 'clipped', 'hidden'].includes(overlap), 'The actor column stays inside its column at ' + width + 'px: ' + overlap);
  }
  await page.setViewportSize({ width: 1000, height: 556 });
  const refresh = page.locator('.dashboard-refresh');
  assert.equal(await refresh.innerText(), '');
  assert.equal(await refresh.locator('svg').count(), 1);
  const previousRequest = (await latest('logs.read.request')).requestId;
  await refresh.click();
  assert.ok((await latest('logs.read.request')).requestId > previousRequest, 'the refresh icon still reads logs');
  assert.equal((await latest('logs.read.request')).query.all, undefined);
  for (const width of [360, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.locator('#dashboard-panel-logs').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, 'Log controls and source body fit narrow windows');
  }
  if (process.env.AF_LOGS_SCREENSHOT) await page.locator('#maestro-center').screenshot({ path: process.env.AF_LOGS_SCREENSHOT });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('#dashboard-panel-logs').isVisible(), true, 'Reload restores the log tab');
  request = await latest('logs.runs.request');
  await emit({ type: 'logs.runs', requestId: request.requestId, runs: [{ agentId: 'worker-new', runId: 'run-new', at: '2026-10-16T10:00:00Z' }], issues: [] });
  request = await latest('logs.read.request');
  assert.equal(request.query.agentId, 'main-a'); assert.equal(request.query.runId, 'run-exact-old', 'Reload never replaces the chosen historical run with a newer run');
  await openControlView(page, 'performers');
  assert.equal(await page.locator('#dashboard-panel-logs').isVisible(), false);
  assert.equal(await page.locator('#control-flow').isVisible(), true, 'The legacy performers route opens the unified work screen');
  console.log('Control logs: run binding, filters, pagination, raw text, stale responses, live refresh, navigation and narrow layout passed');
};
