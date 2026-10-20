/* Read-only view of the same route/output observations used by chat. */
globalThis.AgentFactoryControlFlow = function (host) {
  "use strict";
  const { container, vscode, t, show } = host;
  const chats = new Map();
  const projection = new Map();
  const graph = globalThis.AgentFactoryConductorFlowGraph({ t, vscode, saved: host.saved, persist: host.persist });
  let entries = [], team, tasksError, queueEnabled = false, disconnected = false, snapshotPending = false, buffered = [], cursor = 0;
  let selection, visible = false, tracked = [];
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  function receive(message) {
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
      tasksError = message.error;
      if (!message.error) { entries = message.entries || []; team = message.team; }
      render(); return false;
    }
    if (message.type === "conductor.state") {
      if (message.enabled && !queueEnabled) snapshotPending = true;
      queueEnabled = message.enabled;
      disconnected = message.role === "disconnected" || message.role === "starting";
      if (!queueEnabled) { projection.clear(); buffered = []; cursor = 0; snapshotPending = false; }
      render(); return false;
    }
    if (message.type === "conductor.snapshot") {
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
      for (const route of incoming.routes || []) chat.presenter.receiveRoute(route.restored && ["waiting", "running"].includes(route.status)
        ? { ...route, status: "unknown" } : route);
      for (const output of incoming.outputs || []) {
        // A settled run carries its runtime end state; only runs nobody observes any more are unknown.
        const stale = output.restored && (output.runs.some(run => !run.final && !run.settled) || output.synthesis?.status === "pending");
        chat.presenter.receive(stale ? { ...output, runs: output.runs.map(run => run.final || run.settled ? run : { ...run, status: "unknown" }),
          synthesis: undefined, editor: { ...output.editor, status: "unknown" } } : output);
      }
      // Reuse the presenter's version, conflict and restored-observation guards for the topology too.
      chat.raw = { chatId: incoming.chatId, title: chat.title, routes: Object.values(chat.state.messageRoutes),
        outputs: chat.state.timeline.filter(item => item.presentation).map(item => item.presentation) };
    }
    render(); return true;
  }
  function accept(row) {
    const old = projection.get(row.key);
    if (!old || old.version < row.version) projection.set(row.key, row);
  }
  const empty = node("p", t("messageFlow.empty"));
  function render() {
    if (!visible) return;
    const error = tasksError || (team?.status === "error" ? team.error : "") || (disconnected ? t("conductorFlow.disconnected") : "");
    const model = globalThis.AgentFactoryConductorFlowModel({ chats: [...chats.values()].map(chat => chat.raw), entries, team,
      rows: queueEnabled ? [...projection.values()] : [], disconnected, tasksError: Boolean(tasksError || team?.status === "error"), tracked });
    const surface = graph.render(model, error);
    // Keep the graph mounted: data updates and detail toggles must not reset its viewport or focus.
    if (surface.parentElement !== container) container.replaceChildren(surface, empty);
    empty.hidden = Boolean(model.nodes.length || error);
    if (selection && graph.select(selection)) selection = undefined;
  }
  return { receive, toolbar: graph.toolbar, setVisible(value) {
    if (value && !visible) vscode.postMessage({ type: "requests.request" });
    visible = value; render();
  } };
};
