import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
const native = createRequire(import.meta.url);
const bundle = await build({ entryPoints: ['src/infrastructure/codex/bot-stream.ts'], absWorkingDir: new URL('../..', import.meta.url).pathname, bundle: true, write: false, platform: 'node', format: 'cjs' });
function load(spawn) {
  const module = { exports: {} };
  runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, process, setTimeout, clearTimeout,
    require: name => name === 'node:child_process' ? { spawn } : native(name) });
  return module.exports;
}
test('partial reply handles split escapes and never displays JSON metadata', () => {
  const { partialBotReply } = load();
  assert.equal(partialBotReply('{"emotion":"happy","reply":"Hello\\nworld\\uD83D'), 'Hello\nworld');
  assert.equal(partialBotReply('{"reply":"Hi\\uD83D\\uDE00","emotion":"happy"}'), 'Hi😀');
  assert.equal(partialBotReply('{"reply":"quote\\"yes\\'), 'quote"yes');
  assert.equal(partialBotReply('{"emotion":"happy"'), '');
});
for (const provider of ['codex', 'claude']) test(provider + ' forwards partial reply before validated completion', async () => {
  let child, invocation, completing = false;
  const partials = [];
  const { streamBotTurn } = load((command, args, options) => {
    invocation = { command, args, options };
    child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough();
    child.kill = () => queueMicrotask(() => child.emit('close', 0));
    const emit = event => child.stdout.write(JSON.stringify(event) + '\n');
    const complete = () => {
      if (provider === 'codex') {
        emit({ method: 'item/agentMessage/delta', params: { delta: '{"reply":"안녕' } });
        emit({ method: 'item/agentMessage/delta', params: { delta: '하세요","emotion":"happy"}' } });
        completing = true;
        emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      } else {
        emit({ type: 'stream_event', event: { type: 'content_block_start' } });
        for (const partial_json of ['{"reply":"안녕', '하세요","emotion":"happy"}']) emit({ type: 'stream_event', event: { delta: { type: 'input_json_delta', partial_json } } });
        completing = true;
        emit({ type: 'result', structured_output: { reply: '안녕하세요', emotion: 'happy' } });
      }
    };
    child.stdin.on('data', buffer => {
      if (provider === 'claude') return queueMicrotask(complete);
      const message = JSON.parse(buffer.toString());
      if (message.id === 1) queueMicrotask(() => emit({ id: 1, result: {} }));
      if (message.id === 2) queueMicrotask(() => emit({ id: 2, result: { thread: { id: 'test' } } }));
      if (message.id === 3) queueMicrotask(complete);
    });
    return child;
  });
  const answer = await streamBotTurn(provider, 'Hello', {}, 'model', '/tmp', new AbortController().signal, text => {
    assert.equal(completing, false, 'Text arrives while generation is in progress'); partials.push(text);
  });
  assert.deepEqual(partials, ['안녕', '안녕하세요']);
  assert.equal(JSON.parse(answer).emotion, 'happy');
  assert.equal(invocation.options.stdio[1], 'pipe');
});
test('premature process exit rejects instead of saving a partial reply', async () => {
  const { streamBotTurn } = load(() => {
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.kill = () => {};
    queueMicrotask(() => child.emit('close', 1)); return child;
  });
  await assert.rejects(streamBotTurn('codex', '', {}, '', '/tmp', new AbortController().signal, () => {}), /before completion/);
});

test('retained Codex role sessions resume the same identity and compact only on an explicit maintenance call', async () => {
  const requests = [];
  const { streamBotTurn } = load(() => {
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.kill = () => {};
    const emit = event => child.stdout.write(JSON.stringify(event) + '\n');
    child.stdin.on('data', buffer => {
      const request = JSON.parse(buffer.toString()); requests.push(request);
      queueMicrotask(() => {
        if (request.id === 1) emit({ id: 1, result: {} });
        if (request.id === 2) emit({ id: 2, result: { thread: { id: 'role-native' } } });
        if (request.method === 'turn/start') {
          emit({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { totalTokens: 80 }, modelContextWindow: 100 } } });
          emit(completed('answer', '{"reply":"ok"}', 'final_answer'));
          emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
        }
        if (request.method === 'thread/compact/start') {
          emit({ method: 'turn/started', params: {} });
          emit({ method: 'item/completed', params: { item: { type: 'contextCompaction' } } });
          emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
        }
      });
    });
    return child;
  });
  const session = {}, signal = new AbortController().signal;
  await streamBotTurn('codex', 'one', {}, 'gpt-test', '/tmp', signal, () => {}, { session, isolated: true });
  assert.equal(session.id, 'role-native');
  assert.equal(session.context.usedTokens, 80);
  assert.equal(requests.find(item => item.method === 'thread/start').params.ephemeral, false);
  await streamBotTurn('codex', 'two', {}, 'gpt-test', '/tmp', signal, () => {}, { session, isolated: true });
  assert.equal(requests.filter(item => item.method === 'thread/resume').length, 1);
  await streamBotTurn('codex', '/compact', {}, 'gpt-test', '/tmp', signal, () => {}, { session, compact: true, isolated: true });
  assert.equal(requests.filter(item => item.method === 'thread/compact/start').length, 1);
  assert.equal(requests.filter(item => item.method === 'turn/start').length, 2);
});

test('retained Claude role sessions use session-id/resume, preserve isolation and report actual context occupancy', async () => {
  const invocations = [];
  const { streamBotTurn } = load((command, args) => {
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.kill = () => {};
    invocations.push(args);
    child.stdin.on('data', buffer => queueMicrotask(() => {
      const compact = buffer.toString() === '/compact';
      child.stdout.write(JSON.stringify({ type: 'result', session_id: 'claude-role',
        ...(compact ? { result: 'Compacted' } : { structured_output: { reply: 'ok' } }),
        usage: { input_tokens: 20, cache_read_input_tokens: 50, output_tokens: 10 }, modelUsage: { model: { contextWindow: 100 } } }) + '\n');
    }));
    return child;
  });
  const session = {}, signal = new AbortController().signal;
  await streamBotTurn('claude', 'one', {}, 'claude-test', '/tmp', signal, () => {}, { session, isolated: true });
  await streamBotTurn('claude', '/compact', {}, 'claude-test', '/tmp', signal, () => {}, { session, compact: true, isolated: true });
  assert.ok(invocations[0].includes('--session-id'));
  assert.equal(invocations[0].includes('--no-session-persistence'), false);
  assert.ok(invocations[1].includes('--resume'));
  assert.ok(invocations[1].includes('claude-role'));
  assert.equal(invocations[1].includes('--json-schema'), false);
  assert.equal(session.context.usedTokens, 80);
  assert.ok(invocations.every(args => args.includes('--strict-mcp-config') && args[args.indexOf('--tools') + 1] === ''));
});

for (const fast of [false, true]) test('semantic inference keeps selected model, effort and advertised Fast tier without tool authority: ' + fast, async () => {
  const requests = [];
  let invocation;
  const { streamBotTurn } = load((command, args, options) => {
    invocation = { command, args, options };
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.kill = () => {};
    const emit = event => child.stdout.write(JSON.stringify(event) + '\n');
    child.stdin.on('data', buffer => {
      const request = JSON.parse(buffer.toString()); requests.push(request);
      if (request.id === 1) queueMicrotask(() => emit({ id: 1, result: {} }));
      if (request.id === 2) queueMicrotask(() => emit({ id: 2, result: { thread: { id: 'semantic' } } }));
      if (request.id === 4) queueMicrotask(() => emit({ id: 4, result: { data: [{ model: 'chosen-model', serviceTiers: [{ id: 'priority', name: 'Fast' }] }] } }));
      if (request.id === 3) queueMicrotask(() => {
        emit({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'answer', text: '{"agentId":"topic-a"}' } } });
        emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
      });
    });
    return child;
  });
  const schema = { type: 'object' };
  const result = await streamBotTurn('codex', 'Route only', schema, 'chosen-model', '/isolated', new AbortController().signal, () => {},
    { reasoningEffort: 'high', fast, isolated: true });
  assert.equal(JSON.parse(result).agentId, 'topic-a');
  const thread = requests.find(request => request.id === 2).params;
  const turn = requests.find(request => request.id === 3).params;
  assert.equal(thread.model, 'chosen-model'); assert.equal(thread.sandbox, 'read-only'); assert.equal(thread.ephemeral, true);
  assert.equal(thread.approvalPolicy, 'never'); assert.equal(thread.config.project_doc_max_bytes, 0);
  assert.equal(turn.effort, 'high'); assert.equal(turn.serviceTier, fast ? 'priority' : 'default');
  assert.equal(invocation.args.includes('shell_tool'), true); assert.equal(invocation.args.includes('multi_agent'), true);
});

async function codexMessages(events, status = 'completed') {
  const partials = [];
  const { streamBotTurn } = load(() => {
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      for (const event of events) child.stdout.write(JSON.stringify(event) + '\n');
      child.stdout.write(JSON.stringify({ method: 'turn/completed', params: { turn: { status } } }) + '\n');
    });
    return child;
  });
  const answer = await streamBotTurn('codex', '', {}, '', '/tmp', new AbortController().signal, value => partials.push(value));
  return { answer, partials };
}
const started = (id, phase) => ({ method: 'item/started', params: { item: { id, type: 'agentMessage', phase, text: '' } } });
const delta = (itemId, text) => ({ method: 'item/agentMessage/delta', params: { itemId, delta: text } });
const completed = (id, text, phase) => ({ method: 'item/completed', params: { item: { id, type: 'agentMessage', text, phase } } });
const reply = text => JSON.stringify({ reply: text, emotion: 'happy' });

test('Codex isolates interleaved message IDs and chooses the latest final message', async () => {
  const result = await codexMessages([
    started('old', 'final_answer'), delta('old', '{"reply":"old'),
    started('new', 'final_answer'), delta('new', '{"reply":"new'),
    delta('old', ' answer","emotion":"happy"}'), completed('old', reply('old answer'), 'final_answer'),
    delta('new', ' answer","emotion":"happy"}'),
    started('progress', 'commentary'), delta('progress', reply('hidden')),
    completed('progress', reply('hidden'), 'commentary'),
  ]);
  assert.deepEqual(result.partials, ['old', 'new', 'new answer']);
  assert.equal(JSON.parse(result.answer).reply, 'new answer');
});
test('Codex later deltas replace an earlier completed reply even without item completion', async () => {
  const result = await codexMessages([
    completed('old', reply('old'), 'final_answer'),
    delta('new', '{"reply":"new'), delta('new', ' answer","emotion":"happy"}'),
  ]);
  assert.deepEqual(result.partials, ['old', 'new', 'new answer']);
  assert.equal(JSON.parse(result.answer).reply, 'new answer');
});
test('Codex authoritative completion replaces preview and ignores subsequent commentary', async () => {
  const result = await codexMessages([
    started('final', 'final_answer'), delta('final', '{"reply":"draft'),
    completed('final', reply('corrected'), 'final_answer'),
    completed('comment', reply('hidden'), 'commentary'),
  ]);
  assert.deepEqual(result.partials, ['draft', 'corrected']);
  assert.equal(JSON.parse(result.answer).reply, 'corrected');
});
for (const status of ['failed', 'interrupted']) test('Codex rejects ' + status + ' turns with reply deltas', async () => {
  await assert.rejects(codexMessages([delta('final', reply('partial'))], status), /Bot turn failed/);
});
test('Codex cancellation suppresses further previews and rejects the turn', async () => {
  const controller = new AbortController();
  const partials = [];
  let killed = false;
  const { streamBotTurn } = load(() => {
    const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough();
    child.kill = () => { killed = true; };
    queueMicrotask(() => {
      child.stdout.write(JSON.stringify(delta('final', '{"reply":"before')) + '\n');
      controller.abort();
      child.stdout.write(JSON.stringify(delta('final', ' after')) + '\n');
      child.emit('error', Object.assign(new Error('cancelled'), { name: 'AbortError' }));
    });
    return child;
  });
  await assert.rejects(streamBotTurn('codex', '', {}, '', '/tmp', controller.signal, text => partials.push(text)), { name: 'AbortError' });
  assert.deepEqual(partials, ['before']);
  assert.equal(killed, true);
});
test('Codex request errors reject instead of returning completed earlier text', async () => {
  await assert.rejects(codexMessages([
    completed('old', reply('old'), 'final_answer'), { id: 3, error: { code: -1, message: 'failure' } },
  ]), /Bot stream request failed/);
});

// A stream that stops mid-answer is reported as stalled; silence while the model is still reasoning is not.
test('answer stall detection bounds only silence after answer text started', async t => {
  // A real child process keeps the loop alive; this EventEmitter double has no OS handle.
  const childHandle = setInterval(() => {}, 1000);
  t.after(() => clearInterval(childHandle));
  const run = (events, provider = 'codex', answerStallMs = 30) => {
    let killed = false;
    const { streamBotTurn } = load(() => {
      const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough();
      child.kill = () => { killed = true; };
      const emit = event => child.stdout.write(JSON.stringify(event) + '\n');
      child.stdin.on('data', buffer => {
        if (provider === 'claude') return;
        const message = JSON.parse(buffer.toString());
        if (message.id === 1) queueMicrotask(() => emit({ id: 1, result: {} }));
        if (message.id === 2) queueMicrotask(() => emit({ id: 2, result: { thread: { id: 'stall' } } }));
        if (message.id === 3) (async () => { for (const [wait, event] of events) { await new Promise(resolve => setTimeout(resolve, wait)); emit(event); } })();
      });
      if (provider === 'claude') queueMicrotask(async () => { for (const [wait, event] of events) { await new Promise(resolve => setTimeout(resolve, wait)); emit(event); } });
      return child;
    });
    return { promise: streamBotTurn(provider, 'route', {}, 'model', '/tmp', new AbortController().signal, () => {}, { answerStallMs }), killed: () => killed };
  };
  const stalled = run([[0, { method: 'item/started', params: { item: { type: 'agentMessage', id: 'a' } } }], [0, { method: 'item/agentMessage/delta', params: { itemId: 'a', delta: '{"agentId":' } }]]);
  await assert.rejects(stalled.promise, error => error.code === 'stream_stalled');
  assert.equal(stalled.killed(), true, 'the stalled provider process is stopped');
  const reasoning = run([[80, { method: 'item/agentMessage/delta', params: { itemId: 'a', delta: '{"reply":"late"}' } }],
    [5, { method: 'item/completed', params: { item: { type: 'agentMessage', id: 'a', text: '{"reply":"late"}' } } }],
    [80, { method: 'turn/completed', params: { turn: { status: 'completed' } } }]]);
  assert.equal(JSON.parse(await reasoning.promise).reply, 'late', 'reasoning before the answer and the gap after its completion are not stalls');
  const claude = run([[0, { type: 'stream_event', event: { delta: { type: 'input_json_delta', partial_json: '{"reply":' } } }]], 'claude');
  await assert.rejects(claude.promise, error => error.code === 'stream_stalled');
  const unbounded = run([[60, { method: 'item/agentMessage/delta', params: { itemId: 'a', delta: '{"reply":"slow"}' } }],
    [60, { method: 'turn/completed', params: { turn: { status: 'completed' } } }]], 'codex', 0);
  assert.equal(JSON.parse(await unbounded.promise).reply, 'slow', 'callers without a stall setting keep the previous behaviour');
});
