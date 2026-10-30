/* Read-only view of the same route/output observations used by chat. */
globalThis.AgentFactoryControlFlow = function (host) {
  "use strict";
  const { container, vscode, t, show } = host;
  const chats = new Map();
  const projection = new Map();
  const graph = globalThis.AgentFactoryConductorFlowGraph({ t, vscode, saved: host.saved, perSession: host.perSession, persistPerSession: host.persistPerSession, pendingLimit: host.pendingLimit, persistPendingLimit: host.persistPendingLimit, persist: host.persist, openDetail: host.openDetail, teamRooms: host.teamRooms, registry: () => registry });
  let entries = [], team, teamError, tasksError, registry, pools, performers, modelAliases = {}, hiddenWorkers = [], workerOrder = [], domainOrder = [], queueEnabled = false, disconnected = false, snapshotPending = false, buffered = [], cursor = 0;
  let selection, visible = false, tracked = [];
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  function receive(message) {
    if (message.type === "work.pending.result") { graph.pendingResult(message); return true; }
    if (message.type === "work.session.label.result") { graph.labelResult(message); return true; }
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
      if (message.domains) registry = message.domains;
      if (Array.isArray(message.hiddenWorkers)) hiddenWorkers = message.hiddenWorkers;
      if (Array.isArray(message.workerOrder)) workerOrder = message.workerOrder;
      if (Array.isArray(message.domainOrder)) domainOrder = message.domainOrder;
      tasksError = message.error;
      if (!message.error) {
        entries = message.entries || [];
        if (message.team?.status === "error") { teamError = message.team.error || t("work.readError"); if (!team) team = message.team; }
        else { team = message.team; teamError = undefined; }
      }
      render(); return false;
    }
    if (message.type === "worker.visibility.result" && Array.isArray(message.hiddenWorkers)) { hiddenWorkers = message.hiddenWorkers; render(); return false; }
    if (message.type === "worker.order.result" && Array.isArray(message.order)) { workerOrder = message.order; render(); return false; }
    if (message.type === "domain.order.result" && Array.isArray(message.order)) { domainOrder = message.order; render(); return false; }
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
      chat.raw = { chatId: incoming.chatId, title: chat.title, sessionRole: incoming.sessionRole, sessionLabels: incoming.sessionLabels, acknowledged: incoming.acknowledged, routes: Object.values(chat.state.messageRoutes),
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
  function render() {
    if (!visible) return;
    const error = tasksError || teamError || (team?.status === "error" ? team.error : "") || (disconnected ? t("conductorFlow.disconnected") : "");
    const model = globalThis.AgentFactoryConductorFlowModel({ chats: [...chats.values()].map(chat => chat.raw), entries, team, registry, pools, performers, modelAliases, hiddenWorkers, workerOrder, domainOrder,
      rows: queueEnabled ? [...projection.values()] : [], disconnected, tasksError: Boolean(tasksError || teamError || team?.status === "error"), tracked });
    host.onModel?.(model);
    const surface = graph.render(model, error);
    // Keep the graph mounted: data updates and detail toggles must not reset its viewport or focus.
    if (surface.parentElement !== container) container.replaceChildren(surface, empty);
    // The work list owns its empty state; keep its status footer at the bottom.
    empty.hidden = Boolean(host.openDetail || model.nodes.length || error);
    if (selection && graph.select(selection)) selection = undefined;
  }
  return { receive, toolbar: graph.toolbar, setShowHidden(value) { graph.setShowHidden(value); }, setVisible(value) {
    if (value && !visible) vscode.postMessage({ type: "requests.request" });
    visible = value; render();
  } };
};
