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
  function decisionApproval(value) {
    if (!value || typeof value !== "object") return undefined;
    const request = typeof value.request === "string" && value.request.trim() ? value.request.trim() : undefined;
    const irreversible = Array.isArray(value.irreversible) ? value.irreversible.filter(item => typeof item === "string" && item.trim()) : [];
    return request || irreversible.length ? { request, irreversible } : undefined;
  }
  function reasoningDisplayLabel(value) { return value ? uiLocale() === "en" ? value : t("ui." + value) : t("ui.default"); }

  const chatSyntax = globalThis.AgentFactoryChat.syntax({
    createActivityPhase: (...args) => chatTimeline.createActivityPhase(...args), t, renderTimeline: (...args) => chatTimeline.renderTimeline(...args),
    get state() { return state; }
  });
  const chatMarkdown = globalThis.AgentFactoryChat.markdown({
    t, vscode, applySyntaxHighlighting: chatSyntax.applySyntaxHighlighting,
    get state() { return state; }
  });
  const timeline = document.getElementById("timeline");
  const jumpToBottom = document.getElementById("jump-to-bottom");
  const chatTerminal = globalThis.AgentFactoryChat.terminal({
    t, createActivityPhase: (...args) => chatTimeline.createActivityPhase(...args), timeline, chatSyntax
  });
  const chatActivityRows = globalThis.AgentFactoryChat.activityRows({
    t, timeline, chatTerminal, chatSyntax, chatMarkdown, isRunning: () => state.running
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
  const chatSudo = globalThis.AgentFactoryChat.sudo({
    t, inputFeedback, vscode
  });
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
    get chatNavigation() { return chatNavigation; },
    get chatHistory() { return chatHistory; }
  });
  function botDisplayName() {
    return t(state.companionAvailable ? "bot.name.lumi" : "bot.name.factory");
  }
  // The conversation timeline (chat/timeline/timeline.js); collapseCancellationNotices and collapseAdjacentReads restore `state`.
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
    get chatSecureInput() { return chatSecureInput; },
    get chatPendingQueue() { return chatPendingQueue; },
    get chatActivities() { return chatActivities; },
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
  const state = {
    secureMessageIds: saved?.secureMessageIds || [],
    guidanceExpanded: Array.isArray(saved?.guidanceExpanded) ? saved.guidanceExpanded.filter(id => typeof id === "string") : [],
    panelId: typeof saved?.panelId === "string" ? saved.panelId : undefined,
    agentId: typeof saved?.agentId === "string" ? saved.agentId : undefined,
    capturedRun: normalizeCapturedRun(saved?.capturedRun, saved?.agentId),
    conversationId: typeof saved?.conversationId === "string" ? saved.conversationId : undefined,
    title: typeof saved?.title === "string" && saved.title.trim()
      ? saved.title === "Main Agent" && (saved?.role ?? "main") === "main" ? "수행자" : saved.title
      : "수행자",
    role: ["main", "work", "verification"].includes(saved?.role) ? saved.role : "main",
    verifiedWorkRunId: typeof saved?.verifiedWorkRunId === "string" ? saved.verifiedWorkRunId : undefined,
    draft: typeof saved?.draft === "string" ? saved.draft : "",
    evidenceSelections: Array.isArray(saved?.evidenceSelections) ? saved.evidenceSelections : [],
    secureKeyReferences: settingsHome ? [] : saved?.secureKeyReferences,
    autoScroll: saved?.autoScroll !== false,
    // Ordinary Enter sends orchestrator mode unless the Human switches this chat to worker mode (direct).
    orchestrateMode: saved?.orchestrateMode !== false,
    // Per project; the host restores it on initialize and stores every change.
    workIsolation: false,
    // A conductor chat's owner sessions with their own Work isolation value, by agent ID; the host restores them too.
    sessionWorkIsolation: {},
    docsAuditInterval: "off",
    uiLanguage: ["auto", "ko", "en"].includes(saved?.uiLanguage) ? saved.uiLanguage : "auto",
    settingsTabOrder: saved?.settingsTabOrder,
    botsEnabled: false,
    botsAvailable: true,
    companionAvailable: true,
    botVisible: saved?.botVisible !== false,
    botPosition: Number.isFinite(saved?.botPosition?.x) && Number.isFinite(saved?.botPosition?.y) ? { x: saved.botPosition.x, y: saved.botPosition.y } : undefined,
    botAnimations: saved?.botAnimations !== false,
    botCare: restoreBotCare(saved?.botCare),
    attachments: Array.isArray(saved?.attachments) ? saved.attachments.filter(function (item) {
      return item && !item.pending && !item.previewUri?.startsWith("blob:") && item.data === undefined;
    }) : [],
    startedMessageIds: Array.isArray(saved?.startedMessageIds) ? saved.startedMessageIds : [],
    pendingRequests: Array.isArray(saved?.pendingRequests) ? saved.pendingRequests.map(item => ({ ...item, hostAcknowledged: false, rejected: false, confirming: true })) : [],
    messageRoutes: saved?.messageRoutes || {},
    // A conductor chat shows every session's conversation; a saved session tab of an earlier version is not read
    // (Human 2026-11-15: the tab bar moved to the owner window). Where each session's own history continues stays.
    sessionHistory: {},
    recoveredRequest: saved?.recoveredRequest,
    conductorView: {
      filter: ["all", "tasks", "decisions"].includes(saved?.conductorView?.filter) ? saved.conductorView.filter : "all",
      target: typeof saved?.conductorView?.target === "string" ? saved.conductorView.target : "",
      collapsed: { ...saved?.conductorView?.collapsed }, answers: { ...saved?.conductorView?.answers }
    },
    timeline: chatTimeline.collapseAdjacentReads(chatTimeline.collapseCancellationNotices(Array.isArray(saved?.timeline) ? saved.timeline : [])),
    statusItems: normalizeStatusItems(saved?.statusItems),
    shellMode: saved?.shellMode === true || undefined,
    performerStatusItems: Array.isArray(saved?.performerStatusItems) ? normalizeStatusItems(saved.performerStatusItems) : undefined,
    projectName: typeof saved?.projectName === "string" ? saved.projectName : "",
    pendingDecisionRunId: undefined,
    pendingDecisionCanApprove: false,
    pendingDecisionApproval: undefined,
    decisionSubmitting: false,
    executionMode: saved?.agentId ? undefined : "danger-full-access",
    runtimeAvailable: false,
    branch: undefined,
    capabilities: undefined,
    running: saved?.running === true,
    agentModels: saved?.agentModels || {},
    agentFastModes: normalizeAgentFastModes(saved?.agentFastModes, saved?.modelFastModes),
    model: normalizeModel(saved?.model),
    reasoning: normalizeSettingValue(saved?.reasoning, settingOptions.reasoning),
    agentSettingsVersion: saved?.agentSettingsVersion === 1 ? 1 : undefined,
    agentSettingsScope: ["global", "project", "chat"].includes(saved?.agentSettingsScope) ? saved.agentSettingsScope : undefined,
    agentSettingsSet: typeof saved?.agentSettingsSet === "string" && saved.agentSettingsSet.trim() ? saved.agentSettingsSet.trim() : "Chat",
    fastMode: saved?.fastMode === true,
    goalMode: false,
    businessMode: "normal",
    maestroMode: saved?.maestroMode === true,
    taskMode: "direct",
    workLoopMode: false,
    queueCount: 0,
    contextUsedTokens: safeCountOrUndefined(saved?.contextUsedTokens),
    contextWindowTokens: safeCountOrUndefined(saved?.contextWindowTokens),
    weeklyUsedPercent: safePercentOrUndefined(saved?.weeklyUsedPercent),
    fiveHourUsedPercent: safePercentOrUndefined(saved?.fiveHourUsedPercent),
    weeklyResetsAt: safeResetsAtOrUndefined(saved?.weeklyResetsAt),
    fiveHourResetsAt: safeResetsAtOrUndefined(saved?.fiveHourResetsAt),
    runExecutionStatus: typeof saved?.runExecutionStatus === "string" ? saved.runExecutionStatus : undefined,
    runProgress: typeof saved?.runProgress === "string" ? saved.runProgress : "",
    runProgressLocalization: saved?.runProgressLocalization,
    runStartedAt: Number.isFinite(saved?.runStartedAt) ? saved.runStartedAt : undefined,
    // Loop cards are restored from the runtime: another window may have deleted
    // their files while this Webview's persisted cache was closed.
    taskFlows: Array.isArray(saved?.taskFlows) ? saved.taskFlows.filter(flow => flow && typeof flow === "object" && !flow.engine).slice(-100) : [],
    runPanelExpanded: saved?.runPanelExpanded === true,
    runPanelUserChoice: saved?.runPanelUserChoice === true,
    sessions: [],
    sessionsLoading: false,
    historyNextBefore: saved?.historyNextBefore,
    workflows: [],
    childAgents: Array.isArray(saved?.childAgents) ? saved.childAgents : [],
    agentsLoading: false,
    workUnitsKnown: false,
    workUnits: {
      activeUnits: Number.isInteger(saved?.workUnits?.activeUnits) ? saved.workUnits.activeUnits : 0,
      workActive: Number.isInteger(saved?.workUnits?.workActive) ? saved.workUnits.workActive : 0,
      verificationActive: Number.isInteger(saved?.workUnits?.verificationActive) ? saved.workUnits.verificationActive : 0,
      totalCalled: Number.isInteger(saved?.workUnits?.totalCalled) ? saved.workUnits.totalCalled : 0
    }
  };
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
  // Outcomes that need no action stay briefly after a run, then the status line clears; failures and decisions remain.
  const SETTLED_FEEDBACK = globalThis.AgentFactoryRunStatus.chatFeedback.settled;
  const SETTLED_FEEDBACK_MS = 4000;
  let settledFeedbackTimer;
  let followLatest = true;
  let selectionRenderPending = false;
  let transcriptPointerId;
  let autoScrollFrame;
  const chatNavigation = globalThis.AgentFactoryChat.navigation({
    displayUserText: chatTimeline.displayUserText, secureMessage: chatTimeline.secureMessage,
    closeSettingMenu, sessionMenu, state, vscode, prompt, questionMenu, questionButton,
    promptSurface, questionTabs, historyEmpty, matchesShortcut: chatShortcuts.matchesShortcut, shortcuts: chatShortcuts.shortcuts, indexedTimeline: chatTimeline.indexedTimeline, uiLocale,
    eventVersion: chatTimeline.eventVersion, t, questionList, createModeIcon, renderTimeline: chatTimeline.renderTimeline, updateAutoScrollControl: (...args) => chatScrollFollow.updateAutoScrollControl(...args),
    sessionList,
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
    get timelineEndId() { return timelineEndId; },
    set timelineEndId(value) { timelineEndId = value; }
  });
  const chatStatusBar = globalThis.AgentFactoryChat.statusBar({
    chatBot, statusBar, statusCatalog, state, settingsHome, uiLocale, agentsMenu, t, renderContextStatus, renderRemainingMeter, accountLimits,
    normalizeStatusItems, persist, vscode, statusSettings, statusCatalogList, defaultStatusItems, defaultPerformerStatusItems,
    modelButton, safeCountOrUndefined, currentCapabilities, safePercentOrUndefined,
    safeResetsAtOrUndefined, chatWorkUnits, contextStatusLabel, contextUsedStatusLabel,
    contextRemainingTokensLabel, contextUsedPercentLabel, formatPercent, formatResetsAt,
    formatElapsed, reasoningDisplayLabel, taskModeNames, enterAction, singleSettings, conducting, conductorAllTab,
    get statusDragId() { return statusDragId; },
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
    indexedTimeline: chatTimeline.indexedTimeline, state, t, vscode,
    persist, childAgentStatusLabel: chatAgents.childAgentStatusLabel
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
    vscode, attachmentList, state, t, updateSendButton, persist, appendNotice: chatTimeline.appendNotice, createId,
    get chatImageConverter() { return chatImageConverter; }
  });
  const chatSecureInput = globalThis.AgentFactoryChat.secureInput({
    t, prompt, state, referencesChanged: function () { updateComposerControls(); persist(); }
  });
  const chatPromptShortcuts = globalThis.AgentFactoryChat.promptShortcuts({
    t, vscode, prompt, menu: document.getElementById("prompt-shortcut-menu"),
    isComposing: event => chatShortcuts.shortcutComposing(event),
    onDraftChanged: function () { resizePrompt(); updateComposerControls(); persist(); }
  });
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
    state, t, pendingQueueRows, vscode, cancelRun, uiLocale, submissionFromExecution: chatTimeline.submissionFromExecution,
    hasComposerContent, renderSubmission: chatTimeline.renderSubmission, prompt, renderAll: chatTimeline.renderAll, resizePrompt, persist,
    restoreEvidence: context => chatEvidence.restore(context),
    timeline, emptyState, createModeIcon,
    renderUserText: (content, text) => chatSecureInput.renderUserText(content, text),
    renderHistoryAttachments: (content, attachments) => chatAttachments.renderHistoryAttachments(content, attachments),
    // Waiting messages follow the latest output, so they are shown only while the latest page is displayed.
    atLatest: () => !timelineEndId
  });
  const chatActivities = globalThis.AgentFactoryChat.activities({
    state, t, uiLocale, vscode, chatTerminal, taskModeNames, chatAgents, chatTaskFlow, chatMarkdown
  });
  // The interview (unit E2) names the session of a reply through submit.resendTo before it calls submit; both reach
  // the composer's own submit, which is created below once the features it reads exist.
  const submit = Object.defineProperty((...args) => chatComposer.submit(...args), "resendTo", {
    get: () => chatComposer.submit.resendTo, set: value => { chatComposer.submit.resendTo = value; } });
  const chatInterview = globalThis.AgentFactoryChat.interview({
    indexedTimeline: chatTimeline.indexedTimeline, state, submit, renderAll: chatTimeline.renderAll, persist, dock: document.getElementById("interview-dock"), toggle: document.getElementById("interview-button"),
    sessionLabel: agentId => chatSessionTabs.label?.(agentId), t, focusPrompt: () => prompt.focus(),
    // The [전체] tab and the tab of the session conducting the interview show it; other tabs do not (Human 2026-11-11).
    tabShows: owner => !chatSessionTabs.room?.() && !chatSessionTabs.newSession?.() && (!chatSessionTabs.target?.() || chatSessionTabs.target?.() === owner),
    // A decision asked in prose: the box links to that answer in the timeline.
    revealAnswer: runIds => revealRequest(undefined, runIds, true),
    get conductorUI() { return chatConductorUi; }
  });
  // The conductor screen can ask this chat to show a request's original message or its pending question.
  const chatRequestTracker = globalThis.AgentFactoryChat.requestTracker({
    t,
    focusComposer: () => prompt.focus(),
    report: (message, found) => vscode.postMessage({ type: "requests.reveal.result", chatId: message.chatId, messageId: message.messageId, found }),
    historyCursor: () => state.historyNextBefore,
    loadHistory: before => vscode.postMessage({ type: "history.request", before }),
    reveal: revealRequest
  });
  // The original message (or the answer that asks a decision), moving the page window when it is not rendered.
  function revealRequest(messageId, runIds, decision, helper) {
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
    timelineEndId = index + 100 < projected.length ? projected[index + 100].id : undefined;
    followLatest = false;
    chatTimeline.renderTimeline();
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
  const chatOwnerRoom = globalThis.AgentFactoryChat.ownerRoom({ t, vscode, sessions: () => chatSessionTabs.list?.() || [] });
  const ownerRoomModal = document.getElementById("owner-room-modal");
  const ownerRoomDialog = document.getElementById("owner-room-dialog");
  let ownerRoomShown = false;
  const closeOwnerRoom = () => chatSessionTabs.showRoom?.(false);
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
    const open = chatSessionTabs.room?.() === true;
    document.querySelector(".timeline-region")?.classList.toggle("owner-room-open", open);
    chatNavigation.updateQuestionControl?.();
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
    if (!active || active === document.body || ownerRoomModal.contains(active)) questionButton.focus({ preventScroll: true });
    hideOwnerRoomModal();
  }
  const chatOutputPresenter = globalThis.AgentFactoryChat.outputPresenter({
    state, t, vscode, sessionName: agentId => chatSessionTabs.label?.(agentId), sessionDetail: agentId => chatSessionTabs.detail?.(agentId),
    sessionChoices: agentId => chatSessionTabs.choices?.(agentId), resendTo: (messageId, agentId) => chatComposer.resendToSession(messageId, agentId),
    revealOutput: id => { timelineEndId = id; chatTimeline.renderTimeline(); },
    renderAssistant: (content, event) => event.streaming ? chatTimeline.renderPreviewMarkdown(content, event.text, event) : chatTimeline.renderAssistantContent(content, event)
  });
  const chatPipelineStatus = globalThis.AgentFactoryChat.pipelineStatus({ state, t, formatElapsed });
  const chatConductorQueue = globalThis.AgentFactoryChat.conductorQueue({
    state, t, vscode, renderAll: chatTimeline.renderAll, persist,
    // An explicit change of direction reuses the composer draft; it is never inferred from an ordinary message.
    draft: {
      read: () => prompt.value,
      clear: () => { state.draft = ""; prompt.value = ""; resizePrompt(); persist(); },
      explain: text => { inputFeedback.textContent = text; inputFeedback.hidden = false; prompt.focus(); }
    },
    renderAssistant: (content, event) => event.streaming ? chatTimeline.renderPreviewMarkdown(content, event.text, event) : chatTimeline.renderAssistantContent(content, event)
  });
  const chatConductorUi = globalThis.AgentFactoryChat.conductorUi({
    state, timeline, vscode, persist, renderAll: chatTimeline.renderAll, uiLocale, t, queue: chatConductorQueue,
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
  const chatComposer = globalThis.AgentFactoryChat.composer({
    state, t, vscode, prompt, inputFeedback,
    chatSessionTabs, chatSessionMentions, chatUserShell, chatInterview, chatWorkUnits, chatConductorUi, chatEvidence,
    chatAgentSettings, chatSecureInput,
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

  document.addEventListener("pointermove", chatBot.maybeGlanceAtPointer, { passive: true });
  document.documentElement.addEventListener("pointerleave", chatBot.clearBotGlance);
  window.addEventListener("blur", chatBot.clearBotGlance);
  document.addEventListener("visibilitychange", function () {
    chatBot.clearBotGlance();
    if (document.hidden) {
      chatBot.botRestingSince = Date.now();
      persist();
    } else if (chatBot.botRestingSince !== undefined && !chatBot.companionSnapshot) {
      state.botCare = { ...state.botCare,
        energy: Math.min(100, state.botCare.energy + Math.max(0, Date.now() - chatBot.botRestingSince) / 30000),
        updatedAt: Date.now() };
      chatBot.botRestingSince = undefined;
    }
    document.documentElement.dataset.afHidden = String(document.hidden);
    if (document.hidden && elapsedTimerId) {
      clearInterval(elapsedTimerId);
      elapsedTimerId = undefined;
    }
    chatBot.renderFactoryBot();
    if (!document.hidden) renderRunStatus();
  });
  chatBot.botReducedMotion.addEventListener("change", function () { chatBot.clearBotGlance(); chatBot.renderFactoryBot(); });
  factoryBot.addEventListener("pointerenter", chatBot.wakeFactoryBot);

  window.addEventListener("resize", chatBot.positionBotMenu);
  window.addEventListener("resize", function () { chatBot.positionBotSpeech(); chatBot.positionAboveCompanion(document.getElementById("companion-reaction")); });
  chatBot.botTalkButton.addEventListener("click", chatBot.talkToBot);
  // Capture before every other handler so recorded keys never trigger actions.
  document.addEventListener("keydown", function (event) {
    if (!chatShortcuts.shortcutRecording) return;
    const listening = !chatShortcuts.shortcutRecording.binding;
    // The close shortcut cancels, except while recording the close shortcut itself.
    if (chatShortcuts.shortcutRecording.id !== "close" && chatShortcuts.shortcutFromEvent(event) === chatShortcuts.shortcuts.close && !chatShortcuts.shortcutComposing(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chatShortcuts.cancelShortcut(true);
      return;
    }
    if (!listening || chatShortcuts.shortcutComposing(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const binding = chatShortcuts.shortcutFromEvent(event);
    if (!binding || event.repeat) return;
    const action = chatShortcuts.shortcutActions.find(item => item.id === chatShortcuts.shortcutRecording.id);
    const problem = chatShortcuts.shortcutProblem(action, binding);
    if (problem) { chatShortcuts.shortcutStatus.textContent = t(problem); return; }
    const owner = chatShortcuts.shortcutActions.find(item => item.id !== action.id && chatShortcuts.shortcuts[item.id] === binding);
    chatShortcuts.shortcutRecording.binding = binding;
    chatShortcuts.shortcutRecording.problem = owner ? "conflict" : "";
    chatShortcuts.shortcutStatus.textContent = owner ? t("ui.shortcuts.conflict.named", owner.label()) : t("ui.shortcuts.pending", chatShortcuts.shortcutLabel(binding));
    chatShortcuts.renderShortcuts();
    chatShortcuts.focusShortcutControl(action.id, owner ? ".shortcut-cancel" : ".shortcut-confirm");
  }, true);
  document.addEventListener("pointerdown", function (event) {
    if (chatShortcuts.shortcutRecording && !event.target.closest?.('[data-shortcut-action="' + chatShortcuts.shortcutRecording.id + '"]')) chatShortcuts.cancelShortcut(false);
  }, true);
  document.getElementById("shortcuts-reset").addEventListener("click", () => {
    chatShortcuts.shortcutRecording = undefined;
    for (const action of chatShortcuts.shortcutActions) chatShortcuts.shortcuts[action.id] = action.fallback;
    chatShortcuts.shortcutStatus.textContent = "";
    chatShortcuts.renderShortcuts();
    persist();
  });
  // Routes trusted keys first: rebound basic controls, displaced default keys
  // and every chat-wide action.
  window.addEventListener("keydown", function (event) {
    if (chatShortcuts.shortcutRecording || !event.isTrusted || chatShortcuts.shortcutComposing(event)) return;
    const binding = chatShortcuts.shortcutFromEvent(event);
    if (!binding) return;
    const action = chatShortcuts.shortcutActions.find(item => chatShortcuts.shortcuts[item.id] === binding);
    if (action?.native) {
      if (binding === action.native) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (action.id === "close") { if (!event.repeat) chatShortcuts.emulateEscape(); }
      else chatShortcuts.moveFocus(action.id === "focusNext" ? 1 : -1);
      return;
    }
    const displaced = chatShortcuts.shortcutActions.some(item => item.native === binding);
    if (action && !action.scope) {
      if (chatShortcuts.runGlobalShortcut(event, action) && displaced) event.stopImmediatePropagation();
      return;
    }
    if (displaced && !action) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  prompt.addEventListener("keydown", function (event) {
    if (!chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.bot)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) chatBot.talkToBot();
  }, true);
  prompt.addEventListener("keydown", event => chatUserShell.shellKeydown(event), true);
  chatShortcuts.renderShortcuts();
  document.getElementById("bot-speech-close").addEventListener("click", function () {
    chatBot.botSpeechVisible = false;
    chatBot.renderBotTalk();
    prompt.focus({ preventScroll: true });
  });

  document.addEventListener("pointerdown", function (event) {
    if (!chatBot.botMenu.contains(event.target) && !factoryBot.contains(event.target)) chatBot.closeBotMenu();
  });
  let legacyNoteDraft = saved?.noteDraft || null;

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

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !chatBot.botSpeech.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chatBot.botSpeechVisible = false;
      chatBot.renderBotTalk();
      factoryBot.focus();
      return;
    }
    if (event.key === "Escape" && !chatBot.botMenu.hidden) {
      event.preventDefault();
      event.stopImmediatePropagation();
      chatBot.closeBotMenu(true);
    }
  }, true);
  chatBot.botMenu.addEventListener("click", function (event) {
    const button = event.target.closest("[data-bot-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.botAction;
    if (action === "play" && chatBot.botTalkPending) return;
    if (state.companionAvailable && ["feed", "play", "sleep"].includes(action)) {
      chatBot.interactCompanion(action);
      chatBot.closeBotMenu(true);
      if (action === "play") chatBot.startBotConversation(t("bot.play.prompt"), false);
      return;
    }
    if (!["feed", "play", "sleep"].includes(action)) return;
    chatBot.updateBotCare();
    const care = state.botCare;
    state.botCare = { ...care,
      fullness: Math.min(100, care.fullness + (action === "feed" ? 25 : 0)),
      happiness: Math.min(100, care.happiness + (action === "play" ? 20 : action === "feed" ? 5 : 0)),
      energy: Math.max(0, care.energy - (action === "play" ? 5 : 0)),
      careCount: care.careCount + 1 };
    chatBot.closeBotMenu(true);
    chatBot.clearBotGlance();
    clearTimeout(chatBot.botGestureTimer);
    chatBot.botGestureTimer = undefined;
    if (action === "sleep") {
      chatBot.botIdleSince = Date.now() - 60000;
      chatBot.renderFactoryBot();
    } else {
      let gesture = action;
      if (action === "play") {
        const choices = chatBot.botPlayActivities.filter(activity =>
          activity !== chatBot.botLastPlayActivity && activity !== factoryBot.dataset.gesture);
        gesture = choices[Math.floor(Math.random() * choices.length)];
        chatBot.botLastPlayActivity = gesture;
      }
      delete factoryBot.dataset.gesture;
      factoryBot.getBoundingClientRect();
      factoryBot.dataset.gesture = gesture;
      chatBot.botGestureTimer = window.setTimeout(function () {
        chatBot.botGestureTimer = undefined;
        chatBot.renderFactoryBot();
      }, 8000);
    }
    chatBot.renderBotCare();
    persist();
    if (action === "play") chatBot.startBotConversation(t("bot.play.prompt"), false);
  });
  factoryBot.addEventListener("click", function (event) {
    if (chatBot.consumeDragClick(event)) return;
    const opening = chatBot.botMenu.hidden;
    chatBot.wakeFactoryBot();
    clearTimeout(chatBot.botReactionTimer);
    delete factoryBot.dataset.reacting;
    chatBot.botMenu.hidden = !opening;
    if (opening) { chatBot.botSpeechVisible = false; chatBot.renderBotTalk(); }
    chatBot.renderBotCare();
    factoryBot.setAttribute("aria-expanded", String(opening));
    if (opening) {
      chatBot.positionBotMenu();
      const first = chatBot.botMenu.querySelector("button:not(:disabled)");
      if (first) first.focus();
    }
  });
  document.addEventListener("pointerdown", chatBot.wakeFactoryBot);
  document.addEventListener("keydown", chatBot.wakeFactoryBot);
  document.addEventListener("input", chatBot.wakeFactoryBot);

  prompt.addEventListener("input", function () {
    chatBot.botDraftRevision++;
    chatBot.renderBotTalk();
    state.draft = prompt.value;
    persist(false, 150);
    if (composerLayoutFrame !== undefined) return;
    composerLayoutFrame = requestAnimationFrame(function () {
      composerLayoutFrame = undefined;
      resizePrompt();
      updateComposerControls();
    });
  });
  prompt.addEventListener("blur", function () { persist(); });

  let compositionSendPending = false;
  prompt.addEventListener("keydown", function (event) {
    if (chatShortcuts.shortcuts.send === "Enter" && !chatPromptShortcuts.open && !chatSessionMentions.open && !chatSecureKeyPicker.open &&
      chatShortcuts.shortcutFromEvent(event) === "Enter" &&
      (compositionSendPending || chatShortcuts.shortcutComposing(event))) {
      event.preventDefault();
      if (event.repeat || compositionSendPending) return;
      compositionSendPending = true;
      // Commit the native IME before submit clears the textarea. Waiting until the
      // next task also includes the final input event and absorbs a trailing Enter.
      prompt.blur();
      prompt.focus({ preventScroll: true });
      setTimeout(function () {
        compositionSendPending = false;
        chatComposer.submit();
      }, 0);
      return;
    }
    if (chatShortcuts.shortcuts.newLine !== "Shift+Enter" && !chatShortcuts.shortcutComposing(event) && chatShortcuts.shortcutFromEvent(event) === "Shift+Enter" &&
      !chatShortcuts.shortcutActions.some(action => action.scope === "prompt" && chatShortcuts.shortcuts[action.id] === "Shift+Enter")) {
      event.preventDefault();
      return;
    }
    if (chatShortcuts.shortcuts.newLine !== "Shift+Enter" && chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.newLine)) {
      event.preventDefault();
      if (!document.execCommand("insertText", false, "\n")) {
        prompt.setRangeText("\n", prompt.selectionStart, prompt.selectionEnd, "end");
        prompt.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }
    const recall = chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.inputPrevious) ? -1
      : chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.inputNext) ? 1 : 0;
    if (recall && chatInputHistory.move(recall)) {
      event.preventDefault();
      return;
    }
    if (
      chatShortcuts.matchesShortcut(event, chatShortcuts.shortcuts.send) &&
      !event.isComposing &&
      !event.nativeEvent?.isComposing
    ) {
      event.preventDefault();
      if (!event.repeat) chatComposer.submit();
    }
  });

  sendButton.addEventListener("click", function () {
    if (chatUserShell.shellActive()) { chatUserShell.runShell(); return; }
    if (state.running && !hasComposerContent()) {
      cancelRun();
    } else {
      chatComposer.submit();
    }
  });
  attachButton.addEventListener("click", function () {
    chatAgents.closeAgentsMenu();
    // Let the native picker return to the existing draft and selection.
    prompt.focus({ preventScroll: true });
    document.getElementById("attachment-file-input").click();
  });
  document.getElementById("attachment-file-input").addEventListener("change", async function (event) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    await chatAttachments.addBrowserFiles(files);
  });
  modelButton.addEventListener("click", function () {
    openSetting("model");
  });
  // The switch edits the mode the next message runs with: the Conductor's or the performer (direct) settings.
  fastModeButton.addEventListener("click", function () {
    const performing = singleSettings();
    chatAgentSettings.setSessionFast(performing, chatAgentSettings.sessionAgentValue("fast", performing) !== true);
    updateModeControls();
    persist();
    saveComposerSettings();
  });
  orchestrateModeButton.addEventListener("click", function () {
    if (typeof state.conductorChat === "boolean") return;
    state.orchestrateMode = !state.orchestrateMode;
    updateModeControls();
    renderRunStatus();
    persist();
  });
  workIsolationButton.addEventListener("click", function () {
    // A numbered tab of a conductor chat switches only that owner session; elsewhere the project's value.
    const session = isolationSession(), value = !workIsolationValue();
    if (session) state.sessionWorkIsolation = { ...state.sessionWorkIsolation, [session]: value };
    else state.workIsolation = value;
    updateModeControls();
    vscode.postMessage({ type: "workIsolation.set", value, ...(session ? { agentId: session } : {}) });
  });
  prompt.addEventListener("input", function () { inputFeedback.hidden = true; });
  // In a conductor chat the two-bubble button opens the owners' room (Human 2026-11-15, message 99d1efd1: "이거 대화방으로
  // 바꿉시다"); a single chat keeps its question list there.
  const roomButton = () => state.role === "main" && state.conductorChat === true;
  questionButton.addEventListener("click", function () {
    if (roomButton()) {
      chatNavigation.closeQuestionMenu(false);
      chatSessionTabs.showRoom?.(!chatSessionTabs.room?.());
      return;
    }
    if (questionMenu.hidden) {
      chatNavigation.openQuestionMenu();
    } else {
      chatNavigation.closeQuestionMenu(true);
    }
  });

  chatScrollFollow.start();




  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      // The open dialog owns Escape; background menus/history must not consume it.
      if (document.querySelector("dialog[open]")) return;
      // Let the native picker consume Escape before closing its settings dialog.
      if (CSS.supports("selector(select:open)") && document.querySelector("#model-menu select:open, #status-settings select:open")) return;
      if (!statusSettings.hidden) { event.preventDefault(); chatStatusBar.closeStatusSettings(); return; }
      if (document.getElementById("conversation-reader").open) return;
      const history = document.querySelector(".task-history[open]") || document.getElementById("task-history");
      if (history?.open) {
        event.preventDefault();
        history.open = false;
        history.querySelector("summary").focus();
        return;
      }
      if (!sessionMenu.hidden) {
        event.preventDefault();
        chatNavigation.closeSessionMenu(true);
        return;
      }
      if (!questionMenu.hidden) {
        event.preventDefault();
        chatNavigation.closeQuestionMenu(true);
        return;
      }
      if (openSettingId) {
        event.preventDefault();
        closeSettingMenu(true);
        return;
      }
      if (!agentsMenu.hidden) {
        event.preventDefault();
        chatAgents.closeAgentsMenu();
        return;
      }
      // The open owners' room takes Escape before it can cancel a run; a closed room leaves it alone.
      if (chatSessionTabs.room?.()) {
        event.preventDefault();
        closeOwnerRoom();
        return;
      }
      event.preventDefault();
      // A fresh press retries a cancellation that did not stop the run.
      if (!event.repeat) cancelRun(true);
    }
  });

  document.addEventListener("click", function (event) {
    const history = document.getElementById("task-history");
    if (history && !event.target.closest("#task-history")) history.open = false;
    const link = event.target.closest(".markdown-body a");
    if (link) {
      event.preventDefault();
      vscode.postMessage({ type: "link.open", href: link.getAttribute("href") || "" });
      return;
    }
    if (openSettingId && !event.target.closest(".setting-control")) {
      closeSettingMenu(false);
    }
    if (!sessionMenu.hidden && !event.target.closest(".session-picker")) {
      chatNavigation.closeSessionMenu(false);
    }
    if (!questionMenu.hidden && !event.target.closest(".question-picker")) {
      chatNavigation.closeQuestionMenu(false);
    }
    if (!agentsMenu.hidden && !event.target.closest(".agents-menu") && !event.target.closest(".work-unit-activity") && !event.target.closest("#unit-create-dialog, #deploy-dialog")) {
      chatAgents.closeAgentsMenu();
    }
  });

  // Preserve the drag anchor before the browser creates a nonempty selection.
  timeline.addEventListener("pointerdown", function (event) {
    if (event.isPrimary && event.button === 0 && !event.target.closest("input, textarea, [contenteditable]")) {
      transcriptPointerId = event.pointerId;
      cancelAnimationFrame(autoScrollFrame);
    }
  }, true);
  function finishTranscriptPointer(event) {
    if (transcriptPointerId === undefined || event.type !== "blur" && event.pointerId !== transcriptPointerId) return;
    transcriptPointerId = undefined;
    if (selectionRenderPending) chatTimeline.scheduleTimelineRender();
  }
  window.addEventListener("pointerup", finishTranscriptPointer, true);
  window.addEventListener("pointercancel", finishTranscriptPointer, true);
  window.addEventListener("blur", finishTranscriptPointer);

  document.addEventListener("selectionchange", function () {
    if (chatTimeline.hasTranscriptSelection()) {
      followLatest = false;
      cancelAnimationFrame(autoScrollFrame);
      chatScrollFollow.updateAutoScrollControl();
    } else if (selectionRenderPending) {
      selectionRenderPending = false;
      chatTimeline.scheduleTimelineRender();
    }
  });

  document.addEventListener("copy", function (event) {
    // Editable fields retain native clipboard behavior, including partial selections.
    if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]:not([contenteditable='false'])")) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !timeline.contains(selection.anchorNode) || !timeline.contains(selection.focusNode)) return;
    const text = selection.toString();
    if (!text) return;
    if (event.clipboardData) {
      event.clipboardData.setData("text/plain", text);
      event.preventDefault();
    }
    vscode.postMessage({ type: "message.copy", text });
  });

  document.addEventListener("paste", function (event) {
    // Other text fields (settings, questions, dialogs) own their native paste.
    if (event.target !== prompt || !event.clipboardData) {
      return;
    }
    // Capture File objects while clipboardData is still readable in the event.
    const images = chatAttachments.clipboardImages(event.clipboardData);
    if (images.length) {
      event.preventDefault();
      chatAttachments.addBrowserImages(images);
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    if (event.target === prompt && text.length >= longPasteThreshold) {
      event.preventDefault();
      vscode.postMessage({ type: "attachments.createText", text });
    }
  });

  window.addEventListener("beforeunload", function () {
    for (const attachment of state.attachments) {
      if (attachment.previewUri?.startsWith("blob:")) URL.revokeObjectURL(attachment.previewUri);
    }
  });

  let dragDepth = 0;
  document.addEventListener("dragenter", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    dragDepth += 1;
    dropOverlay.hidden = false;
  });
  document.addEventListener("dragover", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
  });
  document.addEventListener("dragleave", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dropOverlay.hidden = true;
    }
  });
  document.addEventListener("drop", function (event) {
    if (!chatSecureInput.hasReferenceData(event.dataTransfer) && !chatAttachments.hasAttachmentData(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    dragDepth = 0;
    dropOverlay.hidden = true;
    if (document.activeElement === document.body || document.activeElement === attachButton) {
      prompt.focus({ preventScroll: true });
    }
    if (!chatSecureInput.addDroppedReference(event.dataTransfer)) chatAttachments.addDroppedData(event.dataTransfer);
  });

  window.addEventListener("message", function (event) {
    const message = event.data;
    if (!message || typeof message.type !== "string") {
      return;
    }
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
        accountUsage = message.accounts && typeof message.accounts === "object" ? message.accounts : {};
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
        state.conductorChat = typeof message.conductorChat === "boolean" ? message.conductorChat : undefined;
        if (typeof state.conductorChat === "boolean") state.orchestrateMode = state.conductorChat;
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
        if (state.running && !state.runStartedAt) {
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
        hostInitialized = true;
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
        nativeGoal = message.goal || null;
        goalError = message.error;
        updateModeControls();
        persist();
        break;
      case "capabilities.updated":
        state.capabilities = message.capabilities;
        updateModeControls();
        // The conversation's provider decides which model routes remain selectable.
        if (openSettingId === "model") renderSettingMenu("model", modelMenu);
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
        state.docsAuditPending = state.role === "main" && state.docsAuditInterval !== "off";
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
          chatAgentSettings.setFallbackModels(message.fallbacks);
          chatAgentSettings.setFastProviders(message.fastProviders);
          chatBot.botModelOptions = message.models.filter(model => /^(gpt-|codex-|claude-)[A-Za-z0-9._-]+$/.test(model));
          chatBot.renderBotModels();
          settingOptions.model = ["", ...new Set(message.models.map(normalizeModel).filter(Boolean))];
          if (settingsHome) chatAgentSettings.renderGeneralSettings();
          if (openSettingId === "model") {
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
      case "chat.renamed":
        chatSessionTabs.renamed(message);
        break;
      case "session.bound":
        chatSessionTabs.bind(message);
        break;
      case "conversation.clearing":
        setConversationClearing(message.busy === true);
        break;
      case "conversation.cleared":
        if (typeof message.conversationId === "string" && message.conversationId) {
          const pendingRequests = state.pendingRequests;
          resetConversationState();
          state.pendingRequests = pendingRequests;
          state.conversationId = message.conversationId;
          // A reset conversation has no provider binding yet; release it before the capability refresh arrives.
          if (state.capabilities?.send?.sessionProvider) {
            const { sessionProvider, ...send } = state.capabilities.send;
            state.capabilities = { ...state.capabilities, send };
          }
          chatTimeline.renderAll();
          persist();
        }
        break;
      case "conversation.rebound":
        // The primary session alone started a new conversation; the timeline stays and later pages read under the new one.
        if (message.agentId === state.agentId && typeof message.conversationId === "string" && message.conversationId) {
          if (state.historyFeedback?.conversationId === state.conversationId) state.historyFeedback = { ...state.historyFeedback, conversationId: message.conversationId };
          state.conversationId = message.conversationId;
          state.contextUsedTokens = undefined;
          state.contextWindowTokens = undefined;
          chatStatusBar.renderStatusBar();
          persist();
        }
        break;
      case "conversation.edited": {
        const removed = new Set(message.undoneRuns);
        state.timeline = state.timeline.flatMap(item => {
          if (removed.has(item.runId || item.submission?.runId)) return [];
          if (!item.presentation) return [item];
          const runs = item.presentation.runs.filter(run => !removed.has(run.runId));
          return runs.length ? [{ ...item, presentation: { ...item.presentation, runs }, text: runs.map(run => run.text).filter(Boolean).join("\n\n") }] : [];
        });
        if (message.agentId === state.agentId) state.conversationId = message.conversationId;
        state.historyNextBefore = undefined;
        state.pendingDecisionRunId = undefined;
        chatTimeline.renderAll(); persist();
        break;
      }
      case "notes.draft.accepted":
        if (legacyNoteDraft?.id === message.id && legacyNoteDraft.scope === message.scope) { legacyNoteDraft = null; persist(); }
        break;
      case "contracts.list":
        contractListMessage = message;
        renderContractList();
        break;
      case "composer.evidence":
        chatEvidence.receive(message);
        prompt.focus();
        break;
      case "composer.reference":
        prompt.value = [prompt.value, message.text].filter(Boolean).join("\n\n");
        state.draft = prompt.value;
        resizePrompt(); updateSendButton(); persist(false); prompt.focus();
        break;
      case "project.tasks":
        if (!message.error) state.projectTasks = Array.isArray(message.entries) ? message.entries : [];
        if (contractListMessage) renderContractList();
        break;
      case "conversations.list":
        chatHistory.showConversationList(message);
        break;
      case "conversation.read.result":
        chatHistory.showSavedConversation(message);
        break;
      case "conversation.history":
        if (message.agentId === state.agentId && message.history &&
            message.history.conversationId === state.conversationId &&
            Array.isArray(message.history.messages)) {
          const loading = state.historyFeedback?.pending === true && state.historyFeedback.agentId === message.agentId && state.historyFeedback.conversationId === message.history.conversationId;
          const previousLength = state.timeline.length;
          let repaired = 0;
          // A session tab's page continues that session's history; the chat-wide cursor stays where it was.
          if (typeof message.session === "string") chatSessionTabs.historyReceived?.(message.session, message.history.nextBefore);
          else state.historyNextBefore = message.history.nextBefore;
          const restored = message.history.messages.filter(function (item) {
            return item && ["user", "assistant", "interview"].includes(item.type) &&
              typeof item.id === "string" && typeof item.runId === "string" && typeof item.text === "string";
          });
          // Shell-mode blocks are kept by the chat alone; a page of history merges beside them instead of replacing them.
          if (!state.timeline.some(function (item) { return ["user", "assistant", "interview", "activity", "shell"].includes(item.type); })) {
            state.timeline = restored;
          } else {
            const knownRuns = new Set(state.timeline.filter(item => !item.id?.startsWith("history-"))
              .map(item => item.runId).filter(Boolean));
            const knownIds = new Set(state.timeline.map(item => item.id));
            // A cached history user does not prove its answer was cached too.
            // Insert missing history beside its recorded neighbors, preserving
            // the ordering of live entries and already restored messages.
            if (new Set(restored.map(item => item.id)).size === restored.length) {
              // Link existing records once and insert beside recorded anchors.
              // Searching/copying the remaining history per message is quadratic.
              const head = {};
              let tail = head;
              const nodes = new Map();
              for (const item of state.timeline) {
                const node = { item, previous: tail };
                tail.next = node; tail = node;
                if (!nodes.has(item.id)) nodes.set(item.id, node);
              }
              const following = [];
              let next;
              for (let index = restored.length - 1; index >= 0; index--) {
                following[index] = next;
                if (nodes.has(restored[index].id)) next = nodes.get(restored[index].id);
              }
              let preceding;
              for (let index = 0; index < restored.length; index++) {
                const item = restored[index];
                if (knownIds.has(item.id)) { preceding = nodes.get(item.id); continue; }
                if (knownRuns.has(item.runId)) continue;
                const before = following[index];
                const previous = before ? before.previous : preceding || head;
                const node = { item, previous, next: previous.next };
                if (node.next) node.next.previous = node;
                previous.next = node;
                nodes.set(item.id, node); knownIds.add(item.id); preceding = node;
              }
              const merged = [];
              for (let node = head.next; node; node = node.next) merged.push(node.item);
              state.timeline = merged;
            } else {
              // Preserve the legacy ordering contract for duplicate record IDs.
              for (let index = 0; index < restored.length; index += 1) {
                const item = restored[index];
                if (knownIds.has(item.id) || knownRuns.has(item.runId)) continue;
                const following = restored.slice(index + 1).find(next => knownIds.has(next.id));
                const preceding = restored.slice(0, index).reverse().find(previous => knownIds.has(previous.id));
                const position = following ? state.timeline.findIndex(entry => entry.id === following.id)
                  : preceding ? state.timeline.findIndex(entry => entry.id === preceding.id) + 1 : 0;
                state.timeline.splice(position, 0, item);
                knownIds.add(item.id);
              }
            }
            // Repair raw or partially separated history only when the exact
            // captured request matches. Live messages remain untouched.
            const byId = new Map(restored.map(function (item) { return [item.id, item]; }));
            const imageResults = new Map(restored.filter(item => item.type === "assistant" && item.images?.length).map(item => [item.runId, item.images]));
            state.timeline = state.timeline.map(function (item) {
              const replacement = byId.get(item.id);
              // A cached history record learns the session it came from when the same record arrives again.
              if (replacement?.agentId && !item.agentId && item.runId === replacement.runId && (item.type === "user" || item.type === "assistant" || item.type === "interview")) {
                item = { ...item, agentId: replacement.agentId };
              }
              if (item.presentation?.runs?.some(run => !run.images?.length && imageResults.has(run.runId))) {
                repaired++;
                return { ...item, presentation: { ...item.presentation, runs: item.presentation.runs.map(run =>
                  run.images?.length || !imageResults.has(run.runId) ? run : { ...run, images: imageResults.get(run.runId), imageDelivery: "pending" }) } };
              }
              if (item.type === "assistant" && !item.streaming && imageResults.has(item.runId) && !item.images?.length) {
                repaired++;
                return { ...item, images: imageResults.get(item.runId) };
              }
              if (item.type === "user" && item.id?.startsWith("history-user-") &&
                replacement?.submission && item.text !== replacement.text &&
                item.text + (item.submission?.guidance || "") ===
                  (replacement.capturedRequest || replacement.text + (replacement.submission.guidance || ""))) {
                repaired++;
                return replacement;
              }
              return item;
            });
          }
          if (loading) {
            const count = Math.max(0, state.timeline.length - previousLength) + repaired;
            state.historyFeedback = { phase: count ? "received" : "unchanged", count };
          }
          if (state.historyBrowsing && restored.length) {
            timelineEndId = restored[restored.length - 1].id;
            followLatest = false;
          }
          state.historyBrowsing = false;
          chatTimeline.scheduleTimelineRender();
          updateModeControls();
          persist(false);
          chatRequestTracker.historyLoaded();
        }
        break;
      case "sessions.open":
        chatNavigation.openSessionMenu();
        break;
      case "sessions.list":
        chatHistory.receiveSessions(message);
        break;
      case "task.stop.result":
        chatTaskFlow.finishTaskStop(message);
        break;
      case "task.delete.result":
        chatTaskFlow.finishTaskDelete(message);
        chatTimeline.scheduleTimelineRender();
        break;
      case "agents.list":
        state.workUnitsKnown = Array.isArray(message.agents);
        state.agentsLoading = false;
        if (Array.isArray(message.workflows)) {
          // A temporarily incomplete session discovery must not erase accepted history.
          const key = snapshot => snapshot.loopId || snapshot.workflow?.id;
          const snapshots = new Map((message.workflowsComplete ? [] : state.workflows || []).map(snapshot => [key(snapshot), snapshot]));
          for (const snapshot of message.workflows) {
            snapshots.set(key(snapshot), snapshot);
            // The decision took effect once the loop left its stop; a refresh of the same stop changes nothing.
            if (snapshot.status !== "needs-human-decision") chatTaskFlow.workflowDecisionsPending.delete(snapshot.loopId);
          }
          state.workflows = [...snapshots.values()].slice(-100);
          if (message.workflowsComplete) state.taskFlows = (state.taskFlows || []).filter(flow => !flow.engine);
        }
        // Each owner's helpers numbered by first dispatch, read from the same loops as the work tab (A04-1, A04-2).
        if (message.helperNumbers && typeof message.helperNumbers === "object") state.helperNumbers = message.helperNumbers;
        state.childAgents = Array.isArray(message.agents) ? message.agents.filter(chatAgents.isChildAgent) : [];
        state.workUnits = chatAgents.summarizeChildAgents(state.childAgents);
        chatAgents.renderAgentsList();
        renderRunStatus();
        chatTimeline.scheduleTimelineRender();
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
      case "decision.pending":
        state.pendingDecisionCanApprove = Boolean(message.runId) && message.canApprove === true;
        state.pendingDecisionApproval = message.runId ? decisionApproval(message.approval) : undefined;
        state.pendingDecisionRunId = typeof message.runId === "string" ? message.runId : undefined;
        if (state.pendingDecisionRunId) state.chatFeedback = "decision";
        else if (state.chatFeedback === "decision") state.chatFeedback = state.running ? "awaiting" : "ready";
        state.decisionSubmitting = false;
        renderRunStatus();
        chatPendingQueue.renderPendingQueue();
        chatTimeline.scheduleTimelineRender();
        chatStatusBar.renderStatusBar();
        updateConversationClearControl();
        break;
      case "chat.human-decision":
        if (typeof message.text === "string" && message.text) {
          state.timeline.push({ type: "user", id: createId(), text: message.text, submission: message.submission });
          chatTimeline.scheduleTimelineRender();
          persist(false);
        }
        break;
      case "interview.question":
        if (message.question && typeof message.question.id === "string" && typeof message.question.text === "string"
            && Number.isSafeInteger(message.question.current) && Number.isSafeInteger(message.question.total)
            && Array.isArray(message.question.options) && message.question.options.length >= 2 && message.question.options.length <= 3) {
          const identity = "interview-" + (message.runId || "runtime") + "-" + message.question.id;
          const existing = state.timeline.find(entry => entry.type === "interview" && entry.id === identity);
          const entry = { type: "interview", id: identity, runId: message.runId, text: message.question.text, question: message.question };
          if (existing) Object.assign(existing, entry);
          else state.timeline.push(entry);
          chatTimeline.scheduleTimelineRender();
          persist(false);
        }
        break;
      case "execution.updated":
        state.executionMode = message.mode;
        updateExecutionControl();
        chatStatusBar.renderStatusBar();
        break;
      case "chat.sessions":
        chatSessionTabs.receive(message.sessions);
        syncOwnerRoom();
        break;
      case "session.added": {
        // The owner window added a session: its first message is written to it by a mention (Human 2026-11-15), so the
        // composer starts with "@A07 " unless it already names that session.
        const mention = chatSessionTabs.added?.(message.agentId, message.number);
        if (mention && state.role === "main" && !prompt.value.includes(mention.trim())) {
          chatSessionTabs.showRoom?.(false);
          prompt.value = mention + prompt.value.replace(/^\s+/, "");
          prompt.dispatchEvent(new Event("input", { bubbles: true }));
          prompt.focus(); prompt.setSelectionRange(prompt.value.length, prompt.value.length);
        }
        break;
      }
      case "owners.room.show":
        // The owner window's 대화방 button opens the owners' room in place of the conversation.
        chatSessionTabs.showRoom?.(true);
        break;
      case "owners.room.result":
        chatOwnerRoom?.receive(message);
        break;
      case "chat.reservations":
        chatOwnerRoom?.receiveReservations?.(message.reservations);
        break;
      case "chat.route":
        if (chatOutputPresenter.receiveRoute(message.route)) {
          chatPendingQueue.renderPendingQueue();
          renderRunStatus();
          chatStatusBar.renderStatusBar();
          chatTimeline.scheduleTimelineRender();
          persist(false);
        }
        break;
      case "chat.output":
        if (chatOutputPresenter.receive(message.output)) {
          // A finished answer ends its run: rows whose completion event was lost (a restart) stop spinning.
          const ended = new Set(message.output.runs.filter(run => run.final).map(run => run.runId));
          const stale = item => item.type === "activity" && item.phase === "started" && ended.has(/^run-[^:]+(?=:)/.exec(item.id || "")?.[0]);
          if (ended.size && state.timeline.some(stale)) state.timeline = state.timeline.map(item => stale(item) ? { ...item, phase: "completed" } : item);
          if (state.running && message.output.runs.some(run => run.text)) {
            state.chatFeedback = message.output.runs.some(run => !run.final && run.text) ? "streaming" : "response";
          }
          for (const run of message.output.runs) {
            const flows = chatTaskFlow.extractTaskFlows(run.text).flows;
            if (flows.length) {
              const snapshots = new Map(chatTaskFlow.currentTaskFlows().map(flow => [flow.id, flow]));
              for (const flow of flows) snapshots.set(flow.id, flow);
              state.taskFlows = [...snapshots.values()].slice(-100);
            }
          }
          chatTimeline.scheduleTimelineRender();
          chatPendingQueue.renderPendingQueue();
          renderRunStatus();
          chatStatusBar.renderStatusBar();
          persist(false);
        }
        break;
      case "requests.reveal":
        chatRequestTracker.reveal(message);
        break;
      case "chat.assistant":
        if (typeof message.text === "string" && message.text) {
          if (message.runId && state.timeline.some(function (entry) {
            return entry.type === "assistant" && !entry.streaming && entry.runId === message.runId && entry.text === message.text &&
              entry.phase === (message.phase === "commentary" ? "commentary" : "final");
          })) break;
          if (chatTimeline.isDuplicateCancellation(state.timeline.at(-1), { ...message, type: "assistant" })) break;
          const incomingFlows = chatTaskFlow.extractTaskFlows(message.text).flows;
          if (incomingFlows.length) {
            const snapshots = new Map(chatTaskFlow.currentTaskFlows().map(flow => [flow.id, flow]));
            for (const flow of incomingFlows) snapshots.set(flow.id, flow);
            state.taskFlows = [...snapshots.values()].slice(-100);
          }
          const complete = { type: "assistant", id: createId(), text: message.text, localization: message.localization?.text, runId: message.runId, phase: message.phase === "commentary" ? "commentary" : "final" };
          if (state.running && !globalThis.AgentFactoryRunStatus.terminal.includes(state.runExecutionStatus)) state.chatFeedback = complete.phase === "final" ? "response" : "streaming";
          const preview = chatTimeline.liveAssistantPreview(complete);
          if (preview >= 0) state.timeline.splice(preview, 1, complete);
          else chatTimeline.insertForRun(complete, complete.runId);
          if (complete.phase === "final") chatTimeline.dropLivePreviews(complete.runId);
          chatTimeline.scheduleTimelineRender();
          renderRunStatus();
          persist(false);
        }
        break;
      case "chat.delta":
        if (typeof message.runId === "string" && typeof message.id === "string" && typeof message.text === "string" && message.text &&
            (message.stream === "commentary" || message.stream === "final")) {
          if (state.running && !globalThis.AgentFactoryRunStatus.terminal.includes(state.runExecutionStatus) && state.chatFeedback !== "streaming") {
            state.chatFeedback = "streaming";
            renderRunStatus();
          }
          const key = message.runId + "\u0000" + message.stream + "\u0000" + message.id;
          const index = chatTimeline.indexedTimeline();
          const candidate = index.streams.get(key);
          const entry = candidate && state.timeline[candidate.position] === candidate.event && candidate.event.streaming ? candidate.event : undefined;
          if (candidate && !entry) index.streams.delete(key);
          if (entry) {
            entry.text += message.text;
            chatTimeline.schedulePreviewRender(entry);
          } else {
            chatTimeline.insertForRun({ type: "assistant", id: createId(), text: message.text, runId: message.runId, phase: message.stream, streaming: true, streamKey: key }, message.runId);
            chatTimeline.scheduleTimelineRender();
          }
        }
        break;
      case "desktopBot.config":
        chatDesktopBot.configure(message);
        break;
      case "desktopBot.command":
        chatDesktopBot.command(message);
        break;
      case "bots.updated":
        state.botsEnabled = message.enabled === true;
        chatBot.receiveBotCharacter(message);
        if (typeof message.botDefaultPrompt === "string") chatBot.botDefaultPrompt = message.botDefaultPrompt;
        chatBot.receiveBotPrompt(message.botPrompt);
        if (typeof message.botModel === "string") chatBot.botModelSaved = message.botModel;
        chatBot.renderBotModels();
        chatBot.renderFactoryBot();
        break;
      case "bot.reply.partial":
        if (state.botsEnabled && chatBot.botTalkPending && message.requestId === chatBot.botTalkPending.requestId && typeof message.text === "string") {
          chatBot.botSpeechText.textContent = message.text;
          chatBot.renderBotTalk();
        }
        break;
      case "bot.reply": {
        if (!state.botsEnabled || !chatBot.botTalkPending || message.requestId !== chatBot.botTalkPending.requestId) break;
        const pending = chatBot.botTalkPending;
        chatBot.botTalkPending = undefined;
        const success = message.failed !== true && typeof message.text === "string" && message.text.trim().length > 0;
        if (!success && pending.fromComposer && prompt.value === "" && chatBot.botDraftRevision === pending.revision) {
          prompt.value = pending.text;
          prompt.dispatchEvent(new Event("input", { bubbles: true }));
          persist();
        }
        chatBot.botReplyEmotion = success && ["calm", "happy", "shy", "love", "surprised", "playful", "sleepy"].includes(message.emotion) ? message.emotion : undefined;
        const replyMoods = { calm: "calm", happy: "cheerful", shy: "curious", love: "cheerful", surprised: "curious", playful: "cheerful", sleepy: "calm" };
        if (chatBot.botReplyEmotion) factoryBot.dataset.mood = replyMoods[chatBot.botReplyEmotion];
        chatBot.showBotSpeech(success ? message.text : t("bot.talk.failed"));
        chatBot.renderFactoryBot();
        break;
      }
      case "bot.model.saved":
        chatBot.botModelSelect.disabled = false;
        chatBot.botModelSaved = message.model;
        chatBot.renderBotModels();
        chatBot.botModelStatus.textContent = message.failed ? t("bot.model.failed") : "";
        break;
      case "bot.prompt.saved": {
        if (!chatBot.botPromptPending || message.requestId !== chatBot.botPromptPending.requestId) break;
        const submitted = chatBot.botPromptPending;
        chatBot.botPromptPending = undefined;
        if (submitted.character !== chatBot.botCharacter) {
          if (!message.failed) chatBot.botPromptDrafts.set(submitted.character, { draft: submitted.prompt, saved: submitted.prompt });
          chatBot.updateBotPromptControls();
          break;
        }
        if (!message.failed && typeof message.prompt === "string") {
          chatBot.botPromptSaved = message.prompt;
          if (chatBot.botPromptEditor.value === submitted.prompt) chatBot.botPromptEditor.value = message.prompt;
          chatBot.botPromptStatus.textContent = "";
        } else chatBot.botPromptStatus.textContent = t("bot.prompt.failed");
        chatBot.updateBotPromptControls();
        break;
      }
      case "bot.companion":
        if (!state.companionAvailable) break;
        chatBot.companionSnapshot = message.companion;
        chatBot.companionWorking = message.working;
        chatBot.companionOutcome = message.outcome;
        chatBot.companionOutcomeUntil = message.outcomeUntil || 0;
        state.botCare = { ...chatBot.companionSnapshot };
        chatBot.botIdleSince = chatBot.companionSnapshot.lastInteractionAt;
        chatBot.renderFactoryBot();
        break;
      case "bot.mood":
        if (!state.botsEnabled || (chatBot.botSpeechVisible && chatBot.botReplyEmotion)) break;
        factoryBot.dataset.mood = ["calm", "curious", "cheerful", "focused"].includes(message.mood) ? message.mood : "";
        factoryBot.dataset.brain = factoryBot.dataset.mood ? "luna" : message.unavailable === true ? "unavailable" : "local";
        chatBot.renderFactoryBot();
        break;
      case "run.observed":
        state.runExecutionStatus = message.status;
        if (message.status === "running" && globalThis.AgentFactoryRunStatus.chatFeedback.afterRun.includes(state.chatFeedback)) state.chatFeedback = "waiting";
        if (globalThis.AgentFactoryRunStatus.settled.includes(message.status)) {
          state.chatFeedback = message.status === "needs-human-decision" ? "decision" : message.status;
        }
        renderRunStatus();
        chatBot.botOutcome = message.status;
        chatBot.renderFactoryBot();
        break;
      case "run.state":
        const wasRunning = state.running;
        const wasChecking = state.chatFeedback === "checking";
        if (message.running === true && wasChecking) state.chatFeedback = "waiting";
        if (message.running !== true && state.docsAuditPending) setTimeout(startDocsAudit, 0);
        if (message.running === true && !state.running) {
          state.chatFeedback = wasChecking ? "waiting" : "awaiting";
          chatBot.botOutcome = undefined;
          state.runExecutionStatus = undefined;
          clearTimeout(chatBot.botWaveTimer);
          chatBot.botWaveTimer = undefined;
        }
        state.running = message.running === true;
        if (!state.running && wasChecking) state.chatFeedback = "ready";
        else if (!state.running && wasRunning) {
          state.chatFeedback = globalThis.AgentFactoryRunStatus.chatFeedback.kept.includes(state.chatFeedback) ? state.chatFeedback : "ended";
        }
        if (!state.running) state.cancellationRequested = false;
        state.runProgress = state.running ? (state.runProgress || t("ui.starting.main.agent")) : "";
        state.runProgressLocalization = globalThis.AgentFactoryI18n.describe(state.runProgress) || state.runProgressLocalization;
        if (state.running && !state.runStartedAt) {
          state.runStartedAt = Date.now();
        } else if (!state.running) {
          state.runStartedAt = undefined;
          chatTimeline.dropLivePreviews();
        }
        updateRunControls();
        chatTimeline.scheduleTimelineRender();
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
      case "chat.restored":
        chatPendingQueue.restored(message.requests);
        renderRunStatus();
        persist(false);
        break;
      case "debug.input": {
        // Development test bridge: submit through this composer exactly as if typed, keeping any draft.
        const before = (state.pendingRequests || []).length;
        const draft = prompt.value;
        let reason;
        if ((state.attachments || []).length) reason = "The composer has attachments; remove them before a bridge test";
        // A bridge test never mentions every owner by accident: the open owners' room sends the composer's message as
        // "@전체" (once turning test messages into room posts, 2026-11-10). The tester closes the room first.
        else if (chatSessionTabs.room?.()) reason = "The owners' room is open; go back to the conversation before a bridge test";
        else {
          prompt.value = message.text;
          if (chatComposer.submit() !== true) { reason = "The composer did not submit the message"; prompt.value = draft; }
          else if (draft) { prompt.value = draft; state.draft = draft; resizePrompt(); persist(); }
        }
        const sent = !reason && (state.pendingRequests || []).length > before ? state.pendingRequests.at(-1) : undefined;
        vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "input",
          payload: sent ? { messageId: sent.id, text: sent.text, execution: sent.execution } : { reason: reason || "No message was queued" } });
        break;
      }
      case "debug.capture.request":
        // Development test bridge: the document exactly as rendered, re-rendered outside VS Code into a screenshot.
        void globalThis.AgentFactoryDebugCapture(message, state.title).then(payload => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload }),
          error => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload: { error: String(error) } }));
        break;
      case "debug.snapshot.request":
        vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "snapshot", payload: {
          hidden: document.hidden, running: state.running, queueCount: state.queueCount, agentId: state.agentId,
          composer: { model: state.model, reasoning: state.reasoning, orchestrateMode: state.orchestrateMode, draft: prompt.value,
            // The chat's real role settings and model list, so a settings screen can be re-rendered from them.
            fastMode: state.fastMode, agentModels: state.agentModels, agentFastModes: state.agentFastModes, models: settingOptions.model.filter(Boolean),
            capabilities: state.capabilities, sessionProvider: currentCapabilities().sessionProvider, locale: uiLocale() },
          timeline: state.timeline.map(item => ({ type: item.type, id: item.id, runId: item.runId, phase: item.phase, text: item.text,
            ...(item.presentation ? { presentation: { id: item.presentation.id, synthesis: item.presentation.synthesis?.status,
              runs: item.presentation.runs.map(run => ({ runId: run.runId, agentId: run.agentId, messageIds: run.messageIds, status: run.status, final: run.final })) } } : {}) })),
          pending: (state.pendingRequests || []).map(item => ({ id: item.id, text: item.text, rejected: item.rejected, retryable: item.retryable, hostAcknowledged: item.hostAcknowledged })),
          routes: state.messageRoutes,
          // The rendered order; a hidden tab may not have rendered its latest state yet.
          articles: Array.from(document.querySelectorAll("#timeline article[data-id]")).map(element => ({ id: element.dataset.id, className: element.className, text: element.innerText }))
        } });
        break;
      case "chat.status.failed":
        chatPendingQueue.confirmationFailed();
        break;
      case "chat.pending":
        chatPendingQueue.acknowledged(message.id);
        renderRunStatus();
        persist(false);
        break;
      case "promptShortcuts.result":
        chatPromptShortcuts.receive(message);
        break;
      case "chat.removed":
        chatPendingQueue.handleRemoved(message);
        renderRunStatus();
        break;
      case "chat.rejected":
        chatPendingQueue.rejected(message);
        renderRunStatus();
        persist(false);
        break;
      case "conductor.state":
      case "conductor.snapshot":
      case "conductor.feed":
      case "conductor.accepted":
        chatConductorUi.receive(message);
        chatConductorQueue.receive(message);
        break;
      case "chat.started": {
        const pending = (state.pendingRequests || []).find(function (item) { return item.id === message.id; });
        state.pendingRequests = (state.pendingRequests || []).filter(function (item) { return item.id !== message.id; });
        const revealSubmission = Boolean(pending) && !(state.startedMessageIds || []).includes(message.id) &&
          !state.timeline.some(item => item.type === "user" && item.id === message.id);
        if (revealSubmission) followLatest = true;
        if (pending) state.chatFeedback = "awaiting";
        if (!(state.startedMessageIds || []).includes(message.id) && !state.timeline.some(function (item) { return item.type === "user" && item.id === message.id; })) {
          state.timeline.push({ type: "user", id: message.id,
            text: message.text || message.attachments.map(function (item) { return t("ui.attachments.c53076") + item.name; }).join("\n"),
            secureInput: message.secureInput === true || pending?.secureInput === true,
            submittedAt: pending?.submittedAt,
            submission: message.submission || chatTimeline.submissionFromExecution(pending?.execution),
            attachments: pending ? pending.attachments : message.attachments });
          state.pendingDecisionRunId = undefined;
          state.decisionSubmitting = false;
          // Keep accepted background workflows during a new Main conversation turn.
          state.workUnits = chatAgents.summarizeChildAgents([]);
          state.runStartedAt = Date.now();
          state.runProgress = t("ui.main.agent.running");
          state.runProgressLocalization = globalThis.AgentFactoryI18n.describe(state.runProgress);
        }
        const acknowledged = state.timeline.find(function (item) { return item.type === "user" && item.id === message.id; });
        if (acknowledged && message.submission) acknowledged.submission = message.submission;
        state.startedMessageIds = [...new Set([...(state.startedMessageIds || []), message.id])];
        chatOutputPresenter.anchorMessage(message.id);
        chatTimeline.renderAll();
        if (openSettingId === "model") chatAgentSettings.renderModelSettings(modelMenu, true);
        // Acceptance inserts the submitted request after the initial send scroll. With automatic scrolling ON, reveal
        // that request once; OFF, the view stays where the reader left it (Human 2026-11-14).
        if (revealSubmission && state.autoScroll && !chatScrollFollow.readerOwnsScroll()) {
          chatScrollFollow.revealSubmittedMessage();
          chatScrollFollow.updateAutoScrollControl();
          chatScrollFollow.updateJumpToBottom();
        }
        persist(false);
        break;
      }
      case "queue.updated":
        chatPendingQueue.renderPendingQueue();
        state.queueCount = safeCount(message.count);
        chatWorkUnits.renderWorktree();
        updateConversationClearControl();
        chatStatusBar.renderStatusBar();
        updateSendButton();
        break;
      case "run.progress":
        if (typeof message.text === "string" && message.text) {
          state.runProgress = message.text;
          state.runProgressLocalization = message.localization?.text;
          renderRunStatus();
          persist(false);
        }
        break;
      case "context.usage":
        state.contextUsedTokens = safeCountOrUndefined(message.usedTokens);
        state.contextWindowTokens = safeCountOrUndefined(message.contextWindowTokens);
        state.weeklyUsedPercent = safePercentOrUndefined(message.weeklyUsedPercent);
        state.fiveHourUsedPercent = safePercentOrUndefined(message.fiveHourUsedPercent);
        state.weeklyResetsAt = safeResetsAtOrUndefined(message.weeklyResetsAt);
        state.fiveHourResetsAt = safeResetsAtOrUndefined(message.fiveHourResetsAt);
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
      case "run.activity":
        if (
          typeof message.id === "string" &&
          typeof message.text === "string" &&
          (message.title === undefined || (typeof message.title === "string" && message.title.length <= 200)) &&
          (message.output === undefined || (typeof message.output === "string" && message.output.length <= 32768)) &&
          (message.diff === undefined || (typeof message.diff === "string" && message.diff.length <= 262144)) &&
          ["command", "file", "tool"].includes(message.category) &&
          globalThis.AgentFactoryRunStatus.eventPhases.includes(message.phase)
        ) {
          chatTimeline.upsertActivity(message.id, message.category, message.phase, message.text, message.diff, message.title, message.output, chatTimeline.activityDetails(message));
          persist(false);
        }
        break;
      case "workUnits.summary":
        state.workUnitsKnown = true;
        state.workUnits = {
          activeUnits: safeCount(message.activeUnits),
          workActive: safeCount(message.workActive),
          verificationActive: safeCount(message.verificationActive),
          totalCalled: safeCount(message.totalCalled)
        };
        chatStatusBar.renderStatusBar();
        persist(false);
        break;
    }
  });

  // A due periodic documents check waits until this Main chat is idle, then goes to the read-only Explorer.
  // The pending flag is not persisted: the host offers a due check again after a reload.
  function startDocsAudit() {
    if (!state.docsAuditPending || state.docsAuditInterval === "off" || state.running || !state.runtimeAvailable || !state.capabilities || !orchestrateAvailable()) return;
    state.docsAuditPending = false;
    if (chatComposer.submit("orchestrate", "normal", false, t("docs.audit.request"), true) === true) {
      vscode.postMessage({ type: "docsAudit.started", messageId: state.pendingRequests.at(-1)?.id });
    }
  }

  // The conductor chat's [전체] tab: the conductor receives the message and chooses its session, so the composer shows
  // the conductor's model and none of one session's settings (Human 2026-11-12, proposal "전체 탭을 지휘자 기준으로").
  function conductorAllTab() {
    return state.role === "main" && state.conductorChat === true && !chatSessionTabs.target() && !chatSessionTabs.newSession() && !chatSessionTabs.room();
  }

  // The owner session whose own Work isolation value the composer shows: the open numbered tab of a conductor chat.
  function isolationSession() {
    return state.role === "main" && state.conductorChat === true ? chatSessionTabs.target() : undefined;
  }

  // A session without its own value, and every other chat, use the project's value.
  function workIsolationValue() {
    const session = isolationSession();
    const own = session ? state.sessionWorkIsolation?.[session] : undefined;
    return typeof own === "boolean" ? own : state.workIsolation === true;
  }

  function workIsolationActive() {
    return workIsolationValue() && currentCapabilities().workIsolation === true;
  }

  function orchestrateAvailable() {
    return state.role === "main" && currentCapabilities().taskModes?.includes("orchestrate") === true;
  }

  // The route ordinary Enter/send uses; menu actions choose their own route. A conductor chat's owner sessions work
  // directly: the conductor only distributes each message (Human decision 2026-11-10, messages 117a5866 and eabc2758).
  function enterAction() {
    if (state.role === "main" && state.conductorChat === true) return "direct";
    return state.orchestrateMode && orchestrateAvailable() ? "orchestrate" : "direct";
  }

  // Whether a message on this route runs with the single (direct) settings. A conductor chat's owner sessions keep the
  // owner (main) settings; only a single chat, or a Main chat in single mode, uses the single row.
  function singleSettings(action = enterAction()) {
    return action === "direct" && state.conductorChat !== true;
  }

  // A conductor chat, or a legacy Main chat in conductor mode: its surface shows the conductor's distribution.
  function conducting() {
    return state.role === "main" && (state.conductorChat === true || enterAction() === "orchestrate");
  }

  function cancelRun(retry = false) {
    if (!state.running || (state.cancellationRequested && !retry)) {
      return;
    }
    state.cancellationRequested = true;
    vscode.postMessage({ type: "run.cancel" });
    renderRunStatus();
    chatStatusBar.renderStatusBar();
  }




  function renderRunStatus() {
    // The conversation surface belongs to Router and Output. Managed sessions have their own control-center views.
    const orchestrating = conducting();
    document.getElementById("agent-progress").dataset.glyph = orchestrating ? "conductor" : "single";
    if (chatPipelineStatus.render(orchestrating)) {
      document.querySelector(".composer").classList.remove("is-progressing");
      stopElapsedTimer();
      return;
    }
    const pending = state.pendingRequests || [];
    const phase = !state.running && pending.length
      ? pending.some(item => item.rejected) ? pending.some(item => item.rejected && !item.retryable) ? "rejected" : "sendFailed"
        : pending.some(item => !item.hostAcknowledged) ? "sending" : "queued"
      : state.chatFeedback;
    scheduleSettledFeedback(phase);
    // A run waiting for the user's answer shows no progress line: the answer itself asks (Human 2026-11-13, "이런 상태는 없애자").
    document.getElementById("agent-progress").hidden = (!state.running && !phase) || phase === "decision" || Boolean(state.pendingDecisionRunId);
    document.getElementById("agent-progress").dataset.feedback = phase || "";
    runElapsed.hidden = !state.running || phase === "checking";
    const progressing = state.running && state.runExecutionStatus === "running" &&
      (!phase || ["awaiting", "waiting", "streaming", "response"].includes(phase)) && !state.pendingDecisionRunId && !state.cancellationRequested;
    document.querySelector(".composer").classList.toggle("is-progressing", progressing);
    document.getElementById("agent-progress").classList.toggle("is-progressing", progressing);
    // Single execution spins only after the run is observed running; waiting breathes in place.
    document.getElementById("agent-progress").dataset.flow = state.pendingDecisionRunId || phase === "decision" ? "decision"
      : progressing ? "single"
        : (state.running && !state.cancellationRequested) || ["sending", "queued", "checking", "awaiting", "waiting"].includes(phase) ? "hold"
          : "settled";
    if (!state.running || phase === "checking") {
      stopElapsedTimer();
      runStatusLabel.textContent = t("ui.task.workflow");
      runStatusLabel.title = t("ui.task.workflow");
      if (phase) runStatusLabel.textContent = runStatusLabel.title = t("feedback." + phase);
      runElapsed.textContent = t("duration.seconds", 0);
      return;
    }
    if (!state.runStartedAt) {
      state.runStartedAt = Date.now();
    }
    const elapsed = Math.max(0, Date.now() - state.runStartedAt);
    runStatusLabel.textContent = state.cancellationRequested ? t("ui.cancellation.requested") : localizedText(state.runProgress, state.runProgressLocalization) || t("ui.working");
    // A stop request is not a confirmed end, and finished effects are not undone; the title says so.
    runStatusLabel.title = state.cancellationRequested ? t("ui.cancellation.requested") + " — " + t("ui.cancellation.requested.note") : localizedText(state.runProgress, state.runProgressLocalization) || t("ui.working");
    if (phase && (!state.cancellationRequested || globalThis.AgentFactoryRunStatus.terminal.includes(phase))) {
      const label = t("feedback." + phase);
      runStatusLabel.textContent = label;
      runStatusLabel.title = label + " · " + (localizedText(state.runProgress, state.runProgressLocalization) || t("ui.working"));
    }
    // With messages waiting, the line names why they wait; the queued count sits at the end of the same line.
    if (pending.some(item => !item.rejected) && !state.cancellationRequested && !state.pendingDecisionRunId &&
      (!phase || ["awaiting", "waiting", "streaming", "response"].includes(phase))) {
      runStatusLabel.title = t("feedback.queueBehind") + " · " + runStatusLabel.title;
      runStatusLabel.textContent = t("feedback.queueBehind");
    }
    runElapsed.textContent = formatElapsed(elapsed);
    const elapsedItem = statusBar.querySelector('[data-item-id="elapsed"]');
    if (elapsedItem) {
      // Replace only the text node so the item's leading icon survives each tick.
      const label = chatStatusBar.statusLabel("elapsed");
      const text = [...elapsedItem.childNodes].find(node => node.nodeType === Node.TEXT_NODE);
      if (text) text.nodeValue = label; else elapsedItem.append(label);
      elapsedItem.setAttribute("aria-label", label + t("ui.move.with.alt.left.right"));
    }
    chatStatusBar.refreshStatusPreview();
    if (!elapsedTimerId && !document.hidden) {
      elapsedTimerId = window.setInterval(renderRunStatus, 1000);
    }
  }

  function scheduleSettledFeedback(phase) {
    const settled = !state.running && SETTLED_FEEDBACK.includes(phase);
    if (!settled || settledFeedbackTimer?.phase !== phase) {
      clearTimeout(settledFeedbackTimer?.id);
      settledFeedbackTimer = undefined;
    }
    if (!settled || settledFeedbackTimer) return;
    settledFeedbackTimer = { phase, id: setTimeout(function () {
      settledFeedbackTimer = undefined;
      if (!state.running && state.chatFeedback === phase) {
        state.chatFeedback = undefined;
        renderRunStatus();
      }
    }, SETTLED_FEEDBACK_MS) };
  }

  function stopElapsedTimer() {
    if (elapsedTimerId) {
      window.clearInterval(elapsedTimerId);
      elapsedTimerId = undefined;
    }
  }

  function formatElapsed(milliseconds) {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const seconds = totalSeconds % 60;
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes === 0) {
      return t("duration.seconds", seconds);
    }
    const minutes = totalMinutes % 60;
    const hours = Math.floor(totalMinutes / 60);
    return hours ? t("duration.hours", hours, minutes, seconds) : t("duration.minutes", minutes, seconds);
  }

  const chatImageConverter = globalThis.AgentFactoryChat.imageConverter({
    createId, t, vscode, state, renderAttachments: chatAttachments.renderAttachments, updateSendButton, persist
  });

  // Only a fixed-size snapshot is retained; no care log or animation frames.
  function restoreBotCare(value) {
    const stat = key => Number.isFinite(value?.[key]) ? Math.max(0, Math.min(100, value[key])) : 80;
    const now = Date.now();
    const away = Number.isFinite(value?.updatedAt) ? Math.max(0, (now - value.updatedAt) / 60000) : 0;
    return { fullness: stat("fullness"), happiness: stat("happiness"),
      energy: Math.min(100, stat("energy") + away * 2),
      careCount: Number.isSafeInteger(value?.careCount) && value.careCount >= 0 ? value.careCount : 0,
      updatedAt: now };
  }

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
  const settingsTabOrder = globalThis.AgentFactoryChat.settingsTabOrder({ tabs: settingsTabs, state, persist, t });
  function selectSettingsTab(tab, focus = true) {
    chatAgentSettings.renderAgentDefaults();
    for (const item of settingsTabs) {
      const selected = item === tab;
      item.setAttribute("aria-selected", String(selected));
      item.tabIndex = selected ? 0 : -1;
      document.getElementById(item.getAttribute("aria-controls")).hidden = !selected;
    }
    chatStatusBar.renderStatusCatalog();
    if (tab.dataset.settingsTab === "testing") chatTestEnvironment.open();
    if (tab.dataset.settingsTab === "providers" && !chatProviders.providerVersionsRequested) {
      chatProviders.providerVersionsRequested = true;
      chatProviders.providerCatalog = null;
      chatProviders.renderProviderSettings();
      vscode.postMessage({ type: "providers.versions.request" });
      chatProviders.detectTestTools();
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

  function updateSendButton() {
    sendButton.disabled = conversationClearing || state.attachments.some(attachment => attachment.pending) || !state.runtimeAvailable || !state.capabilities || Boolean(chatWorkUnits.conversationWorktree?.worktree?.workUnit && chatWorkUnits.conversationWorktree.worktree.phase === "merged");
  }

  function updateRunControls() {
    chatWorkUnits.renderWorktree();
    chatPendingQueue.renderPendingQueue();
    updateExecutionControl();
    updateComposerControls();
    renderRunStatus();
  }

  // Draft edits affect send/recovery controls, not queue contents or run panels.
  function updateComposerControls() {
    const hasContent = hasComposerContent();
    document.querySelectorAll("[data-queue-recover], [data-queue-edit]").forEach(function (button) {
      if (button.disabled !== hasContent) button.disabled = hasContent;
    });
    const queuesMessage = (state.running || (state.pendingRequests || []).length > 0) && hasContent;
    sendButton.classList.toggle("is-running", state.running && !queuesMessage);
    sendButton.setAttribute("aria-label", queuesMessage ? t("ui.add.message.to.queue") : state.running ? t("ui.stop.current.run") : t("ui.send.message"));
    const sendKey = chatShortcuts.shortcutLabel(chatShortcuts.shortcuts.send);
    sendButton.title = (queuesMessage ? t("ui.add.to.queue.enter") : state.running ? t("ui.stop.current.run.esc") : t("ui.send.enter")).replace(/Enter/g, sendKey);
    const goalActive = state.role === "main" && !goalError && nativeGoal?.status === "active";
    const stopsRun = state.running && !queuesMessage;
    if (goalActive && !stopsRun) {
      sendButton.setAttribute("aria-label", t(queuesMessage ? "ui.goal.active.queue" : "ui.goal.active.send"));
      sendButton.title = t(queuesMessage ? "ui.goal.active.queue" : "ui.goal.active.send");
    }
    sendIcon.toggleAttribute("hidden", stopsRun || goalActive);
    goalSendIcon.toggleAttribute("hidden", stopsRun || !goalActive);
    stopIcon.toggleAttribute("hidden", !state.running || queuesMessage);
    // What this input will be captured with, read from the same state the submission uses.
    if (state.role === "main" && !stopsRun) {
      const performing = singleSettings();
      const summary = [performing ? t("ui.capture.direct") : t("ui.role.main"), chatAgentSettings.sessionAgentValue("model", performing),
        chatAgentSettings.sessionAgentValue("reasoningEffort", performing),
        chatAgentSettings.sessionSupports("fast", performing) ? t(chatAgentSettings.sessionAgentValue("fast", performing) === true ? "ui.capture.fast.on" : "ui.capture.fast.off") : ""].filter(Boolean).join(" · ");
      sendButton.title += "\n" + t("ui.capture.summary", summary);
      sendButton.dataset.captureSummary = summary;
    } else delete sendButton.dataset.captureSummary;
    updateSendButton();
  }

  function hasComposerContent() {
    return prompt.value.trim().length > 0 || state.attachments.length > 0 || Boolean(state.secureKeyReferences?.length) || Boolean(state.evidenceSelections?.length);
  }

  function currentCapabilities() {
    return state.capabilities?.[state.agentId ? "send" : "submit"] || {};
  }

  function updateExecutionControl() {
    updateConversationClearControl();
    const select = document.querySelector('#general-permissions [data-setting="permissions"]');
    if (select) {
      select.disabled = state.running;
      select.value = state.executionMode ?? "cli-default";
      const help = document.getElementById("agent-permissions-description");
      help.textContent = executionModeExplanation(select.value);
      help.hidden = !help.textContent;
    }
  }

  function updateModeControls() {
    if (openSettingId === "model" && chatAgentSettings.presetNode("agent-default-scope").value === "chat") chatAgentSettings.renderModelSettings(settingsHome ? document.getElementById("global-agent-settings") : modelMenu, false, settingsHome);
    updateExecutionControl();
    const performing = singleSettings();
    modelButton.parentElement.hidden = false;
    fastModeSetting.hidden = !chatAgentSettings.sessionSupports("fast", performing);
    fastModeButton.hidden = !chatAgentSettings.sessionSupports("fast", performing);
    panelBar.hidden = settingsHome || embeddedChat || state.role !== "main";
    orchestrateModeButton.hidden = state.role !== "main" || typeof state.conductorChat === "boolean";
    orchestrateModeButton.disabled = !orchestrateAvailable();
    // The button names the current mode, Conductor or Single; a click switches to the other.
    const orchestrating = enterAction() === "orchestrate";
    const orchestrateLabel = !orchestrateAvailable() ? t("ui.orchestrate.mode.unavailable") : orchestrating ? t("ui.orchestrate.mode.on")
      : t("ui.orchestrate.mode.off");
    orchestrateModeButton.dataset.mode = orchestrating ? "conductor" : "performer";
    for (const segment of orchestrateModeButton.querySelectorAll("[data-segment]")) segment.textContent = t(segment.dataset.segment === "performer" ? "ui.mode.direct" : "ui.mode.conductor");
    orchestrateModeButton.setAttribute("aria-label", orchestrateLabel);
    orchestrateModeButton.title = orchestrateLabel;
    // The [전체] and room tabs of a conductor chat run no one session, so they show no session's Work isolation.
    const allTab = conductorAllTab();
    workIsolationButton.hidden = state.role !== "main" || allTab || (state.conductorChat === true && chatSessionTabs.room());
    const viewOnly = state.role !== "main";
    prompt.readOnly = viewOnly;
    // A conductor session tab names where the next message goes (Human 2026-11-09, messages fbb0f353, 4dc051d4).
    const tabHint = viewOnly ? undefined : chatSessionTabs.hint?.();
    if (viewOnly && chatUserShell.shellActive()) chatUserShell.setShellMode(false);
    prompt.placeholder = viewOnly ? t("ui.performer.view.only") : chatUserShell.shellPlaceholder() || tabHint || t("ui.ask.agent.factory");
    if (chatUserShell.shellActive()) prompt.setAttribute("aria-description", t("shell.mode"));
    else prompt.removeAttribute("aria-description");
    workIsolationButton.disabled = currentCapabilities().workIsolation !== true;
    const isolated = workIsolationValue();
    const isolationLabel = workIsolationButton.disabled ? t("ui.work.isolation.unavailable") : isolated ? t("ui.work.isolation.on") : t("ui.work.isolation.off");
    workIsolationButton.setAttribute("aria-pressed", String(isolated && !workIsolationButton.disabled));
    workIsolationButton.setAttribute("aria-label", isolationLabel);
    workIsolationButton.title = isolationLabel;
    // The chip and the Fast switch show the settings the next ordinary message runs with: the Conductor's or, in
    // performer mode, the performer (direct) settings.
    const sessionFast = chatAgentSettings.sessionAgentValue("fast", performing) === true;
    fastModeButton.setAttribute("aria-pressed", String(sessionFast));
    fastModeButton.setAttribute("aria-label", sessionFast ? t("ui.fast.mode.on") : t("ui.fast.mode.off"));
    fastModeButton.title = sessionFast ? t("ui.fast.mode.on") : t("ui.fast.mode.off");
    fastModeValue.textContent = sessionFast ? t("ui.on") : t("ui.off");
    // On the [전체] tab the chip shows the conductor's model, the one that receives the message there; elsewhere the
    // settings the session runs the message with.
    // A conductor chat's composer chooses the Conductor only (Human 2026-11-30): its chip always names the Conductor's
    // model, never an owner's, which each owner keeps and the owner window shows.
    const conductorComposer = state.role === "main" && state.conductorChat === true;
    const routerChip = allTab || conductorComposer;
    const sessionModel = routerChip ? chatAgentSettings.effectiveAgentValue("router", "model") : chatAgentSettings.sessionAgentValue("model", performing);
    const sessionReasoning = routerChip ? chatAgentSettings.effectiveAgentValue("router", "reasoningEffort") : chatAgentSettings.sessionAgentValue("reasoningEffort", performing);
    // The Astra starfield (restored from dea8805): shown only while the chip's model is an Astra model.
    promptSurface.classList.toggle("is-astra", /(?:^|[-/])astra(?:$|-)/i.test(sessionModel));
    const selectedRun = state.role !== "main" ? state.capturedRun || {} : undefined;
    const modelText = selectedRun ? (selectedRun.model || t("flow.model.unavailable")) : (conductorComposer ? t("ui.role.router") + " · " : "")
      + (sessionModel ? chatAgentSettings.modelOptionLabel(sessionModel) : t("ui.default")) + " · " + reasoningDisplayLabel(sessionReasoning);
    if (modelLabel.textContent !== modelText) modelLabel.textContent = modelText;
    modelButton.title = selectedRun ? t("ui.captured.run.model") + " · " + (selectedRun.runId || "—") + " · " + (selectedRun.model || t("flow.model.unavailable"))
      : conductorComposer ? t("ui.role.router") + " · " + t("ui.models.and.reasoning") + "\n" + t("ui.conductor.ownerModels")
        : allTab ? t("ui.role.router") + " · " + t("ui.models.and.reasoning") : t("ui.models.and.reasoning");
    modelButton.setAttribute("aria-label", modelButton.title);
    updateComposerControls();
    chatStatusBar.renderStatusBar();
    // Switching between conductor and performer mode switches which status bar the settings edit.
    chatStatusBar.renderStatusCatalog();
    renderChatRole();
  }

  // The welcome art, its text and the tab icon name the chat's role: the Conductor leads an ensemble, a performer
  // (a performer chat or a Main chat in performer mode) plays solo (Human request 2026-10-19, message b0887a51).
  // Until host.initialize supplies the capabilities, a Main chat shows the role the host rendered.
  function chatRole() {
    if (state.role !== "main") return "performer";
    if (!hostInitialized) return initialChatRole;
    return conducting() ? "conductor" : "performer";
  }

  function renderChatRole() {
    const role = chatRole();
    const label = role === "conductor" ? "ui.main.agent.chat" : state.role === "main" ? "ui.direct.chat" : "ui.performer.chat";
    if (emptyState.dataset.role !== role || chatShell.dataset.i18nAriaLabel !== label) {
      emptyState.dataset.role = role;
      chatShell.dataset.i18nAriaLabel = label;
      chatShell.setAttribute("aria-label", t(label));
    }
    const soloRole = state.role === "main" ? "direct" : "performer";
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
    if (hostInitialized && reportedChatRole !== role) {
      reportedChatRole = role;
      vscode.postMessage({ type: "chat.role", role });
    }
  }

  function openSetting(setting) {
    if (openSettingId === setting) {
      closeSettingMenu(true);
      return;
    }
    closeSettingMenu(false);
    chatNavigation.closeSessionMenu(false);
    chatNavigation.closeQuestionMenu(false);
    openSettingId = setting;
    if (setting === "model") vscode.postMessage({ type: "models.request" });
    if (setting === "worktree" && state.role === "main") chatWorkUnits.requestDeployTargets();
    const button = settingButton(setting);
    const menu = settingMenu(setting);
    renderSettingMenu(setting, menu);
    menu.hidden = false;
    if (setting === "model") chatAgentSettings.positionModelMenu();
    if (setting === "worktree") chatWorkUnits.positionWorktreeMenu();
    button.setAttribute("aria-expanded", "true");
    const selected = menu.querySelector('[aria-checked="true"]:not(:disabled)');
    (selected || menu.querySelector("button:not(:disabled), select:not(:disabled), details:not([hidden]) > summary"))?.focus();
  }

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

  function setConversationClearing(busy) {
    // The clear button spins while clearing; its label carries the status for assistive technology.
    conversationClearing = busy;
    updateConversationClearControl();
    updateSendButton();
  }

  function updateConversationClearControl() {
    const clear = document.getElementById("conversation-clear-button");
    // A conductor chat resets one owner at a time from the owner window, never the whole chat (Human 2026-11-15, message fcda0521).
    clear.hidden = state.conductorChat === true;
    clear.disabled = state.conductorChat === true;
    clear.title = t(conversationClearing ? "ui.clearing.conversation" : "ui.clear.conversation");
    clear.setAttribute("aria-label", clear.title);
    clear.setAttribute("aria-busy", String(conversationClearing));
    clear.onclick = function () {
      if (conversationClearing) return;
      setConversationClearing(true);
      vscode.postMessage({ type: "conversation.clear" });
    };
  }

  function resetConversationState() {
    state.chatFeedback = undefined;
    state.historyFeedback = undefined;
    state.historyPageOperation = undefined;
    state.historyPageError = undefined;
    state.historyNextBefore = undefined;
    timelineEndId = undefined;
    chatTimeline.messageViewStates.clear();
    state.guidanceExpanded = [];
    state.timeline = [];
    state.messageRoutes = {};
    state.taskFlows = [];
    state.pendingRequests = [];
    state.recoveredRequest = undefined;
    state.startedMessageIds = [];
    state.pendingDecisionRunId = undefined;
    state.decisionSubmitting = false;
    state.queueCount = 0;
    state.contextUsedTokens = undefined;
    state.contextWindowTokens = undefined;
    state.weeklyUsedPercent = undefined;
    state.fiveHourUsedPercent = undefined;
    state.weeklyResetsAt = undefined;
    state.fiveHourResetsAt = undefined;
    state.childAgents = [];
    state.workflows = [];
    state.workUnitsKnown = false;
    state.workUnits = { activeUnits: 0, workActive: 0, verificationActive: 0, totalCalled: 0 };
    nativeGoal = null;
    goalError = undefined;
    followLatest = true;
  }

  function renderSettingMenu(setting, menu) {
    if (setting === "model") {
      chatStatusBar.closeStatusSettings();
      chatAgentSettings.renderModelSettings(menu);
    }
    else if (setting === "worktree") { chatWorkUnits.renderWorktree(); vscode.postMessage({ type: "worktree.repositories" }); }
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
    if (!openSettingId) {
      return;
    }
    const button = settingButton(openSettingId);
    const menu = settingMenu(openSettingId);
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    openSettingId = undefined;
    if (restoreFocus) {
      button.focus();
    }
  }

  function settingButton(setting) { return setting === "model" ? modelButton : chatWorkUnits.worktreeButton; }
  function settingMenu(setting) { return setting === "model" ? modelMenu : chatWorkUnits.worktreeMenu; }

  function executionModeName(mode) {
    return ({
      "read-only": t("ui.read.only"),
      "cli-default": state.agentId ? t("ui.keep.current.policy") : t("ui.cli.default"),
      "workspace-write": t("ui.workspace.write"),
      "danger-full-access": t("ui.full.access"),
      "bypass": t("ui.bypass")
    })[mode] || (state.agentId ? t("ui.keep.current.policy") : t("ui.cli.default"));
  }

  function resizePrompt() {
    // Measuring at "auto" briefly enlarges the transcript, which clamps its position upward; restore it so the
    // transcript does not read that clamp as the reader scrolling away from the latest message.
    const top = timeline.scrollTop;
    prompt.style.height = "auto";
    prompt.style.height = Math.min(prompt.scrollHeight, 280) + "px";
    if (timeline.scrollTop !== top) timeline.scrollTop = top;
  }

  function safeCount(value) {
    return Number.isInteger(value) && value >= 0 ? value : 0;
  }

  function safeCountOrUndefined(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }

  function normalizeStatusItems(value) {
    if (!Array.isArray(value)) return defaultStatusItems.slice();
    const items = [...new Set(value.filter(item => typeof item === "string" && Object.hasOwn(statusCatalog(), item)))];
    return value.length === 0 || items.length ? items : defaultStatusItems.slice();
  }

  function saveComposerSettings() {
    vscode.postMessage({
      type: "composer.settings",
      agentModels: state.agentModels,
      agentFastModes: state.agentFastModes,
      model: state.model || undefined,
      reasoning: state.reasoning || undefined,
      agentSettingsScope: state.agentSettingsScope,
      agentSettingsSet: state.agentSettingsSet,
      fastMode: state.fastMode,
      goalMode: false,
      businessMode: "normal",
      maestroMode: state.maestroMode === true,
    });
  }

  function contextStatusLabel() {
    if (state.contextUsedTokens === undefined || !(state.contextWindowTokens > 0)) return t("ui.ctx.left");
    const remaining = Math.max(0, state.contextWindowTokens - state.contextUsedTokens);
    return t("ui.ctx.left.350cbf") + formatPercent(remaining / state.contextWindowTokens * 100);
  }

  function normalizeCapturedRun(value, agentId) {
    const validId = id => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
    if (!value || value.agentId !== agentId || !validId(value.agentId) || !validId(value.parentAgentId) || !validId(value.runId)) return undefined;
    return { parentAgentId: value.parentAgentId, agentId: value.agentId, runId: value.runId,
      ...(typeof value.model === "string" && value.model.trim() ? { model: value.model } : {}),
      ...(typeof value.reasoningEffort === "string" && value.reasoningEffort.trim() ? { reasoningEffort: value.reasoningEffort } : {}),
      ...(["work", "workLight", "explore", "scribe", "designer"].includes(value.workProfile) ? { workProfile: value.workProfile } : {}) };
  }

  function contextUsedStatusLabel() {
    return t("ui.ctx.used") + (state.contextUsedTokens === undefined
      ? "—" : state.contextUsedTokens.toLocaleString(uiLocale())) + t("ui.tokens");
  }

  function contextRemainingTokensLabel() {
    if (state.contextUsedTokens === undefined || !(state.contextWindowTokens > 0)) return t("ui.ctx.left.tokens");
    return t("ui.ctx.left.350cbf") + Math.max(0, state.contextWindowTokens - state.contextUsedTokens).toLocaleString(uiLocale()) + t("ui.tokens");
  }

  function contextUsedPercentLabel() {
    return t("ui.ctx.used") + (state.contextUsedTokens === undefined || !(state.contextWindowTokens > 0)
      ? "—" : formatPercent(state.contextUsedTokens / state.contextWindowTokens * 100));
  }

  function formatPercent(value) {
    return value.toLocaleString(uiLocale(), { maximumFractionDigits: 1 }) + "%";
  }

  // Provider-reported refill time (Unix seconds): time only when it falls today, otherwise date and time.
  function formatResetsAt(seconds) {
    if (safeResetsAtOrUndefined(seconds) === undefined) return "—";
    const date = new Date(seconds * 1000);
    if (date.getTime() <= Date.now()) return t("ui.reset.elapsed");
    const time = { hour: "2-digit", minute: "2-digit" };
    return date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString(uiLocale(), time)
      : date.toLocaleString(uiLocale(), { month: "numeric", day: "numeric", weekday: "short", ...time });
  }

  /**
   * The account windows of the provider this chat runs on. Every chat's runs report them to one shared record, so
   * it is the freshest source; the chat's own last report is the fallback before any record exists.
   */
  function accountLimits() {
    const model = state.model || "";
    const id = model.replace(/^antigravity\//, "");
    const pool = id.startsWith("gemini-") && /(?:^|-)argon(?:-|$)/.test(id) ? "antigravity-gemini-argon"
      : id.startsWith("gemini-") ? "antigravity-gemini" : model.startsWith("antigravity/") ? "antigravity-claude-gpt"
      : model.startsWith("claude-") ? "claude" : "codex";
    const account = accountUsage[pool] && typeof accountUsage[pool] === "object" ? accountUsage[pool] : {};
    const fallback = pool === "antigravity-gemini-argon" ? {} : state;
    return Object.fromEntries(["fiveHourUsedPercent", "weeklyUsedPercent", "fiveHourResetsAt", "weeklyResetsAt"]
      .map(key => [key, account[key] ?? fallback[key]]));
  }

  function renderContextStatus(item) {
    const compactAt = state.contextWindowTokens;
    const remaining = Math.max(0, compactAt - state.contextUsedTokens);
    renderRemainingMeter(item, contextStatusLabel(), compactAt > 0 ? remaining / compactAt : 0, t("ui.content.remaining.percentage"));
  }

  function renderRemainingMeter(item, text, remainingRatio, name) {
    const label = document.createElement("span");
    label.className = "context-token-label";
    label.textContent = text;
    const meter = document.createElement("span");
    meter.className = "context-token-meter";
    meter.setAttribute("role", "progressbar");
    meter.setAttribute("aria-label", name);
    meter.setAttribute("aria-valuemin", "0");
    meter.setAttribute("aria-valuemax", "100");
    meter.setAttribute("aria-valuenow", String(remainingRatio * 100));
    const fill = document.createElement("span");
    fill.className = "context-token-meter-fill";
    fill.style.width = remainingRatio * 100 + "%";
    fill.dataset.level = remainingRatio < 0.1 ? "critical" : remainingRatio < 0.3 ? "warning" : "healthy";
    meter.append(fill);
    item.replaceChildren(label, meter);
  }

  function normalizeModelFastModes(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([model, enabled]) =>
      /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(model) && typeof enabled === "boolean"));
  }
  function normalizeAgentFastModes(value, legacy) {
    const roles = ["main", "router", "resolver", "work", "workLight", "verification", "explore", "scribe", "designer"];
    const legacyModes = normalizeModelFastModes(legacy);
    const result = {};
    for (const role of roles) {
      const modes = normalizeModelFastModes(value?.[role]);
      const merged = {...legacyModes, ...modes};
      if (Object.keys(merged).length) result[role] = merged;
    }
    return result;
  }
  function normalizeModel(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$|^antigravity\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(value) ? value : "";
  }

  function safePercentOrUndefined(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
      ? value
      : undefined;
  }

  function safeResetsAtOrUndefined(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
  }

  function normalizeSettingValue(value, allowedValues) {
    return typeof value === "string" && allowedValues.includes(value) ? value : "";
  }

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
})();
