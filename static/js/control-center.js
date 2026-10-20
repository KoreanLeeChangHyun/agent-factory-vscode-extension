(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = { centerSelection: saved.centerSelection, centerFilter: saved.centerFilter, centerView: "domains", centerViewVersion: 3, centerCollapsed: saved.centerCollapsed || {}, centerDetailOpen: saved.centerDetailOpen !== false, centerListWidth: Number.isFinite(saved.centerListWidth) ? saved.centerListWidth : undefined, domainDetailWidth: Number.isFinite(saved.domainDetailWidth) ? saved.domainDetailWidth : undefined, centerScope: ["active", "all"].includes(saved.centerScope) ? saved.centerScope : undefined, centerCommandLog: Array.isArray(saved.centerCommandLog) ? saved.centerCommandLog : [], projectRoot: typeof saved.projectRoot === "string" ? saved.projectRoot : undefined, workerOrder: Array.isArray(saved.workerOrder) ? saved.workerOrder : undefined, domainOrder: Array.isArray(saved.domainOrder) ? saved.domainOrder : undefined, projectTasks: [], timeline: [] };
  const language = globalThis.AgentFactoryI18n.locale("auto", document.documentElement.dataset.hostLanguage);
  const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, language, ...args);
  let notes;
  // Each editor tab shows one screen. Tabs saved before separate editors keep the section they showed.
  const VIEWS = ["home", "performers", "dashboard", "flow", "logs", "docs", "notes"];
  const initialView = document.body.dataset.controlView;
  let controlView = saved.controlView === "usage" ? "dashboard" : VIEWS.includes(saved.controlView) ? saved.controlView : VIEWS.includes(initialView) ? initialView
    : saved.flowsVisible === true ? "flow" : saved.usageVisible === true ? "dashboard" : saved.logsVisible === true ? "logs" : "home";
  let notesVisible = controlView === "notes";
  let flowsVisible = controlView === "flow", logsVisible = controlView === "logs", dashboardVisible = controlView === "dashboard", docsVisible = controlView === "docs";
  let docsState = saved.docs, dashboardState = saved.dashboard;
  let auxiliary = false;
  let logQuery = saved.logQuery;
  let flowCollapsed = Array.isArray(saved.flowCollapsed) ? saved.flowCollapsed : [];
  const persist = () => { if (auxiliary && state.centerDetailOpen === false) returnToDomains(); vscode.setState({ controlView, flowCollapsed, dashboard: dashboardState, notesVisible, notesScope: notes?.selectedNotesScope ?? saved.notesScope, notesExplorerHidden: notes?.explorerHidden ?? saved.notesExplorerHidden, notesExplorerWidth: notes?.explorerWidth ?? saved.notesExplorerWidth, noteDraft: notes ? ((notes.noteDirty || notes.noteSending) ? notes.noteDraft : null) : saved.noteDraft, logsVisible, logQuery, docs: docsState, centerViewVersion: 3, centerSelection: state.centerSelection, centerFilter: state.centerFilter, centerView: state.centerView, centerCollapsed: state.centerCollapsed, centerDetailOpen: state.centerDetailOpen, centerCommandLog: state.centerCommandLog, projectRoot: state.projectRoot, workerOrder: state.workerOrder, domainOrder: state.domainOrder, centerListWidth: state.centerListWidth, domainDetailWidth: state.domainDetailWidth, centerScope: state.centerScope }); };
  document.documentElement.lang = language;
  globalThis.AgentFactoryI18n.apply(document, language);
  notes = globalThis.AgentFactoryChat.notes({ saved, persist, vscode, t });
  const _hostDialog = globalThis.AgentFactoryChat.hostDialog({ vscode });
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
  const center = globalThis.AgentFactoryChat.maestro({ state, t, vscode, persist, language });
  // The conductor queue section reads the same projection rows and versions as the chats.
  const conductorQueue = globalThis.AgentFactoryChat.conductorQueue({ state: { timeline: [] }, t, vscode, renderAll() {}, persist() {},
    renderAssistant() {}, boardContainer: document.getElementById("conductor-queue-workers"), showWorkers: true });
  const rolePools = globalThis.AgentFactoryRolePools?.({ container: document.getElementById("role-pools"), vscode, language });
  const performers = globalThis.AgentFactoryPerformers?.({ container: document.getElementById("performers"), vscode, language });
  // A single domain entry point; existing task/performer controls open as contextual details.
  const domainSection = document.getElementById("domain-center");
  const back = document.getElementById("domain-center-back"), workspace = document.getElementById("maestro-workspace");
  back.textContent = language.startsWith("ko") ? "수행자로 돌아가기" : "Back to performers";
  const logSection = document.getElementById("control-logs");
  const logs = globalThis.AgentFactoryControlLogs({ container: logSection, vscode, t, language, saved: logQuery,
    persist(query) { logQuery = query; persist(); } });
  const dashboardSection = document.getElementById("control-dashboard");
  const dashboard = globalThis.AgentFactoryControlDashboard({ container: dashboardSection, vscode, t, language, saved: dashboardState,
    persist(value) { dashboardState = value; persist(); }, openLogs: showLogs });
  const docsSection = document.getElementById("control-docs");
  const docs = globalThis.AgentFactoryControlDocs({ container: docsSection, vscode, t, language, saved: docsState,
    persist(value) { docsState = value; persist(); } });
  // Each independent screen keeps its own filters and actions in the header.
  const tools = document.getElementById("control-tools"), domainTools = document.getElementById("domain-tools");
  const refreshButton = document.getElementById("maestro-refresh");
  const logTools = logSection.querySelector(".logs-toolbar"), docsTools = docsSection.querySelector(".logs-toolbar");
  const dashboardTools = dashboardSection.querySelector(".logs-toolbar");
  for (const toolbar of [logTools, docsTools, dashboardTools]) if (toolbar) { toolbar.classList.add("control-tab-tools"); tools.insertBefore(toolbar, refreshButton); }
  document.getElementById("control-launcher").addEventListener("click", event => {
    const button = event.target.closest("button[data-control-open]");
    if (button) vscode.postMessage({ type: "control.view.open", view: button.dataset.controlOpen });
  });
  function applyView(view) {
    if (!VIEWS.includes(view) || view === controlView) return;
    hideNotes();
    controlView = view; flowsVisible = view === "flow"; logsVisible = view === "logs"; dashboardVisible = view === "dashboard"; docsVisible = view === "docs"; auxiliary = false;
    notesVisible = view === "notes";
    logs.setVisible(logsVisible); dashboard.setVisible(dashboardVisible); showView(); docs.setVisible(docsVisible);
    if (notesVisible) notes.setNotesOpen(true);
    persist();
  }
  /** Log navigation from another screen opens the logs editor with that selection. */
  function showLogs(selection) {
    if (controlView !== "logs") {
      const id = key => typeof selection?.[key] === "string" && selection[key] ? selection[key] : undefined;
      vscode.postMessage({ type: "control.logs.open", agentId: id("agentId"), runId: id("runId"), workflowId: id("workflowId"), taskId: id("taskId"), provider: selection?.provider, providers: selection?.providers, model: selection?.model, runFrom: selection?.runFrom, runTo: selection?.runTo });
      return;
    }
    hideNotes(); auxiliary = false; showView(); logs.setVisible(true, selection); persist();
  }
  const flowSection = document.getElementById("control-flow");
  function showFlows() { if (controlView === "flow") { hideNotes(); showView(); persist(); } }
  const flows = globalThis.AgentFactoryControlFlow({ container: flowSection, vscode, t, show: showFlows, saved: flowCollapsed,
    persist(value) { flowCollapsed = value; persist(); vscode.postMessage({ type: "control.flow.collapsed", ids: value }); } });
  // The conductor tools share the header row with the refresh button.
  const flowTools = flows.toolbar;
  if (flowTools) { flowTools.classList.add("control-tab-tools"); tools.insertBefore(flowTools, refreshButton); }
  function showView() {
    document.body.dataset.controlView = controlView;
    flowSection.hidden = !flowsVisible;
    flows.setVisible(flowsVisible);
    notes.notesPanel.hidden = !notesVisible;
    home.setVisible(controlView === "home");
    document.querySelector(".maestro-header").hidden = controlView === "home" || controlView === "notes";
    dashboardSection.hidden = !dashboardVisible;
    domainSection.hidden = auxiliary || controlView !== "performers";
    logSection.hidden = !logsVisible;
    docsSection.hidden = !docsVisible;
    back.hidden = !auxiliary;
    workspace.style.display = auxiliary && controlView === "performers" ? "grid" : "none";
    workspace.dataset.domainDetail = String(auxiliary);
    domainTools.hidden = auxiliary || controlView !== "performers";
    if (logTools) logTools.hidden = !logsVisible;
    if (dashboardTools) dashboardTools.hidden = !dashboardVisible;
    if (docsTools) docsTools.hidden = !docsVisible;
    if (flowTools) flowTools.hidden = !flowsVisible;
    refreshButton.hidden = logsVisible || dashboardVisible || docsVisible;
    for (const selector of ["#maestro-scope-switch", ".maestro-header > .maestro-search", ".maestro-filter-menu", "#maestro-domain-add"]) {
      const node = document.querySelector(selector); if (node) node.style.display = "none";
    }
  }
  function returnToDomains() {
    if (controlView !== "performers") return;
    hideNotes();
    auxiliary = false; state.centerView = "domains"; showView();
    domainCenter?.restoreFocus();
    persist();
  }
  function openDetails(view, selection) {
    if (controlView !== "performers") return;
    hideNotes();
    auxiliary = true; state.centerView = view; state.centerSelection = selection; state.centerFilter = {};
    state.centerDetailOpen = true; center.render(); showView(); persist();
    document.getElementById("maestro-detail").focus();
  }
  const domainCenter = globalThis.AgentFactoryDomainCenter?.({ container: domainSection, vscode, language,
    detailWidth: state.domainDetailWidth, saveDetailWidth(width) { state.domainDetailWidth = width; persist(); },
    hiddenToggle: document.getElementById("domain-hidden"),
    openWorker(agentId) { openDetails("workers", { agentId }); } });
  const domainSearch = document.getElementById("domain-search"), domainStatus = document.getElementById("domain-status");
  // Each status toggles independently; an empty selection means all statuses.
  const domainStatuses = new Set();
  const applyDomainFilter = () => domainCenter?.setFilter?.({ query: domainSearch.value, statuses: [...domainStatuses] });
  domainSearch.addEventListener("input", applyDomainFilter);
  domainStatus.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-status]"); if (!button) return;
    const status = button.dataset.status;
    if (status === "all") domainStatuses.clear();
    else if (domainStatuses.has(status)) domainStatuses.delete(status);
    else domainStatuses.add(status);
    for (const option of domainStatus.querySelectorAll("button[data-status]")) {
      option.setAttribute("aria-pressed", String(option.dataset.status === "all" ? domainStatuses.size === 0 : domainStatuses.has(option.dataset.status)));
    }
    applyDomainFilter();
  });
  back.addEventListener("click", returnToDomains);
  window.addEventListener("message", ({ data: message }) => {
    if (message?.type === "debug.capture.request") {
      // Development test bridge: this screen as rendered, re-rendered outside VS Code into a screenshot.
      void globalThis.AgentFactoryDebugCapture(message, document.title).then(payload => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload }),
        error => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload: { error: String(error) } }));
      return;
    }
    home.receive(message);
    if (flows.receive(message)) return;
    if (message.type === "control.notes.select") { showNotes(); notes.openStoredNote(message.scope, message.id); return; }
    if (message.type === "control.notes.open") { showNotes(message.draft, message.chatTitle); return; }
    if (message.type === "notes.list.result" || message.type === "notes.save.result" || message.type === "notes.insert.result" || message.type === "notes.attachment.result") { notes.receiveNotes(message); return; }
    dashboard.receive(message);
    logs.receive(message);
    if (message.type === "control.docs.open" || message.type === "docs.list" || message.type === "docs.read" || message.type === "docs.diagram" || message.type === "docs.changed" || message.type === "docs.tree.state") { docs.receive(message); return; }
    if (message.type === "control.logs.selection") { showLogs(message.selection); return; }
    rolePools?.receive(message);
    performers?.receive(message);
    if (message.type === "project.tasks") {
      if (!message.error) {
        state.projectTasks = Array.isArray(message.entries) ? message.entries : [];
        // The editable domain list arrives with the tasks; a failed domain read keeps the last list and is reported.
        if (message.domains && typeof message.domains === "object") state.projectDomains = message.domains;
        else if (!message.domainsError) state.projectDomains = undefined;
        state.domainsError = message.domainsError;
        // Team records (loop.py team-roster) when the runtime has them; an older runtime says "unsupported".
        state.team = message.team && typeof message.team === "object" ? message.team : undefined;
      }
      center.receive(message);
      domainCenter?.receive(message);
      showView();
    } else if (message.type === "project.tasks.preview") {
      // Only the domain view draws a first-view preview; other views wait for the complete state.
      domainCenter?.preview(message);
    } else if (message.type === "project.tasks.unchanged") {
      center.observed();
    } else if (message.type === "team.history") {
      center.teamHistoryResult(message);
    } else if (message.type === "control.center.project") {
      if (Array.isArray(message.flowCollapsed)) { flowCollapsed = message.flowCollapsed; persist(); }
      // VS Code returns this saved state to the host when it restores the tab after reload or restart.
      if (typeof message.projectRoot === "string" && message.projectRoot !== state.projectRoot) { state.projectRoot = message.projectRoot; persist(); }
      applyView(message.view);
    } else if (message.type === "control.center.selection") {
      returnToDomains();
      domainCenter?.selectTask(message.workflowId, message.taskId);
    } else if (message.type === "request.view") {
      center.requestView(message.view);
    } else if (message.type === "worker.result") {
      center.workerResult(message);
      domainCenter?.workerResult(message);
    } else if (message.type === "supervision.report") {
      center.supervisionResult(message);
    } else if (message.type === "team.run.result") {
      domainCenter?.runResult(message);
    } else if (message.type === "handoff.models") {
      center.handoffModelsResult(message);
      domainCenter?.handoffModels(message);
    } else if (message.type === "worker.visibility.result") {
      center.workerVisibilityResult(message);
      domainCenter?.workerVisibilityResult(message);
    } else if (message.type === "worker.order.result") {
      center.workerOrderResult(message);
    } else if (message.type === "domain.order.result") {
      center.domainOrderResult(message);
    } else if (message.type === "domain.result") {
      center.domainResult(message);
    } else if (message.type === "host.notice") {
      center.showNotice(message.text);
    } else if (message.type === "conductor.state" || message.type === "conductor.snapshot" || message.type === "conductor.feed") {
      conductorQueue.receive(message);
    }
  });
  center.render();
  domainCenter?.render();
  showView();
  if (logsVisible) logs.setVisible(true);
  if (docsVisible) docs.setVisible(true);
  if (dashboardVisible) dashboard.setVisible(true);
  if (notesVisible) notes.setNotesOpen(true);
  vscode.postMessage({ type: "client.ready" });
})();
