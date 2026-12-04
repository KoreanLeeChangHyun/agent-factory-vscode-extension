// Saving the chat webview's state (refactoring unit E4, moved from chat.js): what a reopened panel restores. The saved
// fields are the webview persistence contract (characterization-contracts webviewPersistedFields); the timeline keeps
// its last 200 complete messages, and the full history stays in the runtime.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.persistence = function (host) {
  "use strict";

  const { vscode, state, settingsHome, saved, chatShortcuts } = host;
  let persistenceScheduled = false;
  let persistenceTimer;
  let persistenceStartedAt;
  let lastPersistedState;
  const metadataSnapshots = new WeakMap();
  const immutableSnapshots = new WeakSet();

  function persist(immediate = true, delay = 50) {
    clearTimeout(persistenceTimer);
    if (immediate) {
      persistenceTimer = undefined;
      persistenceStartedAt = undefined;
      persistenceScheduled = false;
      persistNow();
      return;
    }
    // Save after a quiet interval, but bound continuous typing/output to one second.
    if (!persistenceScheduled) persistenceStartedAt = Date.now();
    persistenceScheduled = true;
    persistenceTimer = setTimeout(function () {
      persistenceTimer = undefined;
      persistenceStartedAt = undefined;
      if (!persistenceScheduled) return;
      persistenceScheduled = false;
      persistNow();
    }, Math.max(0, Math.min(delay, 1000 - (Date.now() - persistenceStartedAt))));
  }

  // Retain an immutable JSON-shaped snapshot. Compare scalar values rather than
  // serializing long message bodies just to detect redundant setState calls.
  // These collections are replaced on accepted-message/route updates. Draft-only
  // changes reuse their immutable snapshots without walking all historical IDs.
  function persistenceMetadata(value) {
    if (value === null || typeof value !== "object") return value;
    let snapshot = metadataSnapshots.get(value);
    if (!snapshot) {
      snapshot = persistenceSnapshot(value);
      metadataSnapshots.set(value, snapshot);
      immutableSnapshots.add(snapshot);
    }
    return snapshot;
  }
  function persistenceSnapshot(value, previous) {
    if (value === null || typeof value !== "object") return value;
    if (immutableSnapshots.has(value)) return value;
    const keys = Object.keys(value);
    const compatible = previous !== null && typeof previous === "object" && Array.isArray(value) === Array.isArray(previous);
    let unchanged = compatible && keys.length === Object.keys(previous).length;
    const snapshot = Array.isArray(value) ? [] : Object.create(null);
    for (const key of keys) {
      snapshot[key] = persistenceSnapshot(value[key], compatible && Object.hasOwn(previous, key) ? previous[key] : undefined);
      if (!compatible || !Object.hasOwn(previous, key) || snapshot[key] !== previous[key]) unchanged = false;
    }
    return unchanged ? previous : snapshot;
  }

  // Select the existing restoration window from the tail. Full history stays in
  // state.timeline and the runtime; do not scan it for every draft/status save.
  function persistedTimeline() {
    const events = [];
    for (let index = state.timeline.length - 1; index >= 0 && events.length < 200; index--) {
      const event = state.timeline[index];
      if (!event.streaming) events.push(event);
    }
    return events.reverse();
  }

  function persistNow() {
    const next = persistenceSnapshot({
      ...(settingsHome ? { controlView: "home", projectRoot: state.projectRoot ?? saved?.projectRoot, homeSettingsSection: state.homeSettingsSection ?? saved?.homeSettingsSection } : {}),
      shortcuts: { ...chatShortcuts.shortcuts },
      shortcutDefaultsVersion: chatShortcuts.shortcutDefaultsVersion,
      startedMessageIds: persistenceMetadata(state.startedMessageIds),
      guidanceExpanded: state.guidanceExpanded,
      secureMessageIds: state.secureMessageIds,
      pendingRequests: state.pendingRequests,
      messageRoutes: persistenceMetadata(state.messageRoutes),
      recoveredRequest: state.recoveredRequest,
      conductorView: state.conductorView,
      notesScope: saved?.notesScope,
      noteDraft: host.legacyNoteDraft,
      shellMode: state.shellMode,
      panelId: state.panelId,
      agentId: state.agentId,
      conversationId: state.conversationId,
      historyNextBefore: state.historyNextBefore,
      title: state.title,
      role: state.role,
      verifiedWorkRunId: state.verifiedWorkRunId,
      draft: state.draft,
      evidenceSelections: state.evidenceSelections,
      blockComments: state.blockComments,
      secureKeyReferences: state.secureKeyReferences,
      autoScroll: state.autoScroll,
      orchestrateMode: state.orchestrateMode,
      maestroMode: state.maestroMode,
      uiLanguage: state.uiLanguage,
      settingsTabOrder: state.settingsTabOrder,
      botVisible: state.botVisible,
      botPosition: state.botPosition,
      botAnimations: state.botAnimations,
      botCare: state.botCare,
      helperColumn: state.helperColumn,
      attachments: state.attachments.filter(function (attachment) {
        return !attachment.pending && !attachment.previewUri?.startsWith("blob:");
      }).map(function (attachment) {
        if (attachment.kind !== "image") return attachment;
        const { previewUri, ...persisted } = attachment;
        return persisted;
      }),
      taskFlows: host.chatTaskFlow.currentTaskFlows().slice(-100),
      timeline: persistedTimeline().map(function (event) {
        if (!Array.isArray(event.attachments)) return event;
        return {
          ...event,
          attachments: event.attachments.map(function (attachment) {
            if (attachment.kind !== "image") return attachment;
            const { previewUri, pending, ...persisted } = attachment;
            return persisted;
          })
        };
      }),
      statusItems: state.statusItems,
      performerStatusItems: state.performerStatusItems,
      projectName: state.projectName,
      runtimeAvailable: state.runtimeAvailable,
      running: state.running,
      agentModels: state.agentModels,
      agentFastModes: state.agentFastModes,
      model: state.model,
      capturedRun: state.capturedRun,
      reasoning: state.reasoning,
      agentSettingsVersion: state.agentSettingsVersion,
      agentSettingsScope: state.agentSettingsScope,
      agentSettingsSet: state.agentSettingsSet,
      fastMode: state.fastMode,
      contextUsedTokens: state.contextUsedTokens,
      contextWindowTokens: state.contextWindowTokens,
      weeklyUsedPercent: state.weeklyUsedPercent,
      fiveHourUsedPercent: state.fiveHourUsedPercent,
      weeklyResetsAt: state.weeklyResetsAt,
      fiveHourResetsAt: state.fiveHourResetsAt,
      runExecutionStatus: state.runExecutionStatus,
      runProgress: state.runProgress,
      runProgressLocalization: state.runProgressLocalization,
      runStartedAt: state.runStartedAt,
      workUnits: state.workUnits,
      childAgents: state.childAgents,
      workflows: state.workflows
    }, lastPersistedState);
    if (next === lastPersistedState) return;
    vscode.setState(next);
    lastPersistedState = next;
  }

  return { persist, persistNow, persistedTimeline };
};
