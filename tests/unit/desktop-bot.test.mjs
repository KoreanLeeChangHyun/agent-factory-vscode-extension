import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const protocol = require("../../desktop-bot/protocol.js");
const { BotHub } = require("../../desktop-bot/bot-hub.js");
const { restorePosition, clampToArea } = require("../../desktop-bot/placement.js");
const { extractBotSvg, loadBotSvg } = require("../../desktop-bot/artwork.js");
const { BridgeServer } = require("../../desktop-bot/bridge-server.js");
const { connectDesktopBot } = require("../support/desktop-bot-client.cjs");

const hello = (clientId, state = "idle", extra = {}) => ({ type: "hello", protocol: 1, clientId, state, title: "Chat " + clientId, ...extra });

test("desktop bot accepts only its own VS Code callback route", function () {
  const ok = "vscode://agent-factory.agent-factory-main-chat/desktop-bot/open?client=abc&windowId=3";
  assert.equal(protocol.parseCallbackUri(ok), ok);
  assert.ok(protocol.parseCallbackUri("vscode-insiders://agent-factory.agent-factory-main-chat/desktop-bot/open"));
  for (const uri of ["https://agent-factory.agent-factory-main-chat/desktop-bot/open", "file:///etc/passwd",
    "vscode://other.extension/desktop-bot/open", "vscode://agent-factory.agent-factory-main-chat/run?cmd=rm",
    "vscode://user:pw@agent-factory.agent-factory-main-chat/desktop-bot/open", "vscode://file/home/x", 42])
    assert.equal(protocol.parseCallbackUri(uri), undefined, String(uri));
});

test("desktop bot messages are normalized and anything else is refused", function () {
  const parsed = protocol.parseClientMessage(hello("chat-0001", "working", { title: "  A\u0007B  ", host: "ssh-remote" }));
  assert.deepEqual(parsed, { type: "hello", clientId: "chat-0001", state: "working", attended: false, title: "A B",
    workspace: "", host: "ssh-remote", callbackUri: undefined });
  assert.equal(protocol.parseClientMessage(hello("short")), undefined);
  assert.equal(protocol.parseClientMessage({ ...hello("chat-0001"), protocol: 2 }), undefined);
  assert.equal(protocol.parseClientMessage({ ...hello("chat-0001"), callbackUri: "https://example.com" }), undefined);
  assert.equal(protocol.parseClientMessage({ type: "state", state: "deploy" }), undefined);
  assert.equal(protocol.parseClientMessage({ type: "run", command: "rm -rf /" }), undefined);
  assert.equal(protocol.parseClientMessage({ type: "state", state: "idle", preferences: { visible: "false", animations: true } }), undefined);
  assert.equal(protocol.parseClientMessage({ type: "state", state: "idle", preferences: [] }), undefined);
  assert.deepEqual(protocol.parseClientMessage({ type: "state", state: "idle", preferences: { visible: false, animations: false, command: "ignored" } }),
    { type: "state", state: "idle", attended: false, preferences: { visible: false, animations: false } });
  assert.deepEqual(protocol.parseClientMessage({ type: "hide", extra: 1 }), { type: "hide" });
  assert.equal(protocol.bridgePort({ AGENT_FACTORY_DESKTOP_BOT_PORT: "80" }), protocol.DEFAULT_PORT);
  assert.equal(protocol.bridgePort({ AGENT_FACTORY_DESKTOP_BOT_PORT: "47641" }), 47641);
});

test("one bot summarizes every connected chat and clicks open the most urgent one", function () {
  let now = 1000;
  const hub = new BotHub({ now: () => now, completeHoldMs: 5000 });
  assert.deepEqual(hub.summary("ko"), { state: "offline", label: "연결된 채팅 없음", counts: { waiting: 0, error: 0, working: 0, complete: 0 }, total: 0,
    visible: true, animations: true });
  hub.hello("c1", protocol.parseClientMessage(hello("window-a-chat")));
  hub.hello("c2", protocol.parseClientMessage(hello("window-b-chat", "working")));
  now += 10; hub.hello("c3", protocol.parseClientMessage(hello("window-c-chat", "working")));
  assert.equal(hub.summary("ko").label, "작업 중 2");
  assert.equal(hub.target().connectionId, "c3", "latest change wins between equal states");
  now += 10; hub.update("c1", { state: "waiting" });
  assert.deepEqual([hub.summary("ko").state, hub.summary("en").label, hub.target().connectionId], ["waiting", "Needs reply", "c1"]);
  // A finished chat stays "done" on the desktop after the chat's brief celebration ends.
  hub.update("c1", { state: "idle" }); hub.update("c2", { state: "complete" }); hub.update("c2", { state: "idle" });
  hub.update("c3", { state: "idle" });
  assert.deepEqual([hub.summary("ko").label, hub.target().connectionId], ["완료", "c2"]);
  hub.acknowledge("c2");
  assert.equal(hub.summary("ko").state, "idle");
  hub.update("c3", { state: "complete" }); hub.update("c3", { state: "idle", attended: true });
  assert.equal(hub.summary("ko").label, "", "seeing the chat clears the done marker");
  hub.update("c1", { state: "complete" }); now += 6000;
  assert.equal(hub.summary("ko").state, "idle", "the done marker expires");
  assert.equal(hub.summary("ko", "EADDRINUSE").label, "연결 포트 사용 중");
});

test("desktop visibility and animation follow the visible chat, including settings-only updates", function () {
  const hub = new BotHub();
  hub.hello("c1", protocol.parseClientMessage(hello("window-a-chat", "working", { preferences: { visible: false, animations: true } })));
  hub.hello("c2", protocol.parseClientMessage(hello("window-b-chat", "idle", { preferences: { visible: true, animations: false } })));
  assert.equal(hub.summary().state, "idle", "a hidden chat does not take over the desktop");
  assert.equal(hub.summary().visible, true);
  assert.equal(hub.summary().animations, false);
  assert.equal(hub.target().connectionId, "c2");
  hub.update("c2", protocol.parseClientMessage({ type: "state", state: "idle", preferences: { visible: false, animations: false } }));
  assert.equal(hub.summary().visible, false, "turning off bot display hides the desktop without disconnecting");
  assert.equal(hub.target(), undefined);
  assert.equal(hub.summary().total, 2, "settings link stays available for re-enabling");
  hub.update("c1", protocol.parseClientMessage({ type: "state", state: "working", preferences: { visible: true, animations: true } }));
  assert.equal(hub.summary().visible, true);
  assert.equal(hub.summary().animations, true);
  assert.equal(hub.summary().state, "working");
});

/** Runs the app's entry point (desktop-bot/main.js) with Electron's window APIs simulated: no display or user data needed. */
async function startApp({ locked = true, saved } = {}) {
  const run = { messages: [], summaries: [], broadcasts: [], opened: [], logs: [], quits: 0, saved, windows: [] };
  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: () => locked, whenReady: () => Promise.resolve(), getLocale: () => "ko", quit: () => { run.quits++; },
    getPath: () => "/unused-desktop-bot-test", commandLine: { hasSwitch: () => false, getSwitchValue: () => "" }
  });
  class Window extends EventEmitter {
    constructor(options) {
      super(); run.window = this; run.windows.push(this); this.options = options; this.visible = false; this.position = [options.x ?? 0, options.y ?? 0];
      this.webContents = Object.assign(new EventEmitter(), {
        send: (channel, value) => { if (channel === "bot:summary") run.summaries.push(value); },
        setWindowOpenHandler() {}
      });
    }
    isDestroyed() { return false; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    setAlwaysOnTop(value) { this.onTop = value; }
    setVisibleOnAllWorkspaces() {}
    getPosition() { return [...this.position]; }
    setPosition(x, y) { this.position = [x, y]; }
    loadFile() { queueMicrotask(() => { this.webContents.emit("did-finish-load"); this.emit("ready-to-show"); }); }
  }
  class Bridge extends EventEmitter {
    constructor() { super(); run.bridge = this; }
    async start() {}
    async stop() {}
    send(id, message) { run.messages.push([id, message]); return true; }
    broadcast(message) { run.broadcasts.push(message); }
  }
  class Tray extends EventEmitter {
    setToolTip() {}
    setContextMenu() {}
  }
  const display = { id: 1, primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const ipcMain = new EventEmitter();
  const electron = {
    app, BrowserWindow: Window, Tray, ipcMain,
    screen: Object.assign(new EventEmitter(), { getAllDisplays: () => [display], getPrimaryDisplay: () => display, getDisplayMatching: () => display }),
    session: { defaultSession: { setPermissionRequestHandler() {} } },
    shell: { openExternal: async uri => { run.opened.push(uri); } }, nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    Menu: { buildFromTemplate: () => ({ popup() {} }) }
  };
  const source = await readFile(new URL("../../desktop-bot/main.js", import.meta.url), "utf8");
  runInNewContext(source, {
    __dirname: new URL("../../desktop-bot", import.meta.url).pathname, process: { env: {}, argv: [], platform: "linux" },
    console: { log: line => run.logs.push(JSON.parse(line).event) }, setTimeout, clearTimeout, queueMicrotask,
    require: name => {
      if (name === "electron") return electron;
      if (name === "./bridge-server") return { BridgeServer: Bridge };
      if (name === "./placement") return { ...require("../../desktop-bot/placement.js"), readState: () => run.saved, writeState: (_path, state) => { run.saved = state; } };
      return name.startsWith("./") ? require("../../desktop-bot/" + name.slice(2)) : require(name);
    }
  });
  await new Promise(resolve => setImmediate(resolve));
  run.app = app;
  run.chat = (id, message) => run.bridge.emit("message", id, protocol.parseClientMessage(message));
  run.pointer = (channel, ...args) => ipcMain.emit(channel, { sender: run.window.webContents }, ...args);
  return run;
}

test("desktop settings control native window visibility without overriding an explicit hide", async function () {
  const { window, messages, summaries, broadcasts, bridge, chat } = await startApp();
  assert.equal(window.visible, true, "standalone offline bot stays available");
  const update = preferences => chat("c1", { type: "state", state: "idle", preferences });
  chat("c1", hello("window-a-chat"));
  assert.equal(messages.at(-1)[1].visible, true);
  update({ visible: false, animations: false });
  assert.equal(window.visible, false);
  assert.equal(broadcasts.at(-1).visible, false, "chats hear the real native visibility");
  update({ visible: true, animations: false });
  assert.equal(window.visible, true, "settings re-enable the existing window");
  assert.equal(summaries.at(-1).animations, false);
  bridge.emit("message", "c1", { type: "hide" });
  update({ visible: false, animations: true });
  update({ visible: true, animations: true });
  assert.equal(window.visible, false, "an explicit hide survives later preference updates");
  bridge.emit("message", "c1", { type: "show" });
  assert.equal(window.visible, true);
});

test("dragging moves the one always-on-top window and a restart restores its place", async function () {
  const first = await startApp({ saved: { x: 400, y: 300 } });
  assert.deepEqual(first.window.getPosition(), [400, 300]);
  assert.equal(first.window.onTop, true);
  first.pointer("bot:drag-move", 50, 50);
  assert.deepEqual(first.window.getPosition(), [400, 300], "a move without a drag start does nothing");
  first.pointer("bot:drag-start");
  first.pointer("bot:drag-move", 90, 48);
  first.pointer("bot:drag-move", 180, 96);
  first.pointer("bot:drag-move", Number.NaN, 96);
  first.pointer("bot:drag-end");
  assert.deepEqual(first.window.getPosition(), [580, 396], "the window follows the pointer from where the drag began");
  first.app.emit("before-quit");
  // Values made inside the app's own context have another Object prototype.
  assert.deepEqual({ ...first.saved }, { x: 580, y: 396 });
  const second = await startApp({ saved: first.saved });
  assert.deepEqual(second.window.getPosition(), [580, 396]);
  second.app.emit("before-quit");
});

test("a click opens the most urgent chat through its own VS Code window, and done stays until it is opened", async function () {
  const callbackUri = "vscode://agent-factory.agent-factory-main-chat/desktop-bot/open?client=window-b-chat-1&windowId=7";
  const { chat, pointer, messages, opened, summaries } = await startApp();
  chat("a", hello("window-a-chat-1", "working"));
  chat("b", hello("window-b-chat-1", "waiting", { callbackUri }));
  assert.equal(summaries.at(-1).state, "waiting");
  messages.length = 0;
  pointer("bot:click");
  assert.deepEqual(messages.map(([id, message]) => [id, message.type]), [["b", "open-chat"]]);
  assert.deepEqual(opened, [callbackUri]);
  chat("b", { type: "state", state: "idle" });
  chat("a", { type: "state", state: "complete" });
  chat("a", { type: "state", state: "idle" });
  assert.equal(summaries.at(-1).state, "complete", "done stays after the chat's celebration");
  messages.length = 0;
  pointer("bot:click");
  assert.deepEqual(messages.map(([id, message]) => [id, message.type]), [["a", "open-chat"]]);
  assert.equal(summaries.at(-1).state, "idle", "opening the finished chat clears done");
});

test("a second launch exits and shows the hidden bot of the first one", async function () {
  const duplicate = await startApp({ locked: false });
  assert.equal(duplicate.quits, 1);
  assert.equal(duplicate.windows.length, 0, "the second launch never opens a window");
  assert.ok(duplicate.logs.includes("duplicate-instance"));
  const first = await startApp();
  first.bridge.emit("message", "c1", { type: "hide" });
  assert.equal(first.window.visible, false);
  first.app.emit("second-instance");
  assert.equal(first.window.visible, true);
  assert.equal(first.windows.length, 1);
});

test("a reconnecting chat replaces its stale connection instead of adding a bot", function () {
  const hub = new BotHub();
  hub.hello("c1", protocol.parseClientMessage(hello("window-a-chat", "working")));
  assert.equal(hub.hello("c9", protocol.parseClientMessage(hello("window-a-chat", "idle"))), "c1");
  assert.deepEqual([...hub.clients.keys()], ["c9"]);
  assert.equal(hub.remove("c1"), false);
  assert.equal(hub.summary("en").total, 1);
});

test("saved positions survive monitor changes without leaving the screen", function () {
  const size = { width: 120, height: 112 };
  const left = { id: 1, primary: true, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const right = { id: 2, workArea: { x: 1920, y: 0, width: 2560, height: 1400 } };
  assert.deepEqual(restorePosition({ x: 3000, y: 500 }, [left, right], size), { x: 3000, y: 500 });
  assert.deepEqual(restorePosition({ x: 4460, y: 1350 }, [left, right], size), { x: 4360, y: 1288 });
  assert.deepEqual(restorePosition({ x: 3000, y: 500 }, [left], size), { x: 1776, y: 904 }, "unplugged monitor");
  assert.deepEqual(restorePosition(undefined, [right, left], size), { x: 1776, y: 904 }, "first launch uses the primary");
  assert.deepEqual(restorePosition({ x: 300, y: 200 }, [{ id: 0, primary: true, workArea: { x: 0, y: 0, width: 0, height: 0 } }], size),
    { x: 300, y: 200 }, "a locked output reporting no area keeps the saved point");
  assert.deepEqual(clampToArea({ x: -50, y: 2000 }, left.workArea, size), { x: 0, y: 928 });
});

test("the desktop bot reuses the chat's Factory Bot artwork", async function () {
  const svg = loadBotSvg();
  assert.match(svg, /^<svg viewBox="0 0 40 40"/);
  for (const part of ["bot-body", "bot-computer", "bot-celebration", "bot-sleep-marks"]) assert.ok(svg.includes(part), part);
  const html = await readFile(new URL("../../templates/chat.html", import.meta.url), "utf8");
  assert.ok(html.includes(svg));
  assert.throws(() => extractBotSvg('<button id="factory-bot"><svg onload="x()"></svg>'), /active content/);
  assert.throws(() => extractBotSvg("<main></main>"), /not found/);
});

test("the bridge only talks to VS Code webviews on loopback with the bot subprotocol", async function () {
  const server = new BridgeServer({ port: 0, heartbeatMs: 60000, helloTimeoutMs: 300 });
  const port = await server.start();
  const received = [];
  server.on("message", (id, message) => { received.push([id, message]); if (message.type === "hello") server.send(id, { type: "welcome" }); });
  try {
    for (const [options, status] of [[{ origin: "https://example.com" }, 403], [{ origin: "" }, 403],
      [{ protocol: "" }, 403], [{ host: "attacker.test:" + port }, 403]]) {
      await assert.rejects(connectDesktopBot({ port, ...options }), error => error.status === status, JSON.stringify(options));
    }
    const http = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(http.status, 426);
    const client = await connectDesktopBot({ port });
    client.send(hello("chat-0001", "working"));
    assert.equal((await client.next()).type, "welcome");
    client.send({ type: "state", state: "waiting" });
    client.send({ type: "show" });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(received.map(([, message]) => message.type), ["hello", "state", "show"]);
    client.send({ type: "exec", command: "touch /tmp/x" });
    assert.equal(await client.waitClosed(), 1008, "unknown commands close the connection");
    const silent = await connectDesktopBot({ port });
    assert.equal(await silent.waitClosed(), 1008, "a client must introduce itself first");
    const large = await connectDesktopBot({ port });
    large.send({ ...hello("chat-0002"), title: "x".repeat(20000) });
    assert.equal(await large.waitClosed(), 1009);
  } finally {
    await server.stop();
  }
});
