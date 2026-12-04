globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The settings dialog's tabs and bot switches, opened from a chat or the settings home (split from chat.js at
// unit 30). Created where chat.js set them up, so the tabs it removes and the listeners it adds keep their order.
globalThis.AgentFactoryChat.settingsTabs = function (host) {
  "use strict";

  const {
    chatAgentSettings, chatBot, chatShortcuts, chatStatusBar, closeSettingMenu, persist, settingsHome, state,
    statusSettings, vscode
  } = host;

  function openLocalSettings() {
    closeSettingMenu();
    chatAgentSettings.renderGeneralSettings();
    statusSettings.classList.add("is-local");
    statusSettings.hidden = false;
    selectSettingsTab(document.getElementById("settings-tab-general"));
  }
  if (settingsHome) {
    document.getElementById("settings-tab-testing").remove();
    document.getElementById("settings-panel-testing").remove();
  } else {
    // The tool catalog and the developer tab are reached only through the settings home.
    for (const name of ["tools", "developer"]) {
      document.getElementById("settings-tab-" + name).remove();
      document.getElementById("settings-panel-" + name).remove();
    }
  }
  const settingsTabs = [...statusSettings.querySelectorAll("[data-settings-tab]")];
  // The tab order feature (chat/settings-tab-order.js) is handed over by chat.js.
  const settingsTabOrder = host.tabOrder(settingsTabs);
  function selectSettingsTab(tab, focus = true) {
    chatAgentSettings.renderAgentDefaults();
    for (const item of settingsTabs) {
      const selected = item === tab;
      item.setAttribute("aria-selected", String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute("aria-controls")).hidden = !selected;
    }
    chatStatusBar.renderStatusCatalog();
    if (tab.dataset.settingsTab === "testing") host.chatTestEnvironment.open();
    if (tab.dataset.settingsTab === "providers" && !host.chatProviders.providerVersionsRequested) {
      host.chatProviders.providerVersionsRequested = true;
      host.chatProviders.providerCatalog = null;
      host.chatProviders.renderProviderSettings();
      vscode.postMessage({ type: "providers.versions.request" });
      host.chatProviders.detectTestTools();
    }
    if (focus) tab.focus();
  }
  for (const tab of settingsTabs) {
    tab.addEventListener("click", function () { selectSettingsTab(tab); });
    tab.addEventListener("keydown", function (event) {
      const visibleTabs = settingsTabOrder.visibleTabs();
      const index = visibleTabs.indexOf(tab);
      let next;
      if (chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.settingsTabNext)) next = (index + 1) % visibleTabs.length;
      if (chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.settingsTabPrevious)) next = (index + visibleTabs.length - 1) % visibleTabs.length;
      if (chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.settingsTabFirst)) next = 0;
      if (chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.settingsTabLast)) next = visibleTabs.length - 1;
      if (next === undefined) return;
      event.preventDefault();
      selectSettingsTab(visibleTabs[next]);
    });
  }
  document.getElementById("bots-disabled").addEventListener("change", function (event) {
    if (!state.botsAvailable) return;
    state.botsEnabled = !event.target.checked;
    chatBot.renderFactoryBot();
    vscode.postMessage({ type: "bots.configure", enabled: state.botsEnabled });
  });
  for (const [id, key] of [["bot-visible", "botVisible"], ["bot-animations", "botAnimations"]]) {
    const control = document.getElementById(id);
    control.checked = state[key];
    control.addEventListener("change", function () {
      state[key] = control.checked;
      chatBot.renderFactoryBot();
      persist();
    });
  }
  document.getElementById("status-settings-close").addEventListener("click", chatStatusBar.closeStatusSettings);
  statusSettings.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      if (CSS.supports("selector(select:open)") && statusSettings.querySelector("select:open")) return;
      event.preventDefault(); event.stopPropagation(); chatStatusBar.closeStatusSettings();
    }
  });


  return { openLocalSettings, selectSettingsTab };
};
