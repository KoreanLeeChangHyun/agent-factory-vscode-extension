const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openControlView } = require('./control-view.cjs');

exports.checkDocumentArtifacts = async function (page) {
  const evidence = require('../support/artifact-output.cjs').artifactDirectory('docs-artifacts');
  const send = message => page.evaluate(item => window.dispatchEvent(new MessageEvent('message', {data:item})),message);
  const messages = type => page.evaluate(type=>window.sentMessages.filter(m=>m.type===type),type);
  await page.goto(new URL('/center?lang=ko',page.url()).href);
  await send({type:'control.center.project',view:'docs'});
  const paths=['docs/artifact/output/report.md','docs/artifact/media/image.png','docs/artifact/interactive/page.html',
    'docs/artifact/evidence/results.zip','docs/artifact/data/values.csv','docs/artifact/software/app.bin','docs/artifact/diagram/flow.archify.json'];
  const group={id:'docs/artifact',scope:'project',source:'project',base:'docs/artifact',entries:paths.map(path=>({source:'project',path,title:path.split('/').at(-1),files:[]}))};
  const request=(await messages('docs.list.request')).at(-1);
  await send({type:'docs.list',requestId:request.requestId,groups:[group]});
  const search=page.locator('.docs-toolbar input');
  await search.fill('report.md');
  await page.locator('.docs-row[data-path="docs/artifact/output/report.md"]').click();
  const pending=(await messages('docs.read.request')).at(-1);
  await page.screenshot({path:path.join(evidence,'reading-before-response.png')});
  for(let i=0;i<5;i++)await send({type:'control.center.project',view:'docs'});
  for(let i=0;i<5;i++)await send({type:'docs.changed'});
  assert.equal((await messages('docs.read.request')).length,1,'Screen updates must not restart an in-flight document read');
  assert.equal((await messages('docs.list.request')).length,2,'Watcher bursts share one pending list request');
  await send({...((await messages('docs.list.request')).at(-1)),type:'docs.list',groups:[group]});
  assert.equal((await messages('docs.list.request')).length,3,'Pending changes cause one follow-up list read');
  await send({...((await messages('docs.list.request')).at(-1)),type:'docs.list',groups:[group]});
  await send({...pending,type:'docs.read',text:'# Report\n\nLoaded successfully.'});
  assert.match(await page.locator('.docs-body').innerText(),/Loaded successfully/);
  await send({...((await messages('docs.read.request')).at(-1)),type:'docs.read',text:'# Report\n\nLoaded successfully.'});
  for(const path of paths.slice(1)) {
    await search.fill(path.split('/').at(-1));
    await page.locator(`.docs-row[data-path=${JSON.stringify(path)}]`).click();
    assert.equal((await messages('docs.open')).at(-1).path,path,'Non-Markdown artifacts open in their registered editor');
  }
  assert.equal((await messages('docs.read.request')).length,2,'Binary and other artifacts are never read as Markdown');
  assert.match(await page.locator('.docs-body').innerText(),/Loaded successfully/);
  // Watcher bursts during a slow read must not invalidate every response.
  await search.fill('report.md'); await page.locator('.docs-row[data-path="docs/artifact/output/report.md"]').click();
  const slow=(await messages('docs.read.request')).at(-1), count=(await messages('docs.read.request')).length;
  for(let i=0;i<5;i++)await send({type:'docs.changed'});
  assert.equal((await messages('docs.read.request')).length,count,'Coalesce watcher invalidations while a read is pending');
  await send({...slow,type:'docs.read',text:'# Report\n\nFirst response.'});
  assert.match(await page.locator('.docs-body').innerText(),/First response/);
  const latest=(await messages('docs.read.request')).at(-1);
  assert.equal((await messages('docs.read.request')).length,count+1);
  await send({...latest,type:'docs.read',error:'File removed'});
  assert.match(await page.locator('.docs-error').innerText(),/File removed/);
  await send({type:'control.center.project',view:'docs'});
  assert.equal((await messages('docs.read.request')).length,count+1,'An error waits for explicit retry');
  await page.locator('.docs-row[data-path="docs/artifact/output/report.md"]').click();
  await send({...((await messages('docs.read.request')).at(-1)),type:'docs.read',text:'# Report\n\nRecovered.'});
  await search.fill('');
  while(await page.locator('.docs-row[aria-expanded="false"]').count())await page.locator('.docs-row[aria-expanded="false"]').first().click();
  await page.screenshot({path:path.join(evidence,'artifacts-loaded.png')});
  const audit = {id:'docs-audit',scope:'project',source:'project',base:'@docs-audit',entries:[]};
  const reply = () => ({type:'docs.list',requestId:0,groups:[group,audit]});
  const respond = async () => send({...reply(),requestId:(await messages('docs.list.request')).at(-1).requestId});
  await respond();
  const auditRoot = page.locator('.docs-row[data-key="g:project:docs-audit"]');
  assert.equal(await auditRoot.locator('.docs-row-label').innerText(),'문서 점검 기록');
  assert.equal(await auditRoot.locator('.docs-count').innerText(),'0','The history entry is discoverable before the first check');
  audit.entries = [
    {source:'project',path:'@docs-audit/older.md',title:'완료',files:[],record:true,modified:1000},
    {source:'project',path:'@docs-audit/newer.md',title:'실패',files:[],record:true,modified:2000}
  ];
  await respond();
  if(await auditRoot.getAttribute('aria-expanded') === 'false') await auditRoot.click();
  const auditRows=page.locator('.docs-row[data-path^="@docs-audit/"]');
  assert.deepEqual(await auditRows.evaluateAll(rows=>rows.map(row=>row.dataset.path)),['@docs-audit/newer.md','@docs-audit/older.md']);
  await auditRows.first().click();
  const auditRead=(await messages('docs.read.request')).at(-1);
  await send({...auditRead,type:'docs.read',text:'# 문서 점검 기록\n\n실패 · main-a / run-a\n\n## 점검 결과\n\n[관련 문서](docs/example.md)'});
  assert.match(await page.locator('.docs-body').innerText(),/점검 결과/);
  assert.equal(await page.locator('.docs-path').innerText(),'문서 점검 기록');
  await page.getByRole('button',{name:'원문 열기',exact:true}).click();
  assert.equal((await messages('docs.open')).at(-1).path,'@docs-audit/newer.md');
  await page.locator('.docs-body a').click();
  assert.equal((await messages('docs.read.request')).at(-1).path,'docs/example.md','Relative report links start at the project root');
  await send({...((await messages('docs.read.request')).at(-1)),type:'docs.read',text:'# 관련 문서'});
  await auditRows.first().click();
  await send({...((await messages('docs.read.request')).at(-1)),type:'docs.read',text:'# 문서 점검 기록\n\n실패 · main-a / run-a\n\n## 점검 결과\n\n문서 링크 확인 중 오류가 발생했습니다.'});
  await page.screenshot({path:path.join(evidence,'audit-history.png')});
};

exports.checkDocumentTreeState = async function (page) {
  const send = message => page.evaluate(item => window.dispatchEvent(new MessageEvent('message', {data:item})),message);
  const groups = [
    {id:'plugin',scope:'global',source:'plugin',base:'skills',entries:[{source:'plugin',path:'skills/shared/agent/SKILL.md',title:'agent',files:['skills/shared/agent/references/guide.md']}]},
    {id:'codex',scope:'global',source:'codex',base:'',entries:[{source:'codex',path:'.system/imagegen/SKILL.md',title:'imagegen',files:[]}]},
    {id:'docs/skills',scope:'project',source:'project',base:'docs/skills',entries:[{source:'project',path:'docs/skills/example/SKILL.md',title:'example',files:[]}]}
  ];
  const row = key => page.locator(`.docs-row[data-key=${JSON.stringify(key)}]`);
  const load = async tree => {
    await page.goto(new URL('/center?lang=ko',page.url()).href);
    await send({type:'control.center.project',view:'docs'});
    if(tree)await send(tree);
    const request=await page.evaluate(()=>window.sentMessages.filter(m=>m.type==='docs.list.request').at(-1));
    await send({type:'docs.list',requestId:request.requestId,groups});
  };
  await load();
  await page.locator('.docs-scope[data-scope="global"]').click();
  const plugin='g:plugin:plugin', codex='g:codex:codex';
  // A package is a single document row, so the nested fold is the plain folder holding it.
  const packageRow=page.locator('.docs-row[aria-level="2"][aria-expanded]').first();
  const packageKey=await packageRow.getAttribute('data-key');
  await packageRow.focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await row(packageKey).getAttribute('aria-expanded'),'true');
  await row(codex).click();
  const tree=await page.evaluate(()=>window.sentMessages.filter(m=>m.type==='docs.tree.state').at(-1));
  assert.ok(tree.expanded.includes(packageKey)); assert.ok(tree.collapsed.includes(codex));
  await load(tree);
  assert.equal(await page.locator('.docs-scope[data-scope="global"]').getAttribute('aria-selected'),'true');
  assert.equal(await row(packageKey).getAttribute('aria-expanded'),'true');
  assert.equal(await row(codex).getAttribute('aria-expanded'),'false');
  assert.equal(await page.evaluate(()=>window.sentMessages.filter(m=>m.type==='docs.tree.state').length),0,'Restoration does not overwrite stored preferences');
  await row(plugin).click(); await row(plugin).click();
  assert.equal(await row(packageKey).getAttribute('aria-expanded'),'true','Parent folding keeps nested state');
  const search=page.locator('.docs-toolbar input'); await search.fill('imagegen'); await search.fill('');
  assert.equal(await row(codex).getAttribute('aria-expanded'),'false','Search keeps explicit folds');
  await send({type:'docs.changed'});
  const request=await page.evaluate(()=>window.sentMessages.filter(m=>m.type==='docs.list.request').at(-1));
  await send({type:'docs.list',requestId:request.requestId,groups});
  assert.equal(await row(packageKey).getAttribute('aria-expanded'),'true');
  assert.equal(await row(codex).getAttribute('aria-expanded'),'false');
  const evidence = require('../support/artifact-output.cjs').artifactDirectory('docs-tree-state');
  await page.screenshot({path:path.join(evidence,'docs-tree-restored.png')});
};

// Renders the Document viewer from a real document list, so the explorer tree, its resizable width, lesson dates and
// reloads are looked at with the Human's own Documents (Human feedback 2026-10-18: an explorer like the editor's).
// AF_REAL_DOCS names a JSON file with { groups, texts: { "<source>:<path>": text } } read by DocumentLibrary, and
// optionally metadata: { "<source>:<SKILL.md path>": metadata.yaml } and images: [{ path, data: "<data URI>" }].
exports.renderRealDocs = async function (page) {
  const file = process.env.AF_REAL_DOCS;
  if (!file) throw new Error('Set AF_REAL_DOCS to a JSON file with the document list groups and document texts');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = process.env.AF_BROWSER_EVIDENCE_DIR;
  if (!out) throw new Error('Set AF_BROWSER_EVIDENCE_DIR to the visual evidence directory');
  const send = message => page.evaluate(item => window.dispatchEvent(new MessageEvent('message', { data: item })), message);
  const last = type => page.evaluate(kind => window.sentMessages.filter(item => item.type === kind).at(-1), type);
  const answerList = async () => send({ type: 'docs.list', requestId: (await last('docs.list.request')).requestId, groups: data.groups });
  const answerRead = async (suffix = '', metadata) => {
    const request = await last('docs.read.request');
    await send({ type: 'docs.read', requestId: request.requestId, source: request.source, path: request.path, text: (data.texts[request.source + ':' + request.path] ?? '# ?') + suffix, metadata });
  };
  const row = key => page.locator(`.docs-row[data-key="${key}"]`);
  const scope = id => page.locator(`.docs-scope[data-scope="${id}"]`);
  const rootsOf = id => data.groups.filter(group => group.scope === id && group.entries.length && !(id === 'project' && group.id === 'docs')).length;
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await page.setViewportSize({ width: 883, height: 1019 });
  await openControlView(page, 'docs');
  await answerList();
  await page.evaluate(() => document.fonts.ready);
  const refresh = page.locator('.docs-toolbar').getByRole('button', { name: '새로고침', exact: true });
  await refresh.waitFor();
  const initialRefresh = await page.evaluate(() => window.sentMessages.length);
  await refresh.click();
  assert.deepEqual(await page.evaluate(count => window.sentMessages.slice(count).map(item => item.type), initialRefresh), ['docs.list.request']);
  await answerList();
  // Project is the first view: every docs/ top-level folder is a root; lessons hold only records and start folded.
  assert.equal(await scope('project').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.docs-root').count(), rootsOf('project'));
  // Files directly under docs/ are top-level rows beside the folders.
  for (const entry of data.groups.find(group => group.id === 'docs')?.entries || []) assert.equal(await row('project:' + entry.path).getAttribute('aria-level'), '1');
  assert.equal(await row('g:project:docs/lessons-learned').getAttribute('aria-expanded'), 'false');
  // System folders show in the user's language while the key and tooltip keep the real path.
  const lessons = row('g:project:docs/lessons-learned');
  assert.equal(await lessons.locator('.docs-row-label').innerText(), '교훈');
  assert.equal(await lessons.getAttribute('title'), 'docs/lessons-learned');
  assert.ok(await page.locator('.docs-recent-entry').count() > 0, 'the empty viewer lists recently changed project documents');
  await page.screenshot({ path: path.join(out, 'docs-project.png') });
  // Search by the real folder name or the shown name both keep the folder; opening a file inside still works by path.
  const search = page.locator('.docs-toolbar input');
  for (const word of ['artifact', '산출물']) {
    await search.fill(word);
    assert.ok(await row('g:project:docs/artifact').count() > 0, 'searching ' + word + ' finds the folder');
  }
  await search.fill('');
  // English keeps the real folder names.
  await page.goto(new URL('/center?lang=en', page.url()).href);
  await openControlView(page, 'docs');
  await answerList();
  assert.equal(await row('g:project:docs/lessons-learned').locator('.docs-row-label').innerText(), 'lessons-learned');
  await page.goto(new URL('/center?lang=ko', page.url()).href);
  await openControlView(page, 'docs');
  await answerList();

  // Lessons unfold to record folders whose files are newest first with a date.
  await row('g:project:docs/lessons-learned').click();
  await page.locator('.docs-row[data-key^="project:docs/lessons-learned/"][aria-level="2"]').first().click();
  await page.locator('.docs-row-date').first().waitFor({ timeout: 2000 });
  await page.screenshot({ path: path.join(out, 'docs-lessons.png') });

  // Global lists installed skills by where they come from; Codex includes OpenAI's .system skills.
  await scope('global').click();
  assert.equal(await scope('global').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.docs-root').count(), rootsOf('global'));
  assert.equal(await page.locator('.docs-home-title').innerText(), '최근 수정된 스킬');
  await page.screenshot({ path: path.join(out, 'docs-global.png') });
  // A package is one row: choosing it opens SKILL.md without unfolding a folder.
  assert.equal(await row('plugin:skills/agent/SKILL.md').getAttribute('aria-expanded'), null);
  await row('plugin:skills/agent/SKILL.md').click();
  await answerRead();
  assert.equal(await row('plugin:skills/agent/SKILL.md').getAttribute('aria-selected'), 'true');
  // The header shows the file name on one line with its actions; the full path is the tooltip.
  assert.equal(await page.locator('.docs-path').innerText(), 'SKILL.md');
  assert.equal(await page.locator('.docs-path').getAttribute('title'), 'Agent Factory 플러그인 · skills/agent/SKILL.md');
  if (data.groups.some(group => group.id === 'codex')) {
    await row('codex:.system').click();
    assert.ok(await page.locator('.docs-row[data-key^="codex:.system/"]').count() > 0, 'OpenAI system skills are listed');
  }
  await page.screenshot({ path: path.join(out, 'docs-global-open.png') });
  // The tab is kept with the other viewer state.
  assert.ok(await page.evaluate(() => JSON.stringify(window.saved).includes('"scope":"global"')));

  // The sash drags the explorer width and restores the default on a double click.
  const sash = page.locator('.docs-sash');
  const box = await sash.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 200);
  await page.mouse.down(); await page.mouse.move(box.x + 140, box.y + 200, { steps: 5 }); await page.mouse.up();
  const wide = await page.locator('.docs-list').evaluate(node => node.getBoundingClientRect().width);
  assert.ok(wide > 380 && wide < 440, 'the explorer follows the drag: ' + wide);
  await sash.dblclick();
  assert.equal(Math.round(await page.locator('.docs-pane').evaluate(node => node.getBoundingClientRect().width)), 280);

  // A file change reads the list and the open document again; the reader's scroll position stays.
  const view = page.locator('.docs-view');
  await view.evaluate(node => { node.scrollTop = Math.min(120, node.scrollHeight); });
  const scrolled = await view.evaluate(node => node.scrollTop);
  const before = await page.evaluate(() => window.sentMessages.length);
  await send({ type: 'docs.changed' });
  assert.deepEqual(await page.evaluate(count => window.sentMessages.slice(count).map(item => item.type), before), ['docs.list.request', 'docs.read.request']);
  await answerList(); await answerRead();
  assert.equal(await view.evaluate(node => node.scrollTop), scrolled, 'a reload keeps the scroll position');

  await search.fill('agent');
  const manualRefresh = await page.evaluate(() => window.sentMessages.length);
  await refresh.focus(); await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(count => window.sentMessages.slice(count).map(item => item.type), manualRefresh), ['docs.list.request', 'docs.read.request']);
  await answerList(); await answerRead('\n\n수동 새로고침 후 갱신된 본문입니다.\n');
  assert.ok((await page.locator('.docs-body').innerText()).includes('수동 새로고침 후 갱신된 본문입니다.'));
  assert.equal(await search.inputValue(), 'agent', 'manual refresh keeps the search');
  assert.equal(await scope('global').getAttribute('aria-selected'), 'true');
  assert.equal(await row('plugin:skills/agent/SKILL.md').getAttribute('aria-selected'), 'true');
  assert.equal(await view.evaluate(node => node.scrollTop), scrolled, 'manual refresh keeps the scroll position');
  await search.fill('');

  // Match the reported state: a scrolled document with several inline diagrams. Unrelated saves must not remove
  // its body, selection, expanded metadata or images, even while diagram replies are delayed.
  const diagramText = '\n\n[첫 그림](assets/flicker.architecture.json)\n\n[같은 그림](assets/flicker.architecture.json)\n\n[둘째 그림](assets/other.architecture.json)\n';
  const metadata = 'document-type: specification\n';
  const diagramPath = 'skills/agent/assets/flicker.architecture.json';
  const otherPath = 'skills/agent/assets/other.architecture.json';
  const diagram = title => ({ title, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 240"><text x="30" y="60" fill="#54d6f0">${title}</text></svg>`, styles: '' });
  const diagramRequest = path => page.evaluate(path => window.sentMessages.filter(item => item.type === 'docs.diagram.request' && item.path === path).at(-1), path);
  const answerDiagram = async (path, title) => send({ ...(await diagramRequest(path)), type: 'docs.diagram', diagram: diagram(title) });
  // Isolate viewer lifecycle from SVG styling: HTTP fixtures inherit a style-src policy in data images that
  // rejects the exporter's embedded stylesheet. This inert preview still loads a real SVG image in the browser.
  await page.evaluate(() => {
    window.docsSvg = window.AgentFactoryArchifySvg;
    window.AgentFactoryArchifySvg = message => ({ src: 'data:image/svg+xml,' + encodeURIComponent(message.svg), size: { width: 640, height: 240 } });
  });
  await refresh.click(); await answerList(); await answerRead(diagramText, metadata);
  await answerDiagram(diagramPath, '첫 그림'); await answerDiagram(otherPath, '둘째 그림');
  await page.locator(`.docs-diagram[data-path="${diagramPath}"] img`).first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.docs-diagram img')].every(image => image.complete && image.naturalWidth > 0));
  await page.evaluate(() => {
    window.docsBefore = document.querySelector('.docs-body');
    window.diagramBefore = [...document.querySelectorAll('.docs-diagram img')];
    window.metadataBefore = document.querySelector('.docs-metadata');
    const range = document.createRange(); range.selectNodeContents(document.querySelector('.docs-body h1'));
    getSelection().removeAllRanges(); getSelection().addRange(range);
    window.docsSelection = getSelection().toString();
    document.querySelector('.docs-diagram').scrollIntoView({ block: 'start' });
    window.docsScroll = document.querySelector('.docs-view').scrollTop;
    window.docsMutations = [];
    window.docsObserver = new MutationObserver(records => window.docsMutations.push(...records));
    window.docsObserver.observe(document.querySelector('.docs-view'), { childList: true, subtree: true });
  });
  // Several unchanged notifications exercise the flicker repeatedly rather than only checking the final image.
  for (let i = 0; i < 3; i++) {
    await send({ type: 'docs.changed' }); await answerList(); await answerRead(diagramText, metadata);
    assert.equal(await page.evaluate(() => document.querySelector('.docs-body') === window.docsBefore), true, 'unchanged text keeps the body node');
    await answerDiagram(diagramPath, '첫 그림'); await answerDiagram(otherPath, '둘째 그림');
  }
  assert.deepEqual(await page.evaluate(() => ({ mutations: window.docsMutations.length,
    imagesKept: window.diagramBefore.every((image, i) => image === document.querySelectorAll('.docs-diagram img')[i]),
    metadataKept: document.querySelector('.docs-metadata') === window.metadataBefore, selectionKept: getSelection().toString() === window.docsSelection,
    scrollKept: document.querySelector('.docs-view').scrollTop === window.docsScroll })),
  { mutations: 0, imagesKept: true, metadataKept: true, selectionKept: true, scrollKept: true });
  await page.screenshot({ path: path.join(out, 'docs-unchanged-diagrams.png') });

  // A diagram-only edit updates all copies of that diagram and leaves other previews and the body intact.
  const obsolete = await diagramRequest(diagramPath);
  await send({ type: 'docs.changed' }); await answerRead(diagramText, metadata);
  assert.equal(await page.evaluate(() => window.diagramBefore.every(image => image.isConnected)), true, 'old previews stay while replies are pending');
  await answerDiagram(diagramPath, '갱신된 그림'); await answerDiagram(otherPath, '둘째 그림');
  assert.deepEqual(await page.locator(`.docs-diagram[data-path="${diagramPath}"] figcaption`).allTextContents(), ['갱신된 그림', '갱신된 그림']);
  assert.equal(await page.evaluate(path => document.querySelector(`.docs-diagram[data-path="${path}"] img`) === window.diagramBefore.at(-1), otherPath), true);
  assert.equal(await page.evaluate(() => document.querySelector('.docs-body') === window.docsBefore), true);
  await send({ ...obsolete, type: 'docs.diagram', diagram: diagram('늦게 도착한 이전 응답') });
  assert.deepEqual(await page.locator(`.docs-diagram[data-path="${diagramPath}"] figcaption`).allTextContents(), ['갱신된 그림', '갱신된 그림'], 'stale replies cannot overwrite newer diagrams');

  // Deletion/errors remain visible and the same file can recover without reloading the document body.
  await send({ type: 'docs.changed' }); await answerRead(diagramText, metadata);
  await send({ ...(await diagramRequest(diagramPath)), type: 'docs.diagram', error: 'diagram missing' });
  assert.equal(await page.locator(`.docs-diagram[data-path="${diagramPath}"] .docs-error, .docs-diagram[data-path="${diagramPath}"] .docs-status`).count(), 2);
  await send({ type: 'docs.changed' }); await answerRead(diagramText, metadata);
  await answerDiagram(diagramPath, '복구된 그림');
  assert.deepEqual(await page.locator(`.docs-diagram[data-path="${diagramPath}"] figcaption`).allTextContents(), ['복구된 그림', '복구된 그림']);
  await send({ type: 'docs.changed' }); await answerRead(diagramText, 'document-type: updated\n');
  assert.match(await page.locator('.docs-metadata').innerText(), /document-type\s+updated/);
  assert.equal(await page.evaluate(() => document.querySelector('.docs-body') !== window.docsBefore), true, 'metadata changes are not lost');
  await page.evaluate(() => { window.docsObserver.disconnect(); window.AgentFactoryArchifySvg = window.docsSvg; });

  for (const viewport of [{ width: 465, height: 556 }, { width: 721, height: 402 }]) {
    await page.setViewportSize(viewport);
    const bounds = await refresh.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height, 'refresh fits the viewport');
    await page.screenshot({ path: path.join(out, `docs-refresh-${viewport.width}.png`) });
  }

  // A project skill package reads as one document: overview, metadata, reference tabs and linked artifacts drawn in
  // place (Human request 2026-10-29: one package directory is one document; files it shows live in docs/artifact/).
  await page.setViewportSize({ width: 883, height: 1019 });
  await scope('project').click();
  const skill = data.groups.find(group => group.id === 'docs/skills')?.entries.find(entry => entry.files.length > 1);
  if (skill) {
    const key = 'project:' + skill.path, dir = skill.path.replace(/SKILL\.md$/, '');
    assert.equal(await row(key).getAttribute('aria-expanded'), null, 'a package is a document row, not a folder');
    assert.equal(await page.locator(`.docs-row[data-path^="${dir}"]`).count(), 1, 'references are not separate explorer rows');
    await row(key).click();
    const image = (data.images || [])[0];
    const linked = image ? `\n\n![연결된 캡처](${path.posix.relative(dir, image.path)})\n\n[예시 데이터](${path.posix.relative(dir, 'docs/artifact/data/package-sample.csv')})\n` : '';
    await answerRead(linked, (data.metadata || {})[key]);
    const tabs = page.locator('.docs-package-tab');
    assert.equal(await tabs.count(), skill.files.length + 1);
    assert.equal(await tabs.first().getAttribute('aria-current'), 'page');
    assert.ok(await page.locator('.docs-metadata dt').count() > 1, 'front matter and metadata.yaml are listed as fields');
    if (image) {
      const answerAsset = async (file, reply) => send({ ...(await page.evaluate(file => window.sentMessages.filter(item => item.type === 'docs.read.request' && item.path === file).at(-1), file)), type: 'docs.read', ...reply });
      await answerAsset(image.path, { text: '', image: image.data });
      await answerAsset('docs/artifact/data/package-sample.csv', { text: 'name,value\n"a, b",1\nc,2\n' });
      await page.waitForFunction(() => [...document.querySelectorAll('.docs-asset img')].every(item => item.complete && item.naturalWidth > 0));
      assert.equal(await page.locator('.docs-asset img').count(), 1, 'a linked image is drawn in place of its link');
      assert.deepEqual(await page.locator('.docs-asset table tr').allInnerTexts(), ['name\tvalue', 'a, b\t1', 'c\t2']);
      await page.locator('.docs-asset').last().scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(out, 'docs-skill-artifacts.png') });
      await page.locator('.docs-view').evaluate(node => { node.scrollTop = 0; });
    }
    await page.screenshot({ path: path.join(out, 'docs-skill-package.png') });
    await tabs.nth(1).click();
    const reference = await last('docs.read.request');
    assert.equal(reference.path, [...skill.files].sort((a, b) => a.localeCompare(b))[0]);
    await answerRead();
    assert.equal(await page.locator('.docs-package-tab').nth(1).getAttribute('aria-current'), 'page');
    assert.equal(await row(key).getAttribute('aria-selected'), 'true', 'the package row stays selected for its references');
    await page.screenshot({ path: path.join(out, 'docs-skill-reference.png') });
  }

  await page.locator('.docs-actions button', { hasText: '닫기' }).click();
  assert.ok(await page.locator('.docs-recent-entry').count() > 0, 'closing a document returns to the recent list');
  console.log('Rendered the real Document viewer to ' + out);
};
