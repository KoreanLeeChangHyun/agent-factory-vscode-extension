// Shared loading states across the chat, its settings and the control center performer view:
// skeleton first paint, partial content, release after completion, kept content while refreshing,
// partial failure, reduced motion and hidden-view pausing, in dark/light themes and a narrow panel.
//
//   node tests/browser/loading-states.cjs [--evidence <dir>] [--payload <dir>] [--replay before|after] [--status-flow before|after] [--status-modes]
//
// --payload replays project.tasks(.preview).json captured from the real host refresh; --replay posts them at the
// measured host times (before: one full post at 12265 ms; after: preview at 2353 ms, full at 5865 ms; medians of
// three alternating runs on 2026-10-20). acquireVsCodeApi is simulated: this is a browser model, not a VS Code host.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('../../scripts/playwright-module.cjs').loadPlaywright().playwright;

const root = path.join(__dirname, '..', '..');
const option = name => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : undefined; };
const evidence = option('--evidence') && path.resolve(option('--evidence'));
const payloadDir = option('--payload') && path.resolve(option('--payload'));
const replay = option('--replay');
const HOST_TIMES = { before: { full: 12265 }, after: { preview: 2353, full: 5865 } };
const THEMES = {
  dark: ':root{--vscode-font-family:sans-serif;--vscode-font-size:13px;--vscode-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-editor-background:#1f1f1f;--vscode-editorWidget-background:#202020;--vscode-panel-border:#2b2b2b;--vscode-focusBorder:#0078d4;--vscode-progressBar-background:#0078d4;--vscode-input-background:#313131;--vscode-textLink-foreground:#4daafc}',
  light: ':root{--vscode-font-family:sans-serif;--vscode-font-size:13px;--vscode-foreground:#3b3b3b;--vscode-descriptionForeground:#717171;--vscode-editor-background:#ffffff;--vscode-editorWidget-background:#f8f8f8;--vscode-panel-border:#e5e5e5;--vscode-focusBorder:#005fb8;--vscode-progressBar-background:#005fb8;--vscode-input-background:#ffffff;--vscode-textLink-foreground:#005fb8}'
};

function server() {
  return http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/' || url.pathname === '/center') {
      let html = fs.readFileSync(path.join(root, 'templates', url.pathname === '/' ? 'chat.html' : 'control-center.html'), 'utf8');
      for (const [key, value] of Object.entries({ hostLanguage: 'ko', cspSource: "'self'", nonce: 'loading-states', styleUri: '/static/css/chat.css',
        localizationScriptUri: '/static/js/localization.js', chatModuleBaseUri: '/static/js', chatStyleBaseUri: '/static/css', scriptUri: '/static/js/chat.js',
        markdownScriptUri: '/static/vendor/markdown-it.min.js', syntaxScriptUri: '/static/vendor/syntax-highlighter.js', ansiScriptUri: '/static/js/ansi-renderer.js',
        executionReferencesScriptUri: '/static/js/execution-references.js', conductorArtUri: '/static/images/role-conductor.svg', performerArtUri: '/static/images/role-soloist.svg' }))
        html = html.replaceAll('{{' + key + '}}', value);
      response.setHeader('Content-Type', 'text/html');
      response.end(html.replace('</head>', `<link rel="stylesheet" href="/theme.css?mode=${url.searchParams.get('theme') || 'dark'}"></head>`));
      return;
    }
    if (url.pathname === '/theme.css') { response.setHeader('Content-Type', 'text/css'); response.end(THEMES[url.searchParams.get('mode')] || THEMES.dark); return; }
    const target = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!target.startsWith(path.join(root, 'static') + path.sep) || !fs.existsSync(target)) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript');
    response.end(fs.readFileSync(target));
  });
}

// A small synthetic state when no captured payload is given.
function syntheticPayloads() {
  const domains = { revision: 1, domains: [{ id: 'docs', name: '문서 관리' }, { id: 'ui', name: '확장 UI' }] };
  const worker = (agentId, domainId) => ({ agentId, role: 'work', workProfile: 'work', provider: 'codex', model: 'gpt-6-luna',
    domain: { domainId, name: domainId }, availability: 'idle', currentTasks: [], queuedTasks: [],
    latestRun: { agentId, runId: 'run-' + agentId, status: 'completed', updatedAt: '2026-10-20T01:00:00Z', workflowId: 'wf', taskId: 't1' } });
  return {
    preview: { type: 'project.tasks.preview', domains, pending: ['tasks', 'team'] },
    full: { type: 'project.tasks', domains, entries: [{ id: 'wf', title: '로딩 개선', tasks: [{ id: 't1', title: '스켈레톤', domain: 'ui', runs: [] }] }],
      team: { status: 'ok', workers: [worker('work-a', 'docs'), worker('work-b', 'ui')] } }
  };
}

const loadingNodes = scope => document.querySelectorAll(`${scope} :is(.af-skeleton, .af-loading, [data-af-refreshing], [data-af-refresh-bar])`).length + document.querySelectorAll('[data-af-refresh-bar]').length;

async function open(browser, pathName, theme, width) {
  const page = await browser.newPage({ viewport: { width, height: 760 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(themeClass => {
    window.saved = { timeline: [] };
    window.sentMessages = [];
    window.acquireVsCodeApi = () => ({ getState: () => window.saved, setState: value => { window.saved = value; }, postMessage(message) { window.sentMessages.push(structuredClone(message)); } });
    document.addEventListener('DOMContentLoaded', () => { document.body.classList.add(themeClass); });
  }, theme === 'light' ? 'vscode-light' : 'vscode-dark');
  await page.goto(page.context()._serverUrl + pathName + `?lang=ko&theme=${theme}`);
  return { page, errors };
}

async function shot(page, name, selector) {
  if (!evidence) return;
  fs.mkdirSync(evidence, { recursive: true });
  const target = selector ? page.locator(selector).first() : page;
  await target.screenshot({ path: path.join(evidence, name + '.png'), animations: 'allow' });
}

async function performers(browser, theme, width, payloads, results) {
  const tag = `performers-${theme}-${width}`;
  const { page, errors } = await open(browser, '/center', theme, width);
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  // First paint: tabs, search and filters are usable while the list is a labelled skeleton.
  await page.waitForSelector('#domain-center .af-skeleton[aria-label="도메인 상태를 불러오는 중입니다."]');
  await page.locator('#domain-search').fill('검색');
  assert.equal(await page.locator('#domain-search').inputValue(), '검색', 'search is usable before data');
  await page.locator('#domain-search').fill('');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#domain-center .af-skeleton-bar')).animationName), 'af-loading-shimmer');
  await shot(page, `${tag}-1-skeleton`, 'body');
  await emit(payloads.preview);
  assert.ok(await page.locator('#domain-center .domain-row').count() > 0, 'domain names arrive first');
  assert.ok(await page.locator('#domain-center .domain-line-skeleton, #domain-center .domain-summary-skeleton').count() > 0);
  assert.doesNotMatch(await page.locator('#domain-center').innerText(), /미고용|등록된 도메인이 없습니다/);
  await shot(page, `${tag}-2-preview`, 'body');
  // Animation evidence: successive frames of the same region while it is still loading.
  if (evidence && theme === 'dark' && width === 795) for (let frame = 0; frame < 8; frame++) {
    await page.locator('#domain-center').screenshot({ path: path.join(evidence, `${tag}-frame-${frame}.png`), animations: 'allow' });
    await page.waitForTimeout(150);
  }
  await emit(payloads.full);
  assert.equal(await page.evaluate(loadingNodes, '#domain-center'), 0, 'every loading state is released');
  assert.equal(await page.locator('#domain-center [aria-busy="true"]').count(), 0);
  await shot(page, `${tag}-3-complete`, 'body');
  // A failed refresh keeps the shown state and says so.
  await emit({ type: 'project.tasks', entries: [], error: 'runtime timeout' });
  assert.match(await page.locator('#domain-center').innerText(), /최근 갱신 실패 — 마지막 상태를 표시합니다/);
  assert.ok(await page.locator('#domain-center .domain-row').count() > 0, 'rows stay after a failed refresh');
  assert.deepEqual(errors, []);
  results.push({ screen: 'performers', theme, width, passed: true });
  await page.close();
}

async function partialTeamFailure(browser, payloads, results) {
  const { page, errors } = await open(browser, '/center', 'dark', 795);
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  await page.waitForSelector('#domain-center .af-skeleton');
  await emit(payloads.preview);
  await emit({ ...payloads.full, team: { status: 'error', error: 'team-roster timed out' } });
  assert.match(await page.locator('#domain-center').innerText(), /수행자 기록을 읽지 못했습니다/);
  assert.ok(await page.locator('#domain-center .domain-row').count() > 0, 'domains stay usable when performer records fail');
  await page.locator('#domain-search').fill('a');
  assert.equal(await page.evaluate(loadingNodes, '#domain-center'), 0);
  assert.deepEqual(errors, []);
  await shot(page, 'performers-team-error', 'body');
  results.push({ screen: 'performers partial failure', passed: true });
  await page.close();
}

async function chat(browser, theme, width, results) {
  const tag = `chat-${theme}-${width}`;
  const { page, errors } = await open(browser, '/', theme, width);
  const emit = message => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), message);
  await emit({ type: 'host.initialize', botsEnabled: true, runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
  await emit({ type: 'run.state', running: false });
  // Sessions: first open is a skeleton; a reopen keeps the list and only marks it refreshing.
  await emit({ type: 'sessions.open' });
  assert.equal(await page.locator('#session-list .af-skeleton').count(), 1);
  await shot(page, `${tag}-sessions-1-skeleton`, 'body');
  const sessions = Array.from({ length: 14 }, (_, index) => ({ agentId: 'main-session-' + String(index + 1).padStart(2, '0') }));
  await emit({ type: 'sessions.list', sessions });
  assert.equal(await page.locator('#session-list .session-item').count(), 14);
  // The list's scrolling box (the list or an ancestor) keeps its position through the refresh.
  const scroller = () => page.locator('#session-list').evaluate(list => {
    for (let node = list; node; node = node.parentElement) if (node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'visible') return node.id || node.className;
    return '';
  });
  const box = await scroller();
  const scrollOf = () => page.locator('#session-list').evaluate(list => {
    for (let node = list; node; node = node.parentElement) if (node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'visible') return node.scrollTop;
    return 0;
  });
  await page.locator('#session-list').evaluate(list => {
    for (let node = list; node; node = node.parentElement) if (node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'visible') { node.scrollTop = 120; return; }
  });
  const scrolled = await scrollOf();
  await emit({ type: 'sessions.open' });
  assert.equal(await page.locator('#session-list .session-item').count(), 14, 'reopening keeps the listed sessions');
  assert.equal(await page.locator('#session-list').getAttribute('aria-busy'), 'true');
  assert.equal(await page.locator('#session-menu').getAttribute('data-af-refresh-bar'), 'true', 'the bar sits on the scrolled menu, visible at its top');
  await shot(page, `${tag}-sessions-2-refreshing`, 'body');
  await emit({ type: 'sessions.list', sessions });
  assert.equal(await page.evaluate(loadingNodes, '#session-menu'), 0);
  assert.equal(await page.locator('#session-list').getAttribute('aria-busy'), null);
  const after = await scrollOf();
  assert.equal(after, scrolled, 'the refresh keeps the list scroll');
  results.push({ screen: 'chat sessions', theme, width, scrollBox: box, scrollBefore: scrolled, scrollAfter: after, passed: true });
  await page.keyboard.press('Escape');

  // Settings: providers and domains load independently; a failed domain read leaves providers usable.
  await page.locator('#status-settings-button').click();
  await page.locator('#settings-tab-providers').click();
  assert.equal(await page.locator('#provider-settings .af-skeleton[aria-label="감지 중…"]').count(), 1, 'providers wait as a skeleton, not "not installed"');
  await shot(page, `${tag}-settings-1-providers-skeleton`, 'body');
  await page.locator('#settings-tab-domains').click();
  assert.equal(await page.locator('#settings-panel-domains .af-loading').count(), 1);
  await shot(page, `${tag}-settings-2-domains-loading`, 'body');
  await emit({ type: 'providers.status', busy: false, versions: { codex: { cli: '0.159.2', plugin: '1.0.31', pluginCurrent: true } },
    providers: [{ id: 'codex', detected: true, path: '/home/user/.local/bin/codex', source: 'path' }, { id: 'claude', detected: false }, { id: 'antigravity', detected: false }] });
  await emit({ type: 'project.domains', error: 'domains.py timed out' });
  assert.match(await page.locator('#settings-panel-domains').innerText(), /domains\.py timed out/);
  await page.locator('#settings-tab-providers').click();
  assert.equal(await page.evaluate(loadingNodes, '#provider-settings'), 0, 'providers arrived although domains failed');
  assert.ok(await page.locator('#provider-settings select, #provider-settings button').count() > 0, 'provider controls are usable');
  await shot(page, `${tag}-settings-3-providers-ready`, 'body');
  assert.deepEqual(errors, []);
  results.push({ screen: 'chat settings', theme, width, passed: true });
  await page.close();
}

// The single chat status line and waiting messages: hold (not yet observed running) → single
// (observed running) → behind (previous message processing, N queued) → settled. Elapsed time and count stay real.
async function statusFlow(browser, theme, width, results, { verify = true, tag = 'after' } = {}) {
  const { page, errors } = await open(browser, '/', theme, width);
  const post = message => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const capability = { model: true, reasoning: true, fast: true, workIsolation: true, taskModes: ['direct'] };
  await post({ type: 'host.initialize', panelId: 'status-flow', role: 'main', runtimeAvailable: true, botsEnabled: false, botsAvailable: false, companionAvailable: false, capabilities: { submit: capability, send: capability } });
  const sends = () => page.evaluate(() => window.sentMessages.filter(message => message.type === 'chat.send'));
  const line = () => page.evaluate(() => {
    const progress = document.getElementById('agent-progress'), toggle = document.getElementById('pending-queue-toggle');
    const glyph = progress.querySelector('.run-status-pulse');
    const names = node => node ? [...new Set(node.getAnimations({ subtree: true }).filter(item => item.playState === 'running').map(item => item.animationName))].sort() : [];
    return { label: document.getElementById('run-status-label').textContent, elapsed: document.getElementById('run-elapsed').textContent,
      elapsedHidden: document.getElementById('run-elapsed').hidden, progressHidden: progress.hidden, flow: progress.dataset.flow,
      queue: toggle.hidden ? '' : document.getElementById('pending-queue-label').textContent, queueFlow: toggle.dataset.flow,
      glyphAnimations: names(glyph), queueAnimations: names(toggle.querySelector('.queue-flow')) };
  });
  const region = '.composer-topline';
  const frames = async (name, count = 10) => {
    if (!evidence) return;
    fs.mkdirSync(evidence, { recursive: true });
    for (let frame = 0; frame < count; frame++) {
      await page.locator(region).screenshot({ path: path.join(evidence, `status-${tag}-${theme}-${width}-${name}-${String(frame).padStart(2, '0')}.png`), animations: 'allow' });
      await page.waitForTimeout(120);
    }
  };
  const states = {};
  await page.locator('#prompt').fill('현재 작업');
  await page.locator('#send-button').click();
  await post({ type: 'run.state', running: true });
  await post({ ...(await sends()).at(-1), type: 'chat.started' });
  states.hold = await line(); await frames('1-hold');
  await post({ type: 'run.observed', status: 'running' });
  states.dispatch = await line(); await frames('2-dispatch');
  await page.locator('#prompt').fill('다음 메시지');
  await page.locator('#send-button').click();
  const queuedId = (await sends()).at(-1).id;
  await post({ type: 'chat.pending', id: queuedId });
  await page.waitForTimeout(1100);
  states.behind = await line();
  states.geometry = await page.evaluate(() => {
    const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, mid: (r.top + r.bottom) / 2 }; };
    const hub = document.querySelector('#agent-progress .run-single-ring').getBoundingClientRect();
    return { composer: box('.composer'), glyph: box('#agent-progress .run-status-pulse'), hubLeft: hub.left, label: box('#run-status-label'), count: box('#pending-queue-label'), queueGlyph: box('#pending-queue-toggle .queue-flow') };
  });
  await frames('3-behind');
  await page.waitForTimeout(1000);
  states.behindLater = await line();
  const runId = (await sends()).at(0).id;
  await post({ type: 'chat.assistant', runId, text: '응답', phase: 'final' });
  await post({ type: 'run.state', running: false });
  states.ended = await line(); await frames('4-ended', 4);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await post({ type: 'run.state', running: true });
  await post({ type: 'run.observed', status: 'running' });
  states.reduced = await line(); await frames('5-reduced', 2);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (verify) {
    const context = JSON.stringify(states);
    assert.equal(states.hold.flow, 'hold', 'before the run is observed running nothing is shown as assigned ' + context);
    assert.ok(states.hold.glyphAnimations.includes('af-loading-breathe') && !states.hold.glyphAnimations.some(name => name.startsWith('af-flow-dispatch')), context);
    assert.equal(states.dispatch.flow, 'single', context);
    assert.ok(states.dispatch.glyphAnimations.includes('af-single-orbit'), 'single execution has one rotating arc ' + context);
    assert.ok(!states.dispatch.glyphAnimations.some(name => name.startsWith('af-flow-')), 'single execution never animates conductor lanes ' + context);
    assert.equal(states.behind.label, '앞 메시지 처리 중', context);
    const g = states.geometry;
    assert.ok(Math.abs(g.glyph.left - g.composer.left) <= 1 && Math.abs(g.hubLeft - g.composer.left) <= 1, 'the hub sits on the composer border like the old dot ' + context);
    assert.ok(Math.abs(g.glyph.mid - g.label.mid) <= 1.5, 'glyph and label share one line ' + context);
    assert.ok(Math.abs(g.queueGlyph.mid - g.count.mid) <= 1.5 && g.queueGlyph.right <= g.count.left, 'queue glyph precedes the count on its line ' + context);
    assert.equal(states.behind.queue, '대기 1건', 'the real queued count stays ' + context);
    assert.equal(states.behind.flow, 'single', context);
    assert.equal(states.behind.queueFlow, 'waiting', context);
    assert.ok(states.behind.queueAnimations.includes('af-queue-wait'), 'the waiting messages animate as waiting, not dispatched ' + context);
    const queue = page.locator('#pending-queue-toggle .queue-flow');
    assert.ok(await queue.locator('i').evaluateAll(nodes => nodes.every(node => getComputedStyle(node).borderRadius === '50%')), 'queue dots stay round');
    assert.match(states.behind.elapsed, /^\d+초$/, context);
    assert.ok(parseInt(states.behindLater.elapsed, 10) > parseInt(states.behind.elapsed, 10), 'elapsed time keeps counting ' + context);
    assert.notEqual(states.ended.flow, 'single', 'an ended run stops orbiting ' + context);
    assert.ok(!states.ended.glyphAnimations.includes('af-single-orbit'), context);
    assert.equal(states.ended.glyphAnimations.filter(name => name.startsWith('af-flow-dispatch')).length, 0, context);
    assert.deepEqual(states.reduced.glyphAnimations, [], 'reduced motion keeps a still glyph ' + context);
    assert.deepEqual(states.reduced.queueAnimations, [], 'reduced motion keeps the queue still ' + context);
    assert.equal(states.reduced.flow, 'single', 'reduced motion keeps the state ' + context);
    if (evidence && width === 795 && theme === 'dark') {
      const crypto = require('node:crypto');
      const hashes = new Set([...Array(10).keys()].map(frame => crypto.createHash('md5').update(fs.readFileSync(path.join(evidence, `status-${tag}-${theme}-${width}-3-behind-${String(frame).padStart(2, '0')}.png`))).digest('hex')));
      assert.ok(hashes.size >= 6, 'successive frames differ: ' + hashes.size);
    }
  }
  assert.deepEqual(errors, []);
  results.push({ screen: 'chat status line', theme, width, states });
  await page.close();
}

async function statusModes(browser, theme, width, results) {
  for (const mode of ['direct', 'orchestrate']) {
    const { page, errors } = await open(browser, '/', theme, width);
    const post = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    const capability = { model: true, taskModes: ['direct', 'orchestrate'] };
    await post({ type: 'host.initialize', panelId: 'status-modes', role: 'main', runtimeAvailable: true, botsEnabled: false,
      botsAvailable: false, capabilities: { submit: capability, send: capability } });
    if (mode === 'direct') await page.locator('#orchestrate-mode-button').click();
    await page.locator('#prompt').fill('애니메이션 확인');
    await page.locator('#send-button').click();
    const send = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'chat.send').at(-1));
    assert.equal(send.execution.taskMode, mode);
    await post({ type: 'run.state', running: true });
    await post({ ...send, type: 'chat.started' });
    await post({ type: 'run.observed', status: 'running' });
    if (mode === 'orchestrate') await post({ type: 'chat.route', route: {
      messageId: send.id, producer: 'status-probe', revision: 1, status: 'running', observedAt: new Date().toISOString()
    } });
    const progress = page.locator('#agent-progress');
    const single = progress.locator('.run-single-glyph');
    const conductor = progress.locator('.run-flow-glyph');
    assert.equal(await progress.isVisible(), true);
    assert.equal(await single.isVisible(), mode === 'direct');
    assert.equal(await conductor.isVisible(), mode === 'orchestrate');
    if (mode === 'direct') {
      const orbit = () => single.locator('.run-single-orbit').evaluate(node => getComputedStyle(node).transform);
      const first = await orbit();
      await page.waitForTimeout(250);
      assert.notEqual(await orbit(), first, 'single arc moves over time');
      assert.equal(await single.locator('.run-single-orbit').evaluate(node => getComputedStyle(node).strokeLinecap), 'round');
      assert.equal(await progress.locator('.run-status-label').evaluate(node => getComputedStyle(node, '::after').content), 'none', 'the running glyph is the only animated cue beside the label');
    } else {
      const names = await conductor.evaluate(node => node.getAnimations({ subtree: true }).map(item => item.animationName));
      assert.equal(names.filter(name => name.startsWith('af-flow-dispatch')).length, 3, 'conductor keeps three outgoing packets');
    }
    await page.locator('#prompt').fill('다음 메시지');
    await page.locator('#send-button').click();
    const queued = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'chat.send').at(-1));
    await post({ type: 'chat.pending', id: queued.id });
    const queue = page.locator('#pending-queue-toggle .queue-flow');
    const queueFrame = () => queue.locator('i').evaluateAll(nodes => nodes.map(node => {
      const animation = node.getAnimations()[0];
      return { opacity: getComputedStyle(node).opacity, start: animation.startTime, time: animation.currentTime };
    }));
    await queue.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.ready)));
    const firstQueue = await queueFrame();
    const labelBox = await page.locator('#pending-queue-label').boundingBox();
    const composerBox = await page.locator('.composer').boundingBox();
    await page.waitForTimeout(1150);
    const nextQueue = await queueFrame();
    assert.notDeepEqual(nextQueue.map(dot => dot.opacity), firstQueue.map(dot => dot.opacity), 'queue wave changes over time in both modes');
    assert.ok([firstQueue, nextQueue].some(frame => new Set(frame.map(dot => dot.opacity)).size > 1), 'the dots have staggered phases');
    for (let dot = 0; dot < 3; dot++) {
      assert.equal(nextQueue[dot].start, firstQueue[dot].start, 'elapsed ticks do not restart the queue wave');
      assert.ok(nextQueue[dot].time > firstQueue[dot].time, 'animation time advances');
    }
    assert.deepEqual(await page.locator('#pending-queue-label').boundingBox(), labelBox, 'queue count stays in place');
    assert.deepEqual(await page.locator('.composer').boundingBox(), composerBox, 'animation never shifts composer geometry');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert.ok(await queue.evaluate(node => node.getAnimations({ subtree: true }).every(item => item.playState === 'paused')), 'hidden queue pauses');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await queue.evaluate(node => node.getAnimations({ subtree: true }).length), 0, 'queue respects reduced motion');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    if (theme === 'dark' && width === 720) await shot(page, `status-${mode}-running-after-v1`, '.composer-topline');
    if (mode === 'direct') {
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      assert.ok(await single.evaluate(node => node.getAnimations({ subtree: true }).every(item => item.playState === 'paused')), 'hidden single animation pauses');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await single.evaluate(node => node.getAnimations({ subtree: true }).length), 0, 'single respects reduced motion');
      assert.equal(await single.isVisible(), true);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.emulateMedia({ forcedColors: 'active' });
      assert.equal(await single.locator('.run-single-orbit').evaluate(node => getComputedStyle(node).stroke),
        await single.evaluate(node => getComputedStyle(node).color), 'single uses system foreground in forced colors');
      await page.emulateMedia({ forcedColors: 'none' });
      await post({ type: 'decision.pending', runId: 'decision-run', canApprove: false });
      assert.equal(await progress.locator('.run-status-label').textContent(), '사용자님 응답 대기');
      assert.equal(await single.isVisible(), true);
      assert.equal(await conductor.isVisible(), false, 'decision keeps the single glyph');
      assert.equal(await single.locator('.run-single-core').isVisible(), true);
      assert.equal(await single.locator('.run-single-ring').isVisible(), false);
      assert.equal(await single.evaluate(node => node.getAnimations({ subtree: true }).length), 0, 'decision is still');
      if (theme === 'dark' && width === 720) await shot(page, 'status-single-decision-after-v1', '.composer-topline');
    }
    assert.deepEqual(errors, []);
    results.push({ screen: 'status mode distinction', theme, width, mode, passed: true });
    await page.close();
  }
}

async function lifecycle(browser, results) {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  context._serverUrl = browser._serverUrl;
  const page = await context.newPage();
  await page.addInitScript(() => { window.acquireVsCodeApi = () => ({ getState: () => ({}), setState() {}, postMessage() {} }); });
  await page.goto(browser._serverUrl + '/center?lang=ko');
  await page.waitForSelector('#domain-center .af-skeleton');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.af-skeleton-bar')).animationName), 'none', 'reduced motion stops the shimmer');
  await context.close();
  const normal = await browser.newPage();
  await normal.addInitScript(() => { window.acquireVsCodeApi = () => ({ getState: () => ({}), setState() {}, postMessage() {} }); });
  await normal.goto(browser._serverUrl + '/center?lang=ko');
  await normal.waitForSelector('#domain-center .af-skeleton');
  const hidden = await normal.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    const state = getComputedStyle(document.querySelector('.af-skeleton-bar')).animationPlayState;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
    return [state, getComputedStyle(document.querySelector('.af-skeleton-bar')).animationPlayState];
  });
  assert.deepEqual(hidden, ['paused', 'running'], 'a hidden view pauses and a visible one resumes');
  await normal.close();
  results.push({ screen: 'motion lifecycle', passed: true });
}

// Replays the measured host post times and records what the person sees and when.
async function timing(browser, payloads, version) {
  const page = await browser.newPage({ viewport: { width: 795, height: 760 } });
  await page.addInitScript(() => {
    window.acquireVsCodeApi = () => ({ getState: () => ({}), setState() {}, postMessage() {} });
    window.marks = {};
    new MutationObserver(() => {
      const at = performance.now(), center = document.getElementById('domain-center');
      if (!center) return;
      if (!window.marks.firstDisplay && center.childElementCount) window.marks.firstDisplay = at;
      if (!window.marks.firstInteraction && document.getElementById('domain-search') && !document.getElementById('domain-search').disabled) window.marks.firstInteraction = at;
      if (!window.marks.domainNames && center.querySelector('.domain-row')) window.marks.domainNames = at;
      if (!window.marks.complete && center.querySelector('.domain-row') && !center.querySelector('.af-skeleton, .af-loading')) window.marks.complete = at;
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.goto(browser._serverUrl + '/center?lang=ko');
  const times = HOST_TIMES[version];
  await page.evaluate(({ times, payloads }) => new Promise(resolve => {
    const start = performance.timeOrigin;
    const post = (at, data) => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), Math.max(0, at - (Date.now() - start)));
    if (times.preview) post(times.preview, payloads.preview);
    post(times.full, payloads.full);
    setTimeout(resolve, times.full - (Date.now() - start) + 400);
  }), { times, payloads });
  const marks = await page.evaluate(() => Object.fromEntries(Object.entries(window.marks).map(([key, value]) => [key, Math.round(value)])));
  await page.close();
  return { version, hostPosts: times, ...marks };
}

async function main() {
  const http = server();
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  browser._serverUrl = 'http://127.0.0.1:' + http.address().port;
  const originalNewPage = browser.newPage.bind(browser);
  browser.newPage = async options => { const page = await originalNewPage(options); page.context()._serverUrl = browser._serverUrl; return page; };
  const payloads = payloadDir
    ? { preview: JSON.parse(fs.readFileSync(path.join(payloadDir, 'project.tasks.preview.json'), 'utf8')), full: JSON.parse(fs.readFileSync(path.join(payloadDir, 'project.tasks.json'), 'utf8')) }
    : syntheticPayloads();
  const results = [];
  try {
    if (replay) { console.log(JSON.stringify(await timing(browser, payloads, replay))); return; }
    if (process.argv.includes('--status-modes')) {
      for (const [theme, width] of [['dark', 720], ['light', 720], ['dark', 320]]) await statusModes(browser, theme, width, results);
      console.log(JSON.stringify({ passed: results.length, results }));
      return;
    }
    const statusOnly = option('--status-flow');
    if (statusOnly) {
      for (const [theme, width] of [['dark', 795], ['light', 795], ['dark', 320]]) await statusFlow(browser, theme, width, results, { verify: statusOnly !== 'before', tag: statusOnly });
      console.log(JSON.stringify({ passed: results.length, results }));
      return;
    }
    for (const [theme, width] of [['dark', 795], ['light', 795], ['dark', 360]]) {
      await performers(browser, theme, width, payloads, results);
      await chat(browser, theme, width, results);
    }
    await partialTeamFailure(browser, payloads, results);
    for (const [theme, width] of [['dark', 795], ['light', 795], ['dark', 320]]) await statusFlow(browser, theme, width, results);
    for (const [theme, width] of [['dark', 720], ['light', 720], ['dark', 320]]) await statusModes(browser, theme, width, results);
    await lifecycle(browser, results);
    console.log(JSON.stringify({ passed: results.length, results, data: payloadDir ? 'captured host payload' : 'synthetic' }));
  } finally {
    await browser.close();
    http.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
