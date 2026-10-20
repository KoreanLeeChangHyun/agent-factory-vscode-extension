// The real chat page linked to a desktop bot endpoint: the in-chat bot hides while linked, the chat's
// bot state reaches the desktop, "open chat" reaches the host, and the in-chat bot returns when the app quits.
//
//   node tests/browser/desktop-bot-webview.cjs [--evidence <dir>]
//
// acquireVsCodeApi is simulated and the endpoint is the desktop app's own bridge/hub code running in Node,
// accepting this fixture's http origin (the app itself only accepts vscode-webview origins).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { BridgeServer } = require('../../desktop-bot/bridge-server.js');
const { BotHub } = require('../../desktop-bot/bot-hub.js');
const { DEFAULT_PORT } = require('../../desktop-bot/protocol.js');
const { loadBotSvg } = require('../../desktop-bot/artwork.js');
const { chromium } = require('../../scripts/playwright-module.cjs').loadPlaywright().playwright;

const root = path.join(__dirname, '..', '..');
const evidenceIndex = process.argv.indexOf('--evidence');
const evidence = evidenceIndex > 0 ? path.resolve(process.argv[evidenceIndex + 1]) : undefined;

function fixtureServer() {
  return http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/') {
      let html = fs.readFileSync(path.join(root, 'templates', 'chat.html'), 'utf8');
      for (const [key, value] of Object.entries({ hostLanguage: 'ko', cspSource: "'self'", nonce: 'desktop-bot', styleUri: '/static/css/chat.css',
        localizationScriptUri: '/static/js/localization.js', chatModuleBaseUri: '/static/js', chatStyleBaseUri: '/static/css', scriptUri: '/static/js/chat.js',
        markdownScriptUri: '/static/vendor/markdown-it.min.js', svgScriptUri: '/static/js/archify-svg.js', syntaxScriptUri: '/static/vendor/syntax-highlighter.js',
        ansiScriptUri: '/static/js/ansi-renderer.js', executionReferencesScriptUri: '/static/js/execution-references.js', iconUri: '/static/images/agent-factory.svg',
        conductorArtUri: '/static/images/role-conductor.svg', performerArtUri: '/static/images/role-soloist.svg' })) html = html.replaceAll('{{' + key + '}}', value);
      response.setHeader('Content-Type', 'text/html');
      response.end(html);
      return;
    }
    const target = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!target.startsWith(path.join(root, 'static') + path.sep) || !fs.existsSync(target)) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript');
    response.end(fs.readFileSync(target));
  });
}

function endpoint() {
  const bridge = new BridgeServer({ port: DEFAULT_PORT, allowOrigin: origin => origin.startsWith('http://127.0.0.1:') });
  const hub = new BotHub();
  const received = [];
  let visible = true;
  bridge.on('message', (id, message) => {
    received.push(message);
    if (message.type === 'hello') { hub.hello(id, message); bridge.send(id, { type: 'welcome', protocol: 1, visible: visible && hub.summary().visible }); }
    else if (message.type === 'state') hub.update(id, message);
    else if (message.type === 'hide' || message.type === 'show') visible = message.type === 'show';
    bridge.broadcast({ type: 'visibility', visible: visible && hub.summary().visible });
  });
  bridge.on('disconnect', id => hub.remove(id));
  return { bridge, hub, received };
}

async function main() {
  const server = fixtureServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let bot = endpoint();
  await bot.bridge.start();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 795, height: 700 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // The desktop's actual HTML/CSS/renderer can also be exercised without a native display.
    // Electron's preload/IPC is simulated here; native window visibility is a separate check.
    const desktop = await browser.newPage({ viewport: { width: 120, height: 112 } });
    desktop.on('pageerror', error => errors.push(error.message));
    await desktop.addInitScript(svg => {
      window.desktopBot = {
        onArtwork: callback => callback(svg), onSummary: callback => { window.receiveSummary = callback; },
        onNotice: () => {}, dragStart: () => {}, dragMove: () => {}, dragEnd: () => {}, click: () => {}, menu: () => {}
      };
    }, loadBotSvg());
    await desktop.goto('file://' + path.join(root, 'desktop-bot', 'index.html'));
    const renderDesktop = async () => desktop.evaluate(summary => window.receiveSummary(summary), bot.hub.summary('ko'));
    await page.addInitScript(() => {
      window.saved = { timeline: [] };
      window.sentMessages = [];
      window.acquireVsCodeApi = () => ({ getState: () => window.saved, setState: value => { window.saved = value; }, postMessage(message) { window.sentMessages.push(structuredClone(message)); } });
    });
    await page.goto('http://127.0.0.1:' + server.address().port);
    const emit = data => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    const until = (check, message, timeout = 8000) => page.waitForFunction(check, null, { timeout }).catch(error => { throw new Error(message + ': ' + error.message); });
    await emit({ type: 'host.initialize', botsEnabled: true, runtimeAvailable: true, capabilities: { submit: {}, send: {} } });
    await emit({ type: 'run.state', running: false });
    assert.equal(await page.locator('#factory-bot').isVisible(), true, 'in-chat bot before linking');
    if (evidence) { fs.mkdirSync(evidence, { recursive: true }); await page.screenshot({ path: path.join(evidence, 'chat-unlinked.png') }); }

    await emit({ type: 'desktopBot.config', enabled: true, port: DEFAULT_PORT, clientId: 'chat-fixture-01', title: 'Main', workspace: 'agent-factory',
      host: 'ssh-remote', callbackUri: 'vscode://agent-factory.agent-factory-main-chat/desktop-bot/open?client=chat-fixture-01&windowId=1' });
    await until(() => document.documentElement.dataset.desktopBot === 'active', 'linked');
    assert.equal(await page.locator('#factory-bot').isVisible(), false, 'in-chat bot hidden while the desktop bot shows it');
    assert.equal(bot.hub.summary('en').total, 1);
    assert.equal(bot.hub.target().host, 'ssh-remote');
    await renderDesktop();
    await desktop.waitForFunction(() => document.getElementById('factory-bot').getAnimations({ subtree: true }).length > 0);
    if (evidence) await page.screenshot({ path: path.join(evidence, 'chat-linked.png') });

    // Settings changes must propagate even while the bot stays in the same idle state.
    await page.evaluate(() => {
      const control = document.getElementById('bot-animations');
      control.checked = false;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(bot.hub.summary().animations, false, 'animation preference reaches the desktop');
    await renderDesktop();
    assert.equal(await desktop.locator('#factory-bot').getAttribute('data-animations'), 'false');
    assert.equal(await desktop.locator('#factory-bot').getAttribute('data-gesture'), null);
    assert.equal(await desktop.locator('#factory-bot').evaluate(element => element.getAnimations({ subtree: true }).length), 0,
      'the desktop animation preference stops actual CSS animations');
    if (evidence) await desktop.screenshot({ path: path.join(evidence, 'desktop-animations-off.png'), omitBackground: true });
    await page.evaluate(() => {
      const control = document.getElementById('bot-visible');
      control.checked = false;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await until(() => !document.documentElement.dataset.desktopBot, 'bot display disabled');
    assert.equal(bot.hub.summary().visible, false);
    assert.equal(bot.hub.summary().total, 1, 'display preference does not lose the settings link');
    assert.equal(await page.locator('#factory-bot').isVisible(), false, 'display off hides both bot surfaces');
    await page.evaluate(() => {
      const control = document.getElementById('bot-visible');
      control.checked = true;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await until(() => document.documentElement.dataset.desktopBot === 'active', 'bot display re-enabled');
    assert.equal(bot.hub.summary().visible, true);
    assert.equal(bot.hub.summary().animations, false, 'visibility does not reset animation choice');
    await page.evaluate(() => {
      const control = document.getElementById('bot-animations');
      control.checked = true;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await new Promise(resolve => setTimeout(resolve, 100));
    await renderDesktop();
    await desktop.waitForFunction(() => document.getElementById('factory-bot').getAnimations({ subtree: true }).length > 0);
    if (evidence) await desktop.screenshot({ path: path.join(evidence, 'desktop-animations-on.png'), omitBackground: true });

    await emit({ type: 'run.state', running: true });
    await until(() => true, 'tick');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(bot.hub.summary('en').state, 'working', 'the chat bot state reaches the desktop');
    await emit({ type: 'run.state', running: false });
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(bot.hub.summary('en').state, 'idle');

    bot.bridge.send([...bot.hub.clients.keys()][0], { type: 'open-chat' });
    await until(() => window.sentMessages.some(message => message.type === 'desktopBot.reveal'), 'reveal requested');
    assert.ok((await page.evaluate(() => window.sentMessages)).some(message => message.type === 'desktopBot.status' && message.connected === true));

    // Bot talk still answers above the composer while the in-chat bot is hidden.
    await page.locator('#prompt').fill('안녕하세요');
    await page.locator('#prompt').press('Control+Shift+Enter');
    const request = (await page.evaluate(() => window.sentMessages.filter(message => message.type === 'bot.talk'))).at(-1);
    assert.ok(request, 'bot talk request');
    await emit({ type: 'bot.reply', requestId: request.requestId, text: '네, 데스크톱에서 보고 있어요.' });
    const speech = await page.locator('#bot-speech').boundingBox();
    const composer = await page.locator('.composer').boundingBox();
    assert.ok(speech && speech.y + speech.height <= composer.y + 1 && speech.x + speech.width >= composer.x + composer.width - 40,
      'speech bubble sits above the composer\'s right edge: ' + JSON.stringify({ speech, composer }));
    if (evidence) await page.screenshot({ path: path.join(evidence, 'chat-linked-speech.png') });
    await page.locator('#bot-speech button').first().click().catch(() => {});

    await emit({ type: 'desktopBot.command', action: 'hide' });
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(bot.received.some(message => message.type === 'hide'), 'VS Code command reaches the desktop bot');
    await until(() => !document.documentElement.dataset.desktopBot, 'desktop hidden');
    assert.equal(await page.locator('#factory-bot').isVisible(), true, 'hiding the desktop restores the in-chat bot');
    await emit({ type: 'desktopBot.command', action: 'show' });
    await until(() => document.documentElement.dataset.desktopBot === 'active', 'desktop shown again');

    // The app quits: the chat shows its own bot again, then relinks when the app returns.
    await bot.bridge.stop();
    await until(() => !document.documentElement.dataset.desktopBot, 'unlinked');
    assert.equal(await page.locator('#factory-bot').isVisible(), true, 'in-chat bot returns');
    bot = endpoint();
    await bot.bridge.start();
    await until(() => document.documentElement.dataset.desktopBot === 'active', 'relinked', 15000);

    await emit({ type: 'bots.updated', enabled: false });
    await until(() => !document.documentElement.dataset.desktopBot, 'all bots disabled');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(bot.hub.summary().visible, false, 'all bots off hides the desktop');
    assert.equal(bot.hub.summary('en').total, 1, 'disabled bots keep the settings link');
    assert.equal(await page.locator('#factory-bot').isVisible(), false);
    // Host configuration refreshes must not disconnect a disabled bot either.
    await emit({ type: 'desktopBot.config', enabled: true, port: DEFAULT_PORT, clientId: 'chat-fixture-01', title: 'Main', workspace: 'agent-factory', host: 'ssh-remote' });
    await emit({ type: 'bots.updated', enabled: true });
    await until(() => document.documentElement.dataset.desktopBot === 'active', 'all bots re-enabled');
    assert.equal(bot.hub.summary().visible, true);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, received: bot.received.map(message => message.type) }));
  } finally {
    await browser.close();
    await bot.bridge.stop().catch(() => {});
    server.close();
  }
}

main().catch(error => { console.error(error); process.exit(1); });
