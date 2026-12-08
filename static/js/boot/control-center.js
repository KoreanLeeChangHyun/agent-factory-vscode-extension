(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = { centerSelection: saved.centerSelection, centerFilter: saved.centerFilter, centerView: "domains", centerViewVersion: 3, centerCollapsed: saved.centerCollapsed || {}, centerDetailOpen: saved.centerDetailOpen !== false, centerListWidth: Number.isFinite(saved.centerListWidth) ? saved.centerListWidth : undefined, domainDetailWidth: Number.isFinite(saved.domainDetailWidth) ? saved.domainDetailWidth : undefined, centerScope: ["active", "all"].includes(saved.centerScope) ? saved.centerScope : undefined, centerCommandLog: Array.isArray(saved.centerCommandLog) ? saved.centerCommandLog : [], projectRoot: typeof saved.projectRoot === "string" ? saved.projectRoot : undefined, workerOrder: Array.isArray(saved.workerOrder) ? saved.workerOrder : undefined, projectTasks: [], timeline: [] };
  const language = globalThis.AgentFactoryI18n.locale("auto", document.documentElement.dataset.hostLanguage);
  const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, language, ...args);
  let notes, workDetail;
  globalThis.AgentFactoryPerfMonitor?.(message => vscode.postMessage(message), () => "control:" + controlView);
  // Each editor tab shows one screen. Tabs saved before separate editors keep the section they showed.
  // The logs are a tab of the dashboard; a tab saved as the former logs screen opens the dashboard on that tab.
  const VIEWS = ["home", "performers", "dashboard", "flow", "docs", "notes", "connections"];
  const initialView = document.body.dataset.controlView;
  let controlView = saved.controlView === "usage" ? "dashboard" : [...VIEWS, "logs"].includes(saved.controlView) ? saved.controlView : [...VIEWS, "logs"].includes(initialView) ? initialView
    : saved.flowsVisible === true ? "flow" : saved.usageVisible === true || saved.logsVisible === true ? "dashboard" : "home";
  const initialLogs = controlView === "logs" || saved.logsVisible === true;
  if (controlView === "performers") controlView = "flow";
  if (controlView === "logs") controlView = "dashboard";
  let notesVisible = controlView === "notes";
  let flowsVisible = controlView === "flow", dashboardVisible = controlView === "dashboard", docsVisible = controlView === "docs";
  let docsState = saved.docs, dashboardState = saved.dashboard;
  let logs, logTools, logsShown = false;
  let logQuery = saved.logQuery;
  let flowCollapsed = Array.isArray(saved.flowCollapsed) ? saved.flowCollapsed : [];
  let flowPerSession = Number.isSafeInteger(saved.flowPerSession) && saved.flowPerSession > 0 ? saved.flowPerSession : 5;
  let flowSessionCount = Number.isSafeInteger(saved.flowSessionCount) && saved.flowSessionCount > 0 ? saved.flowSessionCount : 5;
  // Typing in a note asks for persistSoon: one write once input pauses, at most every two seconds while it continues.
  // Any immediate persist and a hidden or closing tab write the pending state at once, so an unsaved draft survives.
  let persistTimer = 0, persistFirst = 0;
  function persistSoon() {
    const now = performance.now();
    if (!persistTimer) persistFirst = now;
    clearTimeout(persistTimer);
    persistTimer = setTimeout(persist, Math.max(0, Math.min(400, persistFirst + 2000 - now)));
  }
  const flushPersist = () => { if (persistTimer) persist(); };
  window.addEventListener("pagehide", flushPersist);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushPersist(); });
  const persist = () => { clearTimeout(persistTimer); persistTimer = 0; vscode.setState({ controlView, work: workDetail?.state() || saved.work, flowCollapsed, flowPerSession, flowSessionCount, dashboard: dashboardState, notesVisible, notesScope: notes?.selectedNotesScope ?? saved.notesScope, notesExplorerHidden: notes?.explorerHidden ?? saved.notesExplorerHidden, notesExplorerWidth: notes?.explorerWidth ?? saved.notesExplorerWidth, noteDraft: notes ? ((notes.noteDirty || notes.noteSending) ? notes.noteDraft : null) : saved.noteDraft, logsVisible: logsShown, logQuery, docs: docsState, centerViewVersion: 3, centerSelection: state.centerSelection, centerFilter: state.centerFilter, centerView: state.centerView, centerCollapsed: state.centerCollapsed, centerDetailOpen: state.centerDetailOpen, centerCommandLog: state.centerCommandLog, projectRoot: state.projectRoot, workerOrder: state.workerOrder, domainOrder: state.domainOrder, centerListWidth: state.centerListWidth, domainDetailWidth: state.domainDetailWidth, centerScope: state.centerScope }); };
  document.documentElement.lang = language;
  globalThis.AgentFactoryI18n.apply(document, language);
  notes = globalThis.AgentFactoryChat.notes({ saved, persist, persistSoon, vscode, t });
  globalThis.AgentFactoryChat.hostDialog({ vscode });
  function hideNotes() {
    if (notesVisible) notes.setNotesOpen(false);
    notesVisible = false;
  }
  function showNotes(draft, chatTitle) {
    if (controlView !== "notes") { vscode.postMessage({ type: "control.view.open", view: "notes" }); return; }
    const alreadyVisible = notesVisible;
    const accepted = draft ? notes.acceptDraft(draft) : false;
    notesVisible = true;
    showView();
    if (!alreadyVisible || accepted) notes.setNotesOpen(true);
    if ((!alreadyVisible || accepted) && !notes.notesPanel.contains(document.activeElement)) {
      document.getElementById(notes.noteDraft ? "notes-body" : "notes-search").focus();
    }
    if (draft && accepted) vscode.postMessage({ type: "notes.draft.accepted", id: draft.id, scope: draft.scope });
    else if (draft) document.getElementById("notes-status").textContent = t("notes.draft.busy");
    if (chatTitle) document.getElementById("notes-insert").title = t("notes.insert.into", chatTitle);
    persist();
  }
  const home = globalThis.AgentFactoryControlHome({ container: document.getElementById("control-launcher"), vscode, t, projectRoot: state.projectRoot });
  const documentVscode = { postMessage: message => {
    if (message.type === "team.run.open" && message.document === "result" && !message.raw) { workDetail.openReport(message); return; }
    vscode.postMessage(message);
  } };
  const workVscode = { postMessage: message => {
    if (workDetail && navigateRecord(message)) return;
    documentVscode.postMessage(message);
  } };
  const center = globalThis.AgentFactoryChat.maestro({ state, t, vscode: workVscode, persist, language, inline: true,
    onClose() { workDetail?.close(); }, onNavigate(item) { workDetail?.select(item, true, "controls"); } });
  const rolePools = globalThis.AgentFactoryRolePools?.({ container: document.getElementById("role-pools"), vscode: workVscode, language, contextual: true });
  const performers = globalThis.AgentFactoryPerformers?.({ container: document.getElementById("performers"), vscode: workVscode, language, contextual: true });
  const workspace = document.getElementById("maestro-workspace");
  const dashboardSection = document.getElementById("control-dashboard");
  const dashboard = globalThis.AgentFactoryControlDashboard({ container: dashboardSection, vscode, t, language, saved: dashboardState,
    persist(value) { dashboardState = value; persist(); }, openLogs: showLogs, onTab() { syncLogs(); persist(); }, refreshLogs() { logs?.refresh(); } });
  logs = globalThis.AgentFactoryControlLogs({ container: dashboard.logsPanel, vscode, t, language, saved: logQuery,
    persist(query) { logQuery = query; persist(); } });
  logs.refreshButton.hidden = true;
  if (initialLogs) dashboard.selectTab("logs");
  /** The log reader reads and polls only while the dashboard shows its logs tab; a selection reads that request at once. */
  function syncLogs(selection) {
    if (!logs) return;
    const shown = dashboardVisible && dashboard.tab === "logs";
    if (logTools) logTools.hidden = !shown;
    if (selection) { logsShown = true; logs.setVisible(true, selection); return; }
    if (shown !== logsShown) { logsShown = shown; logs.setVisible(shown); }
  }
  const docsSection = document.getElementById("control-docs");
  const docs = globalThis.AgentFactoryControlDocs({ container: docsSection, vscode, t, language, saved: docsState,
    persist(value) { docsState = value; persist(); } });
  // Each independent screen keeps its own filters and actions in the header.
  const tools = document.getElementById("control-tools");
  const refreshButton = document.getElementById("maestro-refresh");
  logTools = dashboard.logsPanel.querySelector(".logs-toolbar");
  const docsTools = docsSection.querySelector(".logs-toolbar");
  const dashboardTools = dashboardSection.querySelector(".logs-toolbar");
  // The logs request field follows the dashboard tabs in the header row.
  for (const toolbar of [docsTools, dashboardTools, logTools]) if (toolbar) { toolbar.classList.add("control-tab-tools"); tools.insertBefore(toolbar, refreshButton); }
  function applyView(view) {
    if (view === "performers") view = "flow";
    if (view === "logs") { view = "dashboard"; dashboard.selectTab("logs"); }
    if (!VIEWS.includes(view) || view === controlView) return;
    hideNotes();
    controlView = view; flowsVisible = view === "flow"; dashboardVisible = view === "dashboard"; docsVisible = view === "docs";
    notesVisible = view === "notes";
    dashboard.setVisible(dashboardVisible); showView(); docs.setVisible(docsVisible);
    if (notesVisible) notes.setNotesOpen(true);
    persist();
    syncPageLoader();
  }
  /** Log navigation opens the dashboard's logs tab with that selection; another screen asks the host to open the dashboard. */
  function showLogs(selection) {
    if (controlView !== "dashboard") {
      const id = key => typeof selection?.[key] === "string" && selection[key] ? selection[key] : undefined;
      vscode.postMessage({ type: "control.logs.open", agentId: id("agentId"), runId: id("runId"), workflowId: id("workflowId"), taskId: id("taskId"), provider: selection?.provider, providers: selection?.providers, model: selection?.model, runFrom: selection?.runFrom, runTo: selection?.runTo });
      return;
    }
    hideNotes(); syncLogs(selection); dashboard.selectTab("logs"); showView(); persist();
  }
  const flowSection = document.getElementById("control-flow");
  function showFlows() { if (controlView === "flow") { hideNotes(); showView(); persist(); } }
  const teamRooms = globalThis.AgentFactoryTeamRooms({ vscode: documentVscode, t });
  const flows = globalThis.AgentFactoryControlFlow({ container: flowSection, vscode: documentVscode, t, show: showFlows, teamRooms, saved: flowCollapsed, sessionCount: flowSessionCount, persistSessionCount(value) { flowSessionCount = value; persist(); vscode.postMessage({ type: "control.flow.sessionLimit", count: value }); }, onSessionDisplay(value) { flowSessionCount = value.count; persist(); }, perSession: flowPerSession, persistPerSession(value) { flowPerSession = value; persist(); }, openDetail(item, tab) { workDetail?.select(item, true, tab); }, onModel(model) { workDetail?.update(model); },
    persist(value) { flowCollapsed = value; persist(); vscode.postMessage({ type: "control.flow.collapsed", ids: value }); } });
  workDetail = globalThis.AgentFactoryWorkDetail({ container: flowSection, vscode, t, language, saved: saved.work, persist,
    onSelection(item) { center.showControls(item); performers?.setContext(item); rolePools?.setContext(item); },
    onClose() { state.centerDetailOpen = false; } });
  // The conductor tools share the header row with the refresh button.
  const flowTools = flows.toolbar;
  if (flowTools) {
    flowTools.classList.add("control-tab-tools"); tools.insertBefore(flowTools, refreshButton);
  }
  function showView() {
    document.body.dataset.controlView = controlView;
    const workVisible = flowsVisible;
    workDetail.setVisible(workVisible);
    flowSection.hidden = !workVisible;
    flows.setVisible(workVisible);
    notes.notesPanel.hidden = !notesVisible;
    home.setVisible(controlView === "home");
    document.querySelector(".maestro-header").hidden = controlView === "home" || controlView === "notes";
    dashboardSection.hidden = !dashboardVisible;
    docsSection.hidden = !docsVisible;
    document.getElementById("control-connections-panel").hidden = controlView !== "connections";
    workspace.style.display = "none";
    syncLogs();
    if (dashboardTools) dashboardTools.hidden = !dashboardVisible;
    if (docsTools) docsTools.hidden = !docsVisible;
    if (flowTools) flowTools.hidden = !flowsVisible;
    refreshButton.hidden = dashboardVisible || docsVisible || controlView === "connections";
    for (const selector of ["#maestro-scope-switch", ".maestro-header > .maestro-search", ".maestro-filter-menu"]) {
      const node = document.querySelector(selector); if (node) node.style.display = "none";
    }
  }
  function navigateRecord(message) {
    let item, tab = "conversation", reference;
    if (message.type === "worker.chat.open" || message.type === "agent.open") item = { kind: "performer", agentId: message.agentId, runId: message.runId, title: message.agentId };
    else if (message.type === "control.logs.open") { item = { kind: "performer", ...message, title: message.agentId || message.runId }; tab = "execution"; }
    else if (message.type === "role.pool.control" && message.action === "open-chat") item = { chatId: message.chatId, title: message.chatId };
    else if (message.type === "project.task.open" && ["chat", "feedback", "run", "result"].includes(message.target)) {
      const entry = state.projectTasks.find(entry => entry.id === message.workflowId), task = entry?.tasks.find(task => task.id === message.taskId);
      if (!entry || !task) return false;
      const run = task.runs?.find(run => message.agentId ? run.agentId === message.agentId && run.runId === message.runId : run.role === "work") || (!message.agentId ? task.runs?.[0] : undefined);
      const main = ["chat", "feedback"].includes(message.target);
      if (!main && !run || main && !entry.mainAgentId) return false;
      item = { kind: main ? "request" : "performer", agentId: main ? entry.mainAgentId : run.agentId, runId: main ? undefined : run.runId, title: task.title, workflowId: entry.id, taskId: task.id };
      if (message.target === "result") tab = "result";
      if (message.target === "feedback") reference = t("maestro.feedback.reference", new Date().toISOString(), entry.id, task.id, (task.runs || []).map(run => run.agentId + "/" + run.runId).join(", ") || t("maestro.unrecorded"));
    }
    if (!item) return false;
    item.id = JSON.stringify(["selection", item.agentId, item.runId, item.chatId]); workDetail.select(item, true, tab);
    if (reference) workDetail.composeReference(reference);
    return true;
  }
  // The host posts the task list whole once, then only the briefs that changed (src/modules/control-center/task-delta.ts).
  // The screen applies each delta to the list it holds and every reader below receives the whole project.tasks message as
  // before; an unchanged brief keeps its object. A delta for a version this screen does not hold asks for the whole list.
  let heldTasks, tasksResync = false;
  function heldAfter(held, delta) {
    if (!held || delta.base !== held.version || !Array.isArray(delta.changed)) return undefined;
    const byId = new Map(held.entries.map(entry => [entry.id, entry]));
    for (const entry of delta.changed) byId.set(entry.id, entry);
    const order = Array.isArray(delta.order) ? delta.order : held.entries.map(entry => entry.id);
    if (!order.every(id => byId.has(id))) return undefined;
    const next = { ...held, ...(delta.set && typeof delta.set === "object" ? delta.set : {}), entries: order.map(id => byId.get(id)), version: delta.version };
    for (const key of Array.isArray(delta.cleared) ? delta.cleared : []) delete next[key];
    return next;
  }
  function taskMessage(message) {
    if (message?.type === "project.tasks") {
      heldTasks = !message.error && Number.isSafeInteger(message.version) ? message : undefined;
      tasksResync = false;
      return message;
    }
    if (message?.type !== "project.tasks.delta") return message;
    heldTasks = heldAfter(heldTasks, message);
    if (!heldTasks && !tasksResync) { tasksResync = true; vscode.postMessage({ type: "project.tasks.request" }); }
    return heldTasks;
  }
  window.addEventListener("message", ({ data }) => {
    const message = taskMessage(data);
    if (!message) return;
    if (message?.type === "debug.capture.request") {
      // Development test bridge: this screen as rendered, re-rendered outside VS Code into a screenshot.
      void globalThis.AgentFactoryDebugCapture(message, document.title).then(payload => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload }),
        error => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload: { error: String(error) } }));
      return;
    }
    if (workDetail.receive(message)) return;
    if (message.type === "work.selection") { showView(); workDetail.selectRecord({ kind: "performer", id: JSON.stringify([message.agentId, message.runId]), agentId: message.agentId, runId: message.runId, title: message.agentId }); return; }
    home.receive(message);
    // The work list's room buttons read the room messages.
    if (teamRooms.receive(message)) return;
    if (flows.receive(message)) return;
    if (message.type === "control.notes.select") { showNotes(); notes.openStoredNote(message.scope, message.id); return; }
    if (message.type === "control.notes.open") { showNotes(message.draft, message.chatTitle); return; }
    if (message.type === "notes.list.result" || message.type === "notes.save.result" || message.type === "notes.insert.result" || message.type === "notes.attachment.result") { notes.receiveNotes(message); return; }
    dashboard.receive(message);
    logs.receive(message);
    if (message.type === "experience.result" || message.type === "docs.sync.result" || message.type === "control.docs.open" || message.type === "docs.list" || message.type === "docs.read" || message.type === "docs.diagram" || message.type === "docs.changed" || message.type === "docs.tree.state") { docs.receive(message); return; }
    if (message.type === "control.logs.selection") { showLogs(message.selection); return; }
    rolePools?.receive(message);
    performers?.receive(message);
    if (message.type === "project.tasks") {
      if (!message.error) {
        state.projectTasks = Array.isArray(message.entries) ? message.entries : [];
        // Team records (loop.py team-roster) when the runtime has them; an older runtime says "unsupported".
        state.team = message.team && typeof message.team === "object" ? message.team : undefined;
      }
      center.receive(message);
      showView();
    } else if (message.type === "project.tasks.unchanged") {
      center.observed();
    } else if (message.type === "team.history") {
      center.teamHistoryResult(message);
    } else if (message.type === "control.center.project") {
      if (message.view === "flow" && !Number.isSafeInteger(message.flowSessionCount)) vscode.postMessage({ type: "control.flow.sessionLimit", count: flowSessionCount });
      if (Array.isArray(message.flowCollapsed)) { flowCollapsed = message.flowCollapsed; persist(); }
      // VS Code returns this saved state to the host when it restores the tab after reload or restart.
      if (typeof message.projectRoot === "string" && message.projectRoot !== state.projectRoot) { state.projectRoot = message.projectRoot; persist(); }
      applyView(message.view);
    } else if (message.type === "control.center.selection") {
      workDetail.select({ kind: "task", id: JSON.stringify(["task", message.workflowId, message.taskId]), workflowId: message.workflowId, taskId: message.taskId, title: message.taskId }, true, "controls");
    } else if (message.type === "request.view") {
      center.requestView(message.view);
    } else if (message.type === "worker.result") {
      center.workerResult(message);
    } else if (message.type === "supervision.report") {
      center.supervisionResult(message);
    } else if (message.type === "handoff.models") {
      center.handoffModelsResult(message);
    } else if (message.type === "worker.visibility.result") {
      center.workerVisibilityResult(message);
    } else if (message.type === "worker.order.result") {
      center.workerOrderResult(message);
    } else if (message.type === "host.notice") {
      center.showNotice(message.text);
    }
  });
  // The tab's loading screen (src/infrastructure/vscode/webview-loading.ts) stays until the screen shown has drawn
  // its first data; a switch to a screen that has none yet shows it again. Listeners run in order, so this one runs
  // after the screen above has drawn the message. An error notice ends it so the screen's own error shows.
  const FIRST_DATA = { flow: ["project.tasks"], dashboard: ["usage.report", "logs.runs"], docs: ["docs.list", "docs.read", "experience.result"],
    notes: ["notes.list.result"], home: ["control.center.project"] };
  const drawnViews = new Set();
  function syncPageLoader() {
    const loader = globalThis.AgentFactoryPageLoader;
    if (!loader) return;
    if (!FIRST_DATA[controlView] || drawnViews.has(controlView)) loader.ready(); else loader.wait();
  }
  window.addEventListener("message", ({ data: message }) => {
    if (!message || typeof message.type !== "string") return;
    if (message.type === "host.notice") { globalThis.AgentFactoryPageLoader?.ready(); return; }
    const view = Object.keys(FIRST_DATA).find(key => FIRST_DATA[key].includes(message.type));
    if (view) { drawnViews.add(view); if (view === controlView) syncPageLoader(); }
  });
  center.render();
  showView();
  syncPageLoader();
  if (docsVisible) docs.setVisible(true);
  if (dashboardVisible) dashboard.setVisible(true);
  if (notesVisible) notes.setNotesOpen(true);
  vscode.postMessage({ type: "client.ready" });
})();
