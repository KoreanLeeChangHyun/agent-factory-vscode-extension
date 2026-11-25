/* Reuse the existing settings presenter in a configuration-only document. The host independently enforces this boundary. */
globalThis.AgentFactorySettingsHome = {
  canPost(message) {
    if (!message || typeof message.type !== "string") return false;
    if (message.type === "agent.preset") return message.scope === "global" && ["save", "update", "rename", "delete", "default"].includes(message.action);
    if (message.type === "agent.preset.field" || message.type === "agent.preset.fast") return message.scope === "global";
    return ["client.ready", "client.log", "debug.report", "host.dialog.result", "control.view.open", "control.home.settings",
      "general.set", "docsAudit.set", "workIsolation.set", "models.request", "testing.request", "status.reorder",
      "providers.request", "providers.detect", "providers.configure", "providers.pick", "providers.updateMode.select", "providers.update", "providers.cli.install",
      "providers.auth.request", "providers.login", "providers.versions.request", "providers.setup", "providers.dependencies.detect", "providers.dependencies.configure", "providers.dependencies.pick", "providers.testTools.detect", "providers.testTools.setup", "providers.managed.install",
      "bots.configure", "bot.character.save", "bot.model.save", "bot.prompt.save", "tools.request", "image.tool.save", "image.tool.reveal", "developer.apply", "developer.reload"].includes(message.type);
  },
  mount(host) {
    const { vscode, state, selectTab, saved, persist, t } = host;
    document.body.classList.add("settings-home");
    const root = document.getElementById("control-launcher"), settings = document.getElementById("status-settings");
    const feedback = document.createElement("p"); feedback.id = "control-settings-feedback"; feedback.hidden = true; feedback.setAttribute("role", "alert");
    document.getElementById("control-home-settings").append(feedback, settings);
    settings.hidden = false;
    const home = globalThis.AgentFactoryControlHome({ container: root, vscode, t, projectRoot: saved?.projectRoot });
    home.setVisible(true);
    // The plugin's agent-facing tool catalog, read only; it loads the first time its tab opens.
    const toolCatalog = globalThis.AgentFactoryControlTools({ container: document.getElementById("tool-catalog-settings"), vscode, t });
    const showTools = name => toolCatalog.setVisible(name === "tools");
    // Hidden until the host reports the Agent Factory source workspace.
    const developerTools = globalThis.AgentFactoryDeveloperTools({ container: document.getElementById("developer-tools"), tab: document.getElementById("settings-tab-developer"), vscode, t });
    // Configuration categories retain their controls and save handlers.
    const tabs = [...settings.querySelectorAll("[data-settings-tab]")];
    const tablist = settings.querySelector('[role="tablist"]');
    // The shared icon set (static/js/icon-set.js) for each settings tab.
    const shared = globalThis.AgentFactoryIcons.paths;
    const icons = { general: shared.settings, agents: shared.performers, providers: shared.providers, tools: shared.tools, status: shared.status, bot: shared.bot, developer: shared.build };
    for (const tab of tabs) {
      if (!icons[tab.dataset.settingsTab]) continue;
      const key = tab.dataset.i18n, label = t(key);
      tab.removeAttribute("data-i18n"); tab.dataset.i18nTitle = key;
      tab.dataset.i18nAriaLabel = key;
      tab.setAttribute("aria-label", label); tab.title = label;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
      const path = document.createElementNS(svg.namespaceURI, "path"); path.setAttribute("d", icons[tab.dataset.settingsTab]); svg.append(path);
      const caption = document.createElement("span"); caption.className = "settings-tab-caption"; caption.dataset.i18n = key; caption.textContent = label;
      tab.replaceChildren(svg, caption);
    }
    const orientation = () => tablist.setAttribute("aria-orientation", getComputedStyle(tablist).flexDirection === "column" ? "vertical" : "horizontal");
    orientation();
    const observer = new ResizeObserver(orientation); observer.observe(tablist);
    window.addEventListener("pagehide", () => observer.disconnect(), { once: true });
    const available = tab => tab && tab.dataset.settingsTab !== "keyboard" && !tab.hidden && getComputedStyle(tab).display !== "none";
    const choose = (name, focus = false) => {
      const tab = tabs.find(item => item.dataset.settingsTab === name && available(item)) || tabs.find(item => item.dataset.settingsTab === "general");
      selectTab(tab, focus); state.homeSettingsSection = tab.dataset.settingsTab; persist();
      if (tab.dataset.settingsTab === "agents") vscode.postMessage({ type: "models.request" });
      showTools(tab.dataset.settingsTab);
    };
    let restoreSection = saved?.homeSettingsSection;
    choose(restoreSection || "general");
    for (const tab of tabs) tab.addEventListener("click", () => { restoreSection = undefined; state.homeSettingsSection = tab.dataset.settingsTab; persist(); if (tab.dataset.settingsTab === "agents") vscode.postMessage({ type: "models.request" }); showTools(tab.dataset.settingsTab); });
    settings.querySelector('[role="tablist"]').addEventListener("keydown", event => {
      if (event.altKey || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      const visible = [...tablist.querySelectorAll("[data-settings-tab]")].filter(available), index = visible.indexOf(document.activeElement);
      if (index < 0) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const next = event.key === "Home" ? 0 : event.key === "End" ? visible.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length;
      choose(visible[next].dataset.settingsTab, true);
    }, true);
    root.addEventListener("click", event => {
      const button = event.target.closest("button[data-control-open]");
      if (button) vscode.postMessage({ type: "control.view.open", view: button.dataset.controlOpen });
    });
    window.addEventListener("message", ({ data }) => {
      if (data.type === "control.center.project") { state.projectRoot = data.projectRoot; persist(); }
      home.receive(data);
      toolCatalog.receive(data);
      developerTools.receive(data);
      if (data.type === "host.initialize" && restoreSection) { choose(restoreSection); restoreSection = undefined; }
      if (data.type === "host.notice" && ["error", "warning"].includes(data.level)) { feedback.textContent = data.text; feedback.hidden = false; }
      if (["general.updated", "agent.preset.result", "agent.preset.field.result", "bot.prompt.saved", "bot.model.saved"].includes(data.type) && !data.error && !data.failed) feedback.hidden = true;
      if (data.type === "settings.open") choose(data.section, true);
    });
    document.title = t("control.home");
  }
};
