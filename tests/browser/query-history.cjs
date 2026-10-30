const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkQueryHistory(page) {
  const evidence = artifactDirectory('query-history');
  const alignment = [], guides = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  const at = n => new Date(Date.now() - (10 - n) * 60000).toISOString();
  const chat = (chatId, agentId, texts) => ({ chatId, title: '지휘자', sessionRole: 'conductor',
    routes: texts.map((request, index) => ({ messageId: 'q' + index, producer: 'host', revision: 1, observedAt: at(index), request, agentId, status: 'completed' })),
    outputs: texts.map((request, index) => ({ id: chatId + index, producer: 'host', revision: 1, runs: [{ agentId, runId: agentId + index, messageIds: ['q' + index], request, startedAt: at(index), status: 'completed', final: true, taskMode: 'direct', model: 'gpt-6-astra', text: '답변' }] })) });
  const chats = [chat('chat-a', 'main-a', ['제어 화면 표시 확인.', '제어  화면 표시 확인!', '제어 화면을 변경하지 마세요.']), chat('chat-b', 'main-b', ['제어 화면 표시 확인.'])];
  const run = (agentId, runId, index, status, report) => ({ role: 'work', workProfile: agentId === 'worker-a' ? 'work' : 'explore', agentId, runId, parentRunId: 'main-a0', startedAt: at(index), status,
    model: agentId === 'worker-a' ? 'claude-opus-5-5' : 'gpt-6-sol', ...(report ? { result: { availability: 'recorded', summary: report } } : {}) });
  const entries = [{ id: 'wf', mainAgentId: 'main-a', status: 'active', tasks: [
    { id: 'ui', title: '질의별 실행 이력 표시', workStatus: 'running', runs: [run('worker-a', 'first', 1, 'completed', '첫 구현 보고'), run('worker-a', 'revision', 3, 'running')] },
    { id: 'research', title: '표시할 정보 확인', workStatus: 'completed', runs: [run('worker-b', 'research', 2, 'completed', '조사 보고')] }
  ] }];
  await emit({ type: 'control.center.project', view: 'flow' });
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [] } });
  const graph = page.locator('.flow-graph'), group = graph.locator('[data-kind="query-group"]');
  async function checkTreeGuides(label) {
    const metrics = await graph.locator('.work-session').evaluateAll(rows => rows.map(row => {
      const box = row.getBoundingClientRect(), scale = box.height / row.offsetHeight;
      const line = style => ({ x: box.left + parseFloat(style.left) * scale, start: box.top + parseFloat(style.top) * scale,
        end: box.top + (parseFloat(style.top) + parseFloat(style.height)) * scale });
      return { key: row.dataset.treeKey, parent: row.dataset.parentKey, level: Number(row.getAttribute('aria-level')),
        top: box.top, bottom: box.bottom, middle: box.top + box.height / 2,
        branch: row.getAttribute('aria-level') === '1' ? null : line(getComputedStyle(row, '::before')),
        ancestors: [...row.querySelectorAll('.work-ancestor-guide')].map(guide => {
          const rect = guide.getBoundingClientRect();
          return { x: rect.left, start: rect.top, end: rect.bottom, decorative: guide.getAttribute('aria-hidden') === 'true', transparent: getComputedStyle(guide).pointerEvents === 'none' };
        }) };
    }));
    guides.push({ label, metrics });
    fs.writeFileSync(path.join(evidence, 'tree-guides.json'), JSON.stringify(guides, null, 2));
    for (const row of metrics) for (const guide of row.ancestors) {
      assert.ok(guide.decorative && guide.transparent, label + ': ancestor lines never intercept navigation or accessibility');
    }
    for (const [index, parent] of metrics.entries()) {
      const children = metrics.filter(row => row.parent === parent.key);
      if (!children.length) continue;
      const first = children[0], last = children.at(-1);
      const next = metrics.findIndex((row, i) => i > index && row.level <= parent.level);
      const descendants = metrics.slice(index + 1, next < 0 ? metrics.length : next);
      const segments = descendants.flatMap(row => [row.branch, ...row.ancestors]).filter(line => line && Math.abs(line.x - first.branch.x) < 0.5).sort((a, b) => a.start - b.start);
      let end = first.top;
      for (const segment of segments) {
        assert.ok(segment.start <= end + 0.5, label + ': parent guide remains continuous through expanded descendants at level ' + parent.level);
        assert.ok(segment.end <= last.middle + 0.5, label + ': parent guide stops at its last child, before that child’s descendants');
        end = Math.max(end, segment.end);
      }
      assert.ok(Math.abs(end - last.middle) < 0.5, label + ': last child branch ends at its row midpoint');
    }
  }
  async function checkFieldAlignment(label) {
    const metrics = await graph.locator('[data-kind="query-group"], [data-kind="request"], [data-kind="performer"], [data-kind="verification"], [data-kind="attempt"]').evaluateAll(rows => rows.map(row => {
      const rect = el => { const box = el.getBoundingClientRect(); return { left: box.left, right: box.right, width: box.width }; };
      const fields = [...row.querySelectorAll('.work-session-head > .work-query-performers, .work-session-head > .work-query-doc')];
      const text = row.querySelector('.work-query-text'), summary = row.querySelector('.work-group-summary');
      return { kind: row.dataset.kind, level: row.getAttribute('aria-level'), fields: fields.map(rect), row: rect(row), text: text && rect(text), summary: summary && rect(summary) };
    }));
    alignment.push({ label, metrics });
    fs.writeFileSync(path.join(evidence, 'field-alignment.json'), JSON.stringify(alignment, null, 2));
    for (const row of metrics) {
      assert.equal(row.fields.length, 3, label + ': ' + row.kind + ' reserves performer, request and report columns');
      for (const [index, field] of row.fields.entries()) {
        assert.ok(Math.abs(field.left - metrics[0].fields[index].left) <= 0.5, label + ': ' + row.kind + ' field ' + index + ' starts on the common boundary');
        assert.ok(Math.abs(field.right - metrics[0].fields[index].right) <= 0.5, label + ': ' + row.kind + ' field ' + index + ' has the common width');
        assert.ok(field.right <= row.row.right + 0.5, label + ': document columns stay within the row');
      }
      assert.ok(row.text && row.text.right <= row.fields[0].left + 0.5, label + ': content stays before the performer column');
      if (row.summary) assert.ok(row.summary.right <= row.text.right + 0.5, label + ': group summary remains in the content column');
    }
  }
  assert.equal(await group.count(), 1, 'Only prose variants in the same conductor/chat form a display group');
  assert.match(await group.textContent(), /유사 질의 2/);
  assert.match(await group.textContent(), /수행 중 1/);
  assert.equal(await graph.locator('[data-kind="request"]').count(), 2, 'Another conductor and a changed constraint stay separate');
  await checkFieldAlignment('collapsed-1400');
  await checkTreeGuides('collapsed-1400');
  await page.screenshot({ path: path.join(evidence, 'queries-grouped.png') });
  await group.focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await graph.locator('[data-kind="request"]').count(), 4, 'Every original query remains a separate row when unfolded');
  const query = graph.locator('[data-kind="request"][data-run-id="main-a0"]');
  assert.equal(await query.getAttribute('aria-level'), '3');
  assert.deepEqual(await query.locator('.work-query-doc > button, .work-query-doc > .work-cell-menu > button').allTextContents(), ['요청 3', '보고 2']);
  await query.locator('.work-query-status .work-fold').click();
  const attempts = graph.locator('[data-kind="attempt"]');
  assert.equal(await attempts.count(), 3, 'Earlier reports and follow-up requests are both retained');
  assert.deepEqual(await attempts.evaluateAll(rows => rows.map(row => row.dataset.runId)), ['first', 'revision', 'research']);
  const revision = attempts.filter({ has: page.locator('[data-document="request"][title*="revision"]') });
  assert.equal(await revision.locator('[data-document="result"]').count(), 0, 'A running follow-up never borrows its earlier report');
  await graph.locator('[data-kind="attempt"][data-run-id="first"] [data-document="result"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'team.run.result').at(-1)), { type: 'team.run.result', agentId: 'worker-a', runId: 'first' });
  assert.equal(await page.locator('dialog.work-report-view[open]').count(), 1, 'Historical reports use the existing report viewer');
  await page.keyboard.press('Escape');
  await revision.locator('[data-document="request"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'team.run.open').at(-1)), { type: 'team.run.open', agentId: 'worker-a', runId: 'revision', document: 'request' });
  await page.keyboard.press('Escape');
  await graph.locator('[data-kind="attempt"][data-run-id="first"] .work-query-title').click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'logs.read.request' && message.query?.agentId === 'worker-a' && message.query?.runId === 'first')), 'The run title still opens that exact execution');
  await page.getByRole('button', { name: '접기', exact: true }).click();
  await revision.locator('.work-query-icon').click();
  await revision.getByRole('button', { name: '실행', exact: true }).click();
  assert.ok(await page.evaluate(() => window.sentMessages.some(message => message.type === 'logs.read.request' && message.query?.runId === 'revision')), 'Run actions remain available in the status menu');
  await page.getByRole('button', { name: '접기', exact: true }).click();
  const worker = graph.locator('[data-kind="performer"][data-session-id="worker-a"]');
  await worker.locator('.work-query-icon').click();
  await worker.getByRole('button', { name: '제어', exact: true }).click();
  assert.equal(await page.getByRole('tab', { name: '제어', exact: true }).getAttribute('aria-selected'), 'true', 'Performer controls remain reachable');
  await page.getByRole('button', { name: '접기', exact: true }).click();
  await emit({ type: 'project.tasks', entries, team: { status: 'ok', workers: [] } });
  assert.equal(await attempts.count(), 3, 'Live refresh preserves unfolded query details');
  await checkFieldAlignment('expanded-1400');
  await checkTreeGuides('expanded-1400');
  await worker.locator('.work-fold').click();
  await checkTreeGuides('performer-collapsed');
  await worker.locator('.work-fold').click();
  await checkTreeGuides('performer-reopened');
  await page.screenshot({ path: path.join(evidence, 'query-history-expanded.png') });
  for (const [width, theme, forcedColors, zoom] of [[920, 'dark', 'none', '1'], [360, 'dark', 'none', '1'], [808, 'light', 'none', '1'], [1000, 'dark', 'active', '2']]) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ forcedColors, reducedMotion: 'reduce' });
    await page.evaluate(({ theme, zoom }) => {
      document.body.className = 'vscode-' + theme;
      const root = document.documentElement;
      root.dataset.afTheme = 'auto'; root.style.zoom = zoom;
      const colors = theme === 'light'
        ? { 'editor-background': '#fafafa', 'terminal-background': '#fafafa', 'foreground': '#333333', 'editor-foreground': '#333333', 'descriptionForeground': '#616161', 'textLink-foreground': '#005fb8', 'panel-border': '#cccccc' }
        : { 'editor-background': '#181818', 'terminal-background': '#181818', 'foreground': '#cccccc', 'editor-foreground': '#cccccc', 'descriptionForeground': '#999999', 'textLink-foreground': '#4daafc', 'panel-border': '#454545' };
      for (const [key, color] of Object.entries(colors)) root.style.setProperty('--vscode-' + key, color);
    }, { theme, zoom });
    assert.equal(await group.locator('.work-group-states').isVisible(), true, 'A narrow folded group still exposes outstanding statuses');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'Query history fits the viewport, including enlarged text');
    assert.ok(await attempts.evaluateAll(rows => rows.every(row => row.querySelector('[data-document="request"]').getBoundingClientRect().width > 20)));
    await checkFieldAlignment(`expanded-${width}-${theme}-${zoom}`);
    await checkTreeGuides(`expanded-${width}-${theme}-${zoom}`);
    await page.screenshot({ path: path.join(evidence, `query-history-${width}-${theme}-${zoom}.png`) });
  }
  await page.emulateMedia({ forcedColors: 'none' });
  await page.evaluate(() => { document.documentElement.style.zoom = ''; });
  await page.setViewportSize({ width: 1400, height: 900 });
  await group.locator('.work-fold').click();
  await checkTreeGuides('group-collapsed');
  await group.focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await attempts.count(), 3, 'Reopening the group restores each query’s own expanded state');
  await checkTreeGuides('group-reopened');
  const search = page.locator('.flow-search input');
  await search.fill('표시 확인');
  await page.waitForFunction(() => !document.querySelector('[data-kind="request"][data-run-id="main-a2"]'));
  assert.equal(await group.getAttribute('data-last-sibling'), '', 'Filtering the last query makes its earlier group the last sibling');
  await checkTreeGuides('last-sibling-filtered');
  await search.fill('');
  await page.waitForFunction(() => document.querySelector('[data-kind="request"][data-run-id="main-a2"]'));
  assert.equal(await group.getAttribute('data-last-sibling'), null, 'Restoring the query makes the ancestor guide continue again');
  await checkTreeGuides('last-sibling-restored');
  await query.locator('.work-query-title').click();
  assert.equal((await page.evaluate(() => window.sentMessages.filter(message => message.type === 'requests.reveal').at(-1))).messageId, 'q0');
}

module.exports = { checkQueryHistory };
