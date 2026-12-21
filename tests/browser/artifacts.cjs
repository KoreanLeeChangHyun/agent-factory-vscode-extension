// The artifact panel beside the chat (design-main-chat 33): opening when the conversation makes a version, the version
// switcher and changes view, editing, a comment that becomes the chat's request, export menu, the sandboxed HTML frame,
// data charts, pictures, the project list with filters, and the narrow-window cover. The host is simulated from a
// fixture; AF_ARTIFACT_FIXTURE names one built from real files with the real `artifact.py` (records, versions, comments)
// and AF_ARTIFACT_SHOTS a directory for light and dark screenshots.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { applyTheme } = require('./theme-shots.cjs');

function builtInFixture() {
  const owner = 'main-artifacts-owner';
  const version = (number, kind, extra) => ({ version: number, path: 'docs/artifact/output/plan__v' + number + '.md', createdAt: '2026-12-21T01:0' + number + ':00Z', author: { kind, agentId: kind === 'user' ? undefined : owner, provider: 'claude' }, ...extra });
  const doc = { id: 'art-20261221T010000000000Z-aaaaaaaa', kind: 'artifact', title: 'Plan', type: 'markdown', domain: 'output', source: { kind: 'owner', agentId: owner, ownerAgentId: owner, provider: 'claude' },
    versions: [version(1, 'helper'), version(2, 'owner'), version(3, 'owner', { resolves: ['cmt-20261221T010500000000Z-bbbbbbbb'] })],
    comments: [{ id: 'cmt-20261221T010500000000Z-bbbbbbbb', version: 2, text: 'Name the width.', excerpt: 'narrow window', status: 'resolved' },
      { id: 'cmt-20261221T010600000000Z-cccccccc', version: 2, text: 'Why print to PDF?', excerpt: 'PDF', status: 'open' }] };
  const texts = ['# Plan\n\nThe panel opens.\n', '# Plan\n\nThe panel opens beside the chat.\n\nA narrow window is covered.\n', '# Plan\n\nThe panel opens beside the chat.\n\nA window of 760px or less is covered.\n\nPDF uses the browser.\n'];
  const html = { id: 'art-20261221T010000000000Z-dddddddd', kind: 'artifact', title: 'Page', type: 'html', domain: 'interactive', source: { kind: 'owner', agentId: owner, ownerAgentId: owner },
    versions: [{ version: 1, path: 'docs/artifact/interactive/page__v1.html', author: { kind: 'owner' }, createdAt: '2026-12-21T01:00:00Z' }], comments: [] };
  const data = { id: 'art-20261221T010000000000Z-eeeeeeee', kind: 'artifact', title: 'Counts', type: 'data', domain: 'data', source: { kind: 'helper', agentId: 'work-c', ownerAgentId: owner, provider: 'antigravity' },
    versions: [{ version: 1, path: 'docs/artifact/data/counts__v1.json', author: { kind: 'helper' }, createdAt: '2026-12-21T01:00:00Z' }], comments: [] };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#3794ff"/></svg>';
  const image = { id: 'art-20261221T010000000000Z-ffffffff', kind: 'artifact', title: 'Logo', type: 'svg', domain: 'media', source: { kind: 'owner', agentId: owner, ownerAgentId: owner },
    versions: [{ version: 1, path: 'docs/artifact/media/logo__v1.svg', author: { kind: 'owner' }, createdAt: '2026-12-21T01:00:00Z' }], comments: [] };
  const shows = {};
  doc.versions.forEach((item, index) => { shows[doc.id + '@' + item.version] = { artifact: doc, version: item, content: texts[index], absolutePath: '/p/' + item.path }; });
  shows[doc.id + '@latest'] = shows[doc.id + '@3'];
  shows[html.id + '@latest'] = shows[html.id + '@1'] = { artifact: html, version: html.versions[0], absolutePath: '/p/x.html',
    content: '<!doctype html><html><head><style>p{color:#123}</style></head><body><p id="hello" style="font-weight:700">Hello</p><script>document.body.dataset.ran="yes"</script></body></html>' };
  const spec = { chart: 'bar', labels: ['evidence', 'media', 'release'], series: [{ name: 'files', values: [1649, 1191, 23] }] };
  shows[data.id + '@latest'] = shows[data.id + '@1'] = { artifact: data, version: data.versions[0], content: JSON.stringify(spec), absolutePath: '/p/c.json' };
  shows[image.id + '@latest'] = shows[image.id + '@1'] = { artifact: image, version: image.versions[0], content: svg, absolutePath: '/p/logo.svg', dataUrl: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') };
  const summary = item => ({ id: item.id, kind: 'artifact', title: item.title, type: item.type, domain: item.domain, updatedAt: item.versions.at(-1).createdAt, source: item.source,
    versionCount: item.versions.length, latest: { version: item.versions.at(-1).version, path: item.versions.at(-1).path, author: item.versions.at(-1).author }, openComments: item.comments.filter(c => c.status === 'open').length });
  const files = Array.from({ length: 230 }, (_, index) => ({ id: 'file:evidence/shot-' + index + '.png', kind: 'file', title: 'shot-' + index + '.png', type: 'image', domain: 'evidence',
    updatedAt: '2026-12-01T00:00:00Z', source: {}, versionCount: 1, latest: { version: 1, path: 'docs/artifact/evidence/shot-' + index + '.png', author: { kind: 'file' } }, openComments: 0 }));
  return { ownerAgentId: owner, ids: { doc: doc.id, html: html.id, data: data.id, image: image.id }, comments: { open: doc.comments[1].id },
    list: { artifacts: [doc, html, data, image].map(summary).concat(files), total: 234 }, shows };
}

async function checkArtifacts(page) {
  const fixture = process.env.AF_ARTIFACT_FIXTURE ? JSON.parse(fs.readFileSync(process.env.AF_ARTIFACT_FIXTURE, 'utf8')) : builtInFixture();
  const shots = process.env.AF_ARTIFACT_SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const shot = name => shots ? path.join(shots, name + '.png') : undefined;
  // Colour transitions run after a theme switch; each capture waits for them so a shot shows the settled theme.
  const themeShots = async (_page, file) => {
    for (const theme of file ? ['dark', 'light'] : []) {
      await applyTheme(page, theme);
      await page.waitForTimeout(400);
      await page.screenshot({ path: file.replace(/\.png$/, '-' + theme + '.png') });
    }
  };
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const emit = async data => { await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data); await settle(); };
  const sent = type => page.evaluate(type => window.sentMessages.filter(message => message.type === type), type);
  await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [], autoScroll: false })));
  // The Human reads Korean; the panel is checked in the language it is used in.
  await page.goto(new URL('/?lang=ko', page.url()).href);
  // The simulated host answers every artifact call from the fixture, the way modules/artifacts/host.ts answers from artifact.py.
  await page.evaluate(fixture => {
    const data = structuredClone(fixture);
    const reply = (message, ok, value, error) => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'artifact.reply', requestId: message.requestId, op: message.op, ok, ...(value ? { data: value } : {}), ...(error ? { error } : {}) } })), 0);
    const answer = message => {
      const args = message.args || {};
      switch (message.op) {
        case 'watch': return {};
        case 'list': {
          const words = String(args.query || '').toLowerCase().split(/\s+/).filter(Boolean);
          const items = data.list.artifacts.filter(item => (!args.kind || item.type === args.kind) && (!args.domain || item.domain === args.domain)
            && words.every(word => (item.title + ' ' + item.id + ' ' + item.latest.path).toLowerCase().includes(word)));
          return { artifacts: items, total: words.length || args.kind || args.domain ? items.length : data.list.total };
        }
        case 'show': return data.shows[args.id + '@' + (args.version || 'latest')];
        case 'comment': {
          const latest = data.shows[args.id + '@latest'];
          const comment = { id: 'cmt-20261221T020000000000Z-12345678', version: args.version, text: args.text, excerpt: args.excerpt, status: 'open', author: { kind: 'user' } };
          latest.artifact.comments = [...(latest.artifact.comments || []), comment];
          return { artifact: latest.artifact, comment, ownerAgentId: data.ownerAgentId,
            request: '아티팩트 의견: ' + latest.artifact.title + ' (`' + args.id + '`, v' + args.version + ')\n\n고른 부분:\n> ' + (args.excerpt || '') + '\n\n의견: ' + args.text };
        }
        case 'save': {
          const latest = data.shows[args.id + '@latest'], next = latest.artifact.versions.length + 1;
          const version = { version: next, path: latest.version.path.replace(/__v\d+/, '__v' + next), author: { kind: 'user' }, createdAt: new Date().toISOString() };
          const artifact = { ...latest.artifact, versions: [...latest.artifact.versions, version] };
          data.shows[args.id + '@' + next] = data.shows[args.id + '@latest'] = { ...latest, artifact, version, content: args.content };
          return { artifact, version };
        }
        case 'resolve': return { artifact: data.shows[args.id + '@latest'].artifact };
        case 'forward': return { delivered: false };
        default: return { output: '/tmp/exported' };
      }
    };
    const push = window.sentMessages.push.bind(window.sentMessages);
    window.sentMessages.push = (...messages) => {
      for (const message of messages) {
        if (message.type !== 'artifact.call') continue;
        const value = answer(message);
        reply(message, Boolean(value), value, value ? undefined : 'not found');
      }
      return push(...messages);
    };
  }, fixture);
  await emit({ type: 'host.initialize', panelId: 'artifacts', agentId: fixture.ownerAgentId, role: 'main', runtimeAvailable: true, running: false, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'chat.started', id: 'artifact-question', text: '아티팩트 시스템 설계를 문서로 정리해 주세요', attachments: [], submission: { taskMode: 'direct', businessMode: 'normal', runId: 'run-artifact' } });
  await emit({ type: 'chat.output', output: { id: 'artifact-output', producer: 'artifact-check', revision: 1,
    runs: [{ agentId: fixture.ownerAgentId, runId: 'run-artifact', request: 'q', messageIds: [], status: 'completed', final: true, conflicts: [],
      text: '설계 문서를 아티팩트로 만들었습니다. 오른쪽 패널에서 버전과 의견을 확인하실 수 있습니다.' }] } });
  await emit({ type: 'run.state', running: false });
  const panel = page.locator('#artifact-panel');
  assert.equal(await panel.isHidden(), true, 'The panel takes no room before an artifact exists');
  assert.equal(await page.locator('.chat-shell.artifact-open').count(), 0);

  // The conversation made a version: the panel opens beside the chat at once with the latest version.
  const doc = fixture.shows[fixture.ids.doc + '@latest'];
  await emit({ type: 'artifact.changed', id: fixture.ids.doc, version: doc.version.version, title: doc.artifact.title, open: true });
  await page.locator('#artifact-panel .artifact-markdown').waitFor();
  assert.equal(await page.locator('.chat-shell.artifact-open').count(), 1);
  assert.equal(await panel.locator('.artifact-title').textContent(), doc.artifact.title);
  const options = panel.locator('.artifact-version option');
  assert.equal(await options.count(), doc.artifact.versions.length, 'Every version is offered');
  assert.equal(await panel.locator('.artifact-version').inputValue(), String(doc.version.version));
  const box = await panel.boundingBox(), timeline = await page.locator('#timeline').boundingBox();
  assert.ok(box.x >= timeline.x + timeline.width - 2, 'The panel sits to the right of the conversation');
  assert.equal(await panel.locator('.artifact-actions .artifact-action').count(), 9, 'edit, comment, changes, save, open, browser, copy, list, close');
  for (const button of await panel.locator('.artifact-actions .artifact-action').all()) assert.ok(await button.getAttribute('title'), 'Every icon button has a tooltip');
  assert.equal(await panel.locator('.artifact-comment').count(), doc.artifact.comments.length);
  assert.equal(await panel.locator('.artifact-comment.is-resolved').count(), doc.artifact.comments.filter(item => item.status === 'resolved').length);
  await themeShots(page, shot('artifact-panel'));

  // Version switcher and changes: an earlier version, then its difference from the one before.
  await panel.locator('.artifact-version').selectOption('2');
  await page.waitForFunction(() => document.querySelector('#artifact-panel .artifact-version')?.value === '2' && document.querySelector('#artifact-panel .artifact-markdown'));
  await panel.locator('.artifact-actions .artifact-action').nth(2).click();
  await panel.locator('.artifact-diff .git-diff-view').waitFor();
  assert.ok(await panel.locator('.git-diff-view .git-diff-line-addition, .git-diff-view [class*="addition"]').count() > 0, 'Added lines are marked');
  await themeShots(page, shot('artifact-versions'));
  await panel.locator('.artifact-actions .artifact-action').nth(2).click();
  await panel.locator('.artifact-markdown').waitFor();

  // A comment on a selected passage: the editor quotes it, and sending makes the chat's request.
  await page.evaluate(() => {
    const paragraph = [...document.querySelectorAll('#artifact-panel .artifact-markdown p, #artifact-panel .artifact-markdown li')].find(node => node.textContent.trim().length > 20);
    const range = document.createRange(); range.selectNodeContents(paragraph);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
  });
  await panel.locator('.artifact-actions .artifact-action').nth(1).click();
  const editor = panel.locator('.artifact-comment-slot .af-comment-editor');
  await editor.waitFor();
  const quoted = await editor.textContent();
  assert.ok(quoted.length > 20, 'The editor quotes the selection');
  await editor.locator('textarea').fill('이 문단에 좁은 창 기준 너비를 숫자로 넣어 주세요.');
  await themeShots(page, shot('artifact-comment'));
  await editor.locator('textarea').press('Control+Enter');
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'artifact.call' && message.op === 'comment'));
  const comment = (await sent('artifact.call')).find(message => message.op === 'comment');
  assert.equal(comment.args.version, 2);
  assert.ok(comment.args.excerpt && comment.args.excerpt.length > 20);
  assert.equal(comment.args.text, '이 문단에 좁은 창 기준 너비를 숫자로 넣어 주세요.');
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'chat.send' && message.text.startsWith('아티팩트 의견')));
  const request = (await sent('chat.send')).find(message => message.text.startsWith('아티팩트 의견'));
  assert.ok(request.text.includes(fixture.ids.doc) && request.text.includes('좁은 창 기준 너비'), 'The request names the artifact and the comment');
  await settle();
  assert.equal(await panel.locator('.artifact-comment').count(), doc.artifact.comments.length + 1);

  // Editing a text version saves a new version authored by the user.
  await panel.locator('.artifact-version').selectOption(String(doc.version.version));
  await page.waitForFunction(value => document.querySelector('#artifact-panel .artifact-version')?.value === value && document.querySelector('#artifact-panel .artifact-markdown'), String(doc.version.version));
  await panel.locator('.artifact-actions .artifact-action').nth(0).click();
  const textarea = panel.locator('textarea.artifact-editor');
  await textarea.waitFor();
  await textarea.press('End');
  await textarea.evaluate(node => { node.value += '\n\n사용자가 고친 줄.\n'; });
  await textarea.press('Control+s');
  await page.waitForFunction(() => window.sentMessages.some(message => message.type === 'artifact.call' && message.op === 'save'));
  const saved = (await sent('artifact.call')).find(message => message.op === 'save');
  assert.ok(saved.args.content.endsWith('사용자가 고친 줄.\n'));
  await page.waitForFunction(count => document.querySelectorAll('#artifact-panel .artifact-version option').length === count, doc.artifact.versions.length + 1);

  // HTML runs in a sandboxed frame without same-origin and without network; its scripts and style attributes work.
  await emit({ type: 'artifact.reveal', id: fixture.ids.html });
  const frame = panel.locator('iframe.artifact-frame');
  await frame.waitFor();
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts allow-modals');
  const source = await frame.getAttribute('srcdoc');
  assert.match(source, /connect-src 'none'/);
  assert.doesNotMatch(await frame.getAttribute('sandbox'), /same-origin/);
  const inner = page.frameLocator('#artifact-panel iframe.artifact-frame');
  await inner.locator('body').waitFor();
  await page.waitForTimeout(300);
  await themeShots(page, shot('artifact-html'));
  // A comment on the page quotes the element last clicked in it; the frame reports it, the panel never posts into it.
  const picked = inner.locator('body :is(h1, h2, p, td, li)').first();
  const pickedText = (await picked.innerText()).trim();
  await picked.click();
  await page.waitForTimeout(150);
  await panel.locator('.artifact-actions .artifact-action').nth(1).click();
  await page.waitForFunction(text => document.querySelector('#artifact-panel .artifact-comment-slot')?.textContent.includes(text), pickedText.slice(0, 20));
  await panel.locator('.artifact-comment-slot button').last().click();

  // Data: a chart spec draws bars with the table under it.
  await emit({ type: 'artifact.reveal', id: fixture.ids.data });
  await panel.locator('svg.artifact-chart').waitFor();
  const spec = JSON.parse(fixture.shows[fixture.ids.data + '@latest'].content);
  assert.equal(await panel.locator('.artifact-chart-bar').count(), spec.labels.length * spec.series.length);
  assert.equal(await panel.locator('.artifact-table tbody tr').count(), spec.labels.length);
  await themeShots(page, shot('artifact-chart'));

  // Pictures load from the data the host read; the export offers the native format and PNG.
  await emit({ type: 'artifact.reveal', id: fixture.ids.image });
  await page.waitForFunction(() => document.querySelector('#artifact-panel .artifact-picture img')?.naturalWidth > 0);
  await panel.locator('.artifact-actions .artifact-action').nth(3).click();
  const menu = panel.locator('.artifact-menu');
  if (await menu.count()) { assert.equal(await menu.locator('[role="menuitem"]').count(), 2); await page.keyboard.press('Escape'); }

  // The project list: records and plain files, newest first, filters, and a row opens in the panel.
  await panel.locator('.artifact-actions .artifact-action').nth(7).click();
  const rows = panel.locator('.artifact-list-rows .af-list-row');
  await rows.first().waitFor();
  assert.equal(await rows.count(), Math.min(200, fixture.list.artifacts.length), 'One page of rows');
  if (fixture.list.artifacts.length > 200) assert.equal(await panel.locator('.artifact-list-more').count(), 1);
  assert.match(await panel.locator('.artifact-list-count').textContent(), new RegExp(String(fixture.list.total)));
  await themeShots(page, shot('artifact-list'));
  await panel.locator('.artifact-list-toolbar select').first().selectOption('data');
  await page.waitForFunction(() => [...document.querySelectorAll('#artifact-panel .artifact-list-rows .af-list-row')].every(row => row.querySelector('.artifact-type-mark')?.textContent === 'TB'));
  await panel.locator('.artifact-list-toolbar select').first().selectOption('');
  await panel.locator('.artifact-list-search').fill(doc.artifact.title);
  await page.waitForFunction(title => { const rows = document.querySelectorAll('#artifact-panel .artifact-list-rows .af-list-row'); return rows.length >= 1 && rows[0].textContent.includes(title); }, doc.artifact.title);
  await themeShots(page, shot('artifact-list-search'));
  await rows.first().click();
  await panel.locator('.artifact-markdown').waitFor();

  // Close and reopen from the chat's top row; a narrow window is covered by the panel.
  await panel.locator('.artifact-actions .artifact-action').last().click();
  assert.equal(await panel.isHidden(), true);
  assert.equal(await page.locator('.chat-shell.artifact-open').count(), 0);
  assert.equal(await page.locator('#conductor-panel-bar .artifact-toggle').count(), 1, 'The top row offers the panel toggle');
  await page.locator('#conductor-panel-bar .artifact-toggle').evaluate(node => node.click());
  await panel.locator('.artifact-markdown').waitFor();
  await page.setViewportSize({ width: 640, height: 820 });
  await settle();
  const cover = await panel.boundingBox();
  assert.ok(cover.x <= 1 && cover.width >= 630, 'A narrow window shows the panel over the chat');
  await themeShots(page, shot('artifact-narrow'));
  await page.setViewportSize({ width: 795, height: 900 });

  // The document library's artifact mode lists the same records and files; a row opens in its owner chat.
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await emit({ type: 'control.center.project', view: 'docs' });
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.locator('[data-experience-mode]').selectOption('artifacts');
  const answer = async op => {
    await page.waitForFunction(op => window.sentMessages.some(message => message.type === 'artifact.call' && message.op === op && !message.answered), op);
    const call = await page.evaluate(op => { const message = window.sentMessages.find(item => item.type === 'artifact.call' && item.op === op && !item.answered); message.answered = true; return message; }, op);
    return call;
  };
  const listCall = await answer('list');
  await emit({ type: 'artifact.reply', requestId: listCall.requestId, op: 'list', ok: true, data: fixture.list });
  const libraryRows = page.locator('.control-artifacts .artifact-list-rows .af-list-row');
  await libraryRows.first().waitFor();
  assert.equal(await page.locator('.control-docs .docs-pane').isHidden(), true, 'The list takes the whole tab');
  assert.equal(await libraryRows.count(), Math.min(200, fixture.list.artifacts.length));
  await themeShots(page, shot('artifact-library'));
  const owned = fixture.list.artifacts.findIndex(item => item.source?.ownerAgentId);
  await libraryRows.nth(owned).click();
  const revealCall = await answer('reveal');
  assert.equal(revealCall.args.id, fixture.list.artifacts[owned].id);
  assert.equal(revealCall.args.ownerAgentId, fixture.list.artifacts[owned].source.ownerAgentId, 'The owner chat shows it');
  await emit({ type: 'artifact.reply', requestId: revealCall.requestId, op: 'reveal', ok: true, data: { delivered: false } });
  assert.equal(await page.locator('.control-artifacts > .docs-status').isVisible(), true, 'A reveal with no chat says so');
  await page.locator('[data-experience-mode]').selectOption('documents');
  assert.equal(await page.locator('.control-docs .docs-pane').isVisible(), true);
}

module.exports = { checkArtifacts };
