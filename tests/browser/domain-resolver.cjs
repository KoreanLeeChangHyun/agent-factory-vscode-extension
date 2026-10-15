const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Domains-first control center over a multi-domain fixture with earlier performers, and the Resolver row's provider
// default and explicit value in the chat model menu. Screenshots go to DOMAIN_RESOLVER_ARTIFACT_DIR when set.
const artifact = process.env.DOMAIN_RESOLVER_ARTIFACT_DIR;
const shot = async (target, name) => { if (artifact) { fs.mkdirSync(artifact, { recursive: true }); await target.screenshot({ path: path.join(artifact, name + '.png') }); } };

function fixture() {
  const run = (agentId, status, at, taskId) => ({ agentId, runId: 'run-' + agentId, status, updatedAt: at, workflowId: 'wf', taskId, sessionId: 'session-' + agentId, attempt: 1, role: 'work' });
  const worker = (agentId, domainId, name, extra = {}) => ({ agentId, role: 'work', workProfile: 'workLight', provider: 'codex', model: 'gpt-6-luna', domain: { domainId, name }, availability: 'idle',
    currentTasks: [], queuedTasks: [], failedTasks: [], attention: [], holds: [], runCount: 2, taskCounts: {}, problems: [], ...extra });
  const areas = [['docs', '문서 관리'], ['tools', '외부 도구 연동'], ['flow', '작업 조율'], ['tests', '테스트 도구'], ['runtime', '플러그인 런타임'], ['ui', '확장 UI']];
  const workers = [];
  areas.forEach(([id, name], index) => {
    workers.push(worker(id + '-hire', id, name, { latestRun: run(id + '-hire', 'completed', '2026-10-12T1' + index + ':00:00Z', 't-' + id + '-1') }));
    workers.push(worker(id + '-again', id, name, { latestRun: run(id + '-again', 'completed', '2026-10-13T0' + index + ':00:00Z', 't-' + id + '-2') }));
  });
  workers.push(worker('docs-now', 'docs', '문서 관리', { availability: 'busy', currentTasks: [{ workflowId: 'wf', taskId: 't-docs-3', title: '지정된 오류 기록 파일 정리', state: 'current' }], latestRun: run('docs-now', 'running', '2026-10-13T12:00:00Z', 't-docs-3') }));
  workers.push(worker('flow-wait', 'flow', '작업 조율', { availability: 'waiting-human', currentTasks: [{ workflowId: 'wf', taskId: 't-flow-3', title: '취소 정책 선택', state: 'waiting-human' }], latestRun: run('flow-wait', 'needs-human-decision', '2026-10-13T11:00:00Z', 't-flow-3') }));
  const tasks = areas.flatMap(([id, name]) => [1, 2].map(n => ({ id: 't-' + id + '-' + n, title: name + ' 시험 ' + n, runs: [] })));
  tasks.push({ id: 't-docs-3', title: '지정된 오류 기록 파일 정리', runs: [] }, { id: 't-flow-3', title: '취소 정책 선택', runs: [] });
  return { type: 'project.tasks', entries: [{ id: 'wf', title: 'sandbox', tasks, updatedAt: '2026-10-13T12:00:00Z' }],
    domains: { revision: 1, domains: areas.map(([id, name]) => ({ id, name })).concat([{ id: 'deploy', name: '배포' }]), assignments: {} },
    team: { status: 'ok', workers, domains: [], unplaced: [] } };
}

async function checkDomainCenter(page) {
  const post = data => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 800, height: 1000 });
  assert.equal(await page.locator('#domain-center-view').getAttribute('aria-selected'), 'true', 'Domains is the first view');
  assert.match(await page.locator('#domain-center').innerText(), /도메인 상태를 불러오는 중입니다/);
  await post(fixture());
  // Search, status filter and the domain count share the header row with the tabs; the view body holds only rows.
  const tools = page.locator('.maestro-header #domain-center-tools');
  assert.equal(await tools.isVisible(), true, 'the domain toolbar is in the header');
  assert.equal(await page.locator('#domain-center .domain-toolbar, #domain-center .domain-meta').count(), 0, 'nothing of the toolbar remains in the body');
  assert.match(await tools.locator('.domain-meta').innerText(), /도메인 7\/7 · 활동 중 2/);
  const headerBox = await page.locator('.maestro-header').boundingBox(), toolsBox = await tools.boundingBox(), tabsBox = await page.locator('.maestro-views').boundingBox();
  assert.ok(Math.abs((toolsBox.y + toolsBox.height / 2) - (tabsBox.y + tabsBox.height / 2)) <= 4, 'toolbar is vertically centred on the tab row at 800px');
  assert.ok(toolsBox.x >= tabsBox.x + tabsBox.width, 'toolbar follows the tabs in the same row');
  assert.ok(headerBox.height < 60, 'the header stays a single row at 800px');
  await tools.locator('[data-domain-field="search"]').fill('문서');
  assert.equal(await page.locator('#domain-center .domain-row').count(), 1, 'header search filters the body rows');
  assert.match(await tools.locator('.domain-meta').innerText(), /도메인 1\/7/);
  await tools.locator('[data-domain-field="search"]').fill('');
  const rows = page.locator('#domain-center .domain-row');
  assert.equal(await rows.count(), 7, 'one row per domain, not per performer');
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(n => n.dataset.status)), ['decision', 'running', 'done', 'done', 'done', 'done', 'unhired']);
  const docs = page.locator('#domain-center .domain-row-button[data-domain-id="docs"]');
  assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'no detail until a row is clicked');
  const fullWidth = (await page.locator('#domain-center .domain-list').boundingBox()).width;
  assert.match(await docs.innerText(), /수행자: docs-now/);
  assert.match(await docs.innerText(), /현재 작업: 지정된 오류 기록 파일 정리/);
  assert.doesNotMatch(await docs.innerText(), /docs-hire|docs-again/);
  await docs.click();
  const detail = page.locator('#domain-center .domain-detail');
  assert.match(await detail.innerText(), /이전 수행자 2/);
  await detail.locator('summary', { hasText: '이전 수행자' }).click();
  assert.match(await detail.innerText(), /docs-hire/);
  assert.ok((await page.locator('#domain-center .domain-list').boundingBox()).width < fullWidth, 'the list narrows to make room for the detail');
  await shot(page, 'domain-center-after-800');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'the close button removes the detail');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.domainId), 'docs', 'focus returns to the row');
  assert.equal((await page.locator('#domain-center .domain-list').boundingBox()).width, fullWidth, 'the list is full width again');
  await docs.click(); assert.equal(await page.locator('#domain-center .domain-detail').count(), 1);
  await docs.click(); assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'a second click on the open row closes it');
  await docs.click(); await detail.locator('h3').press('Escape');
  assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'Escape closes the detail');
  await docs.click();
  await page.setViewportSize({ width: 360, height: 760 });
  assert.equal(await page.locator('#domain-center .domain-list').isVisible(), false, 'narrow: the detail replaces the list');
  await shot(page, 'domain-center-after-360-detail');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.domainId), 'docs');
  assert.ok(await page.locator('#domain-center').evaluate(n => n.scrollWidth - n.clientWidth) <= 1);
  await shot(page, 'domain-center-after-360-list');
  // The Workers tab still shows the existing per-performer view (the "before" layout), unchanged.
  await page.setViewportSize({ width: 800, height: 1000 });
  await page.locator('#maestro-workers-view').click();
  assert.equal(await page.locator('#domain-center').isHidden(), true);
  assert.equal(await page.locator('#maestro-workspace').isVisible(), true);
  await shot(page, 'domain-center-before-workers-800');
  await page.locator('#maestro-workers-view').press('ArrowLeft');
  assert.equal(await page.locator('#domain-center-view').getAttribute('aria-selected'), 'true');
}

async function checkResolverMenu(page) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = async value => { await page.evaluate(value => window.postMessage(value, '*'), value); await page.evaluate(() => new Promise(requestAnimationFrame)); };
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct'] };
  await emit({ type: 'host.initialize', panelId: 'resolver', role: 'main', title: 'Main', model: 'gpt-6-astra', reasoning: 'medium', agentModels: { work: { model: 'gpt-6.1-sol', reasoningEffort: 'high' } }, runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
  await emit({ type: 'models.list', models: ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna', 'claude-fable-5-1', 'claude-opus-5-5'] });
  await emit({ type: 'agent.defaults', settings: { global: {}, project: { main: { model: 'gpt-6-astra' }, work: { model: 'gpt-6.1-sol' } }, projectAvailable: true } });
  await page.locator('#model-button').click();
  // The model menu lists this chat's rows directly.
  const row = page.locator('#model-menu .agent-model-row[data-agent-role="resolver"]');
  assert.equal(await row.count(), 1, 'the chat menu has a Resolver row');
  assert.match(await row.locator('button[data-field="model"]').innerText(), /gpt-6-astra/i, 'Codex chat shows the gpt-6-astra default');
  await shot(page.locator('#model-menu'), 'resolver-chat-menu-codex-default');
  await row.locator('button[data-field="model"]').click();
  await row.locator('[data-vendor="anthropic"]').click();
  await row.locator('.model-picker-option[data-value="claude-fable-5-1"]').click();
  const saved = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'composer.settings').at(-1));
  assert.equal(saved?.agentModels?.resolver?.model, 'claude-fable-5-1', 'an explicit Resolver is saved with the chat');
  await page.keyboard.press('Escape');
  await page.locator('#model-button').click();
  assert.match(await page.locator('#model-menu .agent-model-row[data-agent-role="resolver"] button[data-field="model"]').innerText(), /claude-fable-5-1/i, 'reopened: the explicit value is kept');
  await shot(page.locator('#model-menu'), 'resolver-chat-menu-explicit');
}
module.exports = { checkDomainCenter, checkResolverMenu };
