const fs = require('node:fs');
const assert = require('node:assert/strict');
async function checkUiUxSafety(page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'host.initialize', panelId: 'review-probe', role: 'main', runtimeAvailable: true,
    botsEnabled: false, botsAvailable: false, companionAvailable: false,
    capabilities: { submit: { taskModes: ['direct'] }, send: { taskModes: ['direct'] } }
  } })));
  await settle();
  await page.evaluate(() => { window.performanceChat.state.timeline = []; window.performanceChat.renderTimeline(); });
  const envelope = { status: 'completed', resultPath: '/synthetic/result.md', resultText: '검토 결과 본문', decisionKind: null, decisionScope: null };
  await page.evaluate(envelope => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'chat.assistant', phase: 'final', text: JSON.stringify(envelope)
  } })), envelope);
  await settle();
  const envelopeDisplay = await page.locator('.message-assistant .message-content').last().textContent();
  assert.equal(envelopeDisplay.trim(), '검토 결과 본문');
  await page.locator('.message-assistant .answer-copy').last().click();
  assert.deepEqual(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'message.copy').at(-1)),
    {type: 'message.copy', text: envelope.resultText}, 'Copy exposes the answer, not internal result metadata');
  const untrusted = '<script>window.chatUnsafe = true</script>\n\n<img src=x onerror="window.chatUnsafe = true">\n\n[unsafe](javascript:window.chatUnsafe=true) [command](command:workbench.action.closeWindow) [data](data:text/html,test)';
  await page.evaluate(text => window.dispatchEvent(new MessageEvent('message', {data: {type: 'chat.assistant', phase: 'final', text}})), untrusted);
  await settle();
  const unsafeAnswer = page.locator('.message-assistant').last();
  assert.equal(await unsafeAnswer.locator('script, [onerror], [onclick], a[href^="javascript:"], a[href^="data:"]').count(), 0);
  assert.equal(await page.evaluate(() => window.chatUnsafe), undefined, 'Untrusted answer markup cannot run code');
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { parseClientMessage } = await importTypeScript('src/protocol/validator.ts');
  const commandLink = unsafeAnswer.locator('a[href^="command:"]');
  await commandLink.click();
  const rejectedLink = await page.evaluate(() => window.sentMessages.filter(message => message.type === 'link.open').at(-1));
  assert.equal(rejectedLink.href, 'command:workbench.action.closeWindow');
  assert.equal(parseClientMessage(rejectedLink), undefined, 'The host rejects command links before dispatch');
  await unsafeAnswer.locator('.answer-copy').click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(message => message.type === 'message.copy').at(-1).text), untrusted,
    'Copy retains source text without executing it');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'attachments.add', attachments: Array.from({ length: 101 }, (_, i) => ({
      id: 'review-file-' + i, kind: 'file', name: i + '.txt', uri: 'file:///synthetic/' + i + '.txt'
    }))
  } })));
  await settle();
  const attachmentCount = await page.locator('#attachment-list .attachment-chip').count();
  assert.equal(attachmentCount, 101);
  const stream = [];
  for (const finalChars of [16384, 65536, 262144]) {
    const result = await page.evaluate(async finalChars => {
      const api = window.performanceChat;
      api.state.timeline = Array.from({ length: 200 }, (_, i) => ({ id: 'review-history-' + i, type: 'assistant', phase: 'final', text: 'History ' + i }));
      api.renderTimeline();
      const proto = Object.getPrototypeOf(window.markdownit());
      const original = proto.render;
      const parses = [];
      proto.render = function(text, ...args) { const start = performance.now(); const output = original.call(this, text, ...args); parses.push({ chars: text.length, milliseconds: performance.now() - start }); return output; };
      const chunkBase = 'Text **bold** with `code` and a [link](https://example.com).\n\n';
      const chunk = chunkBase.repeat(Math.ceil(finalChars / 16 / chunkBase.length)).slice(0, Math.ceil(finalChars / 16));
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const start = performance.now();
      try {
        for (let i = 0; i < 16; i++) {
          window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.delta', runId: 'review-stream-' + finalChars, stream: 'final', id: 'review-stream-block-' + finalChars, text: chunk } }));
          await frame();
        }
        await new Promise(resolve => setTimeout(resolve, 180));
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.assistant', runId: 'review-stream-' + finalChars, phase: 'final', text: chunk.repeat(16) } }));
        await frame();
        return { finalChars: chunk.length * 16, fragments: 16, parseCalls: parses.length,
          totalCharsParsed: parses.reduce((sum, p) => sum + p.chars, 0),
          parseMilliseconds: +parses.reduce((sum, p) => sum + p.milliseconds, 0).toFixed(2),
          maximumParseMilliseconds: +Math.max(0, ...parses.map(p => p.milliseconds)).toFixed(2),
          wallMilliseconds: +(performance.now() - start).toFixed(2),
          fullTextPreserved: api.state.timeline.at(-1).text.length === chunk.length * 16 };
      } finally { proto.render = original; }
    }, finalChars);
    assert.equal(result.fullTextPreserved, true);
    stream.push(result);
  }
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  await page.evaluate(() => { const state = window.performanceChat.state; state.timeline = []; state.attachments = []; state.pendingRequests = []; state.orchestrateMode = false; window.performanceChat.renderTimeline(); });
  await page.locator('#prompt').fill('첨부 응답 대기');
  const drop = uri => page.evaluate(uri => {
    const dataTransfer = new DataTransfer(); dataTransfer.setData('text/uri-list', uri);
    document.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    return window.sentMessages.filter(m => m.type === 'attachments.addUris').at(-1);
  }, uri);
  const request = await drop('file:///synthetic/delayed.txt');
  assert.ok(request.requestId);
  assert.equal(await page.locator('#send-button').isDisabled(), true);
  const sendCount = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').length);
  const beforeSend = await sendCount();
  await page.locator('#prompt').press('Enter');
  assert.equal(await sendCount(), beforeSend, 'Enter cannot send without the pending drop');
  const staged = { id: 'drop-complete', kind: 'file', name: 'delayed.txt', uri: 'file:///synthetic/delayed.txt' };
  await emit({ type: 'attachments.add', requestId: request.requestId, attachments: [staged] });
  assert.equal(await page.locator('#send-button').isDisabled(), false);
  await page.locator('#prompt').press('Enter');
  const submitted = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1));
  assert.equal(submitted.attachments.length, 1); assert.equal(submitted.attachments[0].id, staged.id);
  await emit({ type: 'attachments.add', requestId: request.requestId, attachments: [staged] });
  assert.equal(await page.locator('#attachment-list .attachment-chip').count(), 0, 'duplicate completion cannot reattach a sent file');
  const cancelled = await drop('file:///synthetic/cancelled.txt');
  await page.locator('#attachment-list .attachment-remove').click();
  await emit({ type: 'attachments.add', requestId: cancelled.requestId, attachments: [{ ...staged, id: 'cancelled-host-file' }] });
  assert.equal(await page.locator('#attachment-list .attachment-chip').count(), 0);
  assert.equal(await page.evaluate(() => window.sentMessages.some(m => m.type === 'attachment.remove' && m.id === 'cancelled-host-file')), true);
  const rejected = await drop('file:///synthetic/missing.txt');
  await emit({ type: 'attachments.add', requestId: rejected.requestId, attachments: [] });
  assert.equal(await page.locator('#attachment-list .attachment-chip').count(), 0);
  const first = await drop('file:///synthetic/first.txt'), second = await drop('file:///synthetic/second.txt');
  await emit({ type: 'attachments.add', requestId: second.requestId, attachments: [{ ...staged, id: 'second-file' }] });
  assert.equal(await page.evaluate(() => window.performanceChat.state.attachments.filter(a => a.pending).length), 1);
  await emit({ type: 'attachments.add', requestId: first.requestId, attachments: [] });
  assert.equal(await page.evaluate(() => window.performanceChat.state.attachments.some(a => a.pending)), false);
  const attachmentRendering = await page.evaluate(() => {
    const state = window.performanceChat.state, list = document.getElementById('attachment-list');
    const items = Array.from({ length: 100 }, (_, i) => ({ id: 'cost-' + i, kind: 'file', name: i + '.txt', uri: 'file:///synthetic/' + i }));
    state.attachments = [];
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'attachments.add', attachments: [] } }));
    const observer = new MutationObserver(() => {}); observer.observe(list, { childList: true });
    for (const item of items) window.dispatchEvent(new MessageEvent('message', { data: { type: 'attachments.add', attachments: [item] } }));
    const addedChipNodes = observer.takeRecords().reduce((sum, change) => sum + change.addedNodes.length, 0); observer.disconnect();
    const button = list.querySelector('button'); button.focus();
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'attachments.add', attachments: [{ id: 'next-file', kind: 'file', name: 'next.txt', uri: 'file:///synthetic/next' }] } }));
    return { addedChipNodes, retainedFiles: state.attachments.length, focusRetainedAfterArrival: document.activeElement === button };
  });
  assert.equal(attachmentRendering.addedChipNodes, 100); assert.equal(attachmentRendering.retainedFiles, 101); assert.equal(attachmentRendering.focusRetainedAfterArrival, true);

  await page.clock.install();
  await page.goto(new URL('/center?view=dashboard', page.url()).href);
  await emit({ type: 'control.center.project', projectRoot: '/synthetic', view: 'dashboard' });
  await page.locator('.dashboard-refresh').click();
  await page.clock.fastForward(31000);
  assert.equal(await page.locator('.dashboard-refresh').isDisabled(), false, 'lost read replies cannot permanently disable manual refresh');
  const expiredRequests = await page.evaluate(() => window.sentMessages.filter(m => ['usage.request', 'usage.account.request'].includes(m.type)).length);
  await page.clock.fastForward(60000);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => ['usage.request', 'usage.account.request'].includes(m.type)).length), expiredRequests, 'automatic polls keep slow read identities until a reply or manual retry');
  const slowUsage = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'usage.request').at(-1));
  const slowAccount = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'usage.account.request').at(-1));
  await emit({ type: 'usage.report', requestId: slowUsage.requestId, runs: [], issues: [] });
  await emit({ type: 'usage.account.report', requestId: slowAccount.requestId, accounts: [] });
  await page.locator('.dashboard-refresh').click();
  const dashboardRecovery = await page.evaluate(() => ({ usageRequests: window.sentMessages.filter(m => m.type === 'usage.request').length, accountRequests: window.sentMessages.filter(m => m.type === 'usage.account.request').length }));
  assert.ok(dashboardRecovery.accountRequests >= 2);

  await emit({ type: 'control.center.project', projectRoot: '/synthetic', view: 'notes' });
  await emit({ type: 'notes.list.result', scope: 'workspace', notes: [], folders: [] });
  await page.locator('#notes-new').click();
  const initial = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').at(-1));
  await page.locator('#notes-body').fill('확인 누락 중 편집한 본문');
  await page.clock.fastForward(31000);
  const reconcile = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.list' && m.requestId).at(-1));
  assert.ok(reconcile?.requestId);
  await page.clock.fastForward(31000);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.list' && m.requestId).at(-1).requestId), reconcile.requestId, 'late reconciliation replies remain usable across reminders');
  await page.locator('#notes-more').click();
  assert.equal(await page.locator('#notes-save-copy').isVisible(), true);
  await page.keyboard.press('Escape');
  assert.ok((await page.locator('#notes-status').textContent()).length > 0);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').length), 1, 'unknown writes are not blindly retried');
  await emit({ type: 'notes.list.result', scope: 'workspace', requestId: reconcile.requestId, notes: [{ ...initial.note, revision: 1, updatedAt: new Date().toISOString() }], folders: [] });
  const followup = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').at(-1));
  assert.equal(followup.note.body, '확인 누락 중 편집한 본문'); assert.equal(followup.note.revision, 1);
  await emit({ type: 'notes.save.result', scope: 'workspace', requestId: initial.requestId, id: initial.note.id, note: { ...initial.note, revision: 1 } });
  // Typing does not dim the note controls; a still-unacknowledged write is visible as no new save after the typing pause.
  const savesBeforeLateEdit = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').length);
  await page.locator('#notes-body').fill('확인 누락 중 편집한 본문과 이어 쓴 문장'); await page.clock.fastForward(1100);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').length), savesBeforeLateEdit, 'late old ACK cannot release a newer write');
  await emit({ type: 'notes.save.result', scope: 'workspace', requestId: followup.requestId, id: followup.note.id, note: { ...followup.note, revision: 2 } });
  const continued = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').at(-1));
  assert.equal(continued.note.body, '확인 누락 중 편집한 본문과 이어 쓴 문장'); assert.equal(continued.note.revision, 2);
  await emit({ type: 'notes.save.result', scope: 'workspace', requestId: continued.requestId, id: continued.note.id, note: { ...continued.note, revision: 3 } });
  assert.equal(await page.locator('#notes-back').isDisabled(), false);
  // A conflicting store observation preserves the draft and offers an explicit copy.
  await page.locator('#notes-body').fill('다른 창 충돌에서 보존할 본문'); await page.clock.fastForward(1100);
  const conflicting = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').at(-1));
  await page.clock.fastForward(31000);
  const conflictRead = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.list' && m.requestId).at(-1));
  await emit({ type: 'notes.list.result', scope: 'workspace', requestId: conflictRead.requestId, notes: [{ ...conflicting.note, body: '다른 창의 저장', revision: 4 }], folders: [] });
  assert.equal(await page.locator('#notes-body').inputValue(), '다른 창 충돌에서 보존할 본문');
  await page.locator('#notes-more').click();
  await page.locator('#notes-save-copy').click();
  const copy = await page.evaluate(() => window.sentMessages.filter(m => m.type === 'notes.save').at(-1));
  assert.notEqual(copy.note.id, conflicting.note.id); assert.equal(copy.note.body, conflicting.note.body); assert.equal(copy.note.revision, 0);
  await emit({ type: 'notes.save.result', scope: 'workspace', requestId: conflicting.requestId, id: conflicting.note.id, note: { ...conflicting.note, revision: 4 } });
  await emit({ type: 'notes.save.result', scope: 'workspace', requestId: copy.requestId, id: copy.note.id, note: { ...copy.note, revision: 1 } });
  assert.equal(await page.locator('#notes-back').isDisabled(), false);
  const report = { host: 'browser fixture; simulated acquireVsCodeApi', envelopeDisplay, attachmentCount, stream,
    answerSafety: { resultMetadataExcludedFromCopy: true, activeMarkupBlocked: true, sourceCopyPreserved: true },
    uriDrop: { delayedSendBlocked: true, submittedFiles: submitted.attachments.length, cancelledCompletionIgnored: true, duplicateCompletionIgnored: true, overlappingBatchesPreserved: true },
    attachmentRendering, dashboardRecovery, noteRecovery: { savedRevisionReconciled: true, newerDraftSubmitted: true, oldAcknowledgementIgnored: true, conflictDraftPreserved: true, explicitCopySaved: true } };

  if (process.env.AF_UI_UX_REPORT) fs.writeFileSync(process.env.AF_UI_UX_REPORT, JSON.stringify(report, null, 2) + '\n');

  console.log(JSON.stringify(report, null, 2));
}
module.exports = { checkUiUxSafety };
