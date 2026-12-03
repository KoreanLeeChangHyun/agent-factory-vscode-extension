const { artifactDirectory } = require('../support/artifact-output.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('../../scripts/playwright-module.cjs').loadPlaywright().playwright;

/**
 * The Archify editor with the real pinned renderer: the official interactive viewer under the editor's CSP,
 * its camera/selection/reading-depth/guide/finder/export controls, per-diagram view state across close/reopen and
 * save refresh, VS Code theme following, keyboard boundaries, and findings kept over the last drawn diagram.
 */
async function main() {
  const { fixture, waitFor } = await import('../support/archify-editor-fixture.mjs');
  const { importTypeScript } = await import('../support/import-typescript.mjs');
  const { ArchifyClient } = await importTypeScript('src/infrastructure/agent-factory/projects/archify-client.ts');
  const root = path.resolve('.');
  const client = new ArchifyClient(async () => ({ script: path.resolve('../plugin/scripts/archify.py'), python: 'python3', environment: process.env }));
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'archify-editor-browser-'));
  // AF_BROWSER_EVIDENCE_DIR may name a run directory; otherwise captures are bundled under docs/artifact/evidence.
  const evidence = artifactDirectory('archify-editor', process.env.AF_BROWSER_EVIDENCE_DIR);
  await fs.mkdir(evidence, { recursive: true });
  const memento = new Map();
  let browser, host, bodyClass = 'vscode-light';
  const server = http.createServer(async (request, response) => {
    try {
      if (request.url.split('#')[0] === '/') {
        response.setHeader('Content-Type', 'text/html');
        // VS Code puts its theme classes on the webview body; the CSP stays the one the host wrote.
        const page = host.panel.webview.html.replace(/<body\b([^>]*)>/, (_match, attributes) => `<body${attributes} class="${bodyClass}">`);
        // The status page mirrors VS Code's theme variables through an external stylesheet under the unchanged CSP.
        response.end(page.includes('id="status"') ? page.replace('</head>', '<link rel="stylesheet" href="/theme.css"></head>') : page);
        return;
      }
      if (request.url === '/docs') {
        // The control center's Document viewer alone, as the control-center page mounts it.
        response.setHeader('Content-Type', 'text/html');
        response.end(`<!doctype html><html><head><link rel="stylesheet" href="/static/css/base/theme.css"><link rel="stylesheet" href="/static/css/control/docs.css">
          <link rel="stylesheet" href="/theme.css"><style>body{margin:0}#root{height:440px}#root>.docs-toolbar{display:none}</style></head>
          <body class="vscode-light"><div id="root" class="control-docs"></div>
          <script src="/static/vendor/markdown-it.min.js"></script><script src="/static/js/localization.js"></script><script src="/static/js/loading-state.js"></script><script src="/static/js/archify-svg.js"></script><script src="/static/js/control/docs/docs.js"></script>
          <script>window.sent = []; const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, 'ko', ...args);
          const docs = AgentFactoryControlDocs({ container: document.getElementById('root'), vscode: { postMessage: message => window.sent.push(message) }, t, language: 'ko',
            saved: { current: { source: 'project', path: 'docs/skills/sample/SKILL.md' } }, persist: () => {} });
          window.addEventListener('message', event => docs.receive(event.data)); docs.setVisible(true);</script></body></html>`);
        return;
      }
      if (request.url === '/theme.css') {
        response.setHeader('Content-Type', 'text/css'); response.end('body{--vscode-font-family:sans-serif;--vscode-font-size:14px;--vscode-focusBorder:#007acc;--vscode-errorForeground:#f14c4c}body.vscode-light{--vscode-editor-background:#f5f5f5;--vscode-editor-foreground:#202020;--vscode-descriptionForeground:#666;--vscode-panel-border:#888;--vscode-button-secondaryBackground:#ddd;--vscode-button-secondaryForeground:#222}body.vscode-dark{--vscode-editor-background:#1e1e1e;--vscode-editor-foreground:#ddd;--vscode-descriptionForeground:#aaa;--vscode-panel-border:#555;--vscode-button-secondaryBackground:#444;--vscode-button-secondaryForeground:#eee}'); return;
      }
      const file = path.resolve(root, '.' + decodeURIComponent(request.url));
      if (!file.startsWith(path.join(root, 'static') + path.sep)) { response.writeHead(404).end(); return; }
      response.setHeader('Content-Type', (file.endsWith('.css') ? 'text/css' : 'text/javascript') + '; charset=utf-8');
      response.end(await fs.readFile(file));
    } catch { response.writeHead(404).end(); }
  });
  const errors = [], requests = [], violations = [], results = [];
  let page, navigation = Promise.resolve();
  const url = () => `http://127.0.0.1:${server.address().port}/`;

  /** One editor panel: a fixture sharing the workspace Memento, whose html changes navigate the page like a webview. */
  async function open(file, read) {
    page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (/Content Security Policy/i.test(message.text())) violations.push(message.text()); });
    page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:')) requests.push(request.url()); });
    await page.exposeFunction('archifyHostPost', message => {
      if (message?.data?.base64) message = { ...message, data: new Uint8Array(Buffer.from(message.data.base64, 'base64')) };
      host.send(message);
    });
    await page.addInitScript(() => {
      window.acquireVsCodeApi = () => ({ postMessage: message => {
        if (message.data instanceof Uint8Array) {
          let binary = ''; for (const byte of message.data) binary += String.fromCharCode(byte);
          message = { ...message, data: { base64: btoa(binary) } };
        }
        window.archifyHostPost(message);
      } });
    });
    const current = page;
    host = fixture(client, { cspSource: "'self'", memento, resource: value => '/' + path.relative(root, value.fsPath).split(path.sep).join('/'),
      themeKind: bodyClass === 'vscode-light' ? 1 : 2,
      onHtml: () => { navigation = navigation.then(() => current.isClosed() ? undefined : current.goto(url()).catch(() => {})); },
      postMessage: async message => { await navigation; if (!current.isClosed()) await current.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message).catch(() => {}); } });
    const document = { uri: host.uri(file), getText: read };
    await host.provider.resolveCustomTextEditor(document, host.panel);
    await viewer();
    return document;
  }
  async function viewer() {
    await waitFor(() => host.htmls.at(-1)?.includes('agent-factory-archify') || host.htmls.at(-1)?.includes('data-erd-viewer'));
    await navigation;
    if (host.htmls.at(-1)?.includes('data-erd-viewer')) {
      await page.waitForFunction(() => document.querySelector('#diagram')?.naturalWidth > 0);
      return;
    }
    await page.waitForFunction(() => window.Archify?.view && document.querySelector('.diagram-container svg [data-node-id]'), null, { timeout: 30000 });
    // The bridge reports changes only after its restore pass; wait until it has run.
    await page.waitForFunction(() => document.querySelector('.diagram-container svg')?.clientWidth > 0);
    await page.waitForTimeout(400);
  }
  const camera = () => page.evaluate(() => window.Archify.view.state());
  const stored = key => memento.get('agentFactory.archify.viewStates')?.[key]?.state;
  async function close() { host.dispose(); await page.close(); }

  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true });
    const files = {};
    for (const type of ['architecture', 'sequence', 'erd']) {
      const name = type === 'architecture' ? 'local-path.architecture' : type === 'sequence' ? 'render-flow.sequence' : 'user-order.erd';
      const original = await fs.readFile(path.resolve(`../docs/artifact/diagram/${name.replace('.', '__v1.')}.json`), 'utf8');
      const directory = path.join(temporary, 'docs/artifact/diagram');
      await fs.mkdir(directory, { recursive: true });
      files[type] = { file: path.join(directory, `${name}.json`), text: original, original };
      await fs.writeFile(files[type].file, original);
    }

    // 0. Document viewer: the linked diagram stays a still preview; choosing it asks the host to open the file,
    // which VS Code opens in this custom editor (default priority for the Archify suffixes).
    page = await browser.newPage({ viewport: { width: 1100, height: 520 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url() + 'docs');
    await page.waitForFunction(() => window.sent.some(message => message.type === 'docs.read.request'));
    const read = await page.evaluate(() => window.sent.find(message => message.type === 'docs.read.request'));
    const filler = Array.from({ length: 30 }, (_, index) => `문단 ${index + 1}.`).join('\n\n');
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { type: 'docs.read', requestId: read.requestId, source: read.source, path: read.path,
      text: `# 예시 문서\n\n[로컬 도표 경로](../../artifact/diagram/local-path.architecture.json)\n\n${filler}` });
    await page.waitForFunction(() => window.sent.some(message => message.type === 'docs.diagram.request'));
    const asked = await page.evaluate(() => window.sent.find(message => message.type === 'docs.diagram.request'));
    assert.equal(asked.path, 'docs/artifact/diagram/local-path.architecture.json');
    const { DocumentLibrary } = await importTypeScript('src/infrastructure/vscode/windows/document-library.ts');
    const library = new DocumentLibrary(async () => undefined, () => []);
    const preview = await client.preview(await library.diagram(temporary, asked.source, asked.path));
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { type: 'docs.diagram', requestId: asked.requestId, source: asked.source, path: asked.path, diagram: preview });
    const entry = page.locator('.docs-diagram-open');
    await entry.waitFor();
    assert.equal(await entry.getAttribute('title'), '대화형 Archify 뷰어로 열기');
    assert.ok(await page.locator('.docs-diagram-open img').evaluate(image => image.naturalWidth > 0));
    // Wheel over the still preview belongs to the document: the document scrolls, and nothing zooms.
    const scrollTop = () => page.evaluate(() => {
      let element = document.querySelector('.docs-diagram');
      while (element && element.scrollHeight <= element.clientHeight) element = element.parentElement;
      return element ? element.scrollTop : -1;
    });
    const box0 = await entry.boundingBox();
    assert.equal(await scrollTop(), 0);
    await page.mouse.move(box0.x + box0.width / 2, box0.y + Math.min(40, box0.height / 2));
    await page.mouse.wheel(0, 240);
    await page.waitForFunction(() => { let element = document.querySelector('.docs-diagram'); while (element && element.scrollHeight <= element.clientHeight) element = element.parentElement; return element && element.scrollTop > 0; });
    await page.evaluate(() => { let element = document.querySelector('.docs-diagram'); while (element && element.scrollHeight <= element.clientHeight) element = element.parentElement; element.scrollTop = 0; });
    await page.screenshot({ path: path.join(evidence, 'document-preview-entry.png') });
    // Keyboard choice (focus + Enter) and pointer choice both ask for the same file.
    await entry.focus(); await page.keyboard.press('Enter');
    await entry.click();
    const opens = await page.evaluate(() => window.sent.filter(message => message.type === 'docs.open'));
    assert.deepEqual(opens, [{ type: 'docs.open', source: 'project', path: asked.path }, { type: 'docs.open', source: 'project', path: asked.path }]);
    // Saving only the shared JSON refreshes the preview even when the linking Markdown stays unchanged.
    const edited = JSON.parse(files.architecture.original);
    edited.meta.title = '공유 원본 수정 반영';
    await fs.writeFile(files.architecture.file, JSON.stringify(edited));
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { type: 'docs.changed' });
    const reread = await page.evaluate(() => window.sent.filter(message => message.type === 'docs.read.request').at(-1));
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { ...reread,
      type: 'docs.read', text: `# 예시 문서\n\n[로컬 도표 경로](../../artifact/diagram/local-path.architecture.json)\n\n${filler}` });
    await page.waitForFunction(() => window.sent.filter(message => message.type === 'docs.diagram.request').length === 2);
    const refreshed = await page.evaluate(() => window.sent.filter(message => message.type === 'docs.diagram.request').at(-1));
    assert.equal(refreshed.path, asked.path);
    const refreshedPreview = await client.preview(await library.diagram(temporary, refreshed.source, refreshed.path));
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { ...refreshed, type: 'docs.diagram', diagram: refreshedPreview });
    await page.waitForFunction(() => document.querySelector('.docs-diagram figcaption')?.textContent === '공유 원본 수정 반영');
    assert.equal(await page.locator('.docs-diagram img').getAttribute('alt'), edited.meta.title);
    assert.ok(await page.locator('.docs-diagram img').evaluate(image => image.naturalWidth > 0));
    await page.screenshot({ path: path.join(evidence, 'document-preview-updated.png') });
    await fs.writeFile(files.architecture.file, files.architecture.original);
    // The same Document link path supports ERD and opens the registered independent viewer.
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { ...reread, type: 'docs.read',
      text: '# ERD 문서\n\n[사용자·주문 ERD](../../artifact/diagram/user-order.erd.json)' });
    await page.waitForFunction(() => window.sent.some(m => m.type === 'docs.diagram.request' && m.path.endsWith('.erd.json')));
    const erdRequest = await page.evaluate(() => window.sent.filter(m => m.type === 'docs.diagram.request' && m.path.endsWith('.erd.json')).at(-1));
    assert.equal(erdRequest.path, 'docs/artifact/diagram/user-order.erd.json');
    const erdPreview = await client.preview(await library.diagram(temporary, 'project', erdRequest.path));
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { ...erdRequest, type: 'docs.diagram', diagram: erdPreview });
    await page.locator('.docs-diagram-open img').waitFor();
    await page.waitForFunction(() => document.querySelector('.docs-diagram img')?.naturalWidth > 0);
    await page.locator('.docs-diagram-open').click();
    assert.equal(await page.evaluate(() => window.sent.filter(m => m.type === 'docs.open').at(-1).path), erdRequest.path);
    await page.screenshot({ path: path.join(evidence, 'erd-document-preview.png') });
    const savedErd = JSON.parse(files.erd.original); savedErd.meta.title = '문서에 반영된 ERD';
    await fs.writeFile(files.erd.file, JSON.stringify(savedErd));
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { type: 'docs.changed' });
    const erdReread = await page.evaluate(() => window.sent.filter(m => m.type === 'docs.read.request').at(-1));
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { ...erdReread, type: 'docs.read',
      text: '# ERD 문서\n\n[사용자·주문 ERD](../../artifact/diagram/user-order.erd.json)' });
    const erdReload = await page.evaluate(() => window.sent.filter(m => m.type === 'docs.diagram.request' && m.path.endsWith('.erd.json')).at(-1));
    assert.notEqual(erdReload.requestId, erdRequest.requestId);
    await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { ...erdReload, type: 'docs.diagram',
      diagram: await client.preview(await library.diagram(temporary, 'project', erdReload.path)) });
    await page.waitForFunction(() => document.querySelector('.docs-diagram img')?.alt === '문서에 반영된 ERD');
    await fs.writeFile(files.erd.file, files.erd.original);
    await page.close();

    // The ERD editor renders without the official Archify HTML: same source and export boundary.
    const erdSource = files.erd;
    const erdDocument = await open(erdSource.file, () => erdSource.text);
    const erdAlt = () => page.locator('#diagram').getAttribute('alt');
    assert.equal(await erdAlt(), '사용자·주문 ERD');
    const svgText = await page.evaluate(() => new TextDecoder().decode(Uint8Array.from(atob(document.getElementById('diagram').src.split(',')[1]), c => c.charCodeAt(0))));
    for (const text of ['user_id', 'quantity', 'PK,FK', '0..*', '1..*']) assert.ok(svgText.includes(text), text);
    const transform0 = await page.locator('#diagram').evaluate(image => image.style.transform);
    await page.locator('#zoom-in').click();
    assert.notEqual(await page.locator('#diagram').evaluate(image => image.style.transform), transform0);
    await page.locator('#viewport').focus();await page.keyboard.press('0');
    const erdBox = await page.locator('#viewport').boundingBox();
    await page.mouse.move(erdBox.x + 30, erdBox.y + 30); await page.mouse.down(); await page.mouse.move(erdBox.x + 100, erdBox.y + 80);await page.mouse.up();
    assert.notEqual(await page.locator('#diagram').evaluate(image => image.style.transform), transform0);
    await page.locator('#fit').click();
    await page.locator('#export-svg').click(); await waitFor(() => host.writes.length === 1);
    assert.equal(path.dirname(host.writes[0][0].fsPath), path.join(temporary, 'docs/artifact/media'));
    assert.match(Buffer.from(host.writes[0][1]).toString('utf8'), /user_id/);
    await page.locator('#source').click();await waitFor(() => host.commands.length === 1);
    assert.equal(String(host.commands[0][1]), String(erdDocument.uri));
    await page.screenshot({ path: path.join(evidence, 'erd-viewer-light.png') });
    await page.evaluate(() => { document.body.className = 'vscode-dark'; });
    await page.waitForFunction(() => atob(document.getElementById('diagram').src.split(',')[1]).includes('data-theme="dark"'));
    await page.screenshot({ path: path.join(evidence, 'erd-viewer-dark.png') });
    await page.setViewportSize({width:465,height:556});
    assert.ok(await page.locator('#export-svg').isVisible());
    await page.screenshot({ path: path.join(evidence, 'erd-viewer-narrow.png') });
    const erdChanged=JSON.parse(erdSource.text);erdChanged.meta.title='저장 후 갱신된 ERD';
    erdSource.text=JSON.stringify(erdChanged);await fs.writeFile(erdSource.file,erdSource.text);host.save(erdDocument);
    await page.waitForFunction(() => document.getElementById('diagram').alt === '저장 후 갱신된 ERD');
    // A failed save keeps the drawn ERD, dimmed under its findings, and the next good save clears them.
    const erdPages=host.htmls.length;
    erdChanged.relationships[0].to='missing';erdSource.text=JSON.stringify(erdChanged);host.save(erdDocument);
    await page.locator('#problems:not([hidden])').waitFor();assert.match(await page.locator('#problems').innerText(),/Unknown entity/);
    assert.equal(host.htmls.length,erdPages);assert.ok(await page.evaluate(() => document.body.classList.contains('af-stale') && document.getElementById('diagram').naturalWidth > 0));
    await page.screenshot({ path: path.join(evidence, 'erd-error-kept.png') });
    erdSource.text=erdSource.original;host.save(erdDocument);
    await page.waitForFunction(() => document.getElementById('problems').hidden && !document.body.classList.contains('af-stale'));
    await close();
    results.push({erd:true,documentPreview:true,sourceLink:true,zoom:true,pan:true,svgExport:true,theme:true,narrow:true,saveRefresh:true,invalidRelationship:true,errorRecovery:true});

    // 1. Architecture: the official viewer runs in the editor under the nonce CSP, with Agent Factory actions.
    const arch = files.architecture;
    let document = await open(arch.file, () => arch.text);
    const html = host.panel.webview.html;
    assert.match(html, /script-src 'nonce-[^']+'/); assert.match(html, /connect-src 'none'/); assert.doesNotMatch(html, /'unsafe-eval'/);
    assert.equal((html.match(/<script nonce=/g) || []).length, 4, 'findings and bridge plus the two official scripts');
    for (const selector of ['#btn-theme', '#btn-preset', '#btn-present', '#btn-export', '[data-view="in"]', '[data-view="out"]', '[data-view="reset"]',
      '#btn-route-probe', '#btn-overview-map', '#btn-semantic-lens', '#btn-node-finder', '#agent-factory-source', '#agent-factory-refresh']) {
      assert.equal(await page.locator(selector).count(), 1, selector);
    }
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'VS Code light theme seeds the viewer');
    await page.screenshot({ path: path.join(evidence, 'architecture-viewer-light.png') });

    // Zoom buttons, keyboard zoom and reading depth (MAP/READ/FULL follow the camera scale).
    await page.locator('[data-view="in"]').click();
    assert.equal((await camera()).scale, 1.25);
    assert.equal(await page.locator('.diagram-container').getAttribute('data-detail-level'), 'read');
    await page.locator('.diagram-container').focus().catch(() => {});
    await page.keyboard.press('Shift+Equal'); await page.keyboard.press('Shift+Equal');
    assert.equal((await camera()).scale, 1.75);
    assert.equal(await page.locator('.diagram-container').getAttribute('data-detail-level'), 'full');
    await page.keyboard.press('Minus');
    assert.equal((await camera()).scale, 1.5);
    // Modified keys belong to VS Code: the viewer neither zooms nor prevents their default.
    const modified = await page.evaluate(() => {
      const event = new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return { prevented: event.defaultPrevented, scale: window.Archify.view.state().scale };
    });
    assert.deepEqual(modified, { prevented: false, scale: 1.5 });
    // Pan by dragging an empty part of the zoomed canvas.
    const before = await camera();
    const box = await page.locator('.diagram-container').boundingBox();
    const start = await page.evaluate(() => {
      const container = document.querySelector('.diagram-container').getBoundingClientRect();
      for (let y = container.top + 30; y < container.bottom - 30; y += 15) for (let x = container.left + 30; x < container.right - 30; x += 15) {
        const target = document.elementFromPoint(x, y);
        if (target && target.closest('.diagram-container') && !target.closest('[data-node-id], [data-relationship-hit-key], .diagram-nav, .focus-chip, .overview-map, .route-probe, .semantic-lens, .node-finder, .diagram-guide')) return { x, y };
      }
      return null;
    });
    assert.ok(start && box, 'an empty canvas point to drag');
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(start.x - 120, start.y - 60, { steps: 6 }); await page.mouse.up();
    const panned = await camera();
    assert.ok(Math.abs(panned.x - before.x) > 20 || Math.abs(panned.y - before.y) > 20, 'drag pans the camera');
    assert.equal(panned.mode, 'manual');
    await page.screenshot({ path: path.join(evidence, 'architecture-zoomed-panned.png') });

    // Node selection and relationship exploration (passport, downstream reach), through the viewer's own controls.
    await page.locator('.diagram-container svg [data-node-id="renderer"]').first().click();
    await page.waitForFunction(() => location.hash.includes('focus=renderer'));
    assert.equal(await page.locator('#focus-chip').isVisible(), true);
    const downstream = page.locator('#btn-reach-downstream');
    if (await downstream.isVisible()) {
      await downstream.click();
      await page.waitForFunction(() => /reach=downstream/.test(location.hash) || window.Archify.focus.reachability());
    }
    const reach = await page.evaluate(() => window.Archify.focus.reachability());
    await page.screenshot({ path: path.join(evidence, 'architecture-node-selected.png') });
    // Relationship lens from the passport's relation list.
    const relations = page.locator('#btn-focus-relations');
    let relationListed = false;
    if (await relations.isVisible()) { await relations.click(); relationListed = await page.locator('#relationship-lens-list').isVisible(); }

    // Guide (?) and finder (/) open as dialogs and close with Escape; finder typing is not taken as shortcuts.
    await page.keyboard.press('Escape').catch(() => {});
    const guideButton = await page.locator('#btn-diagram-guide').isVisible();
    await page.evaluate(() => window.Archify.guide.toggle());
    const guideOpen = await page.evaluate(() => window.Archify.guide.isOpen());
    await page.screenshot({ path: path.join(evidence, 'architecture-guide.png') });
    await page.evaluate(() => window.Archify.guide.close({ restoreFocus: false }));
    await page.keyboard.press('Slash');
    await page.locator('#node-finder').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'INPUT');
    const scaleBeforeTyping = (await camera()).scale;
    await page.keyboard.type('t-0');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'typing T in the finder does not toggle the theme');
    assert.equal((await camera()).scale, scaleBeforeTyping, 'typing - or 0 in the finder does not zoom');
    await page.screenshot({ path: path.join(evidence, 'architecture-finder.png') });
    await page.keyboard.press('Escape');

    // Map (M), lens (L), route probe (R), presentation stage (F) and style (S) through the viewer's own shortcuts.
    await page.locator('#agent-factory-status').evaluate(element => element.closest('.toolbar').querySelector('#btn-theme').blur());
    const toggled = {};
    await page.keyboard.press('m'); toggled.map = await page.evaluate(() => window.Archify.radar.isOpen());
    await page.screenshot({ path: path.join(evidence, 'architecture-map.png') });
    await page.keyboard.press('Escape');
    await page.keyboard.press('l'); toggled.lens = await page.evaluate(() => window.Archify.semanticLens.isOpen());
    await page.keyboard.press('Escape');
    await page.keyboard.press('r'); toggled.route = await page.evaluate(() => Boolean(window.Archify.routeProbe.active()));
    await page.screenshot({ path: path.join(evidence, 'architecture-route.png') });
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.keyboard.press('f'); toggled.stage = await page.evaluate(() => window.Archify.presentation.active());
    await page.keyboard.press('f');
    const preset = await page.evaluate(() => document.documentElement.dataset.preset);
    await page.keyboard.press('s'); toggled.style = await page.evaluate(previous => document.documentElement.dataset.preset !== previous, preset);
    await page.keyboard.press('Escape');
    assert.deepEqual(toggled, { map: true, lens: true, route: true, stage: true, style: true });

    // Export: the viewer's SVG download defaults to media, keeping it out of the originals directory.
    await page.locator('#btn-export').click();
    await page.locator('#export-menu [data-format="svg"]').click();
    await waitFor(() => host.writes.length === 1);
    const [target, bytes] = host.writes[0];
    assert.equal(path.dirname(target.fsPath), path.join(temporary, 'docs/artifact/media'));
    assert.match(path.basename(target.fsPath), /\.svg$/);
    assert.match(Buffer.from(bytes).toString('utf8').slice(0, 400), /<svg|<\?xml/);
    await page.locator('#btn-export').click();
    await page.locator('#export-menu [data-format="png"]').click();
    await waitFor(() => host.writes.length === 2);
    assert.deepEqual([...host.writes[1][1].slice(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'PNG export bytes');
    await page.keyboard.press('Escape');

    // Escape also cleared the focus; select the node again, then choose a manual camera and wait for the bridge
    // to store both for this file.
    if (!(await page.evaluate(() => location.hash)).includes('focus=renderer')) {
      await page.locator('.diagram-container svg [data-node-id="renderer"]').first().click();
      await page.waitForFunction(() => location.hash.includes('focus=renderer'));
    }
    await page.evaluate(() => window.Archify.view.centerAt(500, 200, { scale: 2, instant: true }));
    const key = document.uri.toString();
    await waitFor(() => stored(key)?.camera.scale === 2 && stored(key)?.hash.includes('focus=renderer'));
    const savedArchitecture = stored(key);
    const viewBeforeClose = await page.evaluate(() => window.Archify.view.logicalViewport());

    // VS Code theme switch: the viewer follows, the camera and selection stay.
    bodyClass = 'vscode-dark';
    await page.evaluate(() => { document.body.className = 'vscode-dark'; });
    host.theme();
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.equal((await camera()).scale, 2);
    await page.screenshot({ path: path.join(evidence, 'architecture-viewer-dark.png') });
    await close();

    // 2. Sequence: a different diagram keeps its own state (starts unzoomed), then stores its own.
    const seq = files.sequence;
    const sequenceDocument = await open(seq.file, () => seq.text);
    assert.equal((await camera()).scale, 1, 'another diagram does not inherit the architecture camera');
    assert.equal(await page.evaluate(() => location.hash), '');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await page.locator('[data-view="in"]').click();
    await waitFor(() => stored(sequenceDocument.uri.toString())?.camera.scale === 1.25);
    await page.screenshot({ path: path.join(evidence, 'sequence-viewer-dark.png') });
    await close();
    assert.deepEqual(stored(key), savedArchitecture, 'the sequence panel did not touch the architecture state');

    // 3. Reopen architecture: selection fragment and camera come back.
    document = await open(arch.file, () => arch.text);
    await page.waitForFunction(() => location.hash.includes('focus=renderer'));
    await page.waitForFunction(() => window.Archify.view.state().scale === 2);
    const reopened = await page.evaluate(() => window.Archify.view.logicalViewport());
    for (const field of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(reopened[field] - viewBeforeClose[field]) < 2, `reopened ${field}`);
    assert.equal(await page.locator('#focus-chip').isVisible(), true);
    await page.screenshot({ path: path.join(evidence, 'architecture-reopened.png') });

    // Reopen in a narrower panel: the same diagram point stays centred at the same zoom.
    await page.setViewportSize({ width: 1000, height: 760 });
    // The viewer keeps the camera inside the diagram for the new size; what it shows now is what a save must keep.
    await page.waitForTimeout(400);
    const centreOf = () => page.evaluate(() => { const v = window.Archify.view.logicalViewport(); return { x: v.x + v.width / 2, y: v.y + v.height / 2 }; });
    const shown = await centreOf();
    await waitFor(() => Math.abs(stored(key).camera.cx - shown.x) < 1 && Math.abs(stored(key).camera.cy - shown.y) < 1);
    // 4. Save refresh keeps state: change the JSON, save, and the reloaded viewer restores camera and selection.
    const updated = JSON.parse(arch.text); updated.meta.title = '저장 후 갱신된 도표'; arch.text = JSON.stringify(updated);
    await fs.writeFile(arch.file, arch.text);
    const before4 = host.htmls.length;
    host.save(document);
    await waitFor(() => host.htmls.length > before4);
    await viewer();
    assert.match(await page.content(), /저장 후 갱신된 도표/);
    await page.waitForFunction(() => window.Archify.view.state().scale === 2 && location.hash.includes('focus=renderer'));
    const centre = await centreOf();
    assert.ok(Math.abs(centre.x - shown.x) < 2 && Math.abs(centre.y - shown.y) < 2, `restored centre ${JSON.stringify(centre)} vs ${JSON.stringify(shown)}`);
    await page.screenshot({ path: path.join(evidence, 'architecture-after-save.png') });

    // Refresh button and source button from inside the viewer.
    const before5 = host.htmls.length;
    await page.locator('#agent-factory-refresh').click();
    await waitFor(() => host.htmls.length > before5);
    await viewer();
    // Source and refresh are outside the diagram but must not dismiss the selection or reset the camera.
    await page.waitForFunction(() => window.Archify.view.state().scale === 2 && location.hash.includes('focus=renderer'));
    await page.locator('#agent-factory-source').click(); await waitFor(() => host.commands.length === 1);
    assert.equal((await camera()).scale, 2); assert.match(await page.evaluate(() => location.hash), /focus=renderer/);
    assert.deepEqual(host.commands[0].slice(0, 3).map(String), ['vscode.openWith', String(document.uri), 'default']);

    // 5. A failed save keeps the viewer, dimmed under the official findings in a Korean-locale diagram, each linked to
    // its JSON line; a syntax error does the same; fixing the JSON brings the viewer back with its state.
    const pages5 = host.htmls.length;
    const wide = JSON.parse(arch.original); wide.meta.locale = 'ko'; wide.components[0].label = '아주 긴 라벨이 들어간 구성 요소 이름 예시';
    arch.text = JSON.stringify(wide, null, 2); await fs.writeFile(arch.file, arch.text); host.save(document);
    await page.locator('#agent-factory-problems').waitFor();
    assert.match(await page.locator('#agent-factory-problems').innerText(), /is wider than component/);
    assert.doesNotMatch(await page.locator('#agent-factory-problems').innerText(), /internal\/unclassified|structured diagnostic/);
    assert.equal(host.htmls.length, pages5); assert.ok(await page.evaluate(() => document.body.classList.contains('agent-factory-stale')));
    assert.match(host.problems.get(String(document.uri))[0].message, /is wider than component/);
    await page.screenshot({ path: path.join(evidence, 'architecture-error-kept.png') });
    await page.locator('#agent-factory-problems .af-problems-line').first().click(); await waitFor(() => host.commands.length === 2);
    const labelLine = arch.text.split('\n').findIndex(line => line.includes('아주 긴 라벨'));
    assert.equal(host.commands[1][3].selection.start.line, labelLine);
    assert.equal((await camera()).scale, 2); assert.match(await page.evaluate(() => location.hash), /focus=renderer/);
    arch.text = '{'; await fs.writeFile(arch.file, arch.text); host.save(document);
    await page.waitForFunction(() => /JSON 문법/.test(document.getElementById('agent-factory-problems').innerText));
    assert.equal(host.htmls.length, pages5);
    await page.screenshot({ path: path.join(evidence, 'architecture-error.png') });
    arch.text = arch.original; await fs.writeFile(arch.file, arch.text); host.save(document);
    await viewer();
    await page.waitForFunction(() => window.Archify.view.state().scale === 2 && location.hash.includes('focus=renderer'));
    await close();

    assert.deepEqual(errors, []); assert.deepEqual(requests, []); assert.deepEqual(violations, []);
    assert.equal((await fs.readdir(path.join(temporary, 'docs/artifact/diagram'))).length, 3, 'no files besides the three JSON sources');
    results.push({ viewer: 'official Archify 3.0.1', zoomButtons: true, keyboardZoom: true, readingDepth: ['read', 'full'], pan: true,
      nodeSelection: true, reachability: reach ? reach.direction : null, relationList: relationListed, guide: { button: guideButton, opened: guideOpen },
      finder: true, map: true, lens: true, routeProbe: true, presentationStage: true, styleCycle: true, export: ['svg', 'png'], theme: ['light', 'dark'], perDiagramState: true, reopenRestore: true, saveRefreshRestore: true,
      errorKeptWithFindings: true, sourceButton: true, modifiedKeysPassThrough: true, sharedDiagramPath: asked.path, documentSaveRefresh: true });
    await fs.writeFile(path.join(evidence, 'checks.json'), JSON.stringify({ results, errors, externalRequests: requests, cspViolations: violations,
      environment: 'Chromium with VS Code lifecycle fixture and real pinned official renderer (not a VS Code host)' }, null, 2) + '\n');
    console.log('Archify interactive viewer: controls, export, per-diagram state, save refresh, theme and error checks passed.');
  } finally {
    host?.dispose(); client.dispose(); await browser?.close(); await new Promise(resolve => server.close(resolve));
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
