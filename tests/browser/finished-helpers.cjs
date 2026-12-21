const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { ownerChats } = require('../support/owner-chats.cjs');

// The owner window's progress column lists only the helpers at work (Human 2026-11-17, "이렇게 히스토리 남는건 별로임"):
// a helper seen ending reads "✓ 완료" for about five seconds and leaves; one that had already ended when the screen opened
// is never listed; a failed one stays until × closes it, and the closing is kept; an empty column takes no room. Query
// lines open no ended-helper list (Human 2026-11-18). AF_FINISHED_HELPERS_MEDIA=<docs/artifact/media> also writes the two review captures there.
async function checkFinishedHelpers(page) {
  await page.setViewportSize({ width: 1000, height: 420 });
  const center = new URL('/center?lang=ko&view=flow', page.url()).href;
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const now = Date.now(), at = minutes => new Date(now - minutes * 60000).toISOString();
  const queries = [
    { request: '담당자 창 화면을 고쳐 주세요', status: 'completed', minutes: 40 },
    { request: '보조자 요청서와 보고서를 바로 열 수 있게 해 주세요', status: 'running', minutes: 14 }];
  const chat = { chatId: 'chat-a04', title: 'A04 작업', sessionRole: 'conductor', sessionNumbers: { 'main-a04': 'A04' },
    routes: queries.map((query, index) => ({ messageId: 'm' + index, producer: 'host', revision: 1, request: query.request, agentId: 'main-a04', status: 'completed', observedAt: at(query.minutes) })),
    outputs: [{ id: 'out', producer: 'host', revision: 1, runs: queries.map((query, index) => ({ agentId: 'main-a04', runId: 'run-q' + index, messageIds: ['m' + index], request: query.request,
      status: query.status, final: query.status !== 'running', text: query.status === 'running' ? '' : '답변', startedAt: at(query.minutes), model: 'claude-opus-5-5', reasoningEffort: 'high' })) }] };
  const helper = (agentId, runId, parentRunId, workProfile, status, started, finished) => ({ agentId, runId, parentRunId, role: 'work', workProfile, status, model: 'claude-opus-5-5', startedAt: at(started),
    ...(finished === undefined ? {} : { finishedAt: at(finished), result: { availability: 'recorded', summary: '끝났습니다' } }) });
  // A04-1 ended before the screen opened, A04-2 and A04-3 work now, A04-4 failed.
  const tasks = (docs, notes) => ({ type: 'project.tasks', modelAliases: { 'claude-opus-5-5': 'opus-5.5' },
    helperNumbers: { 'main-a04': { 'work-a04-screen': 1, 'work-a04-docs': 2, 'explore-a04-notes': 3, 'work-a04-check': 4 } },
    entries: [{ id: 'wf-a04', mainAgentId: 'main-a04', status: 'active', tasks: [
      { id: 't1', title: '담당자 창 화면 수정', workStatus: 'completed', runs: [helper('work-a04-screen', 'run-screen-1', 'run-q0', 'work', 'completed', 38, 26)] },
      { id: 't2', title: '보조자 요청서·보고서 바로 보기', workStatus: docs, runs: [helper('work-a04-docs', 'run-docs-1', 'run-q1', 'work', docs, 13, docs === 'running' ? undefined : 1)] },
      { id: 't3', title: '이전 변경 조사', workStatus: notes, runs: [helper('explore-a04-notes', 'run-notes-1', 'run-q1', 'explore', notes, 12, notes === 'running' ? undefined : 1)] },
      { id: 't4', title: '화면 검사', workStatus: 'failed', runs: [helper('work-a04-check', 'run-check-1', 'run-q1', 'work', 'failed', 11, 9)] }] }],
    team: { status: 'ok', workers: [] } });
  const tree = page.locator('.work-tree.work-queries');
  const column = tree.locator('.work-owner-helpers');
  const progress = () => column.locator('[data-kind="helper"]').evaluateAll(rows => rows.map(row => [row.querySelector('.work-helper-text').textContent, row.dataset.stateTone, Boolean(row.querySelector('.work-helper-dismiss'))]));
  const columnShown = () => column.evaluate(element => element.getClientRects().length > 0 && getComputedStyle(element).display !== 'none');
  const sent = () => page.evaluate(() => window.sentMessages.slice());
  async function open(folds) {
    await page.goto(center);
    await emit({ type: 'control.center.project', view: 'flow', ...(folds ? { flowCollapsed: folds } : {}) });
    await emit({ type: 'control.flow.snapshot', chats: ownerChats([chat]) });
  }
  const media = process.env.AF_FINISHED_HELPERS_MEDIA, out = artifactDirectory('finished-helpers');
  const capture = async name => {
    await tree.locator('.work-owner').first().screenshot({ path: path.join(out, name + '.png') });
    if (media) fs.copyFileSync(path.join(out, name + '.png'), path.join(media, name + '__v1.png'));
  };

  // 1. On opening, the column holds the failed helper first (live audit L3), then the helpers at work; A04-1, ended
  // before, is not there.
  await open();
  await emit(tasks('running', 'running'));
  await column.locator('[data-kind="helper"]').first().waitFor();
  assert.deepEqual(await progress(), [
    ['A04-4 · 개발 · 화면 검사 · 실패 · 2분', 'failed', true],
    ['A04-2 · 개발 · 보조자 요청서·보고서 바로 보기 · 진행 중 · 13분', 'running', false],
    ['A04-3 · 탐색 · 이전 변경 조사 · 진행 중 · 12분', 'running', false]], JSON.stringify(await progress()));

  // 2. × closes the failed helper; the closing is saved with the folds and holds through a repaint and a reopened screen.
  const failed = column.locator('[data-kind="helper"][data-state-tone="failed"]');
  await capture('finished-helpers-failed');
  const dismiss = failed.locator('.work-helper-dismiss');
  assert.equal(await dismiss.getAttribute('aria-label'), 'A04-4 닫기');
  let before = (await sent()).length;
  await dismiss.click();
  await page.waitForFunction(() => !document.querySelector('.work-owner-helpers [data-state-tone="failed"]'));
  const saved = (await sent()).slice(before).filter(message => message.type === 'control.flow.collapsed').at(-1)?.ids || [];
  assert.ok(saved.includes(JSON.stringify(['helper-dismissed-v1', 'work-a04-check', 'run-check-1'])), 'The closing is saved: ' + JSON.stringify(saved));
  assert.equal((await sent()).slice(before).some(message => message.type === 'requests.reveal'), false, '× reveals nothing');
  await emit(tasks('running', 'running'));
  assert.deepEqual((await progress()).map(([text]) => text.slice(0, 5)), ['A04-2', 'A04-3'], 'A repaint keeps it closed');
  await capture('finished-helpers-progress');

  // 3. A helper seen ending stays as "✓ 완료" for about five seconds, then leaves; the others stay.
  await emit(tasks('completed', 'running'));
  const ended = column.locator('[data-kind="helper"][data-state-tone="completed"]');
  await ended.waitFor();
  const endedAt = Date.now();
  assert.match(await ended.locator('.work-helper-text').textContent(), /^A04-2 · 개발 · .* · 완료/);
  assert.equal(await ended.locator('.af-state-mark').getAttribute('data-kind'), 'done', 'It carries the shared done mark (shared/components/state-mark.js)');
  await page.waitForTimeout(4000);
  assert.equal(await ended.count(), 1, 'Still there after four seconds');
  await emit(tasks('completed', 'running'));
  assert.equal(await ended.count(), 1, 'A repaint in between does not restart or drop it');
  await page.waitForFunction(() => document.querySelector('.work-owner-helpers [data-state-tone="completed"]')?.hasAttribute('data-leaving'), null, { timeout: 3000 });
  const fadeAt = Date.now() - endedAt;
  await page.waitForFunction(() => !document.querySelector('.work-owner-helpers [data-state-tone="completed"]'), null, { timeout: 3000 });
  const goneAt = Date.now() - endedAt;
  assert.ok(fadeAt >= 4500 && fadeAt <= 6000 && goneAt <= 6500, `Fades at about five seconds (${fadeAt} ms) and is gone soon after (${goneAt} ms)`);
  assert.deepEqual((await progress()).map(([text]) => text.slice(0, 5)), ['A04-3']);

  // 4. With reduced motion it leaves at five seconds without a fade; then the empty column takes no room.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await emit(tasks('completed', 'completed'));
  await column.locator('[data-state-tone="completed"]').waitFor();
  const quietAt = Date.now();
  await page.waitForFunction(() => !document.querySelector('.work-owner-helpers [data-kind="helper"]'), null, { timeout: 7000 });
  const quietGone = Date.now() - quietAt;
  assert.ok(quietGone >= 4500 && quietGone <= 5800, `Leaves at five seconds (${quietGone} ms)`);
  await page.emulateMedia({ reducedMotion: null });
  // The helper column keeps its place when empty (Human 2026-11-18, message 44675a12).
  assert.equal(await columnShown(), true, 'An empty helper column keeps its place');
  const widths = await tree.locator('.work-owner-body').first().evaluate(body => [Math.round(body.getBoundingClientRect().width), Math.round(body.querySelector('.work-owner-helpers').getBoundingClientRect().width)]);
  assert.ok(widths[1] >= 180 && widths[1] <= widths[0] * 0.4, 'The empty helper column keeps a base width: ' + JSON.stringify(widths));

  // 5. A reopened screen lists no helper that had already ended, and the closed failure stays closed.
  await open(saved);
  await emit(tasks('completed', 'completed'));
  await tree.locator('[data-kind="request"]').first().waitFor();
  await page.waitForTimeout(150);
  assert.deepEqual(await progress(), [], 'Nothing ended shows on opening');
  assert.equal(await columnShown(), true);
  // A failure not closed yet still shows on opening, until closed.
  await open();
  await emit(tasks('completed', 'completed'));
  await column.locator('[data-kind="helper"]').first().waitFor();
  assert.deepEqual((await progress()).map(([text, tone, close]) => [text.slice(0, 5), tone, close]), [['A04-4', 'failed', true]]);
  await column.locator('[data-kind="helper"]').focus();
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => !document.querySelector('.work-owner-helpers [data-kind="helper"]'));

  // 6. No query line opens an ended-helper list (Human 2026-11-18, message 42fe1523).
  assert.equal(await tree.locator('.work-query-helpers-toggle').count(), 0, 'No "· 보조자 N" on query lines');
  assert.equal(await tree.locator('[data-kind="helper-history"]').count(), 0);
}

module.exports = { checkFinishedHelpers };
