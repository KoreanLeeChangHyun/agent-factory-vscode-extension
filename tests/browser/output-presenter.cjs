const { artifactDirectory } = require('../support/artifact-output.cjs');
const { openControlView } = require('./control-view.cjs');
const assert = require('node:assert/strict');

async function checkOutputPresenter(page) {
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  const run = (runId, request, status, text = '') => ({ agentId: 'main-' + runId, runId, request, status, text,
    messageIds: ['message-' + runId], final: status !== 'running', conflicts: [] });
  const a = run('a', 'First request <script>bad()</script>', 'running');
  a.commentary = 'Checking the first request';
  const b = run('b', 'Second request', 'completed', '**B answer**\n\n- Original result');
  let revision = 0;
  const snapshot = runs => ({ type: 'chat.output', output: { id: 'output-a', producer: 'host-one', revision: ++revision, runs } });
  await emit({ type: 'host.initialize', panelId: 'output', role: 'main', runtimeAvailable: true });
  await emit(snapshot([a, b]));
  const output = page.locator('[data-id="output-a"]');
  assert.equal(await output.count(), 1);
  assert.match(await output.innerText(), /In progress 1/);
  assert.match(await output.locator('[data-run-id="a"] .output-progress').innerText(), /Checking the first request/);
  assert.equal(await output.locator('[data-run-id="b"] strong').innerText(), 'B answer');
  assert.equal(await output.locator('script').count(), 0);
  assert.match(await output.locator('.output-request-title').first().innerText(), /<script>/);

  const choice = run('a', a.request, 'needs-human-decision', 'Proceed with the reviewed change?');
  await emit(snapshot([choice, b]));
  await emit({ type: 'decision.pending', runId: 'a', canApprove: true, approval: { request: choice.text, irreversible: [] } });
  await emit({ type: 'run.state', running: false });
  const button = output.locator('[data-run-id="a"] .decision-actions button');
  assert.equal(await button.count(), 1, 'Decision controls stay bound to their source run');
  await button.click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'decision.approve').at(-1).runId), 'a');
  await emit({ type: 'decision.pending', runId: null });

  const complete = snapshot([run('a', a.request, 'completed', b.text), b]);
  await emit(complete);
  await emit(complete);
  assert.equal(await output.count(), 1);
  // A terminal result cannot silently replace a decision with a contradictory replay.
  assert.match(await output.innerText(), /Conflicting results/);
  assert.match(await output.innerText(), /Proceed with the reviewed change/);

  // A separate batch can deduplicate identical answers without dropping either source.
  const duplicates = { type: 'chat.output', output: { id: 'output-c', producer: 'host-one', revision: 1,
    runs: [run('c', 'Third', 'completed', 'Shared answer'), run('d', 'Fourth', 'completed', 'Shared answer')] } };
  await emit(duplicates);
  const same = page.locator('[data-id="output-c"]');
  assert.equal(await same.locator('.output-response').count(), 2);
  await page.waitForFunction(() => window.saved.timeline.some(item => item.id === 'output-c'));
  assert.equal(await page.evaluate(() => window.saved.timeline.find(item => item.id === 'output-c').presentation.runs[1].text), 'Shared answer');

  const synthesisRuns = [run('s1', 'Storage investigation', 'completed', 'Storage blocks the queue.'),
    run('s2', 'Latency measurement', 'needs-human-decision', 'Approve running the measurement?')];
  const sourceKey = JSON.stringify(synthesisRuns.map(run => [run.agentId, run.runId, run.request, run.status, run.final, run.text, run.conflicts]));
  await emit({ type: 'chat.output', output: { id: 'output-s1', producer: 'host-one', revision: 1, runs: synthesisRuns,
    synthesis: { status: 'ready', sourceKey, text: '**The storage wait explains the queue delay** [1]. Measurement still needs approval [2].' } } });
  const synthesized = page.locator('[data-id="output-s1"]');
  assert.equal(await synthesized.locator('.output-synthesis').count(), 0);
  assert.match(await synthesized.innerText(), /Storage blocks the queue/);
  assert.equal(await synthesized.locator('.output-synthesis .decision-actions').count(), 0);
  assert.equal(await synthesized.locator('[data-run-id="s1"]').isVisible(), true, 'Original evidence is visible');
  assert.equal(await synthesized.locator('details [data-run-id="s2"]').count(), 0, 'Pending questions are never hidden');
  assert.equal(await synthesized.locator('[data-run-id="s2"]').isVisible(), true);
  await emit({ type: 'decision.pending', runId: 's2', canApprove: true, approval: { request: synthesisRuns[1].text, irreversible: [] } });
  await synthesized.locator('[data-run-id="s2"] .decision-actions button').click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'decision.approve').at(-1).runId), 's2');
  await emit({ type: 'decision.pending', runId: null });

  for (const width of [721, 360]) {
    await page.setViewportSize({ width, height: 556 });
    const overflow = await output.evaluate(element => element.scrollWidth > element.clientWidth + 1);
    assert.equal(overflow, false, 'Output fits width ' + width);
  }
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await page.locator('[data-id="output-c"]').waitFor();
  assert.equal(await page.locator('[data-id="output-c"] .output-response').count(), 2);
  assert.match(await page.locator('[data-id="output-a"]').innerText(), /Conflicting results/);
  assert.equal(await page.locator('[data-id="output-s1"] .output-synthesis').count(), 0);
  assert.match(await page.locator('[data-id="output-s1"]').innerText(), /Storage blocks the queue/);
  await checkOutputPlacement(page);
  await checkTurnSeparators(page);
  await checkDirectSessionOutput(page);
  await checkHistoricalEmptySessions(page);
  await checkRelatedConversationGrouping(page);
}

module.exports = { checkOutputPresenter };

async function checkRelatedConversationGrouping(page) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  await emit({ type: 'host.initialize', panelId: 'related-grouping', role: 'main', runtimeAvailable: true });
  const started = (id, text) => ({ type: 'chat.started', id, text, attachments: [], submission: { taskMode: 'orchestrate', runId: 'run-' + id } });
  const output = (id, messageId, runId, request, text) => ({ type: 'chat.output', output: { id, producer: 'host', revision: 1,
    runs: [{ agentId: 'main', runId, request, messageIds: [messageId], status: 'completed', text, final: true, conflicts: [] }] } });
  await emit(started('root-question', 'Original root question'));
  await emit(output('output-root', 'root-question', 'run-root', 'Original root question', 'Original root answer verbatim.'));
  // Place the related question beyond the normal 200-row page while keeping it in the same loaded history.
  for (let index = 0; index < 205; index++) await emit(started('filler-' + index, 'Independent message ' + index));
  await emit({ type: 'chat.route', route: { messageId: 'child-question', producer: 'host', revision: 1,
    observedAt: '2026-11-01T13:40:00Z', status: 'completed', agentId: 'main', displayGroupOutputIds: ['output-root'] } });
  await emit(started('child-question', 'Related follow-up question'));
  await emit(output('output-child', 'child-question', 'run-child', 'Related follow-up question', 'Original follow-up answer verbatim.'));

  const ids = await page.locator('#timeline article[data-id]').evaluateAll(elements => elements.map(element => element.dataset.id));
  const groupedIds = ['root-question', 'output-root', 'child-question', 'output-child'];
  assert.deepEqual(ids.filter(id => groupedIds.includes(id)), groupedIds, 'A related Q&A outside the current 200-event page is shown with its earlier topic root');
  assert.equal(await page.locator('[data-id="root-question"]').getAttribute('data-thread-root'), 'output-root');
  assert.equal(await page.locator('[data-id="output-root"]').getAttribute('data-thread-root'), 'output-root');
  for (const id of ['child-question', 'output-child']) {
    assert.equal(await page.locator('[data-id="' + id + '"]').getAttribute('data-thread-root'), 'output-root');
    assert.equal(await page.locator('[data-id="' + id + '"]').evaluate(element => element.classList.contains('message-thread-reply')), true);
  }
  assert.equal(await page.locator('[data-id="filler-204"]').getAttribute('data-thread-root'), null, 'Unrelated messages stay outside the group');
  assert.match(await page.locator('[data-id="output-root"]').innerText(), /Original root answer verbatim\./);
  assert.match(await page.locator('[data-id="output-child"]').innerText(), /Original follow-up answer verbatim\./);
  await page.waitForFunction(() => window.saved.messageRoutes?.['child-question']?.displayGroupOutputIds?.[0] === 'output-root'
    && window.saved.timeline.some(item => item.id === 'output-child'));
  const saved = await page.evaluate(() => ({ routes: window.saved.messageRoutes,
    childAnswer: window.saved.timeline.find(item => item.id === 'output-child').presentation.runs[0].text }));
  assert.deepEqual(saved.routes['child-question'].displayGroupOutputIds, ['output-root']);
  assert.equal(saved.childAnswer, 'Original follow-up answer verbatim.', 'Layout grouping preserves the saved answer string');
  for (const width of [721, 360]) {
    await page.setViewportSize({ width, height: 600 });
    for (const id of ['child-question', 'output-child']) {
      assert.equal(await page.locator('[data-id="' + id + '"]').evaluate(element => element.scrollWidth > element.clientWidth + 1), false,
        'Related thread item fits at ' + width);
    }
  }
}

async function checkMessageFlow(page) {
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const route = { messageId: 'flow-message', producer: 'host', revision: 1, observedAt: '2026-10-16T14:20:00Z',
    request: '입력 큐 진행 상태를 확인해 주세요.', status: 'completed', model: 'gpt-router', agentId: 'main-input-queue',
    topic: '입력 큐', selection: 'existing', explanation: '입력 큐의 기존 질문과 연결됩니다. <script>bad()</script>' };
  const run = { agentId: 'main-input-queue', runId: 'flow-run', request: route.request, messageIds: ['flow-message'],
    status: 'running', model: 'gpt-main', text: '', final: false, conflicts: [] };
  const output = { id: 'flow-output', producer: 'host', revision: 1, runs: [run], editor: { status: 'skipped', reason: 'single-source' } };
  await emit({ type: 'chat.route', route });
  await emit({ type: 'chat.started', id: route.messageId, text: route.request, attachments: [], submission: { runId: run.runId } });
  await emit({ type: 'chat.output', output });
  assert.equal(await page.locator('[data-id="flow-message"]').count(), 1);
  assert.equal(await page.locator('.message-flow').count(), 0, 'chat shows no flow stages or navigation');
  assert.equal(await page.getByRole('button', { name: '컨트롤 센터에서 보기' }).count(), 0);
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  // The host opens the message-flow editor for a flow selection; this page plays that editor.
  await emit({ type: 'control.center.project', view: 'flow' });
  const board = page.locator('#control-flow');
  const second = { ...run, agentId: 'main-storage', runId: 'second', request: '저장소 점검', messageIds: ['second-message'], text: '저장소 결과', final: true, status: 'failed' };
  const waiting = ['wait-1', 'wait-2', 'wait-3'].map(messageId => ({ ...route, messageId, request: messageId }));
  let chats = [{ chatId: 'chat', title: '분배 확인', routes: [route, ...waiting,
    { ...route, messageId: 'second-message', agentId: 'main-storage', topic: '저장소' }], outputs: [output,
    { id: 'output-second', producer: 'host', revision: 1, runs: [second], editor: { status: 'skipped', reason: 'single-source' } }] }];
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ type: 'control.flow.selection', chatId: 'chat', messageId: 'flow-message' });
  assert.equal(await board.isVisible(), true);
  assert.equal(await board.locator('.flow-message, .flow-records').count(), 0, 'The conductor tab has no appended processing records');
  assert.equal(await board.locator('.flow-node[data-kind="request"]').count(), 1, 'External selection isolates the recorded request path');
  assert.match(await board.locator('.flow-node-detail dl').innerText(), /main-input-queue/);
  assert.equal(await board.locator('script').count(), 0);
  await page.keyboard.press('Escape');
  const finished = { ...run, status: 'completed', final: true, text: '큐 결과 원문' };
  const runs = [second, finished]; // Opposite to the cached group order: citations must remain valid.
  const sourceKey = JSON.stringify(runs.map(run => [run.agentId, run.runId, run.request, run.status, run.final, run.text, run.conflicts]));
  chats = [{ ...chats[0], outputs: [{ ...output, id: 'output-second', revision: 2, runs,
    editor: { status: 'completed', model: 'gpt-editor' },
    synthesis: { status: 'ready', sourceKey, text: '저장소 점검은 실패했고 [1], 입력 큐 결과는 확인됐습니다 [2].' } }] }];
  await emit({ type: 'control.flow.snapshot', chats });
  const answer = board.locator('.flow-node[data-kind="output"]');
  await answer.focus(); await page.keyboard.press('Enter');
  assert.equal(await board.locator('.flow-node-detail').isVisible(), true);
  assert.equal(await board.locator('.flow-sources').count(), 0, 'Full source records belong to logs, not beneath the graph');
  await board.locator('.flow-node-detail').getByRole('button', { name: '로그', exact: true }).click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'control.logs.open').at(-1).runId), 'second');
  await page.keyboard.press('Escape');
  const fs = require('node:fs'), path = require('node:path');
  const evidence = artifactDirectory('message-flow');
  fs.mkdirSync(evidence, { recursive: true });
  for (const width of [721, 465, 360]) {
    await page.setViewportSize({ width, height: 556 });
    assert.equal(await board.evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'board fits ' + width);
    await page.screenshot({ path: path.join(evidence, 'control-flow-' + width + '.png') });
  }
  await openControlView(page, 'logs');
  assert.equal(await board.isVisible(), false);
  await openControlView(page, 'flow');
  assert.equal(await board.isVisible(), true);
  await page.reload();
  await emit({ type: 'control.flow.snapshot', chats: [{ chatId: 'chat', title: '복원', routes: [{ ...route, status: 'running', restored: true }],
    outputs: [{ ...output, restored: true }] }] });
  await openControlView(page, 'flow');
  assert.equal(await board.locator('.flow-node[data-kind="conductor"]').getAttribute('data-status'), 'unknown');
  assert.equal(await board.locator('.flow-node[data-kind="request"]').getAttribute('data-status'), 'unknown');
  await emit({ type: 'control.flow.snapshot', chats: [{ chatId: 'chat', title: '복원', routes: [route], outputs: [output] }] });
  assert.equal(await board.locator('.flow-node[data-kind="conductor"]').getAttribute('data-status'), 'running');
  assert.equal(await board.locator('.flow-node[data-kind="request"]').getAttribute('data-status'), 'running');
  await emit({ type: 'requests.state', requests: [{ id: JSON.stringify(['message', 'chat', 'flow-message']), stage: 'running', next: 'conductor', reason: 'conductor-running' }] });
  const liveChats = [{ chatId: 'chat', title: '현재 활동', routes: [route], outputs: [{ ...output, revision: 2,
    runs: [{ ...run, commentary: '레이아웃을 확인하고 있습니다.', activity: { id: 'read', phase: 'started', text: 'timeline.css 읽는 중 <script>bad()</script>' } }] }] }];
  await emit({ type: 'control.flow.snapshot', chats: liveChats });
  for (const width of [1280, 465, 360]) {
    await page.setViewportSize({ width, height: 556 });
    const current = board.locator('.flow-node-current-activity');
    assert.equal(await current.count(), 1, 'current activity stays visible alongside tracking metadata');
    assert.match(await current.textContent(), /timeline.css/);
    const fits = await current.evaluate(text => {
      const bounds = text.getBoundingClientRect(), row = text.closest('g').querySelector('rect').getBoundingClientRect();
      const others = [...text.closest('g').querySelectorAll(':scope > text')].filter(node => node !== text).map(node => node.getBoundingClientRect());
      return bounds.left >= row.left && bounds.right <= row.right + 1 && bounds.bottom <= row.bottom && others.every(other => other.bottom <= bounds.top + 1);
    });
    assert.equal(fits, true, 'activity fits without overlapping at ' + width);
    await page.screenshot({ path: path.join(evidence, 'current-activity-' + width + '.png') });
  }
  assert.equal(await board.locator('script').count(), 0);
  await emit({ type: 'control.flow.snapshot', chats: [{ ...liveChats[0], outputs: [{ ...output, revision: 3, runs: [{ ...run, status: 'completed', final: true, text: '완료' }] }] }] });
  assert.equal(await board.locator('.flow-node-current-activity').count(), 0, 'ended work has no current activity row');
}
module.exports.checkMessageFlow = checkMessageFlow;

// Answer blocks follow the message they answer even when the host publishes the output before the acceptance,
// and a consolidated output moves under the latest message that joined it.
async function checkOutputPlacement(page) {
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  const own = id => /^(m\d+|output-r\d+)$/.test(id);
  // The fixture page starts with sample history; only this check's messages and outputs are compared.
  const order = () => page.evaluate(() => [...document.querySelectorAll('#timeline article[data-id]')].map(element => element.dataset.id)).then(ids => ids.filter(own));
  const domOrder = order;
  const run = (runId, messageId, status = 'running', text = '') => ({ agentId: 'main-' + runId, runId, request: 'question ' + messageId, messageIds: [messageId], status, text, final: status !== 'running', conflicts: [] });
  let revision = 0;
  const output = (id, runs) => ({ type: 'chat.output', output: { id, producer: 'host-one', revision: ++revision, runs } });
  const started = id => ({ type: 'chat.started', id, text: 'question ' + id, attachments: [], submission: { taskMode: 'orchestrate', businessMode: 'normal', goal: false, runId: 'r' + id.slice(1) } });
  await emit({ type: 'host.initialize', panelId: 'placement', role: 'main', runtimeAvailable: true });
  await emit(output('output-r1', [run('r1', 'm1')]));
  await emit(started('m1'));
  assert.deepEqual(await order(), ['m1'], 'an empty output stays in state without a placeholder row');
  await emit({ type: 'chat.assistant', runId: 'r1', phase: 'commentary', text: 'thinking about m1' });
  await emit(output('output-r1', [run('r1', 'm1', 'completed', 'answer one')]));
  const tail = await page.evaluate(() => [...document.querySelectorAll('#timeline article[data-id]')].slice(-3).map(element => [element.dataset.id, element.classList.contains('message-commentary')]));
  assert.deepEqual([tail[0][0], tail[1][1], tail[2][0]], ['m1', true, 'output-r1'], 'the final answer sits after the activity of its own turn');
  await emit(started('m2'));
  await emit(output('output-r2', [run('r2', 'm2', 'completed', 'answer two')]));
  assert.deepEqual(await order(), ['m1', 'output-r1', 'm2', 'output-r2']);
  // A third message joins the first output before its acceptance arrives: nothing moves yet.
  await emit(output('output-r1', [run('r1', 'm1', 'completed', 'answer one'), run('r3', 'm3')]));
  assert.deepEqual(await order(), ['m1', 'output-r1', 'm2', 'output-r2']);
  await emit(started('m3'));
  assert.deepEqual(await order(), ['m1', 'm2', 'output-r2', 'm3', 'output-r1'], 'the consolidated output moves under the latest message it answers');
  await page.waitForFunction(() => window.saved.timeline.some(entry => entry.id === 'm3'));
  assert.deepEqual(await page.evaluate(() => window.saved.timeline.map(entry => entry.id).filter(id => /^(m\d+|output-r\d+)$/.test(id))), ['m1', 'm2', 'output-r2', 'm3', 'output-r1'], 'the saved state keeps the same order');
  await emit(output('output-r1', [run('r1', 'm1', 'completed', 'answer one'), run('r3', 'm3', 'completed', 'answer three')]));
  assert.match(await page.locator('[data-id="output-r1"]').innerText(), /답변 2/);
  assert.equal(await page.locator('[data-id="output-r1"] [data-run-id="r3"]').count(), 1);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await page.locator('[data-id="output-r1"]').waitFor();
  assert.deepEqual(await domOrder(), ['m1', 'm2', 'output-r2', 'm3', 'output-r1'], 'the order survives reload');
  // Observed 2026-10-18: the acceptance of delegated work was rewritten by the Editor after the work report had arrived,
  // and the rewrite moved the acceptance under the report, so the chat ended on "still running". An answer keeps its
  // place before a later answer to the same message and moves only past its own turn's rows.
  const activity = (runId, step) => ({ type: 'run.activity', id: runId + ':exec-' + step, category: 'command', phase: 'completed', text: 'step ' + step });
  await emit(started('m4'));
  await emit(output('output-r4', [run('r4', 'm4')]));
  await emit(activity('r4', 1));
  await emit(output('output-r4', [run('r4', 'm4', 'completed', 'accepted, the work runs in the background')]));
  await emit(activity('r5', 1));
  await emit(output('output-r5', [{ ...run('r5', 'm4', 'completed', 'the work report'), messageIds: [] }]));
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#timeline [data-id]')].map(element => element.dataset.id)
    .filter(id => /^(m4|output-r[45]|r[45]:exec-\d)$/.test(id)));
  const placed = ['m4', 'r4:exec-1', 'output-r4', 'r5:exec-1', 'output-r5'];
  assert.deepEqual(await rows(), placed);
  await emit({ type: 'chat.output', output: { id: 'output-r4', producer: 'host-one', revision: ++revision, runs: [run('r4', 'm4', 'completed', 'accepted, the work runs in the background')],
    editor: { status: 'ready' }, synthesis: { status: 'ready', text: 'The work was handed over.', sourceKey: undefined } } });
  assert.deepEqual(await rows(), placed, 'a rewritten acceptance stays above the later report');

  // The routed session is marked on the user's message, not announced in the reply.
  const primary = 'main-d8e4d06a-deb7-4adb-84b3-b10280342c72';
  const route = (messageId, status, agentId, revision) => ({ type: 'chat.route', route: { messageId, producer: 'host-one', revision, observedAt: '2026-10-17T07:00:00Z', status, ...(agentId ? { agentId } : {}) } });
  await emit(route('m4', 'running', undefined, 1));
  await emit(route('m4', 'completed', primary, 2));
  await emit(started('m4'));
  const mark = page.locator('[data-id="m4"] .message-assignment');
  assert.equal(await mark.innerText(), '배정 완료 · main-d8e4d06a');
  assert.equal(await mark.getAttribute('title'), primary, 'the full session ID stays available on hover');
  await emit(route('m4', 'completed', primary + '-c1', 3));
  assert.equal(await mark.innerText(), '배정 완료 · main-d8e4d06a-c1', 'a later distribution to a free session updates the mark');
  await emit(route('m5', 'failed', undefined, 1));
  await emit(started('m5'));
  assert.equal(await page.locator('[data-id="m5"] .message-assignment').count(), 0, 'no mark without a completed assignment');
  assert.equal(await page.locator('.message-flow').count(), 0, 'the chat still shows no flow stages');
  assert.equal(await mark.evaluate(element => element.closest('article').querySelectorAll('.message-assignment').length), 1);
  await page.setViewportSize({ width: 360, height: 556 });
  assert.equal(await mark.evaluate(element => element.scrollWidth <= element.closest('article').clientWidth), true, 'the mark fits a narrow chat');
  if (process.env.ASSIGNMENT_SCREENSHOT) await page.screenshot({ path: process.env.ASSIGNMENT_SCREENSHOT });
  await page.waitForFunction(agentId => window.saved.messageRoutes?.m4?.agentId === agentId, primary + '-c1');
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await page.locator('[data-id="m4"] .message-assignment').waitFor();
  assert.equal(await page.locator('[data-id="m4"] .message-assignment').innerText(), '배정 완료 · main-d8e4d06a-c1', 'the mark survives reload');
}
module.exports.checkOutputPlacement = checkOutputPlacement;

// Two sessions answer at the same time: each run's rows stay in its own message's turn, and the only line in the
// chat opens each turn, never between a message and its own answer.
async function checkTurnSeparators(page) {
  // Start from an empty conversation rather than the fixture page's sample history.
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [] })));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  await emit({ type: 'host.initialize', panelId: 'turns', role: 'main', runtimeAvailable: true });
  const started = (id, runId, text) => ({ type: 'chat.started', id, text, attachments: [], submission: { taskMode: 'orchestrate', businessMode: 'normal', goal: false, runId } });
  const activity = (runId, item, title, phase = 'completed') => ({ type: 'run.activity', id: `${runId}:${item}`, category: 'tool', phase, text: title, title, kind: 'think' });
  const output = (runId, messageId, agentId, text) => ({ type: 'chat.output', output: { id: `output-${runId}`, producer: 'host', revision: text ? 2 : 1,
    runs: [{ agentId, runId, request: messageId, messageIds: [messageId], status: text ? 'completed' : 'running', text: text || '', final: Boolean(text), conflicts: [] }] } });
  await emit({ type: 'chat.route', route: { messageId: 'turn-a', producer: 'host', revision: 1, observedAt: '2026-10-17T12:00:00Z', status: 'completed', agentId: 'main-d8e4d06a-deb7-4adb-84b3-b10280342c72' } });
  await emit({ type: 'chat.route', route: { messageId: 'turn-b', producer: 'host', revision: 1, observedAt: '2026-10-17T12:00:00Z', status: 'completed', agentId: 'main-d8e4d06a-deb7-4adb-84b3-b10280342c72-c1' } });
  await emit(started('turn-a', 'run-a', '1부터 40까지 표로 정리해 주세요.'));
  await emit(output('run-a', 'turn-a', 'main-a'));
  await emit(started('turn-b', 'run-b', '물이 끓는 온도를 알려 주세요.'));
  await emit(output('run-b', 'turn-b', 'main-b'));
  // Rows of both sessions arrive interleaved.
  await emit(activity('run-a', 'think-1', '생각함'));
  await emit(activity('run-b', 'think-1', '생각함'));
  await emit({ type: 'chat.assistant', runId: 'run-a', phase: 'commentary', text: '표를 만드는 중입니다.' });
  await emit(output('run-b', 'turn-b', 'main-b', '물은 1기압에서 섭씨 100도에서 끓습니다.'));
  await emit(activity('run-a', 'think-2', '생각함'));
  await emit(output('run-a', 'turn-a', 'main-a', '| 숫자 | 짝수 | 3의 배수 |\n|---|---|---|\n| 1 | 아니오 | 아니오 |'));
  const order = await page.evaluate(() => [...document.querySelectorAll('#timeline article[data-id]')].map(element =>
    element.classList.contains('message-user') ? 'user:' + element.dataset.id
      : element.dataset.id.startsWith('output-') ? 'answer:' + element.dataset.id.slice(7)
      : element.classList.contains('message-commentary') ? 'commentary' : 'row:' + element.dataset.id));
  assert.deepEqual(order, ['user:turn-a', 'row:run-a:think-1', 'commentary', 'row:run-a:think-2', 'answer:run-a',
    'user:turn-b', 'row:run-b:think-1', 'answer:run-b'], 'each session writes only inside its own turn');
  const lines = await page.evaluate(() => [...document.querySelectorAll('#timeline article[data-id]')].map(element => ({
    id: element.dataset.id, before: getComputedStyle(element, '::before').borderTopStyle, top: getComputedStyle(element).borderTopStyle })));
  assert.deepEqual(lines.filter(line => line.before === 'solid' || line.top === 'solid').map(line => line.id), ['turn-b'], 'one line, opening the second turn');
  // Messages paint with containment, which clips anything drawn outside the box unless a clip margin covers it.
  const clip = await page.evaluate(() => getComputedStyle(document.querySelector('#timeline article[data-id="turn-b"]')).overflowClipMargin);
  assert.notEqual(clip, '0px', 'the separator above the box stays painted');
  const session = 'main-d8e4d06a-deb7-4adb-84b3-b10280342c72-c1';
  const assign = (id, agentId, revision = 1) => ({ type: 'chat.route', route: { messageId: id, producer: 'host', revision, observedAt: '2026-10-20T17:15:00Z', status: 'completed', agentId } });
  await emit(assign('turn-c', session));
  await emit(started('turn-c', 'run-c', '같은 세션의 후속 질문입니다.'));
  await emit(output('run-c', 'turn-c', session, '후속 답변입니다.'));
  const continuation = page.locator('[data-id="turn-c"]');
  assert.equal(await continuation.evaluate(element => getComputedStyle(element, '::before').content), 'none');
  assert.equal(await continuation.locator('.message-assignment').count(), 0, 'one assignment header for consecutive turns in one session');
  assert.equal(await page.locator('[data-id="turn-b"] .message-assignment').count(), 1);
  await emit(assign('turn-c', 'different-session', 2));
  assert.equal(await continuation.locator('.message-assignment').count(), 1, 'a changed route splits the group on rerender');
  await emit(assign('turn-c', session, 3));
  assert.equal(await continuation.locator('.message-assignment').count(), 0);
  await emit(assign('turn-d', 'main-d8e4d06a-deb7-4adb-84b3-b10280342c72'));
  await emit(started('turn-d', 'run-d', '앞서 사용한 세션으로 돌아옵니다.'));
  assert.equal(await page.locator('[data-id="turn-d"]').evaluate(element => getComputedStyle(element, '::before').borderTopStyle), 'solid', 'returning after another session starts a new group');
  const evidence = artifactDirectory('message-flow');
  require('node:fs').mkdirSync(evidence, { recursive: true });
  for (const width of [465, 721]) {
    await page.setViewportSize({ width, height: 640 });
    await page.screenshot({ path: require('node:path').join(evidence, `turn-separators-${width}.png`) });
  }
}
module.exports.checkTurnSeparators = checkTurnSeparators;

async function checkDirectSessionOutput(page) {
  const fs = require('node:fs'), path = require('node:path');
  const directory = artifactDirectory('performer-session-output', process.env.AF_DIRECT_OUTPUT_ARTIFACT_DIR);
  fs.mkdirSync(directory, { recursive: true });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ ...window.saved,
    timeline: [], pendingRequests: [], messageRoutes: {}, pendingDecisionRunId: null, orchestrateMode: true })));
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  await emit({ type: 'host.initialize', panelId: 'direct-tools', role: 'main', runtimeAvailable: true });
  const request = '도구 테스트 해보셈';
  const run = { agentId: 'main-direct', runId: 'direct-tool-run', request, messageIds: ['direct-message'], taskMode: 'direct',
    status: 'running', text: '', final: false, conflicts: [] };
  let revision = 0;
  const output = value => emit({ type: 'chat.output', output: { id: 'direct-output', producer: 'direct-host', revision: ++revision, runs: [value] } });
  await emit({ type: 'chat.started', id: 'direct-message', text: request, attachments: [], submission: { taskMode: 'direct', runId: run.runId } });
  await output(run);
  const reply = page.locator('[data-id="direct-output"]');
  assert.equal(await reply.isVisible(), false, 'an empty direct response has no visible request placeholder');
  assert.equal(await reply.locator('.output-request, .output-request-title').count(), 0);
  const activity = { type: 'run.activity', id: run.runId + ':tool', category: 'command', phase: 'started', text: 'pwd' };
  await emit(activity);
  assert.equal(await page.locator(`[data-id="${activity.id}"]`).isVisible(), true, 'tool activity remains visible while the answer is empty');
  const shot = async (name, width = 780) => {
    await page.setViewportSize({ width, height: 556 });
    await page.evaluate(async () => { await document.fonts.ready; const timeline = document.getElementById('timeline'); timeline.scrollTop = timeline.scrollHeight; });
    await page.screenshot({ path: path.join(directory, name) });
  };
  await shot('waiting.png');
  await output({ ...run, commentary: '파일 목록을 확인하고 있습니다.' });
  assert.equal(await reply.isVisible(), true);
  assert.equal(await reply.locator('.output-progress').innerText(), '파일 목록을 확인하고 있습니다.');
  assert.doesNotMatch(await reply.innerText(), /요청 1|도구 테스트 해보셈/);
  await output({ ...run, text: '도구 실행 결과를 확인' });
  assert.equal(await reply.innerText(), '도구 실행 결과를 확인');
  await shot('streaming.png');
  await emit({ ...activity, phase: 'completed', output: '/sandbox' });
  await output({ ...run, status: 'completed', final: true, text: '도구 실행 결과를 확인했습니다.' });
  assert.equal(await reply.innerText(), '도구 실행 결과를 확인했습니다.');
  await shot('completed-small.png', 360);

  // Older saved outputs have no mode field; use their own message, not the current composer selection.
  await emit({ type: 'chat.started', id: 'legacy-direct', text: '이전 직접 대화', attachments: [], submission: { taskMode: 'direct', runId: 'legacy-run' } });
  const legacy = { ...run, runId: 'legacy-run', taskMode: undefined, request: '이전 직접 대화', messageIds: ['legacy-direct'], text: '이전 답변을 이어갑니다.' };
  await emit({ type: 'chat.output', output: { id: 'legacy-output', producer: 'direct-host', revision: 1, runs: [legacy] } });
  assert.equal(await page.locator('[data-id="legacy-output"] .output-request').count(), 0);

  for (const status of ['failed', 'cancelled', 'unknown']) {
    await emit({ type: 'chat.output', output: { id: 'direct-' + status, producer: 'direct-host', revision: 1,
      runs: [{ ...run, runId: 'run-' + status, status, final: status !== 'unknown' }] } });
    const notice = page.locator(`[data-id="direct-${status}"] .output-session-status`);
    assert.equal(await notice.isVisible(), true, status + ' remains visible without a request heading');
    assert.ok((await notice.innerText()).trim());
  }
  const question = { ...run, runId: 'direct-question', status: 'needs-human-decision', final: true, text: '진행할까요?' };
  await emit({ type: 'chat.output', output: { id: 'question-output', producer: 'direct-host', revision: 1, runs: [question] } });
  await emit({ type: 'decision.pending', runId: question.runId, canApprove: true, approval: { request: question.text, irreversible: [] } });
  const decision = page.locator('[data-id="question-output"]');
  assert.match(await decision.innerText(), /진행할까요/);
  assert.equal(await decision.locator('.output-request').count(), 0);
  await decision.locator('.decision-actions button').click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'decision.approve').at(-1).runId), question.runId);
  await emit({ type: 'decision.pending', runId: null });
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  assert.equal(await page.locator('[data-id="legacy-output"] .output-request').count(), 0, 'restoring direct output adds no task heading');
  assert.equal(await page.locator('[data-id="direct-output"]').innerText(), '도구 실행 결과를 확인했습니다.');

  // Conductor mode: a single answer under its message repeats neither "요청 1 · 실행 중" nor the request text.
  const hire = '도메인별로 수행자 고용 해보셈';
  const conducted = { ...run, runId: 'conductor-run', taskMode: 'orchestrate', request: hire, messageIds: ['conductor-message'] };
  await emit({ type: 'chat.started', id: 'conductor-message', text: hire, attachments: [], submission: { taskMode: 'orchestrate', runId: conducted.runId } });
  const conductor = value => emit({ type: 'chat.output', output: { id: 'conductor-output', producer: 'conductor-host', revision: ++revision, runs: [value] } });
  await conductor(conducted);
  const answer = page.locator('[data-id="conductor-output"]');
  assert.equal(await answer.isVisible(), false, 'an empty conductor answer has no visible request placeholder');
  await conductor({ ...conducted, commentary: '기존 도메인마다 수행자 한 명씩 준비하는 범위로 진행하겠습니다.' });
  assert.equal(await answer.locator('.output-request, .output-request-title, .output-session-status').count(), 0);
  assert.equal(await answer.innerText(), '기존 도메인마다 수행자 한 명씩 준비하는 범위로 진행하겠습니다.');
  await shot('conductor-running.png');
  await conductor({ ...conducted, status: 'failed', final: true, text: '' });
  assert.equal(await answer.locator('.output-session-status').isVisible(), true, 'a failed conductor answer keeps its status');
}

async function checkHistoricalEmptySessions(page) {
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, data);
  await emit({ type: 'control.center.project', view: 'flow' });
  const chats = Array.from({ length: 30 }, (_, i) => ({ chatId: 'internal-chat-' + i, title: '지휘자', routes: [],
    outputs: [{ id: 'internal-output-' + i, producer: 'old', revision: 1, runs: [{ agentId: 'main-internal-' + i,
      runId: 'internal-run-' + i, request: '', messageIds: [], status: 'running', text: '', final: false, conflicts: [] }] }] }));
  const own = (id, sessionRole = 'conductor') => ({ chatId: 'chat-' + id, title: '지휘자', sessionRole,
    routes: [{ messageId: id, agentId: 'main-' + id, status: 'completed', request: '원문 질문 ' + id }],
    outputs: [{ id: 'output-' + id, producer: 'host', revision: 1, editor: { status: 'running' }, delivery: 'pending',
      synthesis: { status: 'ready', text: 'Changed answer' }, runs: [{ agentId: 'main-' + id, runId: 'run-' + id,
        messageIds: [id], request: '원문 질문 ' + id, status: 'completed', text: 'Original ' + id, final: true, conflicts: [], taskMode: 'direct' }] }] });
  chats.push(own('a'), own('b'), own('solo', 'soloist'));
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ type: 'project.tasks', entries: [], team: { status: 'ok', workers: [] } });
  const rows = page.locator('.flow-graph .work-session[data-kind="conductor"]');
  assert.equal(await rows.count(), 2, 'Only sessions with a user query appear; soloist and internal records do not create waiting rows');
  assert.equal(await page.locator('.flow-graph [data-session-id^="main-internal-"]').count(), 0);
  const titles = await rows.locator('.work-session-name').allTextContents();
  // Both sessions remain distinct even though their saved names match.
  assert.equal(new Set(titles).size, 2);
  const recorded = await page.evaluate(chats => {
    const model = window.AgentFactoryConductorFlowModel({ chats });
    return { sessions: model.nodes.filter(item => item.kind === 'conductor').length,
      source: model.nodes.find(item => item.kind === 'output' && item.runId === 'run-a')?.resultText };
  }, chats);
  assert.equal(recorded.sessions, 33, 'All historical records remain available in the underlying projection');
  assert.equal(recorded.source, 'Original a');
  await page.screenshot({ path: require('node:path').join(artifactDirectory('original-answer-layout'), 'historical-sessions.png') });
}
