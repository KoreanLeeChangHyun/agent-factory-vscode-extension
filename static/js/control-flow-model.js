/* UI status groups leave the recorded stages intact for navigation and execution history. */
globalThis.AgentFactoryConductorFlowStatus = function (item) {
  "use strict";
  const status = item.tracked?.stage || item.status;
  if (["interviewing", "planning"].includes(status)) return item.tracked?.next === "user" ? "waiting" : "running";
  if (["not-started", "needs-human-decision", "waiting-internal", "waiting-worker", "result-check", "idle"].includes(status)) return "waiting";
  if (status === "skipped") return "cancelled";
  return ["running", "waiting", "failed", "completed", "cancelled"].includes(status) ? status : "unknown";
};

/* Read-only graph projection. Only recorded identities establish ownership or request relationships. */
globalThis.AgentFactoryConductorFlowModel = function (source) {
  "use strict";
  const { chats = [], entries = [], team, rows = [], disconnected = false, tasksError = false, tracked = [] } = source;
  const nodes = new Map(), edges = new Map(), runRequests = new Map();
  const key = (...parts) => JSON.stringify(parts);
  const terminal = status => ["completed", "failed", "cancelled", "skipped"].includes(status);
  const statusOf = status => {
    if (["running", "planning", "streaming", "cancelling", "cancel-requested", "awaiting-synthesis"].includes(status)) return "running";
    if (["needs-human-decision", "awaiting-approval"].includes(status)) return "needs-human-decision";
    if (["delegated", "awaiting-workers"].includes(status)) return "waiting-worker";
    if (["waiting", "pending", "queued", "ready", "accepted", "dispatched", "held", "blocked", "awaiting-answer", "queued-for-instance"].includes(status)) return "waiting";
    if (["idle", "completed", "failed", "cancelled", "skipped"].includes(status)) return status;
    return "unknown";
  };
  const aggregate = values => ["running", "needs-human-decision", "waiting-worker", "waiting", "unknown", "failed", "cancelled", "completed", "skipped", "idle"].find(status => values.includes(status)) || "unknown";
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
  // A chat's internal Main sessions (`<primary>-c<N>`) answer its concurrent messages; they have no chat of their own,
  // so their questions and tasks are drawn under the primary session (Human request b7b5fac2).
  const primaryOf = agentId => /^(main-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-c\d+$/.exec(agentId || "")?.[1] || agentId;
  function conductor(agentId, title, requests = [], prefix = "agent") {
    if (prefix === "agent") agentId = primaryOf(agentId);
    return add({ id: key(prefix, agentId), kind: "conductor", rank: 1, title: title || agentId, agentId: prefix === "agent" ? agentId : undefined,
      identity: agentId, status: "unknown", requests });
  }
  function observed(status, restored) { return restored && !terminal(status) ? "unknown" : statusOf(status); }

  for (const chat of chats) {
    const routes = new Map((chat.routes || []).map(route => [route.messageId, route]));
    // A decision answer or "continue current request" message belongs to the request it follows (recorded evidence).
    const requestOfRun = new Map();
    const runs = new Map();
    for (const output of chat.outputs || []) for (const run of output.runs || []) {
      for (const messageId of run.messageIds?.length ? run.messageIds : [run.runId]) runs.set(messageId, { run, output });
    }
    for (const messageId of new Set([...routes.keys(), ...runs.keys()])) {
      const route = routes.get(messageId), { run, output } = runs.get(messageId) || {};
      const followed = route?.follows ? requestOfRun.get(route.follows) : undefined;
      if (followed) {
        if (run) {
          requestOfRun.set(run.runId, followed);
          runRequests.set(key(run.agentId, run.runId), [followed, ...runRequests.get(key(run.agentId, run.runId)) || []]);
          const owner = conductor(run.agentId, chat.title || run.agentId, [followed]);
          owner.states.push(observed(run.status, output.restored && !run.settled));
        }
        continue;
      }
      const id = key("message", chat.chatId, messageId), requests = [id];
      if (run) requestOfRun.set(run.runId, id);
      // A finished routing step only chose a session: without a run the request has not started.
      const requestStatus = run ? observed(run.status, output.restored && !run.settled)
        : route && ["completed", "skipped"].includes(route.status) ? (route.restored ? "unknown" : "waiting") : observed(route?.status, route?.restored);
      const title = route?.request || run?.request || messageId;
      // Older cached internal deliveries have this explicit runtime marker. They are reports, never new user requests.
      const report = title.startsWith("[Engine workflow result — not a new Human request]");
      const activity = requestStatus === "running" && !run?.final ? run?.activity?.text || run?.commentary : undefined;
      const request = add({ id, kind: report ? "report" : "request", rank: 0, title, titleKey: report ? "conductorFlow.report" : undefined, status: requestStatus,
        chatId: chat.chatId, chatTitle: chat.title, messageId, identity: messageId, requests,
        agentId: run?.agentId, runId: run?.runId, activity, activityPhase: activity ? run?.activity?.phase : undefined, detail: activity || run?.commentary || route?.explanation,
        updatedAt: newest(route?.observedAt, output?.observedAt, run?.updatedAt, run?.finishedAt, run?.startedAt) });
      const agentId = run?.agentId || route?.agentId;
      if (!agentId) {
        // A routing observation without an assigned session never manufactures an owner.
        const router = add({ id: key("router", chat.chatId), kind: "router", rank: 1, title: chat.title, status: observed(route?.status, route?.restored), requests });
        connect(id, router.id, "routing", requests, router.status); continue;
      }
      const owner = conductor(agentId, route?.topic || chat.title || agentId, requests);
      owner.chatTitle = chat.title;
      // Assigned but not started: the request waits in this conductor (Human decision 2026-10-20).
      owner.states.push(run ? observed(run.status, output.restored && !run.settled) : requestStatus === "waiting" ? "waiting" : "unknown");
      // Logs and chat open by session and run, so only the primary's own run is linked; the question keeps its own run.
      if (run && run.agentId === owner.agentId) owner.runId = run.runId;
      if (activity || run?.commentary) owner.detail = activity || run.commentary;
      connect(id, owner.id, "assigned", requests, request.status);
      if (run) runRequests.set(key(agentId, run.runId), requests.concat(runRequests.get(key(agentId, run.runId)) || []));
      if (output && (run.final || run.text || output.synthesis?.status === "ready")) {
        const result = add({ id: key("output", chat.chatId, output.id), kind: "output", rank: 4, title: chat.title,
          status: output.editor?.status === "running" ? "running" : output.delivery === "pending" || output.editor?.status === "waiting" ? "waiting" : observed(run.status, output.restored),
          requests, chatId: chat.chatId, messageId, agentId: output.runs[0].agentId, runId: output.runs[0].runId, identity: output.id,
          detail: output.synthesis?.text || run.text, updatedAt: request.updatedAt });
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
      const parentRequests = [...new Set((task.runs || []).flatMap(run => run.parentRunId ? runRequests.get(key(entry.mainAgentId, run.parentRunId)) || [] : []))];
      // Missing parent-run evidence leaves this task independently selectable; it is never attributed to the latest message.
      const requests = parentRequests.length ? parentRequests : [taskId];
      const taskRuns = task.runs || [];
      const taskStatus = terminal(entry.status) ? statusOf(entry.status) : statusOf(task.verificationStatus === "running" ? "running" : task.workStatus);
      const item = add({ id: taskId, kind: "task", rank: 2, title: task.title, status: tasksError && !terminal(taskStatus) ? "unknown" : taskStatus,
        requests, workflowId: entry.id, taskId: task.id, identity: task.id, detail: task.description, updatedAt: entry.updatedAt });
      for (const requestId of parentRequests) nodes.get(requestId)?.children.push(item.status);
      owner.requests = [...new Set([...owner.requests, ...requests])];
      connect(owner.id, item.id, "delegated", requests, item.status);
      // Keep each recorded attempt: an older completed attempt cannot overwrite a current run.
      for (const run of taskRuns) {
        const live = team?.status === "ok" ? team.workers?.find(worker => worker.agentId === run.agentId && worker.latestRun?.runId === run.runId)?.latestRun : undefined;
        const state = tasksError && !terminal(run.status) ? "unknown" : statusOf(live?.status || run.status);
        const worker = add({ id: key("run", run.agentId, run.runId), kind: run.role === "verification" ? "verification" : "performer", rank: 3,
          title: task.title, status: state, requests, agentId: run.agentId, runId: run.runId, identity: run.agentId,
          workflowId: entry.id, taskId: task.id, progressKey: live?.progressKey,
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
  for (const item of payloads("request")) {
    const id = key("queue-request", item.id), requests = [id];
    const status = disconnected && !terminal(item.status) ? "unknown" : statusOf(item.status);
    add({ id, kind: "request", rank: 0, title: item.title, status, requests, identity: item.id, chatId: item.chatId, updatedAt: item.receivedAt });
    const owner = queueOwners.get(item.conductorId);
    if (!owner) continue;
    owner.requests.push(id); connect(id, owner.id, "accepted", requests, status);
    const workers = payloads("worker").filter(worker => worker.requestId === item.id);
    for (const worker of workers) {
      const state = disconnected && !terminal(worker.status) ? "unknown" : statusOf(worker.status);
      const node = add({ id: key("queue-worker", worker.id), kind: "performer", rank: 3, title: worker.title, status: state,
        requests, identity: worker.id, agentId: worker.external?.agentId, runId: worker.external?.runId,
        detail: worker.progress?.step || worker.result?.summary || worker.error?.message, waitReason: worker.waitReason, updatedAt: worker.lastUpdateAt });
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
    owner.requests = [...new Set(owner.requests)];
  }
  for (const request of nodes.values()) if (["request", "report"].includes(request.kind) && request.status === "completed") {
    if (request.children.includes("running") || request.children.includes("waiting-worker")) request.status = "waiting-worker";
    else if (request.children.some(state => ["waiting", "needs-human-decision", "unknown"].includes(state))) request.status = aggregate(request.children);
  }
  // The host's request ledger is the one request state the chats show too; it replaces the local estimate.
  const stageStatus = { "not-started": "not-started", interviewing: "interviewing", planning: "planning", running: "running", "needs-human-decision": "needs-human-decision", "waiting-internal": "waiting-worker",
    failed: "failed", cancelled: "cancelled", "result-check": "result-check", completed: "completed", unconfirmed: "unknown" };
  for (const item of tracked) {
    // An open request whose route or run has not reached this screen is still drawn: no tracked request is dropped.
    const node = nodes.get(item.id) || add({ id: item.id, kind: "request", rank: 0, title: item.text, status: "unknown", chatId: item.chatId,
      chatTitle: item.chatTitle, messageId: item.messageId, identity: item.messageId, requests: [item.id] });
    if (!["request", "report"].includes(node.kind)) continue;
    node.status = stageStatus[item.stage] || node.status; node.tracked = item;
    if (item.updatedAt) node.updatedAt = item.updatedAt;
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
};

/* Filter whole recorded request paths, retaining their ownership and result context. */
globalThis.AgentFactoryConductorFlowView = function (model, filter) {
  "use strict";
  filter = filter || {};
  const byId = new Map(model.nodes.map(node => [node.id, node]));
  const ids = [...new Set(model.nodes.flatMap(node => node.requests))];
  const priority = ["running", "needs-human-decision", "waiting-worker", "not-started", "interviewing", "planning", "waiting", "unknown", "failed", "result-check", "cancelled", "completed", "skipped", "idle"];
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
  for (const id of ids) {
    const nodes = model.nodes.filter(node => node.requests.includes(id));
    const root = byId.get(id) || nodes.find(node => !["conductor", "output"].includes(node.kind));
    if (!root) continue;
    const owners = nodes.filter(node => ["conductor", "router"].includes(node.kind));
    const tasks = nodes.filter(node => node.kind === "task");
    // Current task state governs earlier attempts; an old failed attempt does not reopen a completed task.
    const states = [root.status, ...tasks.map(node => node.status), ...nodes.filter(node => node.kind === "question").map(node => node.status),
      ...(!tasks.length ? nodes.filter(node => ["performer", "verification"].includes(node.kind)).map(node => node.status) : [])];
    // A request the host ledger tracks has exactly that state; the ledger already weighed its tasks.
    const status = globalThis.AgentFactoryConductorFlowStatus(root.tracked ? root : { status: priority.find(value => states.includes(value)) || "unknown" });
    const times = nodes.filter(node => !["conductor", "router"].includes(node.kind)).map(node => timestamp(node.updatedAt)).filter(Number.isFinite);
    const updatedAt = times.length ? Math.max(...times) : undefined;
    if (filter.conductor && !owners.some(node => node.id === filter.conductor)) continue;
    if (!selectedStatuses.some(value => value === "all" || value === status)) continue;
    if (!periodMatches(updatedAt)) continue;
    if (query && !nodes.some(node => [node.title, node.chatTitle, node.detail].some(value => String(value || "").toLocaleLowerCase().includes(query)))) continue;
    const nodeIds = new Set(nodes.map(node => node.id));
    flows.push({ id, root, nodes, owners, status, updatedAt,
      edges: model.edges.filter(edge => edge.requests.includes(id) && nodeIds.has(edge.from) && nodeIds.has(edge.to)) });
  }
  const groups = new Map();
  for (const flow of flows) for (const owner of flow.owners.length ? flow.owners : [undefined]) {
    const id = owner?.id || "";
    if (!groups.has(id)) groups.set(id, { owner, flows: [] });
    groups.get(id).flows.push(flow);
  }
  // A recorded idle conductor remains visible when no request filter asks for a matching path.
  if (selectedStatuses.includes("all") && !query && selectedPeriods.includes("all")) {
    for (const owner of model.nodes.filter(node => node.kind === "conductor" && !node.requests.length && (!filter.conductor || node.id === filter.conductor))) {
      if (!groups.has(owner.id)) groups.set(owner.id, { owner, flows: [] });
    }
  }
  return { flows, groups: [...groups.values()] };
};
