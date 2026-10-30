const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

async function checkPipelineStatus(page) {
  const artifacts = artifactDirectory('pipeline-status-20261020', process.env.AF_RENDERING_ARTIFACT_DIR);
  const post = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const capability = { model: true, reasoning: true, fast: true, taskModes: ['direct', 'orchestrate'] };
  const initialize = { type: 'host.initialize', panelId: 'pipeline', role: 'main', runtimeAvailable: true,
    botsEnabled: false, botsAvailable: false, companionAvailable: false, capabilities: { submit: capability, send: capability } };
  await post(initialize);
  const route = (status, revision, messageId = 'new-message') => ({ type: 'chat.route', route: { producer: 'router-host', messageId, revision,
    status, observedAt: new Date().toISOString(), ...(['completed', 'skipped'].includes(status) ? { agentId: 'main-c2' } : {}) } });
  const started = id => ({ type: 'chat.started', id, text: 'Accepted message ' + id, attachments: [], submission: { taskMode: 'orchestrate' } });
  let outputRevision = 0;
  const output = status => ({ type: 'chat.output', output: { producer: 'output-host', id: 'output-first', revision: ++outputRevision,
    delivery: status === 'running' ? 'pending' : 'ready',
    runs: [{ agentId: 'main-c1', runId: 'first', request: 'Earlier answer', messageIds: ['first'], final: true, status: 'completed', text: 'Result', conflicts: [] }],
    editor: { status, startedAt: new Date().toISOString() }, synthesis: { status: status === 'running' ? 'pending' : 'ready', text: 'Presented result',
      sourceKey: JSON.stringify([['main-c1', 'first', 'Earlier answer', 'completed', true, 'Result', []]]) } } });
  const state = () => page.evaluate(() => Object.fromEntries(['agent-progress', 'output-progress'].map(id => {
    const element = document.getElementById(id);
    return [id, { hidden: element.hidden, flow: element.dataset.flow, label: element.querySelector('.run-status-label').textContent,
      animations: element.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running').map(animation => animation.animationName) }];
  })));
  await post({ type: 'run.state', running: true });
  await post({ type: 'run.observed', status: 'running' });
  assert.equal((await state())['agent-progress'].hidden, true, 'a running conductor cannot animate Router');
  await post(route('running', 1));
  let current = await state();
  assert.equal(current['agent-progress'].flow, 'dispatch');
  assert.equal(current['output-progress'].flow, 'settled');
  assert.equal(current['output-progress'].hidden, true, 'Output is absent while only Router processes');
  await post(output('running'));
  assert.equal(await page.locator('[data-id="output-first"]').count(), 0, 'raw results stay in records until Output delivers them');
  current = await state();
  assert.equal(current['output-progress'].flow, 'collect');
  assert.ok(current['agent-progress'].animations.some(name => name.startsWith('af-flow-dispatch')));
  assert.ok(current['output-progress'].animations.some(name => name.startsWith('af-flow-collect')));
  for (const width of [795, 360, 320]) {
    await page.setViewportSize({ width, height: 760 });
    await page.locator('.composer-region').screenshot({ path: path.join(artifacts, `roles-${width}.png`), animations: 'allow' });
    const geometry = await page.evaluate(() => {
      const a = document.getElementById('agent-progress').getBoundingClientRect(), b = document.getElementById('output-progress').getBoundingClientRect();
      return { overlap: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        overflow: document.documentElement.scrollWidth > innerWidth };
    });
    assert.equal(geometry.overlap, false); assert.equal(geometry.overflow, false);
  }
  await post(route('completed', 2));
  current = await state();
  assert.equal(await page.locator('[data-id="new-message"]').count(), 0);
  assert.equal(current['agent-progress'].flow, 'settled', 'completed assignment stops routing before provider acceptance or message rendering');
  assert.equal(current['agent-progress'].hidden, true);
  assert.equal(current['output-progress'].hidden, false, 'Output remains visible independently');
  assert.equal(current['output-progress'].flow, 'collect', 'Output continues independently');
  await page.locator('.composer-region').screenshot({ path: path.join(artifacts, 'assigned-awaiting-message.png'), animations: 'allow' });
  const mounted = await page.evaluate(async message => {
    window.dispatchEvent(new MessageEvent('message', { data: message }));
    const beforePaint = { bubble: Boolean(document.querySelector('[data-id="new-message"].message-user')),
      flow: document.getElementById('agent-progress').dataset.flow };
    await new Promise(resolve => requestAnimationFrame(resolve));
    return { beforePaint, firstFrame: document.getElementById('agent-progress').dataset.flow };
  }, started('new-message'));
  assert.deepEqual(mounted, { beforePaint: { bubble: true, flow: 'settled' }, firstFrame: 'settled' },
    'mounting the user message cannot restart completed routing');
  await page.waitForFunction(() => document.getElementById('agent-progress').hidden);
  assert.equal((await state())['agent-progress'].flow, 'settled');
  assert.equal((await state())['output-progress'].flow, 'collect');
  await page.locator('.composer-region').screenshot({ path: path.join(artifacts, 'message-painted.png') });
  await page.locator('[data-id="new-message"].message-user').screenshot({ path: path.join(artifacts, 'accepted-user-message.png') });
  // One completed assignment cannot settle another request still being routed.
  await post(route('running', 1, 'concurrent-a'));
  await post(route('running', 1, 'concurrent-b'));
  await post(route('completed', 2, 'concurrent-a'));
  await post(started('concurrent-a'));
  assert.equal((await state())['agent-progress'].flow, 'dispatch');
  await post(route('completed', 2, 'concurrent-b'));
  assert.equal((await state())['agent-progress'].hidden, true, 'No running routes remain even before the second message renders');
  await post(started('concurrent-b'));
  assert.equal((await state())['agent-progress'].hidden, true);
  // A skipped model call is never reported as active routing.
  await page.locator('#prompt').fill('First-topic distribution');
  await page.locator('#prompt').press('Enter');
  const skippedId = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1).id);
  await post(route('skipped', 1, skippedId));
  assert.equal((await state())['agent-progress'].hidden, true);
  await post(started(skippedId));
  assert.equal((await state())['agent-progress'].hidden, true);
  for (const status of ['failed', 'cancelled']) {
    await post(route('running', 1, status));
    await post(route(status, 2, status));
    assert.equal((await state())['agent-progress'].hidden, true, status + ' requests do not wait for a bubble');
  }
  await page.locator('#prompt').fill('Rejected before acceptance');
  await page.locator('#prompt').press('Enter');
  const rejectedId = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send').at(-1).id);
  await post(route('completed', 1, rejectedId));
  assert.equal((await state())['agent-progress'].hidden, true);
  await post({ type: 'chat.rejected', id: rejectedId, retryable: true });
  assert.equal((await state())['agent-progress'].hidden, true, 'a rejected assigned request cannot leave distribution spinning');
  // A hidden tab settles assignment without waiting for its message to paint.
  await post(route('running', 1, 'hidden-message'));
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await post(route('completed', 2, 'hidden-message'));
  await post(started('hidden-message'));
  assert.equal(await page.locator('[data-id="hidden-message"]').count(), 0);
  assert.equal((await state())['agent-progress'].flow, 'settled');
  assert.equal((await state())['agent-progress'].hidden, true);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => Boolean(document.querySelector('[data-id="hidden-message"].message-user')) && document.getElementById('agent-progress').hidden);
  await post({ type: 'run.state', running: false });
  assert.equal((await state())['output-progress'].flow, 'collect', 'stopping a conductor does not stop Output');
  await post(output('completed'));
  assert.equal(await page.locator('[data-id="output-first"]').count(), 1, 'the delivered answer is shown under its own message');
  current = await state();
  assert.equal(current['agent-progress'].hidden, true);
  assert.equal(current['output-progress'].hidden, true, 'delivery hides the whole Output indicator');
  await page.locator('.composer-region').screenshot({ path: path.join(artifacts, 'roles-completed.png') });
  assert.equal(current['agent-progress'].animations.some(name => name.startsWith('af-flow-')), false);
  assert.equal(current['output-progress'].animations.some(name => name.startsWith('af-flow-')), false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await post(route('running', 3));
  await post(output('running'));
  current = await state();
  assert.deepEqual(current['agent-progress'].animations, []);
  assert.deepEqual(current['output-progress'].animations, []);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    const saved = window.saved;
    for (const item of saved.timeline) if (item.presentation) item.presentation.delivery = 'pending';
    sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved));
  });
  await page.reload();
  await post(initialize);
  assert.equal((await state())['agent-progress'].hidden, true, 'restored routes do not restart distribution');
  const reattach = await page.evaluate(() => window.sentMessages.find(message => message.type === 'client.ready'));
  assert.ok(reattach.unfinishedRuns.some(run => run.runId === 'first'), 'final sources awaiting delivery are recovered after a restart');
}
module.exports = { checkPipelineStatus };
