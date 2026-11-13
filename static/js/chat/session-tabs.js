globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Session tabs of a conductor chat (Human 2026-11-08, proposal "지휘자 세션 탭"): [전체] shows every session and lets the
// router choose; a numbered session tab (A01 · role) shows only that session's conversation and sends to it directly.
// The tabs only change what this chat shows and where its next message goes; every record stays in the timeline.
globalThis.AgentFactoryChat.sessionTabs = function (host) {
  "use strict";
  const { state, t, persist, scheduleTimelineRender } = host;
  const changed = () => host.onChange?.();
  const nav = document.getElementById("session-tabs");
  let sessions = [];
  const valid = item => item && typeof item.agentId === "string" && item.agentId && (item.number === undefined || typeof item.number === "string") && (item.role === undefined || typeof item.role === "string")
    && (item.model === undefined || typeof item.model === "string") && (item.closed === undefined || item.closed === true);
  // A closed owner session leaves the tabs (Human 2026-11-10, message 79079e3b); its records still name it by number.
  const open = () => sessions.filter(session => !session.closed && session.visible !== false);
  // Every numbered session but the chat's own primary one can be closed.
  const closable = agentId => Boolean(agentId) && agentId !== state.agentId && open().some(session => session.agentId === agentId);
  function close(agentId) { if (closable(agentId)) host.vscode?.postMessage({ type: "session.close", agentId }); }
  const name = session => [session.number, session.role].filter(Boolean).join(" · ") || session.agentId;
  // The "+" tab hires a new conductor session (Human 2026-11-09, message 4dc051d4): its first message starts a new session
  // without routing, and the tab becomes that session's numbered tab once the host routes the message.
  const NEW = "+new";
  // The owners' room tab (Human decision 2026-11-10, message e5114790): what the chat's owners told each other, the files
  // they claimed and the changes they announced. A message sent from it is posted to every owner.
  const ROOM = "+room";
  function selected() {
    return state.sessionTab === NEW || (state.sessionTab === ROOM && sessions.length) || sessions.some(session => !session.closed && session.agentId === state.sessionTab) ? state.sessionTab : "";
  }
  let reservations = [];
  function receiveReservations(list) {
    reservations = Array.isArray(list) ? list.filter(item => item && typeof item.owner === "string" && typeof item.dueAt === "string") : [];
    render();
  }
  function receive(list) {
    sessions = Array.isArray(list) ? list.filter(valid) : [];
    render(); scheduleTimelineRender(); changed();
  }
  function choose(agentId) {
    if (state.sessionTab === agentId) return;
    state.sessionTab = agentId; persist(false); render(); scheduleTimelineRender(); changed();
  }
  function render() {
    const current = selected(), focused = nav.contains(document.activeElement) ? document.activeElement.dataset.sessionTab : undefined;
    nav.hidden = !sessions.length;
    nav.setAttribute("aria-label", t("sessionTabs.label"));
    const entries = [["", t("sessionTabs.all"), t("sessionTabs.all")], ...open().map(session => [session.agentId, session.number || name(session), name(session)]),
      [NEW, current === NEW ? "+ " + t("sessionTabs.new") : "+", t("sessionTabs.new")],
      // The owners' room sits at the far right, apart from the sessions (Human 2026-11-10, message 513ea76f).
      [ROOM, t("sessionTabs.room"), t("sessionTabs.roomTitle")]];
    const signature = JSON.stringify([entries, current, state.agentId, sessions.filter(session => session.mentioned).map(session => session.agentId), reservations, sessions.map(session => [session.agentId, session.closed, session.visible])]);
    if (nav._signature === signature) return;
    nav._signature = signature;
    nav.replaceChildren(...entries.map(([agentId, label, title]) => {
      const tab = document.createElement("button");
      tab.type = "button"; tab.className = "session-tab"; tab.dataset.sessionTab = agentId;
      tab.setAttribute("role", "tab"); tab.setAttribute("aria-selected", String(agentId === current)); tab.tabIndex = agentId === current ? 0 : -1;
      const number = document.createElement("span"); number.className = "session-tab-number"; number.textContent = label; tab.append(number);
      // An owner another owner named, held back by a limit, is marked until it runs again (Human 2026-11-10, message 7ad508f1).
      const mentioned = sessions.find(session => session.agentId === agentId)?.mentioned === true;
      // An owner holding its own reservation shows a small clock (Human 2026-11-10, message 9621b2e8).
      const reserved = agentId ? reservations.filter(item => item.owner === agentId) : [];
      if (reserved.length) { const clock = document.createElement("span"); clock.className = "session-tab-reserved"; clock.setAttribute("aria-hidden", "true"); tab.append(clock); }
      if (mentioned) { const dot = document.createElement("span"); dot.className = "session-tab-mention"; dot.setAttribute("aria-hidden", "true"); tab.append(dot); }
      // Tabs show the number only; the role stays in the tooltip (Human 2026-11-08, message 4190dcf1).
      tab.title = agentId && agentId !== NEW && agentId !== ROOM ? title + "\n" + agentId : title;
      if (mentioned) tab.title += "\n" + t("sessionTabs.mentioned");
      for (const item of reserved) tab.title += "\n" + t("sessionTabs.reserved", new Date(item.dueAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), item.note)
        + " · " + t("ownerRoom.reservation.importance." + (item.importance || "normal"));
      if (agentId === ROOM) tab.classList.add("session-tab-room");
      if (agentId === NEW) { tab.classList.add("session-tab-new"); tab.setAttribute("aria-label", t("sessionTabs.new")); }
      tab.addEventListener("click", () => choose(agentId));
      if (!closable(agentId)) return tab;
      // The close control sits beside its tab, never inside it; Delete on a focused tab does the same.
      const item = document.createElement("span"); item.className = "session-tab-item"; item.setAttribute("role", "presentation");
      const closer = document.createElement("button");
      closer.type = "button"; closer.className = "session-tab-close"; closer.tabIndex = -1; closer.textContent = "×";
      closer.title = t("sessionTabs.close", label); closer.setAttribute("aria-label", t("sessionTabs.close", label));
      closer.addEventListener("click", event => { event.stopPropagation(); close(agentId); });
      item.append(tab, closer);
      return item;
    }));
    const hidden = sessions.filter(session => !session.closed && session.visible === false);
    const closed = sessions.filter(session => session.closed);
    function picker(items, key, archived) {
      if (!items.length) return;
      const select = document.createElement("select"); select.className = "session-tab-picker";
      select.dataset.sessionPicker = archived ? "closed" : "more";
      select.setAttribute("aria-label", t(key));
      const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = t(key) + " (" + items.length + ")"; select.append(placeholder);
      for (const session of items) {
        const option = document.createElement("option"); option.value = session.agentId; option.textContent = name(session); select.append(option);
        if (!archived && current === session.agentId) select.value = session.agentId;
        if (archived) { const reopen = document.createElement("option"); reopen.value = "+reopen:" + session.agentId; reopen.textContent = name(session) + " · " + t("work.closedSessions.reopen"); select.append(reopen); }
      }
      select.addEventListener("change", () => {
        const value = select.value; if (!value) return;
        if (value.startsWith("+reopen:")) host.vscode?.postMessage({ type: "session.reopen", agentId: value.slice(8) });
        else if (archived) host.vscode?.postMessage({ type: "agent.open", agentId: value });
        else choose(value);
        if (archived) select.value = "";
      });
      nav.append(select);
    }
    picker(hidden, "sessionTabs.more", false); picker(closed, "work.closedSessions", true);
    if (focused !== undefined) nav.querySelector(`[data-session-tab="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }
  // No model box in the tab bar: an owner's model is the 담당자 row of the composer's model menu (Human 2026-11-09,
  // message 437aefb0).
  nav.addEventListener("keydown", event => {
    const tabs = [...nav.querySelectorAll(".session-tab")], index = tabs.indexOf(document.activeElement);
    if (index < 0) return;
    if (event.key === "Delete") { event.preventDefault(); close(document.activeElement.dataset.sessionTab); return; }
    const next = event.key === "ArrowRight" ? tabs[(index + 1) % tabs.length] : event.key === "ArrowLeft" ? tabs[(index - 1 + tabs.length) % tabs.length]
      : event.key === "Home" ? tabs[0] : event.key === "End" ? tabs.at(-1) : undefined;
    if (!next) return;
    event.preventDefault(); next.focus(); choose(next.dataset.sessionTab);
  });
  /** The events of the selected session: a message by its routed session, an answer by its run, anything else follows its message. */
  function filter(events) { return filterFor(events, selected()); }
  function filterFor(events, current) {
    if (!current) return events;
    // The owners' room shows its own view instead of a conversation.
    if (current === ROOM) return [];
    // A new session has no conversation yet; only the message that starts it shows.
    if (current === NEW) return events.filter(event => event.id === state.sessionTabStart);
    const runs = new Map(), messages = new Map();
    for (const event of state.timeline) for (const run of event.presentation?.runs || []) {
      if (!run.agentId) continue;
      if (run.runId) runs.set(run.runId, run.agentId);
      for (const id of run.messageIds || []) if (!messages.has(id)) messages.set(id, run.agentId);
    }
    let thread;
    return events.filter(event => {
      if (event.type === "user") {
        // A message restored from history names its session; a live one is known by its route or its answer's run.
        thread = event.agentId || state.messageRoutes?.[event.id]?.agentId || messages.get(event.id) || (event.submission?.runId && runs.get(event.submission.runId)) || thread;
        return thread === current;
      }
      if (event.agentId && (event.type === "assistant" || event.type === "interview")) return event.agentId === current;
      const owners = (event.presentation?.runs || []).map(run => run.agentId).filter(Boolean);
      if (owners.length) return owners.includes(current);
      const owner = event.runId && runs.get(event.runId);
      return (owner || thread) === current;
    });
  }
  /**
   * The older-history request for the selected session tab: that session's own pages, its newest page first. Undefined
   * on [전체] (the chat-wide pages apply); null once the session has no older page.
   */
  function olderRequest() {
    const current = selected();
    if (!current) return undefined;
    if (current === NEW || current === ROOM) return null;
    const cursor = state.sessionHistory?.[current];
    return cursor === null ? null : { session: current, ...(cursor ? { before: cursor } : {}) };
  }
  /** Records where a session's history continues; null when it has no older page. */
  function historyReceived(session, nextBefore) {
    state.sessionHistory = { ...(state.sessionHistory || {}), [session]: typeof nextBefore === "string" && nextBefore ? nextBefore : null };
  }
  /**
   * Shows the event in its own session's tab, even from [전체] (Human 2026-11-09, message fbb0f353: a query belongs to one
   * session, so that tab is where it lives). An event no session tab holds stays in a tab that shows it, else [전체].
   * Returns whether the tab changed.
   */
  function showEvent(event, events) {
    if (!event) return false;
    const owner = open().find(session => filterFor(events, session.agentId).includes(event));
    const next = owner ? owner.agentId : filter(events).includes(event) ? selected() : "";
    if (next === selected()) return false;
    choose(next);
    return true;
  }
  /** The session a message sent now goes to, or undefined when the router chooses or a new session starts. */
  function target() { return selected() && selected() !== NEW && selected() !== ROOM ? selected() : undefined; }
  /** Whether the owners' room tab is open. */
  function room() { return selected() === ROOM; }
  /** Whether a message sent now starts a new session. */
  function newSession() { return selected() === NEW; }
  /** The message that starts the new session; its route names the session, whose tab then replaces the "+" tab. */
  function sent(messageId) { if (selected() === NEW) { state.sessionTabStart = messageId; persist(false); scheduleTimelineRender(); } }
  function routeReceived(route) {
    if (selected() !== NEW || !route?.agentId || route.messageId !== state.sessionTabStart) return;
    state.sessionTabStart = undefined; state.sessionTab = route.agentId; persist(false); render(); scheduleTimelineRender(); changed();
  }
  /** The composer's placeholder for the selected tab: where the next message goes, or undefined on [전체]. */
  function hint() {
    const current = selected();
    return current === NEW ? t("sessionTabs.placeholderNew") : current === ROOM ? t("sessionTabs.placeholderRoom")
      : current ? t("sessionTabs.placeholder", label(current) || current) : undefined;
  }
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
  /** The chat's numbered sessions, for naming room participants. */
  function list() { return sessions; }
  return { receive, receiveReservations, render, filter, target, room, list, label, detail, olderRequest, historyReceived, showEvent, newSession, sent, routeReceived, hint, choices, choose };
};
