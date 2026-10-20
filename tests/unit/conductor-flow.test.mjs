import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";
import { build as bundle } from "esbuild";
import { createRequire } from "node:module";

const context = vm.createContext({});
vm.runInContext(await readFile(new URL("../../static/js/control-flow-model.js", import.meta.url), "utf8"), context);
const build = input => JSON.parse(JSON.stringify(context.AgentFactoryConductorFlowModel(input)));
const route = (messageId, agentId = "main-a") => ({ messageId, agentId, request: messageId, status: "completed" });
const run = (runId, messageId, status = "completed") => ({ agentId: "main-a", runId, messageIds: [messageId], request: messageId, status, final: status === "completed", text: status === "completed" ? "Answer" : "" });
const chat = (runs = [run("r1", "m1")]) => ({ chatId: "chat", title: "Main chat", routes: [route("m1"), route("m2")], outputs: [{ id: "answer", runs }] });
const task = (id, status, parentRunId = "r1") => ({ id, title: id, workStatus: status, runs: [{ role: "work", agentId: "worker-" + id, runId: "run-" + id, parentRunId, status }] });
const entry = tasks => ({ id: "workflow", mainAgentId: "main-a", status: "active", tasks });

test('current Main activity survives tracking and never appears live after restore or completion', () => {
  const active = { ...run('r1', 'm1', 'running'), commentary: 'Reviewing layout', activity: { id: 'tool', phase: 'started', text: 'Read timeline.css' } };
  const snapshot = chat([active]); snapshot.routes = [route('m1')];
  let graph = build({ chats: [snapshot], tracked: [{ id: JSON.stringify(['message', 'chat', 'm1']), stage: 'running', next: 'conductor', reason: 'conductor-running' }] });
  assert.equal(graph.nodes.find(node => node.kind === 'request').activity, 'Read timeline.css');
  snapshot.outputs[0].restored = true;
  graph = build({ chats: [snapshot] });
  assert.equal(graph.nodes.find(node => node.kind === 'request').activity, undefined);
  snapshot.outputs[0].restored = false; active.final = true; active.status = 'completed';
  graph = build({ chats: [snapshot] });
  assert.equal(graph.nodes.find(node => node.kind === 'request').activity, undefined);
});

test('output queue waits do not appear as active output work or keep the conductor running', () => {
  for (const status of ['waiting', 'running']) {
    const snapshot = chat([run('r1', 'm1')]); snapshot.routes = [route('m1')];
    snapshot.outputs[0].editor = { status }; snapshot.outputs[0].delivery = 'pending'; snapshot.outputs[0].synthesis = { status: 'pending' };
    const graph = build({ chats: [snapshot] });
    assert.equal(graph.nodes.find(node => node.kind === 'output').status, status);
    assert.notEqual(graph.nodes.find(node => node.kind === 'conductor').status, 'running');
  }
});

test("message identity and exact parent-run references determine highlighted paths", () => {
  const graph = build({ chats: [chat()], entries: [entry([task("linked", "running"), task("unlinked", "running", undefined)])] });
  const input = graph.nodes.find(node => node.kind === "request" && node.messageId === "m1");
  const linked = graph.nodes.find(node => node.kind === "task" && node.taskId === "linked");
  assert.deepEqual(linked.requests, [input.id]);
  // An actual absent parent is independent of messages, including a newer one in the same conversation.
  const independent = task("independent", "running"); delete independent.runs[0].parentRunId;
  const separate = build({ chats: [chat()], entries: [entry([independent])] });
  const orphan = separate.nodes.find(node => node.kind === "task");
  assert.deepEqual(orphan.requests, [orphan.id]);
  assert.equal(separate.edges.some(edge => edge.from === input.id && edge.to === orphan.id), false);
  assert.equal(graph.nodes.filter(node => node.kind === "conductor").length, 1);
});

test("an ended Main response leaves active performers visible and the conductor waiting", () => {
  const done = task("done", "completed"); done.runs[0].result = { availability: "recorded", summary: "Done" };
  const graph = build({ chats: [chat()], entries: [entry([task("active", "running"), done])] });
  assert.equal(graph.nodes.find(node => node.kind === "conductor").status, "waiting-worker");
  assert.equal(graph.nodes.find(node => node.identity === "worker-active").status, "running");
  assert.equal(graph.nodes.find(node => node.identity === "worker-done").status, "completed");
  assert.equal(graph.nodes.find(node => node.kind === "request" && node.messageId === "m1").status, "waiting-worker");
  assert.equal(graph.edges.filter(edge => edge.label === "result").length, 1);
});

test("live activity can only override its exact run, and terminal workflows have no pending phantom steps", () => {
  const old = task("old", "completed"); old.verificationStatus = "pending"; old.verificationDisposition = "not-requested";
  const live = { status: "ok", workers: [{ agentId: "worker-old", latestRun: { runId: "another-run", status: "running", liveActivity: { text: "Unrelated" } } }] };
  const graph = build({ entries: [{ ...entry([old]), status: "completed" }], team: live });
  assert.equal(graph.nodes.find(node => node.kind === "performer").status, "completed");
  assert.equal(graph.nodes.some(node => node.kind === "verification"), false);
  assert.equal(graph.nodes.find(node => node.kind === "task").status, "completed");
  const current = build({ entries: [entry([task("live", "running")])], team: { status: "ok", workers: [{ agentId: "worker-live", latestRun: { runId: "run-live", status: "running", liveActivity: { text: "Checking keyboard navigation" } } }] } });
  assert.equal(current.nodes.find(node => node.kind === "performer").detail, "Checking keyboard navigation");
});

test("restored observations and failed task refreshes retain evidence without claiming active execution", () => {
  const snapshot = chat([run("r1", "m1", "running")]); snapshot.outputs[0].restored = true;
  snapshot.routes = [route("m1")]; snapshot.routes[0].restored = true;
  let graph = build({ chats: [snapshot] });
  assert.equal(graph.nodes.find(node => node.kind === "conductor").status, "unknown");
  assert.equal(graph.nodes.find(node => node.kind === "request").status, "unknown");
  graph = build({ entries: [entry([task("active", "running")])], tasksError: true });
  assert.equal(graph.nodes.find(node => node.kind === "performer").status, "unknown");
  assert.equal(graph.nodes.find(node => node.kind === "task").status, "unknown");
  assert.equal(graph.edges.some(edge => edge.label === "result"), false, "No result-return edge without result evidence");
});

test("an unassigned routing observation never creates a conductor", () => {
  const graph = build({ chats: [{ chatId: "a", routes: [{ messageId: "new", status: "running" }] }] });
  assert.equal(graph.nodes.some(node => node.kind === "conductor"), false);
  assert.equal(graph.nodes.find(node => node.kind === "router").status, "running");
});

test("an explicitly marked cached workflow report is not presented as a new user request", () => {
  const report = { ...route("report"), request: '[Engine workflow result — not a new Human request] {"completed":true}' };
  const graph = build({ chats: [{ chatId: "a", routes: [report] }] });
  assert.equal(graph.nodes.some(node => node.kind === "request"), false);
  assert.equal(graph.nodes.find(node => node.kind === "report").titleKey, "conductorFlow.report");
});

test("a combined answer's log target follows its recorded source order, independently of graph traversal", () => {
  const first = run("r1", "m1"), second = { ...run("r2", "m2"), agentId: "main-b" };
  const graph = build({ chats: [{ chatId: "chat", routes: [route("m1"), route("m2", "main-b")], outputs: [{ id: "combined", runs: [second, first] }] }] });
  const answer = graph.nodes.find(node => node.kind === "output");
  assert.equal(answer.agentId, "main-b");
  assert.equal(answer.runId, "r2");
  assert.equal(answer.requests.length, 2);
});

test("queue disconnection marks active states unknown while preserving completed evidence and questions", () => {
  const row = (kind, id, payload) => ({ key: kind + ":" + id, payload: { id, ...payload } });
  const rows = [row("conductor", "c1", { status: "idle" }), row("request", "q1", { conductorId: "c1", title: "Queue request", status: "delegated" }),
    row("worker", "w1", { requestId: "q1", status: "running" }), row("worker", "w2", { requestId: "q1", status: "completed", result: { summary: "Done" } }),
    row("question", "question", { conductor_id: "c1", request_id: "q1", state: "pending", text: "Choose format" })];
  const graph = build({ rows, disconnected: true });
  assert.equal(graph.nodes.find(node => node.identity === "w1").status, "unknown");
  assert.equal(graph.nodes.find(node => node.identity === "w2").status, "completed");
  assert.equal(graph.nodes.find(node => node.kind === "question").status, "needs-human-decision");
  assert.equal(graph.nodes.find(node => node.kind === "conductor").attention, true);
});

test("the host forwards queue projections to ready conductor and performer screens only in the owning project", async () => {
  const compiled = await bundle({ entryPoints: ["src/infrastructure/vscode/windows/control-center-window.ts"], bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name), console, process, Buffer });
  const host = Object.create(module.exports.ControlCenterWindows.prototype), received = {};
  host.centers = new Map();
  for (const [root, view, ready] of [["/project", "flow", true], ["/project", "performers", true], ["/other", "flow", true], ["/project", "logs", true], ["/waiting", "flow", false]]) {
    const key = root + "\0" + view; received[key] = [];
    host.centers.set(key, { conductorReady: ready, panel: { webview: { postMessage(message) { received[key].push(message); return Promise.resolve(true); } } } });
  }
  host.forwardConductor("/project", { type: "feed", cursor: 4, emittedAt: 1, entries: [{ kind: "state", id: 3 }, { kind: "chat", id: 4 }] });
  assert.equal(received["/project\0flow"].length, 1);
  assert.equal(received["/project\0performers"].length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(received["/project\0flow"][0].entries)), [{ kind: "state", id: 3 }]);
  assert.equal(received["/other\0flow"].length, 0);
  assert.equal(received["/project\0logs"].length, 0);
  host.forwardConductor("/waiting", { type: "role", role: "leader" });
  assert.equal(received["/waiting\0flow"].length, 0, "No feed before the initial snapshot is ready");
  host.forwardConductor("/project", { type: "role", role: "disconnected" });
  assert.equal(received["/project\0flow"].at(-1).role, "disconnected");
  const cached = { status: "ok", workers: [] };
  host.team = { async live() { throw new Error("live read unavailable"); } };
  const screen = view => ({ view, team: { roster: cached, readAt: Date.now(), basis: "unchanged" } });
  assert.equal((await host.readTeam("/project", screen("flow"), "unchanged")).status, "error", "The conductor screen reports failed live reads instead of claiming cached active states");
  assert.equal(await host.readTeam("/project", screen("performers"), "unchanged"), cached, "Other screens retain their existing read policy");
});


test("a run settled from its runtime record shows its end state, even from a cached chat observation", () => {
  const settledChat = (status, restored) => ({ chatId: "worker", title: "Work agent · work-a", routes: [], outputs: [{ id: "output-r", restored,
    runs: [{ agentId: "work-a", runId: "r", messageIds: [], request: "", status, final: false, text: "", settled: status !== "running" ? true : undefined }] }] });
  const state = (status, restored) => {
    const graph = build({ chats: [settledChat(status, restored)] });
    return [graph.nodes.find(node => node.kind === "request").status, graph.nodes.find(node => node.kind === "conductor").status];
  };
  assert.deepEqual(state("running", false), ["running", "running"], "Before: the closed chat's last observation");
  assert.deepEqual(state("completed", false), ["completed", "idle"]);
  assert.deepEqual(state("completed", true), ["completed", "idle"]);
  assert.deepEqual(state("failed", true), ["failed", "idle"]);
  assert.deepEqual(state("needs-human-decision", true), ["needs-human-decision", "needs-human-decision"], "A Human decision stays a Human decision");
  assert.deepEqual(state("running", true), ["unknown", "unknown"], "An unsettled cached run is still unknown, not running");
});

test("the conductor screen reads unfinished runs again and posts only recorded end states", async () => {
  const compiled = await bundle({ entryPoints: ["src/infrastructure/vscode/windows/control-center-window.ts"], bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name), console, process, Buffer, setTimeout, clearTimeout });
  const host = new module.exports.ControlCenterWindows({ localResourceRoots: [], render: async () => "" }, async () => [], async () => {});
  const posted = [], reads = [];
  const records = { r1: "completed", r2: "running", r3: "needs-human-decision", r4: "failed" };
  host.team = { async runStatus(_root, agentId, runId) { reads.push(runId); if (runId === "r5") throw new Error("missing"); return records[runId]; } };
  const center = { ready: true, closed: false, panel: { webview: { postMessage(message) { posted.push(message); return Promise.resolve(true); } } } };
  for (const runId of ["r1", "r2", "r3", "r4", "r5"]) host.recordFlow("/project", "chat-" + runId, "Work", { output: { id: "output-" + runId, producer: "chat", revision: 1,
    runs: [{ agentId: "work-a", runId, request: "", messageIds: [], status: "running", text: "", final: false, conflicts: [] }] } });
  await host.settleFlows("/project", center, true);
  const status = () => Object.fromEntries(posted.at(-1).chats.map(chat => [chat.outputs[0].runs[0].runId, chat.outputs[0].runs[0].status]));
  assert.deepEqual(status(), { r1: "completed", r2: "running", r3: "needs-human-decision", r4: "failed", r5: "running" });
  assert.deepEqual(reads, ["r1", "r2", "r3", "r4", "r5"]);
  reads.length = 0; posted.length = 0;
  await host.settleFlows("/project", center);
  assert.deepEqual(reads, [], "Runs still in progress are not read on every timer tick");
  assert.equal(posted.length, 0, "Nothing changed, nothing is posted");
  records.r2 = "completed";
  await host.settleFlows("/project", center, true);
  assert.deepEqual(reads, ["r2", "r5"], "Settled runs are not read again; opening or refreshing asks about the rest now");
  assert.equal(status().r2, "completed");
  host.dispose?.();
});

const view = (model, filter) => JSON.parse(JSON.stringify(context.AgentFactoryConductorFlowView(model, filter)));

test("flow filters retain exact ownership, task attempts and answer context without unrelated requests", () => {
  const graph = build({ chats: [chat([run("r1", "m1"), run("r2", "m2")])], entries: [entry([task("live", "running"), task("ended", "completed", "r2")])] });
  const current = view(graph, { status: "running" });
  assert.equal(current.flows.length, 1);
  assert.equal(current.flows[0].root.messageId, "m1");
  assert.deepEqual(new Set(current.flows[0].nodes.map(node => node.kind)), new Set(["request", "conductor", "output", "task", "performer"]));
  assert.equal(current.flows[0].nodes.some(node => node.taskId === "ended"), false);
  assert.equal(view(graph, { status: "completed" }).flows[0].root.messageId, "m2");
  assert.equal(view(graph, { status: "all" }).flows.length, 2);
  assert.equal(graph.nodes.filter(node => node.kind === "request").length, 2, "Filtering never deletes the original evidence");
});

test("conductor and text filters apply to whole flows, including independent tasks and empty conductors", () => {
  const independent = task("independent storage", "running"); delete independent.runs[0].parentRunId;
  const graph = build({ chats: [chat()], entries: [entry([independent]), { id: "empty", mainAgentId: "main-empty", tasks: [] }] });
  const owner = graph.nodes.find(node => node.agentId === "main-a" && node.kind === "conductor");
  const filtered = view(graph, { conductor: owner.id, search: "STORAGE", status: "all" });
  assert.equal(filtered.flows.length, 1);
  assert.equal(filtered.flows[0].root.kind, "task");
  assert.ok(filtered.flows[0].nodes.some(node => node.id === owner.id));
  const empty = graph.nodes.find(node => node.agentId === "main-empty");
  assert.equal(view(graph, { conductor: empty.id, status: "all" }).groups[0].owner.id, empty.id);
  assert.equal(view(graph, { search: "absent" }).groups.length, 0);
});

test("multiple statuses and periods form unions while separate filters intersect", () => {
  const graph = build({ entries: [
    { ...entry([task("today-running", "running")]), id: "today", updatedAt: "2026-10-20T10:00:00" },
    { ...entry([task("older-done", "completed")]), id: "older", updatedAt: "2026-10-10T23:59:00" },
    { ...entry([task("undated-failed", "failed")]), id: "undated" }
  ] });
  const now = new Date("2026-10-20T12:00:00").getTime();
  assert.equal(view(graph, { status: ["running", "completed"] }).flows.length, 2);
  assert.equal(view(graph, { status: ["waiting", "failed"] }).flows.length, 1);
  assert.equal(view(graph, { period: ["today", "custom"], from: "2026-10-10", to: "2026-10-10", now }).flows.length, 2);
  assert.equal(view(graph, { status: ["completed"], period: ["today", "custom"], from: "2026-10-10", to: "2026-10-10", now }).flows.length, 1);
  assert.equal(view(graph, { period: ["all", "today"], now }).flows.length, 3);
  assert.equal(view(graph, { status: [], period: [] }).flows.length, 3);
});

test("period filters use recorded observations and include an entire selected local day", () => {
  const one = task("dated", "completed");
  const graph = build({ entries: [{ ...entry([one]), updatedAt: "2026-10-18T23:59:00" }, { ...entry([task("undated", "completed")]), id: "undated" }] });
  const now = new Date("2026-10-18T12:00:00").getTime();
  assert.equal(view(graph, { period: "today", now }).flows.length, 1);
  assert.equal(view(graph, { period: "custom", from: "2026-10-18", to: "2026-10-18" }).flows.length, 1);
  assert.equal(view(graph, { period: "custom", from: "2026-10-19", to: "2026-10-18" }).flows.length, 0);
  assert.equal(view(graph, { period: "all" }).flows.length, 2, "Unobserved time is retained when the time filter is not set");
  assert.equal(view(graph, { period: "week", now: new Date("2026-11-01T12:00:00").getTime() }).flows.length, 0);
});

test("ended tasks stay ended after failed earlier attempts, and all-history filtering has no record cap", () => {
  const tasks = Array.from({ length: 120 }, (_, i) => task("task-" + i, "completed", "parent-" + i));
  tasks[0].runs.push({ role: "work", agentId: "worker-prior", runId: "prior", status: "failed", parentRunId: "parent-0" });
  const graph = build({ entries: [entry(tasks)] });
  assert.equal(view(graph, { status: "all" }).flows.length, 120);
  assert.equal(view(graph, { status: "completed" }).flows.length, 120);
  assert.equal(view(graph, { status: "failed" }).flows.length, 0);
  assert.equal(view(graph, { status: "completed" }).flows[0].nodes.filter(node => node.kind === "performer").length, 2);
});

test("the conductor graph carries every open tracked request, including ones with no run on this screen", () => {
  const tracked = (chatId, messageId, stage, extra = {}) => ({ id: JSON.stringify(["message", chatId, messageId]), chatId, chatTitle: chatId, messageId, text: messageId,
    corrections: [], runs: [], tasks: 0, stage, next: "user", reason: "decision", stalled: false, evidence: "none", ...extra });
  const graph = build({ chats: [chat([run("r1", "m1", "failed"), run("r2", "m2")])], tracked: [tracked("chat", "m1", "failed"), tracked("chat", "m2", "result-check"),
    tracked("other", "unlinked", "not-started", { next: "conductor", reason: "queued" }), tracked("other", "done", "completed")] });
  const unlinked = graph.nodes.find(node => node.messageId === "unlinked");
  assert.equal(unlinked.kind, "request");
  assert.equal(unlinked.status, "not-started");
  assert.equal(unlinked.tracked.reason, "queued");
  assert.equal(graph.nodes.filter(node => node.kind === "request").length, 4, "One node per request: tracked ones that already have a node are not drawn twice");
  // The default view shows all requests, including completed ones, without a separate current-flow state.
  assert.deepEqual(view(graph).flows.map(flow => flow.root.messageId).sort(), ["done", "m1", "m2", "unlinked"]);
  assert.deepEqual(view(graph, { status: "waiting" }).flows.map(flow => flow.root.messageId).sort(), ["m2", "unlinked"]);
  assert.deepEqual(view(graph, { status: "completed" }).flows.map(flow => flow.root.messageId), ["done"]);
});

test("basic status filters include every request phase without changing its recorded state or actions", () => {
  const phases = [
    ["queued", "not-started", "conductor"], ["interview-answer", "interviewing", "user"],
    ["interview-preparing", "interviewing", "conductor"], ["plan-input", "planning", "user"],
    ["plan-organizing", "planning", "conductor"], ["decision", "needs-human-decision", "user"],
    ["workers", "waiting-internal", "performer"], ["result", "result-check", "user"],
    ["live", "running", "conductor"], ["done", "completed", "none"], ["error", "failed", "user"],
    ["cancel", "cancelled", "none"], ["unknown", "unconfirmed", "unknown"]
  ];
  const tracked = phases.map(([messageId, stage, next]) => ({ id: JSON.stringify(["message", "chat", messageId]),
    chatId: "chat", messageId, text: messageId, stage, next, reason: messageId,
    decision: stage === "needs-human-decision" ? { agentId: "main-a", runId: "decision-run" } : undefined }));
  const graph = build({ tracked });
  const matching = status => view(graph, { status }).flows.map(flow => flow.root.messageId).sort();
  assert.deepEqual(matching("waiting"), ["decision", "interview-answer", "plan-input", "queued", "result", "workers"]);
  assert.deepEqual(matching("running"), ["interview-preparing", "live", "plan-organizing"]);
  assert.deepEqual(matching("unknown"), ["unknown"]);
  const grouped = ["running", "waiting", "failed", "completed", "cancelled", "unknown"].flatMap(matching).sort();
  assert.deepEqual(grouped, phases.map(([id]) => id).sort(), "Every request belongs to exactly one remaining filter");
  assert.equal(view(graph).flows.length, phases.length, "The default view retains all history");
  assert.deepEqual(graph.nodes.find(node => node.messageId === "decision").tracked.decision, { agentId: "main-a", runId: "decision-run" });
  assert.equal(graph.nodes.find(node => node.messageId === "result").tracked.stage, "result-check");
  const skipped = build({ entries: [entry([task("skipped", "skipped")])] });
  assert.equal(view(skipped, { status: "cancelled" }).flows.length, 1);
});

test("a chat's internal Main sessions are drawn under their primary session, never as separate sessions", () => {
  const primary = "main-d8e4d06a-0000-4000-8000-000000000000", internal = primary + "-c1";
  const lane = (agentId, runId, messageId) => ({ ...run(runId, messageId), agentId });
  const graph = build({ chats: [{ chatId: "chat", title: "Main chat", routes: [route("m1", primary), route("m2", internal)],
    outputs: [{ id: "first", runs: [lane(primary, "r1", "m1")] }, { id: "second", runs: [lane(internal, "r2", "m2")] }] }],
  entries: [{ ...entry([task("lane task", "running", "r2")]), mainAgentId: internal }] });
  const conductors = graph.nodes.filter(node => node.kind === "conductor");
  assert.deepEqual(conductors.map(node => node.agentId), [primary]);
  assert.equal(conductors[0].runId, "r1", "The header links only the primary's own run");
  const groups = view(graph, { status: "all" }).groups;
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].flows.map(flow => flow.root.messageId).sort(), ["m1", "m2"]);
  // The internal session's own run and its delegated task stay on its question.
  const second = groups[0].flows.find(flow => flow.root.messageId === "m2");
  assert.equal(second.root.agentId, internal);
  assert.ok(second.nodes.some(node => node.kind === "task" && node.taskId === "lane task"));
});

test("each chat's internal sessions join only their own primary, so two chats show two sessions", () => {
  const ids = ["main-0df76aa5-b9d7-4e65-a9ea-7134f831c65a", "main-bfceed70-801f-4c8c-918e-bee8ac3625d7"];
  const chats = ids.map((primary, index) => ({ chatId: "chat-" + index, title: "Chat " + index,
    routes: [route("p" + index, primary), route("c" + index, primary + "-c1")],
    outputs: [{ id: "p" + index, runs: [{ ...run("rp" + index, "p" + index), agentId: primary }] },
      { id: "c" + index, runs: [{ ...run("rc" + index, "c" + index), agentId: primary + "-c1" }] }] }));
  const groups = view(build({ chats }), { status: "all" }).groups;
  assert.deepEqual(groups.map(group => group.owner.agentId), ids);
  assert.deepEqual(groups.map(group => group.flows.map(flow => flow.root.messageId).sort()), [["c0", "p0"], ["c1", "p1"]]);
});
