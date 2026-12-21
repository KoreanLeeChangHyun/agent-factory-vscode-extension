globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The composer's controls and the route a message takes: send and stop, Fast and isolation buttons, the chat role,
// the setting menus' opening, the prompt height and the saved composer settings (split from chat.js at unit 30).
globalThis.AgentFactoryChat.composerControls = function (host) {
  "use strict";

  const {
    chatShell, embeddedChat, emptyState, fastModeButton, fastModeSetting, fastModeValue, goalSendIcon,
    modelButton, modelLabel, modelMenu, panelBar, prompt, promptSurface,
    reasoningDisplayLabel, sendButton, sendIcon, settingsHome, stopIcon, t, timeline, vscode, workIsolationButton
  } = host;
  // The run record a default model chip names (lastRunExecution), declared before any render can read it.
  let chipRun;

  // A due periodic documents check waits until this Main chat is idle, then goes to the read-only Explorer.
  // The pending flag is not persisted: the host offers a due check again after a reload.
  function startDocsAudit() {
    if (!host.state.docsAuditPending || host.state.readOnly === true || host.state.docsAuditInterval === "off" || host.state.running || !host.state.runtimeAvailable || !host.state.capabilities || !orchestrateAvailable()) return;
    host.state.docsAuditPending = false;
    if (host.chatComposer.submit("orchestrate", "normal", false, host.state.docsAuditRequest, true) === true) {
      vscode.postMessage({ type: "docsAudit.started", messageId: host.state.pendingRequests.at(-1)?.id });
    }
  }

  // The session whose own Work isolation value the composer shows: the owner chat's own session (design-main-chat 29.7).
  function isolationSession() {
    return host.state.role === "main" ? host.state.agentId : undefined;
  }
  // A new owner chat starts with Work isolation on (사용자님 2026-12-20, "최신 흐름 2"); its first message makes that
  // the chat's own value. A chat that already had a session and no own value keeps the project's value.
  const ownerChat = () => host.state.role === "main" && host.state.readOnly !== true;
  function newChatIsolation() {
    return host.state.newChatWorkIsolation !== false;
  }

  // A session without its own value, and every other chat, use the project's value.
  function workIsolationValue() {
    const session = isolationSession();
    const own = session ? host.state.sessionWorkIsolation?.[session] : undefined;
    if (typeof own === "boolean") return own;
    if (ownerChat() && !host.state.agentId) return newChatIsolation();
    return host.state.workIsolation === true;
  }
  // The new chat's session is bound by its first message: keep the value that message was sent with as the chat's own.
  globalThis.addEventListener?.("message", event => {
    const message = event.data;
    const value = host.state.newChatWorkIsolationSent;
    if (message?.type !== "session.bound" || typeof message.agentId !== "string" || !ownerChat() || typeof value !== "boolean") return;
    delete host.state.newChatWorkIsolationSent;
    delete host.state.newChatWorkIsolation;
    if (typeof host.state.sessionWorkIsolation?.[message.agentId] === "boolean") return;
    host.state.sessionWorkIsolation = { ...host.state.sessionWorkIsolation, [message.agentId]: value };
    vscode.postMessage({ type: "workIsolation.set", value, agentId: message.agentId });
  });

  function workIsolationActive() {
    // The first message of a new owner chat: the session it binds keeps the value shown as its own.
    if (ownerChat() && !host.state.agentId) host.state.newChatWorkIsolationSent = workIsolationValue();
    return workIsolationValue() && currentCapabilities().workIsolation === true;
  }

  function orchestrateAvailable() {
    return host.state.role === "main" && currentCapabilities().taskModes?.includes("orchestrate") === true;
  }

  // The route ordinary Enter/send uses: an owner works directly; only the periodic documents check takes its own route.
  function enterAction() {
    return "direct";
  }

  // Whether a message on this route runs with the owner's (direct) settings.
  function singleSettings(action = enterAction()) {
    return action === "direct";
  }

  function updateSendButton() {
    sendButton.disabled = host.conversationClearing || host.state.attachments.some(attachment => attachment.pending) || !host.state.runtimeAvailable || !host.state.capabilities || Boolean(host.chatWorkUnits.conversationWorktree?.worktree?.workUnit && host.chatWorkUnits.conversationWorktree.worktree.phase === "merged");
  }

  function updateRunControls() {
    host.chatWorkUnits.renderWorktree();
    host.chatPendingQueue.renderPendingQueue();
    updateExecutionControl();
    updateComposerControls();
    host.renderRunStatus();
    // A finished answer may change what a default model chip names (its run record).
    if (!host.state.running && lastRunExecution() !== chipRun) updateModeControls();
  }

  // Draft edits affect send/recovery controls, not queue contents or run panels.
  function updateComposerControls() {
    const hasContent = hasComposerContent();
    document.querySelectorAll("[data-queue-recover], [data-queue-edit]").forEach(function (button) {
      if (button.disabled !== hasContent) button.disabled = hasContent;
    });
    const queuesMessage = (host.state.running || (host.state.pendingRequests || []).length > 0) && hasContent;
    sendButton.classList.toggle("is-running", host.state.running && !queuesMessage);
    sendButton.setAttribute("aria-label", queuesMessage ? t("ui.add.message.to.queue") : host.state.running ? t("ui.stop.current.run") : t("ui.send.message"));
    const sendKey = host.chatShortcuts.shortcutLabel(host.chatShortcuts.shortcuts.send);
    sendButton.title = (queuesMessage ? t("ui.add.to.queue.enter") : host.state.running ? t("ui.stop.current.run.esc") : t("ui.send.enter")).replace(/Enter/g, sendKey);
    const goalActive = host.state.role === "main" && !host.goalError && host.nativeGoal?.status === "active";
    const stopsRun = host.state.running && !queuesMessage;
    if (goalActive && !stopsRun) {
      sendButton.setAttribute("aria-label", t(queuesMessage ? "ui.goal.active.queue" : "ui.goal.active.send"));
      sendButton.title = t(queuesMessage ? "ui.goal.active.queue" : "ui.goal.active.send");
    }
    sendIcon.toggleAttribute("hidden", stopsRun || goalActive);
    goalSendIcon.toggleAttribute("hidden", stopsRun || !goalActive);
    stopIcon.toggleAttribute("hidden", !host.state.running || queuesMessage);
    // One primary button in one place for send, queue, goal and stop (Orca's shared primary button): only its icon and name
    // change, so the action never moves or changes weight while a run starts or ends.
    const sendState = stopsRun ? "stop" : queuesMessage ? "queue" : goalActive ? "goal" : "send";
    if (sendButton.dataset.state !== sendState) sendButton.dataset.state = sendState;
    // What this input will be captured with, read from the same state the submission uses.
    if (host.state.role === "main" && !stopsRun) {
      const performing = singleSettings();
      const summary = [performing ? t("ui.capture.direct") : t("ui.role.main"), host.chatAgentSettings.sessionAgentValue("model", performing),
        host.chatAgentSettings.sessionAgentValue("reasoningEffort", performing),
        host.chatAgentSettings.sessionSupports("fast", performing) ? t(host.chatAgentSettings.sessionAgentValue("fast", performing) === true ? "ui.capture.fast.on" : "ui.capture.fast.off") : ""].filter(Boolean).join(" · ");
      sendButton.title += "\n" + t("ui.capture.summary", summary);
      sendButton.dataset.captureSummary = summary;
    } else delete sendButton.dataset.captureSummary;
    updateSendButton();
  }

  function hasComposerContent() {
    return prompt.value.trim().length > 0 || host.state.attachments.length > 0 || Boolean(host.state.secureKeyReferences?.length) || Boolean(host.state.evidenceSelections?.length) || Boolean(host.state.blockComments?.length);
  }

  function currentCapabilities() {
    return host.state.capabilities?.[host.state.agentId ? "send" : "submit"] || {};
  }

  function updateExecutionControl() {
    // The execution permission select became the composer's permission mode (chat/decisions/permissions.js, design-main-chat 26).
    host.updateConversationClearControl();
  }

  function updateModeControls() {
    if (host.openSettingId === "model" && host.chatAgentSettings.presetNode("agent-default-scope").value === "chat") host.chatAgentSettings.renderModelSettings(settingsHome ? document.getElementById("global-agent-settings") : modelMenu, false, settingsHome);
    updateExecutionControl();
    const performing = singleSettings();
    modelButton.parentElement.hidden = false;
    fastModeSetting.hidden = !host.chatAgentSettings.sessionSupports("fast", performing);
    fastModeButton.hidden = !host.chatAgentSettings.sessionSupports("fast", performing);
    panelBar.hidden = settingsHome || embeddedChat || host.state.role !== "main";
    workIsolationButton.hidden = host.state.role !== "main";
    // A former conductor chat is read-only history (사용자님 2026-12-20, message 435c57af): it keeps its records, and its
    // composer is gone.
    const composerRegion = document.querySelector(".composer-region");
    if (composerRegion) composerRegion.hidden = host.state.readOnly === true;
    const viewOnly = host.state.role !== "main" || host.state.readOnly === true;
    prompt.readOnly = viewOnly;
    if (viewOnly && host.chatUserShell.shellActive()) host.chatUserShell.setShellMode(false);
    prompt.placeholder = viewOnly ? t("ui.performer.view.only") : host.chatUserShell.shellPlaceholder() || t("ui.ask.agent.factory");
    if (host.chatUserShell.shellActive()) prompt.setAttribute("aria-description", t("shell.mode"));
    else prompt.removeAttribute("aria-description");
    workIsolationButton.disabled = currentCapabilities().workIsolation !== true;
    const isolated = workIsolationValue();
    const isolationLabel = workIsolationButton.disabled ? t("ui.work.isolation.unavailable") : isolated ? t("ui.work.isolation.on") : t("ui.work.isolation.off");
    workIsolationButton.setAttribute("aria-pressed", String(isolated && !workIsolationButton.disabled));
    workIsolationButton.setAttribute("aria-label", isolationLabel);
    workIsolationButton.title = isolationLabel;
    // The chip and the Fast switch show the settings the next ordinary message runs with: the owner's (direct) settings.
    const sessionFast = host.chatAgentSettings.sessionAgentValue("fast", performing) === true;
    fastModeButton.setAttribute("aria-pressed", String(sessionFast));
    fastModeButton.setAttribute("aria-label", sessionFast ? t("ui.fast.mode.on") : t("ui.fast.mode.off"));
    fastModeButton.title = sessionFast ? t("ui.fast.mode.on") : t("ui.fast.mode.off");
    fastModeValue.textContent = sessionFast ? t("ui.on") : t("ui.off");
    const sessionModel = host.chatAgentSettings.sessionAgentValue("model", performing);
    const sessionReasoning = host.chatAgentSettings.sessionAgentValue("reasoningEffort", performing);
    // The Astra starfield (restored from dea8805): shown only while the chip's model is an Astra model.
    promptSurface.classList.toggle("is-astra", /(?:^|[-/])astra(?:$|-)/i.test(sessionModel));
    const selectedRun = host.state.role !== "main" ? host.state.capturedRun || {} : undefined;
    // A setting left on the default names what the session's last answer actually ran with (its run record); the tip
    // says it is the default. Without such a record the chip keeps "default" (research 2026-12-08 #4: no guessing).
    const ran = selectedRun || (sessionModel && sessionReasoning) ? undefined : lastRunExecution();
    chipRun = ran;
    const lastRunNote = ran ? "\n" + t("ui.model.default.lastRun", ran.runId) : "";
    const shownModel = sessionModel || ran?.model, shownReasoning = sessionReasoning || ran?.reasoningEffort;
    const modelText = selectedRun ? (selectedRun.model || t("flow.model.unavailable"))
      : (shownModel ? host.chatAgentSettings.modelOptionLabel(shownModel) : t("ui.default")) + " · " + reasoningDisplayLabel(shownReasoning);
    if (modelLabel.textContent !== modelText) modelLabel.textContent = modelText;
    modelButton.title = selectedRun ? t("ui.captured.run.model") + " · " + (selectedRun.runId || "—") + " · " + (selectedRun.model || t("flow.model.unavailable"))
      : t("ui.models.and.reasoning") + lastRunNote;
    modelButton.setAttribute("aria-label", modelButton.title);
    updateComposerControls();
    host.chatStatusBar.renderStatusBar();
    host.chatStatusBar.renderStatusCatalog();
    renderChatRole();
    scheduleToolbarFit();
  }

  // The model and effort of the session's latest answer, from its run record (chat.output runs carry the execution's model).
  function lastRunExecution() {
    const agentId = host.state.agentId, timeline = host.state.timeline;
    if (!agentId) return undefined;
    for (let index = timeline.length - 1; index >= 0; index--) {
      const runs = timeline[index].presentation?.runs || [];
      for (let at = runs.length - 1; at >= 0; at--) if (runs[at].agentId === agentId && typeof runs[at].model === "string" && runs[at].model) return runs[at];
    }
    return undefined;
  }

  // The toolbar keeps one row at every width (Orca's toolbar overflow): when its controls do not fit, the lowest-priority
  // ones move into the "more" menu in this order, and come back in reverse order when there is room. The nodes themselves
  // move, so their ids, handlers, names and saved state stay as they are; the model label shortens last.
  const toolbar = document.querySelector(".composer-actions");
  const toolbarStart = toolbar?.querySelector(".composer-actions-start");
  const toolbarEnd = toolbar?.querySelector(".composer-actions-end");
  const more = toolbarStart?.querySelector(".composer-more");
  const moreButton = document.getElementById("composer-more-button");
  const moreMenu = document.getElementById("composer-more-menu");
  const overflowOrder = !more ? [] : ["auto-scroll-button", "work-isolation-button", "conversation-clear-button"].map(id => document.getElementById(id)).filter(Boolean);
  const overflowHomes = new Map(overflowOrder.map(node => { const home = document.createComment(node.id); node.before(home); return [node, home]; }));
  let toolbarFitFrame;

  function scheduleToolbarFit() {
    if (more && toolbarFitFrame === undefined) toolbarFitFrame = requestAnimationFrame(fitToolbar);
  }

  // Widths are summed from the start group's boxes, so an open menu (absolutely placed) never reads as a crowded toolbar.
  function startGroupFits() {
    const style = getComputedStyle(toolbar), gap = parseFloat(getComputedStyle(toolbarStart).columnGap) || 0;
    const available = toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - toolbarEnd.getBoundingClientRect().width - (parseFloat(style.columnGap) || 0);
    let used = 0, count = 0;
    for (const child of toolbarStart.children) {
      const childStyle = getComputedStyle(child);
      if (childStyle.display === "none" || childStyle.display === "contents" || childStyle.position === "absolute") continue;
      used += child.getBoundingClientRect().width;
      count++;
    }
    return used + gap * Math.max(0, count - 1) <= available + 0.5;
  }

  function fitToolbar() {
    toolbarFitFrame = undefined;
    if (!toolbar.clientWidth) return;
    const focused = document.activeElement;
    for (const node of overflowOrder) if (node.parentElement === moreMenu) overflowHomes.get(node).after(node);
    more.hidden = true;
    toolbarStart.classList.add("is-measuring");
    if (!startGroupFits()) {
      more.hidden = false;
      for (const node of overflowOrder) {
        if (node.hidden) continue;
        moreMenu.append(node);
        if (startGroupFits()) break;
      }
    }
    toolbarStart.classList.remove("is-measuring");
    more.hidden = !overflowOrder.some(node => node.parentElement === moreMenu && !node.hidden);
    if (more.hidden) closeMoreMenu(false);
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  }

  function openMoreMenu() {
    host.closeSettingMenu(false);
    moreMenu.hidden = false;
    moreButton.setAttribute("aria-expanded", "true");
    moreMenu.querySelector("button:not(:disabled):not([hidden])")?.focus();
  }

  function closeMoreMenu(restoreFocus) {
    if (!moreMenu || moreMenu.hidden) return;
    moreMenu.hidden = true;
    moreButton.setAttribute("aria-expanded", "false");
    if (restoreFocus) moreButton.focus();
  }

  if (more) {
    new ResizeObserver(scheduleToolbarFit).observe(toolbar);
    // The model label changes width when the model or reasoning changes.
    new ResizeObserver(scheduleToolbarFit).observe(modelButton);
    moreButton.addEventListener("click", () => moreMenu.hidden ? openMoreMenu() : closeMoreMenu(true));
    // Switches stay open to show their new state; Clear acts on the conversation, so the menu closes after it.
    moreMenu.addEventListener("click", event => { if (event.target.closest("#conversation-clear-button")) closeMoreMenu(false); });
    // Esc closes only this menu: the composer's own Esc (stop) must not run from inside it.
    more.addEventListener("keydown", event => {
      if (event.key !== "Escape" || moreMenu.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      closeMoreMenu(true);
    });
    document.addEventListener("pointerdown", event => { if (!moreMenu.hidden && !more.contains(event.target)) closeMoreMenu(false); }, true);
    scheduleToolbarFit();
  }

  // The status row floats over the conversation's bottom padding so a run starting or ending moves nothing; when it
  // reaches past that padding (an expanded queue), the jump button and scrolled-into-view lines stop above it.
  const statusRow = document.querySelector(".composer-topline");
  const timelineRegion = document.querySelector(".timeline-region");
  const shell = document.querySelector(".chat-shell");
  if (statusRow && timelineRegion && shell) {
    const syncStatusOverlap = () => {
      const overlap = Math.max(0, Math.round(timelineRegion.getBoundingClientRect().bottom - statusRow.getBoundingClientRect().top));
      shell.style.setProperty("--af-status-overlap", overlap + "px");
    };
    new ResizeObserver(syncStatusOverlap).observe(statusRow);
    new ResizeObserver(syncStatusOverlap).observe(timelineRegion);
  }

  // The welcome art and its text name the chat's role: an owner chat, or a helper's own chat (Human request 2026-10-19,
  // message b0887a51).
  function renderChatRole() {
    const label = host.state.role === "main" ? "ui.direct.chat" : "ui.performer.chat";
    if (chatShell.dataset.i18nAriaLabel !== label) {
      chatShell.dataset.i18nAriaLabel = label;
      chatShell.setAttribute("aria-label", host.chatTimeline.nameDocument(label));
    }
    const soloRole = host.state.role === "main" ? "direct" : "performer";
    for (const [selector, key, text] of [
      ['.hero-flow[data-role-only="performer"]', "ui.hero.flow." + soloRole, false],
      ['.hero-flow[data-role-only="performer"] li:nth-child(2)', "ui.mode." + soloRole, true],
      ['.role-art[data-role-only="performer"]', "ui.hero.art." + soloRole, false]
    ]) {
      const element = emptyState.querySelector(selector);
      if (!element) continue;
      element.dataset[text ? "i18n" : "i18nAriaLabel"] = key;
      if (text) element.textContent = t(key);
      else element.setAttribute("aria-label", t(key));
    }
  }

  // The tab icon's asking dot (research 2026-12-08 #5): on while the interview box waits for the Human's answer.
  const interviewDock = document.getElementById("interview-dock");
  let reportedAsking = false;
  function reportAsking() {
    const asking = !!interviewDock && !interviewDock.hidden && !!interviewDock.querySelector(".interview-dock-input:not(:disabled)");
    if (asking === reportedAsking) return;
    reportedAsking = asking;
    vscode.postMessage({ type: "tab.attention", asking });
  }
  if (interviewDock && globalThis.MutationObserver) new MutationObserver(reportAsking).observe(interviewDock, { attributes: true, attributeFilter: ["hidden", "disabled"], childList: true, subtree: true });

  function openSetting(setting) {
    if (host.openSettingId === setting) {
      host.closeSettingMenu(true);
      return;
    }
    host.closeSettingMenu(false);
    host.chatNavigation.closeSessionMenu(false);
    host.chatNavigation.closeQuestionMenu(false);
    closeMoreMenu(false);
    host.openSettingId = setting;
    if (setting === "model") vscode.postMessage({ type: "models.request" });
    if (setting === "worktree" && host.state.role === "main") host.chatWorkUnits.requestDeployTargets();
    const button = host.settingButton(setting);
    const menu = host.settingMenu(setting);
    host.renderSettingMenu(setting, menu);
    menu.hidden = false;
    if (setting === "model") host.chatAgentSettings.positionModelMenu();
    if (setting === "worktree") host.chatWorkUnits.positionWorktreeMenu();
    button.setAttribute("aria-expanded", "true");
    const selected = menu.querySelector('[aria-checked="true"]:not(:disabled)');
    (selected || menu.querySelector("button:not(:disabled), select:not(:disabled), details:not([hidden]) > summary"))?.focus();
  }

  function resizePrompt() {
    // Measuring at "auto" briefly enlarges the transcript, which clamps its position upward; restore it so the
    // transcript does not read that clamp as the reader scrolling away from the latest message.
    const top = timeline.scrollTop;
    prompt.style.height = "auto";
    prompt.style.height = Math.min(prompt.scrollHeight, 280) + "px";
    if (timeline.scrollTop !== top) timeline.scrollTop = top;
  }

  function saveComposerSettings() {
    vscode.postMessage({
      type: "composer.settings",
      agentModels: host.state.agentModels,
      agentFastModes: host.state.agentFastModes,
      model: host.state.model || undefined,
      reasoning: host.state.reasoning || undefined,
      agentSettingsScope: host.state.agentSettingsScope,
      agentSettingsSet: host.state.agentSettingsSet,
      fastMode: host.state.fastMode,
      goalMode: false,
      businessMode: "normal",
      maestroMode: host.state.maestroMode === true,
    });
  }


  return { currentCapabilities, enterAction, hasComposerContent, isolationSession, openSetting, resizePrompt, saveComposerSettings, singleSettings, startDocsAudit, updateComposerControls, updateExecutionControl, updateModeControls, updateRunControls, updateSendButton, workIsolationActive, workIsolationValue };
};
