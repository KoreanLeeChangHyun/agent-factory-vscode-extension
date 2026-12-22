globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Task cards in the conversation (helper screens HF): the task list Main announced, each task shown in its state now —
// the loop's or the run's, as the plugin judges it (`judgement`, read through AgentFactoryComponents.runState, H8) —
// with the common state mark, badge and list row the helper dock uses (H5). Pressing a task shows its helper in the
// helper dock (or opens its run's chat); nothing folds inside the card.
globalThis.AgentFactoryChat.taskFlow = function (host) {
  "use strict";

  const { indexedTimeline, state, t, uiLocale, vscode, persist } = host;
  const components = globalThis.AgentFactoryComponents || {};

  document.addEventListener("visibilitychange", function () {
    refreshTaskDurations();
    if (!document.hidden && document.querySelector(".task-flow-progress[data-duration-start]:not([data-duration-end])")) startTaskDurationTimer();
  });

  const taskFlowParseCache = new WeakMap();
  let taskFlowSnapshot;
  // Loops whose revision-limit decision was clicked and is not answered by the host yet.
  const workflowDecisionsPending = new Set();
  // Revisions one "Continue" authorizes; the host passes the same number to the runtime.
  const REVISION_LIMIT_EXTENSION = 3;
  function extractTaskFlows(text) {
    const flows = [];
    const rest = replaceTaskFlowBlocks(text, function (block, json) {
      try {
        const flow = JSON.parse(json);
        const validText = value => typeof value === "string" && value.trim();
        const statuses = globalThis.AgentFactoryRunStatus.taskFlow;
        if (!validTaskFlowId(flow.id) || !validText(flow.title) || !Array.isArray(flow.tasks) || !flow.tasks.length) return block;
        if (!flow.tasks.every(task => task && validTaskFlowId(task.id) && validText(task.title) && statuses.includes(task.status) &&
          (task.description === undefined || (typeof task.description === "string")) &&
          (task.agentId === undefined || validTaskFlowId(task.agentId)) && (task.runId === undefined || validTaskFlowId(task.runId)))) return block;
        if (new Set(flow.tasks.map(task => task.id)).size !== flow.tasks.length) return block;
        flows.push(flow);
        return "";
      } catch { return block; }
    });
    return { text: rest, flows };
  }
  function validTaskFlowId(value) {
    return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
  }
  function currentTaskFlows() {
    const index = indexedTimeline();
    const inputs = [index, index.flowRevision, state.taskFlows,
      state.childAgents, state.workflows, t("ui.verification")];
    if (taskFlowSnapshot && inputs.every((value, index) => value === taskFlowSnapshot.inputs[index])) {
      return taskFlowSnapshot.flows;
    }
    const flows = new Map(index.flows);
    for (const savedFlow of state.taskFlows || []) {
      for (const flow of extractTaskFlows("```task-flow\n" + JSON.stringify(savedFlow) + "\n```").flows) flows.set(flow.id, flow);
    }
    // Announced task lists keep their announced order; every other card is ordered by its dispatch time below.
    const announced = new Set(index.flows.keys());
    for (const flow of flows.values()) if (!validDispatchTime(flow.dispatchedAt)) announced.add(flow.id);
    const dispatchTimes = new Map();
    // Runtime-accepted task metadata is authoritative even when commentary is absent.
    for (const agent of state.childAgents.slice().reverse()) {
      const binding = agent.taskBinding;
      if (!acceptedTaskAgent(agent) || !binding) continue;
      // `status` keeps the task-flow vocabulary of saved cards; what the card shows is the run's own state (taskState).
      const task = { id: binding.taskId, title: binding.title, description: binding.description,
        status: taskFlowStatus(agent),
        agentId: agent.agentId, runId: agent.runId, sessionRole: agent.role,
        ...(typeof agent.model === "string" && agent.model.trim() ? { model: agent.model } : {}) };
      if (recordedWorkProfile(agent.workProfile)) task.workProfile = agent.workProfile;
      if (typeof binding.completionCriteria === "string") task.description += "\n\n" + binding.completionCriteria;
      const candidate = { id: binding.workflowId, title: binding.workflowTitle, tasks: [task] };
      if (!extractTaskFlows("```task-flow\n" + JSON.stringify(candidate) + "\n```").flows.length) continue;
      // The earliest accepted run of a card without a loop is its dispatch; `updatedAt` moves while runs execute.
      if (validDispatchTime(agent.dispatchedAt) && !(dispatchTimes.get(candidate.id) <= agent.dispatchedAt)) dispatchTimes.set(candidate.id, agent.dispatchedAt);
      const existing = flows.get(candidate.id);
      const flow = existing ? { ...existing, tasks: [...existing.tasks] } : { ...candidate, tasks: [] };
      const index = flow.tasks.findIndex(entry => entry.id === task.id);
      if (index < 0) flow.tasks.push(task);
      else {
        const previous = flow.tasks[index];
        flow.tasks[index] = { ...task, status: previous.status === "completed" && previous.runId === task.runId ? "completed" : task.status };
      }
      flows.set(flow.id, flow);
    }
    for (const snapshot of state.workflows || []) {
      const workflow = snapshot.workflow;
      if (!workflow || !Array.isArray(workflow.tasks)) continue;
      const verification = ["work-verification", "plan-work-verification"].includes(snapshot.taskMode);
      const tasks = workflow.tasks.flatMap((task, index) => {
        const description = [task.description, task.completionCriteria, task.workspaceSummary].filter(Boolean).join("\n\n");
        const stages = [{ id: verification ? "stage-" + index + ".work" : task.id, taskId: task.id, title: task.title, description, status: task.workStatus, sessionAgentId: task.workAgentId || snapshot.workAgentId, sessionRunId: task.workRunId, sessionRole: "work",
          ...(typeof task.workModel === "string" ? { model: task.workModel } : {}),
          ...(recordedWorkProfile(task.workProfile || snapshot.workProfile) ? { workProfile: task.workProfile || snapshot.workProfile } : {}) }];
        if (verification) stages.push({ id: "stage-" + index + ".verification", taskId: task.id, title: String(task.title).slice(0, 280) + " · " + t("ui.verification"), description, status: task.verificationStatus === "running" ? "verifying" : task.verificationStatus, sessionAgentId: task.verificationAgentId || snapshot.verificationAgentId, sessionRunId: task.verificationRunId, sessionRole: "verification",
          ...(typeof task.verificationModel === "string" ? { model: task.verificationModel } : {}) });
        return stages;
      });
      const candidate = { id: workflow.id, title: workflow.title, tasks };
      if (!extractTaskFlows("```task-flow\n" + JSON.stringify(candidate) + "\n```").flows.length) continue;
      const pause = revisionLimitPause(snapshot);
      const review = draftReview(snapshot);
      // Whether the loop goes on, ended or asks is the plugin's judgement when the snapshot carries it (H8).
      const judgement = judgedValues(snapshot.judgement);
      const loopState = runStateOf(snapshot.status, judgement);
      flows.set(workflow.id, { ...candidate, engine: true, loopId: snapshot.loopId, workAgentId: snapshot.workAgentId, closable: snapshot.status === "runtime-error", engineStatus: snapshot.status, stopPending: snapshot.stopPending === true,
        ...(judgement ? { judgement } : {}),
        pendingDecision: snapshot.pendingDecision?.status === "pending" ? snapshot.pendingDecision : undefined,
        completion: snapshot.completion,
        integrationTaskId: workflow.tasks[workflow.index ?? 0]?.id,
        ...(loopState.kind === "question" && (workflow.tasks.length === 1 || Number.isInteger(workflow.index))
          ? { decisionTaskId: workflow.tasks[workflow.index ?? 0]?.id } : {}),
        ...(pause ? { pause } : {}), ...(review ? { draftReview: review } : {}) });
      // A loop's start outlives its revisions and repair runs, so it wins over any single run's time.
      if (validDispatchTime(snapshot.dispatchedAt)) dispatchTimes.set(workflow.id, snapshot.dispatchedAt);
    }
    const result = orderTaskFlows([...flows.values()], announced, dispatchTimes);
    taskFlowSnapshot = { inputs, flows: result };
    return result;
  }
  function validDispatchTime(value) {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(value);
  }
  // The plugin's judgement values ({active, ended, decisionOpen}) when a snapshot carries all three.
  function judgedValues(value) {
    return value && typeof value === "object" && ["active", "ended", "decisionOpen"].every(name => typeof value[name] === "boolean")
      ? { active: value.active, ended: value.ended, decisionOpen: value.decisionOpen } : undefined;
  }
  // One reading of a run's or a loop's state for every helper screen (shared/components/state-mark.js runState).
  function runStateOf(status, judgement) {
    return globalThis.AgentFactoryComponents.runState({ status, judgement });
  }
  // The task-flow vocabulary a saved card keeps for an accepted run.
  function taskFlowStatus(agent) {
    const kind = runStateOf(agent.status, judgedValues(agent.judgement)).kind;
    return kind === "working" ? (agent.role === "verification" ? "verifying" : "running") : kind === "question" ? "blocked"
      : kind === "done" ? "completed" : kind === "failed" ? "failed" : kind === "stopped" ? "cancelled" : "pending";
  }
  // Announced flows stay first in their announced order. Dispatched cards follow, oldest dispatch first with the
  // flow identifier as tie-break; the time is kept on the flow so a restored panel orders them the same way.
  function orderTaskFlows(flows, announced, dispatchTimes) {
    const dispatched = [];
    const ordered = [];
    for (const flow of flows) {
      if (announced.has(flow.id)) { ordered.push(flow); continue; }
      const dispatchedAt = dispatchTimes.get(flow.id) || flow.dispatchedAt;
      if (!validDispatchTime(dispatchedAt)) { ordered.push(flow); continue; }
      dispatched.push(flow.dispatchedAt === dispatchedAt ? flow : { ...flow, dispatchedAt });
    }
    dispatched.sort((left, right) => left.dispatchedAt < right.dispatchedAt ? -1 : left.dispatchedAt > right.dispatchedAt ? 1
      : left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
    return [...ordered, ...dispatched];
  }
  // The runtime's structured stop on the revision limit, reduced to what the decision view shows.
  // A legacy Scribe draft review the Human decided; a pending one awaits nothing and shows as completed.
  function draftReview(snapshot) {
    const review = snapshot.draftReview;
    if (!review || snapshot.status !== "completed" || !["changes-requested", "accepted", "discarded"].includes(review.status)) return undefined;
    return { status: review.status, paths: (Array.isArray(review.paths) ? review.paths : []).filter(path => typeof path === "string").slice(0, 50) };
  }
  function revisionLimitPause(snapshot) {
    const pause = snapshot.pause;
    if (!pause || pause.code !== "revision_limit_reached" || snapshot.status !== "needs-human-decision") return undefined;
    if (!validTaskFlowId(snapshot.loopId) || !validTaskFlowId(snapshot.workAgentId)) return undefined;
    const count = value => Number.isInteger(value) && value >= 0 ? value : undefined;
    const text = value => typeof value === "string" ? value : "";
    const summaries = new Map((Array.isArray(pause.findings) ? pause.findings : []).filter(finding => finding && typeof finding.id === "string")
      .map(finding => [finding.id, finding]));
    const ids = (Array.isArray(pause.pendingFindingIds) ? pause.pendingFindingIds : []).filter(id => typeof id === "string" && id).slice(0, 100);
    const current = snapshot.workflow.tasks[Number.isInteger(snapshot.workflow.index) ? snapshot.workflow.index : 0];
    return { taskId: current?.id, revisionCount: count(pause.revisionCount), maxRevisions: count(pause.maxRevisions),
      findings: ids.map(id => ({ id, path: text(summaries.get(id)?.path), problem: text(summaries.get(id)?.problem) })) };
  }
  // Index closing fences once: unmatched opening fences must not rescan the rest of a long transcript.
  function replaceTaskFlowBlocks(text, replace) {
    const closing = [...text.matchAll(/^```\s*$/gm)];
    const opening = /^```task-flow\s*\n/gm;
    const parts = [];
    let cursor = 0, closingIndex = 0, match;
    while ((match = opening.exec(text))) {
      while (closingIndex < closing.length && closing[closingIndex].index < opening.lastIndex) closingIndex++;
      if (closingIndex === closing.length) break;
      const end = closing[closingIndex++];
      const stop = end.index + end[0].length;
      parts.push(text.slice(cursor, match.index), replace(text.slice(match.index, stop), text.slice(opening.lastIndex, end.index)));
      cursor = opening.lastIndex = stop;
    }
    parts.push(text.slice(cursor));
    return parts.join("");
  }

  function liveTaskStatus(task) {
    let status = task.status;
    const agent = task.agentId && task.runId && state.childAgents.find(agent => agent.agentId === task.agentId && agent.runId === task.runId);
    if (agent && status !== "completed") {
      const kind = runStateOf(agent.status, judgedValues(agent.judgement)).kind;
      if (kind === "failed") status = "failed";
      else if (kind === "stopped") status = "cancelled";
      else if (kind === "question") status = "blocked";
      else if (kind === "working" && agent.status !== "cancelling") status = agent.role === "verification" ? "verifying" : "running";
      // A finished child is not proof that the whole task passed verification.
      else if (["running", "verifying"].includes(status)) status = "pending";
    }
    return status;
  }
  function recordedWorkProfile(value) {
    return Object.hasOwn(PROFILE_ROLES, value) ? value : undefined;
  }
  // Each recorded Work profile's role name in labels and counts.
  const PROFILE_ROLES = { work: "expert", workLight: "worker", explore: "explorer", scribe: "scribe", designer: "designer" };
  function workProfileForTask(task) {
    const agentId = task.sessionAgentId || task.agentId;
    const runId = task.sessionRunId || task.runId;
    const agent = state.childAgents.find(candidate => candidate.role === "work" && candidate.agentId === agentId &&
      runId && candidate.runId === runId);
    // Only the profile Main recorded at dispatch (on the run, else the loop) counts. Both profiles can share
    // settings and settings change later, so a task without a record is shown as "no record", never guessed.
    return recordedWorkProfile(agent?.workProfile) || recordedWorkProfile(task.workProfile);
  }
  // Whole seconds and the reader's local time in a duration's tip, never the raw UTC record.
  function localTime(value) {
    return new Date(value).toLocaleString(typeof uiLocale === "function" ? uiLocale() : undefined);
  }
  function updateTaskDuration(node) {
    const start = Number(node.dataset.durationStart);
    const end = node.dataset.durationEnd === undefined ? Date.now() : Number(node.dataset.durationEnd);
    const seconds = Math.max(0, end - start) / 1000;
    const text = seconds < 60 ? t("duration.seconds", Math.floor(seconds))
      : seconds < 3600 ? t("flow.duration.minutes", Math.floor(seconds / 60))
      : t("flow.duration.hours", Math.round(seconds / 360) / 10);
    if (node.textContent !== text) node.textContent = text;
    node.title = node.dataset.durationEnd === undefined
      ? t("flow.duration.elapsed", Math.floor(seconds), localTime(start))
      : t("flow.duration.finished", Math.floor(seconds), localTime(start), localTime(end));
    node.setAttribute("aria-label", node.title);
  }
  let taskDurationTimer;
  function refreshTaskDurations() {
    const nodes = document.querySelectorAll(".task-flow-progress[data-duration-start]:not([data-duration-end])");
    if (document.hidden || !nodes.length) {
      clearInterval(taskDurationTimer);
      taskDurationTimer = undefined;
      return;
    }
    nodes.forEach(updateTaskDuration);
  }
  function startTaskDurationTimer() {
    if (!taskDurationTimer && !document.hidden) taskDurationTimer = window.setInterval(refreshTaskDurations, 1000);
  }

  // The stages of each task in the order Main listed them; Work and its Verification share one task.
  function logicalTasks(flow) {
    const tasks = new Map();
    for (const task of flow.tasks) {
      const id = task.taskId || task.id;
      if (!tasks.has(id)) tasks.set(id, []);
      tasks.get(id).push(task);
    }
    return [...tasks.values()];
  }
  function stageRun(task) {
    const agentId = task.sessionAgentId || task.agentId;
    const runId = task.sessionRunId || task.runId;
    const agent = agentId && runId ? state.childAgents.find(candidate => candidate.agentId === agentId && candidate.runId === runId) : undefined;
    return { agentId, runId, agent };
  }
  // A task's state now, as the helper dock shows a helper (activities.js helperFacts): the loop's judgement for the
  // task the loop is on, the run's for a dispatched run, otherwise the task's recorded status. A loop at work names its
  // current run: starting until the runtime started it. Returns runState's { kind, labelKey } and the shown stage.
  function taskState(flow, stages) {
    const work = stages.find(task => task.sessionRole !== "verification") || stages[0];
    const verification = stages.find(task => task.sessionRole === "verification");
    const selected = liveTaskStatus(work) === "completed" && verification ? verification : work;
    const run = stageRun(selected);
    const id = work.taskId || work.id;
    if (flow.engine && flow.integrationTaskId === id) {
      const loop = runStateOf(flow.engineStatus, flow.judgement);
      if (loop.kind !== "working" && loop.kind !== "starting") return { ...loop, selected };
      // The loop's current run as the helper dock reads it (execution-references.js managedView).
      const current = globalThis.agentFactoryExecutionReferences?.managedView({ kind: "loop", agentId: flow.workAgentId, runId: flow.loopId },
        state.childAgents, state.workflows || []).details.current;
      const starting = !current?.runId || globalThis.AgentFactoryRunStatus.helperStarting.includes(current.status);
      return { ...runStateOf(starting ? "starting" : "running"), selected };
    }
    if (run.agent && acceptedTaskAgent(run.agent)) return { ...runStateOf(run.agent.status, judgedValues(run.agent.judgement)), selected };
    // A loop that ended leaves its unfinished tasks behind; they no longer wait for anything.
    const recorded = runStateOf(liveTaskStatus(selected));
    if (flow.engine && workflowEnded(flow) && ["working", "starting", "waiting", "question"].includes(recorded.kind)) return { ...runStateOf("cancelled"), selected };
    return { ...recorded, selected };
  }
  // The helper a task belongs to: its loop in the helper dock, or the exact run whose chat it opens.
  function taskTarget(flow, selected) {
    if (flow.engine && validTaskFlowId(flow.loopId) && state.workflows?.some(snapshot => snapshot.loopId === flow.loopId)) {
      return { helperKey: "helper:" + flow.loopId };
    }
    const { agentId, runId, agent } = stageRun(selected);
    return validTaskFlowId(agentId) && validTaskFlowId(runId) && (selected.sessionRunId || (agent && acceptedTaskAgent(agent)))
      ? { agentId, runId } : undefined;
  }
  // One task: the helper dock's row — state mark, its number among several, title (whole title and request in its tip)
  // and state name.
  // The name a finished Work task's state gets on its row: an integration still checked, partial or preserved, or a legacy
  // recorded decision on a Scribe draft, says so instead of "completed". The mark keeps the shared name.
  function finishedLabel(flow, work, shown) {
    const own = shown.kind === "done" && shown.selected.sessionRole !== "verification" && flow.integrationTaskId === (work.taskId || work.id);
    if (own && ["checking", "partial", "preserved"].includes(flow.completion?.integration)) return { text: t("flow.integration." + flow.completion.integration) };
    if (own && flow.draftReview) return { text: t("flow.review." + flow.draftReview.status), detail: t("flow.review.detail", flow.draftReview.paths.join(", ") || "—") };
    return undefined;
  }
  function createTaskRow(flow, stages, index, numbered) {
    const work = stages.find(task => task.sessionRole !== "verification") || stages[0];
    const shown = taskState(flow, stages);
    const label = t(shown.labelKey), finished = finishedLabel(flow, work, shown), name = finished?.text || label;
    const tip = [work.title, name, finished?.detail, typeof work.description === "string" ? work.description.trim().slice(0, 400) : ""].filter(Boolean).join("\n");
    const row = components.listRow({ key: work.taskId || work.id, mark: components.stateMark({ kind: shown.kind, label }), label: numbered ? String(index + 1) : "",
      title: work.title, meta: name, tip });
    row.classList.add("task-flow-task");
    Object.assign(row.dataset, { taskId: work.taskId || work.id, kind: shown.kind });
    const target = taskTarget(flow, shown.selected);
    row.setAttribute("aria-label", [work.title, name].join(", "));
    if (!target) {
      row.setAttribute("aria-disabled", "true");
      return row;
    }
    if (target.helperKey) row.dataset.helperKey = target.helperKey;
    row.addEventListener("click", () => {
      if (target.helperKey) host.chatHelperDock?.select(target.helperKey, { reveal: true, read: true });
      else vscode.postMessage({ type: "agent.open", agentId: target.agentId, runId: target.runId });
    });
    return row;
  }
  // What changes a card: each announced flow's task states now and its loop's decision. A message whose text holds a
  // card is drawn again when this changes (timeline.js render key); other messages never read it.
  let cardKeyCache;
  function cardKey(text) {
    if (typeof text !== "string" || !text.includes("```task-flow")) return null;
    const flows = currentTaskFlows();
    if (cardKeyCache?.flows === flows && cardKeyCache.role === state.role) return cardKeyCache.key;
    const key = JSON.stringify(flows.map(flow => [flow.id, flow.loopId, flow.closable, flow.completion?.integration, flow.pause ? workflowDecisionsPending.has(flow.loopId) : null,
      flow.pause?.findings?.length, flow.draftReview?.status, logicalTasks(flow).map(stages => { const shown = taskState(flow, stages); return [shown.kind, shown.labelKey, Boolean(taskTarget(flow, shown.selected))]; })]));
    cardKeyCache = { flows, role: state.role, key };
    return key;
  }
  function createTaskFlow(announced) {
    // The card lists the tasks Main announced; their state is the loop's or run's now when the chat knows it.
    const flow = currentTaskFlows().find(candidate => candidate.id === announced.id) || announced;
    const section = document.createElement("section");
    section.className = "task-flow";
    section.dataset.flowId = flow.id;
    section.setAttribute("aria-label", flow.title);
    const tasks = logicalTasks(flow);
    const states = tasks.map(stages => taskState(flow, stages));
    // A brief of one task already titled by it shows the task alone.
    const single = tasks.length === 1 && tasks[0][0].title === flow.title;
    if (!single) {
      const header = document.createElement("div");
      header.className = "task-flow-header";
      const title = document.createElement("span");
      title.className = "task-flow-title";
      title.textContent = flow.title;
      title.title = flow.title;
      header.append(title, components.badge(t("flow.task.count", tasks.length)));
      // Several tasks in one state are counted together, as the helper dock's header counts its helpers.
      const counts = new Map();
      for (const shown of states) counts.set(shown.kind, { shown, count: (counts.get(shown.kind)?.count || 0) + 1 });
      for (const { shown, count } of counts.values()) {
        const tone = { working: "active", starting: "active", question: "attention", failed: "error", done: "success" }[shown.kind];
        header.append(components.badge(t("flow.summary.count", t(shown.labelKey), count), tone ? { tone } : {}));
      }
      for (const [profile, role] of Object.entries(PROFILE_ROLES)) {
        const workers = new Set(flow.tasks.filter(task => task.sessionRole !== "verification" && workProfileForTask(task) === profile)
          .map(task => task.sessionAgentId || task.agentId).filter(Boolean));
        if (workers.size) header.append(components.badge(t("flow.assignment." + role + ".count", workers.size)));
      }
      section.append(header);
    }
    if (flow.closable && state.role === "main") {
      const close = document.createElement("button");
      close.type = "button";
      close.className = "task-flow-close";
      close.textContent = t("flow.close.failed");
      close.addEventListener("click", () => {
        vscode.postMessage({ type: "workflow.close", workAgentId: flow.workAgentId, loopId: flow.loopId });
      });
      section.append(close);
    }
    if (flow.completion) section.append(createIntegrationOutcome(flow));
    if (flow.pause && state.role === "main") {
      const paused = flow.tasks.find(task => (task.taskId || task.id) === flow.pause.taskId) || flow.tasks[0];
      section.append(createRevisionLimitDecision(flow, paused.title));
    }
    const list = document.createElement("div");
    list.className = "task-flow-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", flow.title);
    tasks.forEach((stages, index) => list.append(createTaskRow(flow, stages, index, tasks.length > 1)));
    list.addEventListener("keydown", event => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key) || !event.target.closest?.(".af-list-row")) return;
      const rows = [...list.querySelectorAll(".af-list-row")];
      const next = rows[rows.indexOf(event.target.closest(".af-list-row")) + (event.key === "ArrowDown" ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
    });
    section.append(list);
    return section;
  }
  function createIntegrationOutcome(flow) {
    const outcome = document.createElement("p");
    outcome.className = "task-flow-current";
    outcome.dataset.integrationStatus = flow.completion.integration;
    outcome.textContent = t("flow.integration." + flow.completion.integration);
    return outcome;
  }
  // A loop stopped on its revision limit: what was tried, what remains, and the Human's two decisions.
  function createRevisionLimitDecision(flow, taskTitle) {
    const pause = flow.pause;
    const view = document.createElement("div");
    view.className = "task-flow-decision";
    view.dataset.loopId = flow.loopId;
    view.setAttribute("role", "group");
    const heading = document.createElement("strong");
    heading.className = "task-flow-decision-title";
    heading.textContent = t("flow.decision.title");
    const used = document.createElement("span");
    used.className = "task-flow-decision-revisions";
    used.textContent = pause.maxRevisions === undefined ? t("flow.decision.revisions.used", pause.revisionCount ?? 0)
      : t("flow.decision.revisions", pause.revisionCount ?? pause.maxRevisions, pause.maxRevisions);
    const remaining = document.createElement("span");
    remaining.className = "task-flow-decision-count";
    remaining.textContent = t("flow.decision.findings", pause.findings.length);
    const header = document.createElement("div");
    header.className = "task-flow-decision-header";
    header.append(heading, used, remaining);
    view.setAttribute("aria-label", taskTitle + " · " + heading.textContent);
    view.append(header);
    if (pause.findings.length) {
      const list = document.createElement("ul");
      list.className = "task-flow-decision-findings";
      for (const finding of pause.findings) {
        const item = document.createElement("li");
        const id = document.createElement("code");
        id.className = "task-flow-decision-finding-id";
        id.textContent = finding.id;
        item.append(id);
        // The identifier never wraps; its path and problem go below it.
        for (const [className, text] of [["task-flow-decision-finding-path", finding.path], ["task-flow-decision-finding-problem", finding.problem]]) {
          if (!text) continue;
          const detail = document.createElement("span");
          detail.className = className;
          detail.textContent = text;
          item.append(detail);
        }
        list.append(item);
      }
      view.append(list);
    }
    const actions = document.createElement("div");
    actions.className = "task-flow-decision-actions";
    const pending = workflowDecisionsPending.has(flow.loopId);
    for (const decision of ["continue", "stop"]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "task-flow-decision-action setting-button";
      button.dataset.decision = decision;
      button.textContent = decision === "continue" ? t("flow.decision.continue") : t("flow.decision.stop");
      button.title = decision === "continue" ? t("flow.decision.continue.detail", REVISION_LIMIT_EXTENSION) : t("flow.decision.stop.detail");
      button.setAttribute("aria-label", taskTitle + " · " + button.textContent);
      button.disabled = pending;
      button.addEventListener("click", function () {
        if (workflowDecisionsPending.has(flow.loopId)) return;
        workflowDecisionsPending.add(flow.loopId);
        for (const action of actions.querySelectorAll("button")) action.disabled = true;
        vscode.postMessage({ type: "workflow.decision", workAgentId: flow.workAgentId, loopId: flow.loopId, decision });
      });
      actions.append(button);
    }
    view.append(actions);
    return view;
  }
  // A failed decision command leaves the loop stopped: offer both actions again.
  function releaseWorkflowDecisions() {
    if (!workflowDecisionsPending.size) return;
    workflowDecisionsPending.clear();
    // The shown cards were locked in place by the click; their render key is computed again from here.
    cardKeyCache = undefined;
    for (const action of document.querySelectorAll(".task-flow-decision-action")) action.disabled = false;
  }
  function acceptedTaskAgent(agent) {
    return Boolean(agent.runId) && globalThis.AgentFactoryRunStatus.taskAccepted.includes(agent.status);
  }
  // Loops can retain pending stage snapshots after their driver has reached a
  // terminal state. That driver state wins: this panel is only for live workflows.
  function workflowEnded(flow) {
    return Boolean(flow.engine && ["failed", "done", "stopped"].includes(runStateOf(flow.engineStatus, flow.judgement).kind));
  }
  function childTaskName(agent) {
    const title = agent.taskBinding?.title;
    if (typeof title === "string" && title.trim()) return title;
    // Historical Main snapshots are usable only with the exact accepted run binding.
    if (agent.runId) {
      const flows = currentTaskFlows();
      for (const flow of flows) {
        const task = flow.tasks.find(task => task.agentId === agent.agentId && task.runId === agent.runId);
        if (task) return task.title;
      }
    }
    return t("ui.task.name.unavailable");
  }

  // Stop and delete controls of a task live in task-actions.js (unit 30).
  const { appendTaskAction, finishTaskDelete, finishTaskStop } = globalThis.AgentFactoryChat.taskActions({
    state, t, vscode, persist, validTaskFlowId, liveTaskStatus, workflowEnded, replaceTaskFlowBlocks,
    forgetFlows: () => { taskFlowSnapshot = undefined; }
  });

  return {
    currentTaskFlows, workflowDecisionsPending, finishTaskStop, finishTaskDelete, extractTaskFlows,
    releaseWorkflowDecisions, taskFlowParseCache, createTaskFlow, cardKey,
    childTaskName, updateTaskDuration, startTaskDurationTimer, appendTaskAction
  };
};
