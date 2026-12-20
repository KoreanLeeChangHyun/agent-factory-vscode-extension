(function () {
  "use strict";

  const api = acquireVsCodeApi();
  const settingsHome = document.body.dataset.settingsHome === "true";
  const vscode = settingsHome ? { getState: () => api.getState(), setState: value => api.setState(value),
    postMessage: message => { if (globalThis.AgentFactorySettingsHome.canPost(message)) api.postMessage(message); } } : api;
  // Script errors and unhandled rejections reach the host diagnostics log; the chat text never does.
  window.addEventListener("error", function (event) {
    try { vscode.postMessage({ type: "client.log", level: "error", event: "page.error", detail: String(event.message || event.error || "") + (event.filename ? " @" + event.filename.split("/").pop() + ":" + event.lineno : "") }); } catch {}
  });
  window.addEventListener("unhandledrejection", function (event) {
    try { vscode.postMessage({ type: "client.log", level: "error", event: "page.unhandledrejection", detail: String(event.reason && event.reason.stack || event.reason || "").slice(0, 2000) }); } catch {}
  });
  // Stalled frames and slow interactions in real use reach the same log as "ui.performance.slow" (read after startup).
  globalThis.AgentFactoryPerfMonitor?.(message => vscode.postMessage(message), () => settingsHome ? "settings" : "chat:" + state.role + (state.orchestrateMode ? ":conductor" : ""));
  globalThis.AgentFactoryChat.generalSettings({ vscode });
  let conversationClearing = false;
  // Saving the webview state (chat/timeline/persistence.js); the instance is made once `state` exists.
  const persist = (...args) => chatPersistence.persist(...args);
  let composerLayoutFrame;
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) chatTimeline.scheduleTimelineRender();
    else persist();
  });

  window.addEventListener("pagehide", function () {
    persist();
  });

  let displayLanguage = vscode.getState()?.uiLanguage || "auto";
  function uiLocale() { return globalThis.AgentFactoryI18n.locale(displayLanguage, document.documentElement.dataset.hostLanguage || navigator.language); }
  function t(key, ...values) { return globalThis.AgentFactoryI18n.format(key, uiLocale(), ...values); }
  function localizedText(value, descriptor) { return globalThis.AgentFactoryI18n.resolve(descriptor, uiLocale(), value); }
  function assistantDisplayText(value) { return chatMarkdown.assistantDisplayText(value); }
  // Host-derived approval target; only verbatim response text is shown.
  function reasoningDisplayLabel(value) { return value ? uiLocale() === "en" ? value : t("ui." + value) : t("ui.default"); }

  const chatSyntax = globalThis.AgentFactoryChat.syntax({
    createActivityPhase: (...args) => chatTimeline.createActivityPhase(...args), t, renderTimeline: (...args) => chatTimeline.renderTimeline(...args),
    get state() { return state; }
  });
  const chatMarkdown = globalThis.AgentFactoryChat.markdown({
    t, vscode, applySyntaxHighlighting: chatSyntax.applySyntaxHighlighting,
    // A streaming answer parses only its growing last block and colours its code line by line (timeline/markdown-stream.js).
    markdownStream: globalThis.AgentFactoryChat.markdownStream({ highlightCodeLines: chatSyntax.highlightCodeLines, appendHighlightedTokens: chatSyntax.appendHighlightedTokens }),
    get state() { return state; }
  });
  const chatHelperSession = globalThis.AgentFactoryChat.helperSession({ t, chatMarkdown, get state() { return state; }, get followLatest() { return followLatest; }, set followLatest(value) { followLatest = value; } });
  const timeline = document.getElementById("timeline");
  const jumpToBottom = document.getElementById("jump-to-bottom");
  const chatTerminal = globalThis.AgentFactoryChat.terminal({
    t, createActivityPhase: (...args) => chatTimeline.createActivityPhase(...args), timeline, chatSyntax
  });
  const chatActivityRows = globalThis.AgentFactoryChat.activityRows({
    t, timeline, chatTerminal, chatSyntax, chatMarkdown, isRunning: () => state.running,
    decision: () => ({ runId: state.pendingDecisionRunId, approval: state.pendingDecisionCanApprove })
  });
  const emptyState = document.getElementById("empty-state");
  // The host renders the welcome art for the chat's role, so a new soloist never flashes the Conductor's art.
  const initialChatRole = emptyState.dataset.role === "performer" ? "performer" : "conductor";
  const chatShell = document.querySelector(".chat-shell");
  // A Main chat opens the screens and settings from its top row; the settings document and owner chats embedded in
  // another screen keep their own frames, and performer chats have no row.
  const panelBar = document.getElementById("conductor-panel-bar");
  const embeddedChat = Boolean(document.getElementById("work-chat-bootstrap"));
  panelBar.addEventListener("click", event => {
    const screen = event.target.closest("button[data-control-open]");
    if (screen) { vscode.postMessage({ type: "control.view.open", view: screen.dataset.controlOpen }); return; }
    const settings = event.target.closest("button[data-home-settings]");
    if (settings) vscode.postMessage({ type: "control.home.settings", section: settings.dataset.homeSettings });
  });
  // The role last told to the host for the tab icon; told only after host.initialize supplies the capabilities.
  let hostInitialized = false, reportedChatRole;
  const prompt = document.getElementById("prompt");
  const promptSurface = prompt.closest(".prompt-surface");
  const sendButton = document.getElementById("send-button");
  const sendIcon = document.getElementById("send-icon");
  const goalSendIcon = document.getElementById("goal-send-icon");
  const stopIcon = document.getElementById("stop-icon");
  const attachButton = document.getElementById("attach-button");
  const autoScrollButton = document.getElementById("auto-scroll-button");
  const autoScrollState = document.getElementById("auto-scroll-state");
  const modelButton = document.getElementById("model-button");
  const modelLabel = document.getElementById("model-label");
  const inputFeedback = document.getElementById("input-feedback");
  const chatSudo = globalThis.AgentFactoryChat.sudo({ t, inputFeedback, vscode });
  globalThis.AgentFactoryChat.hostDialog({ vscode });

  const modelMenu = document.getElementById("model-menu");
  const fastModeSetting = document.getElementById("agent-fast-setting");
  const fastModeButton = document.getElementById("fast-mode-button");
  const fastModeValue = document.getElementById("fast-mode-value");
  const orchestrateModeButton = document.getElementById("orchestrate-mode-button");
  const workIsolationButton = document.getElementById("work-isolation-button");
  const taskModeNames = () => ({ orchestrate: t("ui.orchestrate.mode"), plan: t("ui.plan"), verification: t("ui.verification"), direct: t("ui.direct"), work: t("ui.work"), "plan-work": t("ui.plan.work"), "work-verification": t("ui.work.verification"), "plan-work-verification": t("ui.plan.work.verification") });
  let nativeGoal = null;
  let goalError;
  const sessionMenu = document.getElementById("session-menu");
  const sessionList = document.getElementById("session-list");
  const questionButton = document.getElementById("question-button");
  const questionMenu = document.getElementById("question-menu");
  const questionList = document.getElementById("question-list");
  const questionTabs = [...questionMenu.querySelectorAll("[data-question-tab]")];
  const factoryBot = document.getElementById("factory-bot");
  const runStatusLabel = document.getElementById("run-status-label");
  const runElapsed = document.getElementById("run-elapsed");
  const attachmentList = document.getElementById("attachment-list");
  const {
    conducting, conductorAllTab, currentCapabilities, enterAction, hasComposerContent, isolationSession, openSetting,
    resizePrompt, saveComposerSettings, singleSettings, startDocsAudit, updateComposerControls,
    updateExecutionControl, updateModeControls, updateRunControls, updateSendButton, workIsolationActive,
    workIsolationValue
  } = globalThis.AgentFactoryChat.composerControls({
    chatShell, embeddedChat, emptyState, fastModeButton, fastModeSetting, fastModeValue, goalSendIcon,
    initialChatRole, modelButton, modelLabel, modelMenu, orchestrateModeButton, panelBar, prompt, promptSurface,
    reasoningDisplayLabel, sendButton, sendIcon, settingsHome, stopIcon, t, timeline, vscode, workIsolationButton,
    get chatAgentSettings() { return chatAgentSettings; }, get chatComposer() { return chatComposer; }, get chatNavigation() { return chatNavigation; },
    get chatPendingQueue() { return chatPendingQueue; }, get chatSessionTabs() { return chatSessionTabs; }, get chatShortcuts() { return chatShortcuts; },
    get chatStatusBar() { return chatStatusBar; }, get chatTimeline() { return chatTimeline; }, get chatUserShell() { return chatUserShell; },
    get chatWorkUnits() { return chatWorkUnits; }, get closeSettingMenu() { return closeSettingMenu; },
    get conversationClearing() { return conversationClearing; }, get executionModeExplanation() { return executionModeExplanation; },
    get goalError() { return goalError; }, get hostInitialized() { return hostInitialized; }, get nativeGoal() { return nativeGoal; },
    get openSettingId() { return openSettingId; }, set openSettingId(value) { openSettingId = value; }, get renderRunStatus() { return renderRunStatus; },
    get renderSettingMenu() { return renderSettingMenu; },
    get reportedChatRole() { return reportedChatRole; }, set reportedChatRole(value) { reportedChatRole = value; },
    get settingButton() { return settingButton; }, get settingMenu() { return settingMenu; }, get state() { return state; },
    get updateConversationClearControl() { return updateConversationClearControl; }
  });
  const {
    closeSettingMenu, createModeIcon, executionModeExplanation, executionModeName, handleSettingMenuKeydown,
    renderSettingMenu, resetConversationState, setConversationClearing, settingButton, settingMenu,
    updateConversationClearControl
  } = globalThis.AgentFactoryChat.settingMenus({
    modelButton, modelMenu, t, updateSendButton, vscode,
    get chatAgentSettings() { return chatAgentSettings; }, get chatStatusBar() { return chatStatusBar; }, get chatTimeline() { return chatTimeline; },
    get chatWorkUnits() { return chatWorkUnits; },
    get conversationClearing() { return conversationClearing; }, set conversationClearing(value) { conversationClearing = value; },
    get followLatest() { return followLatest; }, set followLatest(value) { followLatest = value; },
    get goalError() { return goalError; }, set goalError(value) { goalError = value; },
    get nativeGoal() { return nativeGoal; }, set nativeGoal(value) { nativeGoal = value; },
    get openSettingId() { return openSettingId; }, set openSettingId(value) { openSettingId = value; }, get state() { return state; },
    get timelineEndId() { return timelineEndId; }, set timelineEndId(value) { timelineEndId = value; }
  });
  const chatWorkUnits = globalThis.AgentFactoryChat.workUnits({
    openSetting, closeSettingMenu, vscode, handleSettingMenuKeydown, t, promptSurface, prompt,
    updateSendButton,
    get state() { return state; },
    get openSettingId() { return openSettingId; }
  });
  const statusBar = document.getElementById("status-bar");
  const agentsMenu = document.getElementById("agents-menu");
  const agentsList = document.getElementById("agents-list");
  const dropOverlay = document.getElementById("drop-overlay");
  const settingOptions = {
    task: ["work", "plan", "verification", "plan-work", "work-verification", "plan-work-verification"],
    business: ["interview", "planning", "design"],
    model: [""],
    reasoning: ["", "none", "low", "medium", "high", "xhigh", "max"],
    execution: ["cli-default", "workspace-write", "danger-full-access", "bypass"]
  };
  // Account windows replace context remaining by default: several sessions answer one chat, so a context figure
  // belongs only to whichever session answered last (Human decision 2026-10-17, message a5c4ac86). Performer
  // counts live in the control center (message 5fa1925a).
  const defaultStatusItems = ["status", "project", "branch", "fiveHourRemaining", "weeklyRemaining", "queue"];
  // A performer works one session: where it works, how long and how much of its context is left
  // (Human request 2026-10-18, message 80459e29).
  const defaultPerformerStatusItems = ["status", "project", "branch", "elapsed", "context", "fiveHourRemaining", "weeklyRemaining"];
  let accountUsage = {};
  const statusCatalog = () => ({
    status: [t("ui.run.status"), t("ui.current.running.queued.or.decision.status")],
    agents: [t("ui.active.agents"), t("ui.number.of.main.agent.work.and.verification.agents")],
    project: [t("worktree.location"), chatWorkUnits.worktreeLocationDescription()],
    branch: [t("ui.git.branch"), t("ui.current.project.branch.or.when.unknown")],
    context: [t("ui.content.remaining.percentage"), t("ui.remaining.percentage.of.the.content.window.unavailable.without.usage.or.window.size")],
    queue: [t("ui.queued.messages"), t("ui.number.of.messages.waiting.to.send.in.this.chat")],
    agent: [t("ui.chat.name"), t("ui.current.chat.tab.name")],
    role: [t("ui.agent.role"), t("ui.main.work.or.verification.role")],
    elapsed: [t("ui.elapsed.time"), t("ui.time.observed.for.the.current.run.in.this.view.shown.only.while.running")],
    runtime: [t("ui.runtime.connection"), t("ui.current.runtime.connection.status")],
    model: [t("ui.selected.model"), t("ui.selection.for.the.next.message.may.differ.from.the.actual.server.model")],
    reasoning: [t("ui.selected.reasoning.effort"), t("ui.selection.for.the.next.message")],
    fast: [t("ui.fast.setting"), t("ui.fast.selection.for.the.next.message.subject.to.support")],
    task: [t("ui.task.mode"), t("ui.task.mode.for.the.next.main.agent.message")],
    execution: [t("ui.execution.permissions"), t("ui.permission.settings.reported.by.the.current.host")],
    contextUsed: [t("ui.content.tokens.used"), t("ui.current.content.tokens.used.input.tokens.for.the.latest.turn.not.cumulative.usage")],
    contextRemainingTokens: [t("ui.content.tokens.remaining"), t("ui.content.window.size.minus.current.tokens.used.with.a.minimum.of.0")],
    contextUsedPercent: [t("ui.content.used.percentage"), t("ui.current.usage.as.a.percentage.of.the.content.window")],
    contextWindow: [t("ui.content.window.tokens"), t("ui.model.content.window.size.reported.by.the.runtime")],
    fiveHour: [t("ui.five.hour.usage"), t("ui.latest.reported.usage.percentage.of.the.5.hour.account.limit.if.available")],
    fiveHourRemaining: [t("ui.five.hour.remaining"), t("ui.100.minus.five.hour.usage.an.absolute.token.count.is.not.provided")],
    fiveHourReset: [t("ui.five.hour.reset"), t("ui.five.hour.reset.description")],
    weekly: [t("ui.weekly.usage"), t("ui.latest.reported.usage.percentage.of.the.7.day.account.limit.if.available")],
    weeklyRemaining: [t("ui.weekly.remaining"), t("ui.100.minus.weekly.usage.an.absolute.token.count.is.not.provided")],
    weeklyReset: [t("ui.weekly.reset"), t("ui.weekly.reset.description")],
    agentsTotal: [t("ui.total.agent.calls"), t("ui.number.of.work.and.verification.agents.called.by.main.agent")],
    goal: [t("ui.goal.status"), t("ui.main.agent.goal.setting.and.latest.reported.goal.status")],
    goalTokens: [t("ui.goal.tokens.used"), t("ui.cumulative.tokens.used.as.reported.by.the.goal")],
    goalTime: [t("ui.goal.time.used"), t("ui.cumulative.time.used.as.reported.by.the.goal")],
    goalBudget: [t("ui.goal.token.budget"), t("ui.token.budget.assigned.to.the.goal.if.available")]
  });
  const statusSettings = document.getElementById("status-settings");
  const statusCatalogList = document.getElementById("status-catalog");
  let statusDragId;
  let statusRenderPending = false;
  const longPasteThreshold = 8_000;
  let openSettingId;

  const saved = settingsHome ? { ...vscode.getState(), botVisible: false, botAnimations: false, agentId: undefined, capturedRun: undefined, timeline: [], pendingRequests: [], attachments: [], messageRoutes: {} } : vscode.getState();
  const chatShortcuts = globalThis.AgentFactoryChat.shortcuts({
    t, botDisplayName, saved, sendButton, factoryBot, persist,
    get state() { return state; },
    get botTalkButton() { return chatBot.botTalkButton; },
    get botMenu() { return chatBot.botMenu; },
    get chatNavigation() { return chatNavigation; }, get chatPendingQueue() { return chatPendingQueue; },
    get chatHistory() { return chatHistory; }
  });
  function botDisplayName() {
    return t(state.companionAvailable ? "bot.name.lumi" : "bot.name.factory");
  }
  // The conversation timeline (chat/timeline/timeline.js); collapseCancellationNotices and collapseAdjacentReads restore `state`.
  const { cancelRun, formatElapsed, renderRunStatus } = globalThis.AgentFactoryChat.progressLine({
    conducting, localizedText, runElapsed, runStatusLabel, statusBar, t, vscode,
    get chatPipelineStatus() { return chatPipelineStatus; }, get chatStatusBar() { return chatStatusBar; },
    get elapsedTimerId() { return elapsedTimerId; }, set elapsedTimerId(value) { elapsedTimerId = value; }, get state() { return state; }
  });
  const chatTimeline = globalThis.AgentFactoryChat.timeline({
    vscode,
    persist,
    uiLocale,
    t,
    localizedText,
    assistantDisplayText,
    chatSyntax,
    chatMarkdown,
    timeline,
    chatTerminal,
    chatActivityRows,
    emptyState,
    readerOwnsScroll: (...args) => chatScrollFollow.readerOwnsScroll(...args),
    followingLatest: (...args) => chatScrollFollow.followingLatest(...args),
    captureAnchor: (...args) => chatScrollFollow.captureAnchor(...args),
    keepAnchor: (...args) => chatScrollFollow.keepAnchor(...args),
    updateAutoScrollControl: (...args) => chatScrollFollow.updateAutoScrollControl(...args),
    renderRunStatus,
    updateSendButton,
    updateRunControls,
    updateModeControls,
    createModeIcon,
    createId,
    get state() { return state; },
    get chatNavigation() { return chatNavigation; },
    get chatStatusBar() { return chatStatusBar; },
    get chatTaskFlow() { return chatTaskFlow; },
    get sizedMessages() { return chatScrollFollow.sizedMessages; },
    get messageSizes() { return chatScrollFollow.messageSizes; },
    get chatAttachments() { return chatAttachments; },
    get chatSecureInput() { return chatSecureInput; }, get chatPermissions() { return chatPermissions; }, get chatComposerInput() { return chatComposerInput; },
    get chatPendingQueue() { return chatPendingQueue; },
    get chatActivities() { return chatActivities; }, get chatHelperDock() { return chatHelperDock; }, chatHelperSession,
    get chatInterview() { return chatInterview; },
    get chatSessionTabs() { return chatSessionTabs; },
    get chatSessionMentions() { return chatSessionMentions; },
    get chatUserShell() { return chatUserShell; },
    get chatOutputPresenter() { return chatOutputPresenter; },
    get chatConductorUi() { return chatConductorUi; },
    get chatComposer() { return chatComposer; },
    get followLatest() { return followLatest; }, set followLatest(value) { followLatest = value; },
    get selectionRenderPending() { return selectionRenderPending; }, set selectionRenderPending(value) { selectionRenderPending = value; },
    get transcriptPointerId() { return transcriptPointerId; }, set transcriptPointerId(value) { transcriptPointerId = value; },
    get autoScrollFrame() { return autoScrollFrame; }, set autoScrollFrame(value) { autoScrollFrame = value; },
    get readerAnchor() { return readerAnchor; }, set readerAnchor(value) { readerAnchor = value; },
    get timelineEndId() { return timelineEndId; }, set timelineEndId(value) { timelineEndId = value; }
  });
  const {
    normalizeAgentFastModes, normalizeCapturedRun, normalizeModel, normalizeSettingValue, normalizeStatusItems,
    safeCount, safeCountOrUndefined, safePercentOrUndefined, safeResetsAtOrUndefined, state
  } = globalThis.AgentFactoryChat.restoredState({
    chatTimeline, defaultStatusItems, saved, settingOptions, settingsHome, statusCatalog
  });
  // Declared before persistence: the first render may already save (an unnumbered restored interview gets its number).
  let legacyNoteDraft = saved?.noteDraft || null;
  const chatPersistence = globalThis.AgentFactoryChat.persistence({
    vscode, state, settingsHome, saved, chatShortcuts,
    get chatTaskFlow() { return chatTaskFlow; },
    get legacyNoteDraft() { return legacyNoteDraft; }
  });
  const chatBot = globalThis.AgentFactoryChat.bot({
    state, vscode, factoryBot, uiLocale, botDisplayName, persist, t, prompt, chatShortcuts
  });
  const chatDesktopBot = globalThis.AgentFactoryChat.desktopBot({
    vscode, renderFactoryBot: () => chatBot.renderFactoryBot(),
    getPreferences: () => ({ visible: state.botsEnabled && state.botVisible, animations: state.botAnimations })
  });
  let elapsedTimerId;
  let followLatest = true;
  let selectionRenderPending = false;
  let transcriptPointerId;
  let autoScrollFrame;
  const chatNavigation = globalThis.AgentFactoryChat.navigation({
    displayUserText: chatTimeline.displayUserText, secureMessage: chatTimeline.secureMessage,
    closeSettingMenu, sessionMenu, state, vscode, prompt, questionMenu, questionButton,
    promptSurface, questionTabs, historyEmpty, matchesShortcut: chatShortcuts.matchesShortcut, shortcuts: chatShortcuts.shortcuts, indexedTimeline: chatTimeline.indexedTimeline, uiLocale,
    eventVersion: chatTimeline.eventVersion, t, questionList, createModeIcon, updateAutoScrollControl: (...args) => chatScrollFollow.updateAutoScrollControl(...args),
    sessionList, get chatHelperDock() { return chatHelperDock; },
    get chatHistory() { return chatHistory; },
    get questionSourceId() { return questionSourceId; },
    set questionSourceId(value) { questionSourceId = value; },
    get questionPageStart() { return questionPageStart; },
    set questionPageStart(value) { questionPageStart = value; },
    get questionListKey() { return questionListKey; },
    set questionListKey(value) { questionListKey = value; },
    get questionElements() { return questionElements; },
    get autoScrollFrame() { return autoScrollFrame; },
    get followLatest() { return followLatest; },
    set followLatest(value) { followLatest = value; },
    get messageElements() { return chatTimeline.messageElements; },
    showAround: id => chatTimeline.showAround(id)
  });
  const {
    accountLimits, contextRemainingTokensLabel, contextStatusLabel, contextUsedPercentLabel, contextUsedStatusLabel,
    formatPercent, formatResetsAt, renderContextStatus, renderRemainingMeter
  } = globalThis.AgentFactoryChat.contextStatus({
    safeResetsAtOrUndefined, state, t, uiLocale,
    get accountUsage() { return accountUsage; }
  });
  const chatStatusBar = globalThis.AgentFactoryChat.statusBar({
    chatBot, statusBar, statusCatalog, state, settingsHome, uiLocale, agentsMenu, t, renderContextStatus, renderRemainingMeter, accountLimits,
    normalizeStatusItems, persist, vscode, statusSettings, statusCatalogList, defaultStatusItems, defaultPerformerStatusItems,
    modelButton, safeCountOrUndefined, currentCapabilities, safePercentOrUndefined,
    safeResetsAtOrUndefined, chatWorkUnits, contextStatusLabel, contextUsedStatusLabel,
    contextRemainingTokensLabel, contextUsedPercentLabel, formatPercent, formatResetsAt,
    formatElapsed, reasoningDisplayLabel, taskModeNames, enterAction, singleSettings, conducting, conductorAllTab, chatHelperSession,
    get chatHelperDock() { return chatHelperDock; }, get statusDragId() { return statusDragId; },
    set statusDragId(value) { statusDragId = value; },
    get statusRenderPending() { return statusRenderPending; },
    set statusRenderPending(value) { statusRenderPending = value; },
    get statusElements() { return statusElements; },
    get chatAgents() { return chatAgents; },
    get statusRenderKeys() { return statusRenderKeys; },
    get goalError() { return goalError; },
    get nativeGoal() { return nativeGoal; },
    get chatAgentSettings() { return chatAgentSettings; },
    get conductorUI() { return chatConductorUi; },
    get pipelineStatus() { return chatPipelineStatus; }
  });
  const chatAgents = globalThis.AgentFactoryChat.agents({
    agentsMenu, state, renderStatusBar: chatStatusBar.renderStatusBar, vscode, agentsList, t,
    closeWorktreeMenu() { if (openSettingId === "worktree") closeSettingMenu(false); },
    get chatTaskFlow() { return chatTaskFlow; }
  });
  document.addEventListener("click", event => {
    const target = event.target.closest?.("[data-maestro-workflow]");
    if (target) vscode.postMessage({ type: "control.center.open", workflowId: target.dataset.maestroWorkflow, taskId: target.dataset.maestroTask });
  });
  const chatTaskFlow = globalThis.AgentFactoryChat.taskFlow({
    indexedTimeline: chatTimeline.indexedTimeline, state, t, uiLocale, vscode, persist, get chatHelperDock() { return chatHelperDock; }
  });
  let contractListMessage;
  // Long-term contracts, each with the number of task briefs (short-term contracts) bound to it.
  function renderContractList() {
    const message = contractListMessage;
    const list = document.getElementById("contract-list-list");
    // A late host reply may outlive the retired task-history surface.
    if (!list) return;
    list.replaceChildren();
    globalThis.AgentFactoryLoading.refreshing(list, false);
    if (message.error) list.append(historyEmpty("contracts.failed"));
    else if (!message.contracts.length) list.append(historyEmpty("contracts.empty"));
    else for (const contract of message.contracts.filter((item, index, all) => all.findIndex(other => other.id === item.id) === index)) {
      const button = document.createElement("button");
      button.className = "setting-option contract-list-entry";
      const title = document.createElement("span");
      title.className = "contract-list-title";
      title.textContent = contract.title;
      const metadata = document.createElement("span");
      metadata.className = "contract-list-metadata";
      const linked = (state.projectTasks || []).filter(entry => entry && entry.contract?.id === contract.id).length;
      metadata.textContent = [contract.id + " · v" + contract.version, linked ? t("flow.task.count", linked) : ""].filter(Boolean).join(" · ");
      button.title = contract.title + " · " + metadata.textContent;
      button.append(title, metadata);
      button.addEventListener("click", () => vscode.postMessage({ type: "contract.open", id: contract.id }));
      list.append(button);
    }
    chatHistory.positionTaskHistory();
  }
  const statusElements = new Map();
  const statusRenderKeys = new WeakMap();
  let questionSourceId;
  let questionPageStart = 0;
  let questionListKey;
  const pendingQueueRows = new Map();
  const questionElements = new Map();
  // What the reader sees stays still while not following (Human 2026-11-14 and 2026-11-15, messages fbd228ab and 7c37101b:
  // "자동 스크롤 껐는데 자동으로 스크롤이 된다", "지휘자 스크롤이 진짜 이상한데"). The anchor is the first message starting in
  // view (in page order), else the one across its top. Messages render at their real height only when scrolled near
  // (content-visibility, 120px until then), the 200-message page drops older messages, and a conductor answer is placed in
  // the middle of the conversation; each moved what the reader sees, since the timeline opts out of browser anchoring.
  let readerAnchor;
  // Following the latest message (chat/timeline/scroll-follow.js); the timeline renders with it.
  const chatScrollFollow = globalThis.AgentFactoryChat.scrollFollow({
    persist,
    t,
    timeline,
    jumpToBottom,
    prompt,
    autoScrollButton,
    autoScrollState,
    chatTimeline,
    state,
    get followLatest() { return followLatest; }, set followLatest(value) { followLatest = value; },
    get readerAnchor() { return readerAnchor; }, set readerAnchor(value) { readerAnchor = value; },
    get autoScrollFrame() { return autoScrollFrame; }, set autoScrollFrame(value) { autoScrollFrame = value; }
  });
  let timelineEndId;

  const chatAttachments = globalThis.AgentFactoryChat.attachments({
    vscode, attachmentList, state, t, updateSendButton, persist, appendNotice: chatTimeline.appendNotice, createId, imageRejection: (...args) => chatComposerInput.imageRejection(...args),
    get chatImageConverter() { return chatImageConverter; }
  });
  const chatSecureInput = globalThis.AgentFactoryChat.secureInput({
    t, prompt, state, referencesChanged: function () { updateComposerControls(); persist(); }
  });
  // Claude Code's input (design-main-chat 27): "/" commands and Skills over the saved prompts, "@" files, image rules.
  const chatComposerInput = globalThis.AgentFactoryChat.composerInput({ state, t, vscode, prompt, persist, resizePrompt, updateComposerControls, modelButton,
    isComposing: event => chatShortcuts.shortcutComposing(event), appendNotice: (...args) => chatTimeline.appendNotice(...args), createId, uiLocale, appendEntry: entry => { state.timeline.push(entry); chatTimeline.renderTimeline(); persist(); },
    submit: () => chatComposer.submit(), permissions: () => chatPermissions, agentSettings: () => chatAgentSettings, promptShortcuts: options => globalThis.AgentFactoryChat.promptShortcuts({ ...options }) });
  const chatPromptShortcuts = chatComposerInput.promptShortcuts;
  const chatInputHistory = globalThis.AgentFactoryChat.inputHistory({
    prompt, state, t, secureMessage: chatTimeline.secureMessage, questions: () => chatTimeline.indexedTimeline().questions, visibleText: text => chatUserShell.shellVisibleText(text),
    onDraftChanged: function () { state.draft = prompt.value; inputFeedback.hidden = true; resizePrompt(); updateComposerControls(); persist(false, 150); }
  });
  const chatPendingQueue = globalThis.AgentFactoryChat.pendingQueue({
    filterPending: items => chatSessionTabs.filterPending(items),
    renderAssignment: (...args) => chatOutputPresenter.renderAssignment(...args),
    sessionLabel: agentId => chatSessionTabs.label(agentId),
    renderFlow: (...args) => chatOutputPresenter.renderFlow(...args),
    flowKey: (...args) => chatOutputPresenter.flowKey(...args),
    state, t, pendingQueueRows, vscode, cancelRun, uiLocale, submissionFromExecution: chatTimeline.submissionFromExecution, chatShortcuts,
    hasComposerContent, renderSubmission: chatTimeline.renderSubmission, prompt, renderAll: chatTimeline.renderAll, resizePrompt, persist,
    restoreEvidence: context => chatEvidence.restore(context),
    timeline, emptyState, createModeIcon,
    renderUserText: (content, text) => chatSecureInput.renderUserText(content, text),
    renderHistoryAttachments: (content, attachments) => chatAttachments.renderHistoryAttachments(content, attachments),
    // Waiting messages follow the latest output, so they are shown only while the latest page is displayed.
    atLatest: () => !timelineEndId
  });
  const chatActivities = globalThis.AgentFactoryChat.activities({
    state, t, uiLocale, vscode, chatTerminal, taskModeNames, chatAgents, chatTaskFlow, chatMarkdown, get chatHelperDock() { return chatHelperDock; }
  });
  // The soloist's helpers above the composer (Human 2026-12-05, chat/helpers/helper-dock.js).
  const chatHelperDock = globalThis.AgentFactoryChat.helperDock({ state, t, persist, uiLocale, vscode, chatActivities, chatTaskFlow, helperIdentity: chatTimeline.helperIdentity,
    appendNotice: chatTimeline.appendNotice, enabled: () => !settingsHome && state.role === "main" && state.conductorChat !== true });
  // The interview (unit E2) names the session of a reply through submit.resendTo before it calls submit; both reach
  // the composer's own submit, which is created below once the features it reads exist.
  const submit = Object.defineProperty((...args) => chatComposer.submit(...args), "resendTo", {
    get: () => chatComposer.submit.resendTo, set: value => { chatComposer.submit.resendTo = value; } });
  const chatInterview = globalThis.AgentFactoryChat.interview({
    indexedTimeline: chatTimeline.indexedTimeline, state, submit, renderAll: chatTimeline.renderAll, persist, dock: document.getElementById("interview-dock"), toggle: document.getElementById("interview-button"),
    // The decision and interview messages from the host (unit E2) redraw these.
    createId, renderRunStatus, updateConversationClearControl, renderPendingQueue: () => chatPendingQueue.renderPendingQueue(),
    scheduleTimelineRender: () => chatTimeline.scheduleTimelineRender(), renderStatusBar: () => chatStatusBar.renderStatusBar(),
    sessionLabel: agentId => chatSessionTabs.label?.(agentId), t, focusPrompt: () => prompt.focus(),
    // The [전체] tab and the tab of the session conducting the interview show it; other tabs do not (Human 2026-11-11).
    tabShows: owner => !chatSessionTabs.room?.() && !chatSessionTabs.newSession?.() && (!chatSessionTabs.target?.() || chatSessionTabs.target?.() === owner),
    // A decision asked in prose: the box links to that answer in the timeline.
    revealAnswer: runIds => revealRequest(undefined, runIds, true),
    get conductorUI() { return chatConductorUi; }, get providerQuestions() { return chatPermissions.questions; }
  });
  const chatPermissions = globalThis.AgentFactoryChat.permissions({ state, t, vscode, prompt, persist, appendNotice: chatTimeline.appendNotice,
    scheduleTimelineRender: () => chatTimeline.scheduleTimelineRender() });
  // The conductor screen can ask this chat to show a request's original message or its pending question.
  const chatRequestTracker = globalThis.AgentFactoryChat.requestTracker({
    t,
    focusComposer: () => prompt.focus(),
    report: (message, found) => vscode.postMessage({ type: "requests.reveal.result", chatId: message.chatId, messageId: message.messageId, found }),
    historyCursor: () => state.historyNextBefore,
    loadHistory: before => vscode.postMessage({ type: "history.request", before }),
    reveal: revealRequest
  });
  // The original message (or the answer that asks a decision), moving the mounted window to it when it is not mounted.
  function revealRequest(messageId, runIds, decision, helper) {
    if (typeof helper === "string" && chatHelperDock.select(helper, { reveal: true, read: true })) return true;
    const everything = chatConductorUi.events?.(state.timeline) || state.timeline;
    const matches = item => decision
      ? item.type === "assistant" && runIds.some(id => item.runId === id || item.presentation?.runs?.some(run => run.runId === id))
      : item.type === "user" && (item.id === messageId || runIds.some(id => item.id === "history-user-" + id));
    const found = decision ? everything.findLast(matches) : everything.find(matches);
    if (!found) return false;
    // A conductor session tab that hides the message gives way to the tab that shows it (Human 2026-11-08).
    chatSessionTabs.showEvent?.(found, everything);
    const projected = chatSessionTabs.filter?.(everything) || everything;
    const index = projected.indexOf(found);
    if (index < 0) return false;
    followLatest = false;
    chatTimeline.showAround(projected[index].id);
    const element = [...timeline.querySelectorAll(".message")].find(node => node.dataset.id === projected[index].id);
    if (!element) return false;
    // From the work tab's helper count: show that helper's box below the owner's message.
    const messages = [...timeline.querySelectorAll(".message")];
    const helperRow = typeof helper === "string" && messages.slice(messages.indexOf(element))
      .flatMap(node => [...node.querySelectorAll(".helper-row")]).find(row => row.dataset.helperAgent === helper);
    if (helperRow) {
      helperRow.scrollIntoView({ block: "center" });
      helperRow.tabIndex = -1;
      helperRow.focus({ preventScroll: true });
      helperRow.classList.add("request-revealed");
      setTimeout(() => helperRow.classList.remove("request-revealed"), 2400);
      return true;
    }
    element.scrollIntoView({ block: "center" });
    if (element.tabIndex < 0 || !element.hasAttribute("tabindex")) element.tabIndex = -1;
    if (!decision) element.focus({ preventScroll: true });
    element.classList.add("request-revealed");
    setTimeout(() => element.classList.remove("request-revealed"), 2400);
    return true;
  }
  const chatSessionTabs = globalThis.AgentFactoryChat.sessionTabs({ state, t, persist, scheduleTimelineRender: chatTimeline.scheduleTimelineRender, onChange: () => { updateModeControls(); syncOwnerRoom(); chatInterview.renderInterviewDock?.(); },
    vscode, models: () => settingOptions.model, modelLabel: model => chatAgentSettings.modelOptionLabel(model),
    // A reset binding starts the view over: the Goal, the timeline window, message views and scroll-follow are chat.js's.
    resetConversationView: () => {
      nativeGoal = null; goalError = undefined; timelineEndId = undefined;
      chatTimeline.messageViewStates.clear(); followLatest = true;
      chatTimeline.renderTimeline();
    },
    bound: () => { updateModeControls(); chatNavigation.closeSessionMenu(false); renderRunStatus(); persist(); },
    renamed: () => { chatStatusBar.renderStatusBar(); persist(); } });
  // "@A03" in the composer names the session a message goes to, on every tab of a conductor chat (Human 2026-11-10,
  // messages 416c3716 and 11765da7: "@2" did nothing on a session tab).
  const chatSessionMentions = globalThis.AgentFactoryChat.sessionMentions({ t, prompt, menu: document.getElementById("session-mention-menu"),
    sessions: () => state.role === "main" ? chatSessionTabs.list?.() || [] : [],
    isComposing: event => chatShortcuts.shortcutComposing(event),
    onDraftChanged: function () { resizePrompt(); updateComposerControls(); persist(); } });
  // "#N" holds the conductor chat's message target until "#0" (사용자님 2026-12-05); the composer shows it as one chip.
  const chatOwnerTarget = globalThis.AgentFactoryChat.ownerTarget({ state, t, vscode, components: globalThis.AgentFactoryComponents, toolbar: document.querySelector(".composer-actions-start"), onChanged: () => updateComposerControls() });
  globalThis.AgentFactoryChat.joinChat({ state, t, vscode, anchor: document.getElementById("direct-button") }); // A single joins a conductor chat.
  const chatSecureKeyPicker = globalThis.AgentFactoryChat.secureKeyPicker({ t, vscode, prompt,
    menu: document.getElementById("secure-key-menu"),
    enabled: () => state.role === "main", attached: () => state.secureKeyReferences || [],
    attach: name => chatSecureInput.addReference(name),
    isComposing: event => chatShortcuts.shortcutComposing(event),
    onDraftChanged: function () { state.draft = prompt.value; resizePrompt(); updateComposerControls(); persist(); } });
  // "!" at the start of the composer: shell mode, run by the extension host without a model (Human 2026-11-15).
  const chatUserShell = globalThis.AgentFactoryChat.userShell({ t, vscode, prompt, composer: document.querySelector(".composer"), state, createId,
    persist: (...args) => persist(...args), scheduleTimelineRender: () => chatTimeline.scheduleTimelineRender(), terminal: () => chatTerminal,
    menuOpen: () => chatPromptShortcuts.open || chatSessionMentions.open || chatSecureKeyPicker.open,
    isSend: event => chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.send) || (chatShortcuts.shortcuts.send === "Enter" && chatShortcuts.shortcutFromEvent(event) === "Enter"),
    isComposing: event => chatShortcuts.shortcutComposing(event),
    onModeChanged: () => { updateModeControls(); updateComposerControls(); },
    onDraftChanged: function () { inputFeedback.hidden = true; resizePrompt(); updateComposerControls(); },
    feedback: text => { inputFeedback.textContent = text; inputFeedback.hidden = false; },
    reveal: () => { followLatest = true; } });
  chatUserShell.restoreShell();
  // The owners' room replaces the conversation while open, under its "← 대화로" bar (Human 2026-11-16, message 97be03b0,
  // back from the modal of 4c0d54c8); the conversation is kept as it is under it. The two-bubble button, "← 대화로" or
  // Escape close it. Only the conversation region is covered: the composer below keeps writing to the room.
  const singleChat = () => state.role === "main" && state.conductorChat === false && Boolean(state.agentId);
  const chatOwnerRoom = globalThis.AgentFactoryChat.ownerRoom({ t, vscode, sessions: () => chatSessionTabs.list?.() || [], direct: singleChat,
    toggle: () => chatSessionTabs.showRoom?.(!chatSessionTabs.roomShown?.()) });
  const ownerRoomModal = document.getElementById("owner-room-modal");
  const ownerRoomDialog = document.getElementById("owner-room-dialog");
  let ownerRoomShown = false;
  const closeOwnerRoom = () => { if (!chatOwnerRoom?.back?.()) chatSessionTabs.showRoom?.(false); };
  document.getElementById("owner-room-close")?.addEventListener("click", closeOwnerRoom);
  function hideOwnerRoomModal() {
    // The closing fade plays when motion is allowed; reduced motion (no animation) hides it at once.
    const finish = () => { if (!ownerRoomShown) { ownerRoomModal.hidden = true; delete ownerRoomModal.dataset.closing; chatOwnerRoom?.show(false); } };
    ownerRoomModal.dataset.closing = "";
    if (getComputedStyle(ownerRoomDialog).animationName === "none") { finish(); return; }
    const ended = event => { if (event.target !== ownerRoomDialog) return; ownerRoomDialog.removeEventListener("animationend", ended); finish(); };
    ownerRoomDialog.addEventListener("animationend", ended);
    setTimeout(finish, 400);
  }
  function syncOwnerRoom() {
    const open = chatSessionTabs.roomShown?.() === true;
    document.querySelector(".timeline-region")?.classList.toggle("owner-room-open", open);
    chatNavigation.updateQuestionControl?.();
    chatOwnerRoom?.syncButton?.(open);
    if (!ownerRoomModal || open === ownerRoomShown) { if (open) chatOwnerRoom?.show(true); return; }
    ownerRoomShown = open;
    if (open) {
      delete ownerRoomModal.dataset.closing;
      ownerRoomModal.hidden = false;
      chatOwnerRoom?.show(true);
      ownerRoomDialog.focus({ preventScroll: true });
      return;
    }
    // Focus returns to the button, unless the reader is writing in the composer.
    const active = document.activeElement;
    if (!active || active === document.body || ownerRoomModal.contains(active)) (chatOwnerRoom?.button?.() || questionButton).focus({ preventScroll: true });
    hideOwnerRoomModal();
  }
  const chatOutputPresenter = globalThis.AgentFactoryChat.outputPresenter({
    state, t, vscode, sessionName: agentId => chatSessionTabs.label?.(agentId), sessionDetail: agentId => chatSessionTabs.detail?.(agentId),
    sessionChoices: agentId => chatSessionTabs.choices?.(agentId), resendTo: (messageId, agentId) => chatComposer.resendToSession(messageId, agentId),
    revealOutput: id => { chatTimeline.showAround(id); },
    renderAssistant: (content, event) => event.streaming ? chatTimeline.renderPreviewMarkdown(content, event.text, event) : chatTimeline.renderAssistantContent(content, event)
  });
  const chatPipelineStatus = globalThis.AgentFactoryChat.pipelineStatus({ state, t, formatElapsed });
  const chatConductorUi = globalThis.AgentFactoryChat.conductorUi({
    state, timeline, vscode, persist, renderAll: chatTimeline.renderAll, uiLocale, t,
    models: () => ({ main: chatAgentSettings.effectiveAgentValue("main", "model"), work: chatAgentSettings.effectiveAgentValue("work", "model") }),
    renderQuestion: (content, event) => chatTimeline.renderAssistantContent(content, event),
    submitAnswer: text => chatComposer.submit("direct", "normal", false, text)
  });
  const chatAgentSettings = globalThis.AgentFactoryChat.agentSettings({
    state, t, settingsHome, fastModeButton, currentCapabilities, settingOptions, reasoningDisplayLabel, createId,
    uiLocale, normalizeAgentFastModes, persist, saveComposerSettings, updateModeControls, vscode,
    modelMenu, modelButton, createModeIcon, executionModeName,
    executionModeExplanation, renderStatusBar: chatStatusBar.renderStatusBar,
    get openSettingId() { return openSettingId; },
    get chatProviders() { return chatProviders; },
    get conductorUI() { return chatConductorUi; },
    singleSettings: () => singleSettings()
  });
  const chatEvidence = globalThis.AgentFactoryChat.evidence({ state, container: document.getElementById("composer-evidence"), t, persist });
  const chatBlockComments = globalThis.AgentFactoryChat.blockComments({ state, t, persist, prompt, container: document.getElementById("composer-comments"), onChange: updateSendButton });
  const chatComposer = globalThis.AgentFactoryChat.composer({
    state, t, vscode, prompt, inputFeedback, chatBlockComments,
    chatSessionTabs, chatSessionMentions, chatOwnerTarget, chatUserShell, chatInterview, chatWorkUnits, chatConductorUi, chatEvidence,
    chatAgentSettings, chatSecureInput, chatPermissions, chatComposerInput,
    taskModeNames, enterAction, currentCapabilities, singleSettings, workIsolationActive, appendNotice: chatTimeline.appendNotice, secureMessage: chatTimeline.secureMessage,
    createId, saveComposerSettings, renderAll: chatTimeline.renderAll, resizePrompt, persist,
    get conversationClearing() { return conversationClearing; },
    get followLatest() { return followLatest; },
    set followLatest(value) { followLatest = value; }
  });
  chatTimeline.connect();
  globalThis.AgentFactoryI18n.apply(document, uiLocale());
  document.documentElement.lang = uiLocale();
  prompt.value = state.draft;
  chatTimeline.renderAll();
  resizePrompt();
  // Answers still shown unfinished may have ended while the host was away; the host checks and presents them.
  const unfinishedRuns = state.timeline.flatMap(item => (item.presentation?.runs || [])
    .filter(run => (!run.final || item.presentation.delivery === "pending") && run.agentId && run.runId))
    .map(run => ({ agentId: run.agentId, runId: run.runId }));
  vscode.postMessage({ type: "client.ready", pendingMessageIds: state.pendingRequests.map(item => item.id), pendingRequests: chatPendingQueue.requestSnapshots(),
    ...(unfinishedRuns.length ? { unfinishedRuns } : {}) });
  const restoreImages = state.attachments.filter(function (item) { return item.kind === "image"; })
    .map(function (item) { return { id: item.id, name: item.name, target: "composer" }; });
  for (const event of [...state.timeline, ...state.pendingRequests]) {
    for (const item of Array.isArray(event.attachments) ? event.attachments : []) {
      if (item.kind === "image" && restoreImages.length < 100) restoreImages.push({ id: item.id, name: item.name, target: "history" });
    }
  }
  if (restoreImages.length) vscode.postMessage({ type: "attachments.restore", attachments: restoreImages });

  let syntaxThemeClass = document.body.className;
  new MutationObserver(function () {
    const nextThemeClass = document.body.className;
    if (nextThemeClass === syntaxThemeClass) return;
    syntaxThemeClass = nextThemeClass;
    chatSyntax.syntaxRevision += 1;
    chatTimeline.renderTimeline();
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });

  globalThis.AgentFactoryChat.globalKeys({
    chatBot, chatShortcuts, chatUserShell, factoryBot, persist, prompt, renderRunStatus, state, t,
    get elapsedTimerId() { return elapsedTimerId; }, set elapsedTimerId(value) { elapsedTimerId = value; }
  });
  const chatHistory = globalThis.AgentFactoryChat.history({
    displayUserText: chatTimeline.displayUserText,
    renderImages: (content, run) => chatOutputPresenter.renderImages(content, run),
    handleSettingMenuKeydown, vscode, questionButton, t, closeQuestionMenu: chatNavigation.closeQuestionMenu,
    renderAssistantMarkdown: chatMarkdown.renderAssistantMarkdown, assistantDisplayText, historyEmpty,
    state, renderSessionList: () => chatNavigation.renderSessionList()
  });

  function historyEmpty(key) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = t(key);
    return empty;
  }

  globalThis.AgentFactoryChat.composerEvents({
    attachButton, cancelRun, chatAgents, chatAgentSettings, chatAttachments, chatBot, chatComposer, chatInputHistory,
    chatNavigation, chatPromptShortcuts, chatScrollFollow, chatSecureKeyPicker, chatSessionMentions, chatSessionTabs,
    chatShortcuts, chatUserShell, factoryBot, fastModeButton, hasComposerContent, inputFeedback, isolationSession,
    modelButton, openSetting, orchestrateModeButton, persist, prompt, questionButton, questionMenu, renderRunStatus,
    resizePrompt, saveComposerSettings, sendButton, singleSettings, state, t, updateComposerControls,
    updateModeControls, vscode, workIsolationButton, workIsolationValue,
    get composerLayoutFrame() { return composerLayoutFrame; }, set composerLayoutFrame(value) { composerLayoutFrame = value; }
  });




  globalThis.AgentFactoryChat.transcriptEvents({
    agentsMenu, attachButton, cancelRun, chatAgents, chatAttachments, chatNavigation, chatScrollFollow,
    chatSecureInput, chatSessionTabs, chatStatusBar, chatTimeline, closeOwnerRoom, closeSettingMenu, dropOverlay,
    longPasteThreshold, prompt, questionMenu, sessionMenu, state, statusSettings, t, timeline, vscode,
    get autoScrollFrame() { return autoScrollFrame; }, get followLatest() { return followLatest; }, set followLatest(value) { followLatest = value; },
    get openSettingId() { return openSettingId; },
    get selectionRenderPending() { return selectionRenderPending; }, set selectionRenderPending(value) { selectionRenderPending = value; },
    get transcriptPointerId() { return transcriptPointerId; }, set transcriptPointerId(value) { transcriptPointerId = value; }
  });
  window.addEventListener("message", function (event) {
    const message = event.data;
    if (!message || typeof message.type !== "string") {
      return;
    }
    // Each feature's script handles its own messages; this boot script hands them over by name. The boot script's own
    // messages are split by area in chat/host-messages/ (unit 30); their handlers are created at the end of this script.
    if (chatInterview.receive(message) || chatPermissions.receive(message)) return;
    if (chatSetupMessages.receive(message)) return;
    if (chatConversationMessages.receive(message)) return;
    chatRunMessages.receive(message);
  });

  const chatImageConverter = globalThis.AgentFactoryChat.imageConverter({
    createId, t, vscode, state, renderAttachments: chatAttachments.renderAttachments, updateSendButton, persist
  });

  const { openLocalSettings, selectSettingsTab } = globalThis.AgentFactoryChat.settingsTabs({
    chatAgentSettings, chatBot, chatShortcuts, chatStatusBar, closeSettingMenu, persist, settingsHome, state,
    statusSettings, vscode,
    tabOrder: tabs => globalThis.AgentFactoryChat.settingsTabOrder({ tabs, state, persist, t }),
    get chatProviders() { return chatProviders; }, get chatTestEnvironment() { return chatTestEnvironment; }
  });
  const chatTestEnvironment = globalThis.AgentFactoryChat.testEnvironment({ vscode, t });
  const chatProviders = globalThis.AgentFactoryChat.providers({
    appendNotice: chatTimeline.appendNotice, t, vscode,
    canRepair: () => !settingsHome && state.role === "main" && state.runtimeAvailable === true && Boolean(state.capabilities),
    requestRepair(text) {
      chatStatusBar.closeStatusSettings();
      return chatComposer.submit("direct", "normal", false, text) === true;
    },
    openProviderSettings() {
      if (!settingsHome) { openLocalSettings(); statusSettings.classList.remove("is-local"); }
      statusSettings.hidden = false;
      const tab = document.getElementById("settings-tab-providers");
      if (tab && !statusSettings.hidden) selectSettingsTab(tab);
    }
  });

  function createId() {
    return globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  const languageControl = document.getElementById("ui-language");
  languageControl.value = state.uiLanguage;
  languageControl.addEventListener("change", function () {
    const feedback = globalThis.AgentFactoryI18n.describe(inputFeedback.textContent);
    state.uiLanguage = languageControl.value;
    displayLanguage = state.uiLanguage;
    document.documentElement.lang = uiLocale();
    globalThis.AgentFactoryI18n.apply(document, uiLocale());
    chatShortcuts.renderShortcuts();
    inputFeedback.textContent = localizedText(inputFeedback.textContent, feedback);
    chatTimeline.renderAll();
    chatStatusBar.renderStatusCatalog();
    chatAgentSettings.renderModelSettings(settingsHome ? document.getElementById("global-agent-settings") : modelMenu, false, settingsHome);
    chatAgentSettings.renderGeneralSettings();
    chatNavigation.renderQuestionList();
    chatNavigation.renderSessionList();
    chatAgents.renderAgentsList();
    chatBot.renderFactoryBot();
    persist();
  });
  if (settingsHome) {
    chatAgentSettings.renderGeneralSettings();
    globalThis.AgentFactorySettingsHome.mount({ vscode, state, saved, persist, t, selectTab: selectSettingsTab });
  }
  const chatSetupMessages = globalThis.AgentFactoryChat.setupMessages({
    chatAgentSettings, chatAttachments, chatBot, chatImageConverter, chatProviders, chatSecureKeyPicker,
    chatShortcuts, chatStatusBar, chatSudo, chatSyntax, chatTestEnvironment, chatTimeline, chatUserShell,
    chatWorkUnits, currentCapabilities, factoryBot, modelMenu, normalizeAgentFastModes, normalizeCapturedRun,
    normalizeModel, normalizeSettingValue, normalizeStatusItems, persist, prompt, renderRunStatus, renderSettingMenu,
    resetConversationState, safeCount, safeCountOrUndefined, safePercentOrUndefined, safeResetsAtOrUndefined,
    saveComposerSettings, selectSettingsTab, settingOptions, settingsHome, startDocsAudit, state, statusSettings, t,
    uiLocale, updateModeControls, updateRunControls, updateSendButton, vscode,
    get accountUsage() { return accountUsage; }, set accountUsage(value) { accountUsage = value; },
    get goalError() { return goalError; }, set goalError(value) { goalError = value; },
    get hostInitialized() { return hostInitialized; }, set hostInitialized(value) { hostInitialized = value; },
    get nativeGoal() { return nativeGoal; }, set nativeGoal(value) { nativeGoal = value; }, get openSettingId() { return openSettingId; }
  });
  const chatConversationMessages = globalThis.AgentFactoryChat.conversationMessages({
    chatAgents, chatEvidence, chatHistory, chatNavigation, chatOutputPresenter, chatOwnerRoom, chatOwnerTarget, chatPendingQueue,
    chatRequestTracker, chatSessionTabs, chatStatusBar, chatTaskFlow, chatTimeline, persist, prompt, chatHelperDock, chatHelperSession,
    renderContractList, renderRunStatus, resetConversationState, resizePrompt, setConversationClearing, state,
    syncOwnerRoom, updateExecutionControl, updateModeControls, updateSendButton,
    get contractListMessage() { return contractListMessage; }, set contractListMessage(value) { contractListMessage = value; },
    get followLatest() { return followLatest; }, set followLatest(value) { followLatest = value; },
    get legacyNoteDraft() { return legacyNoteDraft; }, set legacyNoteDraft(value) { legacyNoteDraft = value; },
    get timelineEndId() { return timelineEndId; }, set timelineEndId(value) { timelineEndId = value; }
  });
  const chatRunMessages = globalThis.AgentFactoryChat.runMessages({
    chatAgents, chatAgentSettings, chatBot, chatComposer, chatDesktopBot, chatOutputPresenter, chatPendingQueue,
    chatPromptShortcuts, chatRequestTracker, chatScrollFollow, chatSessionTabs, chatStatusBar, chatTaskFlow,
    chatTimeline, chatWorkUnits, createId, currentCapabilities, factoryBot, modelMenu, persist, prompt,
    renderRunStatus, resizePrompt, safeCount, safeCountOrUndefined, safePercentOrUndefined, safeResetsAtOrUndefined,
    settingOptions, startDocsAudit, state, t, uiLocale, updateConversationClearControl, updateRunControls,
    updateSendButton, vscode,
    get followLatest() { return followLatest; }, set followLatest(value) { followLatest = value; }, get openSettingId() { return openSettingId; }
  });
})();
