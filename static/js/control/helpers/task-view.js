// Helper board, 작업 흐름: a task's detail, the supervision report
// and the request dialog. `c` is the view board.js builds: its shared state and functions, with this file's added.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.boardFlowView = function (c) {
  "use strict";
  c.renderDetail = renderDetail; c.requestSupervision = requestSupervision; c.supervisionResult = supervisionResult;
  c.handoffModelsResult = handoffModelsResult; c.renderSupervision = renderSupervision; c.requestView = requestView;
  function renderDetail(entry, task, assignments) {
    c.detail.replaceChildren();
    delete c.detail.dataset.workerId;
    delete c.detail.dataset.workflowId; delete c.detail.dataset.taskId;
    if (!entry || !task) return;
    const workers = c.state.centerView === "workers";
    const selectedAgent = workers ? c.state.centerSelection?.agentId : undefined;
    c.detail.dataset.workflowId = entry.id;
    c.detail.dataset.taskId = task.id;
    const runs = (task.runs || []).filter(run => !selectedAgent || run.agentId === selectedAgent);
    const run = workers ? c.latestRun(runs) : c.latestRun(runs.filter(value => value.role === "work")) || runs[0];
    const header = c.node("header", undefined, "board-detail-header");
    const back = c.button("", c.returnToList, "board-icon-button board-close");
    back.setAttribute("aria-label", c.t("helperBoard.returnList")); back.title = c.t("helperBoard.returnList");
    back.append(c.icon("M4 4l8 8M12 4l-8 8"));
    const titleRow = c.node("div", undefined, "board-detail-title");
    titleRow.append(c.node("h2", task.title || task.id), back);
    const meta = c.node("div", undefined, "board-detail-meta");
    const taskStatus = c.app.boardStatus(entry, task);
    meta.append(c.roleBadge(run, task, selectedAgent), c.node("span", run?.model || c.t("flow.model.unavailable"), "board-model"),
      workers ? c.stateBadge(c.app.boardAssignment(task, run)) : c.stateBadge(taskStatus, c.stateLabel(taskStatus), c.t("helperBoard.status." + taskStatus)),
      c.timeLabel(workers ? run : c.latestRun(task.runs), entry.updatedAt));
    if (Number.isInteger(task.userRevisionCount) && task.userRevisionCount > 0) meta.append(c.node("span", c.t("request.correctionNumber", task.userRevisionCount)));
    header.append(titleRow, meta);
    c.detail.append(header);
    const controls = c.node("div", undefined, "board-actions");
    if (workers && selectedAgent) controls.append(c.button(c.t("helperBoard.backToWorker"), () => c.selectWorker(selectedAgent), "board-button"));
    controls.append(c.button(c.t(workers ? "helperBoard.taskDetail" : "helperBoard.workerDetail"), () => {
      c.state.centerFilter = {};
      const agentId = workers ? undefined : run?.agentId || task.workAgentId;
      c.state.centerSelection = { workflowId: entry.id, taskId: task.id, ...(agentId ? { agentId } : {}) };
      c.changeView(workers ? "tasks" : "workers");
      c.detail.focus();
    }, "board-button"));
    for (const target of ["chat", "records"]) {
      const action = c.button(c.t("helperBoard." + target), () => c.openMessage(entry, task, target), "board-button");
      action.disabled = target === "records" ? !entry.loopId : !entry.mainAgentId;
      controls.append(action);
    }
    controls.append(c.button(c.t("helperBoard.feedback"), () => c.openMessage(entry, task, "feedback"), "board-button"));
    c.detail.append(controls, c.taskSummary(task));
    const facts = c.node("dl", undefined, "board-facts");
    if (workers) c.field(facts, c.t("helperBoard.workers"), selectedAgent, "board-identity");
    c.field(facts, c.t("helperBoard.workState"), c.stateLabel(task.workStatus));
    c.field(facts, c.t("helperBoard.verificationState"), c.verificationLabel(task));
    c.field(facts, c.t("helperBoard.integrationState"), c.integrationSummary(task));
    if (workers) c.field(facts, c.t("helperBoard.activity"), run ? c.stateLabel(c.app.boardActivity(run)) : undefined);
    c.field(facts, c.t("helperBoard.scope"), entry.mainAgentId, "board-identity");
    const updated = c.field(facts, c.t("helperBoard.updated"), c.app.boardRelative(entry.updatedAt, Date.now(), c.language));
    updated.title = c.absolute(entry.updatedAt);
    c.detail.append(facts);
    if (task.commands?.length) {
      const items = c.node("ul", undefined, "board-commands");
      for (const command of task.commands) items.append(c.commandItem(command, ""));
      c.block(c.t("helperBoard.commands"), items);
    }
    const rework = c.reworkBlock(entry, task, taskStatus);
    if (rework) c.detail.append(rework);
    if (!runs.length) c.block(c.t("helperBoard.result"), c.node("p", c.t("helperBoard.unrecorded"), "board-text"));
    for (const value of workers ? runs.slice().reverse() : runs) c.detail.append(c.runBlock(entry, task, value, workers, !workers || runs.length > 1));
    const others = workers && selectedAgent ? assignments.filter(value => value.agentId === selectedAgent && !(value.entry.id === entry.id && value.task.id === task.id)) : [];
    if (others.length) {
      const other = c.node("div", undefined, "board-links");
      for (const value of others) other.append(c.button(value.task.title || value.task.id, () => c.select(value.entry, value.task, selectedAgent), "board-link"));
      c.block(c.t("helperBoard.otherAssignments", others.length), other);
    }
    const description = c.disclosure(JSON.stringify(["request", entry.id, task.id]), c.t("helperBoard.request"), false);
    description.append(c.node("pre", task.description || c.t("helperBoard.unrecorded")));
    const criteria = c.disclosure(JSON.stringify(["criteria", entry.id, task.id]), c.t("helperBoard.success"), false);
    criteria.append(c.node("pre", task.completionCriteria || c.t("helperBoard.unrecorded")));
    c.detail.append(description, criteria);
    const allocation = task.allocation;
    const assignment = c.disclosure(JSON.stringify(["allocation", entry.id, task.id]), c.t("helperBoard.assignment"), false);
    const allocationFacts = c.node("dl", undefined, "board-facts");
    assignment.append(allocationFacts);
    if (allocation) {
      c.field(allocationFacts, c.t("helperBoard.assignment"), [allocation.profile?.id, allocation.profile?.reason, allocation.session?.strategy, allocation.session?.reason].filter(Boolean).join(" · "));
      c.field(allocationFacts, c.t("helperBoard.boundary"), allocation.writeScopeReason);
      c.field(allocationFacts, c.t("helperBoard.parallel"), allocation.parallelCandidate === true ? c.t("helperBoard.candidate") : c.t("helperBoard.sequential"));
      const dependencies = c.node("div", undefined, "board-links");
      for (const dependency of allocation.dependencies || []) {
        const label = [dependency.taskId, dependency.source, dependency.revision, dependency.capturedAt, c.t(dependency.confirmed ? "helperBoard.confirmed" : "helperBoard.unconfirmed")].filter(Boolean).join(" · ");
        const predecessor = entry.tasks.find(value => value.id === dependency.taskId);
        dependencies.append(predecessor ? c.button(label, () => c.select(entry, predecessor, workers ? predecessor.workAgentId : undefined), "board-link") : c.node("p", label, "board-text"));
      }
      if (!(allocation.dependencies || []).length) dependencies.append(c.node("p", c.t("helperBoard.none"), "board-text"));
      assignment.append(c.node("h4", c.t("helperBoard.dependencies")), dependencies);
      for (const [key, label] of [["inputs", "helperBoard.sources"], ["sharedResources", "helperBoard.ownership"]]) {
        assignment.append(c.node("h4", c.t(label)));
        const records = allocation[key] || [];
        if (!records.length) assignment.append(c.node("p", c.t("helperBoard.none"), "board-text"));
        for (const record of records) assignment.append(c.node("p", Object.entries(record).map(([key, value]) => key + ": " + value).join(" · "), "board-text"));
      }
    } else c.field(allocationFacts, c.t("helperBoard.assignment"), undefined);
    c.detail.append(assignment);
    const identity = c.disclosure(JSON.stringify(["identity", entry.id, task.id]), c.t("helperBoard.identity"), false);
    identity.append(c.node("pre", ["workflow: " + entry.id, "task: " + task.id, "brief: " + (entry.title || c.t("helperBoard.unrecorded")),
      "loop: " + (entry.loopId || c.t("helperBoard.unrecorded")), "main: " + (entry.mainAgentId || c.t("helperBoard.unrecorded")),
      "createdAt: " + (entry.createdAt || c.t("helperBoard.unrecorded")), "updatedAt: " + (entry.updatedAt || c.t("helperBoard.unrecorded")),
      c.t("helperBoard.issues")].join("\n")));
    c.detail.append(identity);
  }
  function requestSupervision() {
    if (c.supervision?.loading) return;
    c.state.centerSelection = { supervision: true };
    c.state.centerDetailOpen = true;
    c.supervision = { ...c.supervision, loading: true, error: undefined };
    c.vscode.postMessage({ type: "supervision.request" });
    c.renderKey = undefined; c.render(); c.persist(false);
    c.detail.focus();
  }
  function supervisionResult(message) {
    c.supervision = message.error ? { ...c.supervision, loading: false, error: message.error }
      : { loading: false, report: message.report && typeof message.report === "object" ? message.report : undefined, receivedAt: Date.now() };
    c.renderKey = undefined; c.render();
  }
  function handoffModelsResult(message) {
    c.handoffModels = Array.isArray(message.models) ? message.models.filter(item => item && typeof item.id === "string") : [];
    c.handoffModelsError = message.error;
    c.renderKey = undefined; c.render();
  }
  const VERDICTS = ["decision-needed", "stuck", "delayed", "normal"];
  // The verdict's dot reuses the task status colours: decision and delay warn, stuck is an error, normal is running work.
  const VERDICT_DOT = { "decision-needed": "decision", stuck: "failed", delayed: "blocked", normal: "running" };
  function durationText(seconds) {
    if (typeof seconds !== "number") return c.t("helperBoard.unrecorded");
    return seconds < 60 ? c.t("duration.seconds", Math.floor(seconds)) : seconds < 3600 ? c.t("flow.duration.minutes", Math.floor(seconds / 60))
      : c.t("flow.duration.hours", Math.round(seconds / 360) / 10);
  }
  // Reason codes from the runtime, in words; an unknown code stays as recorded.
  function reasonText(code) {
    const [kind, ...rest] = String(code).split(":");
    if (kind === "loop-stopped") return c.t("helperBoard.reason.loopStopped", rest.join(" · ") || c.t("helperBoard.unrecorded"));
    if (kind === "repeated-error") { const match = /^(.*)x(\d+)$/.exec(rest.join(":")); return c.t("helperBoard.reason.repeatedError", match?.[1] || rest.join(":"), match?.[2] || "?"); }
    if (kind === "repeated-verification-fail") return c.t("helperBoard.reason.repeatedVerificationFail", rest.join("").replace(/^x/, ""));
    return ["decision-pending", "no-progress", "external-wait", "state-unknown"].includes(kind) ? c.t("helperBoard.reason." + kind) : String(code);
  }
  function opStateLabel(value) {
    return ["assigned", "running", "waiting-external", "waiting-decision", "blocked", "execution-ended", "work-completed", "check-passed", "unknown"].includes(value)
      ? c.t("helperBoard.opState." + value) : value || c.t("helperBoard.unrecorded");
  }
  function renderSupervision(rows) {
    c.detail.replaceChildren();
    delete c.detail.dataset.workerId; delete c.detail.dataset.workflowId; delete c.detail.dataset.taskId;
    c.detail.dataset.view = "supervision";
    const header = c.node("header", undefined, "board-detail-header");
    const back = c.button("", c.returnToList, "board-icon-button board-close");
    back.setAttribute("aria-label", c.t("helperBoard.returnList")); back.title = c.t("helperBoard.returnList");
    back.append(c.icon("M4 4l8 8M12 4l-8 8"));
    const titleRow = c.node("div", undefined, "board-detail-title"), title = c.node("h2", c.t("helperBoard.supervisionReport"));
    titleRow.append(title, back);
    header.append(titleRow);
    const report = c.supervision?.report;
    if (report) {
      // How delay and stuck are judged is a ? tip on the title (Human 2026-12-03, message d9579d68); the line keeps the time.
      const settings = report.settings || {};
      title.append(globalThis.AgentFactoryComponents.helpTip(c.t("helperBoard.supervisionBasis", settings.delayMinutes ?? "?", settings.stuckMinutes ?? "?"), { label: c.t("helpTip.label") }));
      if (report.observedAt) { const observed = c.node("p", undefined, "board-freshness"); observed.append(c.timeLabel(undefined, report.observedAt)); header.append(observed); }
    }
    c.detail.append(header);
    const actions = c.node("div", undefined, "board-actions");
    const again = c.button(c.t(c.supervision?.loading ? "helperBoard.supervisionLoading" : "helperBoard.supervisionRefresh"), requestSupervision, "board-button");
    again.disabled = Boolean(c.supervision?.loading);
    actions.append(again);
    c.detail.append(actions);
    if (c.supervision?.error) { const problem = c.node("p", c.t("helperBoard.supervisionFailed", c.supervision.error), "board-error"); problem.setAttribute("role", "alert"); c.detail.append(problem); }
    if (!report) { if (c.supervision?.loading) c.detail.append(globalThis.AgentFactoryLoading.indicator(c.t("helperBoard.supervisionLoading"), "board-text")); return; }
    const verdicts = (report.verdicts || []).slice().sort((left, right) => VERDICTS.indexOf(left.verdict) - VERDICTS.indexOf(right.verdict)
      || (right.idleSeconds ?? -1) - (left.idleSeconds ?? -1));
    // Counts per verdict, in the order the reader acts on them.
    const counts = c.node("p", undefined, "board-supervision-counts");
    for (const code of VERDICTS) {
      const count = verdicts.filter(value => value.verdict === code).length;
      if (count) counts.append(c.stateBadge(VERDICT_DOT[code], c.t("helperBoard.verdict." + code) + " " + count));
    }
    if (counts.children.length) c.detail.append(counts);
    const section = (title, values, key) => {
      const block = c.node("section", undefined, "board-block");
      block.dataset.supervision = key;
      block.append(c.node("h3", title));
      const items = c.node("ul", undefined, "board-supervision-list");
      for (const value of values) items.append(verdictItem(value, rows));
      block.append(items);
      c.detail.append(block);
    };
    if ((report.alerts || []).length) section(c.t("helperBoard.supervisionAlerts"), report.alerts, "alerts");
    if (verdicts.length) section(c.t("helperBoard.supervisionVerdicts"), verdicts, "verdicts");
    else c.detail.append(c.node("p", c.t("helperBoard.supervisionEmpty"), "board-text"));
    if ((report.errors || []).length) {
      const block = c.node("section", undefined, "board-block");
      block.append(c.node("h3", c.t("helperBoard.supervisionErrors")), ...report.errors.map(text => c.node("p", text, "board-error board-identity")));
      c.detail.append(block);
    }
  }
  // One verdict: label, task, recorded state, times and reasons; the runtime's next-action text stays in the tooltip.
  function verdictItem(value, rows) {
    const item = c.node("li", undefined, "board-supervision-item");
    item.dataset.verdict = value.verdict;
    const match = rows.find(row => row.entry.loopId === value.loopId && row.task.id === value.taskId)
      || rows.find(row => row.entry.loopId === value.loopId);
    const head = c.node("div", undefined, "board-supervision-head");
    const label = VERDICTS.includes(value.verdict) ? c.t("helperBoard.verdict." + value.verdict) : value.verdict;
    const badge = c.stateBadge(VERDICT_DOT[value.verdict] || "unknown", label);
    const title = match ? c.button(value.title || value.taskId, () => c.select(match.entry, match.task), "board-link board-supervision-title")
      : c.node("span", value.title || value.taskId, "board-supervision-title");
    title.title = value.title || value.taskId || "";
    head.append(badge, title);
    item.append(head);
    const facts = [opStateLabel(value.state), c.t("helperBoard.supervisionTimes", durationText(value.elapsedSeconds), durationText(value.idleSeconds)),
      ...(value.reasons || []).map(reasonText)];
    const line = c.node("p", facts.join(" · "), "board-freshness");
    if (value.nextAction) line.title = value.nextAction;
    item.append(line);
    if (value.verdict === "decision-needed") {
      // The decision itself is answered where it is asked: the task's Main conversation.
      const answer = c.button(c.t("helperBoard.decisionOpen"), () => c.openMessage(match.entry, match.task, "chat"), "board-button is-primary");
      answer.disabled = !match?.entry.mainAgentId;
      if (answer.disabled) answer.title = c.t("helperBoard.decisionUnlinked");
      item.append(answer);
    }
    return item;
  }
  function requestView(view) {
    document.querySelector(".board-request-view")?.remove();
    const priorFocus = document.activeElement;
    const dialog = c.node("dialog", undefined, "board-request-view");
    dialog.setAttribute("aria-labelledby", "request-view-title");
    const header = c.node("header", undefined, "board-detail-title");
    const title = c.node("h2", view.backgroundContinuation ? c.t("request.internalNotification") : view.title); title.id = "request-view-title";
    const close = c.button("", () => dialog.close(), "board-icon-button");
    close.setAttribute("aria-label", c.t("request.close")); close.append(c.icon("M4 4l8 8M12 4l-8 8"));
    header.append(title, close); dialog.append(header);
    if (!view.backgroundContinuation) {
      const tabs = c.node("div", undefined, "board-request-tabs");
      tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", c.t("request.form"));
      const baseline = c.node("section"), additions = c.node("section");
      const panels = [baseline, additions];
      const labels = [c.t("request.baseline"), c.t("request.additions", view.changes?.length || 0)];
      const select = index => {
        panels.forEach((panel, i) => {
          panel.hidden = i !== index;
          tabs.children[i].setAttribute("aria-selected", String(i === index));
          tabs.children[i].tabIndex = i === index ? 0 : -1;
        });
      };
      panels.forEach((panel, index) => {
        panel.id = "request-panel-" + index; panel.setAttribute("role", "tabpanel");
        panel.setAttribute("aria-labelledby", "request-tab-" + index);
        const tab = c.button(labels[index], () => select(index), "board-button");
        tab.id = "request-tab-" + index; tab.setAttribute("role", "tab"); tab.setAttribute("aria-controls", panel.id);
        tab.addEventListener("keydown", event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
          select(next); tabs.children[next].focus();
        });
        tabs.append(tab);
      });
      dialog.append(tabs, baseline, additions); select(0);
      for (const key of ["goal", "scope", "completion", "other", "references"]) {
        const text = view.fields?.[key];
        if (!text?.trim()) continue;
        if (key === "references") {
          const fold = c.disclosure("request-view-references-" + view.agentId + view.runId, c.t("request.references"), false);
          fold.open = false; fold.dataset.requestReferences = "true";
          fold.append(c.app.requestMarkdown(text, c.t("request.form"))); baseline.append(fold);
          continue;
        }
        const section = c.node("section", undefined, "board-block");
        section.append(c.node("h3", c.t("request." + key)), c.app.requestMarkdown(text, c.t("request.form")));
        baseline.append(section);
      }
      if (!view.changes?.length) additions.append(c.node("p", c.t("request.noAdditions"), "board-text"));
      for (const change of view.changes || []) {
        const form = c.node("article", undefined, "board-request-change");
        form.append(c.node("h3", Number.isInteger(change.number) ? c.t("request.correctionNumber", change.number) : c.t("helperBoard.commandAddition")));
        const facts = c.node("dl", undefined, "board-request-facts");
        const fact = (key, value) => { if (value) facts.append(c.node("dt", c.t("request." + key)), c.node("dd", value, "board-request-text")); };
        fact("linkedTask", [view.workflowId, view.taskId].filter(Boolean).join(" / ") || view.title);
        if (change.id) fact("identity", change.id);
        if (change.kind) fact("kind", c.t(change.kind === "revision" ? "request.kindRevision" : "request.kindAddition"));
        fact("basedOn", Number.isInteger(change.baseRevision) ? c.t("request.baseRevision", change.baseRevision) : "");
        if (change.requestRevision !== undefined) fact("linkedRevision", String(change.requestRevision));
        if (change.runId) fact("linkedRun", change.runId);
        fact("receivedAt", change.at);
        fact("delivery", c.commandStatusLabel(change.status));
        form.append(facts);
        for (const key of ["content", "reason", "impact", "completion"]) {
          const value = key === "content" ? (change.fields ? change.fields.content : change.text) : change.fields?.[key];
          if (!value?.trim()) continue;
          const section = c.node("section", undefined, "board-block");
          section.append(c.node("h4", c.t("request." + key)), c.app.requestMarkdown(value, c.t("request.form")));
          form.append(section);
        }
        if (change.fields && change.fields.content !== change.text) {
          const source = c.node("details"); source.append(c.node("summary", c.t("request.changeOriginal")), c.node("pre", change.text, "board-request-text"));
          form.append(source);
        }
        additions.append(form);
      }
    }
    for (const [key, text] of [["original", view.original], ["metadata", view.metadata]]) {
      const fold = c.disclosure("request-view-" + key + view.agentId + view.runId, c.t("request." + key), false);
      fold.open = false;
      fold.dataset.requestRecord = key;
      fold.append(c.node("pre", text, "board-request-text")); dialog.append(fold);
    }
    dialog.addEventListener("close", () => { dialog.remove(); if (priorFocus?.isConnected) priorFocus.focus(); else document.getElementById("board-refresh")?.focus(); });
    c.center.append(dialog); dialog.showModal(); close.focus();
  }
};
