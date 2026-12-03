/* Read-only view of the same route/output observations used by chat. */
globalThis.AgentFactoryControlFlow = function (host) {
  "use strict";
  const { container, vscode, t, show } = host;
  const chats = new Map();
  const projection = new Map();
  const graph = globalThis.AgentFactoryConductorFlowGraph({ t, vscode, saved: host.saved, sessionCount: host.sessionCount, persistSessionCount: host.persistSessionCount, perSession: host.perSession, persistPerSession: host.persistPerSession, persist: host.persist, openDetail: host.openDetail, teamRooms: host.teamRooms });
  let entries = [], helperNumbers = {}, ownerContext = {}, team, teamError, tasksError, pools, performers, modelAliases = {}, hiddenWorkers = [], workerOrder = [], queueEnabled = false, disconnected = false, snapshotPending = false, buffered = [], cursor = 0;
  let selection, visible = false, tracked = [];
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  function receive(message) {
    if (message.type === "work.session.label.result") { graph.labelResult(message); return true; }
    if (message.type === "control.flow.owners") { graph.setOwners?.(message.chats); return true; }
    if (message.type === "control.center.project") {
      graph.restoreCollapsed(message.flowCollapsed);
      return false;
    }
    if (message.type === "requests.state") {
      // The same open-request records the chats show; the graph itself carries them (no separate list).
      tracked = Array.isArray(message.requests) ? message.requests : [];
      render(); return true;
    }
    if (message.type === "project.tasks") {
      if (message.modelAliases) modelAliases = message.modelAliases;
      if (Array.isArray(message.hiddenWorkers)) hiddenWorkers = message.hiddenWorkers;
      if (Array.isArray(message.workerOrder)) workerOrder = message.workerOrder;
      tasksError = message.error;
      if (!message.error) {
        entries = message.entries || [];
        if (message.helperNumbers && typeof message.helperNumbers === "object") helperNumbers = message.helperNumbers;
        if (message.ownerContext && typeof message.ownerContext === "object") ownerContext = message.ownerContext;
        if (message.team?.status === "error") { teamError = message.team.error || t("work.readError"); if (!team) team = message.team; }
        else { team = message.team; teamError = undefined; }
      }
      render(); return false;
    }
    if (message.type === "worker.visibility.result" && Array.isArray(message.hiddenWorkers)) { hiddenWorkers = message.hiddenWorkers; render(); return false; }
    if (message.type === "worker.order.result" && Array.isArray(message.order)) { workerOrder = message.order; render(); return false; }
    if (message.type === "conductor.state") {
      if (message.enabled && !queueEnabled) snapshotPending = true;
      queueEnabled = message.enabled;
      disconnected = message.role === "disconnected" || message.role === "starting";
      if (!queueEnabled) { projection.clear(); buffered = []; cursor = 0; snapshotPending = false; }
      render(); return false;
    }
    if (message.type === "conductor.snapshot") {
      if ((message.snapshot?.cursor || 0) >= cursor) { pools = message.snapshot?.rolePools || pools; performers = message.snapshot?.performers || performers; }
      cursor = message.snapshot?.cursor || 0;
      const later = [...buffered, ...projection.values()].filter(row => row.id > cursor);
      projection.clear();
      for (const row of message.snapshot?.state || []) accept(row);
      snapshotPending = false;
      for (const row of later) { accept(row); cursor = Math.max(cursor, row.id || 0); }
      buffered = []; render(); return false;
    }
    if (message.type === "conductor.feed") {
      if (snapshotPending) buffered.push(...message.entries.filter(row => row.kind === "state"));
      else for (const row of message.entries) if (row.kind === "state" && row.id > cursor) accept(row);
      if (!snapshotPending) cursor = Math.max(cursor, message.cursor || 0);
      render(); return false;
    }
    if (message.type === "control.flow.selection") {
      selection = { chatId: message.chatId, messageId: message.messageId };
      show(); render(); return true;
    }
    if (message.type !== "control.flow.snapshot" || !Array.isArray(message.chats)) return false;
    if (message.sessionDisplay) { graph.setSessionDisplay(message.sessionDisplay); host.onSessionDisplay?.(message.sessionDisplay); }
    const current = new Set(message.chats.map(chat => chat.chatId));
    for (const id of chats.keys()) if (!current.has(id)) chats.delete(id);
    for (const incoming of message.chats) {
      let chat = chats.get(incoming.chatId);
      if (!chat) {
        const state = { timeline: [], messageRoutes: {} };
        const presenter = globalThis.AgentFactoryChat.outputPresenter({ state, t });
        chat = { state, presenter }; chats.set(incoming.chatId, chat);
      }
      chat.title = incoming.title;
      for (const id of Object.keys(incoming.dismissed || {})) delete chat.state.messageRoutes[id];
      for (const route of incoming.routes || []) chat.presenter.receiveRoute(route.restored && ["waiting", "running"].includes(route.status)
        ? { ...route, status: "unknown" } : route);
      for (const output of incoming.outputs || []) {
        // A settled run carries its runtime end state; only runs nobody observes any more are unknown.
        const stale = output.restored && (output.runs.some(run => !run.final && !run.settled) || output.synthesis?.status === "pending");
        chat.presenter.receive(stale ? { ...output, runs: output.runs.map(run => run.final || run.settled ? run : { ...run, status: "unknown" }),
          synthesis: undefined, editor: { ...output.editor, status: "unknown" } } : output);
      }
      // Reuse the presenter's version, conflict and restored-observation guards for the topology too.
      chat.raw = { chatId: incoming.chatId, title: chat.title, sessionRole: incoming.sessionRole, sessionLabels: incoming.sessionLabels, sessionNumbers: incoming.sessionNumbers, closedSessions: incoming.closedSessions, acknowledged: incoming.acknowledged, routes: Object.values(chat.state.messageRoutes),
        outputs: chat.state.timeline.filter(item => item.presentation).map(item => item.presentation) };
    }
    render(); return true;
  }
  function accept(row) {
    const old = projection.get(row.key);
    if (!old || old.version < row.version) {
      projection.set(row.key, row);
      if (row.key === "role-pools") pools = row.payload;
      if (row.key === "performers") performers = row.payload;
    }
  }
  const empty = node("p", t("messageFlow.empty"));
  const queueBar = node("div", undefined, "status-bar work-queue-bar");
  queueBar.setAttribute("aria-label", t("ui.queued.messages"));
  queueBar.setAttribute("role", "status");
  // The bottom bar holds a query from the moment it is sent until an owner takes it; the owner's rows above take over
  // from there (Human 2026-11-14, message 004468db: "엔터 치자 마자 저기 들어가 있다가 위로 올라가는 모션").
  const holding = ["waiting", "running", "not-started"];
  let queued = new Map();
  function unassigned(model) {
    const taken = new Map(model.edges.filter(edge => ["assigned", "accepted"].includes(edge.label)).map(edge => [edge.from, edge.to]));
    return { taken, waiting: model.nodes.filter(item => item.kind === "request" && item.sourceMessage !== false && !item.runId && !taken.has(item.id) && holding.includes(item.status)) };
  }
  // The bar keeps its count and each waiting query's entry between paints and moves only what changed, so a repaint with
  // the same queue touches nothing: no restarted arrival, and focus and hover stay on their entry.
  const queueCount = node("span", "", "work-queue-count");
  function renderQueue(model) {
    const { taken, waiting } = unassigned(model);
    const before = queued, label = t("queue.count", waiting.length);
    if (queueCount.textContent !== label) queueCount.textContent = label;
    queued = new Map();
    const items = waiting.map(item => {
      const link = Boolean(item.chatId && item.messageId), kept = before.get(item.id);
      if (kept && kept._title === item.title && kept._link === link) { queued.set(item.id, kept); return kept; }
      // A query waiting for the distributor is cancelled from its own place in this bar; the owners above do not move
      // (Human 2026-11-17, message 2087d6c3: a separate "분배 대기" box above the owners shifted the whole screen).
      const entry = node("span", undefined, "work-queue-question");
      const title = node(link ? "button" : "span", item.title, "work-queue-title");
      entry.title = item.title; entry._title = item.title; entry._link = link; entry.append(title);
      if (link) {
        title.type = "button";
        title.addEventListener("click", () => vscode.postMessage({ type: "requests.reveal", chatId: item.chatId, messageId: item.messageId }));
        const cancel = node("button", "×", "work-queue-cancel"); cancel.type = "button";
        cancel.title = t("work.query.cancel", item.title.slice(0, 60)); cancel.setAttribute("aria-label", cancel.title);
        cancel.addEventListener("click", () => { cancel.disabled = true; vscode.postMessage({ type: "work.query.cancel", chatId: item.chatId, messageId: item.messageId }); });
        entry.append(cancel);
      }
      // An entry kept across paints arrives once; the mark goes when its arrival ends, so moving it later does not replay it.
      if (!before.has(item.id)) { entry.dataset.arrived = ""; entry.addEventListener("animationend", event => { if (event.animationName === "work-queue-arrive") delete entry.dataset.arrived; }); }
      queued.set(item.id, entry);
      return entry;
    });
    const children = [queueCount, ...items];
    for (const child of [...queueBar.childNodes]) if (!children.includes(child)) child.remove();
    let following = null;
    for (const el of children.reverse()) { if (el.parentNode !== queueBar || el.nextSibling !== following) queueBar.insertBefore(el, following); following = el; }
    // Queries an owner took since the last paint: that owner's area shows it was assigned (Human 2026-11-15, message
    // e27d540e: "위로 올라가는 애니메이션은 필요없고 해당 담당자에게 명확하게 배정됐다는 애니메이션").
    return [...before.keys()].filter(id => !queued.has(id) && taken.has(id)).map(id => ({ id, owner: taken.get(id) }));
  }
  function rowOf(id, owner) {
    let query, header;
    for (const el of container.querySelectorAll("[data-tree-key]")) {
      let parts; try { parts = JSON.parse(el.dataset.treeKey); } catch { continue; }
      if (parts[parts.length - 1] === id && el.getClientRects().length) query = el;
      if (parts[0] === "session" && parts[1] === owner) header = el;
    }
    return { query, header: header?.getClientRects().length ? header : undefined };
  }
  const motionScale = () => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--af-motion-scale")) || 1;
  /** The query line an owner just took is tinted faintly and fades; nothing else moves (Human 2026-11-17, message 232644fa).
   *  A line that is not on screen (folded away) is not marked. Reduced motion keeps the tint still until it is removed. */
  function markAssigned(moves) {
    for (const move of moves) {
      const { query } = rowOf(move.id, move.owner);
      if (!query) continue;
      delete query.dataset.landed; void query.offsetWidth; query.dataset.landed = "";
      clearTimeout(query._landedTimer);
      query._landedTimer = setTimeout(() => { delete query.dataset.landed; }, 1000 * motionScale());
    }
  }
  function render() {
    if (!visible) return;
    const error = tasksError || teamError || (team?.status === "error" ? team.error : "") || (disconnected ? t("conductorFlow.disconnected") : "");
    const model = globalThis.AgentFactoryConductorFlowModel({ chats: [...chats.values()].map(chat => chat.raw), entries, helperNumbers, ownerContext, team, pools, performers, modelAliases, hiddenWorkers, workerOrder,
      rows: queueEnabled ? [...projection.values()] : [], disconnected, tasksError: Boolean(tasksError || teamError || team?.status === "error"), tracked });
    host.onModel?.(model);
    const moves = renderQueue(model);
    const surface = graph.render(model, error);
    // Keep the graph mounted: data updates and detail toggles must not reset its viewport or focus.
    if (surface.parentElement !== container) container.replaceChildren(surface, empty, queueBar);
    // The work list owns its empty state; keep its status footer at the bottom.
    const quiet = Boolean(host.openDetail || model.nodes.length || error);
    if (empty.hidden !== quiet) empty.hidden = quiet;
    if (selection && graph.select(selection)) selection = undefined;
    markAssigned(moves);
  }
  return { receive, toolbar: graph.toolbar, setShowHidden(value) { graph.setShowHidden(value); }, setVisible(value) {
    if (value && !visible) vscode.postMessage({ type: "requests.request" });
    // Every data message paints on its own; showing the tab again (or hiding it) is the only reason to paint here. The
    // control center calls this after each project.tasks message, which had already painted (measured 2026-11-15: two
    // full repaints per message).
    const shown = value !== visible;
    visible = value; if (shown) render();
  } };
};
