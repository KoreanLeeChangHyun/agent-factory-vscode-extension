// Drives the real desktop bot Electron app: one window, drag, click-to-open, hide/show, restore,
// duplicate launches and many chats from several VS Code windows reconnecting.
//
//   node tests/browser/desktop-bot-app.cjs [--evidence <dir>]
//
// Needs a display (DISPLAY / WAYLAND_DISPLAY) and desktop-bot/node_modules (npm install in desktop-bot).
// Chats are simulated webview clients; this is not a check of a real VS Code window.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { connectDesktopBot } = require('../support/desktop-bot-client.cjs');
const { _electron: electron } = require('../../scripts/playwright-module.cjs').loadPlaywright().playwright;

const appDir = path.join(__dirname, '..', '..', 'desktop-bot');
const executable = require(path.join(appDir, 'node_modules', 'electron'));
const evidenceIndex = process.argv.indexOf('--evidence');
const evidence = evidenceIndex > 0 ? path.resolve(process.argv[evidenceIndex + 1]) : undefined;
const port = 47000 + Math.floor(Math.random() * 900);
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'af-desktop-bot-'));
const logFile = path.join(temporary, 'bot.jsonl');
// Ubuntu 23.10+ blocks Chromium's user-namespace sandbox unless an administrator adds an AppArmor profile.
const restricted = (() => { try { return fs.readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1'; } catch { return false; } })();
const extraArgs = restricted ? ['--no-sandbox'] : [];
const env = { ...process.env, LANG: 'ko_KR.UTF-8', LANGUAGE: 'ko', AGENT_FACTORY_DESKTOP_BOT_PORT: String(port),
  AGENT_FACTORY_DESKTOP_BOT_USER_DATA: path.join(temporary, 'user-data'), AGENT_FACTORY_DESKTOP_BOT_LOG: logFile };
delete env.ELECTRON_RUN_AS_NODE;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const events = () => fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
async function until(check, message, timeout = 5000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out: ' + message);
    await sleep(50);
  }
}

async function launch() {
  const app = await electron.launch({ executablePath: executable, args: [appDir, ...extraArgs], cwd: appDir, env });
  const page = await app.firstWindow();
  await page.waitForSelector('#factory-bot svg .bot-body', { state: 'attached' });
  return { app, page };
}
const bounds = app => app.evaluate(({ BrowserWindow }) => {
  const window = BrowserWindow.getAllWindows()[0];
  return { position: window.getPosition(), visible: window.isVisible(), onTop: window.isAlwaysOnTop(), count: BrowserWindow.getAllWindows().length };
});
const view = page => page.evaluate(() => ({ state: document.getElementById('factory-bot').dataset.state,
  pill: document.getElementById('status-pill').hidden ? '' : document.getElementById('status-pill').textContent }));
async function capture(page, name) {
  if (!evidence) return;
  fs.mkdirSync(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, name + '.png'), omitBackground: true });
}

async function chat(clientId, extra = {}) {
  const client = await connectDesktopBot({ port, origin: extra.origin || 'vscode-webview://' + clientId });
  client.send({ type: 'hello', protocol: 1, clientId, state: extra.state || 'idle', title: extra.title || clientId,
    workspace: extra.workspace || '', host: extra.host || 'local', callbackUri: extra.callbackUri });
  assert.equal((await client.next(message => message.type === 'welcome')).visible, true);
  return client;
}

async function main() {
  const results = [];
  const step = (name, detail) => { results.push({ name, ...detail }); console.log('✔', name, detail ? JSON.stringify(detail) : ''); };
  let app, page;
  try {
    ({ app, page } = await launch());
    let box = await bounds(app);
    assert.equal(box.count, 1); assert.equal(box.visible, true); assert.equal(box.onTop, true);
    assert.deepEqual(await view(page), { state: 'offline', pill: '연결된 채팅 없음' });
    await capture(page, 'offline');
    step('transparent always-on-top bot window with chat artwork', box);

    // Drag like a real pointer: the screen point moves while the window follows underneath it.
    const start = box.position;
    const center = { x: 60, y: 70 };
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    for (let index = 1; index <= 12; index++) {
      const current = (await bounds(app)).position;
      const target = { x: start[0] + center.x + index * 15, y: start[1] + center.y + index * 8 };
      await page.mouse.move(target.x - current[0], target.y - current[1]);
    }
    await page.mouse.up();
    box = await bounds(app);
    assert.deepEqual(box.position, [start[0] + 180, start[1] + 96]);
    step('drag moves the desktop window', { from: start, to: box.position });

    // Several chats from different VS Code windows and hosts share the one bot.
    const callbackUri = 'vscode://agent-factory.agent-factory-main-chat/desktop-bot/open?client=window-b-chat-1&windowId=7';
    const a = await chat('window-a-chat-1', { title: 'Main', workspace: 'agent-factory', state: 'working' });
    const b = await chat('window-b-chat-1', { title: 'Docs', workspace: 'docs', host: 'ssh-remote', callbackUri });
    const c = await chat('window-b-chat-2', { title: 'Release', workspace: 'docs', host: 'ssh-remote', state: 'working' });
    await until(async () => (await view(page)).pill === '작업 중 2', 'two working chats');
    await capture(page, 'working');
    b.send({ type: 'state', state: 'waiting' });
    await until(async () => (await view(page)).state === 'waiting', 'waiting chat wins');
    assert.equal((await view(page)).pill, '확인 요청');
    await capture(page, 'waiting');
    assert.equal((await bounds(app)).count, 1);
    step('three chats in two windows keep one bot and show the most urgent state', await view(page));

    await app.evaluate(({ shell }) => { globalThis.openedUris = []; shell.openExternal = async uri => { globalThis.openedUris.push(uri); }; });
    await page.click('#factory-bot');
    assert.deepEqual(await b.next(message => message.type === 'open-chat'), { type: 'open-chat' });
    assert.deepEqual(await app.evaluate(() => globalThis.openedUris), [callbackUri]);
    assert.equal(a.messages.filter(message => message.type === 'open-chat').length, 0);
    step('click opens the chat that asked for a reply through its own VS Code callback');

    b.send({ type: 'state', state: 'idle' }); a.send({ type: 'state', state: 'complete' }); a.send({ type: 'state', state: 'idle' });
    c.send({ type: 'state', state: 'idle' });
    await until(async () => (await view(page)).pill === '완료', 'done stays after the chat celebration');
    await capture(page, 'complete');
    await page.keyboard.press('Enter');
    assert.deepEqual(await a.next(message => message.type === 'open-chat'), { type: 'open-chat' });
    await until(async () => (await view(page)).state === 'idle', 'opening the finished chat clears done');
    await capture(page, 'idle');
    step('done is kept until opened; keyboard activation also opens the chat');

    // Every chat gets the same bot display controls; the desktop follows its visible target.
    for (const client of [a, b, c]) client.send({ type: 'state', state: 'idle', preferences: { visible: true, animations: false } });
    await until(() => page.locator('#factory-bot').getAttribute('data-animations').then(value => value === 'false'), 'animations disabled');
    assert.equal(await page.locator('#factory-bot').getAttribute('data-gesture'), null);
    const animationCount = await page.locator('#factory-bot').evaluate(element => element.getAnimations({ subtree: true }).length);
    assert.equal(animationCount, 0, 'the animation control stops actual CSS animations');
    await capture(page, 'animations-off');
    for (const client of [a, b, c]) client.send({ type: 'state', state: 'idle', preferences: { visible: false, animations: false } });
    await until(async () => !(await bounds(app)).visible, 'bot display disabled');
    a.send({ type: 'state', state: 'idle', preferences: { visible: true, animations: true } });
    await until(async () => (await bounds(app)).visible, 'bot display enabled');
    await until(() => page.locator('#factory-bot').getAttribute('data-animations').then(value => value === 'true'), 'animations re-enabled');
    await until(() => page.locator('#factory-bot').evaluate(element => element.getAnimations({ subtree: true }).length > 0), 'CSS animations resume');
    await capture(page, 'settings-restored');
    for (const client of [b, c]) client.send({ type: 'state', state: 'idle', preferences: { visible: true, animations: true } });
    step('bot display and animation controls apply to the real desktop window', { animationsDisabled: animationCount === 0 });

    // Reconnect: a reloaded webview with the same id replaces its old connection.
    const a2 = await chat('window-a-chat-1', { title: 'Main', workspace: 'agent-factory' });
    assert.equal(await a.waitClosed(), 4000);
    c.destroy();
    await until(() => events().some(event => event.event === 'chat-disconnected' && event.chats === 2), 'abrupt close released').catch(error => { console.error(JSON.stringify(events().slice(-8))); throw error; });
    const c2 = await chat('window-b-chat-2', { title: 'Release', workspace: 'docs', host: 'ssh-remote' });
    await until(() => events().filter(event => event.event === 'chat-connected').at(-1)?.chats === 3, 'reconnected');
    assert.equal((await bounds(app)).count, 1);
    step('reloaded and dropped chats reconnect without extra bots', { chats: events().filter(e => e.event === 'chat-connected').at(-1).chats });

    // Hide and show from a chat; every chat hears the actual visibility for its in-chat fallback.
    a2.send({ type: 'hide' });
    await until(async () => !(await bounds(app)).visible, 'hidden');
    assert.equal((await c2.next(message => message.type === 'visibility')).visible, false);
    a2.send({ type: 'show' });
    await until(async () => (await bounds(app)).visible, 'shown');
    a2.send({ type: 'hide' });
    await until(async () => !(await bounds(app)).visible, 'hidden again');

    // A second launch on the same desktop exits and reveals the existing bot.
    const second = spawn(executable, [appDir, ...extraArgs], { cwd: appDir, env, stdio: 'ignore' });
    const code = await new Promise(resolve => second.on('exit', resolve));
    await until(async () => (await bounds(app)).visible, 'second launch shows the hidden bot');
    assert.ok(events().some(event => event.event === 'duplicate-instance'));
    assert.ok(events().some(event => event.event === 'second-instance'));
    assert.equal((await bounds(app)).count, 1);
    step('hide/show from a chat and a duplicate launch keep exactly one bot', { duplicateExit: code });

    // Unknown origins and commands never reach the bot.
    await assert.rejects(connectDesktopBot({ port, origin: 'https://example.com' }), error => error.status === 403);
    const rogue = await chat('window-z-chat-1');
    rogue.send({ type: 'exec', command: 'xdg-open https://example.com' });
    assert.equal(await rogue.waitClosed(), 1008);
    step('web origins and unknown commands are refused');

    for (const client of [a2, b, c2]) client.close();
    box = await bounds(app);
    await app.close();
    ({ app, page } = await launch());
    const restored = await bounds(app);
    assert.deepEqual(restored.position, box.position);
    step('restart restores the dragged position', { position: restored.position });
  } finally {
    await app?.close().catch(() => {});
    if (evidence && fs.existsSync(logFile)) fs.copyFileSync(logFile, path.join(evidence, 'bot.jsonl'));
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ passed: results.length, sandbox: restricted ? 'disabled (AppArmor userns restriction)' : 'enabled' }));
}

main().catch(error => { console.error(error); process.exit(1); });
