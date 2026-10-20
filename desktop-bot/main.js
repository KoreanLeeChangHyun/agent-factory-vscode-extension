"use strict";
/** One Agent Factory bot for the user's whole desktop. Run it on the PC that shows VS Code;
 *  chat webviews (local UI even for remote workspaces) connect over loopback. */

const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, screen, session, shell } = require("electron");
const { BridgeServer } = require("./bridge-server");
const { BotHub } = require("./bot-hub");
const { bridgePort, parseCallbackUri } = require("./protocol");
const { clampToArea, fits, restorePosition, readState, writeState } = require("./placement");
const { extensionRoot, loadBotSvg } = require("./artwork");

const SIZE = { width: 120, height: 112 };
const environment = process.env;
if (environment.AGENT_FACTORY_DESKTOP_BOT_USER_DATA) app.setPath("userData", path.resolve(environment.AGENT_FACTORY_DESKTOP_BOT_USER_DATA));
// Electron cannot keep windows on top or read/set global positions on Wayland (BaseWindow docs);
// XWayland keeps both behaviours. An explicit --ozone-platform choice is respected.
if (process.platform === "linux" && environment.WAYLAND_DISPLAY && !app.commandLine.hasSwitch("ozone-platform"))
  app.commandLine.appendSwitch("ozone-platform", "x11");

function log(event, detail = {}) {
  const line = JSON.stringify({ at: new Date().toISOString(), source: "desktop-bot", event, ...detail });
  console.log(line);
  if (environment.AGENT_FACTORY_DESKTOP_BOT_LOG) fs.appendFile(environment.AGENT_FACTORY_DESKTOP_BOT_LOG, line + "\n", () => {});
}

if (!app.requestSingleInstanceLock()) {
  // The primary instance receives "second-instance" and shows its bot instead.
  log("duplicate-instance", { pid: process.pid });
  app.quit();
} else {
  start();
}

function start() {
  const hub = new BotHub();
  const statePath = path.join(app.getPath("userData"), "desktop-bot-state.json");
  const korean = () => app.getLocale().toLowerCase().startsWith("ko");
  const words = () => korean()
    ? { show: "봇 표시", hide: "봇 숨기기", quit: "종료", none: "연결된 채팅 없음", idle: "대기", rest: "쉬는 중", offline: "오프라인",
      waiting: "확인 요청", error: "확인 필요", working: "작업 중", complete: "완료" }
    : { show: "Show bot", hide: "Hide bot", quit: "Quit", none: "No chat connected", idle: "Ready", rest: "Resting", offline: "Offline",
      waiting: "Needs reply", error: "Needs attention", working: "Working", complete: "Done" };
  let window, tray, bridgeError, visible = !process.argv.includes("--hidden"), dragOrigin, saveTimer;
  let windowReady = false, displayed;

  const bridge = new BridgeServer({ port: bridgePort(environment) });

  function publish() {
    const summary = hub.summary(app.getLocale(), bridgeError);
    if (window && !window.isDestroyed()) window.webContents.send("bot:summary", summary);
    applyVisibility(summary);
    tray?.setToolTip("Agent Factory Bot" + (summary.label ? " · " + summary.label : ""));
    return summary;
  }

  function desktopVisible() {
    return visible && hub.summary(app.getLocale(), bridgeError).visible;
  }

  function applyVisibility(summary) {
    const next = visible && summary.visible;
    if (!windowReady || !window || window.isDestroyed() || next === displayed) return;
    displayed = next;
    if (next) { window.showInactive(); window.setAlwaysOnTop(true, "floating"); } else window.hide();
    bridge.broadcast({ type: "visibility", visible: next });
    updateTray();
    log(next ? "shown" : "hidden", { reason: "visibility", settingsVisible: summary.visible });
  }

  function setVisible(next, reason) {
    visible = next;
    publish();
    log("visibility-requested", { reason, visible: desktopVisible() });
  }

  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!window || window.isDestroyed()) return;
      const [x, y] = window.getPosition();
      try { writeState(statePath, { x, y }); } catch (error) { log("state-save-failed", { message: error.message }); }
    }, 300);
  }

  function settleOnDisplay() {
    if (!window || window.isDestroyed()) return;
    const [x, y] = window.getPosition();
    const area = screen.getDisplayMatching({ x, y, ...SIZE }).workArea;
    const next = fits(area, SIZE) ? clampToArea({ x, y }, area, SIZE) : { x, y };
    if (next.x !== x || next.y !== y) window.setPosition(next.x, next.y);
    saveSoon();
  }

  function stateWord(state) {
    const text = words();
    return text[state] || (state === "drowsy" || state === "sleeping" ? text.rest : text.idle);
  }

  function openChat(client) {
    if (!client) {
      window?.webContents.send("bot:notice", words().none);
      return;
    }
    hub.acknowledge(client.connectionId);
    const delivered = bridge.send(client.connectionId, { type: "open-chat" });
    // VS Code routes its own callback URI to the window that created it and brings that window forward.
    const callback = parseCallbackUri(client.callbackUri);
    if (callback) shell.openExternal(callback).catch(error => log("callback-failed", { message: error.message }));
    log("open-chat", { client: client.clientId, host: client.host, delivered, callback: !!callback });
    publish();
  }

  function popupMenu() {
    const text = words();
    const chats = hub.list().map(client => ({
      label: `${client.title}${client.workspace ? " · " + client.workspace : ""} — ${stateWord(client.effective)}`,
      click: () => openChat(client)
    }));
    Menu.buildFromTemplate([...(chats.length ? chats : [{ label: text.none, enabled: false }]),
      { type: "separator" },
      { label: text.hide, click: () => setVisible(false, "menu") },
      { label: text.quit, click: () => app.quit() }]).popup({ window });
  }

  function updateTray() {
    if (!tray) return;
    const text = words();
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: desktopVisible() ? text.hide : text.show, click: () => setVisible(!desktopVisible(), "tray") },
      { label: text.quit, click: () => app.quit() }]));
  }

  bridge.on("message", (id, message) => {
    if (message.type === "hello") {
      const replaced = hub.hello(id, message);
      if (replaced) bridge.close(replaced, 4000);
      bridge.send(id, { type: "welcome", protocol: 1, visible: desktopVisible() });
      log("chat-connected", { connection: id, client: message.clientId, host: message.host, replaced, chats: hub.clients.size });
    } else if (message.type === "state") {
      hub.update(id, message);
    } else if (message.type === "show" || message.type === "hide") {
      setVisible(message.type === "show", "chat");
    }
    publish();
  });
  bridge.on("disconnect", id => {
    hub.remove(id);
    log("chat-disconnected", { connection: id, chats: hub.clients.size });
    publish();
  });

  app.on("second-instance", () => {
    log("second-instance");
    setVisible(true, "second-instance");
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    clearTimeout(saveTimer);
    if (window && !window.isDestroyed()) {
      const [x, y] = window.getPosition();
      try { writeState(statePath, { x, y }); } catch { /* best effort on exit */ }
    }
    void bridge.stop();
    log("quit");
  });

  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    try {
      await bridge.start();
      log("bridge-listening", { host: bridge.host, port: bridge.port });
    } catch (error) {
      bridgeError = error.code || error.message;
      log("bridge-failed", { port: bridge.port, message: error.message });
    }
    let artwork;
    try { artwork = loadBotSvg(); } catch (error) { log("artwork-failed", { message: error.message }); app.exit(1); return; }
    const position = restorePosition(readState(statePath), screen.getAllDisplays(), SIZE);
    window = new BrowserWindow({ ...SIZE, ...position, frame: false, transparent: true, resizable: false,
      alwaysOnTop: true, skipTaskbar: true, hasShadow: false, fullscreenable: false, maximizable: false,
      minimizable: false, show: false, title: "Agent Factory Bot", backgroundColor: "#00000000",
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true,
        nodeIntegration: false, spellcheck: false } });
    window.setAlwaysOnTop(true, "floating");
    if (process.platform !== "win32") window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    window.webContents.on("will-navigate", event => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("did-finish-load", () => { window.webContents.send("bot:artwork", artwork); publish(); });
    window.once("ready-to-show", () => {
      windowReady = true;
      publish();
      const [x, y] = window.getPosition();
      log("window-shown", { x, y, visible, displays: screen.getAllDisplays().map(display => ({ id: display.id, primary: display.id === screen.getPrimaryDisplay().id,
          bounds: display.bounds, workArea: display.workArea, scale: display.scaleFactor })), platform: process.platform,
        ozone: app.commandLine.getSwitchValue("ozone-platform") || undefined });
    });
    window.on("moved", saveSoon);
    window.loadFile(path.join(__dirname, "index.html"));
    for (const event of ["display-removed", "display-added", "display-metrics-changed"]) screen.on(event, settleOnDisplay);
    try {
      const icon = nativeImage.createFromPath(path.join(extensionRoot, "static", "images", "agent-factory.png")).resize({ width: 16, height: 16 });
      tray = new Tray(icon);
      tray.on("click", () => setVisible(!desktopVisible(), "tray"));
      updateTray();
    } catch (error) {
      // Some Linux desktops have no status area; showing again still works by launching the app again.
      log("tray-unavailable", { message: error.message });
    }
    publish();
  });

  const fromBot = handler => (event, ...args) => {
    if (window && event.sender === window.webContents) handler(...args);
  };
  ipcMain.on("bot:drag-start", fromBot(() => { dragOrigin = window.getPosition(); }));
  ipcMain.on("bot:drag-move", fromBot((dx, dy) => {
    if (!dragOrigin || !Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > 1e5 || Math.abs(dy) > 1e5) return;
    window.setPosition(Math.round(dragOrigin[0] + dx), Math.round(dragOrigin[1] + dy));
  }));
  ipcMain.on("bot:drag-end", fromBot(() => { dragOrigin = undefined; settleOnDisplay(); }));
  ipcMain.on("bot:click", fromBot(() => openChat(hub.target())));
  ipcMain.on("bot:menu", fromBot(popupMenu));
}
