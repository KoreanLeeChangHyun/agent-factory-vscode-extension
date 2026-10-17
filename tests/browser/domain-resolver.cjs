const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Domains-first control center over a multi-domain fixture with earlier performers, and the Resolver row's provider
// default and explicit value in the chat model menu. Screenshots go to DOMAIN_RESOLVER_ARTIFACT_DIR when set.
const artifact = process.env.DOMAIN_RESOLVER_ARTIFACT_DIR;
const shot = async (target, name) => { if (artifact) { fs.mkdirSync(artifact, { recursive: true }); await target.screenshot({ path: path.join(artifact, name + '.png') }); } };

function fixture() {
  const run = (agentId, status, at, taskId) => ({ agentId, runId: 'run-' + agentId, status, updatedAt: at, startedAt: new Date((status === 'running' ? Date.now() : Date.parse(at)) - 125000).toISOString(), ...(status === 'running' ? {} : { finishedAt: at }), workflowId: 'wf', taskId, sessionId: 'session-' + agentId, attempt: 1, role: 'work', request: { availability: 'recorded' }, report: 'present' });
  const worker = (agentId, domainId, name, extra = {}) => ({ agentId, role: 'work', workProfile: 'workLight', provider: 'codex', model: 'gpt-6-luna', domain: { domainId, name }, availability: 'idle',
    currentTasks: [], queuedTasks: [], queued: [], failedTasks: [], failed: [], attention: [], holds: [], runCount: 2, taskCounts: {}, problems: [], ...extra });
  const areas = [['docs', '문서 관리'], ['tools', '외부 도구 연동'], ['flow', '작업 조율'], ['tests', '테스트 도구'], ['runtime', '플러그인 런타임'], ['ui', '확장 UI']];
  const workers = [];
  areas.forEach(([id, name], index) => {
    const workProfile = ['work', 'explore', 'workLight', 'verification', 'work', 'scribe'][index];
    workers.push(worker(id + '-hire', id, name, { workProfile, latestRun: run(id + '-hire', 'completed', '2026-10-12T1' + index + ':00:00Z', 't-' + id + '-1') }));
    workers.push(worker(id + '-again', id, name, { workProfile, latestRun: run(id + '-again', 'completed', '2026-10-13T0' + index + ':00:00Z', 't-' + id + '-2') }));
  });
  workers.push(worker('docs-now', 'docs', '문서 관리', { availability: 'busy', currentTasks: [{ workflowId: 'wf', taskId: 't-docs-3', title: '지정된 오류 기록 파일 정리', state: 'current' }], latestRun: { ...run('docs-now', 'running', '2026-10-13T12:00:00Z', 't-docs-3'), liveActivity: { kind: 'read', phase: 'started' } } }));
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
  assert.equal(await page.locator('#domain-center-view').getAttribute('aria-current'), 'page', 'Domains is the only navigation entry');
  assert.match(await page.locator('#domain-center').innerText(), /도메인 상태를 불러오는 중입니다/);
  await post(fixture());
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('#maestro-workers-view, #maestro-tasks-view').count(), 0, 'no separate worker/task tabs');
  await shot(page.locator('.maestro-header'), 'domain-header-800');
  const rows = page.locator('#domain-center .domain-row');
  assert.equal(await page.locator('#domain-center .domain-columns').count(), 0, 'the column heading row is removed');
  assert.equal(await rows.count(), 7, 'one row per domain, not per performer');
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(n => n.dataset.status)), ['decision', 'running', 'done', 'done', 'done', 'done', 'unhired']);
  const docs = page.locator('#domain-center .domain-row-button[data-domain-id="docs"]');
  const fullWidth = (await page.locator('#domain-center .domain-list').boundingBox()).width;
  await shot(page, 'domain-center-list-800');
  await shot(page.locator('.domain-table'), 'domain-list-compact-800');
  await page.setViewportSize({ width: 1000, height: 650 });
  await shot(page.locator('.domain-table'), 'domain-columns-1000');
  await page.setViewportSize({ width: 800, height: 1000 });

  // A domain heading is followed by all operating model lines; no numbered switching controls.
  const primary = docs.locator('.domain-task-preview[data-agent-id="docs-now"]');
  assert.equal(await docs.locator('.domain-task-preview').count(), 3);
  assert.equal(await page.locator('.domain-performer-choice, .domain-performer-more, .domain-choice-state').count(), 0);
  assert.equal(await docs.locator('.domain-tag').innerText(), '문서 관리');
  assert.equal(await docs.locator('.domain-assigned').innerText(), '배정 3');
  assert.equal(await docs.locator('.domain-summary').innerText(), '실행 중 1 · 완료 2');
  assert.match(await docs.locator('.domain-row-title').getAttribute('title'), /배치 3명 · 진행 중 1명/);
  assert.match(await primary.getAttribute('title'), /codex · gpt-6-luna/);
  assert.equal(await primary.locator('.domain-performer-model').innerText(), 'gpt-6-luna');
  assert.equal(await primary.locator('.domain-performer-role').innerText(), '작업자');
  assert.equal(await primary.locator('.domain-performer-task').innerText(), '지정된 오류 기록 파일 정리');
  assert.equal(await primary.locator('.domain-performer-state').innerText(), '진행');
  assert.equal(await primary.locator('.domain-performer-activity').innerText(), '읽기');
  const timerCell = await primary.locator('.domain-performer-duration').elementHandle();
  const elapsedBefore = await timerCell.innerText();
  await page.waitForFunction(({ node, before }) => node.isConnected && node.textContent !== before, { node: timerCell, before: elapsedBefore });
  assert.equal(await timerCell.evaluate(node => node === document.querySelector('[data-agent-id="docs-now"] .domain-performer-duration')), true, 'elapsed time ticks without replacing model lines');
  await checkListFit(page);
  assert.equal(await page.locator('.domain-collapse, #domain-center .domain-row-top svg').count(), 0, 'domain headings have no disclosure arrows');
  assert.equal((await docs.boundingBox()).height, 99, 'each additional model adds one 22px line below the 28px heading');
  assert.equal((await primary.boundingBox()).height, 22);
  const deploy = page.locator('.domain-row-button[data-domain-id="deploy"]');
  assert.match(await deploy.innerText(), /미고용/);
  assert.equal((await deploy.boundingBox()).height, 55);
  const contiguous = await rows.evaluateAll(nodes => nodes.every((node, i) => !i || Math.abs(node.getBoundingClientRect().top - nodes[i - 1].getBoundingClientRect().bottom) <= 1));
  assert.ok(contiguous, 'domain groups have no gaps');
  await checkPerformerBounds(docs);
  assert.doesNotMatch(await page.locator('#domain-center').innerText(), /t-docs-|session-|docs-now|hire|again|flow-wait/, 'internal IDs stay out of list labels');
  const listNode = page.locator('#domain-center .domain-list');
  assert.ok(await listNode.evaluate(n => n.scrollWidth <= n.clientWidth), 'every column fits the list without horizontal scrolling');
  await docs.locator('.domain-row-title').click();
  const detail = page.locator('#domain-center .domain-detail');
  assert.match(await detail.locator('.domain-acting').innerText(), /수행자 1 · 작업자 · codex · gpt-6-luna · 실행 중 · 실행 2 — 지정된 오류 기록 파일 정리/);
  assert.equal(await detail.locator('.domain-worker-history').count(), 0, 'domain history starts directly with sessions');
  assert.equal(await detail.locator('.domain-session-history').count(), 3, 'recorded sessions are grouped separately');
  assert.match(await detail.innerText(), /session-docs-hire|session-docs-again/, 'earlier session identities remain visible');
  assert.doesNotMatch(await detail.innerText(), /t-docs-/, 'task IDs stay out of the reading content');
  const besideDetail = async () => {
    const list = await page.locator('#domain-center .domain-list').boundingBox(), pane = await detail.boundingBox();
    assert.ok(Math.abs(list.width + pane.width - fullWidth) <= 1 && pane.x >= list.x + list.width - 1, 'the detail sits beside the list, which takes the remaining width');
  };
  await besideDetail();
  assert.equal(await page.locator('#domain-center .domain-splitter').count(), 0, 'there is no splitter that changes list columns');
  const handle = detail.getByRole('separator', { name: '상세 너비 조절' });
  assert.equal(await handle.isVisible(), true, 'the detail has its own resize handle');
  await checkListFit(page);
  await checkPerformerBounds(docs);
  assert.equal(await detail.locator('h3').evaluate(n => n === document.activeElement), true, 'explicit opening focuses the detail heading');
  await page.evaluate(() => {
    const style = document.documentElement.style;
    style.setProperty('--vscode-editor-background', '#111111');
    style.setProperty('--af-chat-background', '#1e1e1e');
    style.setProperty('--vscode-button-border', '#3794ff');
  });
  assert.equal(await detail.evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(30, 30, 30)', 'detail uses the control-center surface even when the editor background differs');
  assert.equal(await detail.evaluate(n => getComputedStyle(n).backgroundColor), await page.locator('#domain-center').evaluate(n => getComputedStyle(n).backgroundColor));
  assert.equal(await detail.locator('.maestro-button').first().evaluate(n => getComputedStyle(n).borderTopColor), 'rgb(69, 69, 69)', 'detail buttons use a neutral border even when theme button borders are blue');
  const startWidth = (await detail.boundingBox()).width;
  const grip = await handle.boundingBox();
  const draggedHandle = await handle.elementHandle();
  await page.mouse.move(grip.x + 3, grip.y + grip.height / 2); await page.mouse.down();
  await post(fixture()); // Live snapshots cannot detach the captured resize handle.
  await page.mouse.move(grip.x - 77, grip.y + grip.height / 2, { steps: 6 }); await page.mouse.up();
  await page.waitForFunction(node => !node.isConnected, draggedHandle);
  await draggedHandle.dispose();
  await page.waitForFunction(width => window.saved.domainDetailWidth === width, startWidth + 80);
  assert.equal((await detail.boundingBox()).width, startWidth + 80, 'dragging the left edge widens the detail');
  await besideDetail(); await checkListFit(page);
  await handle.press('ArrowRight');
  assert.equal((await detail.boundingBox()).width, startWidth + 56, 'keyboard resizing uses the same width');
  assert.equal(await page.evaluate(() => window.saved.domainDetailWidth), startWidth + 56, 'the chosen detail width is persisted');
  // A legacy saved list width is ignored; only the detail width is restored.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ ...window.saved, domainListWidth: 200 })));
  await page.reload(); await post(fixture());
  await docs.locator('.domain-row-title').click();
  assert.equal((await detail.boundingBox()).width, startWidth + 56, 'detail width is restored after reload');
  await besideDetail();
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  await handle.press('Home');
  assert.equal((await detail.boundingBox()).width, 320, 'minimum detail width stays usable');
  await handle.press('End');
  assert.equal((await detail.boundingBox()).width, fullWidth - 240, 'maximum detail width leaves the list usable');
  await besideDetail(); await checkListFit(page);
  await handle.dblclick();
  assert.equal((await detail.boundingBox()).width, Math.round(Math.min(520, fullWidth * .48)), 'double click restores the default split');
  await shot(page, 'domain-center-after-800');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'the close button removes the detail');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.domainFocus), 'docs', 'focus returns to the row');
  assert.equal((await page.locator('#domain-center .domain-list').boundingBox()).width, fullWidth, 'closing detail preserves the full width');
  await docs.locator('.domain-row-title').click(); assert.equal(await page.locator('#domain-center .domain-detail').count(), 1);
  await docs.locator('.domain-row-title').click(); assert.equal(await page.locator('#domain-center .domain-detail').count(), 1, 'a second domain click restores the complete domain history');
  await docs.locator('.domain-row-title').click(); await detail.locator('h3').press('Escape');
  assert.equal(await page.locator('#domain-center .domain-detail').count(), 0, 'Escape closes the detail');
  await docs.locator('.domain-row-title').click();
  await handle.press('ArrowRight');
  const chosenWidth = (await detail.boundingBox()).width;
  await page.setViewportSize({ width: 360, height: 760 });
  assert.equal(await page.locator('#domain-center .domain-list').isVisible(), false, 'narrow: the detail replaces the list');
  assert.equal(await page.locator('#domain-center .domain-splitter').count(), 0, 'narrow: no splitter either');
  const narrowWidth = await page.locator('#domain-center .domain-list').evaluate(n => n.getBoundingClientRect().width);
  assert.equal(await handle.isVisible(), false, 'a narrow detail uses the available screen without an unusable resize handle');
  assert.equal((await detail.boundingBox()).width, narrowWidth);
  await shot(page, 'domain-center-after-360-detail');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.domainFocus), 'docs');
  assert.ok(await page.locator('#domain-center').evaluate(n => n.scrollWidth - n.clientWidth) <= 1);
  assert.equal(await page.locator('#domain-center .domain-list').evaluate(n => n.getBoundingClientRect().width), narrowWidth, 'the narrow detail covers the list without changing its width');
  await shot(page, 'domain-center-after-360-list');
  await checkPerformerBounds(docs);
  // Existing performer management is reached from this domain, with a direct return to its history.
  await page.setViewportSize({ width: 800, height: 1000 });
  await docs.locator('.domain-row-title').click();
  assert.equal((await detail.boundingBox()).width, chosenWidth, 'returning from a narrow viewport preserves the chosen wide-screen width');
  await handle.dblclick();
  await detail.getByRole('button', { name: '수행자 관리', exact: true }).first().click();
  assert.equal(await page.locator('#domain-center').isHidden(), true);
  assert.equal(await page.locator('#maestro-workspace').isVisible(), true);
  assert.equal(await page.locator('#maestro-tasks').isVisible(), false, 'contextual detail has no second browser list');
  await page.locator('#domain-center-back').click();
  assert.equal(await page.locator('#domain-center').isVisible(), true);
  assert.equal(await page.locator('.domain-detail').isVisible(), true);
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  await checkDomainScrolling(page);
  await checkDomainParallel(page);
  await checkDomainSessionHistory(page);
  await checkDomainRequestRendering(page);
  await checkDomainCapacity(page);
}

async function checkDomainRequestRendering(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture(), worker = data.team.workers.find(value => value.agentId === 'docs-now');
  const goal = '입력 순서와 무관하게 **안정 위상 정렬**을 구현하고 6개 사례를 각각 3회 실행하십시오.';
  const code = '# Goal\n' + 'preserved_identifier_'.repeat(30) + '\n';
  const instruction = '# Goal\n' + goal + '\n\n# Scope\n출처: message:source-fixture. 원래 권한을 유지합니다.\n\n'
    + '- 독립 작업\n- 의존 관계\n\n| 사례 | 검사 |\n| --- | --- |\n| `case-1` | ' + 'long_identifier_'.repeat(25)
    + ' |\n\n```text\n' + code + '```\n\n# Done\n실제 실행 증거를 제출하십시오.\n\n# Report\n결과와 변경 경로를 보고하십시오.\n\n'
    + '<img src=x onerror="window.requestScriptRan=true">';
  const runs = [
    { runId: 'brief', instruction },
    { runId: 'quoted', instruction: '```md\n# Goal\n인용된 목표\n```\n\n> # Goal\n> 인용문입니다.' },
    { runId: 'korean', instruction: '## 1. 목표\n설정을 복원하십시오.\n\n## 2. 완료 기준\n재열기 통과' },
    { runId: 'scope-only', instruction: '# Scope\n- 전체 범위를 유지하십시오.' }
  ].map((run, index) => ({ ...run, agentId: worker.agentId, sessionId: 'same-session', taskId: 'brief-task', workflowId: 'brief-flow',
    role: 'work', status: 'completed', acceptedAt: `2026-10-16T12:0${3 - index}:00Z`, request: { availability: 'recorded' },
    result: { availability: 'recorded', summary: '검사 완료' }, humanRequest: { agentId: 'main-fixture', runId: 'source-' + run.runId, text: '고용 테스트를 진행하십시오.' } }));
  data.domains.domains = [{ id: 'docs', name: '작업 조율' }];
  data.team.workers = [{ ...worker, availability: 'idle', currentTasks: [], current: [], queued: [], failed: [], holds: [], latestRun: runs[0] }];
  data.entries = [{ id: 'brief-flow', tasks: [{ id: 'brief-task', title: '신규 수행자 고용 시험', domain: 'docs', runs }] }];
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  await post(); await page.locator('[data-domain-id="docs"] .domain-row-title').click();
  const detail = page.locator('.domain-detail');
  const work = detail.locator('[data-run-id="brief"] .domain-history-work');
  const fold = work.locator('.domain-work-details');
  assert.equal(await fold.getAttribute('open'), null, 'Recorded execution details start collapsed in the history');
  assert.equal(await work.locator('.domain-work-goal strong').innerText(), '안정 위상 정렬');
  assert.doesNotMatch(await work.innerText(), /# Goal|# Scope|source-fixture|실제 실행 증거/);
  assert.match(await work.innerText(), /6개 사례를 각각 3회/);
  assert.equal(await detail.locator('[data-run-id="quoted"] .domain-work-details').count(), 0, 'Fenced and quoted goals are not summaries');
  assert.equal(await detail.locator('[data-run-id="quoted"] pre code').textContent(), '# Goal\n인용된 목표\n');
  assert.equal(await detail.locator('[data-run-id="korean"] .domain-work-goal').innerText(), '설정을 복원하십시오.');
  assert.equal(await detail.locator('[data-run-id="scope-only"] .domain-work-details').count(), 0, 'A missing goal never hides or invents the scope');
  assert.equal(await detail.locator('[data-run-id="scope-only"] ul li').innerText(), '전체 범위를 유지하십시오.');
  for (const width of [1000, 320]) {
    await page.setViewportSize({ width, height: 750 });
    await work.evaluate(node => node.scrollIntoView({ block: 'start' }));
    await shot(page, 'domain-request-collapsed-' + width);
    await fold.locator('summary').focus(); await page.keyboard.press('Enter');
    assert.equal(await fold.getAttribute('open'), '');
    assert.match(await fold.innerText(), /source-fixture[\s\S]*원래 권한[\s\S]*실제 실행 증거[\s\S]*결과와 변경 경로/);
    assert.equal(await fold.locator('ul li').count(), 2);
    assert.equal(await fold.locator('table tbody tr').count(), 1);
    assert.equal(await fold.locator('pre code').textContent(), code);
    assert.equal(await fold.locator('img,script,iframe').count(), 0);
    assert.equal(await page.evaluate(() => !!window.requestScriptRan), false);
    assert.ok(await detail.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Wide Markdown stays inside the history pane');
    assert.ok(await fold.locator('.maestro-request-table').evaluate(node => node.scrollWidth > node.clientWidth), 'Only the wide table scrolls sideways');
    await work.evaluate(node => node.scrollIntoView({ block: 'start' }));
    await shot(page, 'domain-request-expanded-' + width);
    await post();
    assert.equal(await fold.getAttribute('open'), '', 'Request details stay open after a live refresh');
    assert.equal(await fold.locator('summary').evaluate(node => node === document.activeElement), true, 'Refresh preserves disclosure focus');
    await page.keyboard.press('Enter');
    assert.equal(await fold.getAttribute('open'), null);
    await post(); assert.equal(await fold.getAttribute('open'), null, 'Closed details stay closed after refresh');
  }
  const item = detail.locator('[data-run-id="brief"]');
  await item.locator('[data-document="request"]').click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'team.run.open').at(-1)),
    { type: 'team.run.open', agentId: worker.agentId, runId: 'brief', document: 'request' });
  await item.getByRole('button', { name: '요청 원문', exact: true }).click();
  assert.equal((await page.evaluate(() => window.sentMessages.filter(message => message.type === 'team.run.open').at(-1))).runId, 'source-brief');
}

async function checkPerformerBounds(row) {
  await row.page().evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const issues = await row.evaluate(node => {
    const box = node.getBoundingClientRect(), issues = [];
    for (const preview of node.querySelectorAll('.domain-task-preview[data-agent-id]')) {
      const r = preview.getBoundingClientRect();
      if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom || r.height !== 22) issues.push('model line bounds');
      let previous;
      for (const cell of [...preview.children].filter(n => n.getClientRects().length)) {
        const c = cell.getBoundingClientRect();
        if (c.width <= 0 || c.left < r.left || c.right > r.right || c.top < r.top || c.bottom > r.bottom) issues.push(cell.className);
        if (previous && c.left < previous.right) issues.push('overlap: ' + cell.className);
        previous = c;
      }
    }
    return issues;
  });
  assert.deepEqual(issues, [], 'every model line and its columns fit without overlap');
}

async function checkListFit(page) {
  const geometry = await page.locator('.domain-list').evaluate(list => {
    const viewport = list.getBoundingClientRect();
    const previews = [...list.querySelectorAll('.domain-task-preview[data-agent-id]')].filter(n => n.getClientRects().length);
    const shown = preview => [...preview.children].filter(n => n.getClientRects().length);
    const columns = previews.length ? shown(previews[0]).map(n => n.getBoundingClientRect().x) : [];
    const headings = [...list.querySelectorAll('.domain-row-top')].map(heading => {
      const box = heading.getBoundingClientRect(), children = [...heading.children].map(n => n.getBoundingClientRect());
      return { height: box.height,
        inside: children.every(r => r.width > 0 && r.left >= viewport.left && r.right <= viewport.right),
        separate: children.every((r, i) => !i || r.left >= children[i - 1].right),
        assignedVisible: heading.lastElementChild.scrollWidth <= heading.lastElementChild.clientWidth };
    });
    return { overflow: list.scrollWidth > list.clientWidth, listWidth: list.clientWidth, headings,
      rows: previews.map(preview => {
        const cells = shown(preview).map(n => n.getBoundingClientRect());
        const heading = preview.closest('.domain-row-button').querySelector('.domain-tag').getBoundingClientRect();
        const role = preview.querySelector('.domain-performer-role').getBoundingClientRect();
        return { widths: cells.map(r => r.width), available: preview.clientWidth,
          indent: role.left - heading.left, height: preview.getBoundingClientRect().height,
          aligned: cells.every((r, i) => Math.abs(r.x - columns[i]) < 1),
          inside: cells.every(r => r.left >= viewport.left && r.right <= viewport.right && r.width > 0) };
      }) };
  });
  assert.equal(geometry.overflow, false, 'list fits without horizontal scrolling or clipping');
  for (const heading of geometry.headings) {
    assert.equal(heading.height, 28, 'summary does not increase the heading height');
    assert.ok(heading.inside && heading.separate && heading.assignedVisible, 'summary and complete assigned count fit beside the title without overlap');
  }
  for (const row of geometry.rows) {
    assert.equal(row.indent, 8, 'Performer identities align with the domain name text, one shallow step in');
    assert.equal(row.height, 22, 'Indentation must not add vertical whitespace');
    assert.equal(row.inside, true, 'model, task, activity, elapsed time and status remain inside the viewport');
    assert.equal(row.aligned, true, 'model lines share common column positions');
    // Columns step down with the list width: all, without activity, then role, task and status only.
    const [fixed, used] = geometry.listWidth > 560 ? [[136, 36, 40, 32], 274] : geometry.listWidth > 400 ? [[136, 40, 32], 232] : [[44, 32], 90];
    assert.deepEqual([row.widths[0], ...row.widths.slice(2)], fixed);
    assert.ok(row.widths[1] > 0 && Math.abs(row.widths[1] - (row.available - used)) < 1, 'task uses the remaining width: ' + JSON.stringify([geometry.listWidth, row.widths, row.available]));
  }
  assert.ok(await page.locator('#domain-center').evaluate(n => n.scrollWidth <= n.clientWidth));
}

async function checkDomainParallel(page) {
  await page.setViewportSize({ width: 1000, height: 650 });
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture();
  const first = data.team.workers.find(w => w.agentId === 'docs-now');
  first.currentTasks[0].title = '지정된 오류 기록 파일 정리 — ' + 'LongTaskWithoutSpaces'.repeat(8);
  const second = { ...first, agentId: 'docs-parallel', model: 'claude-fable-5-1', provider: 'claude',
    currentTasks: [{ workflowId: 'wf', taskId: 't-docs-parallel', title: '동시에 진행하는 링크 검사', state: 'current' }],
    latestRun: { ...first.latestRun, agentId: 'docs-parallel', runId: 'parallel-run', taskId: 't-docs-parallel' } };
  data.team.workers.push(second, { ...first, agentId: 'docs-idle', availability: 'idle', currentTasks: [], latestRun: undefined, model: undefined });
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  const row = page.locator('.domain-row-button[data-domain-id="docs"]');
  const line = id => row.locator('.domain-task-preview[data-agent-id="' + id + '"]');
  const primary = line('docs-now'), parallel = line('docs-parallel');
  await post();
  assert.equal(await row.locator('.domain-task-preview').count(), 5, 'same-model performers keep distinct lines');
  assert.equal(await row.locator('.domain-performer-model').count(), 5);
  assert.equal(await parallel.locator('.domain-performer-model').innerText(), 'claude-fable-5-1');
  assert.equal(await line('docs-idle').locator('.domain-performer-model').innerText(), '모델 미기록');
  assert.equal(await parallel.locator('.domain-performer-task').innerText(), '동시에 진행하는 링크 검사');
  for (const width of [1000, 838, 800, 465, 360, 320]) {
    await page.setViewportSize({ width, height: 650 });
    await checkPerformerBounds(row); await checkListFit(page);
    assert.ok(await page.locator('.maestro-header').evaluate(n => n.scrollWidth <= n.clientWidth), 'navigation fits the header at ' + width);
    await shot(page.locator('.maestro-header'), 'domain-header-' + width);
    assert.equal(await row.locator('.domain-task-preview:visible').count(), 5, 'every model remains directly visible at ' + width);
    assert.equal((await row.boundingBox()).height, 143);
    await shot(page, 'domain-model-lines-' + width);
  }
  second.removed = true; await post();
  assert.equal(await parallel.count(), 0);
  second.removed = false; await post();
  assert.equal(await parallel.count(), 1, 'live records return without a stale hidden filter');
  await page.setViewportSize({ width: 1000, height: 650 });
  // Snapshot refreshes between pointerdown and click must not swallow a line activation.
  await parallel.hover(); await page.mouse.down(); await post(); await page.mouse.up();
  const detail = page.locator('.domain-detail');
  assert.match(await detail.locator('.domain-acting').innerText(), /동시에 진행하는 링크 검사/);
  assert.equal(await detail.locator('.domain-session-history').first().getAttribute('data-agent-id'), 'docs-parallel');
  assert.equal(await detail.locator('.domain-session-history').count(), 1, 'a line opens only its own history');
  assert.equal(await detail.locator('.domain-performer-choice, .domain-performer-more').count(), 0);
  const historyFilter = detail.getByRole('combobox', { name: '세션 이력 필터' });
  await historyFilter.selectOption('worker:docs-now');
  assert.match(await detail.locator('.domain-acting').innerText(), /지정된 오류 기록/);
  await historyFilter.selectOption('worker:docs-parallel');
  await detail.locator('.domain-timeline-item').filter({ hasText: '동시에 진행하는 링크 검사' }).locator('[data-document="result"]').click();
  const result = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'team.run.open').at(-1));
  assert.equal(result.agentId, 'docs-parallel'); assert.equal(result.runId, 'parallel-run');
  await detail.getByRole('button', { name: '전체 세션', exact: true }).click();
  assert.equal(await detail.locator('.domain-timeline-current').count(), 2);
  await historyFilter.selectOption('worker:docs-parallel');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  assert.equal(await parallel.evaluate(n => n === document.activeElement), true, 'closing returns focus to that model line');
  await post();
  assert.equal(await parallel.evaluate(n => n === document.activeElement), true, 'refresh preserves model-line focus');
  await primary.focus(); await primary.press('ArrowDown');
  assert.notEqual(await primary.evaluate(n => n === document.activeElement), true, 'vertical arrows navigate lines');
  await parallel.press('Enter');
  assert.equal(await detail.count(), 1, 'a model line is keyboard accessible');
  await detail.locator('h3').press('Escape');
  second.availability = 'idle'; second.latestRun.status = 'failed'; await post();
  assert.match(await row.locator('.domain-summary').innerText(), /^실패 1 · 실행 중 1/);
  assert.equal(await row.locator('.domain-assigned').innerText(), '배정 5');
  assert.equal(await primary.locator('.domain-performer-state').innerText(), '진행');
  assert.equal(await parallel.locator('.domain-performer-state').innerText(), '실패', 'mixed states remain directly visible');
  second.model = 'claude-long-model-name-for-layout'; await post();
  await page.setViewportSize({ width: 320, height: 650 });
  await checkPerformerBounds(row); await checkListFit(page);
  assert.match(await parallel.getAttribute('title'), /claude-long-model-name-for-layout/);
  // Many models grow the domain vertically; they never need a hidden-number overflow menu.
  for (let i = 0; i < 6; i++) data.team.workers.push({ ...first, agentId: 'many-' + i, availability: 'busy', latestRun: undefined, model: 'model-' + i,
    currentTasks: [{ workflowId: 'wf', taskId: 'many-' + i, title: '동시 작업 ' + i + ' — ' + '긴 작업 지시를 확인합니다. '.repeat(12), state: 'current' }] });
  await page.setViewportSize({ width: 320, height: 402 }); await post();
  assert.equal(await row.locator('.domain-task-preview').count(), 11);
  assert.equal(await page.locator('.domain-performer-more').count(), 0);
  await checkListFit(page);
  await line('many-5').click();
  assert.match(await detail.locator('.domain-acting').innerText(), /동시 작업 5/);
  assert.ok(await detail.evaluate(n => n.scrollWidth <= n.clientWidth));
  assert.ok((await detail.locator('.domain-detail-body').boundingBox()).height > 40, 'history remains usable in a short panel');
  await shot(page, 'domain-model-history-320');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
}

async function checkDomainScrolling(page) {
  const data = fixture();
  for (const worker of data.team.workers) worker.failed = [];
  for (let i = 0; i < 40; i++) data.domains.domains.push({ id: 'scroll-' + i, name: '추가 도메인 ' + i });
  for (let i = 0; i < 30; i++) data.entries[0].tasks.push({
    id: 'history-' + i, domain: 'docs', title: '긴 작업 이력 ' + i + ' — 수행 결과와 제출 증거 확인',
    runs: [{ agentId: 'docs-again', runId: 'history-run-' + i, status: 'completed', updatedAt: '2026-10-13T00:00:00Z',
      result: { summary: '기록을 보존하고 수행 결과를 확인했습니다. '.repeat(8) } }]
  });
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  const list = page.locator('#domain-center .domain-list');
  const history = page.locator('#domain-center .domain-detail-body');
  const detail = page.locator('#domain-center .domain-detail');
  const fixedPositions = () => page.evaluate(() => {
    const top = selector => document.querySelector(selector)?.getBoundingClientRect().top;
    return { toolbar: top('.maestro-header'), detail: top('.domain-detail-head'), acting: top('.domain-acting'),
      outer: document.querySelector('#domain-center').scrollTop, page: document.scrollingElement.scrollTop };
  });
  for (const size of [{ width: 900, height: 600 }, { width: 721, height: 402 }, { width: 465, height: 556 }, { width: 360, height: 300 }]) {
    await page.setViewportSize(size);
    await post();
    await page.locator('#domain-center .domain-row-button[data-domain-id="docs"] .domain-row-title').click();
    const box = await detail.boundingBox();
    assert.ok(box.y + box.height <= size.height + 1, 'the detail fits the viewport at ' + JSON.stringify(size));
    const historySize = await history.evaluate(n => ({ client: n.clientHeight, scroll: n.scrollHeight, panel: n.parentElement.clientHeight }));
    assert.ok(historySize.scroll > historySize.client && historySize.client > 0, 'history really scrolls at ' + JSON.stringify({ ...size, ...historySize }));
    const before = await fixedPositions();
    const leftBefore = await list.evaluate(n => n.scrollTop);
    const firstItemBefore = await detail.locator('.domain-timeline-item').first().boundingBox();
    await history.hover(); await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => document.querySelector('.domain-detail-body').scrollTop > 0);
    assert.deepEqual(await fixedPositions(), before, 'history scroll leaves the toolbar, current performer and outer page fixed');
    assert.equal(await list.evaluate(n => n.scrollTop), leftBefore, 'history scroll leaves the list in place');
    assert.ok((await detail.locator('.domain-timeline-item').first().boundingBox()).y < firstItemBefore.y, 'the history content moves');
    if (size.width > 600) {
      const historyBefore = await history.evaluate(n => n.scrollTop);
      await list.hover({ position: { x: 24, y: 80 } }); await page.mouse.wheel(0, 250);
      await page.waitForFunction(() => document.querySelector('.domain-list').scrollTop > 0);
      assert.equal(await history.evaluate(n => n.scrollTop), historyBefore, 'list scroll leaves history in place');
      assert.deepEqual(await fixedPositions(), before, 'list scroll leaves fixed regions in place');
      const listScrollBeforeResize = await list.evaluate(n => n.scrollTop);
      const resize = detail.getByRole('separator');
      await resize.press('ArrowRight');
      assert.equal(await list.evaluate(n => n.scrollTop), listScrollBeforeResize, 'resizing detail preserves the scrolled list position');
      await resize.press('ArrowLeft');
    }
    await history.focus(); await history.press('End');
    await page.waitForFunction(() => {
      const n = document.querySelector('.domain-detail-body');
      return n.scrollTop === n.scrollHeight - n.clientHeight;
    });
    const historyBeforeRefresh = await history.evaluate(n => n.scrollTop);
    const listBeforeRefresh = await list.evaluate(n => n.scrollTop);
    await post();
    assert.equal(await history.evaluate(n => n.scrollTop), historyBeforeRefresh, 'live refresh preserves history scroll');
    assert.equal(await list.evaluate(n => n.scrollTop), listBeforeRefresh, 'live refresh preserves list scroll');
    assert.equal(await history.evaluate(n => n === document.activeElement), true, 'live refresh preserves keyboard focus');
    const earlier = detail.locator('.domain-session-history > summary').last();
    if (!await earlier.evaluate(n => n.parentElement.open)) await earlier.click();
    assert.ok(await detail.locator('details[open]').count() > 0, 'performer history remains reachable');
    await shot(page, 'domain-scroll-' + size.width + '-' + size.height);
    assert.ok(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1), 'no outer page overflow');
    assert.ok(await page.locator('#domain-center').evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'no outer horizontal overflow');
    await detail.getByRole('button', { name: '상세 닫기' }).click();
    await list.hover(); await page.mouse.wheel(0, 250);
    await page.waitForFunction(() => document.querySelector('.domain-list').scrollTop > 0);
    assert.equal(await page.locator('#domain-center').evaluate(n => n.scrollTop), 0, 'list-only view scrolls internally');
    await list.evaluate(n => { n.scrollTop = 0; });
  }
}

async function checkDomainSessionHistory(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 1000, height: 750 });
  const data = fixture();
  const base = data.team.workers.find(w => w.agentId === 'docs-now');
  const makeRun = (runId, agentId, sessionId, taskId, index, extra = {}) => ({ runId, agentId, sessionId, taskId, workflowId: 'wf', role: 'work', provider: 'codex', model: base.model,
    status: 'completed', acceptedAt: `2026-10-13T10:0${index}:00Z`, attempt: index + 1, instruction: '이 실행의 작업 내용 ' + runId,
    request: { availability: 'recorded' }, result: { availability: 'recorded', summary: '이 실행의 결과 ' + runId },
    humanRequest: { agentId: 'main-source', runId: 'source-' + runId, text: '사용자 원문 ' + runId }, ...extra });
  const runs = [makeRun('one', 'docs-now', 'shared', 'same', 0), makeRun('retry', 'docs-now', 'shared', 'same', 1),
    makeRun('new-session', 'docs-now', 'new', 'other', 2), makeRun('other-worker', 'docs-two', 'shared', 'same', 3),
    makeRun('unknown-one', 'docs-now', undefined, 'other', 4, { request: { availability: 'missing' }, result: { availability: 'missing' } }),
    makeRun('unknown-two', 'docs-now', undefined, 'other', 5, { status: 'running', request: { availability: 'missing' }, result: { availability: 'missing' }, humanRequest: undefined })];
  data.domains.domains = [{ id: 'docs', name: '문서 관리' }];
  data.team.workers = [{ ...base, availability: 'busy', failed: [], currentTasks: undefined, current: [{ workflowId: 'wf', taskId: 'other', title: '다른 작업', state: 'current' }], latestRun: runs[5] },
    { ...base, agentId: 'docs-two', availability: 'idle', failed: [], currentTasks: [], latestRun: runs[3] }];
  data.entries = [{ id: 'wf', title: '이력', tasks: [{ id: 'same', title: '같은 제목', domain: 'docs', description: '현재 설명으로 과거 실행을 덮어쓰면 안 됩니다', runs: runs.filter(r => r.taskId === 'same') },
    { id: 'other', title: '다른 작업', domain: 'docs', runs: runs.filter(r => r.taskId === 'other') }] }];
  const post = () => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
  await post();
  const row = page.locator('[data-domain-id="docs"]');
  assert.equal(await row.locator('.domain-tag').innerText(), '문서 관리');
  assert.equal(await row.locator('.domain-task-preview[data-agent-id=docs-now] .domain-performer-task').innerText(), '다른 작업', 'production current-task projection is visible');
  assert.notEqual(await row.locator('.domain-tag').evaluate(n => getComputedStyle(n).borderInlineStartStyle), 'none', 'domain heading retains its identity marker');
  await row.locator('.domain-row-title').click();
  const detail = page.locator('.domain-detail');
  assert.equal(await detail.locator('.domain-session-history').count(), 5, 'domain click exposes every known and unknown session');
  const first = detail;
  assert.equal(await first.locator('.domain-session-history[data-agent-id="docs-now"]').count(), 4, 'two known sessions and two separate unknown runs');
  assert.equal(await first.locator('[data-agent-id="docs-now"][data-session-id="shared"] .domain-timeline-item').count(), 2, 'retries stay in their recorded session');
  assert.equal(await detail.locator('.domain-session-history[data-agent-id="docs-two"][data-session-id="shared"] .domain-timeline-item').count(), 1, 'session IDs are scoped by performer');
  assert.equal(await detail.locator('.domain-timeline-item').count(), 6, 'no attempts disappear');
  const retry = detail.locator('[data-run-id="retry"]');
  assert.equal(await retry.locator('.domain-history-work').innerText(), '이 실행의 작업 내용 retry');
  assert.match(await retry.locator('.domain-history-request').innerText(), /사용자 원문 retry/);
  assert.equal(await retry.locator('.domain-timeline-result').innerText(), '이 실행의 결과 retry');
  for (const document of ['request', 'result']) {
    await retry.locator('[data-document="' + document + '"]').click();
    const sent = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'team.run.open').at(-1));
    assert.deepEqual(sent, { type: 'team.run.open', agentId: 'docs-now', runId: 'retry', document });
  }
  await retry.getByRole('button', { name: '요청 원문', exact: true }).click();
  assert.equal((await page.evaluate(() => window.sentMessages.filter(m => m.type === 'team.run.open').at(-1))).runId, 'source-retry');
  assert.equal(await detail.locator('[data-run-id="unknown-one"] [data-document]').count(), 0, 'missing documents have no fake links');
  assert.match(await detail.locator('[data-run-id="unknown-two"]').innerText(), /보고서 작성 전/);
  assert.doesNotMatch(await detail.locator('[data-run-id="unknown-two"] .domain-history-request').innerText(), /사용자 원문/);
  await first.locator('[data-agent-id="docs-now"][data-session-id="shared"] > summary').click();
  await post();
  assert.equal(await first.locator('[data-agent-id="docs-now"][data-session-id="shared"]').evaluate(n => n.open), false, 'session disclosure survives refresh');
  assert.equal(await first.locator('[data-agent-id="docs-now"][data-session-id="shared"] > summary').evaluate(n => n === document.activeElement), true, 'session summary keeps keyboard focus on refresh');
  await first.locator('[data-agent-id="docs-now"][data-session-id="shared"] > summary').click();
  await retry.getByRole('button', { name: '작업 관리: 같은 제목', exact: true }).click();
  assert.equal(await page.locator('#maestro-detail').isVisible(), true);
  await page.locator('#domain-center-back').click();
  assert.equal(await detail.isVisible(), true);
  await shot(page, 'domain-session-history-1000');
  await page.setViewportSize({ width: 360, height: 650 });
  assert.ok(await detail.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'session history fits narrow screens');
  await shot(page, 'domain-session-history-360');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  await page.evaluate(() => { window.saved.centerViewVersion = 2; window.saved.centerView = 'workers'; sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)); });
  await page.reload(); await post();
  assert.equal(await page.locator('#domain-center').isVisible(), true, 'old saved tabs migrate to unified domains');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.center.selection', workflowId: 'wf', taskId: 'same' } })));
  assert.equal(await page.locator('.domain-detail').isVisible(), true, 'incoming task navigation opens its domain');
  assert.equal(await page.locator('.domain-timeline-item[aria-current="true"]').getAttribute('data-task-id'), 'same');
  assert.equal(await page.locator('.domain-timeline-item[aria-current="true"]').evaluate(n => n === document.activeElement), true, 'requested task receives focus');
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
}

async function checkDomainCapacity(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture();
  const config = data.domains.domains.find(d => d.id === 'docs');
  Object.assign(config, { maxSessions: 2, operatingAgentIds: ['docs-now', 'docs-again'] });
  const post = value => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), value);
  await post(data);
  const row = page.locator('.domain-row-button[data-domain-id="docs"]');
  assert.equal(await row.locator('.domain-task-preview[data-agent-id]').count(), 2, 'archived performers leave the operating model lines');
  assert.match(await row.locator('.domain-row-title').getAttribute('title'), /운영 세션 2 \/ 2/);
  assert.match(await row.locator('.domain-task-preview[data-agent-id=docs-now]').getAttribute('title'), /gpt-6-luna/);
  const tags = await page.locator('.domain-tag').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).borderInlineStartColor));
  assert.ok(new Set(tags).size > 3, 'domain tags have distinct identity colors');
  for (const width of [320, 360, 1000]) {
    await page.setViewportSize({ width, height: 650 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await checkListFit(page);
    assert.equal(Math.round((await row.boundingBox()).height), 77);
  }
  await row.locator('.domain-row-title').click();
  const detail = page.locator('.domain-detail');
  assert.equal(await detail.locator('.domain-session-history').count(), 3, 'all history survives the operating cap');
  const select = detail.getByRole('combobox', { name: '세션 이력 필터' });
  const values = await select.locator('option').evaluateAll(nodes => nodes.map(n => n.value));
  await select.selectOption(values[1]);
  assert.equal(await detail.locator('.domain-session-history').count(), 1);
  await post(data);
  assert.equal(await detail.locator('.domain-session-history').count(), 1, 'refresh preserves an explicit session filter');
  await row.locator('.domain-row-title').click();
  assert.equal(await detail.locator('.domain-session-history').count(), 3, 'clicking the domain resets to its whole history');
  const input = detail.getByRole('spinbutton', { name: '최대 운영 세션' });
  await input.fill('1');
  await post(data);
  assert.equal(await input.inputValue(), '1', 'live updates preserve an unfinished settings edit');
  assert.equal(await input.evaluate(n => n === document.activeElement), true);
  await detail.getByRole('button', { name: '저장', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'domain.capacity').at(-1)),
    { type: 'domain.capacity', domainId: 'docs', maxSessions: 1, revision: 1 });
  await post({ type: 'domain.result', edit: 'domain.capacity', error: 'revision conflict' });
  assert.match(await detail.getByRole('alert').innerText(), /revision conflict/);
  await detail.getByRole('button', { name: '저장', exact: true }).click();
  Object.assign(config, { maxSessions: 1, operatingAgentIds: ['docs-now'] }); data.domains.revision = 2;
  await post(data); await post({ type: 'domain.result', edit: 'domain.capacity', domainId: 'docs' });
  assert.equal(await row.locator('.domain-task-preview[data-agent-id]').count(), 1);
  assert.equal(await detail.locator('.domain-session-history').count(), 3);
  await shot(page, 'domain-all-sessions-capacity-1000');
  await page.setViewportSize({ width: 320, height: 650 });
  assert.ok(await detail.evaluate(n => n.scrollWidth <= n.clientWidth + 1));
  await shot(page, 'domain-all-sessions-capacity-320');
  await page.evaluate(() => {
    document.body.className = 'vscode-light';
    const colors = { '--vscode-editor-background': '#ffffff', '--vscode-foreground': '#333333', '--vscode-editor-foreground': '#333333',
      '--vscode-descriptionForeground': '#616161', '--vscode-input-background': '#ffffff', '--vscode-panel-border': '#cccccc', '--vscode-textLink-foreground': '#005a9c',
      '--vscode-editorWidget-background': '#f3f3f3' };
    for (const [key, value] of Object.entries(colors)) document.documentElement.style.setProperty(key, value);
  });
  const contrast = await page.locator('.domain-detail .domain-tag, .domain-detail .domain-performer-choice').evaluateAll(nodes => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1; const ctx = canvas.getContext('2d');
    const rgb = color => { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const luminance = channels => channels.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    return nodes.map(n => { const style = getComputedStyle(n), a = luminance(rgb(style.color)), b = luminance(rgb(style.backgroundColor)); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05); });
  });
  assert.ok(contrast.every(value => value >= 4.5), 'domain and state labels stay readable in light theme: ' + contrast.join(', '));
  await shot(page, 'domain-all-sessions-light-320');
  await detail.getByRole('button', { name: '상세 닫기' }).click();
  await page.setViewportSize({ width: 800, height: 650 });
  await shot(page.locator('.domain-table'), 'domain-list-light-800');

  await page.goto(new URL('/center?lang=en', page.url()).href);
  await post(fixture());
  for (const width of [800, 320]) {
    await page.setViewportSize({ width, height: 650 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    for (const row of await page.locator('.domain-row-button').all()) {
      if (await row.locator('.domain-performer-task').count()) await checkPerformerBounds(row);
    }
    await shot(page.locator('.domain-table'), 'domain-list-en-' + width);
  }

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
async function checkDomainPalette(page) {
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  const data = fixture();
  data.domains.domains.push({ id: 'build', name: '빌드 도구' });
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const tags = page.locator('.domain-list .domain-tag');
  assert.equal(await tags.count(), 8);
  const identities = () => page.locator('.domain-row-button').evaluateAll(nodes => Object.fromEntries(nodes.map(n => [n.dataset.domainId, n.dataset.tone])));
  const firstEight = await identities();
  const extraNames = ['인증', '데이터 저장', '검색', '알림', '모니터링', '분석', '이미지', '영상', '음성', '번역', '일정', '메일', '보안', '네트워크', '캐시', '백업', '동기화', '결제', '보고서', '설정', '접근성', '자동화', '연동', '운영'];
  data.domains.domains.push(...extraNames.map((name, i) => ({ id: `extra-${i}`, name })));
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  assert.equal(await tags.count(), 32);
  const allTones = await identities();
  for (const [id, tone] of Object.entries(firstEight)) assert.equal(allTones[id], tone, 'Adding domains preserves existing identities');
  assert.equal(new Set(Object.values(allTones)).size, 32, 'Do not repeat every eight domains');
  data.domains.domains.reverse();
  data.domains.domains[0].name = '운영 관리';
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  assert.deepEqual(await identities(), allTones, 'Reordering and renaming keep existing domain colors');
  assert.ok(await page.locator('.domain-task-preview').count() > 0, 'Check real populated domain rows');
  for (const [theme, background, foreground] of [['vscode-dark', '#181818', '#cccccc'], ['vscode-light', '#ffffff', '#333333']]) {
    await page.evaluate(({ theme, background, foreground }) => {
      document.body.className = theme;
      for (const [key, value] of Object.entries({ '--vscode-terminal-background': background, '--vscode-editor-background': background, '--vscode-foreground': foreground, '--vscode-editor-foreground': foreground })) document.documentElement.style.setProperty(key, value);
    }, { theme, background, foreground });
    const measured = await tags.evaluateAll((nodes, background) => {
      const ctx = document.createElement('canvas').getContext('2d');
      const luminance = color => {
        ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
          .map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
          .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      };
      return nodes.map(n => {
        const s = getComputedStyle(n), a = luminance(s.color), b = luminance(background);
        return { color: s.color, border: s.borderInlineStartColor, markerWidth: s.borderInlineStartWidth, topWidth: s.borderTopWidth, rightWidth: s.borderRightWidth, bottomWidth: s.borderBottomWidth, background: s.backgroundColor, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
      });
    }, background);
    assert.equal(new Set(measured.map(n => n.border)).size, 32, '32 colors remain available on small identity markers');
    assert.equal(new Set(measured.map(n => n.color)).size, 1, 'Domain titles use the same neutral text color');
    assert.ok(measured.every(n => n.background === 'rgba(0, 0, 0, 0)'), 'Labels preserve the black/light canvas');
    assert.ok(measured.every(n => n.markerWidth === '2px' && n.topWidth === '0px' && n.rightWidth === '0px' && n.bottomWidth === '0px'), 'Only the short left edge carries color');
    assert.ok(measured.every(n => n.contrast >= 4.5), JSON.stringify(measured));
    const roles = await page.locator('.domain-performer-role').evaluateAll(nodes => nodes.map(n => {
      const style = getComputedStyle(n);
      return { border: style.borderTopWidth, color: style.color, expected: getComputedStyle(n.parentElement).getPropertyValue('--af-muted').trim() };
    }));
    assert.ok(roles.every(n => n.border === '0px'), 'Roles have no badge outlines');
    assert.equal(new Set(roles.map(n => n.color)).size, 1, 'Roles use neutral secondary text');
    assert.ok(await page.locator('.domain-row-button').evaluateAll(nodes => nodes.every(n => {
      const style = getComputedStyle(n);
      return style.borderBottomWidth === '1px' && style.borderBottomStyle === 'solid' && style.borderBottomColor !== 'rgba(0, 0, 0, 0)';
    })), 'Domain groups have visible horizontal separators without extra spacing');
    assert.ok(await page.locator('.domain-row-top').evaluateAll(nodes => nodes.every(n => getComputedStyle(n).backgroundColor === 'rgba(0, 0, 0, 0)')), 'No repeated filled heading bands');
    assert.equal(await page.locator('#domain-center').evaluate(n => getComputedStyle(n).backgroundColor), theme === 'vscode-dark' ? 'rgb(24, 24, 24)' : 'rgb(255, 255, 255)');
    for (const width of [800, 360]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.locator('.domain-table').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
      const list = page.locator('.domain-list');
      await list.evaluate(n => { n.scrollTop = 0; });
      await shot(list, `domain-palette-${theme}-${width}-top`);
      await list.evaluate(n => { n.scrollTop = n.scrollHeight; });
      await shot(list, `domain-palette-${theme}-${width}-bottom`);
      await list.evaluate(n => { n.scrollTop = 0; });
    }
  }
  await page.evaluate(() => {
    document.body.className = 'vscode-high-contrast';
    document.documentElement.style.setProperty('--vscode-foreground', '#ffffff');
    document.documentElement.style.setProperty('--vscode-contrastBorder', '#ffff00');
  });
  assert.equal(await tags.first().evaluate(n => getComputedStyle(n).color), 'rgb(255, 255, 255)');
  assert.equal(await tags.first().evaluate(n => getComputedStyle(n).borderInlineStartColor), 'rgb(255, 255, 0)');
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(new Set(await tags.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).color))).size, 1);
  await page.emulateMedia({ forcedColors: 'none' });
  // The palette is not a limit on how many domains can be shown.
  data.domains.domains.push(...Array.from({ length: 8 }, (_, i) => ({ id: `overflow-${i}`, name: `추가 도메인 ${i + 1}` })));
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  assert.equal(await tags.count(), 40);
  const expandedTones = await identities();
  for (const [id, tone] of Object.entries(allTones)) assert.equal(expandedTones[id], tone);
}
module.exports = { checkDomainCenter, checkResolverMenu, checkDomainRequestRendering, checkDomainPalette };
