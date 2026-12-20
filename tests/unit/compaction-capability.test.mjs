import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { readCompactionCapability } = await importTypeScript('src/common/compaction-capability.ts');

// design-main-chat 28.6: the plugin's `compact` and `context` capabilities decide what "/compact", "/context" and the
// compaction row show for each provider; a part the provider cannot do keeps its reason.
test('compaction capability keeps each provider part and its reason', () => {
  const codex = readCompactionCapability({ supported: true, mode: 'in-place', instructions: false, instructionsReason: ' takes no instructions ',
    summary: false, summaryReason: 'encrypted', auto: true }, { window: true });
  assert.deepEqual(codex, { supported: true, mode: 'in-place', instructions: false, instructionsReason: 'takes no instructions',
    summary: false, summaryReason: 'encrypted', auto: true, window: true });
  const agy = readCompactionCapability({ supported: true, mode: 'continue', instructions: true, summary: true, auto: false, autoReason: 'no window' },
    { window: false, windowReason: 'reports no window' });
  assert.equal(agy.mode, 'continue');
  assert.equal(agy.window, false);
  assert.equal(agy.windowReason, 'reports no window');
  assert.equal(agy.autoReason, 'no window');
});

test('an older runtime or a malformed capability gives none', () => {
  assert.equal(readCompactionCapability({ supported: true }, undefined), undefined, 'older runtimes report only supported');
  assert.equal(readCompactionCapability(undefined, undefined), undefined);
  assert.equal(readCompactionCapability({ supported: 'yes', instructions: true }, {}), undefined);
  const unknownMode = readCompactionCapability({ supported: true, mode: 'other', instructions: true, summaryReason: 7 }, null);
  assert.equal(unknownMode.mode, undefined);
  assert.equal(unknownMode.summaryReason, undefined);
  assert.equal(unknownMode.window, true, 'a runtime that does not say otherwise reports its window');
});
