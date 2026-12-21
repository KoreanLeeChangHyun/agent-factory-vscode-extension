const assert = require('node:assert/strict');
const fs = require('node:fs');

// The work (flow) screen's 5-second task refresh: the host posts only the briefs that changed (project.tasks.delta) and
// the screen applies them to the list it already holds. The checks confirm an addition, a status change and a removal
// show on the delta that carries them, and that a delta the screen cannot apply asks for the whole list instead.
//
// Measurement (not a check): AF_REAL_TASK_ENTRIES names a JSON array of project.tasks entries (the plugin tasks snapshot
// as the host presents it) and AF_REAL_TEAM an optional team-roster JSON. AF_REFRESH_MODE=full posts the whole
// project.tasks message on every refresh (the earlier protocol); delta posts what the host's tracker produces. Each
// refresh changes AF_REFRESH_CHANGED briefs (default 4) the way the live snapshot changes them (a run's updatedAt and
// context usage). The page receives the message text and parses it inside the measured task, as a webview deserializes
// a posted message, then dispatches it; blocking is read from long-animation-frame entries.

const emit = (page, data) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);

async function tracker() {
  const { createTypeScriptImporter } = await import('../support/import-typescript.mjs');
  const { ProjectTaskTracker } = await createTypeScriptImporter()('src/modules/control-center/task-delta.ts');
  return new ProjectTaskTracker();
}

function brief(id, status = 'active') {
  return { id, title: 'Brief ' + id, status, mainAgentId: 'main-a', loopId: 'loop-' + id, workAgentId: 'worker-' + id, phase: 'work-running',
    tasks: [{ id: 'task-' + id, title: 'Task of ' + id, workStatus: status === 'active' ? 'running' : 'completed', workAgentId: 'worker-' + id,
      runs: [{ agentId: 'worker-' + id, runId: 'run-' + id, parentRunId: 'main-run-' + id, role: 'work', status: status === 'active' ? 'running' : 'completed', updatedAt: '2026-12-08T00:00:00Z' }] }] };
}

// One owner chat whose queries each dispatched one brief, so every brief's performer shows under its query.
function chats(ids) {
  return [{ chatId: 'chat-main', title: 'Refresh', sessionRole: 'soloist', sessionNumbers: { 'main-a': 'A01' },
    routes: ids.map(id => ({ messageId: 'm-' + id, producer: 'host', revision: 1, request: 'Query ' + id, agentId: 'main-a', status: 'completed' })),
    outputs: ids.map(id => ({ id: 'o-' + id, producer: 'host', revision: 1, runs: [{ agentId: 'main-a', runId: 'main-run-' + id, messageIds: ['m-' + id], request: 'Query ' + id, status: 'completed', final: true, text: 'dispatched' }] })) }];
}

async function checkControlFlowRefresh(page) {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  await emit(page, { type: 'control.center.project', view: 'flow' });
  await emit(page, { type: 'control.flow.snapshot', chats: chats(['a', 'b', 'c', 'd', 'x']) });
  const track = await tracker();
  const rest = { helperNumbers: {}, team: { status: 'ok', workers: [] }, modelAliases: {}, workerOrder: [], hiddenWorkers: [] };
  const post = async (entries, fields = rest) => {
    const message = track.next(entries, fields);
    await emit(page, message);
    return message;
  };
  // What the work list shows: the running helpers under the owner, and each query line's text.
  // The running helpers under the owner (an ended helper lingers a few seconds with its end state, finished-helpers.cjs).
  const helpers = () => page.evaluate(() => [...document.querySelectorAll('#control-flow [data-tree-key]')]
    .map(el => [JSON.parse(el.dataset.treeKey), el.textContent]).filter(([parts, text]) => parts[1] === 'helper' && text.includes('진행 중')).map(([parts]) => parts[2]).sort());
  const helperText = id => page.evaluate(id => [...document.querySelectorAll('#control-flow [data-tree-key]')]
    .find(el => { const parts = JSON.parse(el.dataset.treeKey); return parts[1] === 'helper' && parts[2] === 'worker-' + id; })?.textContent || '', id);
  const query = id => page.locator('#control-flow [data-tree-key]').filter({ hasText: 'Query ' + id }).first();
  // The first post is the whole list.
  const first = await post([brief('a'), brief('b'), brief('c')]);
  assert.equal(first.type, 'project.tasks');
  assert.deepEqual(await helpers(), ['worker-a', 'worker-b', 'worker-c']);
  // The same read posts the unchanged notice, not a list; the screen keeps what it shows.
  assert.equal((await post([brief('a'), brief('b'), brief('c')])).type, 'project.tasks.unchanged');
  assert.deepEqual(await helpers(), ['worker-a', 'worker-b', 'worker-c']);
  // A line whose brief does not change keeps its element through every delta below.
  await query('a').evaluate(el => { el.__kept = true; });
  // Addition: only the new brief travels; its helper shows on that delta.
  const added = await post([brief('d'), brief('a'), brief('b'), brief('c')]);
  assert.equal(added.type, 'project.tasks.delta');
  assert.deepEqual(added.changed.map(entry => entry.id), ['d']);
  assert.deepEqual(added.order, ['d', 'a', 'b', 'c']);
  assert.ok(Buffer.byteLength(JSON.stringify(added)) < Buffer.byteLength(JSON.stringify([brief('a'), brief('b'), brief('c'), brief('d')])), 'the delta is smaller than the list');
  assert.deepEqual(await helpers(), ['worker-a', 'worker-b', 'worker-c', 'worker-d']);
  // Status change: only that brief travels and its helper line shows the ended run on that delta (an ended helper
  // lingers for a few seconds by design, finished-helpers.cjs).
  const runningText = await helperText('b');
  assert.match(runningText, /진행 중/);
  const changed = await post([brief('d'), brief('a'), brief('b', 'completed'), brief('c')]);
  assert.deepEqual(changed.changed.map(entry => entry.id), ['b']);
  assert.equal(changed.order, undefined, 'an unchanged order is not sent');
  const endedText = await helperText('b');
  assert.ok(endedText && endedText !== runningText && !/진행 중/.test(endedText), 'the helper line shows the new status: ' + endedText);
  // Removal: nothing but the order travels, and the brief's helper leaves the screen on that delta.
  const removed = await post([brief('d'), brief('a'), brief('b', 'completed')]);
  assert.deepEqual(removed.changed, []);
  assert.deepEqual(removed.order, ['d', 'a', 'b']);
  assert.equal(await helperText('c'), '', 'the removed brief leaves the screen: ' + (await helpers()).join(','));
  assert.deepEqual(await helpers(), ['worker-a', 'worker-d']);
  assert.equal(await query('a').evaluate(el => el.__kept === true), true, 'an unchanged line keeps its element');
  // A field beside the list travels alone and clears when the host stops sending it.
  const withoutTeam = await post([brief('d'), brief('a'), brief('b', 'completed')], { ...rest, team: undefined });
  assert.equal(withoutTeam.type, 'project.tasks.delta');
  assert.deepEqual(withoutTeam.changed, []);
  assert.deepEqual(withoutTeam.cleared, ['team']);
  assert.deepEqual(await helpers(), ['worker-a', 'worker-d']);
  // A delta whose base the screen does not hold (a lost message, a reloaded view) is not applied; the screen asks once.
  const requests = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'project.tasks.request').length);
  const before = await requests();
  await emit(page, { type: 'project.tasks.delta', base: 999, version: 1000, order: ['x'], changed: [brief('x')] });
  await emit(page, { type: 'project.tasks.delta', base: 1000, version: 1001, changed: [] });
  assert.deepEqual(await helpers(), ['worker-a', 'worker-d'], 'an unapplicable delta leaves the list as it was');
  assert.equal(await requests(), before + 1, 'the screen asks for the whole list once');
  // The host answers that request with the whole list (project.tasks.request resets its tracker).
  track.reset();
  const full = await post([brief('x'), brief('a')]);
  assert.equal(full.type, 'project.tasks');
  assert.deepEqual(await helpers(), ['worker-a', 'worker-x']);
  // An error keeps the list on screen; the host posts the next read whole, which clears the error.
  await emit(page, { type: 'project.tasks', entries: [], error: 'read failed' });
  track.reset();
  assert.equal((await post([brief('x'), brief('a'), brief('b')])).type, 'project.tasks');
  assert.deepEqual(await helpers(), ['worker-a', 'worker-b', 'worker-x']);
  // The conductor list behind the work screen (#maestro-workspace, hidden in the control center) is not rebuilt while it
  // has no box; once shown it draws the latest list, and it skips refreshes again when hidden.
  const cards = () => page.evaluate(() => [...document.querySelectorAll('#maestro-tasks [data-center-task]')].map(el => el.dataset.centerTask).sort());
  const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const workspace = display => page.evaluate(display => { document.getElementById('maestro-workspace').style.display = display; }, display);
  assert.equal(await page.locator('#maestro-tasks').isVisible(), false, 'the control center keeps the conductor list hidden');
  await post([brief('y'), brief('x'), brief('a'), brief('b')]);
  assert.ok(!(await cards()).includes('y/task-y'), 'a hidden list is not rebuilt on a refresh');
  await workspace('grid'); await frames();
  assert.deepEqual(await cards(), ['a/task-a', 'b/task-b', 'x/task-x', 'y/task-y'], 'a shown list draws the latest records');
  // While shown, each refresh draws at once.
  await post([brief('z'), brief('y'), brief('x'), brief('a'), brief('b')]);
  assert.deepEqual(await cards(), ['a/task-a', 'b/task-b', 'x/task-x', 'y/task-y', 'z/task-z']);
  await workspace('none'); await frames();
  await post([brief('z'), brief('x')]);
  assert.ok((await cards()).includes('y/task-y'), 'hidden again, the list keeps its last drawing');
  await workspace('grid'); await frames();
  assert.deepEqual(await cards(), ['x/task-x', 'z/task-z'], 'shown again, the removal is drawn');
  await workspace('none');
  console.log('Control flow refresh deltas passed');
}

function tick(entries, round, count) {
  // The live snapshot changes a few briefs per refresh, mostly a run's updatedAt and its context usage.
  const next = entries.slice();
  for (let index = 0; index < count; index++) {
    const position = (round * count + index) % next.length;
    const entry = next[position];
    const tasks = entry.tasks.map((task, taskIndex) => taskIndex ? task : { ...task, runs: (task.runs || []).map((run, runIndex) => runIndex ? run
      : { ...run, updatedAt: new Date(Date.UTC(2026, 11, 8, 13, 0, round)).toISOString(), context: { ...(run.context || {}), usedTokens: 1000 + round } }) });
    next[position] = { ...entry, tasks };
  }
  return next;
}

async function measureControlFlowRefresh(page) {
  const file = process.env.AF_REAL_TASK_ENTRIES;
  if (!file) throw new Error('Set AF_REAL_TASK_ENTRIES to a JSON array of project.tasks entries');
  const mode = process.env.AF_REFRESH_MODE || 'delta';
  const changedPerRound = Number(process.env.AF_REFRESH_CHANGED || 4);
  const rounds = Number(process.env.AF_REFRESH_ROUNDS || 10);
  let entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  let team;
  if (process.env.AF_REAL_TEAM) {
    // The host presents the plugin roster through team-presentation.ts before posting it.
    const { createTypeScriptImporter } = await import('../support/import-typescript.mjs');
    const { teamWorkers } = await createTypeScriptImporter()('src/infrastructure/agent-factory/projects/team-presentation.ts');
    team = { status: 'ok', workers: teamWorkers(JSON.parse(fs.readFileSync(process.env.AF_REAL_TEAM, 'utf8'))) };
  }
  const rest = { helperNumbers: {}, ...(team ? { team } : {}), modelAliases: {}, workerOrder: [], hiddenWorkers: [] };
  await page.setViewportSize({ width: 1400, height: 950 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  await emit(page, { type: 'control.center.project', view: 'flow' });
  await page.evaluate(() => {
    window.__frames = [];
    new PerformanceObserver(list => { for (const entry of list.getEntries()) window.__frames.push({ start: entry.startTime, ms: entry.duration, blocking: entry.blockingDuration }); })
      .observe({ type: 'long-animation-frame', buffered: false });
    window.__deliver = text => new Promise(resolve => setTimeout(() => {
      const start = performance.now();
      window.dispatchEvent(new MessageEvent('message', { data: JSON.parse(text) }));
      const sync = performance.now() - start;
      requestAnimationFrame(() => setTimeout(() => resolve({ start, sync }), 0));
    }, 0));
  });
  const track = mode === 'delta' ? await tracker() : undefined;
  const deliver = async message => {
    const text = JSON.stringify(message);
    const { start, sync } = await page.evaluate(text => window.__deliver(text), text);
    await page.waitForTimeout(150);
    const frames = await page.evaluate(start => window.__frames.filter(frame => frame.start + frame.ms >= start), start);
    return { bytes: Buffer.byteLength(text), sync, blocking: frames.reduce((sum, frame) => sum + frame.blocking, 0), frame: Math.max(0, ...frames.map(frame => frame.ms)) };
  };
  // The earlier host serialized the list as the change basis and the whole payload to compare it with the last post.
  const message = list => {
    if (mode === 'delta') return track.next(list, rest);
    const payload = { type: 'project.tasks', entries: list, ...rest };
    JSON.stringify([list]); JSON.stringify(payload);
    return payload;
  };
  const first = await deliver(message(entries));
  const results = [];
  for (let round = 1; round <= rounds; round++) {
    entries = tick(entries, round, changedPerRound);
    // The host's reader returns new objects on every read; AF_REFRESH_SHARED=1 keeps unchanged briefs' objects instead.
    if (process.env.AF_REFRESH_SHARED !== '1') entries = structuredClone(entries);
    const hostStart = performance.now();
    const posted = message(entries);
    const hostMs = performance.now() - hostStart;
    results.push({ ...(await deliver(posted)), hostMs });
  }
  const median = values => { const sorted = values.slice().sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };
  const summary = { mode, entries: entries.length, changedPerRound, rounds, first: { bytes: first.bytes, blockingMs: Math.round(first.blocking), frameMs: Math.round(first.frame) },
    refresh: { bytesMedian: median(results.map(result => result.bytes)), hostMsMedian: +median(results.map(result => result.hostMs)).toFixed(1),
      syncMsMedian: +median(results.map(result => result.sync)).toFixed(1), blockingMsMedian: Math.round(median(results.map(result => result.blocking))),
      blockingMsMax: Math.round(Math.max(...results.map(result => result.blocking))), frameMsMedian: Math.round(median(results.map(result => result.frame))) } };
  console.log('CONTROL_FLOW_REFRESH ' + JSON.stringify(summary));
}

module.exports = { checkControlFlowRefresh, measureControlFlowRefresh };
