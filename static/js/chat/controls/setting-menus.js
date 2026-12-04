globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Conversation clearing and the composer's setting menus: rendering, keys, closing and the execution mode names
// (split from chat.js at unit 30).
globalThis.AgentFactoryChat.settingMenus = function (host) {
  "use strict";

  const {
    modelButton, modelMenu, t, updateSendButton, vscode
  } = host;

  function setConversationClearing(busy) {
    // The clear button spins while clearing; its label carries the status for assistive technology.
    host.conversationClearing = busy;
    updateConversationClearControl();
    updateSendButton();
  }

  function updateConversationClearControl() {
    const clear = document.getElementById("conversation-clear-button");
    // A conductor chat resets one owner at a time from the owner window, never the whole chat (Human 2026-11-15, message fcda0521).
    clear.hidden = host.state.conductorChat === true;
    clear.disabled = host.state.conductorChat === true;
    clear.title = t(host.conversationClearing ? "ui.clearing.conversation" : "ui.clear.conversation");
    clear.setAttribute("aria-label", clear.title);
    clear.setAttribute("aria-busy", String(host.conversationClearing));
    clear.onclick = function () {
      if (host.conversationClearing) return;
      setConversationClearing(true);
      vscode.postMessage({ type: "conversation.clear" });
    };
  }

  function resetConversationState() {
    host.state.chatFeedback = undefined;
    host.state.historyFeedback = undefined;
    host.state.historyPageOperation = undefined;
    host.state.historyPageError = undefined;
    host.state.historyNextBefore = undefined;
    host.timelineEndId = undefined;
    host.chatTimeline.messageViewStates.clear();
    host.state.guidanceExpanded = [];
    host.state.timeline = [];
    host.state.messageRoutes = {};
    host.state.taskFlows = [];
    host.state.pendingRequests = [];
    host.state.recoveredRequest = undefined;
    host.state.startedMessageIds = [];
    host.state.pendingDecisionRunId = undefined;
    host.state.decisionSubmitting = false;
    host.state.queueCount = 0;
    host.state.contextUsedTokens = undefined;
    host.state.contextWindowTokens = undefined;
    host.state.weeklyUsedPercent = undefined;
    host.state.fiveHourUsedPercent = undefined;
    host.state.weeklyResetsAt = undefined;
    host.state.fiveHourResetsAt = undefined;
    host.state.childAgents = [];
    host.state.workflows = [];
    host.state.workUnitsKnown = false;
    host.state.workUnits = { activeUnits: 0, workActive: 0, verificationActive: 0, totalCalled: 0 };
    host.nativeGoal = null;
    host.goalError = undefined;
    host.followLatest = true;
  }

  function renderSettingMenu(setting, menu) {
    if (setting === "model") {
      host.chatStatusBar.closeStatusSettings();
      host.chatAgentSettings.renderModelSettings(menu);
    }
    else if (setting === "worktree") { host.chatWorkUnits.renderWorktree(); vscode.postMessage({ type: "worktree.repositories" }); }
  }

  function executionModeExplanation(mode) {
    return ({
      "cli-default": t("ui.inherit.the.current.session.or.cli.permission.policy"),
      "workspace-write": t("ui.allow.writes.within.the.workspace.other.actions.follow.the.host.approval.policy"),
      "danger-full-access": t("ui.allow.filesystem.access.outside.the.workspace.approvals.still.follow.the.host.policy"),
      bypass: ""
    })[mode] ?? t("ui.use.the.host.permission.policy");
  }

  function createModeIcon(pathData, className) {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.classList.add(className);
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    icon.append(path);
    return icon;
  }

  function handleSettingMenuKeydown(event) {
    const options = Array.from(event.currentTarget.closest(".setting-menu").querySelectorAll(".setting-option:not(:disabled)")).filter(option => !option.closest("[hidden]"));
    const index = options.indexOf(event.currentTarget);
    let target;
    if (event.key === "ArrowDown") {
      target = options[(index + 1) % options.length];
    } else if (event.key === "ArrowUp") {
      target = options[(index - 1 + options.length) % options.length];
    } else if (event.key === "Home") {
      target = options[0];
    } else if (event.key === "End") {
      target = options.at(-1);
    } else {
      return;
    }
    event.preventDefault();
    target?.focus();
  }

  function closeSettingMenu(restoreFocus) {
    if (!host.openSettingId) {
      return;
    }
    const button = settingButton(host.openSettingId);
    const menu = settingMenu(host.openSettingId);
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    host.openSettingId = undefined;
    if (restoreFocus) {
      button.focus();
    }
  }

  function settingButton(setting) { return setting === "model" ? modelButton : host.chatWorkUnits.worktreeButton; }
  function settingMenu(setting) { return setting === "model" ? modelMenu : host.chatWorkUnits.worktreeMenu; }

  function executionModeName(mode) {
    return ({
      "read-only": t("ui.read.only"),
      "cli-default": host.state.agentId ? t("ui.keep.current.policy") : t("ui.cli.default"),
      "workspace-write": t("ui.workspace.write"),
      "danger-full-access": t("ui.full.access"),
      "bypass": t("ui.bypass")
    })[mode] || (host.state.agentId ? t("ui.keep.current.policy") : t("ui.cli.default"));
  }


  return { closeSettingMenu, createModeIcon, executionModeExplanation, executionModeName, handleSettingMenuKeydown, renderSettingMenu, resetConversationState, setConversationClearing, settingButton, settingMenu, updateConversationClearControl };
};
