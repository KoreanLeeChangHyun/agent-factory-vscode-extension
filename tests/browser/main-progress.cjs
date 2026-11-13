const assert = require('node:assert/strict');

// Preserve lifecycle and reduced-motion coverage on the current single-session glyph.
async function checkMainProgress(page) {
  const post = data => page.evaluate(data => new Promise(resolve => {
    window.postMessage(data, '*');
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }), data);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await post({ type: 'host.initialize', panelId: 'main-progress', agentId: 'main-progress', role: 'main',
    runtimeAvailable: true, running: false, orchestrateMode: false, conductorChat: false });
  const progress = page.locator('#agent-progress');
  const observe = () => progress.evaluate(el => ({
    active: el.classList.contains('is-progressing'),
    orbit: getComputedStyle(el.querySelector('.run-single-orbit')).animationName,
    orbitVisible: getComputedStyle(el.querySelector('.run-single-glyph')).display !== 'none',
    label: getComputedStyle(el.querySelector('.run-status-label')).animationName
  }));
  await post({ type: 'run.state', running: true });
  assert.equal((await observe()).active, false, 'Preparing is not observed execution');
  assert.equal((await observe()).orbit, 'none', 'Preparing never starts the running orbit');
  const idleBox = await progress.boundingBox();
  await post({ type: 'run.observed', status: 'running' });
  assert.deepEqual(await observe(), { active: true, orbit: 'af-single-orbit', orbitVisible: true,
    label: 'run-status-text-scan' }, 'Observed execution animates the current single-session glyph');
  assert.equal((await progress.boundingBox()).height, idleBox.height, 'Motion preserves row height');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.deepEqual(await observe(), { active: true, orbit: 'none', orbitVisible: true, label: 'none' },
    'Reduced motion retains execution state without animation');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const status of ['accepted', 'queued', 'starting', 'needs-human-decision', 'completed', 'failed', 'cancelled']) {
    await post({ type: 'run.observed', status });
    const state = await observe();
    assert.equal(state.active, false, status + ' is not running');
    assert.equal(state.orbit, 'none', status + ' stops the running orbit');
    assert.equal(state.label, 'none', status + ' stops the running shimmer');
  }
  await post({ type: 'run.observed', status: 'running' });
  assert.equal((await observe()).active, true);
  await post({ type: 'decision.pending', runId: 'decision-fixture', canApprove: false });
  assert.equal((await observe()).active, false, 'A pending decision stops the execution indicator');
  assert.equal((await observe()).orbit, 'none');
  await post({ type: 'decision.pending' });
  await post({ type: 'run.state', running: false });
}

module.exports = { checkMainProgress };
