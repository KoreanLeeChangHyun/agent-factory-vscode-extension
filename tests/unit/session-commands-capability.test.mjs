import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { readSessionCommandsCapability } = await importTypeScript('src/common/input-capability.ts');
const { parseSideQuestionMessage, validSessionExecution, sessionExecution } = await importTypeScript('src/protocol/features/chat.ts');

// design-main-chat 31.7: output styles, recaps and side questions reach the composer only from `exec.py capabilities`.
test('session command capabilities keep valid styles and drop malformed entries', () => {
  const capability = readSessionCommandsCapability({
    outputStyles: { default: 'Pirate', application: 'prompt', reason: 'codex has no output styles', items: [
      { name: 'default', source: 'builtin', keepCodingInstructions: true },
      { name: 'Pirate', source: 'project', description: 'Talks like a pirate' },
      { name: '../escape', source: 'project' }, { name: 'Other', source: 'plugin' }, 'text'] },
    sessionRecap: { supported: true, auto: false },
    sideQuestions: { supported: true, mode: 'fork' }
  });
  assert.deepEqual(capability.outputStyles, { default: 'Pirate', application: 'prompt', reason: 'codex has no output styles', items: [
    { name: 'default', source: 'builtin', keepCodingInstructions: true },
    { name: 'Pirate', source: 'project', keepCodingInstructions: false, description: 'Talks like a pirate' }] });
  assert.deepEqual(capability.sessionRecap, { supported: true, auto: false });
  assert.deepEqual(capability.sideQuestions, { supported: true, mode: 'fork' });
});

test('an older runtime offers none of them, and unknown values fall back safely', () => {
  assert.deepEqual(readSessionCommandsCapability({}), {});
  assert.deepEqual(readSessionCommandsCapability({ outputStyles: { items: [] }, sideQuestions: { mode: 'fork' }, sessionRecap: [] }), {});
  const capability = readSessionCommandsCapability({ outputStyles: { default: '!bad', application: 'other', items: [{ name: 'Concise', source: 'builtin' }] },
    sideQuestions: { supported: false, mode: 'other', reason: 'old plugin' } });
  assert.equal(capability.outputStyles.default, 'default');
  assert.equal(capability.outputStyles.application, 'prompt');
  assert.deepEqual(capability.sideQuestions, { supported: false, mode: 'transcript', reason: 'old plugin' });
});

test('a side question is a short question or a recap, never both', () => {
  assert.deepEqual(parseSideQuestionMessage({ type: 'sideQuestion.ask', id: 'side-1', question: '무엇을 고치나?' }), { type: 'sideQuestion.ask', id: 'side-1', question: '무엇을 고치나?' });
  assert.deepEqual(parseSideQuestionMessage({ type: 'sideQuestion.ask', id: 'side-2', recap: true }), { type: 'sideQuestion.ask', id: 'side-2', recap: true });
  for (const value of [{ id: 'side-3', recap: true, question: 'x' }, { id: 'side-4', question: '  ' }, { id: 'side-5', question: 'x'.repeat(2001) },
    { id: '../x', question: 'q' }, { id: 'side-6', recap: false, question: 'q' }, { id: 'side-7' }]) {
    assert.equal(parseSideQuestionMessage({ type: 'sideQuestion.ask', ...value }), undefined, JSON.stringify(value));
  }
});

test('a chat.send execution carries a valid output style and permission mode only', () => {
  assert.equal(validSessionExecution({ outputStyle: 'Explanatory', permissionMode: 'plan' }), true);
  assert.equal(validSessionExecution({}), true);
  for (const value of [{ outputStyle: '' }, { outputStyle: '../x' }, { outputStyle: 3 }, { permissionMode: 'everything' }]) assert.equal(validSessionExecution(value), false);
  assert.deepEqual(sessionExecution({ outputStyle: 'My Style', permissionMode: 'plan', other: 1 }), { permissionMode: 'plan', outputStyle: 'My Style' });
  assert.deepEqual(sessionExecution({ outputStyle: '!x' }), {});
});
