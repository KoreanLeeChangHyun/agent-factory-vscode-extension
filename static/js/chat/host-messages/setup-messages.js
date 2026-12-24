globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The host's messages about settings, setup and the composer's inputs: agent sets, models, providers, tools,
// attachments, sudo, shell output and notices (split from chat.js at unit 30).
globalThis.AgentFactoryChat.setupMessages = function (host) {
  "use strict";

  const {
    chatAgentSettings, chatAttachments, chatBot, chatImageConverter, chatProviders, chatSecureKeyPicker,
    chatShortcuts, chatStatusBar, chatSudo, chatSyntax, chatTestEnvironment, chatTimeline, chatUserShell,
    chatWorkUnits, currentCapabilities, factoryBot, modelMenu, normalizeAgentFastModes, normalizeCapturedRun,
    normalizeModel, normalizeSettingValue, normalizeStatusItems, persist, prompt, renderRunStatus, renderSettingMenu,
    resetConversationState, safeCount, safeCountOrUndefined, safePercentOrUndefined, safeResetsAtOrUndefined,
    saveComposerSettings, selectSettingsTab, settingOptions, settingsHome, startDocsAudit, state, statusSettings, t,
    uiLocale, updateModeControls, updateRunControls, updateSendButton, vscode
  } = host;

  function receive(message) {
    switch (message.type) {
      case "agent.preset.field.result": {
        const status = chatAgentSettings.presetNode("agent-preset-status");
        status.hidden = !message.error;
        status.textContent = message.error || "";
        break;
      }
      case "agent.preset.result": {
        chatAgentSettings.agentPresetBusy = false;
        if (message.error) {
          chatAgentSettings.pendingPresetName = "";
        }
        const status = chatAgentSettings.presetNode("agent-preset-status"); status.hidden = !message.error; status.textContent = message.error || "";
        if (!message.error && chatAgentSettings.pendingPresetAction === "save") {
          chatAgentSettings.presetNode("agent-preset-create").open = false;
          chatAgentSettings.presetNode("agent-preset-name").value = "";
        }
        if (!message.error && chatAgentSettings.pendingPresetAction === "rename") {
          if (state.agentSettingsScope === "global" && state.agentSettingsSet === chatAgentSettings.presetNode("agent-preset-select").value) state.agentSettingsSet = message.name;
          chatAgentSettings.presetNode("agent-preset-rename").open = false;
          chatAgentSettings.presetNode("agent-preset-rename-name").value = "";
          persist();
          saveComposerSettings();
        }
        chatAgentSettings.pendingPresetAction = "";
        if (!message.error && message.settings && message.name) chatAgentSettings.applyAgentSettingsToChat(message.settings, message.scope, message.name);
        chatAgentSettings.renderAgentDefaults();
        chatAgentSettings.renderAgentPresets();
        break;
      }
      case "usage.accounts":
        host.accountUsage = message.accounts && typeof message.accounts === "object" ? message.accounts : {};
        chatStatusBar.renderStatusBar();
        break;
      case "agent.defaults":
        state.agentDefaults = message.settings;
        if (!state.agentSettingsScope) state.agentSettingsScope = "chat";
        if (state.agentSettingsScope === "global" && !message.settings?.presets?.some(preset => preset.name === state.agentSettingsSet)) {
          // A removed or renamed source must not strand a preserved snapshot behind locked controls.
          state.agentSettingsScope = "chat";
          state.agentSettingsSet = "Chat";
          persist(); saveComposerSettings();
        }
        chatAgentSettings.renderAgentDefaults();
        // Existing chat values are an independent snapshot and do not follow later default changes.
        updateModeControls();
        break;
      case "agent.run.selected":
        if (state.role === "main") break;
        state.capturedRun = normalizeCapturedRun(message.capturedRun, state.agentId);
        updateModeControls(); chatStatusBar.renderStatusBar(); persist();
        break;
      case "host.initialize":
        state.secureMessageIds = [...new Set([...state.secureMessageIds, ...(message.secureMessageIds || [])])];
        const incomingAgentId = typeof message.agentId === "string" ? message.agentId : undefined;
        const sessionBoundaryChanged = Boolean(
          (state.panelId && message.panelId !== state.panelId) ||
          (state.agentId && incomingAgentId !== state.agentId));
        const incomingConversationId = typeof message.conversationId === "string" ? message.conversationId : undefined;
        const conversationBoundaryChanged = sessionBoundaryChanged || Boolean(incomingConversationId && incomingConversationId !== state.conversationId);
        state.agentSettingsVersion = message.agentSettingsVersion === 1 ? 1 : state.agentSettingsVersion;
        state.panelId = message.panelId;
        state.agentId = incomingAgentId;
        state.title = message.title;
        state.role = ["main", "work", "verification"].includes(message.role) ? message.role : "main";
        // An archived chat is history only (사용자님 2026-12-20, message 435c57af): it is read, never written to.
        state.readOnly = message.readOnly === true;
        state.verifiedWorkRunId = typeof message.verifiedWorkRunId === "string" ? message.verifiedWorkRunId : undefined;
        state.capturedRun = state.role === "main" ? undefined : normalizeCapturedRun(message.capturedRun, state.agentId);
        document.body.dataset.agentRole = state.role;
        state.projectName = message.projectName;
        state.workIsolation = message.workIsolation === true;
        state.sessionWorkIsolation = message.sessionWorkIsolation && typeof message.sessionWorkIsolation === "object" ? { ...message.sessionWorkIsolation } : {};
        state.docsAuditSchedule = message.docsAuditSchedule || { interval: message.docsAuditInterval || "off" };
        state.docsAuditInterval = state.docsAuditSchedule.interval;
        state.runtimeAvailable = message.runtimeAvailable === true;
        if (message.resetConversation === true || conversationBoundaryChanged) resetConversationState();
        state.conversationId = incomingConversationId ?? (sessionBoundaryChanged ? undefined : state.conversationId);
        state.capabilities = message.capabilities;
        if (currentCapabilities().diagnostic) chatTimeline.appendNotice("warning", currentCapabilities().diagnostic);
        state.running = message.running === true;
        if (state.chatFeedback === "checking") state.chatFeedback = state.running ? "waiting" : "ready";
        else if (state.running && (message.resetConversation === true || conversationBoundaryChanged || !state.chatFeedback)) state.chatFeedback = "waiting";
        if (!state.running) state.cancellationRequested = false;
        state.model = normalizeModel(message.model);
        state.agentModels = message.agentModels || state.agentModels || {};
        state.agentFastModes = normalizeAgentFastModes(message.agentFastModes || state.agentFastModes, message.modelFastModes);
        state.reasoning = normalizeSettingValue(message.reasoning, settingOptions.reasoning);
        state.agentSettingsScope = ["global", "project", "chat"].includes(message.agentSettingsScope) ? message.agentSettingsScope : state.agentSettingsScope;
        state.agentSettingsSet = typeof message.agentSettingsSet === "string" && message.agentSettingsSet.trim() ? message.agentSettingsSet.trim() : state.agentSettingsSet;
        state.businessMode = "normal";
        state.maestroMode = state.role === "main" && message.maestroMode === true;
        state.taskMode = "direct";
        state.fastMode = message.fastMode === true;
        state.workLoopMode = false;
        if (!conversationBoundaryChanged && message.resetConversation !== true) {
          state.contextUsedTokens = safeCountOrUndefined(message.contextUsedTokens);
          state.contextWindowTokens = safeCountOrUndefined(message.contextWindowTokens);
          state.weeklyUsedPercent = safePercentOrUndefined(message.weeklyUsedPercent);
          state.fiveHourUsedPercent = safePercentOrUndefined(message.fiveHourUsedPercent);
          state.weeklyResetsAt = safeResetsAtOrUndefined(message.weeklyResetsAt);
          state.fiveHourResetsAt = safeResetsAtOrUndefined(message.fiveHourResetsAt);
        }
        state.queueCount = safeCount(message.queueCount);
        if (Array.isArray(message.pendingMessageIds)) {
          for (const item of state.pendingRequests || []) {
            if (message.pendingMessageIds.includes(item.id)) { item.rejected = false; item.hostAcknowledged = true; }
          }
        }
        if (state.running && Number.isFinite(message.runStartedAt)) {
          state.runStartedAt = message.runStartedAt;
        } else if (state.running && !state.runStartedAt) {
          state.runStartedAt = Date.now();
        } else if (!state.running) {
          state.runStartedAt = undefined;
        }
        state.botsAvailable = message.botsAvailable !== false;
        state.companionAvailable = message.companionAvailable !== false;
        if (!state.companionAvailable) chatBot.companionSnapshot = undefined;
        factoryBot.classList.toggle("sd-companion", state.companionAvailable);
        chatBot.botMenu.querySelectorAll("[data-companion-action]").forEach(button => { button.hidden = false; });
        state.botsEnabled = state.botsAvailable && message.botsEnabled !== false;
        document.getElementById("settings-tab-bot").style.display = state.botsAvailable ? "" : "none";
        chatShortcuts.renderShortcuts();
        chatBot.receiveBotCharacter(message);
        if (typeof message.botDefaultPrompt === "string") chatBot.botDefaultPrompt = message.botDefaultPrompt;
        chatBot.receiveBotPrompt(message.botPrompt);
        if (typeof message.botModel === "string") chatBot.botModelSaved = message.botModel;
        chatBot.renderBotModels();
        state.statusItems = normalizeStatusItems(message.statusItems);
        state.performerStatusItems = Array.isArray(message.performerStatusItems) ? normalizeStatusItems(message.performerStatusItems) : undefined;
        host.hostInitialized = true;
        updateModeControls();
        vscode.postMessage({ type: "providers.request" });
        if (state.agentId && state.role === "main") vscode.postMessage({ type: "goal.control", action: "get" });
        chatTimeline.renderTimeline();
        chatStatusBar.renderStatusBar();
        chatStatusBar.renderStatusCatalog();
        updateRunControls();
        persist();
        // The conversation or settings are drawn: the tab's loading screen ends here.
        globalThis.AgentFactoryPageLoader?.ready();
        break;
      case "syntax.theme":
        void chatSyntax.updateSyntaxTheme(message.selection || {});
        break;
      case "worktree.created":
        chatWorkUnits.receiveUnitCreated(message);
        break;
      case "deploy.targets":
        chatWorkUnits.receiveDeployTargets(message);
        break;
      case "deploy.status":
        chatWorkUnits.receiveDeployStatus(message);
        break;
      case "worktree.repositories":
        chatWorkUnits.receiveUnitRepositories(message);
        break;
      case "composer.prefill":
        prompt.value = message.text;
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
        break;
      case "worktree.updated":
        chatWorkUnits.receiveWorktree(message);
        chatStatusBar.renderStatusBar();
        break;
      case "branch.updated":
        state.branch = typeof message.branch === "string" ? message.branch : undefined;
        chatStatusBar.renderStatusBar();
        break;
      case "goal.updated":
        host.nativeGoal = message.goal || null;
        host.goalError = message.error;
        updateModeControls();
        persist();
        break;
      case "capabilities.updated":
        state.capabilities = message.capabilities;
        updateModeControls();
        // The conversation's provider decides which model routes remain selectable.
        if (host.openSettingId === "model") renderSettingMenu("model", modelMenu);
        break;
      case "workIsolation.updated":
        if (message.agentId) state.sessionWorkIsolation = { ...state.sessionWorkIsolation, [message.agentId]: message.value === true };
        else state.workIsolation = message.value === true;
        updateModeControls();
        break;
      case "docsAudit.updated":
        state.docsAuditSchedule = { interval: message.interval, time: message.time, weekday: message.weekday, hours: message.hours };
        state.docsAuditInterval = message.interval;
        state.docsAuditPending = false;
        chatAgentSettings.renderGeneralSettings();
        break;
      case "docsAudit.due":
        state.docsAuditRequest = (message.requests || {})[uiLocale()] || (message.requests || {}).en || "";
        state.docsAuditPending = state.role === "main" && state.docsAuditInterval !== "off" && Boolean(state.docsAuditRequest);
        startDocsAudit();
        break;
      case "providers.status":
        chatProviders.receiveProviders(message);
        break;
      case "providers.auth":
        chatProviders.receiveAuth(message);
        break;
      case "providers.setup.state":
        chatProviders.receiveSetup(message);
        break;
      case "testing.state":
        chatTestEnvironment.receive(message);
        break;
      case "providers.testTools":
        chatProviders.receiveTestTools(message);
        break;
      case "providers.catalog":
        chatProviders.providerCatalog = message.catalog;
        chatProviders.providerVersionsRequested = false;
        chatProviders.renderProviderSettings();
        break;
      case "runtime.updated":
        state.runtimeAvailable = message.runtimeAvailable === true;
        if (message.capabilities) state.capabilities = message.capabilities;
        updateModeControls();
        updateSendButton();
        chatStatusBar.renderStatusBar();
        break;
      case "models.list":
        if (Array.isArray(message.models)) {
          chatAgentSettings.setFallbackModels(message.fallbacks, message.roleFallback);
          chatAgentSettings.setFastProviders(message.fastProviders);
          chatBot.botModelOptions = message.models.filter(model => /^(gpt-|codex-|claude-)[A-Za-z0-9._-]+$/.test(model));
          chatBot.renderBotModels();
          settingOptions.model = ["", ...new Set(message.models.map(normalizeModel).filter(Boolean))];
          if (settingsHome) chatAgentSettings.renderGeneralSettings();
          if (host.openSettingId === "model") {
            renderSettingMenu("model", modelMenu);
          }
        }
        break;
      case "attachment.conversionResult":
        chatImageConverter.showConversionResult(message);
        break;
      case "attachment.encode":
        void chatAttachments.encodeAttachmentImage(message);
        break;
      case "attachments.add":
        if (Array.isArray(message.attachments)) {
          chatAttachments.completeUriDrop(message.requestId, message.attachments);
        }
        break;
      case "attachments.restored":
        if (Array.isArray(message.attachments)) {
          const composer = message.attachments.filter(function (item) { return item.target === "composer"; });
          if (composer.length) chatAttachments.addAttachments(composer.map(function ({ target, ...item }) { return item; }));
          for (const restored of message.attachments.filter(function (item) { return item.target === "history"; })) {
            for (const event of [...state.timeline, ...state.pendingRequests]) {
              if (!Array.isArray(event.attachments)) continue;
              event.attachments = event.attachments.map(function (item) {
                if (item.id !== restored.id) return item;
                const { target, ...attachment } = restored;
                return attachment;
              });
            }
          }
          chatTimeline.renderTimeline();
          persist();
        }
        break;
      case "attachment.rejected": {
        chatAttachments.finishImageUpload(message.id);
        const rejected = state.attachments.find(function (item) { return item.id === message.id; });
        if (rejected?.previewUri?.startsWith("blob:")) URL.revokeObjectURL(rejected.previewUri);
        state.attachments = state.attachments.filter(function (item) { return item.id !== message.id; });
        chatAttachments.renderAttachments();
        updateSendButton();
        persist();
        break;
      }
      case "image.resolved":
        for (const img of document.querySelectorAll("img[data-local-image]")) {
          if (img.dataset.localImage !== message.href) continue;
          if (message.src && /^data:image\/(png|jpeg|gif|webp);base64,/.test(message.src)) img.src = message.src;
          else { img.alt = t("image.unavailable", img.alt || t("image.default")); }
        }
        break;
      case "sudo.challenge":
        chatSudo.openSudoPanel(message);
        break;
      case "sudo.closed":
        chatSudo.closeSudoPanel();
        break;
      case "secret.entries":
        chatSecureKeyPicker.receive(message);
        break;
      case "settings.open": {
        if (!settingsHome) { vscode.postMessage({ type: "control.home.settings", section: message.section }); break; }
        statusSettings.hidden = false;
        const tab = document.getElementById("settings-tab-" + message.section);
        if (tab && !statusSettings.hidden) selectSettingsTab(tab);
        break;
      }
      case "shell.started":
      case "shell.output":
      case "shell.finished":
        chatUserShell.receiveShell(message);
        break;
      case "host.notice":
        if (message.level === "error") {
          state.cancellationRequested = false;
          renderRunStatus();
          chatStatusBar.renderStatusBar();
          chatBot.botOutcome = "failed"; chatBot.renderFactoryBot();
        }
        chatTimeline.appendNotice(message.level, message.text, message.localization?.text);
        // A failure before the first data replaces the loading screen with the chat's own error notice.
        if (message.level === "error") globalThis.AgentFactoryPageLoader?.ready();
        break;
      case "status.updated":
        if (Array.isArray(message.items)) {
          state.statusItems = normalizeStatusItems(message.items);
          if (Array.isArray(message.performerItems)) state.performerStatusItems = normalizeStatusItems(message.performerItems);
          chatStatusBar.renderStatusBar();
          chatStatusBar.renderStatusCatalog();
          persist();
        }
        break;
      default:
        return false;
    }
    return true;
  }

  return { receive };
};
