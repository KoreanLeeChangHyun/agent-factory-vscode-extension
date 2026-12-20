/* UI status groups leave the recorded stages intact for navigation and execution history. */
globalThis.AgentFactoryConductorFlowStatus = function (item) {
  "use strict";
  const status = item.tracked?.stage || item.status;
  if (["interviewing", "planning"].includes(status)) return item.tracked?.next === "user" ? "waiting" : "running";
  if (["not-started", "needs-human-decision", "waiting-internal", "waiting-worker", "result-check", "idle"].includes(status)) return "waiting";
  if (status === "skipped") return "cancelled";
  return globalThis.AgentFactoryRunStatus.flow.shown.includes(status) ? status : "unknown";
};

/* Read-only graph projection. Only recorded identities establish ownership or request relationships. */
globalThis.AgentFactoryConductorFlowModel = function (source) {
  "use strict";
  // When a run started: its record, else the time in its id (run-20261115T011204…).
  const runStart = run => {
    if (!run) return 0;
    const match = /^run-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(run.runId || "");
    return (new Date(run.startedAt || 0).getTime() || 0) || (match ? Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]) : 0);
  };
  const { chats = [], entries = [], helperNumbers = {}, ownerContext = {}, team, rows = [], disconnected = false, tasksError = false, tracked = [], pools, performers, modelAliases = {}, hiddenWorkers = [], workerOrder = [] } = source;
  const nodes = new Map(), edges = new Map(), runRequests = new Map(), messageRequests = new Map();
  const key = (...parts) => JSON.stringify(parts);
  function bindMessage(agentId, messageId, requestId) {
    const id = key(agentId, messageId);
    if (!messageRequests.has(id)) messageRequests.set(id, new Set());
    messageRequests.get(id).add(requestId);
  }
  const terminal = status => globalThis.AgentFactoryRunStatus.taskTerminal.includes(status);
  // A loop at `runtime-error` has stopped until someone acts (observed 2026-10-29: shown as "상태 미확인" under a
  // spinning query). One stopped only for lack of a driver is resumed by the host's heal on the next read.
  const stopped = status => terminal(status) || status === "runtime-error";
  const statusOf = status => {
    if (status === "runtime-error") return "failed";
    if (["running", "planning", "streaming", "cancelling", "cancel-requested", "awaiting-synthesis", "verifying"].includes(status)) return "running";
    if (["needs-human-decision", "awaiting-approval"].includes(status)) return "needs-human-decision";
    if (["delegated", "awaiting-workers"].includes(status)) return "waiting-worker";
    if (["waiting", "pending", "queued", "ready", "accepted", "dispatched", "held", "blocked", "awaiting-answer", "queued-for-instance"].includes(status)) return "waiting";
    if (globalThis.AgentFactoryRunStatus.flow.kept.includes(status)) return status;
    return "unknown";
  };
  // A helper run's state (shared/components/state-mark.js runState); an unread task list leaves an unfinished run unconfirmed.
  const helperState = (status, judgement) => {
    const shown = globalThis.AgentFactoryComponents.runState({ status, judgement });
    return tasksError && !["done", "failed", "stopped"].includes(shown.kind) ? globalThis.AgentFactoryComponents.runState({ status: "unknown" }) : shown;
  };
  const aggregate = values => globalThis.AgentFactoryRunStatus.flow.aggregate.find(status => values.includes(status)) || "unknown";
  const newest = (...values) => values.filter(value => value != null && Number.isFinite(new Date(typeof value === "number" ? value * 1000 : value).getTime()))
    .sort((a, b) => new Date(typeof b === "number" ? b * 1000 : b) - new Date(typeof a === "number" ? a * 1000 : a))[0];
  function add(node) {
    const old = nodes.get(node.id);
    if (old) {
      old.requests = [...new Set([...old.requests, ...(node.requests || [])])];
      return old;
    }
    nodes.set(node.id, { ...node, requests: node.requests || [], states: [], children: [] });
    return nodes.get(node.id);
  }
  function connect(from, to, label, requests, status) {
    if (!nodes.has(from) || !nodes.has(to)) return;
    const id = key(from, to, label), previous = edges.get(id);
    edges.set(id, { id, from, to, label, status: status || nodes.get(to).status,
      requests: [...new Set([...(previous?.requests || []), ...requests])] });
  }
  // A recorded context reading as { used, window } tokens; anything else is unknown (shown as "—").
  function contextOf(value) {
    const used = value?.usedTokens, window = value?.contextWindowTokens;
    return Number.isFinite(used) && used >= 0 && Number.isFinite(window) && window > 0 ? { used, window } : undefined;
  }
  // Each recorded session owns its own queries, including internal sessions of the same chat.
  function conductor(agentId, title, requests = [], prefix = "agent") {
    const id = key(prefix, agentId), owner = nodes.get(id);
    if (owner) {
      for (const requestId of requests) owner.requests.add(requestId);
      return owner;
    }
    // Accumulate links across routes, tasks and queue rows. The header pass publishes them in insertion order.
    return add({ id, kind: "conductor", rank: 1, title: title || agentId, agentId: prefix === "agent" ? agentId : undefined,
      identity: agentId, queueConductorId: prefix === "queue-conductor" ? agentId : undefined, status: "unknown", requests: new Set(requests),
      context: prefix === "agent" ? contextOf(ownerContext[agentId]) : undefined });
  }
  function observed(status, restored) { return restored && !terminal(status) ? "unknown" : statusOf(status); }
  function conductorModel(owner, run) {
    // The session header shows its last recorded model; an execution without metadata cannot erase it.
    if (!run.model) return;
    // Runtime IDs contain their start time. A late older answer must not replace the latest model.
    if (/^run-\d{8}T/.test(owner.modelRunId || "") && /^run-\d{8}T/.test(run.runId) && owner.modelRunId > run.runId) return;
    Object.assign(owner, { modelRunId: run.runId, model: run.model, reasoningEffort: run.reasoningEffort });
  }

  for (const chat of chats) {
    if (chat.sessionRole === "conductor") for (const agentId of new Set([...Object.keys(chat.sessionNumbers || {}), ...Object.keys(chat.sessionLabels || {})])) {
      Object.assign(conductor(agentId, chat.title), { registeredSession: true, chatId: chat.chatId, sessionRole: chat.sessionRole,
        sessionNumber: chat.sessionNumbers?.[agentId], sessionLabel: chat.sessionLabels?.[agentId], sessionClosed: Boolean(chat.closedSessions && Object.hasOwn(chat.closedSessions, agentId)) });
    }
    const routes = new Map((chat.routes || []).map(route => [route.messageId, route]));
    // A decision answer or "continue current request" message belongs to the request it follows (recorded evidence).
    const requestOfRun = new Map();
    const runs = new Map();
    for (const output of chat.outputs || []) for (const run of output.runs || []) {
      for (const messageId of run.messageIds?.length ? run.messageIds : [run.runId]) runs.set(messageId, { run, output });
    }
    let queryOrder = 0;
    for (const messageId of new Set([...routes.keys(), ...runs.keys()])) {
      const route = routes.get(messageId), { run, output } = runs.get(messageId) || {};
      const selection = route?.interviewAnswer;
      const interviewAnswer = selection?.questionId && selection.optionLabel && selection.value === route.request
        && selection.agentId === (run?.agentId || route?.agentId) && Number.isInteger(selection.optionNumber)
        && selection.optionNumber >= 1 && selection.optionNumber <= 3 && Number.isInteger(selection.questionNumber)
        && selection.questionNumber >= 1 && Number.isInteger(selection.questionTotal) && selection.questionTotal >= selection.questionNumber
        ? selection : undefined;
      const followed = route?.follows ? requestOfRun.get(route.follows) : undefined;
      if (followed) {
        if (run?.agentId || route?.agentId) bindMessage(run?.agentId || route.agentId, messageId, followed);
        if (run) {
          requestOfRun.set(run.runId, followed);
          runRequests.set(key(run.agentId, run.runId), [followed, ...runRequests.get(key(run.agentId, run.runId)) || []]);
          const owner = conductor(run.agentId, chat.title || run.agentId, [followed]);
          conductorModel(owner, run);
          owner.sessionRole = chat.sessionRole;
          owner.chatId = chat.chatId;
          owner.sessionLabel = chat.sessionLabels?.[run.agentId];
          owner.sessionNumber = chat.sessionNumbers?.[run.agentId];
          owner.sessionClosed = Boolean(chat.closedSessions && Object.hasOwn(chat.closedSessions, run.agentId));
          owner.states.push(observed(run.status, output.restored && !run.settled));
          connect(followed, owner.id, "assigned", [followed], observed(run.status, output.restored && !run.settled));
          const original = nodes.get(followed);
          const status = observed(run.status, output.restored && !run.settled);
          Object.assign(original, { agentId: run.agentId, runId: run.runId, executionStatus: status, taskMode: run.taskMode, outcome: run.outcome,
            model: run.model, reasoningEffort: run.reasoningEffort,
            status, resultText: run.text, activity: status === "running" && !run.final ? run.activity?.text || run.commentary : undefined,
            activityEvent: status === "running" && !run.final && !run.commentary ? run.activity : undefined,
            updatedAt: newest(output.observedAt, run.updatedAt, run.finishedAt, run.startedAt) });
          if (run.final || run.text) {
            const result = add({ id: key("output", chat.chatId, output.id), kind: "output", rank: 4, title: chat.title, status,
              requests: [followed], chatId: chat.chatId, messageId, agentId: run.agentId, runId: run.runId, identity: output.id,
              resultText: run.text, detail: run.text, updatedAt: original.updatedAt });
            connect(owner.id, result.id, "answer", [followed], result.status);
          }
        }
        // Keep the continuation linked to its original request, while an explicit option click also has its own visible row.
        if (!interviewAnswer) continue;
      }
      const id = key("message", chat.chatId, messageId), requests = [id];
      if (run) requestOfRun.set(run.runId, followed || id);
      // A finished routing step only chose a session: without a run the request has not started. The start failure the
      // queue ledger recorded (route.startFailure, unit E11) says the session never took it; it waits nowhere.
      const startFailed = !run && route && route.status !== "cancelled" && Boolean(route.startFailure);
      const requestStatus = run ? observed(run.status, output.restored && !run.settled) : startFailed ? "failed"
        : route && ["completed", "skipped"].includes(route.status) ? (route.restored ? "unknown" : "waiting") : observed(route?.status, route?.restored);
      const title = route?.request || run?.request || messageId;
      // Older cached internal deliveries have this explicit runtime marker. They are reports, never new user requests.
      const report = title.startsWith("[Engine workflow result — not a new Human request]");
      const activity = requestStatus === "running" && !run?.final ? run?.activity?.text || run?.commentary : undefined;
      const request = add({ id, kind: report ? "report" : "request", rank: 0, title, interviewAnswer, titleKey: report ? "conductorFlow.report" : undefined, status: requestStatus,
        chatId: chat.chatId, chatTitle: chat.title, sessionRole: chat.sessionRole, messageId, identity: messageId, requests, acknowledged: Boolean(chat.acknowledged?.[messageId]),
        model: run?.model, reasoningEffort: run?.reasoningEffort,
        agentId: run?.agentId, runId: run?.runId, resultText: run?.text, outcome: run?.outcome, executionStatus: run ? observed(run.status, output.restored && !run.settled) : undefined, taskMode: run?.taskMode, routing: route && { status: observed(route.status, route.restored), agentId: route.agentId, selection: route.selection, explanation: route.explanation, reason: route.reason }, activity, activityPhase: activity ? run?.activity?.phase : undefined, activityEvent: activity && run?.activity && !run?.commentary ? run.activity : undefined, detail: activity || run?.commentary || (startFailed ? route.startFailure.message || route.sessionError || route.explanation : route?.explanation),
        sourceMessage: Boolean(route || run?.messageIds?.length), queryOrder: queryOrder++, queryAt: route?.observedAt || run?.startedAt, runStartedAt: runStart(run),
        updatedAt: newest(route?.observedAt, output?.observedAt, run?.updatedAt, run?.finishedAt, run?.startedAt) });
      const agentId = run?.agentId || route?.agentId;
      if (!agentId) {
        // A routing observation without an assigned session never manufactures an owner.
        const router = add({ id: key("router", chat.chatId), kind: "router", rank: 1, title: chat.title, status: observed(route?.status, route?.restored), requests });
        connect(id, router.id, "routing", requests, router.status); continue;
      }
      bindMessage(agentId, messageId, id);
      const owner = conductor(agentId, route?.topic || chat.title || agentId, requests);
      if (run) conductorModel(owner, run);
      owner.chatTitle = chat.title;
      owner.sessionRole = chat.sessionRole;
      owner.chatId = chat.chatId;
      owner.sessionLabel = chat.sessionLabels?.[agentId];
      owner.sessionNumber = chat.sessionNumbers?.[agentId];
      owner.sessionClosed = Boolean(chat.closedSessions && Object.hasOwn(chat.closedSessions, agentId));
      // Assigned but not started: the request waits in this conductor (Human decision 2026-10-20).
      owner.states.push(run ? observed(run.status, output.restored && !run.settled) : requestStatus === "waiting" ? "waiting" : "unknown");
      // Header navigation must use this session's own run.
      if (run && run.agentId === owner.agentId) owner.runId = run.runId;
      if (activity || run?.commentary) owner.detail = activity || run.commentary;
      connect(id, owner.id, "assigned", requests, request.status);
      if (run) runRequests.set(key(agentId, run.runId), requests.concat(runRequests.get(key(agentId, run.runId)) || []));
      if (output && (run.final || run.text)) {
        const result = add({ id: key("output", chat.chatId, output.id), kind: "output", rank: 4, title: chat.title,
          status: observed(run.status, output.restored),
          requests, chatId: chat.chatId, messageId, agentId: output.runs[0].agentId, runId: output.runs[0].runId, identity: output.id,
          detail: run.text, resultText: run.text, delivered: output.delivery !== "pending" && run.final, updatedAt: request.updatedAt });
        if (!["running", "waiting"].includes(result.status)) result.status = aggregate([result.status, observed(run.status, output.restored)]);
        connect(owner.id, result.id, "answer", requests, result.status);
      }
    }
  }

  // Managed loops work even when the optional conductor queue is disabled.
  for (const entry of entries) {
    if (!entry.mainAgentId) continue;
    const owner = conductor(entry.mainAgentId, undefined);
    for (const task of entry.tasks || []) {
      const taskId = key("task", entry.id, task.id);
      const taskRuns = task.runs || [];
      const requestsOfRun = run => {
        // A delivered follow-up keeps the original parentRunId. Its recorded message owns this attempt.
        if (run.sourceMessageIds?.length) return [...new Set(run.sourceMessageIds.flatMap(messageId => {
          const matches = messageRequests.get(key(entry.mainAgentId, messageId));
          return matches?.size === 1 ? [...matches] : [];
        }))];
        return run.parentRunId ? runRequests.get(key(entry.mainAgentId, run.parentRunId)) || [] : [];
      };
      const parentRequests = [...new Set(taskRuns.flatMap(requestsOfRun))];
      // Keep unbound records in the model without assigning them to a different run's query.
      const requests = [...parentRequests, ...(!taskRuns.length || taskRuns.some(run => !requestsOfRun(run).length) ? [taskId] : [])];
      const taskStatus = stopped(entry.status) ? statusOf(entry.status) : statusOf(task.verificationStatus === "running" ? "running" : task.workStatus);
      const item = add({ id: taskId, kind: "task", rank: 2, title: task.title, status: tasksError && !terminal(taskStatus) ? "unknown" : taskStatus,
        requests, workflowId: entry.id, taskId: task.id, identity: task.id, detail: task.description, updatedAt: entry.updatedAt,
        workAgentId: task.workAgentId || entry.workAgentId, started: taskRuns.length > 0 });
      for (const requestId of parentRequests) nodes.get(requestId)?.children.push(item.status);
      for (const requestId of requests) owner.requests.add(requestId);
      connect(owner.id, item.id, "delegated", requests, item.status);
      // Keep each recorded attempt: an older completed attempt cannot overwrite a current run.
      for (const run of taskRuns) {
        const linkedRequests = requestsOfRun(run), requests = linkedRequests.length ? linkedRequests : [taskId];
        const live = team?.status === "ok" ? team.workers?.find(worker => worker.agentId === run.agentId && worker.latestRun?.runId === run.runId)?.latestRun : undefined;
        // One reading of the run for the tree, the graph and the chat (helper screens H1, H8): the plugin's judgement of
        // the status it judged; a newer live status is read by the same rules (shared/components/state-mark.js runState).
        const shown = helperState(live?.status || run.status, (live?.status || run.status) === run.status ? run.judgement : undefined);
        const state = shown.flow;
        // A helper is named after the owner session that called it (A04-1): its number among that owner's helpers.
        const helperNumber = helperNumbers[entry.mainAgentId]?.[run.agentId];
        const worker = add({ id: key("run", run.agentId, run.runId), kind: run.role === "verification" ? "verification" : "performer", rank: 3,
          title: task.title, status: state, runState: shown, requests, agentId: run.agentId, runId: run.runId, identity: run.agentId,
          ...(Number.isSafeInteger(helperNumber) ? { helperNumber } : {}), workProfile: run.role === "verification" ? "verification" : run.workProfile,
          model: run.model, provider: run.provider, context: contextOf(run.context),
          workflowId: entry.id, taskId: task.id, progressKey: live?.progressKey, resultRecorded: run.result?.availability === "recorded" || Boolean(run.receipt) || live?.report === "present", resultText: run.result?.summary,
          startedAt: run.startedAt, finishedAt: run.finishedAt,
          // What the helper reported: its changed paths and own checks (Work), or its verdict (Verification).
          changedPaths: run.receipt?.changedPaths?.length, changedPathList: Array.isArray(run.receipt?.changedPaths) ? run.receipt.changedPaths : undefined, checksRun: run.receipt?.checksRun, verdict: run.verification?.decision,
          detail: live?.liveActivity?.title || live?.liveActivity?.text || run.result?.summary,
          updatedAt: live?.updatedAt || run.updatedAt || run.finishedAt || run.startedAt });
        connect(item.id, worker.id, "assigned", requests, worker.status);
        if (terminal(worker.status) && (run.result?.availability === "recorded" || run.receipt || live?.report === "present")) connect(worker.id, owner.id, "result", requests, worker.status);
        owner.children.push(item.status === "completed" ? "completed" : worker.status);
      }
      if (!taskRuns.length) owner.children.push(item.status);
    }
  }

  const payloads = kind => rows.filter(row => row.key.startsWith(kind + ":")).map(row => row.payload);
  const queueOwners = new Map();
  for (const item of payloads("conductor")) {
    const owner = conductor(item.id, item.ordinal == null ? item.id : String(item.ordinal), [], "queue-conductor");
    owner.states.push(disconnected ? "unknown" : statusOf(item.status)); queueOwners.set(item.id, owner);
  }
  const workersByRequest = new Map();
  for (const worker of payloads("worker")) {
    if (!workersByRequest.has(worker.requestId)) workersByRequest.set(worker.requestId, []);
    workersByRequest.get(worker.requestId).push(worker);
  }
  for (const item of payloads("request")) {
    const id = key("queue-request", item.id), requests = [id];
    const status = disconnected && !terminal(item.status) ? "unknown" : statusOf(item.status);
    add({ id, kind: "request", rank: 0, title: item.title, status, requests, identity: item.id, queueRequestId: item.id, chatId: item.chatId, routing: { status: item.conductorId ? "completed" : "waiting", agentId: item.conductorId }, queryAt: item.receivedAt, updatedAt: item.receivedAt });
    const owner = queueOwners.get(item.conductorId);
    if (!owner) continue;
    owner.requests.add(id); connect(id, owner.id, "accepted", requests, status);
    for (const worker of workersByRequest.get(item.id) || []) {
      const state = disconnected && !terminal(worker.status) ? "unknown" : statusOf(worker.status);
      const node = add({ id: key("queue-worker", worker.id), kind: "performer", rank: 3, title: worker.title, status: state,
        requests, identity: worker.id, delegationId: worker.id, queueRequestId: item.id, agentId: worker.external?.agentId, runId: worker.external?.runId,
        resultRecorded: Boolean(worker.result), resultText: worker.result?.summary, detail: worker.progress?.step || worker.result?.summary || worker.error?.message, waitReason: worker.waitReason, updatedAt: worker.lastUpdateAt });
      connect(owner.id, node.id, "delegated", requests, state);
      if (terminal(state) && worker.result) connect(node.id, owner.id, "result", requests, state);
      owner.children.push(state);
    }
    if (item.output === "delivered") {
      const result = add({ id: key("queue-output", item.id), kind: "output", rank: 4, title: item.title, status: "completed", identity: item.id, requests });
      connect(owner.id, result.id, "answer", requests, "completed");
    }
  }
  for (const question of payloads("question").filter(item => item.state === "pending")) {
    const owner = queueOwners.get(question.conductor_id), requests = [key("queue-request", question.request_id)];
    if (!owner) continue;
    const item = add({ id: key("question", question.id), kind: "question", rank: 2, title: question.text, status: "needs-human-decision", identity: question.id, requests });
    connect(owner.id, item.id, "question", requests, item.status); owner.children.push(item.status);
  }
  for (const owner of nodes.values()) if (owner.kind === "conductor") {
    const states = owner.states, children = owner.children;
    owner.attention = [...states, ...children].includes("needs-human-decision");
    owner.status = states.includes("running") ? "running" : states.includes("needs-human-decision") ? "needs-human-decision"
      : children.includes("running") || children.includes("waiting-worker") ? "waiting-worker"
        : children.some(status => ["waiting", "needs-human-decision", "unknown"].includes(status)) ? aggregate(children)
          : states.includes("unknown") ? "unknown" : states.includes("waiting") ? "waiting" : "idle";
    owner.requests = [...owner.requests];
  }
  for (const request of nodes.values()) if (["request", "report"].includes(request.kind) && request.status === "completed") {
    if (request.children.includes("running") || request.children.includes("waiting-worker")) request.status = "waiting-worker";
    else if (request.children.some(state => ["waiting", "needs-human-decision", "unknown"].includes(state))) request.status = aggregate(request.children);
  }
  // The host's request ledger is the one request state the chats show too; it replaces the local estimate.
  const stageStatus = globalThis.AgentFactoryRunStatus.flow.stages;
  function indexReportLinks() {
    const runsByAgent = new Map(), members = new Map();
    for (const node of nodes.values()) {
      if (node.kind !== "report") continue;
      if (!runsByAgent.has(node.agentId)) runsByAgent.set(node.agentId, new Map());
      const runs = runsByAgent.get(node.agentId);
      if (!runs.has(node.runId)) runs.set(node.runId, node);
      members.set(node.id, []);
    }
    if (members.size === 0) return { runsByAgent, members };
    for (const collection of [nodes, edges]) {
      for (const member of collection.values()) {
        for (const id of member.requests) members.get(id)?.push(member);
      }
    }
    return { runsByAgent, members };
  }
  let reportLinks;
  const linkedMembers = new Set();
  function linkReport(node, run) {
    reportLinks ??= indexReportLinks();
    const report = reportLinks.runsByAgent.get(run.agentId)?.get(run.runId);
    if (!report) return;
    for (const member of reportLinks.members.get(report.id)) {
      if (member === report) continue;
      if (!linkedMembers.has(member)) {
        member.requests = new Set(member.requests);
        linkedMembers.add(member);
      }
      member.requests.add(node.id);
    }
    // A report can itself receive another report. Its new run identity and inherited
    // memberships must be visible to the next lookup, in original node order.
    if (node.kind === "report" && node !== report) reportLinks = undefined;
    Object.assign(node, { agentId: report.agentId, runId: report.runId, executionStatus: report.executionStatus,
      resultText: report.resultText, activity: report.activity, detail: report.detail });
  }
  for (const item of tracked) {
    // An open request whose route or run has not reached this screen is still drawn: no tracked request is dropped.
    const node = nodes.get(item.id) || add({ id: item.id, kind: "request", rank: 0, title: item.text, status: "unknown", chatId: item.chatId,
      chatTitle: item.chatTitle, messageId: item.messageId, identity: item.messageId, requests: [item.id] });
    if (!["request", "report"].includes(node.kind)) continue;
    node.status = stageStatus[item.stage] || node.status; node.tracked = item;
    // The ledger binds internal result reports to the original query by recorded parent-run identity.
    // Carry that binding into the displayed path instead of dropping the conductor's integrated result.
    for (const run of item.runs || []) if (run.kind === "report") linkReport(node, run);
    if (item.updatedAt) node.updatedAt = item.updatedAt;
  }
  for (const member of linkedMembers) member.requests = [...member.requests];
  // A conductor's header follows the same ledger states as its query rows (observed 2026-10-29: every row had settled
  // while raw observations of older messages kept the header at "상태 미확인"). Running performers still count.
  const headerStatus = { "not-started": "waiting", interviewing: "running", planning: "running", "result-check": "idle", completed: "idle", failed: "idle", cancelled: "idle" };
  for (const owner of nodes.values()) if (owner.kind === "conductor" && !owner.queueConductorId) {
    const assigned = [...edges.values()].filter(edge => edge.to === owner.id && edge.label === "assigned").map(edge => nodes.get(edge.from))
      .filter(node => node && ["request", "report"].includes(node.kind));
    if (!assigned.some(node => node.tracked)) continue;
    const values = [...assigned.map(node => headerStatus[node.status] || node.status),
      ...owner.states.filter(status => ["running", "needs-human-decision"].includes(status)),
      ...owner.children.filter(status => ["running", "waiting-worker"].includes(status)).map(() => "waiting-worker")];
    owner.status = ["running", "needs-human-decision", "waiting-worker", "waiting", "unknown"].find(status => values.includes(status)) || "idle";
    owner.attention = values.includes("needs-human-decision");
  }
  // Preserve roster-only executions in the model without inventing a query relationship.
  for (const worker of team?.status === "ok" ? team.workers || [] : []) {
    const run = worker.latestRun;
    if (run?.runId && nodes.has(key("run", worker.agentId, run.runId))) continue;
    const id = run?.runId ? key("run", worker.agentId, run.runId) : key("worker", worker.agentId), shown = helperState(run?.status, run?.judgement);
    add({ id, kind: worker.role === "verification" ? "verification" : "performer", rank: 3,
      title: worker.current?.[0]?.title || worker.agentId, status: shown.flow, runState: shown, requests: [id],
      agentId: worker.agentId, runId: run?.runId, identity: worker.agentId,
      relationship: "unconfirmed", detail: "", updatedAt: run?.updatedAt });
  }
  // The experimental conductor queue's areas are configuration targets; work-area domains were removed (2026-11-05).
  const domains = new Map();
  for (const domain of performers?.domains || []) if (!domains.has(domain.domainId)) domains.set(domain.domainId, { domainId: domain.domainId, title: domain.domainName });
  for (const area of pools?.areas || []) {
    const existing = domains.get(area.id);
    domains.set(area.id, { ...existing, domainId: area.id, areaId: area.id, parentDomainId: area.domainId, title: existing?.title || area.name });
  }
  for (const domain of domains.values()) {
    const id = key("domain", domain.domainId); add({ id, kind: "domain", rank: 0, status: "unknown", identity: domain.domainId, ...domain, requests: [id] });
  }
  const recordedRuns = new Map(entries.flatMap(entry => entry.tasks || []).flatMap(task => task.runs || []).map(run => [key("run", run.agentId, run.runId), run]));
  const observedWorkers = new Map((team?.workers || []).map(worker => [worker.agentId, worker]));
  for (const node of nodes.values()) if (["performer", "verification"].includes(node.kind)) {
    const observedWorker = observedWorkers.get(node.agentId);
    node.hidden = hiddenWorkers.includes(node.agentId);
    const recorded = recordedRuns.get(key("run", node.agentId, node.runId));
    const live = node.runId && observedWorker?.latestRun?.runId === node.runId ? observedWorker.latestRun : undefined;
    node.model = recorded?.model || live?.model;
    node.reasoningEffort = recorded?.reasoningEffort || (live?.model === node.model ? live?.reasoningEffort : undefined);
    node.provider = recorded?.provider || live?.provider;
    node.workProfile = recorded?.workProfile || observedWorker?.workProfile;
    const order = workerOrder.indexOf(node.agentId); if (order >= 0) node.order = order;
  }
  for (const node of nodes.values()) if (node.model) node.modelLabel = Object.hasOwn(modelAliases, node.model) ? modelAliases[node.model] : node.model;
  // The owner window names an owner's own model (one with no run yet) by the same short names.
  return { nodes: [...nodes.values()], edges: [...edges.values()], modelAliases };
};

// Presentation groups only: never infer task ownership or merge message/run identities.
globalThis.AgentFactoryWorkQueryGroups = function (queries) {
  const groups = new Map();
  for (const query of queries) {
    // Preserve case, numbers, paths and quoted/code content. Only prose spacing and terminal punctuation vary.
    const title = String(query.title || "").trim();
    const normalized = /[`"'<>]/u.test(title) ? title : title.replace(/\s+/gu, " ").replace(/(?<![.!?。！？])[.!?。！？]+$/u, "");
    const key = JSON.stringify([query.assignedSessionId, query.chatId, normalized || query.id]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(query);
  }
  // Position a group at its most recent query; each expanded member keeps its original order.
  const order = new Map(queries.map((query, index) => [query.id, index]));
  return [...groups.values()].sort((a, b) => order.get(a.at(-1).id) - order.get(b.at(-1).id));
};

globalThis.AgentFactoryWorkAttempts = function (worker) {
  const unique = new Map();
  for (const run of worker.attempts || [worker]) unique.set(JSON.stringify([run.agentId, run.runId || run.id]), run);
  const time = run => new Date(run.startedAt || (/^run-\d{8}T/.test(run.runId || "") ? run.runId.slice(4, 8) + "-" + run.runId.slice(8, 10) + "-" + run.runId.slice(10, 12) + "T" + run.runId.slice(13, 15) + ":" + run.runId.slice(15, 17) + ":" + run.runId.slice(17, 19) + "Z" : 0)).getTime() || 0;
  // The projection supplies newest first when timestamps are absent; do not sort by later status updates.
  return [...unique.values()].reverse().sort((a, b) => time(a) - time(b));
};

/* Filter whole recorded request paths, retaining their ownership and result context. */
globalThis.AgentFactoryConductorFlowView = function (model, filter) {
  "use strict";
  filter = filter || {};
  const byId = new Map(model.nodes.map(node => [node.id, node]));
  // A node or edge may belong to several requests. Keep the model's order in each path.
  function membersByRequest(items) {
    const groups = new Map();
    for (const item of items) {
      for (const id of new Set(item.requests)) {
        let members = groups.get(id);
        if (!members) {
          members = [];
          groups.set(id, members);
        }
        members.push(item);
      }
    }
    return groups;
  }
  const nodesByRequest = membersByRequest(model.nodes);
  const edgesByRequest = membersByRequest(model.edges);
  const priority = globalThis.AgentFactoryRunStatus.flow.priority;
  const timestamp = value => value == null ? NaN : new Date(typeof value === "number" ? value * 1000 : value).getTime();
  const now = new Date(filter.now ?? Date.now());
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const values = value => Array.isArray(value) && value.length ? value : [typeof value === "string" && value ? value : "all"];
  const selectedStatuses = values(filter.status), selectedPeriods = values(filter.period);
  const end = filter.to ? new Date(filter.to + "T00:00:00") : undefined;
  if (end) end.setDate(end.getDate() + 1);
  const until = end ? end.getTime() : Infinity;
  const periodMatches = updatedAt => selectedPeriods.some(period => {
    if (period === "all") return true;
    const start = period === "today" ? midnight : period === "week" ? now.getTime() - 7 * 86400000
      : period === "custom" && filter.from ? new Date(filter.from + "T00:00:00").getTime() : -Infinity;
    return updatedAt != null && updatedAt >= start && updatedAt < (period === "custom" ? until : Infinity);
  });
  const query = String(filter.search || "").trim().toLocaleLowerCase();
  const flows = [];
  for (const [id, members] of nodesByRequest) {
    const nodes = filter.showHidden ? members : members.filter(node => !node.hidden);
    const original = byId.get(id);
    const root = original && (filter.showHidden || !original.hidden) ? original : nodes.find(node => !["conductor", "output"].includes(node.kind));
    if (!root) continue;
    const owners = nodes.filter(node => ["conductor", "router"].includes(node.kind));
    const tasks = nodes.filter(node => node.kind === "task");
    // Current task state governs earlier attempts; an old failed attempt does not reopen a completed task.
    const states = [root.status, ...tasks.map(node => node.status), ...nodes.filter(node => node.kind === "question").map(node => node.status),
      ...(!tasks.length ? nodes.filter(node => ["performer", "verification"].includes(node.kind)).map(node => node.status) : [])];
    // A request the host ledger tracks has exactly that state; the ledger already weighed its tasks.
    const status = globalThis.AgentFactoryConductorFlowStatus(root.tracked ? root : { status: priority.find(value => states.includes(value)) || "unknown" });
    // Confirmation is a UI observation, not execution completion. Never hide a live descendant.
    const active = value => ["running", "needs-human-decision", "waiting-worker", "waiting", "not-started", "interviewing", "planning"].includes(value);
    const liveChildren = tasks.some(node => active(node.status)) || (!tasks.length && nodes.some(node => ["performer", "verification"].includes(node.kind) && active(node.status)));
    if (filter.attentionOnly && (root.acknowledged || root.tracked?.stage === "completed") && !active(root.status) && !liveChildren) continue;
    const times = nodes.filter(node => !["conductor", "router"].includes(node.kind)).map(node => timestamp(node.updatedAt)).filter(Number.isFinite);
    const updatedAt = times.length ? Math.max(...times) : undefined;
    if (filter.conductor && !owners.some(node => node.id === filter.conductor)) continue;
    if (!selectedStatuses.some(value => value === "all" || value === status)) continue;
    if (!periodMatches(updatedAt)) continue;
    if (query && !nodes.some(node => [node.title, node.chatTitle, node.sessionLabel, node.detail, node.identity, node.agentId, node.runId, node.model, node.workProfile].some(value => String(value || "").toLocaleLowerCase().includes(query)))) continue;
    const nodeIds = new Set(nodes.map(node => node.id));
    flows.push({ id, root, nodes, owners, status, updatedAt,
      edges: (edgesByRequest.get(id) || []).filter(edge => nodeIds.has(edge.from) && nodeIds.has(edge.to)) });
  }
  const groups = new Map();
  for (const flow of flows.filter(item => item.root.kind !== "domain")) for (const owner of flow.owners.length ? flow.owners : [undefined]) {
    const id = owner?.id || "";
    if (!groups.has(id)) groups.set(id, { owner, flows: [] });
    groups.get(id).flows.push(flow);
  }
  // A recorded idle conductor remains visible when no request filter asks for a matching path.
  if (!filter.attentionOnly && selectedStatuses.includes("all") && !query && selectedPeriods.includes("all")) {
    for (const owner of model.nodes.filter(node => node.kind === "conductor" && !node.requests.length && (!filter.conductor || node.id === filter.conductor))) {
      if (!groups.has(owner.id)) groups.set(owner.id, { owner, flows: [] });
    }
  }
  return { flows, groups: [...groups.values()] };
};

/* Conductor parents with chronological query children, then the performers that conductor called with their current
   state (Human request 2026-11-07, message d8bdae8d); only recorded assignments supply performers. */
globalThis.AgentFactoryWorkTree = function (view) {
  "use strict";
  const time = value => new Date(typeof value === "number" ? value * 1000 : value || 0).getTime() || 0;
  // An owner's area reads like its chat, the newest query at the bottom (Human 2026-11-15, messages 5a5380ec and eb38ae5e:
  // "담당자 질문 항상 맨밑에", "담당자의 채팅영역"). An owner runs its queries one at a time, so the order its runs started is
  // the order they were sent, whether or not a route was recorded (interview answers and mentions skip the router). Queries
  // not started yet follow, in the order the route store kept them.
  const chronological = items => [...items].sort((a, b) => {
    const started = (b.runStartedAt ? 1 : 0) - (a.runStartedAt ? 1 : 0);
    if (a.runStartedAt && b.runStartedAt) return a.runStartedAt - b.runStartedAt;
    // A query no run took yet (waiting, or failed before it started) follows the started ones, at the bottom where it was
    // sent; placed first it fell out of the shown latest queries (observed 2026-11-30, message 3758e2d1).
    if (started) return started;
    return a.chatId === b.chatId && Number.isInteger(a.queryOrder) && Number.isInteger(b.queryOrder)
      ? a.queryOrder - b.queryOrder : time(a.queryAt) && time(b.queryAt) ? time(a.queryAt) - time(b.queryAt) : 0;
  });
  const key = (...parts) => JSON.stringify(parts);
  function workersOf(flow, owner) {
    const tasks = new Set(flow.nodes.filter(item => item.kind === "task" && flow.edges.some(edge => edge.from === owner.id && edge.to === item.id)).map(item => item.id));
    const groups = new Map();
    for (const item of flow.nodes.filter(item => ["performer", "verification"].includes(item.kind) && flow.edges.some(edge => edge.to === item.id && (edge.from === owner.id || tasks.has(edge.from))))) {
      const id = item.agentId || item.identity;
      if (!groups.has(id)) groups.set(id, new Map());
      groups.get(id).set(item.id, item);
    }
    return [...groups.entries()].map(([id, runs]) => {
      const attempts = [...runs.values()].map((item, index) => ({ item, index }))
        .sort((a, b) => time(b.item.updatedAt) - time(a.item.updatedAt) || b.index - a.index).map(value => value.item);
      const item = attempts.find(item => ["running", "waiting", "needs-human-decision"].includes(item.status)) || attempts[0];
      return { item, treeId: key("worker-session", owner.id, id), attempts: [item, ...attempts.filter(value => value !== item)], runs: [...runs.values()] };
    });
  }
  function sessions(flows) {
    const owners = new Map(), unassigned = [];
    for (const group of view.groups) if (group.owner?.registeredSession) owners.set(group.owner.id, { owner: group.owner, flows: new Map() });
    // A soloist session owns its queries and helpers as a conductor's owner does (live audit L1, 2026-12-04: the tree read
    // "질의가 없습니다" while a soloist's two helpers ran); a helper's own session (performer) is listed under its owner.
    for (const flow of flows.filter(flow => !["report", "domain"].includes(flow.root.kind) && flow.root.sessionRole !== "performer" && !flow.owners.some(owner => owner.sessionRole === "performer"))) {
      const conductors = flow.owners.filter(owner => owner.kind === "conductor");
      if (!conductors.length) {
        const status = globalThis.AgentFactoryRunStatus.flow.routing.includes(flow.root.routing?.status) ? flow.root.routing.status : "unknown";
        if (flow.root.kind === "request") unassigned.push({ ...flow.root, workers: [], assignmentKey: "work.routing." + status });
      }
      for (const owner of conductors) {
        if (!owners.has(owner.id)) owners.set(owner.id, { owner, flows: new Map() });
        owners.get(owner.id).flows.set(flow.id, flow);
      }
    }
    const active = status => ["running", "waiting", "needs-human-decision", "waiting-worker"].includes(status);
    const branches = [...owners.values()].map(({ owner, flows }) => {
      const queries = [], called = new Map();
      for (const flow of flows.values()) {
        const workers = workersOf(flow, owner);
        if (flow.root.kind === "request" && flow.root.sourceMessage !== false) queries.push({ ...flow.root, assignedSessionId: owner.agentId || owner.identity,
          workers: workers.map(branch => ({ ...branch.item, attempts: branch.attempts })) });
        // Every performer this conductor called, across all of its requests: one row per performer, its live or latest run first.
        for (const branch of workers) {
          const id = branch.item.agentId || branch.item.identity;
          // Recorded order is kept so equal times resolve like a query's own performer cell (the later record first).
          const runs = new Map([...(called.get(id) || []), ...branch.runs].map(run => [run.id, run]));
          called.set(id, [...runs.values()]);
        }
        // A task assigned to a performer that has not started (queued, or stopped for a decision) still shows who holds it.
        for (const task of flow.nodes.filter(item => item.kind === "task" && !item.started && item.workAgentId && !globalThis.AgentFactoryRunStatus.terminal.includes(item.status)
          && flow.edges.some(edge => edge.from === owner.id && edge.to === item.id))) {
          if (called.has(task.workAgentId)) continue;
          called.set(task.workAgentId, [{ id: key("assigned", task.id), kind: "performer", agentId: task.workAgentId, identity: task.workAgentId,
            title: task.title, status: task.status, updatedAt: task.updatedAt, workflowId: task.workflowId, taskId: task.taskId, requests: task.requests }]);
        }
      }
      const performers = [...called.entries()].map(([id, runs]) => {
        const attempts = runs.map((item, index) => ({ item, index })).sort((a, b) => time(b.item.updatedAt) - time(a.item.updatedAt) || b.index - a.index).map(value => value.item);
        const item = attempts.find(run => active(run.status)) || attempts[0];
        return { ...item, attempts: [item, ...attempts.filter(value => value !== item)], performerId: id };
      }).sort((a, b) => Number(active(b.status)) - Number(active(a.status)) || time(b.updatedAt) - time(a.updatedAt));
      const ordered = chronological(queries), current = ordered.at(-1);
      const currentRun = ordered.findLast(query => query.agentId === owner.agentId);
      const item = { ...owner, requests: [...flows.keys()], sessionId: owner.agentId || owner.identity,
        chatId: current?.chatId || owner.chatId, agentId: owner.agentId,
        runId: currentRun?.runId || owner.runId, currentRequestId: current?.id, taskMode: currentRun?.taskMode,
        resultText: currentRun?.resultText };
      const group = performers.length ? [{ item: { id: key("performers", owner.id), kind: "performer-group", title: owner.agentId || owner.identity,
        status: globalThis.AgentFactoryRunStatus.flow.workerGroup.find(status => performers.some(worker => worker.status === status)) || performers[0].status,
        workers: performers } }] : [];
      return { item, queries: ordered, children: [...ordered.map(item => ({ item })), ...group] };
    });
    // Internal continuation records remain in the graph/history, but a session with no
    // user query is not an empty waiting row in the conversation tree. Cause (2026-11-01): every past Main session
    // named only by a runtime loop record (project.tasks mainAgentId) became a "지휘자 · 모델 - · 대기" header.
    // A session whose recorded task is still active stays visible so live work is never hidden.
    const activeTask = owner => (owner.children || []).some(status => ["running", "waiting-worker", "needs-human-decision", "waiting"].includes(status));
    const visibleBranches = branches.filter(branch => branch.queries.length || branch.item.registeredSession || activeTask(branch.item));
    const names = visibleBranches.map(branch => branch.item.chatTitle || branch.item.title);
    for (const branch of visibleBranches) {
      const name = branch.item.chatTitle || branch.item.title;
      // Parallel sessions of one chat (`<session>-c2`, …) keep their lane suffix so they never look identical.
      const session = String(branch.item.sessionId).replace(/^main-/, ""), lane = session.match(/-(c\d+)$/)?.[1];
      if (names.filter(value => value === name).length > 1) branch.item.displayName = name + " · " + session.slice(0, 8) + (lane ? "-" + lane : "");
    }
    // An unassigned message may have failed or been cancelled; it is not necessarily waiting.
    for (const status of globalThis.AgentFactoryRunStatus.flow.unassigned) {
      const queries = unassigned.filter(item => item.assignmentKey === "work.routing." + status);
      if (queries.length) visibleBranches.push({ item: { id: "work-unassigned-" + status, kind: "unassigned", titleKey: "work.routing." + status, status },
        children: chronological(queries).map(item => ({ item })) });
    }
    return visibleBranches;
  }
  return sessions(view.flows);
};
