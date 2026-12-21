globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The owner chat's Main session binding, its title and whether its one-to-one room is open. The room
// floats over the conversation while open (Human 2026-11-16, message 97be03b0), which is kept as it is under it.
globalThis.AgentFactoryChat.sessionTabs = function (host) {
  "use strict";
  const { state } = host;
  const changed = () => host.onChange?.();
  // The room is never restored after a reload; the composer's two-bubble button opens it, and its ×, Escape or
  // backdrop close it. A former conductor chat is only read, so it has no room.
  let roomOpen = false;
  function showRoom(value) {
    const next = Boolean(value) && state.role === "main" && state.readOnly !== true && Boolean(state.agentId);
    if (roomOpen === next) return;
    roomOpen = next; changed();
  }
  /** A revealed event closes an open room so the revealed conversation is not covered. Returns whether the view changed. */
  function showEvent(event) {
    if (!event || !roomOpen) return false;
    showRoom(false);
    return true;
  }
  /** Whether the one-to-one room floats over the conversation. */
  function roomShown() { return roomOpen; }
  /**
   * The host bound the chat to its Main session (`session.bound`). A reset starts the conversation over: its run,
   * history paging, usage, decision and timeline state are cleared before the view is drawn again.
   */
  function bind(message) {
    if (typeof message.agentId !== "string" || !message.agentId) return;
    state.agentId = message.agentId;
    if (message.reset === true) {
      state.chatFeedback = "checking";
      state.runExecutionStatus = undefined;
      state.runProgress = "";
      state.runProgressLocalization = undefined;
      state.runStartedAt = undefined;
      state.historyFeedback = undefined;
      state.conversationId = message.conversationId;
      state.contextUsedTokens = undefined;
      state.contextWindowTokens = undefined;
      state.weeklyUsedPercent = undefined;
      state.fiveHourUsedPercent = undefined;
      state.weeklyResetsAt = undefined;
      state.fiveHourResetsAt = undefined;
      state.workUnitsKnown = false;
      state.pendingDecisionRunId = undefined;
      state.decisionSubmitting = false;
      state.historyNextBefore = undefined;
      state.guidanceExpanded = [];
      state.timeline = [];
      state.messageRoutes = {};
      state.taskFlows = [];
      host.resetConversationView?.();
    }
    host.bound?.();
  }
  /** The chat's tab title changed (`chat.renamed`). */
  function renamed(message) {
    if (typeof message.title !== "string" || !message.title) return;
    state.title = message.title;
    document.title = message.title;
    host.renamed?.();
  }
  return { roomShown, showRoom, showEvent, bind, renamed };
};
