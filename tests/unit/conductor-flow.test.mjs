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
