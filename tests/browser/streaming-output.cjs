const assert = require('node:assert/strict');

// A long streamed answer replayed through the host's output presenter (src/modules/chat/output-presenter.ts) and the
// chat page: the same deltas, once as full output snapshots and once as the host posts them now. Both must leave the same
// screen; the report gives the bytes the host posts and the page's script time for the stream (performance part C).

/** A deterministic answer of about `size` characters with headings, prose, lists, code blocks and tables. */
function streamingAnswer(size = 40000) {
  const parts = [];
  for (let index = 0; parts.join('').length < size; index++) {
    parts.push(`## Section ${index}\n\nParagraph ${index} with **bold text**, \`inline code\`, a [link](https://example.com/${index}) and plain words `
      + 'that keep the line long enough to wrap in a narrow chat. '.repeat(3) + '\n\n');
    parts.push(`- First point ${index}\n- Second point with *emphasis* ${index}\n  - Nested detail ${index}\n- Third point ${index}\n\n`);
    parts.push('```js\n' + Array.from({ length: 6 }, (_, line) => `const value${index}_${line} = compute(${line}, "${index}") * 2; // step ${line}`).join('\n') + '\n```\n\n');
    if (index % 3 === 0) parts.push(`| Name | Count | Note |\n|---|---:|---|\n| row ${index} | ${index * 3} | detail |\n| next | ${index + 1} | more |\n\n`);
  }
  return parts.join('').trimEnd();
}

/** An answer that is one long top-level block: a list of `count` items, or a code block of `count` lines. */
function oneBlockAnswer(shape, count = 600) {
  if (shape === 'code') return '```js\n' + Array.from({ length: count }, (_, line) => `const value_${line} = compute(${line}, "row ${line}") * 2; // step ${line}`).join('\n') + '\n```';
  return Array.from({ length: count }, (_, item) => `- Item ${item} with **bold**, \`code\` and a [link](https://example.com/${item}) in it`).join('\n');
}

/** Deterministic delta sizes between 5 and 34 characters, the way a provider stream arrives in small pieces. */
function streamingChunks(text) {
  const chunks = [];
  let seed = 7;
  for (let offset = 0; offset < text.length;) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const size = 5 + (seed % 30);
    chunks.push(text.slice(offset, offset + size));
    offset += size;
  }
  return chunks;
}

/**
 * The webview messages the host posts for one streamed run, produced by the real presenter. `mode` "full" posts every
 * change as a full output snapshot (what the host posted before part C); "host" posts what the host posts now.
 */
async function streamingMessages(mode, { answer = streamingAnswer(), runId = 'run-stream', messageId = 'message-stream' } = {}) {
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const presenterModule = await importTypeScript('src/modules/chat/output-presenter.ts');
  const messages = [];
  const toMessage = presenterModule.webviewOutputMessage;
  const presenter = new presenterModule.ChatOutputPresenter((output, change) => {
    messages.push(mode === 'host' && toMessage ? toMessage(output, change) : { type: 'chat.output', output });
  });
  presenter.start('main-stream', runId, 'Explain the build in detail', [messageId]);
  presenter.progress(runId, 'Reading the build scripts');
  const chunks = streamingChunks(answer);
  const half = Math.floor(chunks.length / 2);
  const started = performance.now();
  // A short reasoning stream first, then the answer as two blocks, so the joined text has the separator between them.
  const reasoning = streamingChunks('Looking at the build scripts and the bundler configuration before answering.');
  for (const chunk of reasoning) presenter.delta(runId, 'think', chunk, 'commentary');
  presenter.activity(runId, { id: runId + ':read', phase: 'completed', text: 'Read build.mjs', kind: 'read', target: 'build.mjs' });
  chunks.forEach((chunk, index) => presenter.delta(runId, index < half ? 'answer-1' : 'answer-2', chunk, 'final'));
  const hostMs = performance.now() - started;
  const finalText = presenter.requests()[0].runs[0].text;
  presenter.finish(runId, 'completed', finalText);
  return { messages, finalText, hostMs, deltas: chunks.length };
}

function postedBytes(messages) {
  return messages.reduce((total, message) => total + Buffer.byteLength(JSON.stringify(message)), 0);
}

async function replay(page, messages, perFrame) {
  return page.evaluate(async ({ messages, perFrame }) => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
    let handlerMs = 0;
    for (let index = 0; index < messages.length; index++) {
      const started = performance.now();
      window.dispatchEvent(new MessageEvent('message', { data: messages[index] }));
      handlerMs += performance.now() - started;
      if (index % perFrame === perFrame - 1) await frame();
    }
    await frame(); await frame();
    return handlerMs;
  }, { messages, perFrame });
}

async function seedHistory(page) {
  const prior = streamingAnswer(4000);
  await page.evaluate(prior => {
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'host.initialize', panelId: 'streaming-output', role: 'main', runtimeAvailable: true } }));
    for (let index = 0; index < 30; index++) {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'chat.output', output: { id: 'output-history-' + index, producer: 'history', revision: 1,
        runs: [{ agentId: 'main-stream', runId: 'history-' + index, request: 'Earlier question ' + index, messageIds: [], status: 'completed',
          text: prior + '\n\nAnswer ' + index, final: true, conflicts: [] }] } } }));
    }
  }, prior);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Replays one message sequence on a fresh page and returns the screen it leaves, midway and at the end, with timings. */
async function measure(page, sequence, perFrame) {
  await page.evaluate(() => sessionStorage.removeItem('submission-restoration-fixture'));
  await page.reload();
  await seedHistory(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(metric => [metric.name, metric.value]));
  const midpoint = Math.floor((sequence.messages.length - 1) / 2);
  const before = await metrics();
  let handlerMs = await replay(page, sequence.messages.slice(0, midpoint), perFrame);
  const middle = await page.evaluate(() => {
    const article = document.querySelector('[data-id="output-run-stream"]');
    return { html: article?.querySelector('.message-content')?.innerHTML, text: article?.innerText };
  });
  handlerMs += await replay(page, sequence.messages.slice(midpoint, -1), perFrame);
  const after = await metrics();
  await replay(page, sequence.messages.slice(-1), 1);
  const screen = await page.evaluate(() => {
    const article = document.querySelector('[data-id="output-run-stream"]');
    const item = window.saved?.timeline?.find(entry => entry.id === 'output-run-stream');
    return { html: article?.querySelector('.message-content')?.innerHTML, text: article?.innerText, saved: item?.presentation?.runs?.[0]?.text,
      activity: document.querySelector('[data-id="run-stream:read"]')?.innerText };
  });
  await cdp.detach();
  return { middle, screen, handlerMs, scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000,
    taskMs: (after.TaskDuration - before.TaskDuration) * 1000, layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
    styleMs: (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000 };
}

async function checkStreamingOutput(page) {
  const perFrame = Number(process.env.AF_STREAM_PER_FRAME || 4);
  const modes = (process.env.AF_STREAM_MODES || 'full,host').split(',');
  const results = {};
  for (const mode of modes) {
    const shape = process.env.AF_STREAM_SHAPE;
    const sequence = await streamingMessages(mode, shape ? { answer: oneBlockAnswer(shape) } : undefined);
    const result = await measure(page, sequence, perFrame);
    results[mode] = { sequence, result };
    assert.equal(result.screen.saved, sequence.finalText, mode + ': the saved answer is the whole streamed text');
    assert.ok(result.screen.text.includes({ list: 'Item 599', code: 'value_599' }[shape] || 'Section 0'), mode + ': the answer is shown');
    console.log(JSON.stringify({ mode, deltas: sequence.deltas, answerCharacters: sequence.finalText.length, messages: sequence.messages.length,
      postedBytes: postedBytes(sequence.messages), hostPresenterMs: Math.round(sequence.hostMs), handlerMs: Math.round(result.handlerMs),
      scriptMs: Math.round(result.scriptMs), taskMs: Math.round(result.taskMs), layoutMs: Math.round(result.layoutMs), styleMs: Math.round(result.styleMs) }));
  }
  if (results.full && results.host) {
    assert.equal(results.host.sequence.finalText, results.full.sequence.finalText);
    assert.equal(results.host.result.middle.html, results.full.result.middle.html, 'The answer midway looks the same');
    assert.equal(results.host.result.screen.html, results.full.result.screen.html, 'The finished answer looks the same');
    assert.equal(results.host.result.screen.activity, results.full.result.screen.activity, 'The activity row is the same');
  }
  await checkAppendGap(page);
}

/** A delta that does not follow the revision this page holds is not applied; the page asks for the output whole. */
async function checkAppendGap(page) {
  const result = await page.evaluate(() => {
    const emit = data => window.dispatchEvent(new MessageEvent('message', { data }));
    const run = text => ({ agentId: 'main-gap', runId: 'run-gap', request: 'Gap', messageIds: [], status: 'running', text, final: false, conflicts: [] });
    emit({ type: 'chat.output', output: { id: 'output-run-gap', producer: 'host-gap', revision: 1, runs: [run('First')] } });
    emit({ type: 'chat.output.append', id: 'output-run-gap', producer: 'host-gap', revision: 2, runId: 'run-gap', field: 'text', text: ' second' });
    emit({ type: 'chat.output.append', id: 'output-run-gap', producer: 'host-gap', revision: 4, runId: 'run-gap', field: 'text', text: ' fourth' });
    emit({ type: 'chat.output.append', id: 'output-run-gap', producer: 'host-gap', revision: 5, runId: 'run-gap', field: 'text', text: ' fifth' });
    const resyncs = window.sentMessages.filter(message => message.type === 'chat.output.resync' && message.id === 'output-run-gap').length;
    emit({ type: 'chat.output', output: { id: 'output-run-gap', producer: 'host-gap', revision: 6, runs: [run('First second third fourth fifth')] } });
    emit({ type: 'chat.output.append', id: 'output-run-gap', producer: 'host-gap', revision: 7, runId: 'run-gap', field: 'text', text: ' sixth' });
    return { resyncs };
  });
  assert.equal(result.resyncs, 1, 'One request for the whole output, however many deltas did not fit');
  await page.waitForFunction(() => window.saved?.timeline?.find(entry => entry.id === 'output-run-gap')?.presentation?.runs[0].text === 'First second third fourth fifth sixth');
}

module.exports = { checkStreamingOutput, streamingAnswer, oneBlockAnswer, streamingChunks, streamingMessages, postedBytes };
