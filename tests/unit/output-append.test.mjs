import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';

const { ChatOutputPresenter, webviewOutputMessage } = await importTypeScript('src/modules/chat/output-presenter.ts');

// Performance part C: a streamed delta travels as the text it adds, and adding it to the previous output gives the same
// output the host holds. Everything else still travels whole.
function record() {
  const published = [];
  const presenter = new ChatOutputPresenter((output, change) => published.push({ output: structuredClone(output), change, message: webviewOutputMessage(output, change) }));
  return { presenter, published };
}

function applyAppend(output, message) {
  assert.equal(message.revision, output.revision + 1);
  return { ...output, revision: message.revision, runs: output.runs.map(run => run.runId === message.runId ? { ...run, [message.field]: (run[message.field] || '') + message.text } : run) };
}

test('appended deltas rebuild every published output exactly, blocks and separators included', () => {
  const { presenter, published } = record();
  presenter.start('main', 'run-a', 'Explain', ['message-a']);
  presenter.progress('run-a', 'Reading files');
  for (const piece of ['Think', 'ing more']) presenter.delta('run-a', 'reason', piece, 'commentary');
  presenter.activity('run-a', { id: 'run-a:read', phase: 'completed', text: 'Read a.ts' });
  for (const [block, piece] of [['one', 'First '], ['one', 'block'], ['two', ''], ['two', 'Second'], ['three', ' third']]) presenter.delta('run-a', block, piece, 'final');
  presenter.finish('run-a', 'completed', 'First block\n\nSecond\n\n third');
  let shown;
  for (const { output, message } of published) {
    shown = message.type === 'chat.output' ? message.output : applyAppend(shown, message);
    assert.deepEqual(shown, output);
  }
  const kinds = published.map(({ message }) => message.type);
  assert.equal(published.filter(({ message }) => message.type === 'chat.output.append' && message.field === 'text').length, 5, 'final-stream deltas travel as appended text');
  assert.equal(kinds.at(-1), 'chat.output', 'the finished answer travels whole');
  // A progress text the deltas do not extend, and a delta that also clears the activity, travel whole.
  const commentary = published.filter(({ output }) => output.runs[0].commentary?.startsWith('Think'));
  assert.equal(commentary[0].message.type, 'chat.output', 'the first reasoning delta replaces the progress text');
  assert.equal(commentary[1].message.type, 'chat.output.append');
});

test('an appended message carries only the added text', () => {
  const { presenter, published } = record();
  presenter.start('main', 'run-b');
  presenter.delta('run-b', 'answer', 'x'.repeat(50_000), 'final');
  presenter.delta('run-b', 'answer', 'tail', 'final');
  const last = published.at(-1).message;
  assert.deepEqual(last, { type: 'chat.output.append', id: 'output-run-b', producer: published[0].output.producer, revision: 3, runId: 'run-b', field: 'text', text: 'tail' });
  assert.equal(published.at(-1).output.runs[0].text.length, 50_004, 'the host output keeps the whole answer');
});

test('republishing sends the whole output at a new revision', () => {
  const { presenter, published } = record();
  presenter.start('main', 'run-c');
  presenter.delta('run-c', 'answer', 'Partial', 'final');
  presenter.republish('output-run-c');
  presenter.republish('output-unknown');
  assert.equal(published.length, 3);
  assert.equal(published[2].message.type, 'chat.output');
  assert.equal(published[2].message.output.revision, 3);
  assert.equal(published[2].message.output.runs[0].text, 'Partial');
});
