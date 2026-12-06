const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// A realistic long answer: headings, prose, lists, a table, display math and several code fences.
function fixtureAnswer() {
  const sections = [];
  for (let index = 0; index < 60; index++) {
    sections.push('## Section ' + index + '\n\nThis paragraph explains **step ' + index + '** with `inline code`, a [link](https://example.test/' + index + ') and _emphasis_ across a fairly long sentence that keeps going for a while.');
    sections.push('- first item ' + index + '\n- second item with **bold**\n\n- loose third item\n  continued');
    sections.push('```js\nfunction step' + index + '(value) {\n  // comment ' + index + '\n  return value * ' + index + ';\n}\n\nconsole.log(step' + index + '(2));\n```');
    if (index % 4 === 0) sections.push('| Name | Value |\n|---|---|\n| a | ' + index + ' |\n| b | ' + (index + 1) + ' |');
    if (index % 6 === 0) sections.push('$$\nx^' + index + ' + y\n$$');
  }
  return sections.join('\n\n') + '\n';
}

// Measures how many characters the Markdown parser reads per streamed delta (design A), then checks that the completed
// answer renders the same DOM as one full parse.
// The same answer as a work report card with an execution identifiers list: its recognizers read block-wise tokens too.
function fixtureReport() {
  return 'Title: Streaming report\n\n## Summary\n\n' + fixtureAnswer() + '\n## Results\n\n- done\n\n## Evidence\n\n' +
    '실행 식별자:\n\n- Work Agent: `work-render-1`\n\nAfter the identifiers.\n\n## Follow-up\n\nNone.\n';
}
async function measureStreamingParse(page, text = fixtureAnswer()) {
  // KaTeX loads once through the page's own nonce, as it does for a real answer.
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.assistant', id: 'katex-preload', phase: 'final', text: 'Load $x$' } })));
  await page.waitForFunction(() => globalThis.katex);
  return page.evaluate(text => {
    const deltas = 1000;
    const renderer = globalThis.AgentFactoryChat.markdown({ t: key => key, vscode: { postMessage() {} }, applySyntaxHighlighting: async () => {}, state: { role: 'main', childAgents: [] },
      markdownStream: globalThis.AgentFactoryChat.markdownStream?.({}) });
    const parse = renderer.markdown.parse;
    let parsed = 0;
    renderer.markdown.parse = function (source, environment) { parsed += source.length; return parse.call(this, source, environment); };
    const container = document.createElement('div');
    document.body.append(container);
    const perDelta = [];
    const lastBlocks = [];
    const settled = [];
    let settledBefore = 0;
    const started = performance.now();
    for (let index = 1; index <= deltas; index++) {
      const partial = text.slice(0, Math.round(index * text.length / deltas));
      parsed = 0;
      renderer.renderAssistantText(container, partial, 'final', { reuseKey: 'measure:run', keepReusable: true, streaming: true });
      perDelta.push(parsed);
      const blocks = renderer.markdownBlocks ? renderer.markdownBlocks(partial) : [partial];
      lastBlocks.push(blocks.at(-1).length);
      // Characters of the blocks that became final in this delta: each is parsed once more, without closing additions.
      const settledNow = partial.length - blocks.at(-1).length;
      settled.push(settledNow - settledBefore);
      settledBefore = settledNow;
    }
    const streamMs = performance.now() - started;
    // The streamed code frames carry one marker that the completed render removes.
    const streamedBeforeCompletion = container.innerHTML.replaceAll(' data-stream-code="true"', '');
    parsed = 0;
    renderer.renderAssistantText(container, text, 'final', { reuseKey: 'measure:run' });
    const completionParsed = parsed;
    const reference = document.createElement('div');
    renderer.renderAssistantText(reference, text, 'final');
    const sum = values => values.reduce((total, value) => total + value, 0);
    const result = {
      textLength: text.length, deltas: perDelta.length,
      totalParsed: sum(perDelta), meanParsed: Math.round(sum(perDelta) / perDelta.length), maxParsed: Math.max(...perDelta),
      meanFullLength: Math.round(sum(perDelta.map((_, index) => Math.round((index + 1) * text.length / deltas))) / perDelta.length),
      meanLastBlock: Math.round(sum(lastBlocks) / lastBlocks.length), maxLastBlock: Math.max(...lastBlocks),
      // Parsed characters beyond the last block and the blocks settled in the same delta (closing additions only).
      maxExcess: Math.max(...perDelta.map((value, index) => value - lastBlocks[index] - settled[index])),
      meanSettled: Math.round(sum(settled) / settled.length),
      completionParsed, streamMs: Math.round(streamMs),
      completedEqualsFullParse: container.innerHTML === reference.innerHTML,
      // A completed answer's tables gain their copy action (markdown.js addTableCopies); everything else is already there.
      streamedEqualsFullParse: streamedBeforeCompletion === (() => {
        const shown = reference.cloneNode(true);
        shown.querySelectorAll('.table-copy').forEach(button => button.remove());
        return shown.innerHTML;
      })(),
      tableCopies: [container.querySelectorAll('.table-block > table').length, container.querySelectorAll('.table-block > .table-copy').length]
    };
    container.remove();
    return result;
  }, text);
}

const emit = (page, data) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
const stream = (page, runId, text) => emit(page, { type: 'chat.delta', runId, stream: 'final', id: runId, text });
const message = (page, runId) => page.locator('#timeline .message-assistant').filter({ hasText: 'CASE ' + runId });

// Design B: each unfinished construct shows formatted while it streams, without its raw symbols; the copied answer and
// the completed render use the original text.
const incompleteCases = [
  { runId: 'strong', partial: '**bold te', rest: 'xt** done', selector: 'strong', shown: 'bold te', raw: ['**'] },
  { runId: 'emphasis', partial: 'an *itali', rest: 'c* word', selector: 'em', shown: 'itali', raw: ['*'] },
  { runId: 'underscore', partial: 'an _itali', rest: 'c_ word', selector: 'em', shown: 'itali', raw: ['_'] },
  { runId: 'strike', partial: 'a ~~struck', rest: '~~ word', selector: 's', shown: 'struck', raw: ['~~'] },
  { runId: 'inline-code', partial: 'run `npm te', rest: 'st` now', selector: 'p code', shown: 'npm te', raw: ['`'] },
  { runId: 'link-target', partial: 'see [the guide](https://exa', rest: 'mple.test/guide) here', selector: 'p', shown: 'see the guide', raw: ['[', '](', 'https://exa'] },
  { runId: 'link-text', partial: 'see [the gui', rest: 'de](https://example.test/guide) here', selector: 'p', shown: 'see the gui', raw: ['['] },
  { runId: 'fence', partial: '```python\nprint("hi")\nprin', rest: 't("bye")\n```', selector: '.code-block pre > code', shown: 'print("hi")\nprin', raw: ['```'] },
  { runId: 'math', partial: '$$\nx^2 + y', rest: '^2\n$$', selector: '.math-block math', shown: 'x', raw: ['$$'] },
  { runId: 'math-open', partial: '$$', rest: '\nz = 1\n$$', selector: 'p', shown: 'CASE math-open', raw: ['$$'] },
  { runId: 'table-head', partial: '| Name | Val', rest: 'ue |\n|---|---|\n| a | 1 |', selector: 'table th', shown: 'Val', raw: ['|', '---'] },
  { runId: 'table-delimiter', partial: '| Name | Value |\n|--', rest: '-|---|\n| a | 1 |', selector: 'table th', shown: 'Value', raw: ['|', '--'] },
  { runId: 'inline-math', partial: 'area $x^2 + y', rest: '^2$ done', selector: '.math-inline', shown: 'x', raw: ['$'] }
];

async function checkIncompleteMarkdown(page, directory) {
  for (const item of incompleteCases) {
    const head = 'CASE ' + item.runId + '\n\n';
    await stream(page, item.runId, head + item.partial);
    const body = message(page, item.runId).locator('.message-content');
    await body.locator(item.selector).first().waitFor();
    await page.waitForFunction(() => !document.querySelector('.math-block[data-tex]') || globalThis.katex);
    const shownText = (await body.innerText()).replace(/^CASE \S+\s*/, '');
    for (const raw of item.raw) assert.ok(!shownText.includes(raw), item.runId + ' shows no raw "' + raw + '" while streaming: ' + JSON.stringify(shownText));
    if (item.selector !== 'p' || item.runId.startsWith('link')) {
      const shown = await body.locator(item.selector).last().textContent();
      assert.ok(shown.includes(item.shown), item.runId + ' renders ' + item.selector + ': ' + JSON.stringify(shown));
    }
    if (['strong', 'table-head', 'inline-math'].includes(item.runId)) await body.screenshot({ path: path.join(directory, 'streaming-' + item.runId + '.png') });
    // The copy action copies the streamed source as it is, never the display closing.
    await body.locator('.answer-copy').dispatchEvent('click');
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: head + item.partial }, item.runId + ' copies the original text');
    await stream(page, item.runId, item.rest);
    await emit(page, { type: 'chat.assistant', runId: item.runId, phase: 'final', text: head + item.partial + item.rest });
    await page.waitForFunction(runId => window.saved.timeline.some(entry => entry.runId === runId && !entry.streaming), item.runId);
    await body.locator('.answer-copy').dispatchEvent('click');
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: head + item.partial + item.rest }, item.runId + ' copies the completed original');
  }
  // One answer with several unfinished constructs at once, captured for the visual review.
  const combined = 'CASE combined\n\n## Streaming preview\n\nA **bold claim with `inline co';
  await stream(page, 'combined', combined);
  const body = message(page, 'combined').locator('.message-content');
  await body.locator('strong code').waitFor();
  assert.ok(!(await body.innerText()).includes('**'));
  await body.screenshot({ path: path.join(directory, 'streaming-combined.png') });
  await emit(page, { type: 'chat.assistant', runId: 'combined', phase: 'final', text: combined + 'de`** ends.' });
}

// Design C: a growing code block shows its frame at once, colours each completed line once, and a coloured line never
// turns plain again, including when the answer completes and the block is highlighted whole.
async function checkStreamingCode(page, directory) {
  const runId = 'live-code';
  const lines = ['const first = 1;', '/* a comment', '   that continues */', 'function add(a, b) {', '  return a + b; // sum', '}', 'console.log(add(first, 2));'];
  await page.evaluate(() => {
    window.codeSamples = [];
    const sample = () => {
      const code = Array.from(document.querySelectorAll('#timeline .message-assistant')).find(element => element.textContent.includes('CASE live-code'))
        ?.querySelector('.code-block pre > code');
      if (code) {
        let coloured = 0;
        let colouredSpans = 0;
        for (const node of code.childNodes) {
          if (node.nodeType === Node.TEXT_NODE && node.data === '\n') coloured++;
          else if (node.nodeType === Node.TEXT_NODE && node.data) break;
          else if (node.style?.color) colouredSpans++;
        }
        window.codeSamples.push({ coloured, colouredSpans, text: code.textContent, frame: Boolean(code.closest('.code-block').querySelector('.code-block-language')?.textContent && code.closest('.code-block').querySelector('.code-block-copy')), element: code });
      }
      if (!window.stopCodeSampling) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await stream(page, runId, 'CASE live-code\n\n```js\n' + lines[0].slice(0, 8));
  await page.waitForFunction(() => window.codeSamples.at(-1)?.frame);
  const first = await page.evaluate(() => window.codeSamples.at(-1));
  assert.equal(first.coloured, 0, 'the line still being typed is plain');
  assert.equal(first.text, 'const fi\n');
  let streamed = lines[0].slice(0, 8);
  for (const [index, line] of lines.entries()) {
    const rest = (index === 0 ? line.slice(8) : line) + '\n';
    // Each line arrives in two parts: the first half stays plain, the finished line is coloured.
    const middle = Math.ceil(rest.length / 2);
    for (const part of [rest.slice(0, middle), rest.slice(middle)]) {
      streamed += part;
      await stream(page, runId, part);
      await page.waitForFunction(text => window.codeSamples.at(-1)?.text === text, streamed.replace(/\n?$/, '\n'));
      if (index === 4 && !part.endsWith('\n')) {
        await page.waitForFunction(count => window.codeSamples.at(-1)?.coloured >= count, index);
        assert.equal(await page.evaluate(() => window.codeSamples.at(-1).coloured), index, 'the half-typed line stays plain');
        await body(page, runId).screenshot({ path: path.join(directory, 'streaming-code-partial-line.png') });
      }
    }
    await page.waitForFunction(count => window.codeSamples.at(-1)?.coloured >= count, index + 1);
  }
  const live = await page.evaluate(() => window.codeSamples.at(-1));
  assert.equal(live.coloured, lines.length, 'every completed line is coloured while streaming');
  assert.ok(live.colouredSpans > lines.length, 'tokens carry theme colours');
  await body(page, runId).screenshot({ path: path.join(directory, 'streaming-code.png') });
  await stream(page, runId, '```\n\nAfter the code.');
  await emit(page, { type: 'chat.assistant', runId, phase: 'final', text: 'CASE live-code\n\n```js\n' + lines.join('\n') + '\n```\n\nAfter the code.' });
  await page.waitForFunction(() => window.saved.timeline.some(entry => entry.runId === 'live-code' && !entry.streaming));
  await page.waitForTimeout(300);
  const samples = await page.evaluate(() => { window.stopCodeSampling = true; return window.codeSamples.map(({ element, ...sample }, index, all) => ({ ...sample, same: index === 0 || element === all[index - 1].element })); });
  let highest = 0;
  for (const sample of samples) {
    assert.ok(sample.coloured >= highest, 'a coloured line never turns plain again: ' + JSON.stringify(sample));
    assert.ok(sample.frame, 'the frame with language and copy action stays');
    highest = sample.coloured;
  }
  const finalCode = body(page, runId).locator('.code-block pre > code');
  assert.equal(await finalCode.getAttribute('data-stream-code'), null, 'the completed answer highlights the block whole');
  assert.equal(await finalCode.textContent(), lines.join('\n') + '\n');
  // The completed answer may place a new, already coloured element; it is never shown plain.
  return { samples: samples.length, replaced: samples.map((sample, index) => ({ ...sample, index })).filter(sample => !sample.same).map(({ index, coloured }) => ({ index, coloured })) };
}
const body = (page, runId) => message(page, runId).locator('.message-content');

async function checkStreamingMarkdown(page) {
  const directory = require('../support/artifact-output.cjs').artifactDirectory('streaming-markdown');
  fs.mkdirSync(directory, { recursive: true });
  const measurement = await measureStreamingParse(page);
  console.log('streaming-parse ' + JSON.stringify(measurement));
  const report = process.env.STREAMING_MARKDOWN_REPORT;
  if (report) fs.writeFileSync(report, JSON.stringify(measurement, null, 2) + '\n');
  if (process.env.STREAMING_MARKDOWN_BASELINE) return;
  assert.equal(measurement.completedEqualsFullParse, true, 'the completed answer renders exactly the full parse');
  assert.equal(measurement.streamedEqualsFullParse, true, 'a fully streamed answer already matches the full parse');
  assert.ok(measurement.tableCopies[0] > 0 && measurement.tableCopies[0] === measurement.tableCopies[1], 'every completed table has its copy action: ' + measurement.tableCopies);
  assert.equal(measurement.completionParsed, measurement.textLength, 'completion parses the whole answer once');
  // Each delta parses only its growing last block plus any block that became final in it (design A), never the whole
  // answer again; the excess is the few characters design B adds to close an unfinished construct (a two-column table
  // frame adds its delimiter row, "\n|---|---|").
  assert.ok(measurement.maxExcess <= 12, JSON.stringify(measurement));
  assert.ok(measurement.meanParsed * 10 < measurement.meanFullLength, JSON.stringify(measurement));
  // A report card with execution identifiers: the report and identifier recognizers each tokenize the growing block, the
  // card body renders it, so a delta parses about three times its last block instead of the whole answer three times.
  const reportMeasurement = await measureStreamingParse(page, fixtureReport());
  console.log("streaming-report-parse " + JSON.stringify(reportMeasurement));
  assert.equal(reportMeasurement.completedEqualsFullParse, true, "the completed report renders exactly the full parse");
  assert.equal(reportMeasurement.streamedEqualsFullParse, true, "a fully streamed report already matches the full parse");
  assert.ok(reportMeasurement.meanParsed * 10 < reportMeasurement.meanFullLength, JSON.stringify(reportMeasurement));
  await emit(page, { type: 'host.initialize', panelId: 'streaming', agentId: 'main-streaming', role: 'main', runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  await checkIncompleteMarkdown(page, directory);
  // An interview question marker at the start of a streaming answer is not shown as raw text, with or without its close
  // tag (Human 2026-12-05, message 1a963047); the runtime turns it into a question when the answer ends.
  const marker = '<agent-factory-interview-question>{"id":"interview-1-of-1","current":1,"total":1,"text":"Q?","options":[]}';
  for (const [runId, text] of [['marker-open', marker + ' hidden while it streams\nCASE marker-open'], ['marker-closed', marker + '</agent-factory-interview-question>\nCASE marker-closed\n\nAnswer after it.']]) {
    await stream(page, runId, text);
    const shown = await message(page, runId).locator('.message-content').innerText();
    assert.ok(!shown.includes('agent-factory-interview-question') && !shown.includes('"options"'), runId + ' hides the marker: ' + JSON.stringify(shown));
  }
  assert.match(await message(page, 'marker-closed').locator('.message-content').innerText(), /Answer after it\./);
  const code = await checkStreamingCode(page, directory);
  console.log('streaming-code ' + JSON.stringify(code) + ' captures: ' + directory);
}

module.exports = { checkStreamingMarkdown, fixtureAnswer };
