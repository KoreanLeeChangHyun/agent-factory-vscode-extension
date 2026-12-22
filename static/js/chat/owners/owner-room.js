globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// An owner chat's one-to-one conversations with other owners (Human 2026-12-05, message 54b69f92; 사용자님 2026-12-20,
// message 435c57af: owners talk to each other directly): first the list of them, then the chosen one, its own session's
// messages on the right. The owners write them (`messages.py send`), and an `@S003` mention the Human sent from one
// owner's composer is kept in the same conversation. Its own composer button opens and closes the room; the room's back
// button and Escape leave a conversation for the list first. Entries are runtime records shown as plain text; nothing
// here grants an agent authority.
globalThis.AgentFactoryChat.ownerRoom = function (host) {
  "use strict";
  const { t, vscode } = host;
  const panel = document.getElementById("owner-room");
  const title = document.getElementById("owner-room-title"), back = document.getElementById("owner-room-close");
  const POLL_MS = 5000;
  let entries = [], error = "", loaded = false, visible = false, timer;
  // The chat's own session, the chosen other session (none: the list), the list and the chat names.
  const direct = () => host.direct?.() === true;
  let self = "", peer, conversations = [], names = {};
  const directButton = document.getElementById("direct-button");
  directButton?.addEventListener("click", () => host.toggle?.());
  /** Shows the one-to-one button in an owner chat, pressed while its room is open. */
  function syncButton(open) {
    if (!directButton) return;
    directButton.hidden = !direct();
    directButton.setAttribute("aria-pressed", String(Boolean(open) && direct()));
  }
  // The room has its own jump to its latest entry, like the conversation's (Human 2026-11-15, "대화방도 가장 하단으로
  // 내려가는거 있었으면 좋겠음"); it counts entries that arrived below while the reader was up in the room.
  const jump = document.createElement("button");
  jump.type = "button"; jump.className = "jump-to-bottom owner-room-jump"; jump.hidden = true;
  jump.setAttribute("aria-controls", "owner-room");
  const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg"), arrowPath = document.createElementNS(arrow.namespaceURI, "path");
  arrow.setAttribute("viewBox", "0 0 24 24"); arrow.setAttribute("aria-hidden", "true"); arrow.setAttribute("focusable", "false");
  arrowPath.setAttribute("d", "m6 5 6 6 6-6m-12 8 6 6 6-6"); arrow.append(arrowPath); jump.append(arrow);
  panel.after(jump);
  let unseen = 0, seenCount = 0;
  const atEnd = () => panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24;
  function updateJump() {
    const hidden = !visible || atEnd();
    if (hidden) { unseen = 0; seenCount = entries.length; }
    jump.hidden = hidden;
    const name = unseen ? t("ui.new.messages.jump", unseen) : t("ui.jump.to.latest.message");
    jump.dataset.count = unseen ? String(unseen) : ""; jump.title = name; jump.setAttribute("aria-label", name);
  }
  jump.addEventListener("click", () => { panel.scrollTop = panel.scrollHeight; updateJump(); });
  panel.addEventListener("scroll", updateJump, { passive: true });

  function sessionName(agentId) {
    return names[agentId] || agentId || "";
  }
  function chip(label, agentId) {
    const node = element("span", "session-mention", "@" + label);
    if (agentId) node.title = agentId;
    return node;
  }
  /** A mention names its recipient as a chip, unless the text already names it with "@S003". */
  function mentionText(text, to) {
    const node = element("div", "owner-room-text");
    const value = String(text || "");
    if (to && !value.includes("@" + sessionName(to))) node.append(chip(sessionName(to), to), document.createTextNode(" "));
    node.append(document.createTextNode(value));
    return node;
  }
  function sender(entry) {
    if (entry.from?.actor === "human") return t("ownerRoom.you");
    if (entry.from?.agentId === self) return names[self] || self;
    if (entry.from?.agentId) return sessionName(entry.from.agentId);
    return t("ownerRoom.runtime");
  }
  function request() {
    if (!visible || document.hidden || !direct()) return;
    vscode.postMessage({ type: "direct.request", ...(peer ? { with: peer } : {}) });
  }
  function poll() {
    clearInterval(timer); timer = undefined;
    if (visible) timer = setInterval(request, POLL_MS);
  }
  /** Shows or hides the room; an open room reads its records now and every few seconds. */
  function show(open) {
    const changed = visible !== open;
    visible = open;
    panel.hidden = !open;
    updateJump();
    if (!changed) return;
    if (open) { peer = undefined; loaded = false; error = ""; delete panel.dataset.scrolled; }
    if (open) { render(); request(); }
    poll();
  }
  /** Opens the conversation with one owner, or the list again; false when there is nothing to leave. */
  function choose(agentId) {
    if (!direct() || peer === agentId) return false;
    peer = agentId; entries = []; loaded = false; error = ""; delete panel.dataset.scrolled;
    render(); request();
    if (!agentId) panel.querySelector('[role="option"]')?.focus({ preventScroll: true });
    return true;
  }
  function receiveDirect(message) {
    // An answer for a conversation the reader already left is dropped.
    if ((message.with || undefined) !== peer) return true;
    self = typeof message.self === "string" ? message.self : "";
    names = message.names && typeof message.names === "object" ? message.names : {};
    error = typeof message.error === "string" ? message.error : "";
    if (peer) entries = Array.isArray(message.entries) ? message.entries : [];
    else conversations = Array.isArray(message.conversations) ? message.conversations.filter(item => item && typeof item.with === "string") : [];
    loaded = true;
    render();
    return true;
  }
  function receive(message) {
    return message.type === "direct.result" ? receiveDirect(message) : false;
  }
  function time(value) {
    const date = value ? new Date(value) : undefined;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
  }
  const KIND = { claim: "ownerRoom.kind.claim", release: "ownerRoom.kind.release", change: "ownerRoom.kind.change", conflict: "ownerRoom.kind.conflict" };
  const GROUP_MS = 5 * 60 * 1000;
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const timeNode = (className, value) => { const at = element("time", className, time(value)); if (value) at.dateTime = value; return at; };
  /**
   * Claims, releases, changes and conflicts are notices in the middle of the conversation, not anyone's message. Each is
   * one line, "[A02] 찜 · 파일 3개 · 오전 02:11" (Human 2026-11-16, proposal #13-10); its full text and paths show on
   * hover. A change notice keeps its own words, shortened to the line. An overlap of claims names both owners and opens
   * to the runtime's original warning.
   */
  function notice(entry) {
    const conflict = entry.kind === "conflict";
    const row = element(conflict ? "details" : "div", "owner-room-event");
    row.dataset.kind = entry.kind; row.dataset.id = entry.id;
    const line = element(conflict ? "summary" : "div", "owner-room-line");
    const owners = conflict ? [...new Set((entry.sessions || []).map(sessionName))].filter(Boolean) : [sender(entry)];
    line.append(element("strong", "owner-room-owner", "[" + (owners.length ? owners.join(" ↔ ") : sender(entry)) + "]"),
      element("span", "owner-room-kind", t(KIND[entry.kind])));
    const parts = [], count = entry.paths?.length || 0;
    if (count) parts.push(element("span", "owner-room-count", t("ownerRoom.files", count)));
    if (entry.kind === "change" && entry.text) parts.push(element("span", "owner-room-summary", String(entry.text).replace(/\s+/g, " ")));
    parts.push(timeNode("owner-room-time", entry.createdAt));
    for (const part of parts) line.append(element("span", "owner-room-dot", "·"), part);
    row.title = [entry.kind === "release" ? "" : entry.text, ...(entry.paths || [])].filter(Boolean).join("\n");
    row.append(line);
    if (conflict) row.append(mentionText(entry.text || ""));
    return row;
  }
  /**
   * A message as in a messenger (Human 2026-11-09, message 9af1b805: "채팅방을 확실하게 채팅방 스럽게"): the Human's on
   * the right, each owner's on the left under its number, consecutive messages of one sender grouped.
   */
  function message(entry, previous) {
    const mine = Boolean(self) && entry.from?.agentId === self;
    const who = sender(entry);
    const continued = previous && previous.who === who && previous.to === (entry.to || "") && previous.kind === entry.kind
      && Date.parse(entry.createdAt) - Date.parse(previous.createdAt) < GROUP_MS;
    const row = element("div", "owner-room-message");
    row.dataset.side = mine ? "mine" : "theirs"; row.dataset.kind = entry.kind || "room-post"; row.dataset.id = entry.id;
    if (continued) row.dataset.continued = "";
    if (!mine) { const avatar = element("span", "owner-room-avatar", who.slice(0, 3)); avatar.setAttribute("aria-hidden", "true"); row.append(avatar); }
    const body = element("div", "owner-room-body");
    if (!continued) {
      const head = element("div", "owner-room-head");
      if (!mine) head.append(element("strong", "", who));
      if (head.childNodes.length) body.append(head);
    }
    const bubble = element("div", "owner-room-bubble");
    bubble.append(mentionText(entry.text || "", entry.kind === "room-mention" ? entry.to : undefined));
    if (entry.paths?.length) bubble.append(element("div", "owner-room-paths", entry.paths.join(", ")));
    body.append(bubble, timeNode("owner-room-time", entry.createdAt));
    row.setAttribute("aria-label", who + (entry.kind === "room-mention" && entry.to ? " · @" + sessionName(entry.to) : ""));
    row.append(body);
    return { row, who, to: entry.to || "", kind: entry.kind, createdAt: entry.createdAt };
  }
  // Claims, releases and change notices crowd out what the owners say (Human 2026-11-14, message 511cf1a9: "찜, 찜해제,
  // 변경알림이 너무 많아서 정작 중요한 대화는 잘 안보이는"). Each run of them between messages folds into one quiet line
  // with its counts and owners; opening it shows the records. An overlap of claims stays in view on its own.
  const RECORD = new Set(["claim", "release", "change"]);
  const openRecords = new Set();
  function records(run) {
    const key = run[0].id;
    const group = element("details", "owner-room-records"); group.dataset.id = key;
    group.open = openRecords.has(key);
    group.addEventListener("toggle", () => { if (group.open) openRecords.add(key); else openRecords.delete(key); });
    const summary = element("summary", "owner-room-records-summary");
    // Remembered on the click itself: the room refreshes every few seconds and may replace the line before "toggle" fires.
    summary.addEventListener("click", () => { if (group.open) openRecords.delete(key); else openRecords.add(key); });
    const counts = ["claim", "release", "change"].map(kind => [kind, run.filter(entry => entry.kind === kind).length]).filter(([, count]) => count)
      .map(([kind, count]) => t(KIND[kind]) + " " + count);
    const owners = [...new Set(run.map(sender))];
    summary.append(element("span", "owner-room-records-label", t("ownerRoom.records", run.length)),
      element("span", "owner-room-records-detail", [...counts, owners.join(", ")].join(" · ")), timeNode("owner-room-time", run.at(-1).createdAt));
    group.append(summary, ...run.map(notice));
    return group;
  }
  /** The one-to-one conversations as a list (shared list row): the other session, its newest message and when. */
  function directList() {
    const list = element("div", "owner-room-directs");
    list.setAttribute("role", "listbox"); list.setAttribute("aria-label", t("directRoom.title"));
    for (const item of conversations) {
      const name = sessionName(item.with);
      const row = globalThis.AgentFactoryComponents.listRow({ key: item.with, label: name, title: item.lastText || "", meta: time(item.lastAt),
        tip: [name, item.lastText].filter(Boolean).join("\n") });
      row.setAttribute("aria-label", [name, item.lastText, time(item.lastAt)].filter(Boolean).join(" · "));
      row.addEventListener("click", () => choose(item.with));
      list.append(row);
    }
    // Arrow keys, Home and End move between the conversations; Enter or Space opens one.
    list.addEventListener("keydown", event => {
      const rows = [...list.querySelectorAll('[role="option"]')], index = rows.indexOf(document.activeElement);
      const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key];
      if (next === undefined || !rows.length) return;
      event.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, next))].focus();
    });
    return list;
  }
  /** The header names what the room shows; in a conversation its back button returns to the list. */
  function header() {
    if (!title || !back) return;
    const name = peer ? sessionName(peer) : t("directRoom.title");
    title.textContent = name;
    back.textContent = peer ? "← " + t("directRoom.title") : t("ownerRoom.back");
    panel.setAttribute("aria-label", peer ? t("directRoom.title") + " · " + name : name);
  }
  function render() {
    if (!visible) return;
    header();
    if (!peer) {
      const items = [];
      if (error) items.push(element("p", "owner-room-error", error));
      else if (!loaded) items.push(element("p", "owner-room-empty", t("ownerRoom.loading")));
      else if (!conversations.length) items.push(element("p", "owner-room-empty", t("directRoom.empty")));
      else items.push(directList());
      const focused = panel.contains(document.activeElement) ? document.activeElement?.dataset?.key : undefined;
      panel.replaceChildren(...items);
      if (focused) panel.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
      updateJump();
      return;
    }
    const atBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24;
    const items = [];
    if (error) items.push(element("p", "owner-room-error", error));
    else if (!loaded) items.push(element("p", "owner-room-empty", t("ownerRoom.loading")));
    else if (!entries.length) items.push(element("p", "owner-room-empty", t("ownerRoom.empty")));
    let previous, run = [];
    const flush = () => { if (run.length) items.push(records(run)); run = []; };
    for (const entry of entries) {
      if (RECORD.has(entry.kind)) { run.push(entry); continue; }
      flush();
      if (KIND[entry.kind]) { items.push(notice(entry)); previous = undefined; continue; }
      previous = message(entry, previous);
      items.push(previous.row);
    }
    flush();
    panel.replaceChildren(...items);
    if (atBottom || !panel.dataset.scrolled) { panel.scrollTop = panel.scrollHeight; panel.dataset.scrolled = "1"; }
    else if (entries.length > seenCount) unseen = entries.length - seenCount;
    updateJump();
  }
  document.addEventListener("visibilitychange", () => { if (visible && !document.hidden) request(); });
  /** The close button and Escape: an open one-to-one conversation returns to the list first. */
  function goBack() { return Boolean(peer) && choose(undefined); }
  return { show, receive, render, back: goBack, syncButton, button: () => direct() ? directButton : undefined,
    get open() { return visible; } };
};
