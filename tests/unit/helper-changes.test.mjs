import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { helperChanges } = await importTypeScript('src/modules/helpers/index.ts');

// The host tells a chat's helper changes as VS Code notifications (single-uiux L, Orca pattern 3): a loop that moved to a
// question, a failure or an end since the chat's last list. The first list after the chat opened tells nothing.
const flow = (loopId, status, title = 'Task ' + loopId) => ({ loopId, workAgentId: 'helper-' + loopId, status, workflow: { title } });

test('only a loop that moved to a question, a failure or an end is a change', () => {
  assert.deepEqual(helperChanges(undefined, [flow('a', 'completed')]), [], 'The first list after opening tells nothing');
  const before = [flow('a', 'active'), flow('b', 'active'), flow('c', 'active'), flow('d', 'active'), flow('e', 'completed')];
  const after = [flow('a', 'needs-human-decision'), flow('b', 'runtime-error'), flow('c', 'completed'), flow('d', 'active'), flow('e', 'completed'), flow('f', 'failed')];
  assert.deepEqual(helperChanges(before, after), [
    { kind: 'decision', helper: { agentId: 'helper-a', loopId: 'a', title: 'Task a' } },
    { kind: 'failed', helper: { agentId: 'helper-b', loopId: 'b', title: 'Task b' } },
    { kind: 'completed', helper: { agentId: 'helper-c', loopId: 'c', title: 'Task c' } }
  ]);
});

test('a loop without an ID, helper or title is told safely or not at all', () => {
  assert.deepEqual(helperChanges([{ loopId: 'x', status: 'active' }], [{ loopId: 'x', status: 'failed' }]), []);
  assert.deepEqual(helperChanges([flow('y', 'active')], [{ loopId: 'y', workAgentId: 'helper-y', status: 'failed' }]),
    [{ kind: 'failed', helper: { agentId: 'helper-y', loopId: 'y', title: '' } }]);
});
