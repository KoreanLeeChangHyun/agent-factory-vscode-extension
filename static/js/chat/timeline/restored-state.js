globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The chat's state restored from the saved webview state, and the normalizers the host's later updates pass
// through (split from chat.js at unit 30).
globalThis.AgentFactoryChat.restoredState = function (host) {
  "use strict";

  const {
    chatTimeline, defaultStatusItems, saved, settingOptions, settingsHome, statusCatalog
  } = host;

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
    blockComments: Array.isArray(saved?.blockComments) ? saved.blockComments : [],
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
    // The helper dock's selection, read helpers and detail scroll (single-uiux L, Human 2026-12-05); helper-dock.js checks each field.
    helperColumn: saved?.helperColumn && typeof saved.helperColumn === "object" && !Array.isArray(saved.helperColumn) ? saved.helperColumn : {},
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

  function normalizeCapturedRun(value, agentId) {
    const validId = id => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id);
    if (!value || value.agentId !== agentId || !validId(value.agentId) || !validId(value.parentAgentId) || !validId(value.runId)) return undefined;
    return { parentAgentId: value.parentAgentId, agentId: value.agentId, runId: value.runId,
      ...(typeof value.model === "string" && value.model.trim() ? { model: value.model } : {}),
      ...(typeof value.reasoningEffort === "string" && value.reasoningEffort.trim() ? { reasoningEffort: value.reasoningEffort } : {}),
      ...(["work", "workLight", "explore", "scribe", "designer"].includes(value.workProfile) ? { workProfile: value.workProfile } : {}),
      // The run's recorded status and the plugin's judgement the helper window's header reads (helper screens L7).
      ...(typeof value.status === "string" && value.status.trim() ? { status: value.status } : {}),
      ...(value.judgement && ["active", "ended", "decisionOpen"].every(name => typeof value.judgement[name] === "boolean")
        ? { judgement: { active: value.judgement.active, ended: value.judgement.ended, decisionOpen: value.judgement.decisionOpen } } : {}) };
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


  return { normalizeAgentFastModes, normalizeCapturedRun, normalizeModel, normalizeSettingValue, normalizeStatusItems, safeCount, safeCountOrUndefined, safePercentOrUndefined, safeResetsAtOrUndefined, state };
};
