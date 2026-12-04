const assert = require('node:assert/strict');

async function checkComposerRendering(page) {
  const viewport = page.viewportSize();
  const geometry = () => page.evaluate(() => Object.fromEntries(
    ['#prompt', '.composer', '#timeline'].map(selector => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return [selector, { y: rect.y, height: rect.height }];
    })
  ));
  assert.equal(await page.locator('#notes-toggle').count(), 0);
  for (const width of [360, 820, 1280]) {
    await page.setViewportSize({ width, height: 974 });
    const empty = await geometry();
    await page.locator('#prompt').fill('한 줄 입력');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await geometry(), empty, 'One-line drafts retain default heights');
    await page.evaluate(() => window.postMessage({ type: 'run.state', running: true }, '*'));
    await page.waitForFunction(() => !document.querySelector('#agent-progress').hidden);
    const active = await geometry();
    assert.deepEqual(active['#prompt'], empty['#prompt'], 'Feedback preserves the draft dimensions and position');
    assert.deepEqual(active['.composer'], empty['.composer'], 'Feedback stays above the composer');
    for (const selector of ['#timeline']) {
      assert.equal(active[selector].y, empty[selector].y);
      const reserved = empty[selector].height - active[selector].height;
      assert.ok(reserved >= 0 && reserved <= 64, 'Only the readable feedback/header rows reserve transcript height');
    }
    const status = await page.locator('#agent-progress').boundingBox();
    assert.ok(status.height > 0 && status.y + status.height <= empty['.composer'].y, 'Status remains above the composer');
    await page.locator('#prompt').fill('first\nsecond\nthird');
    await page.waitForFunction(height => document.querySelector('#prompt').getBoundingClientRect().height > height, empty['#prompt'].height);
    assert.ok((await geometry())['#prompt'].height > empty['#prompt'].height, 'Multiline drafts still grow');
    await page.locator('#prompt').fill('');
    await page.waitForFunction(height => document.querySelector('#prompt').getBoundingClientRect().height === height, empty['#prompt'].height);
    await page.evaluate(() => window.postMessage({ type: 'run.state', running: false }, '*'));
    // A stopped run without an explicit outcome keeps the honest terminal feedback visible.
    await page.waitForFunction(() => document.querySelector('#run-status-label').textContent === 'Execution ended');
    assert.deepEqual(await geometry(), active, 'Clearing and ending retain one feedback row without accumulating height');
  }

  await page.setViewportSize({ width: 721, height: 402 });
  const restingTimelinePadding = await page.locator('#timeline').evaluate(element => getComputedStyle(element).paddingBottom);
  await page.evaluate(() => {
    document.querySelector('#companion-dock').hidden = false;
    document.querySelector('#factory-bot').hidden = false;
  });
  assert.equal(await page.locator('#timeline').evaluate(element => getComputedStyle(element).paddingBottom), restingTimelinePadding,
    'Floating bot does not reserve transcript clearance');
  await page.evaluate(() => {
    document.querySelector('#companion-dock').hidden = true;
    document.querySelector('#factory-bot').hidden = true;
  });
  await page.evaluate(() => window.postMessage({ type: 'chat.assistant', phase: 'final', text: 'Latest visible transcript line' }, '*'));
  await page.evaluate(() => window.postMessage({ type: 'run.state', running: true }, '*'));
  await page.waitForFunction(() => !document.querySelector('#agent-progress').hidden);
  // The Main workflow header is always shown, so its transcript clearance is already in place before loading starts.
  assert.equal(await page.locator('#timeline').evaluate(element => getComputedStyle(element).paddingBottom), restingTimelinePadding,
    'Compact loading status keeps the header clearance');
  await page.evaluate(() => { const timeline = document.querySelector('#timeline'); timeline.scrollTop = timeline.scrollHeight; });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const latestMessage = await page.locator('.message-assistant').last().boundingBox();
  const compactStatus = await page.locator('#agent-progress').boundingBox();
  assert.ok(latestMessage.y + latestMessage.height <= compactStatus.y,
    'Latest chat message stays above the compact loading status');
  await page.evaluate(() => window.postMessage({ type: 'run.state', running: false }, '*'));
  await page.setViewportSize(viewport);
  const pendingRequests = Array.from({ length: 100 }, (_, i) => ({
    id: 'queued-' + i, text: 'Queued ' + i, attachments: [], rejected: i === 0,
    execution: { taskMode: 'direct', businessMode: 'normal', model: 'test-model', fast: false }
  }));
  await page.evaluate(pendingRequests => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ pendingRequests, timeline: [] })), pendingRequests);
  await page.reload();
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await emit({ type: 'chat.rejected', id: 'queued-0' });
  await page.locator('#pending-queue-toggle').click();
  const queue = page.locator('#pending-message-queue');
  assert.equal(await queue.locator('*').count(), 0, 'Collapsed queues defer content creation');
  await page.locator('#pending-queue-toggle').click();
  assert.match(await queue.textContent(), /Queued 0/);
  assert.doesNotMatch(await queue.textContent(), /Queued 99/, "Ordinary waiting messages stay in the transcript");
  const recover = queue.locator('[data-queue-edit]');
  assert.equal(await recover.isEnabled(), true);
  await page.evaluate(() => {
    window.originalQueueChild = document.querySelector('#pending-message-queue').firstChild;
    window.queueWrites = 0;
    new MutationObserver(records => { window.queueWrites += records.length; }).observe(document.querySelector('#pending-message-queue'), { childList: true, subtree: true });
  });
  for (let i = 0; i < 20; i++) {
    await page.locator('#prompt').fill('draft ' + i);
    await settle();
  }
  assert.equal(await recover.isDisabled(), true);
  assert.equal(await page.evaluate(() => window.queueWrites), 0, 'Typing must not rebuild queued content');
  assert.equal(await page.evaluate(() => window.originalQueueChild === document.querySelector('#pending-message-queue').firstChild), true);
  await page.evaluate(() => {
    window.retainedRecover = document.querySelector('[data-queue-edit]');
  });
  await emit({ type: 'chat.rejected', id: 'queued-99' });
  assert.equal(await queue.locator('[data-queue-edit]').count(), 2);
  assert.equal(await page.evaluate(() => window.retainedRecover === document.querySelector('[data-queue-edit]')), true);
  await page.locator('#prompt').fill('   ');
  await settle();
  assert.equal(await recover.first().isEnabled(), true, 'Whitespace permits recovery');
  await recover.first().focus();
  await emit({ type: 'run.state', running: true });
  assert.equal(await page.evaluate(() => document.activeElement === window.retainedRecover), true, 'Run updates retain recovery focus');
  await recover.first().click();
  await emit({ type: 'chat.removed', id: 'queued-0', removed: true, restore: true });
  assert.equal(await page.locator('#prompt').inputValue(), 'Queued 0');
  assert.equal(await queue.locator('[data-queue-edit]').count(), 1);
  await page.locator('#pending-queue-toggle').click();
  assert.equal(await queue.locator('*').count(), 0);
  await emit({ type: 'chat.rejected', id: 'queued-1' });
  assert.equal(await queue.isVisible(), true, 'Rejected submission exposes the recovery controls');
  await page.locator('#pending-queue-toggle').click();
  await emit({ type: 'chat.pending', id: 'queued-2' });
  assert.equal(await queue.locator('*').count(), 0, 'Hidden queue updates remain lazy');
  await page.locator('#pending-queue-toggle').click();
  assert.equal(await queue.locator('[data-queue-edit]').first().isDisabled(), true, 'Reopening reflects latest rejection and draft');
  await emit({ type: 'run.state', running: true });
  await page.locator('#prompt').fill('');
  await settle();
  assert.match(await page.locator('#send-button').getAttribute('aria-label'), /Stop/i);
  await page.locator('#prompt').fill('next');
  await settle();
  assert.match(await page.locator('#send-button').getAttribute('aria-label'), /queue/i);
  await emit({ type: 'run.state', running: false });
  await emit({ type: 'goal.updated', goal: { status: 'active', objective: 'Test goal' } });
  assert.equal(await page.locator('#goal-send-icon').isVisible(), true);
  assert.equal(await page.locator('#send-icon').isVisible(), false);
  assert.match(await page.locator('#send-button').getAttribute('aria-label'), /Goal active/);
  await emit({ type: 'run.state', running: true });
  await page.locator('#prompt').fill('');
  await settle();
  assert.equal(await page.locator('#stop-icon').isVisible(), true);
  assert.equal(await page.locator('#goal-send-icon').isVisible(), false);
  await page.locator('#prompt').fill('next');
  await settle();
  assert.equal(await page.locator('#goal-send-icon').isVisible(), true);
  for (const status of ['paused', 'complete', 'blocked']) {
    await emit({ type: 'goal.updated', goal: { status } });
    assert.equal(await page.locator('#goal-send-icon').isVisible(), false);
    assert.equal(await page.locator('#send-icon').isVisible(), true);
  }
  await emit({ type: 'goal.updated', goal: { status: 'active' }, error: 'Unavailable' });
  assert.equal(await page.locator('#goal-send-icon').isVisible(), false);
  await emit({ type: 'goal.updated', goal: null });
  await emit({ type: 'run.state', running: false });
  await checkComposerLayout(page, emit, settle);
  console.log('Composer rendering: 100 queued messages, 20 input frames, 0 queue child mutations; lazy queue, recovery and send/stop controls passed.');
}

// Orca-style composer layout (2026-12-05): one primary send/stop button, a one-row toolbar whose lowest-priority controls
// move into the "more" menu, and status, feedback and attachments that do not push the conversation.
async function checkComposerLayout(page, emit, settle) {
  await page.setViewportSize({ width: 820, height: 900 });
  await page.locator('#prompt').fill('');
  await settle();
  const send = page.locator('#send-button');
  const look = () => send.evaluate(node => ({ state: node.dataset.state, background: getComputedStyle(node).backgroundColor }));
  const idle = await look();
  await emit({ type: 'run.state', running: true });
  await settle();
  const stop = await look();
  await page.locator('#prompt').fill('next');
  await settle();
  const queued = await look();
  assert.deepEqual([idle.state, stop.state, queued.state], ['send', 'stop', 'queue']);
  assert.ok(stop.background === idle.background && queued.background === idle.background, 'Send, stop and queue share one primary look');
  await page.locator('#prompt').fill('');
  await emit({ type: 'run.state', running: false });
  await settle();

  // The status row floats above the composer: feedback takes its place instead of adding a row.
  const region = () => page.locator('.composer-region').evaluate(node => Math.round(node.getBoundingClientRect().height));
  await emit({ type: 'host.initialize', role: 'main', runtimeAvailable: true, running: false,
    capabilities: { send: { taskModes: ['direct'] }, submit: { taskModes: ['direct'] } } });
  await settle();
  const resting = await region();
  await send.click();
  await page.waitForFunction(() => !document.querySelector('#input-feedback').hidden);
  // Feedback is never cut short: it takes the floating status row's place, and a wrapped message grows upward over the
  // transcript, so the composer never moves.
  assert.equal(await region(), resting, 'Input feedback does not grow the composer');
  assert.equal(await page.locator('.agent-progress-dock').isVisible(), false, 'Input feedback takes the status row');
  await page.locator('#prompt').fill('x');
  await page.locator('#prompt').fill('');

  // Attachments stay one row of equal chips, whatever their kind.
  const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await emit({ type: 'attachments.restored', attachments: [
    { target: 'composer', id: 'layout-a', kind: 'image', name: 'first.png', uri: 'file:///first.png', previewUri: pixel },
    { target: 'composer', id: 'layout-b', kind: 'image', name: 'second.png', uri: 'file:///second.png', previewUri: pixel },
    { target: 'composer', id: 'layout-c', kind: 'file', name: 'notes.md', uri: 'file:///notes.md' }] });
  await settle();
  const chips = await page.locator('#attachment-list > .attachment-chip').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()).map(box => [Math.round(box.top), Math.round(box.height)]));
  assert.equal(chips.length, 3);
  assert.ok(chips.every(([top, height]) => top === chips[0][0] && height === chips[0][1] && height <= 32), 'Attachment chips share one compact row');
  assert.ok(await region() - resting <= 40, 'Attachments add at most one chip row');
  for (const id of ['layout-a', 'layout-b', 'layout-c']) await emit({ type: 'attachment.rejected', id });
  await settle();

  // Narrow: one toolbar row; the lowest-priority controls move into the menu, Esc closes only the menu.
  await page.setViewportSize({ width: 360, height: 900 });
  await page.waitForFunction(() => !document.querySelector('.composer-more').hidden);
  const rows = await page.locator('.composer-actions').evaluate(toolbar => new Set([...toolbar.querySelectorAll('button')]
    .filter(button => button.offsetParent && !button.closest('#composer-more-menu')).map(button => Math.round(button.getBoundingClientRect().top))).size);
  assert.equal(rows, 1, 'The narrow toolbar keeps one row');
  assert.equal(await page.locator('#composer-more-menu > #auto-scroll-button').count(), 1, 'The scroll switch is the first control to move');
  await page.locator('#composer-more-button').click();
  assert.equal(await page.locator('#composer-more-button').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.locator('#composer-more-menu').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#composer-more-menu').isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'composer-more-button', 'Esc returns to the more button');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForFunction(() => document.querySelector('.composer-more').hidden);
  assert.equal(await page.locator('.composer-actions-start > #auto-scroll-button').count(), 1, 'Wide toolbars take the controls back');
}
async function checkPendingQueueHeader(page) {
  for (const language of ['en', 'ko']) for (const count of [0, 1, 3]) {
    const pendingRequests = Array.from({ length: count }, (_, i) => ({ id: 'header-' + i, text: 'Waiting ' + i, attachments: [],
      execution: { taskMode: 'direct', businessMode: 'normal', model: 'test-model', fast: false } }));
    await page.evaluate(fixture => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(fixture)), { timeline: [], pendingRequests });
    await page.goto(new URL('/?lang=' + language, page.url()).href);
    const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await page.evaluate(() => new Promise(requestAnimationFrame)); };
    const toggle = page.locator('#pending-queue-toggle');
    assert.equal(await toggle.isVisible(), false, 'Waiting alone does not create a recovery heading');
    assert.equal(await page.locator('#timeline .message-pending').count(), count);
    assert.equal(await page.locator('#run-status-toggle, #workflow-history, #run-details').count(), 0);
    if (!count) continue;
    await emit({ type: 'chat.rejected', id: 'header-0' });
    assert.equal(await toggle.isVisible(), true, 'An unconfirmed receipt exposes recovery');
    for (const width of [795, 360, 320]) {
      await page.setViewportSize({ width, height: 740 });
      const measured = await page.locator('.composer-region').evaluate(region => {
        const list = document.getElementById('pending-message-queue').getBoundingClientRect(), composer = region.querySelector('.composer').getBoundingClientRect();
        return { left: list.left, right: list.right, bottom: list.bottom, composerTop: composer.top, viewport: innerWidth };
      });
      assert.ok(measured.left >= 0 && measured.right <= measured.viewport + 1 && measured.bottom <= measured.composerTop + 1, JSON.stringify(measured));
    }
    assert.equal(await page.locator('[data-queue-edit="header-0"]').isEnabled(), true);
    await toggle.click();
    assert.equal(await page.locator('#pending-message-queue').isVisible(), false);
    await toggle.click();
    assert.match(await page.locator('#pending-message-queue').textContent(), /Waiting 0/);
  }
}
async function checkComposerStatusLine(page) {
  await page.goto(new URL('/?lang=ko', page.url()).href);
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  // This is the performer progress line. The conductor surface has separate Router/Output role indicators.
  const capability = { model: true, reasoning: true, fast: true, workIsolation: true, taskModes: ['direct'] };
  await post({ type: 'host.initialize', panelId: 'status-line', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, capabilities: { submit: capability, send: capability } });
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  for (const width of [795, 360, 320]) {
    await page.setViewportSize({ width, height: 700 });
    const idle = await page.evaluate(() => {
      const prompt = document.querySelector('#prompt');
      return { promptLeft: prompt.getBoundingClientRect().left + parseFloat(getComputedStyle(prompt).paddingLeft),
        modelLeft: document.querySelector('#model-label').getBoundingClientRect().left,
        progressHidden: document.querySelector('#agent-progress').hidden, queueHidden: document.querySelector('#pending-queue-toggle').hidden };
    });
    assert.equal(idle.progressHidden, true);
    assert.equal(idle.queueHidden, true);
    assert.ok(Math.abs(idle.promptLeft - idle.modelLeft) <= 0.25, 'Idle prompt/model alignment ' + JSON.stringify({ width, idle }));
  }
  await page.setViewportSize({ width: 795, height: 700 });
  await page.locator('#prompt').fill('현재 작업');
  await page.locator('#send-button').click();
  await post({ type: 'run.state', running: true });
  await post({ ...(await sends()).at(-1), type: 'chat.started' });
  await post({ type: 'run.observed', status: 'running' });
  assert.equal(await page.locator('#run-status-label').textContent(), '첫 응답 대기', 'Without a queue the line keeps the run phase');
  // Status dots use the composer border in every phase, including when no messages are queued.
  const edges = () => page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const chevron = document.querySelector('#pending-queue-toggle:not([hidden]) svg path');
    const prompt = document.querySelector('#prompt');
    const promptLeft = prompt.getBoundingClientRect().left + parseFloat(getComputedStyle(prompt).paddingLeft);
    const dot = document.querySelector('#agent-progress .run-status-pulse');
    const dotAnimation = document.getAnimations().find(item => item.animationName === 'run-status-dot-breathe' && item.effect.target === dot);
    const dotLeftSamples = [dot.getBoundingClientRect().left];
    if (dotAnimation) {
      const time = dotAnimation.currentTime, playState = dotAnimation.playState;
      dotAnimation.pause();
      for (const frame of [0, 450, 900, 1350, 1799]) {
        dotAnimation.currentTime = frame;
        dotLeftSamples.push(dot.getBoundingClientRect().left);
      }
      dotAnimation.currentTime = time;
      if (playState === 'running') dotAnimation.play();
    }
    const chevronRight = chevron ? chevron.getBoundingClientRect().right + parseFloat(getComputedStyle(chevron).strokeWidth) * chevron.ownerSVGElement.getBoundingClientRect().width / 16 / 2 : null;
    return { promptLeft, dotLeft: dot.getBoundingClientRect().left, dotLeftSamples, modelLeft: box('#model-label').left, sendRight: box('#send-button').right, chevronRight, composerLeft: box('.composer').left, composerRight: box('.composer').right,
      label: document.getElementById('run-status-label').textContent, queueHidden: document.getElementById('pending-queue-toggle').hidden };
  });
  const aligned = async (queued, width) => {
    await page.mouse.move(1, 1); await page.locator('#prompt').blur(); await page.waitForTimeout(250);
    const value = await edges(), context = JSON.stringify({ queued, width, value });
    for (const left of value.dotLeftSamples) assert.ok(Math.abs(left - value.composerLeft) <= 1, 'The visible dot stays on the composer border throughout its animation ' + context);
    assert.ok(Math.abs(value.promptLeft - value.modelLeft) <= 0.25, 'Prompt and model share the left edge ' + context);
    assert.ok(Math.abs(value.dotLeft - value.composerLeft) <= 1, 'Status dot starts on the composer border ' + context);
    assert.equal(value.queueHidden, true, 'Waiting messages do not open the recovery header ' + context);
  };
  for (const width of [795, 360, 320]) { await page.setViewportSize({ width, height: 700 }); await aligned(0, width); }
  // Response phases keep the same edges as the first-response wait.
  const runId = (await sends()).at(-1).id;
  await post({ type: 'chat.delta', runId, id: 'status-line-delta', stream: 'commentary', text: '진행 중' });
  assert.equal(await page.locator('#run-status-label').textContent(), '응답 수신 · 후속 결과 대기');
  for (const width of [795, 360, 320]) { await page.setViewportSize({ width, height: 700 }); await aligned(0, width); }
  if (process.env.AF_RENDERING_ARTIFACT_DIR) await page.locator('.composer-region').screenshot({ path: require('node:path').join(process.env.AF_RENDERING_ARTIFACT_DIR, 'response-wait-status-320.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await aligned(0, 320);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await post({ type: 'chat.assistant', runId, text: '응답', phase: 'final' });
  assert.equal(await page.locator('#run-status-label').textContent(), '응답 수신 · 실행 종료 확인 중');
  for (const width of [795, 360, 320]) { await page.setViewportSize({ width, height: 700 }); await aligned(0, width); }
  await page.setViewportSize({ width: 795, height: 700 });
  for (const [index, text] of ['다음 메시지', '그다음 메시지'].entries()) {
    await page.locator('#prompt').fill(text);
    await page.locator('#send-button').click();
    await post({ type: 'chat.pending', id: (await sends()).at(-1).id });
    if (index === 0) for (const width of [795, 360, 320]) { await page.setViewportSize({ width, height: 700 }); await aligned(1, width); }
  }
  assert.equal(await page.locator('#timeline .message-pending').count(), 2, 'Both waiting messages remain in the transcript');
  for (const theme of ['vscode-light', 'vscode-high-contrast', 'vscode-high-contrast-light', 'vscode-dark']) {
    await page.evaluate(theme => { document.body.className = theme; }, theme);
    for (const width of [795, 360, 320]) { await page.setViewportSize({ width, height: 700 }); await aligned(2, width); }
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await aligned(2, 320);
  await post({ type: 'run.observed', status: 'completed' });
  await post({ type: 'run.state', running: false });
  assert.equal(await page.locator('#run-status-label').textContent(), '대기 중');
  await aligned(2, 320);
}
module.exports = { checkComposerRendering, checkPendingQueueHeader, checkComposerStatusLine };
