globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.desktopBot = function (host) {
  "use strict";

  // Links this chat to the one desktop bot on the user's PC. The webview always runs on that PC,
  // even for remote workspaces, so loopback reaches the local app and never the remote server.
  const { vscode, renderFactoryBot, getPreferences } = host;
  const PROTOCOL = "agent-factory-desktop-bot.v1";
  const STATES = ["idle", "drowsy", "sleeping", "working", "waiting", "complete", "error", "offline"];
  let config;
  let socket;
  let linked = false;
  let visible = true;
  let retry = 0;
  let retryTimer;
  let mode = "idle";
  let sent = "";

  function enabled() {
    return !!config && config.enabled;
  }
  function attended() {
    return document.visibilityState === "visible" && document.hasFocus();
  }
  function send(message) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }
  function setLinked(next) {
    const changed = linked !== next;
    linked = next;
    // A hidden desktop bot must not also hide the in-chat bot.
    const active = linked && visible && getPreferences().visible;
    const wasActive = document.documentElement.dataset.desktopBot === "active";
    if (active) document.documentElement.dataset.desktopBot = "active";
    else delete document.documentElement.dataset.desktopBot;
    if (changed) vscode.postMessage({ type: "desktopBot.status", connected: linked, visible });
    if (active !== wasActive) renderFactoryBot();
  }
  function report() {
    if (!linked) return;
    const preferences = getPreferences();
    const state = STATES.includes(mode) ? mode : "idle";
    const key = JSON.stringify([state, attended(), config.title, preferences]);
    if (key === sent) return;
    sent = key;
    send({ type: "state", state, attended: attended(), title: config.title, preferences });
    setLinked(true);
  }
  function schedule() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    if (!enabled()) return;
    // An absent app costs one refused loopback connection per interval, backing off to a minute.
    const delay = Math.min(60000, 2000 * 2 ** Math.min(retry, 5));
    retry++;
    retryTimer = setTimeout(connect, delay);
  }
  function disconnect() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    const current = socket;
    socket = undefined;
    if (current) {
      current.onclose = null;
      if (current.readyState === WebSocket.OPEN) current.send(JSON.stringify({ type: "bye" }));
      current.close();
    }
    sent = "";
    setLinked(false);
  }
  function connect() {
    retryTimer = undefined;
    if (!enabled() || socket) return;
    let next;
    try { next = new WebSocket("ws://127.0.0.1:" + config.port + "/", PROTOCOL); } catch { schedule(); return; }
    socket = next;
    next.onopen = function () {
      sent = "";
      next.send(JSON.stringify({ type: "hello", protocol: 1, clientId: config.clientId, state: STATES.includes(mode) ? mode : "idle",
        attended: attended(), title: config.title, workspace: config.workspace, host: config.host,
        preferences: getPreferences(),
        ...(config.callbackUri ? { callbackUri: config.callbackUri } : {}) }));
    };
    next.onmessage = function (event) {
      // Messages from the desktop bot, not host messages.
      let signal;
      try { signal = JSON.parse(event.data); } catch { return; }
      if (!signal || typeof signal !== "object") return;
      if (signal.type === "welcome" || signal.type === "visibility") {
        retry = 0;
        visible = signal.visible !== false;
        if (linked) vscode.postMessage({ type: "desktopBot.status", connected: true, visible });
        setLinked(true);
        report();
      } else if (signal.type === "open-chat") {
        vscode.postMessage({ type: "desktopBot.reveal" });
      }
    };
    next.onclose = function () {
      if (socket !== next) return;
      socket = undefined;
      sent = "";
      setLinked(false);
      schedule();
    };
  }
  function configure(message) {
    const previous = config;
    config = message;
    if (!enabled()) { disconnect(); return; }
    if (previous && socket && (previous.port !== config.port || previous.clientId !== config.clientId || previous.callbackUri !== config.callbackUri)) disconnect();
    if (socket) { report(); return; }
    retry = 0;
    clearTimeout(retryTimer);
    connect();
  }
  function command(message) {
    if (linked && (message.action === "show" || message.action === "hide")) send({ type: message.action });
  }

  document.addEventListener("af-bot-mode", function (event) {
    const next = event.detail;
    const wasEnabled = enabled();
    mode = next;
    if (!enabled()) { if (wasEnabled) disconnect(); return; }
    if (!wasEnabled) { retry = 0; connect(); return; }
    report();
  });
  for (const name of ["focus", "blur"]) window.addEventListener(name, report);
  document.addEventListener("visibilitychange", report);
  window.addEventListener("pagehide", disconnect);

  return {
    configure, command,
    get linked() { return linked; }
  };
};
