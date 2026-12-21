const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');
const { ownerChats } = require('../support/owner-chats.cjs');

// A helper's request and result open together from the owner window (Human 2026-11-18, message 993f673e; before, 2026-11-16,
// two marks opened editor tabs): one document mark at the end of a helper's line opens a modal in this screen, the request
// and the result as one report. Query lines list no helpers (Human 2026-11-18, message 42fe1523). The webview sends only
// the helper and run IDs; the host reads the files. AF_OWNER_HELPER_DOCS_MEDIA=<docs/artifact/media> also writes the captures there;
// AF_OWNER_HELPER_REPORT_RUN=<agents>/<agent>/runs/<run> also draws that recorded helper run's modal for review.
async function checkOwnerHelperDocs(page) {
  await page.setViewportSize({ width: 1000, height: 560 });
  await page.goto(new URL('/center?lang=ko&view=flow', page.url()).href);
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await emit({ type: 'control.center.project', view: 'flow' });
  const now = Date.now(), at = minutes => new Date(now - minutes * 60000).toISOString();
  const queries = [
    { request: '담당자 창 화면을 고쳐 주세요', status: 'completed', minutes: 40 },
    { request: '어제 고친 부분 설명해 주세요', status: 'completed', minutes: 20 },
    { request: '보조자 요청서와 보고서를 바로 열 수 있게 해 주세요', status: 'running', minutes: 6 }];
  const chat = { chatId: 'chat-a04', title: 'A04 작업', sessionRole: 'conductor', sessionNumbers: { 'main-a04': 'A04' },
    routes: queries.map((query, index) => ({ messageId: 'm' + index, producer: 'host', revision: 1, request: query.request, agentId: 'main-a04', status: 'completed', observedAt: at(query.minutes) })),
    outputs: [{ id: 'out', producer: 'host', revision: 1, runs: queries.map((query, index) => ({ agentId: 'main-a04', runId: 'run-q' + index, messageIds: ['m' + index], request: query.request,
      status: query.status, final: query.status !== 'running', text: query.status === 'running' ? '' : '답변', startedAt: at(query.minutes), model: 'claude-opus-5-5', reasoningEffort: 'high' })) }] };
  const helper = (agentId, runId, parentRunId, workProfile, started, finished) => ({ agentId, runId, parentRunId, role: workProfile === 'verification' ? 'verification' : 'work',
    workProfile, status: finished === undefined ? 'running' : 'completed', model: 'claude-opus-5-5', startedAt: at(started),
    ...(finished === undefined ? {} : { finishedAt: at(finished), result: { availability: 'recorded', summary: '끝났습니다' } }) });
  const tasks = { type: 'project.tasks', modelAliases: { 'claude-opus-5-5': 'opus-5.5' }, helperNumbers: { 'main-a04': { 'work-a04-screen': 1, 'explore-a04-notes': 2, 'work-a04-helper-docs': 3 } },
    entries: [{ id: 'wf-a04', mainAgentId: 'main-a04', status: 'active', tasks: [
      { id: 't1', title: '담당자 창 화면 수정', workStatus: 'completed', runs: [helper('work-a04-screen', 'run-screen-1', 'run-q0', 'work', 38, 26)] },
      { id: 't2', title: '이전 변경 조사', workStatus: 'completed', runs: [helper('explore-a04-notes', 'run-notes-1', 'run-q0', 'explore', 37, 33)] },
      { id: 't3', title: '보조자 요청서·보고서 아이콘', workStatus: 'running', runs: [helper('work-a04-helper-docs', 'run-docs-1', 'run-q2', 'work', 5)] }] }],
    team: { status: 'ok', workers: [] } };
  await emit({ type: 'control.flow.snapshot', chats: ownerChats([chat]) });
  await emit(tasks);
  const tree = page.locator('.work-tree.work-queries');
  const settled = () => page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity), null, { timeout: 15000 });
  await tree.locator('[data-kind="helper"]').first().waitFor();
  await settled();
  const sent = () => page.evaluate(() => window.sentMessages.slice());
  const sentSince = async count => (await sent()).slice(count);

  // 1. The working helper's line ends with one mark for its request and result, usable while the helper works.
  const working = tree.locator('[data-kind="helper"]');
  assert.equal(await working.count(), 1, 'Only the working helper is on the right (the earlier decision stays)');
  const docs = await working.locator('.work-helper-doc').evaluateAll(buttons => buttons.map(button => ({ title: button.title,
    disabled: button.getAttribute('aria-disabled'), label: button.getAttribute('aria-label'), popup: button.getAttribute('aria-haspopup'), svg: button.querySelectorAll('svg path').length })));
  assert.deepEqual(docs, [{ title: 'A04-3 요청·결과', disabled: null, label: 'A04-3 요청·결과', popup: 'dialog', svg: 1 }], JSON.stringify(docs));
  assert.equal(await working.getAttribute('data-helper-role'), 'work', 'The helper keeps its kind');
  const placement = await working.evaluate(row => { const head = row.querySelector('.work-session-head').getBoundingClientRect(), docs = row.querySelector('.work-helper-docs').getBoundingClientRect(), text = row.querySelector('.work-helper-text').getBoundingClientRect();
    return { end: Math.round(head.right - docs.right), after: docs.left >= text.right - 0.5, height: Math.round(row.getBoundingClientRect().height) }; });
  assert.ok(placement.end <= 4 && placement.after && placement.height === 22, 'The mark ends the line, after its text, on one 22px line: ' + JSON.stringify(placement));
  // Faint until the line is pointed at.
  const mark = working.locator('.work-helper-doc');
  const opacity = () => mark.evaluate(button => Number(getComputedStyle(button).opacity));
  await page.mouse.move(5, 5); await page.waitForTimeout(250);
  const faint = await opacity();
  await working.hover(); await page.waitForTimeout(250);
  const clear = await opacity();
  assert.ok(faint < 0.6 && clear > 0.8, `Faint at rest (${faint}), clear when pointed at (${clear})`);
  const media = process.env.AF_OWNER_HELPER_DOCS_MEDIA, out = artifactDirectory('owner-helper-docs');
  const ownerArea = tree.locator('.work-owner').first();
  await ownerArea.screenshot({ path: path.join(out, 'owner-helper-docs.png') });
  if (media) fs.copyFileSync(path.join(out, 'owner-helper-docs.png'), path.join(media, 'owner-helper-docs__v2.png'));

  // 2. Choosing the mark sends only the helper and run and opens the modal; the line's own choice (revealing the helper's
  // box in the chat) does not follow.
  const modal = page.locator('dialog.helper-report');
  const modalState = () => page.evaluate(() => { const dialog = document.querySelector('dialog.helper-report'); return dialog ? { open: dialog.open,
    role: dialog.getAttribute('role'), modal: dialog.getAttribute('aria-modal'), labelled: document.getElementById(dialog.getAttribute('aria-labelledby'))?.textContent,
    meta: [...dialog.querySelectorAll('.helper-report-meta > span')].map(span => span.textContent), focusInside: dialog.contains(document.activeElement) } : undefined; });
  let before = (await sent()).length;
  await mark.click();
  assert.deepEqual(await sentSince(before), [{ type: 'work.helper.report', agentId: 'work-a04-helper-docs', runId: 'run-docs-1' }], 'Only the helper and run go out; no reveal');
  await modal.waitFor({ state: 'visible' });
  const opened = await modalState();
  assert.deepEqual({ ...opened, meta: opened.meta.slice(0, 2) }, { open: true, role: 'dialog', modal: 'true', labelled: 'A04-3 · 개발 · 보조자 요청서·보고서 아이콘',
    meta: ['진행 중', 'opus-5.5'], focusInside: true }, JSON.stringify(opened));
  assert.match(opened.meta[2] || '', /^\d+분$/, 'The time the helper has worked: ' + JSON.stringify(opened.meta));
  // The host's answer renders both parts as Markdown, top to bottom: tables, lists, code and links.
  const request = ['Title: 보조자 요청서·보고서 아이콘', '', '## Goal', '', '보조자 줄 끝의 **아이콘 하나**로 엽니다.', '', '## Scope', '',
    '| 항목 | 값 |', '|---|---|', '| 아이콘 | 1개 |', '', '- 툴팁 `A04-1 요청·결과`', '- [설계](https://example.com/design)', '', '```js', 'open(helper);', '```'].join('\n');
  await emit({ type: 'work.helper.report.result', agentId: 'other-helper', runId: 'run-other', request: '엉뚱한 요청', result: '엉뚱한 결과' });
  await emit({ type: 'work.helper.report.result', agentId: 'work-a04-helper-docs', runId: 'run-docs-1', request });
  const drawn = await modal.evaluate(dialog => {
    const parts = [...dialog.querySelectorAll('.helper-report-section')];
    const of = key => dialog.querySelector(`.helper-report-section[data-section="${key}"]`);
    return { order: parts.map(part => part.dataset.section), headings: parts.map(part => part.querySelector('.helper-report-heading').textContent),
      table: of('request').querySelectorAll('table td').length, list: of('request').querySelectorAll('ul > li').length,
      code: of('request').querySelector('pre code')?.textContent.trim(), link: of('request').querySelector('a')?.getAttribute('href'),
      strong: of('request').querySelector('strong')?.textContent, sections: [...of('request').querySelectorAll('.work-doc-heading')].map(heading => heading.textContent),
      result: of('result').querySelector('.helper-report-note')?.textContent, stray: dialog.textContent.includes('엉뚱한') };
  });
  assert.deepEqual(drawn, { order: ['request', 'result'], headings: ['요청', '결과'], table: 2, list: 2, code: 'open(helper);', link: 'https://example.com/design',
    strong: '아이콘 하나', sections: ['수행 목표', '수행 범위'], result: '작업이 끝나면 결과가 표시됩니다', stray: false }, JSON.stringify(drawn));
  // The modal's size: centred, at most 860px wide and 85% high, its body scrolling inside.
  const box = await modal.evaluate(dialog => { const rect = dialog.getBoundingClientRect(), body = dialog.querySelector('.helper-report-body');
    return { width: Math.round(rect.width), centre: Math.round(rect.left + rect.width / 2 - innerWidth / 2), maxHeight: rect.height <= innerHeight * 0.85 + 1, scrolls: getComputedStyle(body).overflowY }; });
  assert.ok(box.width <= 860 && Math.abs(box.centre) <= 1 && box.maxHeight && box.scrolls === 'auto', JSON.stringify(box));
  // The fade has ended: the modal and its backdrop are opaque, over the theme's own background.
  await page.waitForFunction(() => getComputedStyle(document.querySelector('dialog.helper-report')).opacity === '1');
  const surface = await modal.evaluate(dialog => ({ background: getComputedStyle(dialog).backgroundColor }));
  assert.ok(!/rgba\(.*, 0\)|transparent/.test(surface.background), 'The modal has an opaque theme background: ' + JSON.stringify(surface));
  await page.screenshot({ path: path.join(out, 'owner-helper-report-modal.png') });
  if (media) fs.copyFileSync(path.join(out, 'owner-helper-report-modal.png'), path.join(media, 'owner-helper-report-modal__v1.png'));
  assert.equal((await sentSince(before)).filter(message => message.type === 'requests.reveal').length, 0, 'Nothing revealed the helper in the chat');
  // Escape closes it and the focus goes back to the mark.
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('work-helper-doc')), true, 'Escape returns the focus to the mark');
  // × closes it too, and a click on the backdrop.
  await mark.click(); await modal.waitFor({ state: 'visible' });
  await emit({ type: 'work.helper.report.result', agentId: 'work-a04-helper-docs', runId: 'run-docs-1', request: 'Title: x\n', result: '# 결과 보고\n\n- 끝났습니다' });
  assert.equal(await modal.locator('.helper-report-section[data-section="result"] .markdown-body li').textContent(), '끝났습니다', 'A written result renders as Markdown');
  await modal.locator('.helper-report-close').click();
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('work-helper-doc')), true, '× returns the focus to the mark');
  await mark.click(); await modal.waitFor({ state: 'visible' });
  await page.mouse.click(4, 4);
  await modal.waitFor({ state: 'hidden' });
  // A run the records do not hold says so in the modal.
  await mark.click(); await modal.waitFor({ state: 'visible' });
  await emit({ type: 'work.helper.report.result', agentId: 'work-a04-helper-docs', runId: 'run-docs-1', error: 'work-a04-helper-docs의 실행 run-docs-1에 기록된 request.md 파일이 없습니다' });
  assert.match(await modal.locator('.helper-report-error').textContent(), /요청과 결과를 읽지 못했습니다.*run-docs-1/);
  await page.keyboard.press('Escape'); await modal.waitFor({ state: 'hidden' });
  before = (await sent()).length;
  await working.locator('.work-helper-task').click();
  assert.deepEqual((await sentSince(before)).map(message => [message.type, message.helper]), [['requests.reveal', 'work-a04-helper-docs']], 'The line itself still opens the helper in the chat');
  // The keyboard reaches the mark from the line it is on: Tab from the line, Enter opens.
  await working.focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('work-helper-doc')), true, 'Tab from the helper line reaches its mark');
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  assert.equal(ring, 'solid', 'The keyboard focus ring shows');
  before = (await sent()).length;
  await page.keyboard.press('Enter');
  assert.deepEqual((await sentSince(before)).map(message => message.type), ['work.helper.report']);
  await modal.waitFor({ state: 'visible' }); await page.keyboard.press('Escape'); await modal.waitFor({ state: 'hidden' });
  assert.equal(await tree.locator('.work-helper-doc[tabindex="0"]').count(), 1, 'Only the focused line\'s mark is a Tab stop');
  // With reduced motion the modal opens without a fade.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mark.click(); await modal.waitFor({ state: 'visible' });
  const still = await modal.evaluate(dialog => ({ motion: dialog.dataset.motion, opacity: getComputedStyle(dialog).opacity, transition: getComputedStyle(dialog).transitionDuration }));
  assert.deepEqual(still, { motion: 'none', opacity: '1', transition: '0s' }, JSON.stringify(still));
  await page.keyboard.press('Escape'); await modal.waitFor({ state: 'hidden' });
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // 3. A query line opens no helper list (Human 2026-11-18, message 42fe1523: "보조자 남기지 말고 접었다 폈다 하는것도 삭제").
  const queryLines = tree.locator('[data-kind="request"]');
  const counts = await queryLines.evaluateAll(rows => rows.map(row => [row.querySelector('.work-query-helpers-toggle') === null, row.getAttribute('aria-expanded')]));
  assert.ok(counts.every(([none, expanded]) => none && expanded === null), JSON.stringify(counts));
  assert.equal(await tree.locator('[data-kind="helper-history"]').count(), 0);

  // 4. Updates keep every line: the same records, then passing time, rebuild nothing and restart no dots.
  await page.mouse.move(5, 5);
  await page.evaluate(() => {
    for (const row of document.querySelectorAll('.work-tree [data-tree-key]')) row.__kept = true;
    window.__dots = document.querySelector('.work-tree [data-kind="helper"] .work-pulse > i')?.getAnimations()[0];
    window.__changes = { added: 0, removed: 0 };
    new MutationObserver(records => { for (const record of records) { window.__changes.added += record.addedNodes.length; window.__changes.removed += record.removedNodes.length; } })
      .observe(document.querySelector('.work-tree'), { childList: true, subtree: true });
  });
  await emit({ type: 'control.flow.snapshot', chats: ownerChats([chat]) });
  await emit(tasks);
  await page.waitForTimeout(100);
  const kept = await page.evaluate(() => ({ changes: window.__changes, fresh: [...document.querySelectorAll('.work-tree [data-tree-key]')].filter(row => !row.__kept).length,
    dots: window.__dots === document.querySelector('.work-tree [data-kind="helper"] .work-pulse > i')?.getAnimations()[0] }));
  assert.deepEqual(kept, { changes: { added: 0, removed: 0 }, fresh: 0, dots: true }, 'The same records change no node: ' + JSON.stringify(kept));
  // Ten minutes later only the time text moves (a text node swap inside the time span), and the dots keep running.
  await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() + 600000; window.__changes = { added: 0, removed: 0 }; });
  await emit({ type: 'control.flow.snapshot', chats: ownerChats([chat]) });
  await page.waitForTimeout(100);
  const later = await page.evaluate(() => ({ fresh: [...document.querySelectorAll('.work-tree [data-tree-key]')].filter(row => !row.__kept).length,
    dots: window.__dots === document.querySelector('.work-tree [data-kind="helper"] .work-pulse > i')?.getAnimations()[0],
    time: document.querySelector('.work-tree [data-kind="helper"] .work-helper-state').textContent, docs: document.querySelectorAll('.work-tree .work-helper-doc').length }));
  assert.deepEqual(later, { fresh: 0, dots: true, time: ' · 진행 중 · 15분', docs: 1 }, 'Passing time rebuilds no line: ' + JSON.stringify(later));


  // 5. Review with a recorded run: its state, request and report as the runtime keeps them, the helper seen finishing.
  const recorded = process.env.AF_OWNER_HELPER_REPORT_RUN;
  if (recorded) {
    const state = JSON.parse(fs.readFileSync(path.join(recorded, 'state.json'), 'utf8'));
    const read = name => fs.existsSync(path.join(recorded, name)) ? fs.readFileSync(path.join(recorded, name), 'utf8') : undefined;
    const request = read('request.md'), result = read('result.md'), title = /^Title:\s*(.+)$/m.exec(request || '')?.[1] || state.agentId;
    const run = { agentId: state.agentId, runId: state.runId, parentRunId: 'run-q2', role: state.role || 'work', workProfile: state.workProfile || 'work',
      model: state.model || process.env.AF_OWNER_HELPER_REPORT_MODEL || 'claude-opus-5-5', startedAt: state.startedAt || state.acceptedAt };
    const recordedTasks = finished => ({ ...tasks, helperNumbers: { 'main-a04': { [state.agentId]: 1 } }, entries: [{ id: 'wf-recorded', mainAgentId: 'main-a04', status: 'active',
      tasks: [{ id: 'recorded', title, workStatus: finished ? state.status : 'running', runs: [{ ...run, status: finished ? state.status : 'running', ...(finished ? { finishedAt: state.finishedAt } : {}) }] }] }] });
    await page.setViewportSize({ width: 1280, height: 820 });
    await emit(recordedTasks(false));
    await tree.locator(`[data-kind="helper"] .work-helper-doc[data-run-id="${state.runId}"]`).waitFor();
    await emit(recordedTasks(true));
    await tree.locator(`[data-kind="helper"][data-state-tone="${state.status}"] .work-helper-doc[data-run-id="${state.runId}"]`).click();
    await emit({ type: 'work.helper.report.result', agentId: state.agentId, runId: state.runId, ...(request === undefined ? {} : { request }), ...(result === undefined ? {} : { result }) });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('dialog.helper-report')).opacity === '1');
    // The capture shows where the request ends and the result begins.
    await modal.evaluate(dialog => { const body = dialog.querySelector('.helper-report-body'), part = dialog.querySelector('.helper-report-section[data-section="result"]');
      body.scrollTop = part.offsetTop - body.offsetTop - body.clientHeight * 0.3; });
    await page.screenshot({ path: path.join(out, 'helper-report-modal.png') });
    if (media) fs.copyFileSync(path.join(out, 'helper-report-modal.png'), path.join(media, 'helper-report-modal__v1.png'));
    await page.keyboard.press('Escape'); await modal.waitFor({ state: 'hidden' });
  }
}

module.exports = { checkOwnerHelperDocs };
