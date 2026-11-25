// Tab loading screen: every Agent Factory editor tab shows a centred loading animation from the moment it opens
// (the host's first document) until its screen has drawn its first data, then removes it. Covers the host's first
// document, the chat, the settings home, each control center screen, a screen switch, error notices, the 8 s slow
// notice (with time counted from the tab's first screen), reduced motion and the Variables page.
//
//   node tests/browser/tab-loading.cjs [--evidence <dir>]
//
// The pages are the real templates with the host's real injection (src/infrastructure/vscode/webview-loading.ts);
// acquireVsCodeApi and host messages are simulated: this is a browser model, not a VS Code host.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { runInNewContext } = require('node:vm');
const { chromium } = require('../../scripts/playwright-module.cjs').loadPlaywright().playwright;
const i18n = require('../../static/js/localization.js');

const root = path.join(__dirname, '..', '..');
const option = name => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : undefined; };
const evidence = option('--evidence') && path.resolve(option('--evidence'));
const NONCE = 'tab-loading';
const TEXT = { language: 'ko', loading: i18n.format('page.loading', 'ko'), slow: i18n.format('page.loadingSlow', 'ko') };
// VS Code puts its theme variables on the webview's <html> style; CSP never blocks that.
const THEME = { '--vscode-font-family': 'sans-serif', '--vscode-font-size': '13px', '--vscode-foreground': '#cccccc',
  '--vscode-descriptionForeground': '#9d9d9d', '--vscode-editor-background': '#1f1f1f', '--vscode-progressBar-background': '#0078d4',
  '--vscode-editorWidget-background': '#202020', '--vscode-panel-border': '#2b2b2b', '--vscode-input-background': '#313131' };

async function loadingModule() {
  const { createTypeScriptBuilder } = await import('../support/import-typescript.mjs');
  const bundle = await createTypeScriptBuilder({ format: 'cjs', external: ['vscode'] })('src/infrastructure/vscode/webview-loading.ts');
  const clock = { offset: 0 };
  const ShiftedDate = class extends Date {};
  ShiftedDate.now = () => Date.now() - clock.offset;
  const module = { exports: {} };
  const vscode = { env: { language: 'ko' }, window: { createWebviewPanel: () => ({ webview: {} }) } };
  runInNewContext(bundle, { module, exports: module.exports, Buffer, console, process, URL, Date: ShiftedDate,
    require: name => name === 'vscode' ? vscode : require(name) });
  return { ...module.exports, clock };
}

function fill(html, values) {
  for (const [key, value] of Object.entries(values)) html = html.replaceAll('{{' + key + '}}', value);
  return html;
}

function server(loading) {
  const read = name => fs.readFileSync(path.join(root, 'templates', name), 'utf8');
  const common = { hostLanguage: 'ko', cspSource: "'self'", nonce: NONCE, styleUri: '/static/css/chat.css', localizationScriptUri: '/static/js/localization.js',
    chatModuleBaseUri: '/static/js', chatStyleBaseUri: '/static/css', scriptUri: '/static/js/chat.js', markdownScriptUri: '/static/vendor/markdown-it.min.js',
    syntaxScriptUri: '/static/vendor/syntax-highlighter.js', ansiScriptUri: '/static/js/ansi-renderer.js', executionReferencesScriptUri: '/static/js/execution-references.js',
    conductorArtUri: '/static/images/role-conductor.svg', performerArtUri: '/static/images/role-soloist.svg', initialRole: 'conductor' };
  return http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    // The tab opened `age` ms ago: its first screen was the host's document, so the page continues that count.
    const tab = () => { loading.clock.offset = Number(url.searchParams.get('age') || 0); const panel = loading.createLoadingWebviewPanel('t', 't', 1); loading.clock.offset = 0; return panel.webview; };
    const page = html => { response.setHeader('Content-Type', 'text/html'); response.end(html); };
    if (url.pathname === '/stage1') return page(loading.loadingDocument(NONCE, TEXT));
    if (url.pathname === '/chat') {
      const settings = url.searchParams.get('settings') === '1';
      return page(loading.withPageLoader(fill(read('chat.html'), { ...common, settingsHome: String(settings), controlView: settings ? 'home' : '',
        homeContent: settings ? read('control-home.html') : '' }), NONCE, tab(), TEXT));
    }
    if (url.pathname === '/center') {
      return page(loading.withPageLoader(fill(read('control-center.html'), { ...common, controlView: url.searchParams.get('view'), homeContent: read('control-home.html') }), NONCE, tab(), TEXT));
    }
    if (url.pathname === '/secrets') {
      return page(loading.withPageLoader(fill(read('secret-manager.html'), { ...common, styleUri: '/static/css/secret-manager.css',
        sealScriptUri: '/static/js/seal-for-host.js', focusScriptUri: '/static/js/focus-modality.js', scriptUri: '/static/js/secret-manager.js' }), NONCE, tab(), TEXT));
    }
    const target = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!target.startsWith(path.join(root, 'static') + path.sep) || !fs.existsSync(target)) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript');
    response.end(fs.readFileSync(target));
  });
}

async function open(context, base, pathName) {
  const page = await context.newPage();
  const errors = [], csp = [];
  page.on("pageerror", error => errors.push(error.message + " " + (error.stack || "").split("\n").slice(1, 3).join(" | ")));
  page.on('console', message => { if (/Content Security Policy/i.test(message.text())) csp.push(message.text()); });
  await page.addInitScript(theme => {
    window.sentMessages = [];
    window.acquireVsCodeApi = () => ({ getState: () => undefined, setState() {}, postMessage(message) { window.sentMessages.push(structuredClone(message)); } });
    // Init scripts run before <html> exists; VS Code's variables are on it from the first paint.
    const apply = () => { for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value); };
    if (document.documentElement) apply();
    else new MutationObserver((_, observer) => { if (document.documentElement) { observer.disconnect(); apply(); } }).observe(document, { childList: true });
    document.addEventListener('DOMContentLoaded', () => document.body.classList.add('vscode-dark'));
  }, THEME);
  await page.goto(base + pathName);
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  return { page, errors, csp, emit };
}

/** What the person sees of the loading screen: shown, centred, covering the page, with which label. */
function loaderState(page) {
  return page.evaluate(() => {
    const loader = document.getElementById('af-page-loader');
    if (!loader) return { present: false };
    const box = loader.getBoundingClientRect(), dot = loader.querySelector('.af-page-loader-dot').getBoundingClientRect();
    const visible = element => getComputedStyle(element).visibility === 'visible' && getComputedStyle(element).display !== 'none' && element.getClientRects().length > 0;
    const top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return {
      present: true, shown: !loader.hidden && visible(loader), covers: Boolean(top && loader.contains(top)) || top === loader,
      full: box.width === innerWidth && box.height === innerHeight,
      // Layout positions, not the breathing scale of the moment: the dot and the label must not move between stages.
      dot: { x: loader.querySelector('.af-page-loader-dot').offsetLeft, y: loader.querySelector('.af-page-loader-dot').offsetTop,
        label: [...loader.querySelector('.af-page-loader-text').getClientRects()].map(rect => [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',')).join() },
      centred: Math.abs((dot.y + dot.height / 2) - innerHeight / 2) <= 2,
      label: visible(loader.querySelector('.af-page-loader-label')) ? loader.querySelector('.af-page-loader-label').textContent : undefined,
      slow: visible(loader.querySelector('.af-page-loader-slow')) ? loader.querySelector('.af-page-loader-slow').textContent : undefined,
      animation: getComputedStyle(loader.querySelector('.af-page-loader-dot')).animationName,
      busy: loader.getAttribute('aria-busy'), role: loader.getAttribute('role'),
      rootHidden: document.documentElement.style.visibility === 'hidden'
    };
  });
}

/** Computed styles and boxes of the loader parts, to explain a shift between the first document and the page. */
function loaderStyles(page) {
  return page.evaluate(() => {
    const out = {};
    for (const element of [document.documentElement, document.getElementById('af-page-loader'), ...document.querySelectorAll('#af-page-loader *')]) {
      const name = element.id || element.className || element.tagName, style = getComputedStyle(element), box = element.getBoundingClientRect();
      for (const property of style) out[name + ' ' + property] = style.getPropertyValue(property);
      out[name + ' box'] = [box.x, box.y, box.width, box.height].map(Math.round).join(',');
    }
    return out;
  });
}
const styleDifferences = (a, b) => Object.keys(a).filter(key => a[key] !== b[key] && !/scrollbar|color-scheme|animation|^HTML (?!font)/.test(key)).map(key => [key, a[key], b[key]]);

function assertLoading(state, what) {
  assert.ok(state.present && state.shown, what + ': loading screen shown');
  assert.ok(state.covers && state.full, what + ': it covers the whole tab, never a blank page');
  assert.ok(state.centred, what + ': centred');
  assert.equal(state.label, TEXT.loading, what + ': label');
  assert.equal(state.role, 'status');
  assert.equal(state.busy, 'true');
}

async function shot(page, name) {
  if (!evidence) return;
  fs.mkdirSync(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, name), animations: 'allow' });
}

async function hiddenAfter(page, what) {
  const state = await loaderState(page);
  assert.ok(state.present && !state.shown, what + ': loading screen removed after the first data');
  assert.equal(state.rootHidden, false, what + ': the page itself is shown');
  return state;
}

const CENTER_FIRST_DATA = {
  flow: { type: 'project.tasks', entries: [], team: { status: 'ok', workers: [] } },
  dashboard: { type: 'usage.report', requestId: 1, runs: [] },
  docs: { type: 'docs.list', requestId: 1, groups: [] },
  notes: { type: 'notes.list.result', scope: 'project', notes: [] }
};

async function main() {
  const loading = await loadingModule();
  const httpServer = server(loading);
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + httpServer.address().port;
  const browser = await chromium.launch({ headless: true });
  const results = [];
  const record = (name, extra = {}) => { results.push({ check: name, passed: true, ...extra }); };
  try {
    const context = await browser.newContext({ viewport: { width: 900, height: 640 } });

    // 1. The host's first document: centred dot and label, no script, slow notice at 8 s.
    const first = await open(context, base, '/stage1');
    const firstState = await loaderState(first.page);
    assertLoading(firstState, 'host first document');
    assert.equal(firstState.animation, 'af-page-loader-breathe');
    assert.equal(firstState.slow, undefined, 'no slow notice yet');
    await shot(first.page, 'tab-loading-first-screen-ko-v1.png');
    record('host first document');

    // 2. The conductor chat continues the same screen at the same place until host.initialize is drawn.
    const chat = await open(context, base, '/chat');
    const chatState = await loaderState(chat.page);
    assertLoading(chatState, 'chat before host.initialize');
    assert.deepEqual(chatState.dot, firstState.dot, 'the real page draws the dot exactly where the first document did: '
      + JSON.stringify(styleDifferences(await loaderStyles(first.page), await loaderStyles(chat.page))));
    assert.equal(await chat.page.locator('#boot-loader').count(), 0, 'the former 2px bar is gone');
    await chat.page.waitForFunction(() => document.readyState === 'complete');
    assertLoading(await loaderState(chat.page), 'chat after window load, still without data');
    await chat.emit({ type: 'conductor.state', enabled: false });
    assertLoading(await loaderState(chat.page), 'chat after an unrelated message');
    await shot(chat.page, 'tab-loading-chat-ko-v1.png');
    await chat.emit({ type: 'host.initialize', panelId: 'p1', title: '지휘자', role: 'main', botsEnabled: true, runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
    await hiddenAfter(chat.page, 'chat');
    assert.ok(await chat.page.locator('#timeline').isVisible(), 'the conversation is shown');
    assert.ok(await chat.page.locator('#prompt').isVisible(), 'the composer is shown');
    await shot(chat.page, 'tab-loading-chat-ready-ko-v1.png');
    assert.deepEqual(chat.errors, []); assert.deepEqual(chat.csp, [], 'the loader style and script pass the page CSP');
    record('chat');

    // 3. A host error before the first data shows the chat's own error notice instead.
    const failing = await open(context, base, '/chat');
    assertLoading(await loaderState(failing.page), 'failing chat');
    await failing.emit({ type: 'host.notice', level: 'error', text: '런타임에 연결하지 못했습니다.' });
    await hiddenAfter(failing.page, 'chat error');
    assert.match(await failing.page.locator('#timeline').innerText(), /런타임에 연결하지 못했습니다/);
    assert.deepEqual(failing.errors, []);
    record('chat error notice');

    // 4. The settings home (chat.html in settings mode).
    const settings = await open(context, base, '/chat?settings=1');
    assertLoading(await loaderState(settings.page), 'settings');
    await settings.emit({ type: 'host.initialize', panelId: 's1', title: '설정', role: 'main', runtimeAvailable: false, capabilities: { submit: {}, send: {} } });
    await hiddenAfter(settings.page, 'settings');
    assert.deepEqual(settings.errors, []); assert.deepEqual(settings.csp, []);
    record('settings home');

    // 5. Each control center screen keeps the loading screen until its own first data.
    for (const [view, message] of Object.entries(CENTER_FIRST_DATA)) {
      const center = await open(context, base, '/center?view=' + view);
      await center.page.waitForFunction(() => window.sentMessages.some(message => message.type === 'client.ready'));
      const state = await loaderState(center.page);
      assertLoading(state, 'control center ' + view);
      assert.deepEqual(state.dot, firstState.dot, view + ': same place as the first document');
      // Data meant for another screen does not end this screen's loading.
      const other = Object.entries(CENTER_FIRST_DATA).find(([key]) => key !== view)[1];
      if (!(view === 'flow' && other.type === 'project.tasks')) await center.emit(other);
      assertLoading(await loaderState(center.page), view + ' after another screen\'s data');
      if (view === 'dashboard') await shot(center.page, 'tab-loading-control-dashboard-ko-v1.png');
      await center.emit(message);
      await hiddenAfter(center.page, 'control center ' + view);
      assert.deepEqual(center.errors, [], view); assert.deepEqual(center.csp, [], view);
      record('control center ' + view);
      await center.page.close();
    }
    // A screen without host data (connections) shows its content as soon as it is set up.
    const connections = await open(context, base, '/center?view=connections');
    await connections.page.waitForFunction(() => window.sentMessages.some(message => message.type === 'client.ready'));
    await hiddenAfter(connections.page, 'connections');
    record('control center connections');

    // 6. Switching to a screen without data shows the loading screen again; a drawn screen does not.
    const switching = await open(context, base, '/center?view=flow');
    await switching.page.waitForFunction(() => window.sentMessages.some(message => message.type === 'client.ready'));
    await switching.emit(CENTER_FIRST_DATA.flow);
    await hiddenAfter(switching.page, 'flow before switch');
    await switching.emit({ type: 'control.center.project', view: 'dashboard', projectRoot: '/projects/A' });
    assertLoading(await loaderState(switching.page), 'switched to the dashboard without data');
    await switching.emit(CENTER_FIRST_DATA.dashboard);
    await hiddenAfter(switching.page, 'dashboard after its data');
    await switching.emit({ type: 'control.center.project', view: 'flow', projectRoot: '/projects/A' });
    await hiddenAfter(switching.page, 'back to the drawn flow screen');
    assert.deepEqual(switching.errors, []);
    record('screen switch');

    // 7. A host error notice on the control center ends the loading screen so the screen's own notice shows.
    const centerError = await open(context, base, '/center?view=flow');
    await centerError.page.waitForFunction(() => window.sentMessages.some(message => message.type === 'client.ready'));
    await centerError.emit({ type: 'host.notice', text: '작업 기록을 읽지 못했습니다.' });
    await hiddenAfter(centerError.page, 'control center error');
    record('control center error notice');

    // 8. The Variables page (prompt shortcuts and secure keys): it waits for both lists, so both tab counts are drawn.
    const secrets = await open(context, base, '/secrets');
    assertLoading(await loaderState(secrets.page), 'variables');
    await secrets.emit({ type: 'secret.entries', entries: [] });
    assertLoading(await loaderState(secrets.page), 'variables before its shortcut list');
    await secrets.emit({ type: 'promptShortcuts.result', shortcuts: [] });
    await hiddenAfter(secrets.page, 'variables');
    assert.deepEqual(secrets.errors, []); assert.deepEqual(secrets.csp, []);
    record('variables');

    // 9. The slow notice counts from the tab's first screen: a tab opened 7.7 s ago turns slow within a second,
    // keeps the animation and never returns to a blank page.
    for (const pathName of ['/chat?age=7700', '/center?view=dashboard&age=7700']) {
      const late = await open(context, base, pathName);
      await late.page.waitForFunction(() => document.getElementById('af-page-loader')?.dataset.slow === 'true', null, { timeout: 2000 });
      const state = await loaderState(late.page);
      assert.ok(state.shown && state.covers, pathName + ': still shown');
      assert.equal(state.label, undefined); assert.equal(state.slow, TEXT.slow, pathName + ': slow notice');
      assert.equal(state.animation, 'af-page-loader-breathe', pathName + ': animation kept');
      if (pathName.startsWith('/center')) await shot(late.page, 'tab-loading-slow-ko-v1.png');
      record('slow notice ' + pathName);
      await late.page.close();
    }
    // The host's first document turns slow on its own after 8 s.
    await first.page.waitForTimeout(Math.max(0, 8300 - await first.page.evaluate(() => performance.now())));
    const firstSlow = await loaderState(first.page);
    assert.equal(firstSlow.slow, TEXT.slow, 'first document slow notice at 8 s');
    assert.equal(firstSlow.label, undefined);
    assert.equal(firstSlow.animation, 'af-page-loader-breathe');
    record('host first document slow notice');
    await context.close();

    // 10. Reduced motion: the same shape without movement, in both stages.
    const still = await browser.newContext({ viewport: { width: 900, height: 640 }, reducedMotion: 'reduce' });
    for (const pathName of ['/stage1', '/center?view=flow', '/chat']) {
      const page = await open(still, base, pathName);
      const state = await loaderState(page.page);
      assertLoading(state, 'reduced motion ' + pathName);
      assert.equal(state.animation, 'none', pathName + ': no animation');
      if (pathName === '/stage1') await shot(page.page, 'tab-loading-reduced-motion-ko-v1.png');
    }
    record('reduced motion');
    await still.close();
    console.log(JSON.stringify({ passed: results.length, results }));
  } finally {
    await browser.close();
    httpServer.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
