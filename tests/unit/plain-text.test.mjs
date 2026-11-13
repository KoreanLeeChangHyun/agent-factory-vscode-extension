import assert from 'node:assert/strict';
import test from 'node:test';
import { importTypeScript } from '../support/import-typescript.mjs';
const { stripMarkdownLinks } = await importTypeScript('src/common/plain-text.ts');
test('link summaries preserve original malformed-link and image semantics', () => {
  let seed = 532;
  const alphabet = '[]()!abc ';
  for (let i = 0; i < 5000; i++) {
    let text = '';
    for (let j = 0; j < 64; j++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; text += alphabet[seed % alphabet.length]; }
    assert.equal(stripMarkdownLinks(text), text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));
    assert.equal(stripMarkdownLinks(text, true), text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1'));
  }
});
test('unclosed bracket runs remain intact without repeated scanning', () => {
  const text = '['.repeat(200000);
  assert.equal(stripMarkdownLinks(text), text);
  assert.equal(stripMarkdownLinks(text, true), text);
});
