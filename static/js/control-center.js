(function () {
  "use strict";
  const vscode = acquireVsCodeApi();
  const saved = vscode.getState() || {};
  const state = { centerSelection: saved.centerSelection, centerFilter: saved.centerFilter, centerView: "domains", centerViewVersion: 3, centerCollapsed: saved.centerCollapsed || {}, centerDetailOpen: saved.centerDetailOpen !== false, centerListWidth: Number.isFinite(saved.centerListWidth) ? saved.centerListWidth : undefined, domainDetailWidth: Number.isFinite(saved.domainDetailWidth) ? saved.domainDetailWidth : undefined, centerScope: ["active", "all"].includes(saved.centerScope) ? saved.centerScope : undefined, centerCommandLog: Array.isArray(saved.centerCommandLog) ? saved.centerCommandLog : [], projectRoot: typeof saved.projectRoot === "string" ? saved.projectRoot : undefined, workerOrder: Array.isArray(saved.workerOrder) ? saved.workerOrder : undefined, domainOrder: Array.isArray(saved.domainOrder) ? saved.domainOrder : undefined, projectTasks: [], timeline: [] };
  const language = globalThis.AgentFactoryI18n.locale("auto", document.documentElement.dataset.hostLanguage);
  const t = (key, ...args) => globalThis.AgentFactoryI18n.format(key, language, ...args);
  let notes, workDetail;
  // Each editor tab shows one screen. Tabs saved before separate editors keep the section they showed.
  const VIEWS = ["home", "performers", "dashboard", "flow", "chat", "logs", "docs", "notes", "tools", "connections"];
  const initialView = document.body.dataset.controlView;
  let controlView = saved.controlView === "usage" ? "dashboard" : VIEWS.includes(saved.controlView) ? saved.controlView : VIEWS.includes(initialView) ? initialView
    : saved.flowsVisible === true ? "flow" : saved.usageVisible === true ? "dashboard" : saved.logsVisible === true ? "logs" : "home";
  if (controlView === "performers") controlView = "flow";
  let notesVisible = controlView === "notes";
  let flowsVisible = controlView === "flow", logsVisible = controlView === "logs", dashboardVisible = controlView === "dashboard", docsVisible = controlView === "docs", chatVisible = controlView === "chat";
  let docsState = saved.docs, dashboardState = saved.dashboard, chatState = saved.chat;
  let logQuery = saved.logQuery;
  let flowCollapsed = Array.isArray(saved.flowCollapsed) ? saved.flowCollapsed : [];
  let flowPerSession = Number.isSafeInteger(saved.flowPerSession) && saved.flowPerSession > 0 ? saved.flowPerSession : 5;
  let flowPendingLimit = Number.isSafeInteger(saved.flowPendingLimit) && saved.flowPendingLimit > 0 ? saved.flowPendingLimit : 5;
  const persist = () => { vscode.setState({ controlView, workShowHidden: document.querySelector(".work-menu input")?.checked ?? saved.workShowHidden, work: workDetail?.state() || saved.work, flowCollapsed, flowPerSession, flowPendingLimit, dashboard: dashboardState, notesVisible, notesScope: notes?.selectedNotesScope ?? saved.notesScope, notesExplorerHidden: notes?.explorerHidden ?? saved.notesExplorerHidden, notesExplorerWidth: notes?.explorerWidth ?? saved.notesExplorerWidth, noteDraft: notes ? ((notes.noteDirty || notes.noteSending) ? notes.noteDraft : null) : saved.noteDraft, logsVisible, logQuery, docs: docsState, chat: chatState, centerViewVersion: 3, centerSelection: state.centerSelection, centerFilter: state.centerFilter, centerView: state.centerView, centerCollapsed: state.centerCollapsed, centerDetailOpen: state.centerDetailOpen, centerCommandLog: state.centerCommandLog, projectRoot: state.projectRoot, workerOrder: state.workerOrder, domainOrder: state.domainOrder, centerListWidth: state.centerListWidth, domainDetailWidth: state.domainDetailWidth, centerScope: state.centerScope }); };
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
  // The conductor queue section reads the same projection rows and versions as the chats.
  const conductorQueue = globalThis.AgentFactoryChat.conductorQueue({ state: { timeline: [] }, t, vscode: workVscode, renderAll() {}, persist() {},
    renderAssistant() {}, boardContainer: document.getElementById("conductor-queue-workers"), showWorkers: true, contextual: true });
  const rolePools = globalThis.AgentFactoryRolePools?.({ container: document.getElementById("role-pools"), vscode: workVscode, language, contextual: true });
  const performers = globalThis.AgentFactoryPerformers?.({ container: document.getElementById("performers"), vscode: workVscode, language, contextual: true });
  const workspace = document.getElementById("maestro-workspace");
  const logSection = document.getElementById("control-logs");
  const logs = globalThis.AgentFactoryControlLogs({ container: logSection, vscode, t, language, saved: logQuery,
    persist(query) { logQuery = query; persist(); } });
  const dashboardSection = document.getElementById("control-dashboard");
  const dashboard = globalThis.AgentFactoryControlDashboard({ container: dashboardSection, vscode, t, language, saved: dashboardState,
    persist(value) { dashboardState = value; persist(); }, openLogs: showLogs });
  const chatSection = document.getElementById("control-chat");
  const chat = globalThis.AgentFactoryControlChat({ container: chatSection, vscode, t, language, saved: chatState,
    persist(value) { chatState = value; persist(); } });
  const toolsScreen = globalThis.AgentFactoryControlTools({ container: document.getElementById("control-tools-panel"), vscode, t });
  const docsSection = document.getElementById("control-docs");
  const docs = globalThis.AgentFactoryControlDocs({ container: docsSection, vscode, t, language, saved: docsState,
    persist(value) { docsState = value; persist(); } });
  // Each independent screen keeps its own filters and actions in the header.
  const tools = document.getElementById("control-tools");
  const refreshButton = document.getElementById("maestro-refresh");
  const logTools = logSection.querySelector(".logs-toolbar"), docsTools = docsSection.querySelector(".logs-toolbar");
  const dashboardTools = dashboardSection.querySelector(".logs-toolbar");
  for (const toolbar of [logTools, docsTools, dashboardTools]) if (toolbar) { toolbar.classList.add("control-tab-tools"); tools.insertBefore(toolbar, refreshButton); }
  document.getElementById("control-launcher").addEventListener("click", event => {
    const button = event.target.closest("button[data-control-open]");
    if (button) vscode.postMessage({ type: "control.view.open", view: button.dataset.controlOpen });
  });
  function applyView(view) {
    if (view === "performers") view = "flow";
    if (!VIEWS.includes(view) || view === controlView) return;
    hideNotes();
    controlView = view; flowsVisible = view === "flow"; logsVisible = view === "logs"; dashboardVisible = view === "dashboard"; docsVisible = view === "docs";
    chatVisible = view === "chat"; notesVisible = view === "notes";
    logs.setVisible(logsVisible); dashboard.setVisible(dashboardVisible); showView(); docs.setVisible(docsVisible); chat.setVisible(chatVisible); toolsScreen.setVisible(view === "tools");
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
    hideNotes(); showView(); logs.setVisible(true, selection); persist();
  }
  const flowSection = document.getElementById("control-flow");
  function showFlows() { if (controlView === "flow") { hideNotes(); showView(); persist(); } }
  const teamRooms = globalThis.AgentFactoryTeamRooms({ vscode: documentVscode, t });
  const flows = globalThis.AgentFactoryControlFlow({ container: flowSection, vscode: documentVscode, t, show: showFlows, teamRooms, saved: flowCollapsed, perSession: flowPerSession, persistPerSession(value) { flowPerSession = value; persist(); }, openDetail(item, tab) { workDetail?.select(item, true, tab); }, onModel(model) { workDetail?.update(model); },
    pendingLimit: flowPendingLimit, persistPendingLimit(value) { flowPendingLimit = value; persist(); },
    persist(value) { flowCollapsed = value; persist(); vscode.postMessage({ type: "control.flow.collapsed", ids: value }); } });
  workDetail = globalThis.AgentFactoryWorkDetail({ container: flowSection, vscode, t, language, saved: saved.work, persist,
    onSelection(item) { center.showControls(item); performers?.setContext(item); rolePools?.setContext(item); conductorQueue.setContext(item); },
    onClose() { state.centerDetailOpen = false; } });
  const workMenu = document.createElement("details"); workMenu.className = "work-menu";
  const menuToggle = document.createElement("summary"); menuToggle.textContent = "⋯"; menuToggle.setAttribute("aria-label", t("work.actions")); menuToggle.title = t("work.actions");
  const menuBody = document.createElement("div"); menuBody.className = "work-menu-body";
  const addDomain = document.createElement("button"); addDomain.type = "button"; addDomain.className = "maestro-button"; addDomain.textContent = t("maestro.domainAdd");
  addDomain.addEventListener("click", () => { workMenu.open = false; workDetail.select({ kind: "create-domain", id: "create-domain", title: t("maestro.domainAdd") }); });
  const hiddenLabel = document.createElement("label"), showHidden = document.createElement("input"); showHidden.type = "checkbox";
  hiddenLabel.append(showHidden, document.createTextNode(t("maestro.showHidden")));
  showHidden.checked = saved.workShowHidden === true;
  showHidden.addEventListener("change", () => { flows.setShowHidden(showHidden.checked); persist(); });
  menuBody.append(addDomain, hiddenLabel); workMenu.append(menuToggle, menuBody); tools.before(workMenu);
  function positionWorkMenu() {
    if (!workMenu.open) return;
    const anchor = menuToggle.getBoundingClientRect(), box = menuBody.getBoundingClientRect();
    menuBody.style.left = Math.max(6, Math.min(anchor.left, innerWidth - box.width - 6)) + "px";
    menuBody.style.top = Math.max(6, Math.min(anchor.bottom + 4, innerHeight - box.height - 6)) + "px";
  }
  workMenu.addEventListener("toggle", positionWorkMenu);
  window.addEventListener("resize", positionWorkMenu);
  flows.setShowHidden(showHidden.checked);
  document.addEventListener("pointerdown", event => { if (!event.composedPath().includes(workMenu)) workMenu.open = false; });
  // The conductor tools share the header row with the refresh button.
  const flowTools = flows.toolbar;
  if (flowTools) {
    flowTools.classList.add("control-tab-tools"); tools.insertBefore(flowTools, refreshButton);
    const reviewed = flowTools.querySelector(".work-reviewed"); if (reviewed) menuBody.append(reviewed);
  }
  function showView() {
    document.body.dataset.controlView = controlView;
    const workVisible = flowsVisible;
    workDetail.setVisible(workVisible);
    flowSection.hidden = !workVisible;
    flows.setVisible(workVisible);
    workMenu.hidden = !flowsVisible;
    notes.notesPanel.hidden = !notesVisible;
    home.setVisible(controlView === "home");
    document.querySelector(".maestro-header").hidden = controlView === "home" || controlView === "notes";
    dashboardSection.hidden = !dashboardVisible;
    logSection.hidden = !logsVisible;
    docsSection.hidden = !docsVisible;
    chatSection.hidden = !chatVisible;
    for (const view of ["tools", "connections"]) document.getElementById("control-" + view + "-panel").hidden = controlView !== view;
    workspace.style.display = "none";
    if (logTools) logTools.hidden = !logsVisible;
    if (dashboardTools) dashboardTools.hidden = !dashboardVisible;
    if (docsTools) docsTools.hidden = !docsVisible;
    if (flowTools) flowTools.hidden = !flowsVisible;
    refreshButton.hidden = logsVisible || dashboardVisible || docsVisible || controlView === "tools" || controlView === "connections";
    for (const selector of ["#maestro-scope-switch", ".maestro-header > .maestro-search", ".maestro-filter-menu", "#maestro-domain-add"]) {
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
  window.addEventListener("message", ({ data: message }) => {
    if (message?.type === "debug.capture.request") {
      // Development test bridge: this screen as rendered, re-rendered outside VS Code into a screenshot.
      void globalThis.AgentFactoryDebugCapture(message, document.title).then(payload => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload }),
        error => vscode.postMessage({ type: "debug.report", requestId: message.requestId, kind: "capture", payload: { error: String(error) } }));
      return;
    }
    if (workDetail.receive(message)) return;
    if (message.type === "work.selection") { showView(); workDetail.selectRecord({ kind: "performer", id: JSON.stringify([message.agentId, message.runId]), agentId: message.agentId, runId: message.runId, title: message.agentId }); return; }
    home.receive(message);
    // The chat screen and the work list's room buttons read the same room messages; each tab shows one of them.
    if (chatVisible ? chat.receive(message) : teamRooms.receive(message)) return;
    if (flows.receive(message)) return;
    if (message.type === "control.notes.select") { showNotes(); notes.openStoredNote(message.scope, message.id); return; }
    if (message.type === "control.notes.open") { showNotes(message.draft, message.chatTitle); return; }
    if (message.type === "notes.list.result" || message.type === "notes.save.result" || message.type === "notes.insert.result" || message.type === "notes.attachment.result") { notes.receiveNotes(message); return; }
    dashboard.receive(message);
    logs.receive(message);
    if (toolsScreen.receive(message)) return;
    if (message.type === "experience.result" || message.type === "docs.sync.result" || message.type === "control.docs.open" || message.type === "docs.list" || message.type === "docs.read" || message.type === "docs.diagram" || message.type === "docs.changed" || message.type === "docs.tree.state") { docs.receive(message); return; }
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
      showView();
    } else if (message.type === "project.tasks.preview") {
      // Only the domain view draws a first-view preview; other views wait for the complete state.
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
  showView();
  if (logsVisible) logs.setVisible(true);
  if (docsVisible) docs.setVisible(true);
  if (controlView === "tools") toolsScreen.setVisible(true);
  if (dashboardVisible) dashboard.setVisible(true);
  if (chatVisible) chat.setVisible(true);
  if (notesVisible) notes.setNotesOpen(true);
  vscode.postMessage({ type: "client.ready" });
})();
