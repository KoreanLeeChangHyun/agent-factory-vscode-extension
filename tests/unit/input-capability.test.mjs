import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { readInputCapability, imageRuleViolation } = await importTypeScript('src/common/input-capability.ts');

// design-main-chat 27.6: the plugin's `input` capability is the composer's only source for Skills, "@" files and image rules.
test('input capability keeps valid commands and image rules and drops malformed entries', () => {
  const input = readInputCapability({
    commands: [
      { name: 'review', kind: 'skill', description: 'Review', argumentHint: '[file]', path: '/p/.claude/skills/review/SKILL.md', scope: 'project' },
      { name: 'deploy:prod', kind: 'command', path: '/p/.claude/commands/deploy/prod.md', scope: 'project' },
      { name: '../escape', kind: 'skill', path: '/x', scope: 'project' },
      { name: 'other', kind: 'agent', path: '/x', scope: 'project' },
      'text'
    ],
    fileReferences: true,
    images: { supported: true, delivery: 'file', mediaTypes: ['image/png', 'text/html', 3], maxBytes: 1024, maxCount: 0, reasons: { 'image/gif': 'No GIF', bad: 1 } }
  });
  assert.deepEqual(input.commands.map(command => command.name), ['review', 'deploy:prod']);
  assert.equal(input.commands[1].description, '');
  assert.equal(input.fileReferences, true);
  assert.deepEqual(input.images, { supported: true, delivery: 'file', mediaTypes: ['image/png'], maxBytes: 1024, reasons: { 'image/gif': 'No GIF' } });
});

test('an older runtime without input offers nothing, and missing image rules mean unsupported', () => {
  for (const value of [undefined, null, [], {}, { commands: 'x' }]) assert.equal(readInputCapability(value), undefined);
  assert.deepEqual(readInputCapability({ commands: [] }), { commands: [], fileReferences: false, images: { supported: false } });
});

test('image rules report the first broken limit as a localization key', () => {
  const rules = { supported: true, mediaTypes: ['image/png', 'image/jpeg'], maxBytes: 10 * 1024 * 1024, maxCount: 2, maxTotalBytes: 12 * 1024 * 1024 };
  const png = size => ({ mediaType: 'image/png', size });
  assert.equal(imageRuleViolation([png(10)], rules), undefined);
  assert.equal(imageRuleViolation([], { supported: false }), undefined);
  assert.deepEqual(imageRuleViolation([png(10)], { supported: false }), { key: 'ui.provider.does.not.support.image.input', values: [] });
  assert.deepEqual(imageRuleViolation([{ mediaType: 'image/gif', size: 10 }], rules), { key: 'composer.image.type', values: ['GIF', 'PNG, JPEG'] });
  assert.deepEqual(imageRuleViolation([png(11 * 1024 * 1024)], rules), { key: 'composer.image.size', values: ['10 MiB'] });
  assert.deepEqual(imageRuleViolation([png(1), png(1), png(1)], rules), { key: 'composer.image.count', values: [2] });
  assert.deepEqual(imageRuleViolation([png(7 * 1024 * 1024), png(7 * 1024 * 1024)], rules), { key: 'composer.image.total', values: ['12 MiB'] });
  assert.equal(imageRuleViolation([png(10)], undefined), undefined);
});
