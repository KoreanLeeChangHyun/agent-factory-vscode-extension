globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The numbered owner sessions of a conductor chat. The chat no longer draws session tabs (Human 2026-11-15: "탭줄 없애고
// 전부다 담당자 창으로 옮기면 되는거 아냐?"): it always shows every session's conversation, a message goes to the session
// it mentions ("@A02"), else to the session conducting an open interview, else to the router. Adding, closing and
// reopening owners, their reservation and call marks and the owners' room button live in the work tab's owner window.
// This module keeps the session list for mentions, assignment marks and room names, and whether the owners' room is open;
// the room replaces the conversation while open (Human 2026-11-16, message 97be03b0), which is kept as it is under it.
globalThis.AgentFactoryChat.sessionTabs = function (host) {
  "use strict";
  const { state, t, scheduleTimelineRender } = host;
  const changed = () => host.onChange?.();
  let sessions = [];
  const valid = item => item && typeof item.agentId === "string" && item.agentId && (item.number === undefined || typeof item.number === "string") && (item.role === undefined || typeof item.role === "string")
    && (item.model === undefined || typeof item.model === "string") && (item.closed === undefined || item.closed === true);
  // A closed owner session receives no message (Human 2026-11-10, message 79079e3b); its records still name it by number.
  const open = () => sessions.filter(session => !session.closed && session.visible !== false);
  const name = session => [session.number, session.role].filter(Boolean).join(" · ") || session.agentId;
  // A tab saved by an earlier version (a session, "+" or the room) is not read: the chat always shows [전체].
  // The owners' room (Human decision 2026-11-10, message e5114790) floats over the conversation while open; the
  // composer's two-bubble button and the owner window open it, and its ×, Escape or backdrop close it. It is never
  // restored after a reload.
  let roomOpen = false;
  function showRoom(value) {
    // A single chat opens the same room for its one-to-one conversations (Human 2026-12-05, message 54b69f92).
    const next = Boolean(value) && state.role === "main" && (state.conductorChat === true || (state.conductorChat === false && Boolean(state.agentId)));
    if (roomOpen === next) return;
    roomOpen = next; changed();
  }
  function receive(list) {
    sessions = Array.isArray(list) ? list.filter(valid) : [];
    scheduleTimelineRender(); changed();
  }
  /** The host numbered a session the owner window added: the composer is given its mention for the first message. */
  function added(agentId, number) {
    if (typeof agentId !== "string" || !agentId) return undefined;
    const label = typeof number === "string" && number ? number : sessions.find(item => item.agentId === agentId)?.number;
    return label ? "@" + label + " " : undefined;
  }
  /** Every event: the chat no longer filters by session, and the open room leaves the conversation behind it as it is. */
  function filter(events) { return events; }
  function filterPending(items) { return items; }
  /** The chat-wide older-history pages apply. */
  function olderRequest() { return undefined; }
  /** Records where a session's history continues; null when it has no older page. */
  function historyReceived(session, nextBefore) {
    state.sessionHistory = { ...(state.sessionHistory || {}), [session]: typeof nextBefore === "string" && nextBefore ? nextBefore : null };
  }
  /**
   * Shows a revealed event (Human 2026-11-13, message 7e06377e: a query chosen in the owner window opens on [전체]): an
   * open room closes so the revealed conversation is not covered. Returns whether the view changed.
   */
  function showEvent(event) {
    if (!event || !roomOpen) return false;
    showRoom(false);
    return true;
  }
  /** No session is chosen by a tab any more; a mention or an open interview names one, otherwise the router chooses. */
  function target() { return undefined; }
  /**
   * Whether the owners' room is open; the composer then writes to it. A single chat's one-to-one room is only read, so
   * the composer keeps writing to the chat while it is open.
   */
  function room() { return roomOpen && state.conductorChat === true; }
  /** Whether the room floats over the conversation: the owners' room, or a single chat's one-to-one conversations. */
  function roomShown() { return roomOpen; }
  /** No tab starts a new session; the owner window adds one. */
  function newSession() { return false; }
  /** The composer's placeholder: the room's while it is open, otherwise the chat's own. */
  function hint() { return room() ? t("sessionTabs.placeholderRoom") : undefined; }
  /** The session's number for its assignment mark, or undefined before the host has told it. */
  function label(agentId) {
    return sessions.find(item => item.agentId === agentId)?.number || undefined;
  }
  /** The other numbered sessions a message assigned to this session can be sent to again, in number order. */
  function choices(agentId) {
    return open().filter(session => session.number && session.agentId !== agentId).map(session => ({ agentId: session.agentId, number: session.number, detail: [name(session), session.agentId].join("\n") }));
  }
  /** The session's number, role and ID for the assignment mark's tooltip. */
  function detail(agentId) {
    const session = sessions.find(item => item.agentId === agentId);
    return session ? [name(session), agentId].join("\n") : agentId;
  }
  /** The chat's numbered sessions, for mentions and naming room participants. */
  function list() { return sessions; }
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
      state.historyPageOperation = undefined;
      state.historyPageError = undefined;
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
  return { receive, filter, filterPending, target, room, roomShown, showRoom, list, label, detail, olderRequest, historyReceived, showEvent, newSession, hint, choices, added, bind, renamed };
};
