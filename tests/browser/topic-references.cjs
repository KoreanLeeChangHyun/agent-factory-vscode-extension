const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { artifactDirectory } = require('../support/artifact-output.cjs');

// Browser fixture check: acquireVsCodeApi is simulated and the host's numbering store is the real module run in Node.
async function checkTopicReferences(page) {
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { assignProposals, parseProposalClaims, EMPTY_TOPIC_REGISTRY, typedReferences } = await importTypeScript('src/modules/chat/topic-references.ts');
  const artifacts = artifactDirectory('topic-references', process.env.AF_RENDERING_ARTIFACT_DIR);
  fs.mkdirSync(artifacts, { recursive: true });
  let registry = EMPTY_TOPIC_REGISTRY;
  const chatId = 'main-topic-fixture';
  const frame = () => page.evaluate(() => new Promise(requestAnimationFrame));
  const emit = async value => { await page.evaluate(value => window.postMessage(value, '*'), value); await frame(); };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  // The fixture host answers every claim the way the extension host does: one queue, numbers assigned once.
  let answered = 0;
  const serveClaims = async () => {
    const claims = await sent('topicReferences.claim');
    for (const message of claims.slice(answered)) {
      assert.equal(message.chatId, chatId);
      const parsed = parseProposalClaims(message.claims);
      assert.ok(parsed, 'the view sends a valid claim');
      registry = assignProposals(registry, parsed);
      await emit({ type: 'topicReferences.state', chatId, registry });
    }
    answered = claims.length;
  };
  const numbers = () => page.locator('.message .proposal-ref-number').allTextContents();
  const capability = { model: true, taskModes: ['direct', 'orchestrate'] };
  const open = async () => {
    await emit({ type: 'host.initialize', panelId: 'topic-panel', role: 'main', runtimeAvailable: true, capabilities: { submit: capability, send: capability } });
    await emit({ type: 'session.bound', agentId: chatId, conversationId: 'conversation-1', reset: true });
    await emit({ type: 'topicReferences.state', chatId, registry });
  };
  await open();

  const first = ['첨부 방식을 두 가지 제안드립니다.', '', '[[topic: 파일 첨부]]', '',
    '- [[proposal: 붙여넣기·드래그]] **붙여넣기·드래그 앤 드롭 지원**: 입력창에 바로 붙여 넣습니다.',
    '- [[proposal: 첨부 목록·미리보기]] **첨부 목록·미리보기 구성**: 첨부를 목록으로 보여 줍니다.', '', '어느 쪽이 좋을지 말씀해 주세요.'].join('\n');
  const second = ['[[topic: 대화 편의]]', '', '### [[proposal: 제안 번호·이어서 대화]] 제안 번호와 이어서 대화', '각 제안에 번호를 붙입니다.'].join('\n');
  const followUp = ['앞의 첨부 주제에 이어 하나 더 제안드립니다.', '', '[[topic: 파일 첨부]]', '', '- [[proposal: 크기 제한 안내]] 큰 파일은 미리 알려 드립니다.'].join('\n');
  const plain = '번호 없는 일반 답변입니다.\n\n- 목록 항목\n- 둘째 항목';

  // Streaming shows the marker as an unnumbered placeholder without controls; completion assigns the number once.
  await emit({ type: 'chat.delta', runId: 'run-a', id: 'delta-a', stream: 'final', text: first.slice(0, first.indexOf('- [[proposal: 첨부')) });
  assert.deepEqual(await numbers(), ['#…']);
  assert.equal(await page.locator('.message .proposal-ref-action').count(), 0);
  assert.equal((await sent('topicReferences.claim')).length, 0, 'a streaming preview never claims numbers');
  await emit({ type: 'chat.assistant', runId: 'run-a', text: first, phase: 'final' });
  await serveClaims();
  await emit({ type: 'chat.assistant', runId: 'run-b', text: second, phase: 'final' });
  await serveClaims();
  await emit({ type: 'chat.assistant', runId: 'run-c', text: followUp, phase: 'final' });
  await serveClaims();
  await emit({ type: 'chat.assistant', runId: 'run-plain', text: plain, phase: 'final' });
  await serveClaims();
  assert.deepEqual(await numbers(), ['#1-1', '#1-2', '#2-1', '#1-3']);
  assert.deepEqual(await page.locator('.message .topic-ref-label').allTextContents(), ['#1파일 첨부', '#2대화 편의', '#1파일 첨부']);
  assert.equal(await page.locator('.message').filter({ hasText: '번호 없는 일반 답변' }).locator('.proposal-ref, .topic-ref-label').count(), 0, 'ordinary answers are unchanged');
  assert.equal(await page.locator('.message', { hasText: '[[proposal' }).count(), 0, 'markers never show as text');
  // Re-rendering the same answers claims nothing new and keeps every number.
  const claimsBefore = (await sent('topicReferences.claim')).length;
  await emit({ type: 'topicReferences.state', chatId, registry });
  await serveClaims();
  assert.equal((await sent('topicReferences.claim')).length, claimsBefore);
  assert.deepEqual(await numbers(), ['#1-1', '#1-2', '#2-1', '#1-3']);
  await page.screenshot({ path: path.join(artifacts, 'answers-795.png'), fullPage: true });

  // Continue adds reference tags; the draft and the attachment stay, nothing is sent.
  await page.locator('#prompt').fill('작성 중인 초안');
  await emit({ type: 'attachments.add', attachments: [{ id: 'file-one', kind: 'file', name: 'notes.md', uri: 'file:///fixture/notes.md' }] });
  const continueButton = id => page.locator(`.message .proposal-ref[data-proposal-id="${id}"] .proposal-ref-continue`);
  await continueButton('1-2').click();
  await continueButton('2-1').focus();
  await page.keyboard.press('Enter');
  await continueButton('1-1').click();
  await frame();
  assert.deepEqual(await page.locator('.proposal-reference-list .proposal-reference-number').allTextContents(), ['#1-2', '#2-1', '#1-1']);
  assert.equal(await continueButton('1-2').getAttribute('aria-pressed'), 'true');
  // Clicking an added proposal again removes it; Delete on a tag removes that tag.
  await continueButton('1-1').click();
  await frame();
  assert.deepEqual(await page.locator('.proposal-reference-list .proposal-reference-number').allTextContents(), ['#1-2', '#2-1']);
  assert.equal(await page.locator('#prompt').inputValue(), '작성 중인 초안');
  assert.equal(await page.locator('#attachment-list .attachment-chip').count(), 1);
  assert.equal((await sent('chat.send')).length, 0, 'selecting references never sends');
  await page.setViewportSize({ width: 380, height: 720 });
  await frame();
  const composer = page.locator('.composer');
  const tagBox = await page.locator('.proposal-reference-list').boundingBox();
  const composerBox = await composer.boundingBox();
  assert.ok(tagBox.x >= composerBox.x && tagBox.x + tagBox.width <= composerBox.x + composerBox.width + 1, 'tags stay inside a narrow composer');
  await composer.screenshot({ path: path.join(artifacts, 'composer-380.png') });
  await page.locator('.message').filter({ hasText: '첨부 방식' }).screenshot({ path: path.join(artifacts, 'answer-380.png') });
  await page.setViewportSize({ width: 795, height: 900 });
  await page.locator('.proposal-reference-list .proposal-reference-open').nth(1).focus();
  await page.keyboard.press('Delete');
  await frame();
  assert.deepEqual(await page.locator('.proposal-reference-list .proposal-reference-number').allTextContents(), ['#1-2']);
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'proposal-reference-open', 'focus stays on the remaining tag');

  // Copy carries number, title, topic and the proposal's original text.
  await page.locator('.message .proposal-ref[data-proposal-id="1-2"] .proposal-ref-copy').click();
  const copied = (await sent('message.copy')).at(-1).text;
  assert.equal(copied.split('\n')[0], '#1-2 첨부 목록·미리보기');
  assert.match(copied, /\n\n- \*\*첨부 목록·미리보기 구성\*\*: 첨부를 목록으로 보여 줍니다\.$/);

  // A tag opens its original answer.
  await page.locator('.message').last().scrollIntoViewIfNeeded();
  await page.locator('.proposal-reference-list .proposal-reference-open').first().click();
  const target = page.locator('.proposal-ref-target');
  assert.equal(await target.count(), 1);
  assert.match(await target.textContent(), /첨부 목록·미리보기 구성/);
  assert.ok(await target.isVisible());

  // Sending links the selected and typed references; the typed text stays exactly as written.
  await page.locator('#prompt').fill('2-1 하고 이거 합치면 어떻게 되나요?');
  await page.locator('#prompt').press('Enter');
  const send = (await sent('chat.send')).at(-1);
  assert.equal(send.text, '2-1 하고 이거 합치면 어떻게 되나요?');
  assert.deepEqual(send.execution.proposalReferences, ['1-2']);
  assert.deepEqual(typedReferences(send.text, registry).proposals, ['2-1'], 'the host resolves the typed number to this chat');
  assert.equal(await page.locator('.proposal-reference-list .proposal-reference-chip').count(), 0, 'the composer tags clear with the draft');
  await emit({ type: 'chat.started', id: send.id, text: send.text, attachments: send.attachments });
  const sentMessage = page.locator('.message-user').last();
  assert.deepEqual(await sentMessage.locator('.proposal-reference-number').allTextContents(), ['#1-2', '#2-1']);
  await sentMessage.screenshot({ path: path.join(artifacts, 'sent-message.png') });

  // Reopening with a fresh view state restores the same numbers from the host for restored history.
  await page.reload();
  answered = 0;
  await open();
  await emit({ type: 'conversation.history', agentId: chatId, history: { conversationId: 'conversation-1', messages: [
    { type: 'user', id: 'history-user-run-a', runId: 'run-a', text: '첨부 방법 제안해 줘' },
    { type: 'assistant', id: 'history-assistant-run-a', runId: 'run-a', text: first, phase: 'final' },
    { type: 'user', id: 'history-user-run-b', runId: 'run-b', text: '대화 편의도' },
    { type: 'assistant', id: 'history-assistant-run-b', runId: 'run-b', text: second, phase: 'final' },
    { type: 'user', id: 'history-user-run-c', runId: 'run-c', text: '첨부 더', submission: { taskMode: 'direct', businessMode: 'normal', goal: false, proposalReferences: ['1-1'] } },
    { type: 'assistant', id: 'history-assistant-run-c', runId: 'run-c', text: followUp, phase: 'final' }] } });
  await serveClaims();
  assert.equal((await sent('topicReferences.claim')).length, 0, 'restored answers already have numbers');
  assert.deepEqual(await numbers(), ['#1-1', '#1-2', '#2-1', '#1-3']);
  assert.deepEqual(await page.locator('.message-user .proposal-reference-number').allTextContents(), ['#1-1']);
  await page.screenshot({ path: path.join(artifacts, 'reopened-795.png'), fullPage: true });

  // A synthesized summary links the numbered proposals of its source answers; its own sentences are never numbered.
  const sourceRun = (runId, text) => ({ agentId: 'main-' + runId, runId, request: 'request ' + runId, status: 'completed', text,
    messageIds: ['message-' + runId], final: true, conflicts: [] });
  const synthesisRuns = [
    sourceRun('run-s1', '[[topic: 파일 첨부]]\n\n- [[proposal: 형식 검사]] 허용 형식을 미리 검사합니다.'),
    sourceRun('run-s2', '[[topic: 검색]]\n\n- [[proposal: 최근 검색어]] 최근 검색어를 보여 줍니다.')];
  const sourceKey = JSON.stringify(synthesisRuns.map(run => [run.agentId, run.runId, run.request, run.status, run.final, run.text, run.conflicts]));
  await emit({ type: 'chat.output', output: { id: 'output-summary', producer: 'host-one', revision: 1, runs: synthesisRuns,
    synthesis: { status: 'ready', sourceKey, text: '두 답변을 합치면 형식 검사와 최근 검색어입니다 [1][2].\n\n- [[proposal: 요약이 만든 항목]] 요약 문장' } } });
  await serveClaims();
  const summary = page.locator('[data-id="output-summary"]');
  assert.equal(await summary.locator('.output-synthesis .proposal-ref, .output-synthesis .topic-ref-label').count(), 0, 'summary sentences get no numbers');
  assert.doesNotMatch(await summary.locator('.output-synthesis').innerText(), /\[\[proposal|#…/);
  assert.equal(registry.proposals.some(item => item.title === '요약이 만든 항목'), false, 'the summary never claims a number');
  assert.deepEqual(await summary.locator('.proposal-source-list .proposal-ref-number').allTextContents(), ['#1-4', '#3-1']);
  assert.equal(await summary.locator('details.output-sources').evaluate(element => element.open), false);
  await summary.locator('.proposal-source-list .proposal-ref[data-proposal-source="3-1"] .proposal-ref-continue').click();
  assert.deepEqual(await page.locator('.proposal-reference-list .proposal-reference-number').allTextContents(), ['#3-1']);
  await summary.locator('.proposal-source-list .proposal-ref[data-proposal-source="3-1"] .proposal-ref-copy').click();
  assert.match((await sent('message.copy')).at(-1).text, /^#3-1 최근 검색어\n/);
  await summary.screenshot({ path: path.join(artifacts, 'summary-sources.png') });
  await summary.locator('.proposal-source-list .proposal-ref[data-proposal-source="1-4"] .proposal-ref-open').click();
  assert.equal(await summary.locator('details.output-sources').evaluate(element => element.open), true, 'the jump opens the collapsed original');
  assert.match(await page.locator('.proposal-ref-target').textContent(), /허용 형식을 미리 검사합니다/);
  await summary.locator('.proposal-source-list .proposal-ref[data-proposal-source="3-1"] .proposal-ref-continue').click();

  // A reference whose answer is not loaded yet fetches older history through the existing request and then jumps.
  await page.reload();
  answered = 0;
  await open();
  const latest = [{ type: 'user', id: 'history-user-run-c', runId: 'run-c', text: '첨부 더', submission: { taskMode: 'direct', businessMode: 'normal', goal: false, proposalReferences: ['1-1'] } },
    { type: 'assistant', id: 'history-assistant-run-c', runId: 'run-c', text: followUp, phase: 'final' }];
  await emit({ type: 'conversation.history', agentId: chatId, history: { conversationId: 'conversation-1', messages: latest, nextBefore: 'run-c' } });
  assert.equal(await page.locator('.message .proposal-ref[data-proposal-id="1-1"]').count(), 0, 'the source is not loaded yet');
  const requestsBefore = (await sent('history.request')).length;
  await page.locator('.message-user .proposal-reference-open').first().click();
  const historyRequests = await sent('history.request');
  assert.equal(historyRequests.length, requestsBefore + 1);
  assert.equal(historyRequests.at(-1).before, 'run-c');
  await emit({ type: 'conversation.history', agentId: chatId, history: { conversationId: 'conversation-1', messages: [
    { type: 'user', id: 'history-user-run-a', runId: 'run-a', text: '첨부 방법 제안해 줘' },
    { type: 'assistant', id: 'history-assistant-run-a', runId: 'run-a', text: first, phase: 'final' }, ...latest] } });
  await frame();
  const loadedTarget = page.locator('.proposal-ref-target');
  assert.equal(await loadedTarget.count(), 1, 'the jump continues once the page arrives');
  assert.match(await loadedTarget.textContent(), /붙여넣기·드래그 앤 드롭 지원/);
  assert.ok(await loadedTarget.isVisible());
  await page.screenshot({ path: path.join(artifacts, 'history-jump.png') });

  // A loaded answer outside the 200-message page is shown by moving the page window.
  await continueButton('1-1').click();
  await page.evaluate(() => { for (let index = 0; index < 210; index++) window.postMessage({ type: 'chat.assistant', runId: 'filler-' + index, text: '채움 ' + index, phase: 'final' }, '*'); });
  await page.waitForFunction(() => document.querySelectorAll('.message').length >= 150);
  await frame();
  assert.equal(await page.locator('.message .proposal-ref[data-proposal-id="1-1"]').count(), 0, 'the source is outside the rendered page');
  await page.locator('.proposal-reference-list .proposal-reference-open').first().click();
  assert.match(await page.locator('.proposal-ref-target').textContent(), /붙여넣기·드래그 앤 드롭 지원/);
  assert.equal((await sent('history.request')).length, requestsBefore + 1, 'a loaded answer needs no history request');
}

module.exports = { checkTopicReferences };
