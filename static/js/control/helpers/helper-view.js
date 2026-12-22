// Helper board, 작업자 보기: the worker list rows, a worker's detail,
// commands, rework and history. `c` is the view board.js builds: its shared state and functions, with this file's added.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.boardWorkerView = function (c) {
  "use strict";
  c.commandStatusLabel = commandStatusLabel; c.commandItem = commandItem; c.renderWorkerDetail = renderWorkerDetail;
  c.manageSection = manageSection; c.workerResult = workerResult; c.taskSummary = taskSummary;
  c.reworkBlock = reworkBlock; c.workerRowFor = workerRowFor; c.workerName = workerName; c.listAnchor = listAnchor;
  c.restoreListAnchor = restoreListAnchor; c.teamDocuments = teamDocuments; c.teamOnlyRow = teamOnlyRow;
  c.workerHistorySection = workerHistorySection; c.workerListHeader = workerListHeader; c.cardFor = cardFor;
  c.groupHeader = groupHeader;
  const commandLog = () => Array.isArray(c.state.centerCommandLog) ? c.state.centerCommandLog : [];
  function commandStatusLabel(status) {
    return c.t({ queued: "helperBoard.commandQueued", delivered: "helperBoard.commandDelivered", undelivered: "helperBoard.commandUndelivered",
      sending: "helperBoard.commandSending", failed: "helperBoard.commandNotSent", accepted: "helperBoard.commandAccepted" }[status] || "helperBoard.unconfirmed");
  }
  // One command: who sent it, when, to which task/run and its delivery state; the full original stays one click away.
  function commandItem(command, taskTitle) {
    const item = c.node("li", undefined, "board-command");
    item.dataset.status = command.status;
    const meta = c.node("div", undefined, "board-command-meta");
    meta.append(c.node("span", c.t({ addition: "helperBoard.commandAddition", rework: "helperBoard.commandRework", revision: "helperBoard.commandRework" }[command.kind] || "helperBoard.commandRequest"), "board-command-kind"),
      c.node("span", c.t({ human: "helperBoard.senderHuman", main: "helperBoard.senderMain", ai: "helperBoard.senderAi" }[command.sender] || "helperBoard.senderUnknown")),
      c.stateBadge({ queued: "waiting", delivered: "completed", undelivered: "cancelled", sending: "running", failed: "failed", accepted: "waiting" }[command.status] || "unknown", commandStatusLabel(command.status)));
    const time = c.timeLabel(undefined, command.at);
    meta.append(time);
    if (Number.isInteger(command.number)) meta.append(c.node("span", c.t("request.correctionNumber", command.number)));
    item.append(meta);
    // The task by its short name (the full title is in the history and on hover), then the exact run or loop.
    const target = [taskTitle && (c.app.boardPurpose(taskTitle) || taskTitle), command.runId || command.loopId].filter(Boolean).join(" · ");
    if (target) { const line = c.node("p", target, "board-identity"); if (taskTitle) line.title = taskTitle; item.append(line); }
    if (command.error) { const problem = c.node("p", c.t("helperBoard.commandFailed", command.error), "board-error"); problem.setAttribute("role", "alert"); item.append(problem); }
    // Line breaks are kept; long originals start folded and open to the full text.
    const text = c.node("pre", command.text, "board-command-text");
    if (command.text.length > 280 || command.text.split("\n").length > 4) {
      const fold = c.node("details", undefined, "board-command-fold");
      const summary = c.node("summary", command.text.split("\n")[0].slice(0, 120) + "…");
      fold.append(summary, text);
      item.append(fold);
    } else item.append(text);
    return item;
  }
  function workerAction(message) {
    c.workerPending = { ...c.workerPending, [message.agentId + "/" + message.type]: message };
    c.vscode.postMessage(message);
    c.renderKey = undefined; c.render();
  }
  // Performer detail: header actions and fixed assignment facts, then independently scrolling history.
  function renderWorkerDetail(worker) {
    c.detail.replaceChildren();
    delete c.detail.dataset.workflowId; delete c.detail.dataset.taskId;
    c.detail.dataset.workerId = worker.agentId;
    c.detail.dataset.view = "worker";
    const pending = type => c.workerPending[worker.agentId + "/" + type];
    const header = c.node("header", undefined, "board-detail-header");
    const back = c.button("", c.returnToList, "board-icon-button board-close");
    back.setAttribute("aria-label", c.t("helperBoard.returnList")); back.title = c.t("helperBoard.returnList");
    back.append(c.icon("M4 4l8 8M12 4l-8 8"));
    const titleRow = c.node("div", undefined, "board-detail-title");
    const name = workerName(worker);
    titleRow.append(c.node("h2", name, worker.model ? "" : "is-unset"), back);
    const management = manageSection(worker, pending);
    const session = worker.current.find(value => value.run) || worker.latest;
    const sessionRun = session.task.runs?.find(run => run.agentId === worker.agentId && run.runId === session.run?.runId) || session.run;
    const open = c.button(c.t("helperBoard.openModelSession"), () => c.openMessage(session.entry, session.task, "run", sessionRun), "board-button");
    open.dataset.openSession = worker.agentId;
    open.disabled = !sessionRun || !session.entry.mainAgentId;
    open.title = (!sessionRun ? c.t("helperBoard.sessionNoRun") : !session.entry.mainAgentId ? c.t("helperBoard.sessionNoMain") : worker.agentId + "/" + sessionRun.runId);
    management.querySelector(".board-actions").prepend(open);
    const meta = c.node("div", undefined, "board-detail-meta");
    const model = worker.run?.model || "";
    meta.append(c.roleBadge(worker.run, worker.latest.task, worker.agentId), ...(model && model !== name ? [c.node("span", model, "board-model")] : []),
      c.stateBadge(worker.status), c.timeLabel(worker.run, worker.at));
    const reason = worker.active.length ? waitReason(worker, worker.active[0]) : "";
    if (reason && reason !== c.stateLabel(worker.status)) meta.append(c.node("span", reason, "board-worker-wait"));
    const facts = c.node("dl", undefined, "board-facts board-worker-assignment");
    c.field(facts, c.t("helperBoard.assignedFor"), worker.purpose || c.t("helperBoard.purposeUnset"));
    header.append(titleRow, management, meta, facts);
    const history = workerHistorySection(worker);
    history.tabIndex = 0;
    history.setAttribute("aria-label", c.t("helperBoard.workerTasks"));
    const moves = handoffRecords(worker.agentId);
    if (moves) history.append(moves);
    c.detail.append(header, history);
  }
  // Header management actions retain host confirmation and exact task bindings.
  function manageSection(worker, pending) {
    const section = c.node("section", undefined, "board-block board-manage");
    const actions = c.node("div", undefined, "board-actions");
    if (c.host.inline) {
      actions.append(c.visibilityButton(worker.agentId));
      const known = [...new Set([...c.app.boardWorkers(c.state.projectTasks || []).map(item => item.agentId), ...(c.state.team?.workers || []).map(item => item.agentId)])];
      const group = known;
      const ordered = [...group.filter(id => !(c.state.workerOrder || []).includes(id)), ...(c.state.workerOrder || []).filter(id => group.includes(id))], index = ordered.indexOf(worker.agentId);
      for (const [delta, key] of [[-1, "work.moveUp"], [1, "work.moveDown"]]) {
        const control = c.button(c.t(key), () => { const next = [...ordered]; [next[index], next[index + delta]] = [next[index + delta], next[index]]; c.saveWorkerOrder([...next, ...(c.state.workerOrder || []).filter(id => !next.includes(id))]); }, "board-button");
        control.disabled = Boolean(c.orderPending) || index < 0 || index + delta < 0 || index + delta >= ordered.length; actions.append(control);
      }
      if (c.orderError) section.append(c.node("p", c.orderError, "board-error"));
    }
    // Each stop keeps its exact running task in the accessible name and tooltip.
    for (const value of worker.active) {
      const stopping = pending("worker.stop");
      const stop = c.button(c.t(stopping ? "helperBoard.stopping" : "helperBoard.forceStop"), () => workerAction({ type: "worker.stop", agentId: worker.agentId,
        loopId: value.entry.loopId, workflowId: value.entry.id, taskId: value.task.id }), "board-button board-danger");
      stop.disabled = Boolean(stopping);
      stop.dataset.stopLoop = value.entry.loopId;
      stop.title = value.task.title || value.task.id;
      stop.setAttribute("aria-label", stop.textContent + " · " + stop.title);
      actions.append(stop);
    }
    // Provider handoff: only a loop of this worker that has not ended can move to a new session.
    const movable = [...new Map(worker.rows.filter(value => value.entry.loopId && value.entry.workAgentId
      && !globalThis.AgentFactoryRunStatus.closed.includes(value.entry.status) && (value.task.workAgentId || value.entry.workAgentId) === worker.agentId)
      .map(value => [value.entry.loopId, value])).values()];
    const handing = pending("worker.handoff") || movable.map(value => c.workerPending[value.entry.workAgentId + "/worker.handoff"]).find(Boolean);
    const handoff = c.button(c.t(handing ? "helperBoard.handoffing" : "helperBoard.providerSwitch"), () => {
      c.handoffOpen[worker.agentId] = !c.handoffOpen[worker.agentId];
      if (c.handoffOpen[worker.agentId] && !c.handoffModels) c.vscode.postMessage({ type: "handoff.models.request" });
      c.renderKey = undefined; c.render();
      c.detail.querySelector("#board-handoff-model")?.focus();
    }, "board-button");
    handoff.dataset.handoffWorker = worker.agentId;
    handoff.setAttribute("aria-expanded", String(Boolean(c.handoffOpen[worker.agentId])));
    handoff.disabled = Boolean(handing) || !movable.length;
    if (!movable.length) handoff.title = c.t("helperBoard.handoffNone");
    actions.append(handoff);
    section.append(actions);
    if (c.handoffOpen[worker.agentId] && movable.length) section.append(handoffForm(worker, movable, Boolean(handing)));
    if (c.workerNotice[worker.agentId]) { const notice = c.node("p", c.workerNotice[worker.agentId], "board-error board-worker-notice"); notice.setAttribute("role", "alert"); section.append(notice); }
    return section;
  }
  // Handoff form: the task (when several can move), a detected model other than the current one, and the reason.
  function handoffForm(worker, movable, busy) {
    const form = c.node("form", undefined, "board-command-form board-handoff-form");
    form.append(c.node("h4", c.t("helperBoard.handoffTitle")));
    const choice = (id, label, options, value) => {
      const field = c.node("label", label, "board-command-label");
      const select = c.node("select");
      select.id = id; field.htmlFor = id;
      for (const [optionValue, text] of options) { const option = c.node("option", text); option.value = optionValue; select.append(option); }
      if (value !== undefined) select.value = value;
      const wrap = c.node("span", undefined, "board-select");
      wrap.append(select, c.icon("M4 6l4 4 4-4"));
      form.append(field, wrap);
      return select;
    };
    const draft = c.handoffDrafts[worker.agentId] || {};
    const loop = choice("board-handoff-task", c.t("helperBoard.handoffTask"), movable.map(value => [value.entry.loopId, (value.task.title || value.task.id) + " · " + c.stateLabel(value.status)]), draft.loopId);
    const models = (c.handoffModels || []).filter(model => model.id !== worker.model);
    const model = choice("board-handoff-model", c.t("helperBoard.handoffModel"),
      models.length ? models.map(item => [item.id, item.id + " · " + item.provider]) : [["", c.t(c.handoffModels ? "helperBoard.handoffNoModels" : "helperBoard.handoffModelsLoading")]], draft.model);
    const reasonLabel = c.node("label", c.t("helperBoard.handoffReason"), "board-command-label");
    const reason = c.node("textarea");
    reason.id = "board-handoff-reason"; reasonLabel.htmlFor = reason.id;
    reason.rows = 2; reason.maxLength = 2000; reason.placeholder = c.t("helperBoard.handoffReasonPlaceholder");
    reason.value = draft.reason || "";
    const keep = () => { c.handoffDrafts[worker.agentId] = { loopId: loop.value, model: model.value, reason: reason.value }; };
    for (const element of [loop, model, reason]) element.addEventListener("input", keep);
    const send = c.button(c.t(busy ? "helperBoard.handoffing" : "helperBoard.handoffSend"), () => {}, "board-button is-primary");
    send.type = "submit";
    loop.disabled = model.disabled = reason.disabled = send.disabled = busy || !models.length;
    form.append(reasonLabel, reason);
    if (c.handoffModelsError) { const problem = c.node("p", c.t("helperBoard.handoffModelsFailed", c.handoffModelsError), "board-error"); problem.setAttribute("role", "alert"); form.append(problem); }
    // What the handoff does is a ? tip beside its button (Human 2026-12-03, message d9579d68), not a line above it.
    const submit = c.node("div", undefined, "board-handoff-submit");
    submit.append(globalThis.AgentFactoryComponents.helpTip(c.t("helperBoard.handoffNote"), { label: c.t("helpTip.label") }), send);
    form.append(submit);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const target = movable.find(value => value.entry.loopId === loop.value);
      if (!target || !model.value || !reason.value.trim() || send.disabled) { if (!reason.value.trim()) reason.focus(); return; }
      keep();
      workerAction({ type: "worker.handoff", agentId: target.entry.workAgentId, loopId: target.entry.loopId, toModel: model.value, reason: reason.value.trim() });
    });
    return form;
  }
  // Recorded handoffs from or to this worker, newest first: models, providers, the new session, reason and time.
  function handoffRecords(agentId) {
    const records = (c.state.projectTasks || []).flatMap(entry => (entry.handoffs || []).map(record => ({ ...record, entry })))
      .filter(record => record.fromAgentId === agentId || record.toAgentId === agentId)
      .sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || "")));
    if (!records.length) return undefined;
    const section = c.node("section", undefined, "board-block board-handoffs");
    section.append(c.node("h3", c.t("helperBoard.handoffs")));
    const items = c.node("ul", undefined, "board-commands");
    for (const record of records) {
      const item = c.node("li", undefined, "board-command");
      item.dataset.handoffId = record.id;
      const meta = c.node("div", undefined, "board-command-meta");
      meta.append(c.node("span", c.t(record.fromAgentId === agentId ? "helperBoard.handoffOut" : "helperBoard.handoffIn"), "board-command-kind"),
        c.node("span", c.t(record.actor === "human" ? "helperBoard.senderHuman" : record.actor === "main" ? "helperBoard.senderMain" : "helperBoard.senderUnknown")),
        c.timeLabel(undefined, record.createdAt));
      const task = record.entry.tasks?.find(value => value.id === record.taskId);
      item.append(meta,
        c.node("p", c.t("helperBoard.handoffLine", [record.fromModel || c.t("helperBoard.modelUnrecorded"), record.fromProvider].filter(Boolean).join(" · "),
          [record.toModel || c.t("helperBoard.modelUnrecorded"), record.toProvider].filter(Boolean).join(" · ")), "board-text"),
        c.node("p", [task?.title || record.taskId, record.fromAgentId + " → " + record.toAgentId].filter(Boolean).join(" · "), "board-identity"));
      if (record.reason) item.append(c.node("pre", record.reason, "board-command-text"));
      items.append(item);
    }
    section.append(items);
    return section;
  }
  function workerTaskButton(worker, value) {
    const item = c.button("", () => c.select(value.entry, value.task, worker.agentId), "board-worker-task");
    item.dataset.centerTask = value.entry.id + "/" + value.task.id;
    item.dataset.centerAgent = worker.agentId;
    item.append(c.node("span", value.task.title || value.task.id, "board-worker-task-title"), c.stateBadge(value.status), c.timeLabel(value.run, value.at));
    item.setAttribute("aria-label", [c.t("helperBoard.openTask"), value.task.title, c.stateLabel(value.status)].join(" · "));
    return item;
  }
  function workerResult(message) {
    const key = message.agentId + "/" + message.action;
    const sent = c.workerPending[key];
    c.workerPending = Object.fromEntries(Object.entries(c.workerPending).filter(([name]) => name !== key));
    c.workerNotice = { ...c.workerNotice, [message.agentId]: message.error && message.action !== "worker.command" ? c.t("helperBoard.workerActionFailed", message.error) : undefined };
    if (message.action === "worker.command") {
      c.state.centerCommandLog = commandLog().map(item => item.commandId !== message.commandId ? item
        : message.error ? { ...item, status: "failed", error: message.error } : { ...item, status: "accepted", ...(message.result?.runId ? { runId: message.result.runId } : {}), ...(message.result?.loopId ? { loopId: message.result.loopId } : {}) });
      if (!message.error) {
        // Only the field that sent the instruction is cleared.
        const command = commandLog().find(item => item.commandId === message.commandId);
        if (command?.kind === "rework") c.reworkDrafts[command.workflowId + "/" + command.taskId] = "";
      }
      c.persist(false);
    }
    // A completed handoff closes its form; the recorded handoff arrives with the next task refresh.
    if (message.action === "worker.handoff" && !message.error && !message.cancelled) {
      for (const agentId of Object.keys(c.handoffOpen)) if (c.handoffDrafts[agentId]?.loopId === sent?.loopId || agentId === message.agentId) { c.handoffOpen[agentId] = false; c.handoffDrafts[agentId] = undefined; }
    }
    c.renderKey = undefined; c.render();
    return sent;
  }
  // Card summary: what was asked, how far it got and what came back, shortened from recorded fields only.
  function taskSummary(task) {
    const work = c.latestRun((task.runs || []).filter(value => value.role === "work"));
    const facts = c.node("dl", undefined, "board-facts board-summary");
    const request = String(task.description || "").split("\n").map(line => line.replace(/^#+\s*/, "").trim()).find(Boolean) || task.title;
    const requestField = c.field(facts, c.t("helperBoard.summaryRequest"), request && request.length > 240 ? request.slice(0, 239) + "…" : request);
    if (task.description) requestField.title = task.description.slice(0, 2000);
    const progress = c.field(facts, c.t("helperBoard.summaryProgress"), c.t("helperBoard.summaryProgressLine", c.stateLabel(task.workStatus), c.verificationLabel(task)));
    if (Number.isInteger(task.userRevisionCount) && task.userRevisionCount > 0) progress.append(" · ", c.t("request.correctionNumber", task.userRevisionCount));
    if (work) progress.append(" · ", c.timeLabel(work));
    const line = work?.result?.availability === "recorded" ? c.app.boardResultLine(work.result.summary) : "";
    const result = c.field(facts, c.t("helperBoard.summaryResult"), line || (work ? c.resultSummary(work) : c.t("helperBoard.executionMissing")));
    if (work?.result?.availability === "error") result.classList.add("board-error");
    return facts;
  }
  // Rework preserves the ended task's identity. The host refuses it while the
  // worker runs something else, so a rework never lands in another task as an addition.
  function reworkBlock(entry, task, taskStatus) {
    if (!globalThis.AgentFactoryRunStatus.terminal.includes(taskStatus)) return undefined;
    const agentId = task.workAgentId || task.runs?.find(value => value.role === "work")?.agentId;
    const key = entry.id + "/" + task.id;
    const section = c.node("section", undefined, "board-block board-rework");
    section.dataset.reworkTask = key;
    const form = c.node("form", undefined, "board-command-form");
    const label = c.node("label", c.t("helperBoard.reworkTitle"), "board-command-label");
    const input = c.node("textarea");
    input.id = "board-rework-input"; label.htmlFor = input.id;
    input.rows = 3; input.maxLength = 20000; input.placeholder = c.t("helperBoard.reworkPlaceholder");
    input.value = c.reworkDrafts[key] || "";
    input.addEventListener("input", () => { c.reworkDrafts[key] = input.value; });
    const busy = Boolean(agentId) && (c.state.projectTasks || []).some(value => value.status === "active" && value.workAgentId === agentId);
    const sending = agentId && c.workerPending[agentId + "/worker.command"];
    const send = c.button(c.t(sending ? "helperBoard.commandSending" : "helperBoard.reworkSend"), () => {}, "board-button is-primary");
    send.type = "submit";
    input.disabled = send.disabled = !agentId || busy || Boolean(sending);
    const target = c.node("p", !agentId ? c.t("helperBoard.reworkNoWorker") : busy ? c.t("helperBoard.reworkBusy") : c.t("helperBoard.reworkTarget", agentId), "board-freshness board-command-target");
    form.append(label, input, target, send);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const text = input.value;
      if (!agentId || !text.trim() || send.disabled) return;
      const commandId = (globalThis.crypto?.randomUUID?.() || String(Date.now()) + "-" + Math.random().toString(16).slice(2)).replace(/[^A-Za-z0-9-]/g, "").slice(0, 64);
      c.state.centerCommandLog = [...commandLog(), { commandId, agentId, text, at: new Date().toISOString(), status: "sending", kind: "rework", sender: "human",
        taskTitle: task.title || task.id, workflowId: entry.id, taskId: task.id }].slice(-100);
      c.persist(false);
      const previousRun = c.latestRun((task.runs || []).filter(run => run.role === "work"));
      workerAction({ type: "worker.command", agentId, text, commandId, rework: { workflowId: entry.id, taskId: task.id,
        ...(previousRun?.runId ? { runId: previousRun.runId } : {}) } });
    });
    section.append(form);
    // This screen's correction instructions, with delivery state and their run in the same task.
    const sent = commandLog().filter(item => item.kind === "rework" && item.workflowId === entry.id && item.taskId === task.id).reverse();
    if (sent.length) {
      const items = c.node("ul", undefined, "board-commands");
      for (const command of sent) items.append(commandItem(command, ""));
      section.append(c.node("h4", c.t("helperBoard.reworkHistory")), items);
    }
    return section;
  }
  // Worker row: identity first, then the latest task's title as its summary, with the worker's most urgent state.
  // One row per worker, four columns: worker | title (its latest task) | that task's state | task history.
  // The row is not a button: it holds two controls, the worker (opens its detail) and the history button.
  function workerRowFor(worker, selected, place) {
    const item = c.node("div", undefined, "board-row board-worker-row");
    item.dataset.centerWorker = worker.agentId;
    item.setAttribute("role", "row");
    item.addEventListener("click", event => { if (!event.target.closest("button")) c.selectWorker(worker.agentId); });
    // Dropped on another worker, a dragged worker takes that place (display order only). While searching or filtering
    // some workers are hidden, so dragging waits until the full list is shown.
    const filteredList = Boolean(c.state.centerFilter?.search || c.selectedStatuses().length || c.state.centerFilter?.scope);
    item.draggable = !filteredList;
    item.dataset.dragState = filteredList ? "filtered" : "ready";
    if (filteredList) item.title = c.t("helperBoard.dragFiltered");
    item.addEventListener("dragstart", event => {
      c.dragWorker = { agentId: worker.agentId };
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-agent-factory-worker", worker.agentId);
      event.dataTransfer.setData("text/plain", worker.agentId);
      c.list.classList.add("is-dragging");
      item.classList.add("is-drag-source");
    });
    // Ending without a drop (Escape, or released outside a target) changes nothing.
    item.addEventListener("dragend", () => { c.dragWorker = undefined; c.list.classList.remove("is-dragging"); c.clearReorderMarks(); for (const target of c.list.querySelectorAll(".is-drop-target")) target.classList.remove("is-drop-target"); c.renderKey = undefined; c.render(); });
    const sameGroup = () => c.dragWorker && place?.group.includes(c.dragWorker.agentId);
    item.addEventListener("dragover", event => {
      if (!sameGroup()) return;
      if (c.dragWorker.agentId === worker.agentId) { event.preventDefault(); event.dataTransfer.dropEffect = "none"; c.clearReorderMarks(); item.classList.add("is-drag-source"); return; }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const box = item.getBoundingClientRect();
      const position = event.clientY > box.top + box.height / 2 ? "after" : "before";
      if (item.dataset.dropPosition === position) return;
      for (const other of c.list.querySelectorAll(".is-reorder-target")) if (other !== item) { other.classList.remove("is-reorder-target"); delete other.dataset.dropPosition; }
      item.classList.add("is-reorder-target");
      item.dataset.dropPosition = position;
    });
    item.addEventListener("dragleave", event => {
      if (item.contains(event.relatedTarget)) return;
      item.classList.remove("is-reorder-target");
      delete item.dataset.dropPosition;
    });
    item.addEventListener("drop", event => {
      if (!sameGroup()) return;
      event.preventDefault();
      const moving = c.dragWorker, after = item.dataset.dropPosition === "after";
      c.dragWorker = undefined; c.list.classList.remove("is-dragging"); c.clearReorderMarks();
      const next = c.app.boardReorder(place.group, c.workerOrder(), moving.agentId, worker.agentId, after, place.known);
      if (next) c.saveWorkerOrder(next);
    });
    // The worker stays marked while its detail or one of its tasks is open.
    item.setAttribute("aria-current", String(Boolean(selected?.agentId === worker.agentId && c.state.centerDetailOpen !== false)));
    if (worker.active.length) item.dataset.running = "true";
    // Column 1: the worker, named by the model that runs it. Clicking the model opens that worker's own session (the same
    // "run" open the task detail uses), bound to its exact agent/run; the agent ID stays the link key, on hover and in detail.
    const who = c.node("span", undefined, "board-worker-cell");
    who.setAttribute("role", "cell");
    const label = workerName(worker);
    // The session to open: the worker's most urgent open task with a run (running before waiting), else its latest.
    const session = worker.current.find(value => value.run) || worker.latest;
    const sessionRun = session.task.runs?.find(run => run.agentId === worker.agentId && run.runId === session.run?.runId) || session.run;
    const name = c.button(label + (worker.duplicate ? " · " + worker.duplicate : ""), () => c.openMessage(session.entry, session.task, "run", sessionRun),
      "board-row-title board-worker-model" + (worker.model ? "" : " is-unset"));
    name.dataset.openSession = worker.agentId;
    if (sessionRun) name.dataset.sessionRun = sessionRun.runId;
    // The host opens a session only through the recorded Main conversation; without it or a run the model says why.
    name.disabled = !sessionRun || !session.entry.mainAgentId;
    const sessionTitle = !sessionRun ? c.t("helperBoard.sessionNoRun") : !session.entry.mainAgentId ? c.t("helperBoard.sessionNoMain") : c.t("helperBoard.openModelSession");
    // The model occupies the second line below the role and its controls.
    name.replaceChildren(c.node("span", name.textContent, "board-model-label"));
    // A worker with running work is marked beside its model by the common status dot.
    if (worker.active.length) name.append(globalThis.AgentFactoryComponents.statusDot({ tone: "active", pulse: false }));
    name.title = sessionTitle + " · " + worker.agentId + (sessionRun ? "/" + sessionRun.runId : "");
    name.setAttribute("aria-label", sessionTitle + " · " + label + " · " + worker.agentId);
    const openSession = c.button("", () => c.openMessage(session.entry, session.task, "run", sessionRun), "board-icon-button board-session-open");
    openSession.dataset.openSession = worker.agentId;
    if (sessionRun) openSession.dataset.sessionRun = sessionRun.runId;
    openSession.disabled = name.disabled;
    openSession.hidden = name.disabled;
    const glyph = c.icon("M6 3H3.5A.5.5 0 0 0 3 3.5v9a.5.5 0 0 0 .5.5h9a.5.5 0 0 0 .5-.5V10M9 3h4v4M13 3 7.5 8.5");
    glyph.classList.add("board-open-glyph"); if (!openSession.hidden) openSession.append(glyph);
    openSession.title = sessionTitle + " · " + worker.agentId + (sessionRun ? "/" + sessionRun.runId : "");
    openSession.setAttribute("aria-label", sessionTitle + " · " + label + " · " + worker.agentId);
    // The recorded role (worker/expert/…) is read first, before the model; it is never guessed from the model.
    const controls = c.node("span", undefined, "board-worker-controls");
    controls.append(c.roleBadge(worker.run, worker.latest.task, worker.agentId), c.visibilityButton(worker.agentId), openSession);
    who.append(controls, name);
    // Column 2 starts with what the worker was assigned for; the current/latest task is on the line below.
    const title = c.node("span", undefined, "board-worker-title");
    title.setAttribute("role", "cell");
    const select = c.button("", () => c.selectWorker(worker.agentId), "board-worker-select");
    select.dataset.selectWorker = worker.agentId;
    const area = c.node("span", worker.purposeShort || c.t("helperBoard.purposeUnset"), "board-worker-area" + (worker.purposeShort ? "" : " is-empty"));
    select.append(area);
    select.setAttribute("aria-label", c.t("helperBoard.openWorker", label + " · " + worker.agentId, worker.primaryTitle || c.t("helperBoard.purposeUnset")));
    title.title = [worker.primaryTitle || c.t("helperBoard.purposeUnset"),
      worker.purpose && worker.purpose !== worker.primaryTitle && c.t("helperBoard.assignedFor") + ": " + worker.purpose,
      worker.purposeReason && c.t("helperBoard.purposeReason", worker.purposeReason)].filter(Boolean).join("\n");
    title.append(select);
    // Column 3: the worker's state now — its most urgent open task, otherwise its latest task's end state.
    const status = c.node("span", undefined, "board-worker-status");
    status.setAttribute("role", "cell");
    const badge = c.stateBadge(worker.status, c.stateLabel(worker.status));
    if (worker.status === "running" && worker.primary.run?.runId) {
      badge.dataset.workerMotionKey = JSON.stringify([worker.agentId, worker.primary.run.runId]);
    }
    const time = c.timeLabel(worker.primary.run, worker.primary.at);
    badge.title = [c.stateLabel(worker.status), time.title].filter(Boolean).join(" · ");
    const separator = c.node("span", "·", "board-status-separator"); separator.setAttribute("aria-hidden", "true");
    status.append(badge, separator, time);
    item.append(who, title, status);
    item.append(workerWork(worker));
    return item;
  }
  function workerName(worker) {
    return worker.model || (worker.provider ? c.t("helperBoard.providerDefault", worker.provider) : c.t("helperBoard.modelUnrecorded"));
  }
  // Work request (request.md) and work report (result.md) of one exact agent/run, by name; a missing one says so.
  function workerDocuments(worker, value, run) {
    const documents = c.node("span", undefined, "board-worker-docs");
    for (const kind of ["request", "result"]) {
      const recorded = run?.[kind]?.availability === "recorded";
      const name = c.t(kind === "request" ? "helperBoard.requestDoc" : "helperBoard.reportDoc");
      if (recorded) {
        const open = c.button(name, () => c.openMessage(value.entry, value.task, kind, run), "board-link board-worker-doc");
        open.dataset.document = kind;
        open.dataset.documentRun = run.agentId + "/" + run.runId;
        open.title = c.t(kind === "request" ? "helperBoard.openRequest" : "helperBoard.openReport") + " · " + run.agentId + "/" + run.runId;
        open.setAttribute("aria-label", c.t(kind === "request" ? "helperBoard.openRequest" : "helperBoard.openReport") + " · " + (value.task.title || value.task.id));
        documents.append(open);
      } else {
        // A report not yet written by an open task is "not yet"; otherwise the document is honestly missing.
        const pending = kind === "result" && ["running", "waiting", "blocked", "decision", "verifying"].includes(value.status) && run?.result?.availability !== "error";
        const missing = c.node("span", c.t(kind === "request" ? "helperBoard.requestMissing" : pending ? "helperBoard.reportPending" : "helperBoard.reportMissing"), "board-worker-doc is-missing");
        missing.dataset.document = kind;
        documents.append(missing);
      }
    }
    return documents;
  }
  // Last recorded activity of the row's task, plus failed loops the team records still hold for this worker.
  function activityCell(worker) {
    const when = c.node("span", undefined, "board-worker-line-state");
    const failed = worker.team?.failed?.length || 0;
    if (failed) { const chip = c.node("span", c.t("helperBoard.teamFailed", failed), "board-worker-failed"); chip.title = worker.team.failed.map(item => item.title || item.taskId).filter(Boolean).join("\n"); when.append(chip); }
    return when;
  }
  // Only the exact running run's recorded provider phase can supply activity. Commentary is deliberately excluded.
  // Its latest timeline action, when the run recorded one, is worded exactly as the session view's row for it.
  function liveWorkerActivity(agentId, runId, taskStatus) {
    const worker = c.state.team?.status === "ok" ? c.state.team.workers.find(value => value.agentId === agentId) : undefined;
    const run = worker?.latestRun;
    if (!run || run.runId !== runId || run.status !== "running" || !["running", "verifying"].includes(taskStatus)) return undefined;
    const key = typeof run.progressKey === "string" && /^[a-z0-9_.-]+$/i.test(run.progressKey) ? run.progressKey : "ui.working";
    return { text: c.t(key), active: true, status: run.status, action: liveAction(run.liveActivity) };
  }
  // A host activity entry as one row line; anything malformed is dropped, never guessed.
  function liveAction(value) {
    const rows = globalThis.agentFactoryActivityRows;
    if (!rows?.headline || !value || typeof value !== "object" || !["command", "file", "tool"].includes(value.category)
      || !globalThis.AgentFactoryRunStatus.eventPhases.includes(value.phase) || typeof value.text !== "string") return undefined;
    const event = { category: value.category, phase: value.phase, text: value.text };
    if (typeof value.title === "string") event.title = value.title;
    if (typeof value.kind === "string") event.kind = value.kind;
    for (const field of ["target", "scope"]) if (typeof value[field] === "string" && value[field]) event[field] = value[field];
    for (const field of ["lineStart", "lineEnd", "durationMs"]) if (Number.isSafeInteger(value[field]) && value[field] >= 0) event[field] = value[field];
    if (Number.isSafeInteger(value.exitCode) && value.exitCode !== 0) event.exitCode = value.exitCode;
    const line = rows.headline(event, c.t);
    return line?.text ? line : undefined;
  }
  // Lines under the row, each laid on the list's four columns: kind under the worker, text at the title column, a state
  // at the status column, and that exact run's request · report at the task-history column.
  // First the row's own task: "Result · <its outcome>" when it ended, "Now" with its documents while it is open; its title
  // and state are the row's, so they are not repeated. Then every other open task of the worker, one line each.
  function workerWork(worker) {
    const runOf = value => value.task.runs?.find(item => item.agentId === worker.agentId && item.runId === value.run?.runId) || value.run;
    const work = c.node("div", undefined, "board-worker-work");
    work.setAttribute("role", "cell");
    work.setAttribute("aria-colspan", "2");
    const line = (value, kind) => {
      const item = c.node("div", undefined, "board-worker-line " + (kind === "helperBoard.workResult" ? "is-ended" : "is-current"));
      item.dataset.lineTask = value.entry.id + "/" + value.task.id;
      // "Now" tells an open task's line; a finished task's line is the row's own result and needs no repeated "Result ·".
      if (value !== worker.primary && kind !== "helperBoard.workResult") item.append(c.node("span", c.t(kind), "board-worker-kind"));
      return item;
    };
    const cell = (className, ...children) => { const value = c.node("span", undefined, className); value.append(...children); return value; };
    const primary = worker.primary;
    const primaryLine = line(primary, worker.current.includes(primary) ? "helperBoard.workCurrent" : "helperBoard.workResult");
    const taskTitle = primary.task.title || c.t("helperBoard.purposeUnset");
    const purpose = c.node("span", taskTitle, "board-worker-purpose" + (primary.task.title ? "" : " is-empty"));
    purpose.title = taskTitle;
    let context, currentActivity;
    if (!worker.current.includes(primary)) {
      const run = primary.task.runs?.find(item => item.role === "work" && item.agentId === worker.agentId) || primary.run;
      primaryLine.dataset.resultTask = primary.entry.id + "/" + primary.task.id;
      const recorded = run?.result?.availability === "recorded";
      context = recorded ? [run.result.highlight, run.result.summary].filter(Boolean).join("\n") || c.resultSummary(run)
        : run?.result?.availability === "error" ? c.resultSummary(run) : c.t("helperBoard.resultUncollected");
    } else {
      const run = runOf(primary);
      currentActivity = liveWorkerActivity(worker.agentId, run?.runId, primary.status);
      if (currentActivity) primaryLine.classList.add("has-activity");
      context = [currentActivity?.text, waitReason(worker, primary)].filter(Boolean).join("\n");
    }
    primaryLine.title = [taskTitle, context].filter(Boolean).join("\n");
    purpose.title = primaryLine.title;
    // A running worker's line says what it is doing now; without a recorded action it keeps the task title.
    const action = currentActivity?.action;
    if (action) {
      const glyph = globalThis.AgentFactoryIcons.activityIcon(action.kind, "board-activity-icon");
      purpose.className = "board-worker-purpose board-worker-action";
      purpose.dataset.activityKind = action.kind;
      purpose.dataset.activityPhase = action.phase;
      purpose.replaceChildren(glyph, c.node("span", action.text, "board-activity-text"));
      purpose.title = action.full || action.text;
    }
    primaryLine.append(cell("board-worker-line-main", purpose), activityCell(worker));
    work.append(primaryLine);
    for (const value of worker.current.filter(item => item !== primary)) {
      const other = line(value, "helperBoard.workCurrent");
      const open = c.button("", () => c.select(value.entry, value.task, worker.agentId), "board-worker-task");
      open.dataset.centerTask = value.entry.id + "/" + value.task.id;
      open.dataset.centerAgent = worker.agentId;
      open.append(c.node("span", c.app.boardPurpose(value.task.title) || value.task.id, "board-worker-task-title"));
      open.title = value.task.title || value.task.id;
      open.setAttribute("aria-label", [c.t("helperBoard.openTask"), value.task.title, c.stateLabel(value.status)].join(" · "));
      other.append(cell("board-worker-line-main", open), cell("board-worker-line-state", c.stateBadge(value.status), c.timeLabel(value.run, value.at)));
      work.append(other);
    }
    // The kind label ("Now ·") leads its line's text so the text starts on the title column.
    for (const item of work.children) { const kind = item.querySelector(":scope > .board-worker-kind"); if (kind) item.querySelector(":scope > .board-worker-line-main").prepend(kind); }
    return work;
  }
  // Reading position: the first visible list item (and the ones after it) with its offset from the list's top. After a
  // re-render the same item is put back at the same offset; if it is gone, the next one that still exists takes its place.
  const anchorKey = element => element.dataset.centerWorker ? "worker:" + element.dataset.centerWorker : element.dataset.teamWorker ? "team:" + element.dataset.teamWorker
    : element.dataset.centerTask ? "task:" + element.dataset.centerTask : element.dataset.centerGroup ? "group:" + element.dataset.centerGroup : "";
  const anchorSelector = key => {
    const [kind, ...rest] = key.split(":"); const value = CSS.escape(rest.join(":"));
    return kind === "worker" ? "[data-center-worker=\"" + value + "\"]" : kind === "team" ? "[data-team-worker=\"" + value + "\"]"
      : kind === "task" ? ".board-card[data-center-task=\"" + value + "\"]" : ".board-section-toggle[data-center-group=\"" + value + "\"]";
  };
  function listAnchor() {
    if (!c.list.scrollTop) return undefined;
    const top = c.list.getBoundingClientRect().top;
    const items = [...c.list.querySelectorAll("[data-center-worker], [data-team-worker], .board-card[data-center-task], .board-section-toggle[data-center-group]")];
    const index = items.findIndex(item => item.getBoundingClientRect().bottom > top + 1);
    if (index < 0) return undefined;
    // Each key keeps its own offset, so a following item that takes over stays where it was on screen.
    return items.slice(index, index + 40).map(item => [anchorKey(item), item.getBoundingClientRect().top - top]).filter(([key]) => key);
  }
  function restoreListAnchor(anchor, fallback) {
    if (!anchor) { c.list.scrollTop = fallback; return; }
    for (const [key, offset] of anchor) {
      const element = c.list.querySelector(anchorSelector(key));
      if (!element) continue;
      c.list.scrollTop += element.getBoundingClientRect().top - c.list.getBoundingClientRect().top - offset;
      return;
    }
    c.list.scrollTop = fallback;
  }
  // Why a worker waits, from the recorded holds (team roster) or its task state; nothing is estimated.
  function waitReason(worker, value) {
    const holds = worker.team?.holds || [];
    if (holds.some(hold => hold.kind === "waiting-human") || value?.status === "decision") return c.t("helperBoard.waitHuman");
    if (value?.status === "blocked") return c.t("helperBoard.waitBlocked");
    if (holds.some(hold => hold.kind === "queued") || value?.status === "waiting") return c.t("helperBoard.waitQueued");
    if (worker.team?.availability === "uncertain") return c.t("helperBoard.waitUncertain");
    if (value?.status === "running" || worker.team?.availability === "busy") return c.t("helperBoard.waitRunning");
    return "";
  }
  const TRIGGERS = ["initial", "revision", "user-revision", "verification-revision", "integration-repair", "steering", "decision-answer", "receipt-recovery", "handoff", "verification", "untracked"];
  const triggerLabel = trigger => TRIGGERS.includes(trigger) ? c.t("helperBoard.trigger." + trigger) : trigger || c.t("helperBoard.unrecorded");
  // Request, report and receipt of one exact run from the team records; a run that never wrote one says so.
  function teamDocuments(agentId, run, title) {
    const documents = c.node("span", undefined, "board-worker-docs board-team-docs");
    for (const [kind, label, presence] of [["request", "helperBoard.requestDoc", "present"], ["result", "helperBoard.reportDoc", run.report], ["receipt", "helperBoard.receiptDoc", run.receipt]]) {
      if (presence === "missing" || presence === "pending") {
        const missing = c.node("span", c.t(kind === "result" ? (presence === "pending" ? "helperBoard.reportPending" : "helperBoard.reportMissing") : "helperBoard.receiptMissing"), "board-worker-doc is-missing");
        missing.dataset.document = kind; documents.append(missing); continue;
      }
      const open = c.button(c.t(label), () => c.vscode.postMessage({ type: "team.run.open", agentId, runId: run.runId, document: kind }), "board-link board-worker-doc");
      open.dataset.document = kind; open.dataset.documentRun = agentId + "/" + run.runId;
      open.setAttribute("aria-label", c.t(label) + " · " + (title || run.runId));
      documents.append(open);
    }
    return documents;
  }
  // A worker known only from team records: role, its recorded model, its latest run state and time, and that run's files.
  function teamOnlyRow(item) {
    const row = c.node("div", undefined, "board-row board-worker-row board-team-only");
    row.dataset.teamWorker = item.agentId;
    row.setAttribute("role", "row");
    const role = c.node("span", item.role === "verification" ? c.t("ui.verification.role") : c.PROFILE_ROLES[item.workProfile] ? c.t("flow.role." + c.PROFILE_ROLES[item.workProfile]) : c.t("flow.role.unavailable"), "board-role");
    if (c.PROFILE_ROLES[item.workProfile]) role.dataset.agentRole = c.PROFILE_ROLES[item.workProfile]; else role.dataset.unrecorded = "true";
    const model = item.latestRun?.model || item.model || item.lastModel;
    const name = c.node("span", undefined, "board-worker-model" + (model ? "" : " is-unset"));
    name.append(c.node("span", model || c.t("helperBoard.modelUnrecorded"), "board-model-label"));
    name.title = item.agentId;
    const controls = c.node("span", undefined, "board-worker-controls");
    controls.append(role, c.visibilityButton(item.agentId));
    const cellOne = c.node("span", undefined, "board-worker-cell"); cellOne.setAttribute("role", "cell"); cellOne.append(controls, name);
    const title = c.node("span", undefined, "board-worker-title"); title.setAttribute("role", "cell");
    const select = c.button(item.agentId, () => c.selectWorker(item.agentId), "board-worker-select");
    select.dataset.selectWorker = item.agentId;
    select.setAttribute("aria-label", c.t("helperBoard.openWorker", model || item.agentId, item.agentId));
    title.append(select);
    const status = c.node("span", undefined, "board-worker-status"); status.setAttribute("role", "cell");
    const value = c.app.boardActivity(item.latestRun);
    const badge = c.stateBadge(item.availability === "waiting-human" ? "decision" : value, item.availability === "waiting-human" ? c.stateLabel("decision") : c.stateLabel(value));
    if (badge.dataset.status === "running" && item.latestRun?.runId) {
      badge.dataset.workerMotionKey = JSON.stringify([item.agentId, item.latestRun.runId]);
    }
    status.append(badge);
    if (item.latestRun) { const separator = c.node("span", "·", "board-status-separator"); separator.setAttribute("aria-hidden", "true"); status.append(separator, c.timeLabel(item.latestRun)); }
    row.append(cellOne, title, status);
    if (item.latestRun) {
      const work = c.node("div", undefined, "board-worker-work"); work.setAttribute("role", "cell");
      const currentActivity = liveWorkerActivity(item.agentId, item.latestRun.runId, value);
      const line = c.node("div", undefined, "board-worker-line " + (currentActivity ? "is-current has-activity" : "is-ended"));
      const main = c.node("span", undefined, "board-worker-line-main");
      if (currentActivity) {
        const action = currentActivity.action;
        const activity = c.node("span", action ? undefined : currentActivity.text, "board-worker-activity is-active" + (action ? " board-worker-action" : ""));
        activity.dataset.activityStatus = currentActivity.status;
        activity.prepend(globalThis.AgentFactoryComponents.statusDot({ tone: "active" }));
        if (action) {
          const glyph = globalThis.AgentFactoryIcons.activityIcon(action.kind, "board-activity-icon");
          activity.dataset.activityKind = action.kind; activity.dataset.activityPhase = action.phase;
          activity.append(glyph, c.node("span", action.text, "board-activity-text"));
          activity.title = action.full || action.text;
        }
        activity.setAttribute("aria-label", c.t("flow.activity.label", action ? action.text : currentActivity.text));
        main.append(activity);
      } else main.append(c.node("span", c.t("helperBoard.teamLatestRun", triggerLabel(item.latestRun.trigger)), "board-worker-summary"));
      const when = c.node("span", undefined, "board-worker-line-state");
      line.append(main, when);
      work.append(line); row.append(work);
    }
    return row;
  }
  // One task → run history for the worker: current work apart from the earlier tasks, newest first. A task recorded in the
  // project records opens its task detail; its runs come from the team records when they are read (trigger, state, model,
  // time and that run's own request, report and receipt), otherwise that task's own run documents.
  function workerHistorySection(worker) {
    const section = c.node("section", undefined, "board-block board-worker-history-block board-team-history");
    section.tabIndex = -1;
    section.append(c.node("h3", c.t("helperBoard.workHistory")));
    let team, note;
    if (c.state.team?.status === "ok") {
      // Re-read when the worker's recorded latest run changes.
      const latest = worker.team?.latestRun;
      c.requestTeamHistory(worker.agentId, JSON.stringify([latest?.runId, latest?.status, latest?.updatedAt, worker.team?.runCount]));
      const value = c.teamHistory[worker.agentId]?.history;
      if (!value) note = globalThis.AgentFactoryLoading.indicator(c.t("helperBoard.loading"), "board-freshness");
      else if (value.status === "ok") team = value;
      else note = value.status === "unsupported" ? c.node("p", c.t("helperBoard.teamUnsupported"), "board-freshness") : c.node("p", c.t("helperBoard.teamError", value.error), "board-error");
    } else if (c.state.team?.status === "unsupported") note = c.node("p", c.t("helperBoard.teamUnsupported"), "board-freshness");
    else if (c.state.team?.status === "error") note = c.node("p", c.t("helperBoard.teamError", c.state.team.error), "board-error");
    const openStates = ["current", "queued", "waiting-human", "running"];
    const teamTasks = new Map((team?.tasks || []).map(task => [(task.workflowId || "") + "/" + (task.taskId || ""), task]));
    const items = worker.rows.map(value => { const key = value.entry.id + "/" + value.task.id; return { key, row: value, team: teamTasks.get(key), current: worker.active.includes(value) }; });
    const known = new Set(items.map(item => item.key));
    items.push(...[...teamTasks].filter(([key]) => !known.has(key)).map(([key, task]) => ({ key, team: task, current: openStates.includes(task.state) }))
      .sort((left, right) => String(right.team.lastActivityAt || "").localeCompare(String(left.team.lastActivityAt || ""))));
    const runsOf = item => item.team?.runs?.length ? item.team.runs : item.row ? (item.row.task.runs || []).filter(run => run.agentId === worker.agentId) : [];
    if (items.length) section.append(c.node("p", c.t("helperBoard.teamTotals", items.length, items.reduce((sum, item) => sum + runsOf(item).length, 0)), "board-freshness board-history-totals"));
    const chosen = c.state.centerSelection;
    const entry = item => {
      const element = c.node("div", undefined, item.current ? "board-history-entry is-current" + (item.row ? " board-running-task" : "") : "board-history-entry board-worker-history-item");
      element.dataset.historyTask = item.key;
      if (item.row && chosen?.workflowId === item.row.entry.id && chosen?.taskId === item.row.task.id) element.classList.add("is-selected");
      if (item.row) element.append(workerTaskButton(worker, item.row));
      else {
        const head = c.node("div", undefined, "board-worker-task board-team-task-head");
        const taskState = teamTaskState(item.team.state);
        head.append(c.node("span", item.team.title || item.team.taskId || c.t("helperBoard.unrecorded"), "board-worker-task-title"), c.stateBadge(taskState, c.stateLabel(taskState)), c.timeLabel(undefined, item.team.lastActivityAt));
        element.append(head);
      }
      if (item.team?.runs?.length) {
        const runs = c.node("ol", undefined, "board-team-runs");
        for (const run of item.team.runs) {
          const line = c.node("li", undefined, "board-team-run");
          line.dataset.teamRun = run.runId;
          const meta = c.node("span", undefined, "board-team-run-meta");
          meta.append(c.node("span", triggerLabel(run.trigger), "board-team-trigger"), c.stateBadge(c.app.boardActivity(run)), c.node("span", run.model || c.t("helperBoard.modelUnrecorded"), "board-model" + (run.model ? "" : " is-unset")), c.timeLabel(run));
          if (Number.isInteger(run.userRevisionNumber)) meta.append(c.node("span", c.t("request.correctionNumber", run.userRevisionNumber)));
          if (Number.isInteger(run.attempt) && run.attempt > 1) meta.append(c.node("span", c.t("request.attempt", run.attempt)));
          meta.title = run.runId;
          line.append(meta, teamDocuments(worker.agentId, run, item.team.title));
          runs.append(line);
        }
        element.append(runs);
      } else if (item.row) element.append(workerDocuments(worker, item.row, item.row.task.runs?.find(run => run.agentId === worker.agentId && run.runId === item.row.run?.runId) || item.row.run));
      return element;
    };
    const current = items.filter(item => item.current), past = items.filter(item => !item.current);
    if (current.length) {
      const group = c.node("div", undefined, "board-team-group board-history-current");
      group.append(c.node("h4", c.t("helperBoard.teamCurrent", current.length)));
      for (const item of current) group.append(entry(item));
      section.append(group);
    }
    const group = c.node("div", undefined, "board-team-group");
    if (current.length || past.length) group.append(c.node("h4", c.t("helperBoard.teamPast", past.length)));
    const tasks = c.node("div", undefined, "board-links board-worker-tasks");
    for (const item of past) tasks.append(entry(item));
    if (!items.length) tasks.append(c.node("p", c.t("helperBoard.noWorkerTasks"), "board-text"));
    group.append(tasks);
    section.append(group);
    if (note) section.append(note);
    return section;
  }
  const teamTaskState = value => ({ current: "running", running: "running", queued: "waiting", "waiting-human": "decision", completed: "completed", failed: "failed", cancelled: "cancelled" })[value] || "unknown";
  function workerListHeader() {
    const head = c.node("div", undefined, "board-worker-head");
    head.setAttribute("role", "row");
    for (const key of ["helperBoard.columnWorker", "helperBoard.columnTitle", "helperBoard.columnStatus"]) {
      const cell = c.node("span", key ? c.t(key) : ""); cell.setAttribute("role", "columnheader"); head.append(cell);
    }
    return head;
  }

  // Board columns follow the recorded task states; blocked and decision share a column but keep their own labels.
  const columns = globalThis.AgentFactoryRunStatus.helperBoard.columns; c.columns = columns;
  function cardFor(value, selected) {
    const { entry, task } = value;
    const card = c.button("", () => c.select(entry, task), "board-card");
    card.dataset.centerTask = entry.id + "/" + task.id;
    card.setAttribute("aria-current", String(selected?.workflowId === entry.id && selected?.taskId === task.id));
    const work = task.runs?.find(run => run.role === "work") || value.run;
    const agents = [...new Set([task.workAgentId, task.verificationAgentId, ...(task.runs || []).map(run => run.agentId)].filter(Boolean))];
    const title = c.node("span", task.title || task.id, "board-card-title");
    title.title = task.title || task.id;
    const meta = c.node("span", undefined, "board-card-meta");
    meta.append(c.roleBadge(work, task));
    const owner = c.node("span", agents.join(" · ") || c.t("helperBoard.unassigned"), agents.length ? "board-identity" : "board-unassigned");
    owner.title = owner.textContent;
    const result = c.node("span", work ? c.resultSummary(work) : c.t("helperBoard.executionMissing"), "board-card-result");
    if (work?.result?.availability === "error") result.classList.add("board-error");
    const footer = c.node("span", undefined, "board-card-footer");
    const state = c.stateBadge(value.status, c.stateLabel(value.status), c.t("helperBoard.status." + value.status));
    footer.append(state, c.timeLabel(work, value.at));
    card.append(title, meta, owner, result, footer);
    card.setAttribute("aria-label", [task.title, c.stateLabel(value.status), agents.join(" ") || c.t("helperBoard.unassigned")].join(" · "));
    return card;
  }
  function groupHeader(key, label, count, open, extra) {
    const toggle = c.button("", () => {
      c.state.centerCollapsed = { ...c.state.centerCollapsed, [key]: open };
      c.renderKey = undefined; c.render(); c.persist(false);
      [...c.list.querySelectorAll(".board-section-toggle")].find(value => value.dataset.centerGroup === key)?.focus();
    }, "board-section-toggle");
    toggle.dataset.centerGroup = key;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.append(c.icon("M6 3l5 5-5 5"), c.node("span", label), c.node("span", String(count), "board-count"));
    if (extra) toggle.append(c.node("span", extra, "board-group-summary"));
    return toggle;
  }
};
