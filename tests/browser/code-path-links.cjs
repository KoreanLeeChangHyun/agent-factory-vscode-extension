const assert = require('node:assert/strict');

// Code text that names a file opens with Ctrl+click like a link (Human 2026-12-08: "컨트롤 누르고 링크 했을떄 열리는거"): the
// path and line go to the host's `link.open`, a plain click only selects text, and the path looks like a link only while
// Ctrl is held. Other code and code blocks stay text; Markdown links open on a plain click as before.
exports.checkCodePathLinks = async function (page) {
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async data => {
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await settle();
  };
  const answer = [
    '바꾼 파일은 `src/modules/control-center/links.ts:58`와 `static/js/icon-set.js`입니다.',
    '',
    '- 열 위치: `a.ts:12:3`, 조각 위치: `docs/guide.md#L4C2`, 절대경로: `/workspace/docs/artifact/media/shot.png`, 이름만: `package.json`',
    '- 경로가 아닌 코드: `link.open`, `module.exports`, `1.5`, `src/modules/`, `https://example.com/a.ts`',
    '- 링크: [문서](https://example.com/docs) · [파일](/workspace/app.ts:12) · [`src/linked.ts`](/workspace/linked.ts)',
    '',
    '```text',
    'src/in-block.ts',
    '```'
  ].join('\n');
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false })));
  await page.reload();
  await emit({ type: 'host.initialize', panelId: 'code-paths', role: 'main', runtimeAvailable: true });
  await emit({ type: 'chat.started', id: 'code-path-question', text: '경로를 열어 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'code-path-run' } });
  const run = { agentId: 'main-code-paths', runId: 'code-path-run', request: 'code-path-run', messageIds: [], status: 'completed', final: true, text: answer, conflicts: [] };
  await emit({ type: 'chat.output', output: { id: 'code-path-output', producer: 'code-path-check', revision: 1, runs: [run] } });
  const body = page.locator('[data-run-id="code-path-run"] .markdown-body').first();
  await body.waitFor();
  const code = text => body.locator('code', { hasText: text }).filter({ hasText: new RegExp('^' + text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '$') }).first();
  const opened = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'link.open'));
  const look = locator => locator.evaluate(node => ({ line: getComputedStyle(node).textDecorationLine, pointer: getComputedStyle(node).cursor === 'pointer' }));

  // A plain click sends nothing and leaves the text selectable: a drag over the path selects it.
  const pathCode = code('src/modules/control-center/links.ts:58');
  await pathCode.click();
  assert.deepEqual(await opened(), [], 'A plain click on a code path opens nothing');
  const box = await pathCode.boundingBox();
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  assert.match(await page.evaluate(() => getSelection().toString()), /links\.ts/, 'A drag over a code path selects its text');
  assert.deepEqual(await opened(), [], 'Selecting opens nothing');
  await page.evaluate(() => getSelection().removeAllRanges());

  // It looks like a link only while Ctrl is held and the pointer is on it; the tip names the action.
  await page.mouse.move(0, 0);
  await pathCode.hover();
  assert.deepEqual(await look(pathCode), { line: 'none', pointer: false }, 'Without Ctrl a code path looks like code');
  assert.equal(await pathCode.getAttribute('title'), 'Ctrl+click to open');
  await page.keyboard.down('Control');
  assert.deepEqual(await look(pathCode), { line: 'underline', pointer: true }, 'With Ctrl a pointed code path looks like a link');
  const plainCode = code('link.open');
  await plainCode.hover();
  assert.equal((await look(plainCode)).line, 'none', 'Other code never looks like a link');
  assert.equal(await plainCode.getAttribute('title'), null);
  await page.keyboard.up('Control');
  assert.deepEqual(await look(pathCode), { line: 'none', pointer: false }, 'Releasing Ctrl drops the link look');

  // Ctrl+click sends the path and its line (and column) to the host, which resolves and checks it.
  const expected = [
    ['src/modules/control-center/links.ts:58', 'src/modules/control-center/links.ts:58'],
    ['static/js/icon-set.js', 'static/js/icon-set.js'],
    ['a.ts:12:3', 'a.ts:12:3'],
    ['docs/guide.md#L4C2', 'docs/guide.md:4:2'],
    ['/workspace/docs/artifact/media/shot.png', '/workspace/docs/artifact/media/shot.png'],
    ['package.json', 'package.json']
  ];
  for (const [text, href] of expected) {
    await code(text).click({ modifiers: ['Control'] });
    assert.deepEqual((await opened()).at(-1), { type: 'link.open', href }, text);
  }
  assert.equal((await opened()).length, expected.length);

  // Code that is not a file path, and paths inside a code block, stay text even with Ctrl.
  for (const text of ['link.open', 'module.exports', '1.5', 'src/modules/', 'https://example.com/a.ts']) {
    await code(text).click({ modifiers: ['Control'] });
  }
  await body.locator('pre code').click({ modifiers: ['Control'] });
  assert.equal((await opened()).length, expected.length, 'Other code and code blocks open nothing');

  // Markdown links keep opening on a plain click; a link around a code path opens its own target.
  const links = body.locator('a');
  await links.nth(0).click();
  assert.deepEqual((await opened()).at(-1), { type: 'link.open', href: 'https://example.com/docs' });
  await links.nth(1).click();
  assert.deepEqual((await opened()).at(-1), { type: 'link.open', href: '/workspace/app.ts:12' });
  await links.nth(2).click({ modifiers: ['Control'] });
  assert.deepEqual((await opened()).at(-1), { type: 'link.open', href: '/workspace/linked.ts' });
  console.log('Code path links: browser checks passed');
};
