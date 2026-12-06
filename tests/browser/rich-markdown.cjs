const assert = require('node:assert/strict');

// Math renders as MathML and diagrams as data: SVG images, both inside the strict webview CSP.
async function checkRichMarkdown(page) {
  const text = [
    'Inline $E = mc^2$ and \\(a^2\\), price $5 and $HOME stay text, code `$x$` stays code.',
    '',
    '$$',
    '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
    '=',
    '\\begin{pmatrix} x \\\\ y \\end{pmatrix}',
    '$$',
    '',
    '```mermaid', 'flowchart LR', '  A[요청] --> B{유효?}', '  B -- 예 --> C((완료))', '```',
    '',
    '```mermaid', 'not a diagram ][', '```'
  ].join('\n');
  await page.evaluate(text => window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.assistant', id: 'rich-markdown', phase: 'final', text } })), text);
  const body = page.locator('.message-assistant .markdown-body').last();
  await page.waitForFunction(() => document.querySelectorAll('.mermaid-diagram img').length === 1 && document.querySelector('code.language-mermaid[data-mermaid="failed"]'), null, { timeout: 20000 });
  assert.equal(await body.locator('.math-inline math').count(), 2, 'Inline TeX renders as MathML');
  assert.equal(await body.locator('.math-block math mtable').count(), 2, 'Block matrices keep their rows after Markdown escapes');
  assert.equal(await body.locator('h1, h2').count(), 0, 'A line of "=" inside display math is not a setext heading');
  const paragraph = await body.locator('p').first().textContent();
  assert.match(paragraph, /price \$5 and \$HOME stay text/);
  assert.equal(await body.locator('p code').first().textContent(), '$x$');
  const image = body.locator('.mermaid-diagram img');
  assert.match(await image.getAttribute('src'), /^data:image\/svg\+xml;base64,/);
  await page.waitForFunction(() => document.querySelector('.mermaid-diagram img').naturalWidth > 0);
  assert.equal(await body.locator('pre code.language-mermaid').count(), 1, 'Invalid diagrams keep their source');
  await checkReportCard(page);
}

async function checkReportCard(page) {
  await page.selectOption('#ui-language', 'ko', { force: true });
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const title = '6d63 expert 한 줄 파일 생성';
  const report = 'Title: ' + title + '\n\n## Summary\n\n요청 조건을 모두 충족했습니다.\n\n## Results\n\n| 완료 기준 | 상태 | 결과·근거 | 다음 조치 |\n|---|---|---|---|\n| 지정 파일 생성 | 완료 | `docs/artifact/evidence/scenario-example-expert.md` 신규 생성 | 없음 |\n\n## Evidence\n\n[생성 파일](/workspace/result.md), 자체 점검 통과.\n\n## Follow-up\n\n없음';
  const introduction = '수행자가 작업을 완료했습니다. 아래는 [수행자 결과 원문](/workspace/report.md)입니다.\n\n';
  const split = report.indexOf('## Follow-up');
  await emit({ type: 'chat.delta', runId: 'report-card', stream: 'final', id: 'report-card', text: introduction + report.slice(0, split) });
  await page.locator('#timeline .message-assistant').last().locator('h2').first().waitFor();
  await emit({ type: 'chat.delta', runId: 'report-card', stream: 'final', id: 'report-card', text: report.slice(split) });
  const card = page.locator('#timeline .message-assistant .work-doc-card[data-kind="report"]').last();
  await card.locator('table').waitFor();
  assert.equal(await card.locator('.work-doc-title').innerText(), title);
  assert.equal(await card.locator('.work-doc-kind').innerText(), '수행보고서');
  assert.deepEqual(await card.locator('.work-doc-body h2').allTextContents(), ['요약', '결과', '근거', '후속 조치']);
  assert.equal(await card.locator('.work-doc-card, details').count(), 0, 'one report is one unfolded card');
  assert.ok(!(await card.locator('.work-doc-body').innerText()).includes('Title:'));
  assert.equal(await card.locator('a').getAttribute('href'), '/workspace/result.md');
  await card.locator('table').evaluate(node => { window.reportTable = node; });
  await emit({ type: 'chat.delta', runId: 'report-card', stream: 'final', id: 'report-card', text: '\n\n추가 근거' });
  await page.waitForFunction(() => document.querySelector('.work-doc-card[data-kind="report"] .work-doc-body')?.textContent.includes('추가 근거'));
  assert.ok(await card.locator('table').evaluate(node => node === window.reportTable), 'streaming retains unchanged report blocks');
  const fs = require('node:fs'), path = require('node:path');
  const directory = require('../support/artifact-output.cjs').artifactDirectory('report-card');
  fs.mkdirSync(directory, { recursive: true });
  const copyButton = page.locator('#timeline .message-assistant').last().locator('.answer-copy');
  for (const width of [795, 465]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await card.boundingBox();
    const copyBounds = await copyButton.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, 'the card stays within the viewport');
    assert.ok(copyBounds.y + copyBounds.height <= bounds.y, 'the copy button sits above the complete report card');
    assert.equal(await card.locator('tbody tr:last-child td:last-child').innerText(), '없음', 'the final report cell remains available');
    const tableSize = await card.locator('table').evaluate(table => ({ scrollWidth: table.scrollWidth, clientWidth: table.clientWidth,
      cardWidth: table.closest('.work-doc-card').clientWidth, overflow: getComputedStyle(table).overflowX }));
    assert.equal(tableSize.overflow, 'auto', 'the full table remains horizontally reachable inside its card when needed');
    assert.ok(tableSize.scrollWidth >= tableSize.clientWidth, `the table keeps its full content width: ${JSON.stringify(tableSize)}`);
    assert.equal(await card.evaluate(node => getComputedStyle(node).borderTopWidth), '1px');
    await card.screenshot({ path: path.join(directory, 'report-card-' + width + '.png') });
  }
  await page.setViewportSize({ width: 795, height: 900 });
  await emit({ type: 'chat.assistant', runId: 'report-card', phase: 'final', text: introduction + report + '\n\n추가 근거' });
  // The same recorded report follows the selected UI language, including after restoration.
  await page.selectOption('#ui-language', 'en', { force: true });
  await page.waitForFunction(() => document.querySelector('.work-doc-body h2')?.textContent === 'Summary');
  assert.deepEqual(await card.locator('.work-doc-body h2').allTextContents(), ['Summary', 'Results', 'Evidence', 'Follow-up']);
  assert.equal(await card.locator('.work-doc-kind').innerText(), 'Work report');
  await page.selectOption('#ui-language', 'ko', { force: true });
  await page.waitForFunction(() => document.querySelector('.work-doc-body h2')?.textContent === '요약');
  let revision = 0;
  const relay = (text, final = false) => emit({ type: 'chat.output', output: { id: 'relayed-report', producer: 'host', revision: ++revision,
    runs: [{ agentId: 'main-relay', runId: 'relay-run', messageIds: ['relay-message'], request: '수행 결과 확인',
      status: final ? 'completed' : 'running', final, text }] } });
  await relay(introduction + report);
  const relayed = page.locator('[data-id="relayed-report"]');
  const relayedCard = relayed.locator('.work-doc-card[data-kind="report"]');
  await relayedCard.locator('table').waitFor();
  assert.equal(await relayedCard.count(), 1, 'The complete relayed report forms one card');
  assert.deepEqual(await relayedCard.locator('h2').allTextContents(), ['요약', '결과', '근거', '후속 조치']);
  assert.equal(await relayedCard.locator('.work-doc-card, details').count(), 0);
  assert.ok(!(await relayedCard.innerText()).includes('수행자가 작업을 완료했습니다'), 'Relay prose stays outside the report');
  assert.equal(await relayed.locator('a[href="/workspace/report.md"]').count(), 1, 'The introduction keeps its original link');
  assert.equal(await relayedCard.locator('a[href="/workspace/report.md"]').count(), 0);
  await relay(introduction + report + '\n\n추가 근거');
  await page.waitForFunction(() => document.querySelector('[data-id="relayed-report"] .work-doc-body')?.textContent.includes('추가 근거'));
  assert.equal(await relayedCard.count(), 1, 'An updated output snapshot still shows one report');
  assert.match(await relayedCard.locator('table').innerText(), /지정 파일 생성/, 'An updated snapshot keeps the report table content');
  await relay(introduction + report + '\n\n추가 근거', true);
  assert.equal(await relayedCard.count(), 1, 'Completion keeps the single report card');
  await page.waitForFunction(() => window.saved.timeline.some(item => item.id === 'relayed-report'));
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await relayedCard.locator('table').waitFor();
  assert.equal(await relayedCard.count(), 1, 'Restored history keeps the same report grouping');
  assert.deepEqual(await relayedCard.locator('h2').allTextContents(), ['요약', '결과', '근거', '후속 조치']);
  assert.equal(await relayed.locator('a[href="/workspace/report.md"]').count(), 1);
  for (const width of [795, 465]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await relayedCard.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, 'The relayed report fits the chat width');
    await relayed.screenshot({ path: path.join(directory, 'relayed-report-' + width + '.png'), animations: 'disabled' });
  }
  const nested = await page.evaluate(text => {
    const container = document.createElement('div');
    const renderer = globalThis.AgentFactoryChat.markdown({ t: key => globalThis.AgentFactoryI18n.format(key, 'ko'), vscode: { postMessage() {} }, applySyntaxHighlighting: async () => {} });
    renderer.renderAssistantText(container, text, 'final', { reportCard: false });
    return { text: container.textContent, cards: container.querySelectorAll('.work-doc-card').length };
  }, introduction + report);
  assert.equal(nested.cards, 0, 'An existing outer report card does not gain a nested card');
  assert.match(nested.text, /수행자가 작업을 완료했습니다/);
  assert.match(nested.text, /후속 조치/);
  const referenced = await page.evaluate(text => {
    const container = document.createElement('div');
    const renderer = globalThis.AgentFactoryChat.markdown({ t: key => key, vscode: { postMessage() {} }, applySyntaxHighlighting: async () => {} });
    renderer.renderAssistantText(container, '[수행자 원문][source]\n\n' + text + '\n\n[source]: /workspace/report.md', 'final');
    return container.querySelector('a[href="/workspace/report.md"]')?.getAttribute('href');
  }, report);
  assert.equal(referenced, '/workspace/report.md', 'A reference-style link can use a definition inside the report');
  for (const text of ['Title: A normal answer\n\n## Summary\n\nSome text.', '```markdown\n' + report + '\n```', 'Title: Example\n\n```markdown\n' + report.slice(report.indexOf('## Summary')) + '\n```']) {
    await emit({ type: 'chat.assistant', phase: 'final', text });
    const firstLine = text.replace(/^```markdown\n/, '').split('\n')[0];
    await page.waitForFunction(expected => Array.from(document.querySelectorAll('#timeline .message-assistant')).at(-1)?.textContent.includes(expected), firstLine);
    const message = page.locator('#timeline .message-assistant').last();
    await message.locator('.markdown-body').waitFor();
    assert.equal(await message.locator('.work-doc-card').count(), 0, 'ordinary answers and report examples keep their Markdown');
  }
}

// Attribute-free formatting tags render; anything else stays escaped text. Table alignment survives the CSP as classes.
async function checkSafeMarkup(page) {
  const text = 'A <u>u</u> <mark>m</mark> H<sub>2</sub>O x<sup>2</sup> <kbd>C</kbd>, <script>x</script> <u onclick="x">a</u> <img src=x>\n\n| L | C | R |\n|:--|:-:|--:|\n| a | b | c |';
  await page.evaluate(text => window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.assistant', id: 'safe-markup', phase: 'final', text } })), text);
  const body = page.locator('.message-assistant .markdown-body').last();
  await body.locator('table').waitFor();
  for (const tag of ['u', 'mark', 'sub', 'sup', 'kbd']) assert.equal(await body.locator('p ' + tag).count(), 1, tag + ' renders');
  assert.equal(await body.locator('script, img, [onclick]').count(), 0);
  assert.match(await body.locator('p').first().textContent(), /<script>x<\/script> <u onclick="x">a<\/u> <img src=x>/);
  assert.deepEqual(await body.locator('td').evaluateAll(cells => cells.map(cell => getComputedStyle(cell).textAlign)), ['left', 'center', 'right']);
  assert.equal(await body.locator('[style]').count(), 0);
}

async function checkManagedEnvelope(page) {
  const envelope = JSON.stringify({ decisionKind: null, resultPath: '/runtime/result.md',
    resultText: '**Readable answer**', status: 'completed' });
  await page.evaluate(envelope => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'chat.assistant', phase: 'commentary', text: envelope }
  })), envelope);
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.message-assistant .markdown-body')).at(-1)?.textContent.includes('Readable answer'));
  const body = page.locator('.message-assistant .markdown-body').last();
  assert.equal((await body.textContent()).trim(), 'Readable answer');
  assert.equal(await body.locator('strong').textContent(), 'Readable answer');
  assert.ok(!(await body.textContent()).includes('resultPath'));

  await page.evaluate(envelope => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'chat.assistant', phase: 'commentary', text: '- ' + envelope }
  })), envelope);
  const listWrappedBody = page.locator('.message-assistant .markdown-body').last();
  await listWrappedBody.locator('strong').waitFor();
  assert.equal((await listWrappedBody.textContent()).trim(), 'Readable answer');
  assert.equal(await listWrappedBody.locator('li').count(), 0, 'Managed envelope list marker is not rendered');

  await page.evaluate(envelope => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'chat.delta', runId: 'managed-envelope-preview', stream: 'commentary', id: 'preview', text: '- ' + envelope }
  })), envelope);
  const streamedBody = page.locator('.message-assistant .markdown-body').last();
  await streamedBody.locator('strong').waitFor();
  assert.equal((await streamedBody.textContent()).trim(), 'Readable answer');
  assert.ok(!(await streamedBody.textContent()).includes('resultPath'));

  const ordinary = '{"answer":"visible JSON"}';
  await page.evaluate(ordinary => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'chat.assistant', phase: 'final', text: ordinary }
  })), ordinary);
  await page.waitForFunction(ordinary => Array.from(document.querySelectorAll('.message-assistant .markdown-body')).at(-1)?.textContent.includes(ordinary), ordinary);
  assert.equal((await page.locator('.message-assistant .markdown-body').last().textContent()).trim(), ordinary);
}

// Exercise real delta ingestion, completion replacement, cached reload and runtime history.
async function checkStreamingParity(page) {
  const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
  const runId = 'stream-parity';
  const prefix = '[early]: https://example.test/earlier\n\nRead [documentation][ref].\n\n![Local image](/workspace/parity.png)\n\n````js\n```\n\nstill code\n````\n\n';
  const suffix = '**Question [1/1]:** Choose\n\n| Option | Decision |\n|---|---|\n| 1 | A |\n| 2 | B |\n\n실행 식별자:\n- Work Agent: `work-parity`\n- Work Run: `run-parity`\n\nAfter [earlier][early].\n\n[ref]: https://example.test/docs\n';
  const flow = { id: 'flow-parity', title: 'Parity tasks', tasks: [{ id: 'task-parity', title: 'Preserved task', status: 'completed' }] };
  const text = prefix + suffix + '\n```task-flow\n' + JSON.stringify(flow) + '\n```';
  const imageSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1sAAAAASUVORK5CYII=';
  const resolveImage = async () => {
    await emit({ type: 'image.resolved', href: '/workspace/parity.png', src: imageSource });
    await page.waitForFunction(() => document.querySelector('#timeline .message-assistant:last-child img[data-local-image]')?.naturalWidth === 1);
  };
  await emit({ type: 'host.initialize', panelId: 'parity', agentId: 'main-parity', role: 'main', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'chat.delta', runId, stream: 'final', id: 'parity', text: prefix });
  await page.waitForFunction(() => document.querySelector('#timeline .message-assistant:last-child code.language-js'));
  await resolveImage();
  const resolutions = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'image.resolve').length);
  await page.evaluate(() => { window.parityStableCode = document.querySelector('#timeline .message-assistant:last-child code.language-js'); });
  await emit({ type: 'chat.delta', runId, stream: 'final', id: 'parity', text: text.slice(prefix.length) });
  const body = () => page.locator('#timeline .message-assistant .message-content').last();
  await body().locator('a[href="https://example.test/docs"]').waitFor();
  await body().locator('a[href="https://example.test/earlier"]').waitFor();
  await page.waitForFunction(() => document.querySelector('#timeline .message-assistant:last-child code.language-js')?.dataset.highlighted === 'true');
  assert.equal(await body().locator('pre > code').evaluate(code => code === window.parityStableCode), true, 'Unchanged code keeps its DOM while later link definitions update earlier prose');
  assert.equal(await body().locator('pre > code').textContent(), '```\n\nstill code\n');
  assert.equal(await body().locator('.execution-reference').count(), 2);
  assert.equal(await page.locator('#interview-dock .interview-choice').count(), 0, 'Only an authoritative completed question enters the dock');
  assert.equal(await page.locator('#interview-dock .interview-choice:enabled').count(), 0, 'An unfinished answer cannot submit a choice');
  const snapshot = () => body().evaluate(element => {
    const clone = element.cloneNode(true);
    // Fork is deliberately offered only on the authoritative completed answer.
    clone.querySelectorAll('.answer-fork').forEach(button => button.remove());
    // So are a table's copy action and generating the latest answer again (chat rendering refresh, 2026-12-06).
    clone.querySelectorAll('.table-copy, .answer-regenerate').forEach(button => button.remove());
    // A streamed code block carries one marker that the completed render removes (streaming-markdown.cjs, design C).
    clone.querySelectorAll('[data-stream-code]').forEach(code => code.removeAttribute('data-stream-code'));
    // Streaming choices are disabled until the authoritative answer completes.
    clone.querySelectorAll('button').forEach(button => button.removeAttribute('disabled'));
    // Block comments (single-uiux Q) are deliberately offered only on the completed answer too: its first block becomes
    // the answer's keyboard stop. Only those two attributes differ; the Markdown and its text stay the same.
    clone.querySelectorAll('[data-comment-stop]').forEach(block => { block.removeAttribute('tabindex'); block.removeAttribute('data-comment-stop'); });
    return clone.innerHTML;
  });
  const commentStops = () => body().locator('[data-comment-stop]').count();
  assert.equal(await body().locator('.task-flow[data-flow-id="flow-parity"]').count(), 1);
  assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'image.resolve').length), resolutions, 'Unchanged local images do not resolve again on every delta');
  const live = await snapshot();
  assert.equal(await commentStops(), 0, 'A streaming answer offers no comment stop');
  await emit({ type: 'chat.assistant', runId, phase: 'final', text });
  await page.waitForFunction(() => window.saved.timeline.some(item => item.runId === 'stream-parity' && !item.streaming));
  assert.equal(await page.locator('#timeline .message-assistant').filter({ hasText: 'documentation' }).count(), 1);
  await resolveImage();
  assert.equal(await snapshot(), live, 'Completion keeps the same Markdown and controls');
  await page.waitForFunction(() => document.querySelectorAll('#timeline .message-assistant:last-child [data-comment-stop]').length === 1);
  assert.equal(await commentStops(), 1, 'The completed answer has one keyboard stop for block comments');
  assert.equal(await page.locator('#interview-dock .interview-choice').count(), 2, 'The completed question exposes both choices in the dock');
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
  await page.reload();
  await body().locator('a[href="https://example.test/docs"]').waitFor();
  await page.waitForFunction(() => document.querySelector('#timeline .message-assistant:last-child code.language-js')?.dataset.highlighted === 'true');
  await resolveImage();
  assert.equal(await snapshot(), live, 'Cached reload keeps the final content and format');
  await page.evaluate(() => {
    sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [] }));
  });
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'parity', agentId: 'main-parity', role: 'main', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'conversation.history', agentId: 'main-parity', history: { messages: [{ type: 'assistant', id: 'history-parity', runId, phase: 'final', text }] } });
  await body().locator('a[href="https://example.test/docs"]').waitFor();
  await page.waitForFunction(() => document.querySelector('#timeline .message-assistant:last-child code.language-js')?.dataset.highlighted === 'true');
  await resolveImage();
  assert.equal(await snapshot(), live, 'Runtime history uses the same content renderer');
  await emit({ type: 'run.status', running: false });
  await emit({ type: 'chat.assistant', runId: 'parity-choices', phase: 'final', text: '**Question [1/1]:** Choose\n\n| Option | Decision |\n|---|---|\n| 1 | A |\n| 2 | B |' });
  await page.locator('#interview-dock .interview-choice:enabled').first().waitFor();
  await page.locator('#interview-dock .interview-choice').nth(1).click();
  assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'chat.send').at(-1)?.text), '2');
}

module.exports = { checkRichMarkdown, checkReportCard, checkSafeMarkup, checkManagedEnvelope, checkStreamingParity };
