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
  assert.match(await same.innerText(), /Same response as request 1/);
  await page.waitForFunction(() => window.saved.timeline.some(item => item.id === 'output-c'));
  assert.equal(await page.evaluate(() => window.saved.timeline.find(item => item.id === 'output-c').presentation.runs[1].text), 'Shared answer');

  const synthesisRuns = [run('s1', 'Storage investigation', 'completed', 'Storage blocks the queue.'),
    run('s2', 'Latency measurement', 'needs-human-decision', 'Approve running the measurement?')];
  const sourceKey = JSON.stringify(synthesisRuns.map(run => [run.agentId, run.runId, run.request, run.status, run.final, run.text, run.conflicts]));
  await emit({ type: 'chat.output', output: { id: 'output-s1', producer: 'host-one', revision: 1, runs: synthesisRuns,
    synthesis: { status: 'ready', sourceKey, text: '**The storage wait explains the queue delay** [1]. Measurement still needs approval [2].' } } });
  const synthesized = page.locator('[data-id="output-s1"]');
  assert.equal(await synthesized.locator('.output-synthesis strong').innerText(), 'The storage wait explains the queue delay');
  assert.equal(await synthesized.locator('.output-synthesis .decision-actions').count(), 0);
  assert.equal(await synthesized.locator('details [data-run-id="s1"]').count(), 1, 'Original evidence is retained');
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
  assert.match(await page.locator('[data-id="output-c"]').innerText(), /Same response as request 1/);
  assert.match(await page.locator('[data-id="output-a"]').innerText(), /Conflicting results/);
  assert.match(await page.locator('[data-id="output-s1"] .output-synthesis').innerText(), /storage wait explains/);
  await checkOutputPlacement(page);
}

module.exports = { checkOutputPresenter };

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
  const board = page.locator('#control-flow');
  const second = { ...run, agentId: 'main-storage', runId: 'second', request: '저장소 점검', messageIds: ['second-message'], text: '저장소 결과', final: true, status: 'failed' };
  const waiting = ['wait-1', 'wait-2', 'wait-3'].map(messageId => ({ ...route, messageId, request: messageId }));
  let chats = [{ chatId: 'chat', title: '분배 확인', routes: [route, ...waiting,
    { ...route, messageId: 'second-message', agentId: 'main-storage', topic: '저장소' }], outputs: [output,
    { id: 'output-second', producer: 'host', revision: 1, runs: [second], editor: { status: 'skipped', reason: 'single-source' } }] }];
  await emit({ type: 'control.flow.snapshot', chats });
  await emit({ type: 'control.flow.selection', chatId: 'chat', messageId: 'flow-message' });
  assert.equal(await board.isVisible(), true);
  assert.equal(await board.locator('.flow-message').count(), 5);
  const main = board.locator('[data-message-id="flow-message"]');
  assert.match(await main.locator('dl').innerText(), /main-input-queue/);
  assert.equal(await main.locator('script').count(), 0);
  assert.match(await board.locator('[data-message-id="wait-1"] summary').innerText(), /세션 · 대기/);
  assert.match(await board.locator('[data-message-id="second-message"] summary').innerText(), /세션 · 실패/);
  const finished = { ...run, status: 'completed', final: true, text: '큐 결과 원문' };
  const runs = [second, finished]; // Opposite to the cached group order: citations must remain valid.
  const sourceKey = JSON.stringify(runs.map(run => [run.agentId, run.runId, run.request, run.status, run.final, run.text, run.conflicts]));
  chats = [{ ...chats[0], outputs: [{ ...output, id: 'output-second', revision: 2, runs,
    editor: { status: 'completed', model: 'gpt-editor' },
    synthesis: { status: 'ready', sourceKey, text: '저장소 점검은 실패했고 [1], 입력 큐 결과는 확인됐습니다 [2].' } }] }];
  await emit({ type: 'control.flow.snapshot', chats });
  assert.match(await main.locator('summary').innerText(), /편집 · 완료/);
  assert.match(await main.locator('summary').innerText(), /출력 · 통합 답변 표시/);
  await main.getByRole('button', { name: '원본 결과 보기' }).click();
  assert.match(await board.locator('.flow-sources').innerText(), /저장소 점검은 실패/);
  await board.locator('.flow-sources button').first().click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'control.logs.open').at(-1).runId), 'second');
  const fs = require('node:fs'), path = require('node:path');
  const evidence = path.resolve(__dirname, '../../../docs/artifact/evidence/message-flow');
  fs.mkdirSync(evidence, { recursive: true });
  for (const width of [721, 465, 360]) {
    await page.setViewportSize({ width, height: 556 });
    assert.equal(await board.evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'board fits ' + width);
    await page.screenshot({ path: path.join(evidence, 'control-flow-' + width + '.png') });
  }
  await page.locator('#control-logs-view').click();
  assert.equal(await board.isVisible(), false);
  await page.locator('#control-flow-view').click();
  assert.equal(await board.isVisible(), true);
  await page.reload();
  await emit({ type: 'control.flow.snapshot', chats: [{ chatId: 'chat', title: '복원', routes: [{ ...route, status: 'running', restored: true }],
    outputs: [{ ...output, restored: true }] }] });
  await page.locator('#control-flow-view').click();
  assert.match(await board.innerText(), /분배 · 미확인/);
  assert.match(await board.innerText(), /세션 · 미확인/);
  await emit({ type: 'control.flow.snapshot', chats: [{ chatId: 'chat', title: '복원', routes: [route], outputs: [output] }] });
  assert.match(await board.innerText(), /분배 · 완료/);
  assert.match(await board.innerText(), /세션 · 진행 중/);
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
  const started = id => ({ type: 'chat.started', id, text: 'question ' + id, attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', goal: false, runId: 'r' + id.slice(1) } });
  await emit({ type: 'host.initialize', panelId: 'placement', role: 'main', runtimeAvailable: true });
  await emit(output('output-r1', [run('r1', 'm1')]));
  await emit(started('m1'));
  assert.deepEqual(await order(), ['m1', 'output-r1'], 'an output published before the acceptance still follows its message');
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
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await page.locator('[data-id="m4"] .message-assignment').waitFor();
  assert.equal(await page.locator('[data-id="m4"] .message-assignment').innerText(), '배정 완료 · main-d8e4d06a-c1', 'the mark survives reload');
}
module.exports.checkOutputPlacement = checkOutputPlacement;
