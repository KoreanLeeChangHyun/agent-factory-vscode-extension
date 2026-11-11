/* A conductor's team room in the work list: posts and the direct messages between its performers. */
globalThis.AgentFactoryTeamRooms = function (host) {
  "use strict";
  const { vscode, t } = host;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  const summaries = new Map(), contents = new Map(), open = new Set(), panels = new Map(), listeners = new Set();
  // Rooms another view keeps in sight (the work tab's owners' rooms); they re-read when their entry count changes.
  const watched = new Set();
  let listError = "";
  const changed = () => { for (const listener of listeners) listener(); };
  function request(room) {
    const current = contents.get(room);
    contents.set(room, { ...current, loading: true });
    vscode.postMessage({ type: "team.room.request", room });
  }
  function receive(message) {
    if (message.type === "team.rooms") {
      listError = message.error || "";
      const previous = new Map(summaries);
      summaries.clear();
      for (const room of message.rooms || []) summaries.set(room.room, room);
      // An open room follows new entries as they are recorded.
      for (const room of new Set([...open, ...watched])) if (summaries.get(room)?.entries !== previous.get(room)?.entries) request(room);
      changed(); return true;
    }
    if (message.type === "team.room.result") {
      contents.set(message.room, { loading: false, error: message.error, members: message.members || [], entries: message.entries || [] });
      paint(message.room);
      if (watched.has(message.room)) changed();
      return true;
    }
    return false;
  }
  function label(room) {
    const summary = summaries.get(room);
    return summary ? t("work.teamRoom.count", summary.entries) : "";
  }
  function button(item) {
    const room = item.agentId;
    if (!room || !summaries.has(room)) return undefined;
    const control = node("button", label(room), "work-row-action work-team-room");
    control.type = "button"; control.dataset.room = room;
    control.setAttribute("aria-expanded", String(open.has(room)));
    control.setAttribute("aria-controls", "work-team-room-" + room);
    control.title = t("work.teamRoom.title");
    control.addEventListener("click", event => {
      event.stopPropagation();
      if (open.has(room)) open.delete(room); else { open.add(room); request(room); }
      changed();
    });
    return control;
  }
  function sender(from) {
    if (from?.agentId) return from.agentId;
    return from?.actor === "runtime" ? t("work.teamRoom.runtime") : t("work.teamRoom.user");
  }
  function time(value) {
    const date = new Date(value || "");
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
  function entryNode(entry) {
    const row = node("li", "", "work-room-entry");
    const meta = node("div", "", "work-room-meta");
    const at = node("time", time(entry.createdAt), "work-room-time"); if (entry.createdAt) at.dateTime = entry.createdAt;
    const from = node("span", sender(entry.from), "work-room-sender");
    if (entry.from?.provider) from.title = entry.from.provider + (entry.from.role ? " · " + entry.from.role : "");
    const target = node("span", entry.kind === "room-direct" ? "→ " + (entry.to || "") : t("work.teamRoom.everyone"), "work-room-target");
    meta.append(at, from, target);
    row.append(meta, node("p", entry.text, "work-room-text"));
    return row;
  }
  function paint(room) {
    const panel = panels.get(room); if (!panel) return;
    const content = contents.get(room) || { loading: true };
    const list = node("ol", "", "work-room-entries");
    panel.replaceChildren();
    if (content.error) panel.append(node("p", content.error, "work-room-status"));
    else if (content.loading && !content.entries) panel.append(node("p", t("work.loading"), "work-room-status"));
    else if (!content.entries?.length) panel.append(node("p", t("work.teamRoom.empty"), "work-room-status"));
    else { for (const entry of content.entries) list.append(entryNode(entry)); panel.append(list); }
    if (listError) panel.append(node("p", listError, "work-room-status"));
  }
  /** Keep each open room right below its conductor row; rooms whose row is gone close. */
  function place(_root, rows) {
    for (const room of [...panels.keys()]) {
      const row = rows.find(row => row.dataset.kind === "conductor" && row._item?.agentId === room);
      if (!open.has(room) || !row) { panels.get(room).remove(); panels.delete(room); if (!row) open.delete(room); }
    }
    for (const room of open) {
      const row = rows.find(row => row.dataset.kind === "conductor" && row._item?.agentId === room);
      if (!row) continue;
      let panel = panels.get(room);
      if (!panel) {
        panel = node("section", "", "work-team-room-panel"); panel.id = "work-team-room-" + room;
        panel.setAttribute("aria-label", t("work.teamRoom.title") + " · " + room);
        panels.set(room, panel); paint(room);
      }
      // Reading order follows the visual order: the room directly after its conductor row.
      if (row.nextElementSibling !== panel) row.after(panel);
      panel.style.order = String(Number(row.style.order) + 1);
    }
  }
  /** Keeps a room's entries current for another view; the first call reads them. */
  function watch(room) { if (!watched.has(room)) { watched.add(room); if (summaries.has(room)) request(room); } }
  return { receive, button, place, watch, summary: room => summaries.get(room), entries: room => contents.get(room)?.entries || [],
    signature: item => label(item.agentId) + (open.has(item.agentId) ? "+" : ""), subscribe(listener) { listeners.add(listener); } };
};
