globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The owners' room of a conductor chat (Human decision 2026-11-10, message e5114790): the posts and direct messages its
// owner sessions (A01, A02 …) exchanged, with the files they claimed and the changes they announced in the project
// room. The Human reads it in the room tab and speaks there only through standing announcements to every owner, pinned at
// the top (Human 2026-11-10, messages 3900075d and 59bae57b). Entries are runtime records shown as plain text; nothing
// here grants an agent authority.
globalThis.AgentFactoryChat.ownerRoom = function (host) {
  "use strict";
  const { t, vscode } = host;
  const panel = document.getElementById("owner-room");
  const POLL_MS = 5000;
  let entries = [], notices = [], error = "", loaded = false, visible = false, timer;

  function sessionName(agentId) {
    const session = (host.sessions?.() || []).find(item => item.agentId === agentId);
    return session?.number || agentId || "";
  }
  // Mentions read as keywords in the room too (Human 2026-11-10, message 7ad508f1): "@A02", "@2", "@전체", and an
  // owner named by its agent id shows its number.
  const MENTION = /(^|\s)@([A-Za-z0-9][A-Za-z0-9._-]{0,63}|전체)(?![0-9A-Za-z가-힣])/gu;
  function mentionText(text) {
    const node = element("div", "owner-room-text");
    let last = 0;
    for (const match of String(text || "").matchAll(MENTION)) {
      const name = match[2], start = match.index + match[1].length;
      const known = (host.sessions?.() || []).find(item => item.agentId === name);
      const number = /^[Aa]?\d{1,3}$/.test(name) ? "A" + String(Number(name.replace(/^[Aa]/, ""))).padStart(2, "0") : undefined;
      if (!known && !number && name !== "전체") continue;
      if (start > last) node.append(document.createTextNode(text.slice(last, start)));
      const chip = element("span", "session-mention", "@" + (known?.number || number || name));
      if (known) chip.title = known.agentId;
      node.append(chip);
      last = start + match[0].length - match[1].length;
    }
    if (last < String(text || "").length) node.append(document.createTextNode(text.slice(last)));
    return node;
  }
  function sender(entry) {
    if (entry.from?.actor === "human") return t("ownerRoom.you");
    if (entry.from?.agentId) return sessionName(entry.from.agentId);
    return t("ownerRoom.runtime");
  }
  function request() { if (visible && !document.hidden) vscode.postMessage({ type: "owners.room.request" }); }
  function poll() {
    clearInterval(timer); timer = undefined;
    if (visible) timer = setInterval(request, POLL_MS);
  }
  /** Shows or hides the room; an open room reads its records now and every few seconds. */
  function show(open) {
    const changed = visible !== open;
    visible = open;
    panel.hidden = !open;
    if (!changed) return;
    if (open) { render(); request(); }
    poll();
  }
  function receive(message) {
    if (message.type !== "owners.room.result") return false;
    entries = Array.isArray(message.entries) ? message.entries : [];
    error = typeof message.error === "string" ? message.error : "";
    loaded = true;
    render();
    return true;
  }
  /** Announces to every owner; the host keeps it and sends it with each message to an owner until it is removed. */
  function announce(text) {
    vscode.postMessage({ type: "owners.notice.add", text });
  }
  // Owners' reservations of their own later starts (Human 2026-11-10, message 9621b2e8), pinned with the announcements;
  // the user may cancel any of them.
  let reservations = [];
  function receiveReservations(list) {
    reservations = Array.isArray(list) ? list.filter(item => item && typeof item.id === "string" && typeof item.owner === "string" && typeof item.dueAt === "string") : [];
    render();
  }
  function reservationRows(bar) {
    for (const item of reservations) {
      const row = element("div", "owner-room-notice owner-room-reservation"); row.dataset.id = item.id;
      const label = element("span", "owner-room-notice-label", t("ownerRoom.reservation"));
      const who = element("strong", "owner-room-reservation-owner", sessionName(item.owner));
      const text = element("span", "owner-room-notice-text", item.note || "");
      const date = new Date(item.dueAt);
      const at = element("time", "owner-room-notice-time", Number.isNaN(date.getTime()) ? "" : date.toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }));
      at.dateTime = item.dueAt;
      const remove = element("button", "owner-room-notice-remove", "×");
      remove.type = "button"; remove.title = t("ownerRoom.reservation.cancel"); remove.setAttribute("aria-label", t("ownerRoom.reservation.cancel") + ": " + sessionName(item.owner) + " " + (item.note || ""));
      remove.addEventListener("click", () => { remove.disabled = true; vscode.postMessage({ type: "owners.reservation.cancel", id: item.id }); });
      // Importance sets how closely the chat watches the time (Human 2026-11-10, message 3c7c9976).
      const importance = element("span", "owner-room-reservation-importance", t("ownerRoom.reservation.importance." + (item.importance || "normal")));
      importance.dataset.importance = item.importance || "normal";
      row.append(label, who, text, importance, at, remove);
      bar.append(row);
    }
  }
  function receiveNotices(list) {
    notices = Array.isArray(list) ? list.filter(item => item && typeof item.id === "string" && typeof item.text === "string") : [];
    render();
  }
  function noticeBar() {
    const bar = element("section", "owner-room-notices");
    bar.setAttribute("aria-label", t("ownerRoom.notices"));
    for (const item of notices) {
      const row = element("div", "owner-room-notice"); row.dataset.id = item.id;
      const label = element("span", "owner-room-notice-label", t("ownerRoom.notice"));
      const text = element("span", "owner-room-notice-text", item.text);
      const at = timeNode("owner-room-notice-time", item.createdAt);
      const remove = element("button", "owner-room-notice-remove", "×");
      remove.type = "button"; remove.title = t("ownerRoom.notice.remove"); remove.setAttribute("aria-label", t("ownerRoom.notice.remove") + ": " + item.text);
      remove.addEventListener("click", () => { remove.disabled = true; vscode.postMessage({ type: "owners.notice.remove", id: item.id }); });
      row.append(label, text, at, remove);
      bar.append(row);
    }
    reservationRows(bar);
    return bar;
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
  /** Claims, releases, changes and conflicts are notices in the middle of the conversation, not anyone's message. */
  function notice(entry) {
    const row = element("div", "owner-room-event");
    row.dataset.kind = entry.kind; row.dataset.id = entry.id;
    const head = element("div", "owner-room-head");
    head.append(element("strong", "", sender(entry)), element("span", "owner-room-kind", t(KIND[entry.kind])));
    row.append(head, mentionText(entry.text || ""));
    if (entry.paths?.length) row.append(element("span", "owner-room-paths", entry.paths.join(", ")));
    row.append(timeNode("owner-room-time", entry.createdAt));
    return row;
  }
  /**
   * A message as in a messenger (Human 2026-11-09, message 9af1b805: "채팅방을 확실하게 채팅방 스럽게"): the Human's on
   * the right, each owner's on the left under its number, consecutive messages of one sender grouped.
   */
  function message(entry, previous) {
    const mine = entry.from?.actor === "human";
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
      if (entry.kind === "room-direct" && entry.to) head.append(element("span", "owner-room-to", "→ " + sessionName(entry.to)));
      if (head.childNodes.length) body.append(head);
    }
    const bubble = element("div", "owner-room-bubble");
    bubble.append(mentionText(entry.text || ""));
    if (entry.paths?.length) bubble.append(element("div", "owner-room-paths", entry.paths.join(", ")));
    body.append(bubble, timeNode("owner-room-time", entry.createdAt));
    row.setAttribute("aria-label", who + (entry.kind === "room-direct" && entry.to ? " → " + sessionName(entry.to) : ""));
    row.append(body);
    return { row, who, to: entry.to || "", kind: entry.kind, createdAt: entry.createdAt };
  }
  function render() {
    if (!visible) return;
    const atBottom = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24;
    // Standing announcements stay pinned above the conversation; the room itself is the owners' own exchange.
    const items = notices.length || reservations.length ? [noticeBar()] : [];
    if (error) items.push(element("p", "owner-room-error", error));
    else if (!loaded) items.push(element("p", "owner-room-empty", t("ownerRoom.loading")));
    else if (!entries.length) items.push(element("p", "owner-room-empty", t("ownerRoom.empty")));
    let previous;
    for (const entry of entries) {
      if (KIND[entry.kind]) { items.push(notice(entry)); previous = undefined; continue; }
      previous = message(entry, previous);
      items.push(previous.row);
    }
    panel.replaceChildren(...items);
    if (atBottom || !panel.dataset.scrolled) { panel.scrollTop = panel.scrollHeight; panel.dataset.scrolled = "1"; }
  }
  document.addEventListener("visibilitychange", () => { if (visible && !document.hidden) request(); });
  return { show, receive, receiveNotices, receiveReservations, announce, render, get open() { return visible; } };
};
