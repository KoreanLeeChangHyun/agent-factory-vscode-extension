const assert = require('node:assert/strict');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Each owner's header compacts its conversation now, beside ↺ (Human 2026-11-16, message cc65f550): off while the owner
// works or when its provider cannot compact in place, turning while it compacts; the chat's first session has it too.
async function checkOwnerCompact(page) {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'control.center.project', view: 'flow' });
  const at = minute => new Date(Date.UTC(2026, 10, 16, 3, minute)).toISOString();
  const run = (agentId, runId, messageId, request, model, status = 'completed') => ({ agentId, runId, messageIds: [messageId], request, status,
    final: status === 'completed', text: '', startedAt: at(Number(runId.slice(1))), model, ...(status === 'running' ? { executionStatus: 'running' } : {}) });
  const owners = { 'main-chat': 'A01', 'main-chat-c1': 'A02', 'main-chat-c2': 'A03', 'main-chat-c3': 'A04' };
  const chat = (secondStatus = 'running') => ({ chatId: 'chat-main', title: '지휘자', sessionRole: 'conductor', sessionNumbers: owners,
    routes: [
      { messageId: 'q1', producer: 'host', revision: 1, request: '화면 고쳐 줘', agentId: 'main-chat', status: 'completed', observedAt: at(1) },
      { messageId: 'q2', producer: 'host', revision: secondStatus === 'running' ? 1 : 2, request: '문서 정리', agentId: 'main-chat-c1', status: secondStatus, observedAt: at(2) },
      { messageId: 'q3', producer: 'host', revision: 1, request: '이미지 만들기', agentId: 'main-chat-c2', status: 'completed', observedAt: at(3) },
      { messageId: 'q4', producer: 'host', revision: 1, request: '빌드 점검', agentId: 'main-chat-c3', status: 'completed', observedAt: at(4) }],
    outputs: [{ id: 'o1', producer: 'host', revision: secondStatus === 'running' ? 1 : 2, runs: [
      run('main-chat', 'r1', 'q1', '화면 고쳐 줘', 'claude-opus-5-5'),
      run('main-chat-c1', 'r2', 'q2', '문서 정리', 'gpt-6-astra', secondStatus),
      run('main-chat-c2', 'r3', 'q3', '이미지 만들기', 'gemini-3-pro'),
      run('main-chat-c3', 'r4', 'q4', '빌드 점검', 'gpt-6-astra')] }] });
  await emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 5, agentIds: Object.keys(owners), open: 4, canAdd: true }, chats: [chat()] });
  await emit({ type: 'project.tasks', entries: [], ownerContext: {
    'main-chat': { usedTokens: 180000, contextWindowTokens: 1000000 }, 'main-chat-c1': { usedTokens: 96000, contextWindowTokens: 258000 },
    'main-chat-c2': { usedTokens: 40000, contextWindowTokens: 1000000 }, 'main-chat-c3': { usedTokens: 210000, contextWindowTokens: 258000 } } });
  const marks = compacting => emit({ type: 'control.flow.owners', chats: [{ chatId: 'chat-main', primaryAgentId: 'main-chat', mentioned: [], reservations: [], ...(compacting ? { compacting } : {}) }] });
  await marks();
  const tree = page.locator('.work-tree.work-queries');
  await tree.locator('[data-kind="conductor"]').first().waitFor();
  const header = number => tree.locator('[data-kind="conductor"]', { has: page.locator('.work-session-name', { hasText: number }) });
  const compact = number => header(number).locator('.work-owner-compact');
  const sent = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'work.session.compact'));

  // Every owner, the chat's first session included, has the button right before ↺.
  for (const number of Object.values(owners)) {
    assert.equal(await compact(number).count(), 1, number + ' has a compact button');
    assert.equal(await compact(number).locator('svg').count(), 1, 'The button is an icon');
    assert.ok(await header(number).evaluate(row => row.querySelector('.work-owner-compact').nextElementSibling === row.querySelector('.work-owner-reset')),
      number + ': the compact button sits right before ↺');
  }
  assert.equal(await compact('A01').getAttribute('title'), 'A01 대화 압축');
  assert.equal(await compact('A01').getAttribute('aria-label'), 'A01 대화 압축');
  assert.equal(await compact('A01').getAttribute('aria-disabled'), null, 'An idle Claude owner can compact');
  assert.equal(await compact('A04').getAttribute('aria-disabled'), null, 'An idle Codex owner can compact');
  // A working owner: off, and its tooltip says when it can.
  assert.equal(await header('A02').evaluate(row => row.closest('[data-owner-state]')?.dataset.ownerState), 'working', 'A02 is at work');
  assert.equal(await compact('A02').getAttribute('aria-disabled'), 'true', 'A working owner cannot compact');
  assert.equal(await compact('A02').getAttribute('title'), '작업이 끝나면 압축할 수 있습니다');
  // A provider that cannot compact in place: off, with the reason.
  assert.equal(await compact('A03').getAttribute('aria-disabled'), 'true');
  assert.match(await compact('A03').getAttribute('title'), /Antigravity.*압축하지 못합니다/);
  // Pressing sends the request at once, without a confirmation; disabled buttons send nothing.
  await compact('A01').click();
  await compact('A04').click();
  await compact('A02').click({ force: true });
  await compact('A03').click({ force: true });
  assert.deepEqual((await sent()).map(message => [message.chatId, message.agentId]), [['chat-main', 'main-chat'], ['chat-main', 'main-chat-c3']]);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'work.session.reset').length), 0, 'Compacting resets nothing');
  // While compacting the button turns and takes no second press.
  await marks(['main-chat']);
  await page.waitForFunction(() => document.querySelector('.work-owner-compact[aria-busy="true"]'));
  assert.equal(await compact('A01').getAttribute('aria-busy'), 'true');
  assert.equal(await compact('A01').getAttribute('title'), 'A01 대화를 압축하고 있습니다…');
  // The progress mark is the shared spinner (unit E9).
  const spin = () => compact('A01').locator('.af-spinner').evaluate(icon => getComputedStyle(icon).animationName);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await spin(), 'af-spin', 'The icon turns');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await spin(), 'none', 'With reduced motion the progress icon stands still');
  await compact('A01').click({ force: true });
  assert.equal((await sent()).length, 2, 'A compacting owner takes no second press');
  // After compaction the header shows the new context.
  const meter = number => header(number).locator('.work-context').first();
  const before = await meter('A01').getAttribute('title');
  await page.evaluate(() => { const layer = document.getElementById('companion-layer'); if (layer) layer.style.visibility = 'hidden'; });
  const still = () => page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  await still();
  const shot = process.env.AF_OWNER_COMPACT_SHOT || path.join(artifactDirectory('owner-compact'), 'owner-compact-button.png');
  await page.screenshot({ path: shot, clip: { x: 0, y: 0, width: 900, height: 300 } });
  await marks();
  await emit({ type: 'project.tasks', entries: [], ownerContext: {
    'main-chat': { usedTokens: 42000, contextWindowTokens: 1000000 }, 'main-chat-c1': { usedTokens: 96000, contextWindowTokens: 258000 },
    'main-chat-c2': { usedTokens: 40000, contextWindowTokens: 1000000 }, 'main-chat-c3': { usedTokens: 210000, contextWindowTokens: 258000 } } });
  await page.waitForFunction(() => !document.querySelector('.work-owner-compact[aria-busy="true"]'));
  await page.waitForFunction(() => document.querySelector('.work-context')?.title !== undefined);
  const after = await meter('A01').getAttribute('title');
  assert.notEqual(after, before, 'The context meter shows the compacted value: ' + after);
  assert.equal(await compact('A01').getAttribute('aria-disabled'), null, 'After compaction the button is ready again');
  // When the working owner finishes, its button turns on.
  await emit({ type: 'control.flow.snapshot', sessionDisplay: { count: 5, agentIds: Object.keys(owners), open: 4, canAdd: true }, chats: [chat('completed')] });
  await page.waitForFunction(() => [...document.querySelectorAll('.work-owner-compact')].filter(button => button.getAttribute('aria-disabled') === 'true').length === 1);
  assert.equal(await compact('A02').getAttribute('aria-disabled'), null);
  console.log('Owner compact: a button per owner beside ↺, off while working or unsupported, turning while compacting, sends work.session.compact');
}

module.exports = { checkOwnerCompact };
