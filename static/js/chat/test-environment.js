globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
/* The AI writes its own environments, scenarios and checks while it works; this tab only shows them.
   The tools they run on (Playwright, Chromium) are detected and installed in the providers tab. */
globalThis.AgentFactoryChat.testEnvironment = function (host) {
  "use strict";
  const { vscode, t } = host;
  const root = document.getElementById("test-environment-settings");
  let settings = { profiles: [], sessions: [] }, busy = false, pending, loaded = false, settingsLoaded = false;
  let error, environmentList, sessionList;
  const tr = key => t("ui.testing." + key);
  const stateKeys = new Set(["starting", "ready", "reviewing", "finished", "failed", "interrupted", "stale", "passed", "unverified", "pending"]);
  const stateLabel = value => value ? stateKeys.has(value) ? tr("state." + value) : value : "—";
  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    if (className) item.className = className;
    return item;
  }
  function request(action) {
    if (busy) return;
    pending = "request-" + Math.random().toString(16).slice(2, 10);
    busy = true;
    error.textContent = "";
    syncBusy();
    vscode.postMessage({ requestId: pending, action, type: "testing.request" });
  }
  function syncBusy() {
    for (const item of root.querySelectorAll("button")) item.disabled = busy;
    root.setAttribute("aria-busy", String(busy));
    root.classList.toggle("test-environment-busy", busy);
  }
  function empty(key) { return node("p", tr(key), "test-environment-empty"); }
  function renderSettings() {
    environmentList.replaceChildren(...settings.profiles.map(item => {
      const environment = item.manifest.environment || {};
      const row = node("div", undefined, "test-environment-row");
      row.dataset.profile = item.id;
      const target = [environment.kind === "vscode" ? "VS Code" : tr(environment.kind), environment.url].filter(Boolean).join(" · ");
      const scenarios = item.manifest.scenarios?.length || 0;
      row.append(node("span", item.manifest.name, "test-environment-name"), node("span", target, "test-environment-meta"), node("span", t("ui.testing.scenarioCount", scenarios), "test-environment-meta"));
      row.title = [item.manifest.name, target, ...(item.manifest.build?.files || [])].join("\n");
      return row;
    }));
    if (!settings.profiles.length) environmentList.append(empty(settingsLoaded ? "empty" : "loading"));
    sessionList.replaceChildren(...settings.sessions.map(item => {
      const row = node("div", undefined, "test-environment-row");
      row.dataset.session = item.session;
      const started = new Date(item.startedAt || ""), known = Number.isFinite(started.getTime());
      row.append(node("span", item.name || item.session, "test-environment-name"), node("span", known ? started.toLocaleString() : "—", "test-environment-meta"));
      for (const [key, property] of [["execution", "executionStatus"], ["automation", "automationVerdict"], ["human", "humanVerdict"]]) {
        // Verdicts name their kind; the bare words alone do not say which review they belong to.
        const state = node("span", (key === "execution" ? "" : tr(key) + " ") + stateLabel(item[property]), "test-environment-state");
        state.dataset.state = item[property] || "";
        state.title = tr(key) + " · " + stateLabel(item[property]);
        row.append(state);
      }
      row.title = item.session;
      return row;
    }));
    if (!settings.sessions.length && settingsLoaded) sessionList.append(empty("noSessions"));
  }
  function receive(message) {
    if (message.requestId !== pending) return;
    busy = message.busy;
    error.textContent = message.error || "";
    if (message.settings) { settings = message.settings; settingsLoaded = true; renderSettings(); }
    syncBusy();
  }
  function section(key, ...children) {
    const box = node("section", undefined, "test-environment-section");
    box.dataset.testSection = key;
    box.append(node("h3", tr(key)), ...children);
    return box;
  }
  // The records are read again whenever the tab opens, so environments and runs the AI added meanwhile appear.
  function initialize() {
    if (!loaded) {
      loaded = true;
      error = node("p", "", "test-environment-error");
      error.setAttribute("role", "alert");
      environmentList = node("div", undefined, "test-environment-list");
      sessionList = node("div", undefined, "test-environment-list");
      renderSettings();
      root.append(error, section("environments", environmentList), section("sessions", sessionList));
    }
    request("load");
  }
  return { open: initialize, receive };
};
