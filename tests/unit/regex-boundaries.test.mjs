import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { importTypeScript } from '../support/import-typescript.mjs';

const read = name => readFile(new URL('../../' + name, import.meta.url), 'utf8');

test('shim path scanning preserves paths and handles long malformed tokens without retries', async () => {
  const source = await read('src/infrastructure/agent-factory/providers/process-environment.ts');
  const start = source.indexOf('function* shimScriptPaths(');
  const code = ts.transpile(source.slice(start, source.indexOf('\n/**', start)), { target: ts.ScriptTarget.ES2022 });
  const paths = runInNewContext(code + ';shimScriptPaths');
  const old = /(?:%~?dp0%?|\$basedir|\$PSScriptRoot)[\\/]+([^"'\s]+?\.(?:js|cjs|mjs|exe))/gi;
  let seed = 713;
  const chunks = ['$basedir/', '%~dp0\\', '$PSScriptRoot/', '/', '\\', '.js', '.cjs', '.mjs', '.exe', 'a', ' ', '"', "'", '\n', 'x.JSmore'];
  for (let i = 0; i < 3000; i++) {
    let text = '';
    for (let j = 0; j < 18; j++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; text += chunks[seed % chunks.length]; }
    assert.deepEqual(Array.from(paths(text)), Array.from(text.matchAll(old), match => match[1]), text);
  }
  for (const input of ['$basedir/' + '/'.repeat(200_000) + '!', '.js' + '$basedir/'.repeat(30_000), '$basedir/' + '/'.repeat(200_000) + 'file.js']) {
    const context = { input };
    runInNewContext(code + ';result = [...shimScriptPaths(input)]', context, { timeout: 1000 });
    assert.equal(context.result.length, input.endsWith('file.js') ? 1 : 0);
  }
});

test('malformed long fences remain literal and do not block request parsing', async () => {
  const { requestFields } = await importTypeScript('src/infrastructure/agent-factory/runtime/request-presentation.ts');
  const { historyPresentation } = await importTypeScript('src/infrastructure/agent-factory/runtime/history-presentation.ts');
  const input = '`'.repeat(200_000) + '\r!\nOriginal request';
  runInNewContext('result = requestFields("## Goal" + String.fromCharCode(10) + input)', { requestFields, input }, { timeout: 1000 });
  const context = { historyPresentation, input };
  runInNewContext('result = historyPresentation(input, "direct", false)', context, { timeout: 1000 });
  assert.equal(context.result.text, input);
});

test('document metadata rejects embedded line breaks in linear time', async () => {
  const docs = await read('static/js/control-docs.js');
  const start = docs.indexOf('  function fields(');
  const input = 'Title:' + ' '.repeat(200_000) + '\r!';
  const context = { input };
  runInNewContext(docs.slice(start, docs.indexOf('  /** RFC', start)) + ';result=fields(input)', context, { timeout: 1000 });
  assert.equal(context.result.length, 0);
  const work = await read('static/js/work-documents.js');
  const markdown = { parse: () => [{ type: 'paragraph_open', level: 0, map: [0, 1] }, { content: input }] };
  const report = { input, markdown };
  runInNewContext(work + ';result=AgentFactoryWorkDocuments.report(input, markdown, {}, value => value)', report, { timeout: 1000 });
  assert.equal(report.result, undefined);
});

test('heading, topic, interview and YAML whitespace boundaries preserve matching without quadratic tails', async () => {
  const cases = [
    ['src/infrastructure/agent-factory/runtime/request-presentation.ts', '/^ {0,3}(#{1,6})', /^ {0,3}(#{1,6})\s+(.+)$/, '#'],
    ['src/infrastructure/github/deploy-workflows.ts', '/^("[^', /^("[^"]+"\s*|'[^']+'\s*|[^:\s][^:]*):(?:\s+(.*))?$/, 'Title:'],
    ['static/js/chat/topic-references.js', '/^#(\\d+)', /^#(\d+)\b\s*(.*)$/, '#1'],
    ['static/js/chat/interview.js', '/^(?:#{1,6}', /^(?:#{1,6}\s*)?(?:[*_]+\s*)?(?:질문|Question)\s*\[(\d+)\s*\/\s*(\d+)(?:\s*,[^\]\n]+)?\]\s*:\s*[*_]*\s*(.*)$/i, 'Question [1/1]:'],
    ['static/js/chat/interview.js', '/^[*_]*(?:권고|Recommendation)', /^[*_]*(?:권고|Recommendation)\s*:[*_]*\s*(.*)$/i, 'Recommendation:']
  ];
  for (const [file, prefix, old, heading] of cases) {
    const source = await read(file), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    let literal;
    function visit(node) {
      if (node.kind === ts.SyntaxKind.RegularExpressionLiteral && node.getText(ast).startsWith(prefix)) literal = node.getText(ast);
      ts.forEachChild(node, visit);
    }
    visit(ast); assert.ok(literal, file + ' ' + prefix);
    const current = runInNewContext(literal);
    let seed = 19;
    const parts = [' ', '\t', '\r', '\n', '\u2028', '*', '_', 'a', '#', ':', '1'];
    for (let i = 0; i < 2000; i++) {
      let text = heading;
      for (let j = 0; j < 12; j++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; text += parts[seed % parts.length]; }
      const expected = old.exec(text), actual = current.exec(text);
      assert.deepEqual(actual && Array.from(actual), expected && Array.from(expected), file + ' ' + JSON.stringify(text));
    }
    for (const part of [' ', '*', '_']) {
      const input = heading + part.repeat(100_000) + 'a\r!';
      runInNewContext('result=(' + literal + ').test(input)', { input }, { timeout: 1000 });
    }
  }
});
