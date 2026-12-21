const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { ownerChats } = require('../support/owner-chats.cjs');

// The owner window repaints in place (Human 2026-11-15, message ef2f00f4: "담당자 코드 전수 분석해서 부드럽게좀"): the same
// data twice changes no node, one changed query changes only its line, the moving marks (the activity beat and the helpers'
// three dots) keep running through updates and passing time, and focus, scroll and folds stay where the reader left them.
// The scenario also measures each update (rule-performance: the same work before and after a change), printed as JSON.
const OWNERS = 6, QUERIES = 40, HELPER_OWNERS = 4, HELPERS = 3;
const base = Date.UTC(2026, 10, 15, 1, 0);
const at = minute => new Date(base + minute * 60000).toISOString();
const agent = owner => 'main-' + owner;

function ownerChat(revisions = {}, activities = {}, titles = {}) {
  const sessionNumbers = {}, routes = [], outputs = [];
  for (let owner = 1; owner <= OWNERS; owner++) {
    sessionNumbers[agent(owner)] = 'A0' + owner;
    const runs = [];
    for (let query = 0; query < QUERIES; query++) {
      const messageId = `m-${owner}-${query}`, key = owner + ':' + query, running = query === QUERIES - 1 && owner <= 5;
      const request = titles[key] || `A0${owner} 질의 ${query + 1}: 담당자 창 동작을 확인합니다`;
      routes.push({ messageId, producer: 'host', revision: revisions[key] || 1, request, agentId: agent(owner), status: 'completed', observedAt: at(query) });
      runs.push({ agentId: agent(owner), runId: `run-${owner}-${query}`, messageIds: [messageId], request, model: 'claude-opus-5-5', reasoningEffort: 'high',
        startedAt: at(query), status: running ? 'running' : 'completed', final: !running, text: running ? '' : '답변 ' + (query + 1),
        ...(running ? { activity: { category: 'tool', kind: 'tool', phase: 'started', text: activities[owner] || '담당자 창 코드를 읽고 있습니다' } } : {}) });
    }
    outputs.push({ id: 'out-' + owner, producer: 'host', revision: revisions['out-' + owner] || 1, runs });
  }
  return { chatId: 'chat-owners', title: '지휘자', sessionRole: 'conductor', sessionNumbers, routes, outputs };
}

function helperTasks(startedAt) {
  const helperNumbers = {}, entries = [];
  for (let owner = 1; owner <= HELPER_OWNERS; owner++) {
    helperNumbers[agent(owner)] = {};
    const tasks = [];
    for (let helper = 1; helper <= HELPERS; helper++) {
      const agentId = `helper-${owner}-${helper}`; helperNumbers[agent(owner)][agentId] = helper;
      tasks.push({ id: `t-${owner}-${helper}`, title: `보조 작업 ${helper}`, workStatus: 'running',
        runs: [{ agentId, runId: `hrun-${owner}-${helper}`, parentRunId: `run-${owner}-${QUERIES - 1}`, role: 'work', workProfile: ['work', 'workLight', 'explore'][helper % 3], status: 'running', model: 'claude-sonnet-5-5', startedAt }] });
    }
    entries.push({ id: 'wf-' + owner, mainAgentId: agent(owner), status: 'active', tasks });
  }
  return { type: 'project.tasks', modelAliases: { 'claude-opus-5-5': 'opus-5.5', 'claude-sonnet-5-5': 'sonnet-5.5' }, helperNumbers, entries, team: { status: 'ok', workers: [] } };
}

async function checkOwnerWindowSmooth(page) {
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  // A clock the scenario moves: the activity and helper times advance as they would between real updates.
  await page.evaluate(start => { const now = Date.now.bind(Date); const offset = start - now(); let skew = 0; window.__advance = ms => { skew += ms; }; Date.now = () => now() + offset + skew; }, base + 45 * 60000 + 50000);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'control.center.project', view: 'flow' });
  const display = { count: OWNERS, agentIds: Array.from({ length: OWNERS }, (_, index) => agent(index + 1)), open: OWNERS };
  await page.locator('[data-flow-focus="session-question-limit"]').fill(String(QUERIES));
  // The window's own owner count (the host's owner limit was removed with the conductor, 사용자님 2026-12-20).
  await page.locator('[data-flow-focus="owner-session-limit"]').fill(String(OWNERS));
  await page.evaluate(() => {
    window.__perf = { renders: 0, modelMs: 0, longTasks: [] };
    // Renders are counted where the owner list is built; the model, view and tree time is kept apart from the DOM work.
    const timed = (name, count) => { const original = globalThis[name]; globalThis[name] = function (...args) { const start = performance.now(); try { return original.apply(this, args); } finally { window.__perf.modelMs += performance.now() - start; if (count) window.__perf.renders++; } }; };
    timed('AgentFactoryConductorFlowModel'); timed('AgentFactoryConductorFlowView'); timed('AgentFactoryWorkTree', true);
    new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__perf.longTasks.push(Math.round(entry.duration)); }).observe({ type: 'longtask', buffered: true });
  });
  const initial = await page.evaluate(([chats, tasks, display]) => {
    const start = performance.now();
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'control.flow.snapshot', chats, sessionDisplay: display } }));
    window.dispatchEvent(new MessageEvent('message', { data: tasks }));
    void document.querySelector('.work-tree').offsetHeight;
    return performance.now() - start;
  }, [ownerChats([ownerChat()]), helperTasks(at(42)), display]);
  const tree = page.locator('.work-tree.work-queries');
  await tree.locator('.work-activity-beat').first().waitFor();
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  const shape = await page.evaluate(() => ({ owners: document.querySelectorAll('.work-owner [data-kind="conductor"]').length, queries: document.querySelectorAll('.work-owner [data-kind="request"]').length,
    helpers: document.querySelectorAll('.work-owner [data-kind="helper"]').length, beats: document.querySelectorAll('.work-activity-beat').length, nodes: document.querySelectorAll('#control-flow *').length }));
  assert.deepEqual([shape.owners, shape.queries, shape.helpers], [OWNERS, OWNERS * QUERIES, HELPER_OWNERS * HELPERS], 'Every owner, query and working helper is drawn: ' + JSON.stringify(shape));

  // Counts every node added or removed, attribute and text change under the work tab, and the rows they touched.
  await page.evaluate(() => {
    window.__changes = { nodes: 0, attributes: 0, text: 0, rows: new Set(), names: new Set() };
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'childList') window.__changes.nodes += record.addedNodes.length + record.removedNodes.length;
        else if (record.type === 'attributes') { window.__changes.attributes++; window.__changes.names.add((record.target.className?.baseVal ?? record.target.className) + '@' + record.attributeName); }
        else window.__changes.text++;
        const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        const row = target?.closest?.('[data-tree-key]'); if (row) window.__changes.rows.add(row.dataset.treeKey);
      }
    }).observe(document.getElementById('control-flow'), { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const changes = () => page.evaluate(() => { const value = { ...window.__changes, rows: [...window.__changes.rows], names: [...window.__changes.names] }; window.__changes = { nodes: 0, attributes: 0, text: 0, rows: new Set(), names: new Set() }; return value; });
  const timed = messages => page.evaluate(messages => {
    const start = performance.now();
    for (const data of messages) window.dispatchEvent(new MessageEvent('message', { data }));
    void document.querySelector('.work-tree').offsetHeight;
    return performance.now() - start;
  }, messages);
  await changes();

  // 1. The same snapshot again (the host re-sent it): nothing on screen differs.
  const same = { type: 'control.flow.snapshot', chats: ownerChats([ownerChat()]), sessionDisplay: display };
  const sameMs = await timed([same]);
  const sameChanges = await changes();
  // The same tasks again.
  const sameTasksMs = await timed([helperTasks(at(42))]);
  const sameTasksChanges = await changes();

  // 2. One finished query's text changes: only its line changes.
  const titled = { '3:10': 'A03 질의 11: 제목이 바뀐 질의' };
  const oneMs = await timed([{ type: 'control.flow.snapshot', chats: ownerChats([ownerChat({ '3:10': 2 }, {}, titled)]), sessionDisplay: display }]);
  const oneChanges = await changes();

  // 3. A stream like a working project: each owner's running activity changes in turn while time passes (250 ms per
  // update, so the shown seconds and minutes move), with the requests the host sends alongside.
  // The helpers' three dots light up 1 → 2 → 3 from their first frame: each starts inside its wave (no positive delay that
  // leaves dots 2 and 3 lit and still), 0.2 s behind the dot before it (Human 2026-11-15, message 0d01d165).
  const waves = await page.evaluate(() => [...document.querySelectorAll('.work-pulse')].map(pulse => [...pulse.children].map(dot => {
    const animation = dot.getAnimations()[0], timing = animation.effect.getComputedTiming();
    return { delay: animation.effect.getTiming().delay, duration: timing.duration };
  })));
  assert.equal(waves.length, HELPER_OWNERS * HELPERS, 'Every working helper shows its dots');
  for (const dots of waves) {
    assert.ok(dots.every(dot => dot.delay <= 0), 'No dot waits still before its wave: ' + JSON.stringify(dots));
    assert.ok(dots[1].delay - dots[0].delay > 0 && Math.abs((dots[1].delay - dots[0].delay) - (dots[2].delay - dots[1].delay)) < 1, 'The wave runs one way, 1 → 2 → 3, at even steps: ' + JSON.stringify(dots));
  }
  const helperTime = () => tree.locator('.work-owner-helpers [data-kind="helper"] .work-helper-state').first().textContent();
  const helperTimeBefore = await helperTime();
  const before = await page.evaluate(() => {
    window.__moving = [...document.querySelectorAll('.work-activity-beat, .work-pulse > i')];
    return window.__moving.map(mark => mark.getAnimations()[0]?.currentTime ?? null);
  });
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(metric => [metric.name, metric.value]));
  await page.evaluate(() => { window.__perf.renders = 0; window.__perf.modelMs = 0; window.__perf.longTasks = []; });
  const startMetrics = await metrics();
  const UPDATES = 60, revisions = { ...{ '3:10': 2 } }, activities = {}, durations = [];
  const streamStart = Date.now();
  for (let update = 0; update < UPDATES; update++) {
    const owner = update % 5 + 1;
    revisions['out-' + owner] = (revisions['out-' + owner] || 1) + 1; activities[owner] = `담당자 창 코드를 읽고 있습니다 (${update})`;
    await page.evaluate(() => window.__advance(250));
    durations.push(await timed([{ type: 'control.flow.snapshot', chats: ownerChats([ownerChat(revisions, activities, titled)]), sessionDisplay: display },
      ...(update % 6 === 0 ? [{ type: 'requests.state', requests: [] }] : [])]));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  const streamSeconds = (Date.now() - streamStart) / 1000;
  const endMetrics = await metrics();
  const streamChanges = await changes();
  const kept = await page.evaluate(() => window.__moving.map(mark => ({ connected: mark.isConnected, time: mark.getAnimations()[0]?.currentTime ?? null })));
  const perf = await page.evaluate(() => window.__perf);
  durations.sort((a, b) => a - b);
  const report = {
    scenario: `Chromium, ${OWNERS} owners × ${QUERIES} queries all shown, ${HELPER_OWNERS * HELPERS} working helpers, ${shape.nodes} nodes`,
    initialRenderMs: Math.round(initial),
    sameSnapshot: { ms: +sameMs.toFixed(1), ...sameChanges, rows: sameChanges.rows.length },
    sameTasks: { ms: +sameTasksMs.toFixed(1), ...sameTasksChanges, rows: sameTasksChanges.rows.length },
    oneQuery: { ms: +oneMs.toFixed(1), ...oneChanges, rows: oneChanges.rows },
    stream: { updates: UPDATES, renders: perf.renders, rendersPerSecond: +(perf.renders / streamSeconds).toFixed(1), medianMs: +durations[UPDATES >> 1].toFixed(1), modelMsPerRender: +(perf.modelMs / Math.max(1, perf.renders)).toFixed(1), p95Ms: +durations[Math.floor(UPDATES * 0.95)].toFixed(1), maxMs: +durations.at(-1).toFixed(1),
      taskMs: Math.round((endMetrics.TaskDuration - startMetrics.TaskDuration) * 1000), layouts: endMetrics.LayoutCount - startMetrics.LayoutCount, styleRecalcs: endMetrics.RecalcStyleCount - startMetrics.RecalcStyleCount,
      nodes: streamChanges.nodes, attributes: streamChanges.attributes, text: streamChanges.text, rows: streamChanges.rows.length, longTasks: perf.longTasks.length, longestTaskMs: Math.max(0, ...perf.longTasks) },
    movingMarks: { total: before.length, replaced: kept.filter(mark => !mark.connected).length,
      restarted: kept.filter((mark, index) => mark.connected && before[index] !== null && mark.time !== null && mark.time < before[index]).length }
  };
  console.log('owner-window-smooth ' + JSON.stringify(report));

  assert.deepEqual([sameChanges.nodes, sameChanges.attributes, sameChanges.text], [0, 0, 0], 'The same snapshot twice changes no node: ' + JSON.stringify(sameChanges));
  assert.deepEqual([sameTasksChanges.nodes, sameTasksChanges.attributes, sameTasksChanges.text], [0, 0, 0], 'The same tasks twice change no node: ' + JSON.stringify(sameTasksChanges));
  assert.deepEqual(oneChanges.rows, [JSON.stringify([JSON.stringify(['session', JSON.stringify(['agent', agent(3)])]), JSON.stringify(['message', 'chat-owners-' + agent(3), 'm-3-10'])])],
    'Only the changed query line changes: ' + JSON.stringify(oneChanges.rows));
  assert.equal(await tree.locator('[data-kind="request"] .work-query-title', { hasText: '제목이 바뀐 질의' }).count(), 1, 'The changed query shows its new text');
  // Time passed during the stream (the helpers' minutes moved), and still the same dots kept running.
  assert.notEqual(await helperTime(), helperTimeBefore, 'The helper time moved during the updates: ' + helperTimeBefore);
  const pulses = await page.evaluate(() => window.__moving.map((mark, index) => ({ index, pulse: mark.matches('.work-pulse > i') })).filter(mark => mark.pulse).map(mark => mark.index));
  assert.equal(pulses.length, HELPER_OWNERS * HELPERS * 3, 'Every helper dot was followed');
  assert.ok(pulses.every(index => kept[index].connected), 'The same .work-pulse > i elements stay through passing time');
  assert.ok(pulses.every(index => kept[index].time > before[index]), 'No helper dot animation went back to its start: ' + JSON.stringify(pulses.map(index => [before[index], kept[index].time])));
  report.helperDots = { total: pulses.length, kept: pulses.filter(index => kept[index].connected).length, timeMovedOn: pulses.filter(index => kept[index].time > before[index]).length, time: [helperTimeBefore.trim(), (await helperTime()).trim()] };
  console.log('owner-window-smooth helper-dots ' + JSON.stringify(report.helperDots));
  assert.equal(report.movingMarks.replaced, 0, 'The activity beats and helper dots stay the same elements through updates and passing time');
  assert.equal(report.movingMarks.restarted, 0, 'Their animations keep running instead of starting over');
  // Passing time still shows: the helpers' and owners' minutes moved with the clock.
  assert.match(await tree.locator('.work-owner-helpers [data-kind="helper"] .work-helper-state').first().textContent(), /3분|4분/, 'The helper time follows the clock');

  // 4. Focus, scroll and folds survive updates.
  const viewport = page.locator('.flow-viewport');
  await viewport.evaluate(element => { element.scrollTop = 600; });
  const focusKey = await page.evaluate(() => { const row = [...document.querySelectorAll('.work-owner [data-kind="request"]')][100]; row.focus({ preventScroll: true }); return row.dataset.treeKey; });
  await page.locator('.work-owner').nth(5).locator('.work-fold').click();
  await page.evaluate(() => [...document.querySelectorAll('.work-owner [data-kind="request"]')][100].focus({ preventScroll: true }));
  const scrollBefore = await viewport.evaluate(element => element.scrollTop);
  for (let update = 0; update < 5; update++) {
    const owner = update % 5 + 1;
    revisions['out-' + owner]++; activities[owner] = `포커스 확인 ${update}`;
    await page.evaluate(() => window.__advance(1000));
    await emit({ type: 'control.flow.snapshot', chats: ownerChats([ownerChat(revisions, activities, titled)]), sessionDisplay: display });
    await emit(helperTasks(at(42)));
  }
  assert.equal(await page.evaluate(() => document.activeElement?.dataset?.treeKey), focusKey, 'The focused query keeps focus');
  assert.equal(await viewport.evaluate(element => element.scrollTop), scrollBefore, 'The owner window keeps its scroll position');
  assert.equal(await page.locator('.work-owner').nth(5).getAttribute('data-folded'), '', 'A folded owner stays folded');
  await page.locator('.work-owner').nth(5).locator('.work-fold').click();
  await viewport.evaluate(element => { element.scrollTop = 0; });
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  // The window as the reader sees it by default: five queries per owner.
  await page.locator('[data-flow-focus="session-question-limit"]').fill('5');
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity));
  // Helper kinds are told by their word, not by a colour per kind (helper screens H4; Human 2026-12-03, message 3bd26b1a).
  const roleColors = await page.evaluate(() => [...new Set([...document.querySelectorAll('.work-helper[data-helper-role]')].map(row => row.dataset.helperRole + '=' + getComputedStyle(row.querySelector('.work-helper-name')).color))]);
  if (new Set(roleColors.map(value => value.split('=')[0])).size < 3 || new Set(roleColors.map(value => value.split('=')[1])).size !== 1) throw new Error('helper kinds should share the theme colour: ' + roleColors.join(', '));
  await page.screenshot({ path: path.join(artifactDirectory('media', process.env.AF_OWNER_SMOOTH_DIR), 'owner-window-smooth.png') });
}

module.exports = { checkOwnerWindowSmooth };
