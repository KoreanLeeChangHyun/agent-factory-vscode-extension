import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";
import { build as bundle } from "esbuild";
import { createRequire } from "node:module";
import { AgentFactoryRunStatus } from "../support/chat-source.mjs";

const context = vm.createContext({ AgentFactoryRunStatus });
// The flow model reads helper runs through the shared run-state adapter (state-mark.js), loaded before it as on the page.
vm.runInContext(await readFile(new URL("../../static/js/shared/components/state-mark.js", import.meta.url), "utf8"), context);
const flowSource = await readFile(new URL("../../static/js/control/flow/model.js", import.meta.url), "utf8");
vm.runInContext(flowSource, context);
const build = input => JSON.parse(JSON.stringify(context.AgentFactoryConductorFlowModel(input)));
const route = (messageId, agentId = "main-a") => ({ messageId, agentId, request: messageId, status: "completed" });
const run = (runId, messageId, status = "completed") => ({ agentId: "main-a", runId, messageIds: [messageId], request: messageId, status, final: status === "completed", text: status === "completed" ? "Answer" : "" });
const chat = (runs = [run("r1", "m1")]) => ({ chatId: "chat", title: "Main chat", routes: [route("m1"), route("m2")], outputs: [{ id: "answer", runs }] });
const task = (id, status, parentRunId = "r1") => ({ id, title: id, workStatus: status, runs: [{ role: "work", agentId: "worker-" + id, runId: "run-" + id, parentRunId, status }] });
const entry = tasks => ({ id: "workflow", mainAgentId: "main-a", status: "active", tasks });

test('building one owner with many queries preserves individual links and scales linearly', () => {
  let insertions = 0;
  class CountingSet extends Set {
    add(value) { insertions++; return super.add(value); }
  }
  const isolated = vm.createContext({ Set: CountingSet, AgentFactoryRunStatus, AgentFactoryComponents: context.AgentFactoryComponents });
  vm.runInContext(flowSource, isolated);
  function count(size) {
    insertions = 0;
    const routes = Array.from({ length: size }, (_, i) => route('m' + i));
    const outputs = routes.map((r, i) => ({ id: 'out' + i, runs: [run('r' + i, r.messageId)] }));
    const graph = isolated.AgentFactoryConductorFlowModel({ chats: [{ chatId: 'chat', routes, outputs }],
      entries: [entry([task('follow-up', 'completed', 'r0')])] });
    const queries = graph.nodes.filter(node => node.kind === 'request');
    const owner = graph.nodes.find(node => node.kind === 'conductor');
    assert.deepEqual(Array.from(owner.requests), Array.from(queries, node => node.id));
    for (const query of queries) assert.deepEqual(Array.from(query.requests), [query.id]);
    return insertions;
  }
  const small = count(64);
  assert.ok(count(128) <= small * 2 + 10, 'Doubling the number of queries must not reinsert the accumulated owner links');
});

test('flow view indexes shared request memberships once and preserves visible path order', () => {
  const ids = Array.from({ length: 128 }, (_, i) => 'q-' + i);
  let reads = 0;
  function member(fields, requests) {
    return { ...fields, get requests() { reads++; return requests; } };
  }
  const owner = member({ id: 'owner', kind: 'conductor' }, [...ids, ids[0]]);
  const nodes = [owner, ...ids.map(id => member({ id, kind: 'request', status: 'completed' }, [id]))];
  nodes.push(member({ id: 'hidden', kind: 'output', hidden: true }, [ids[0]]));
  const edges = ids.map(id => member({ id, from: 'owner', to: id }, [id, id]));
  edges.push(member({ id: 'hidden-edge', from: ids[0], to: 'hidden' }, [ids[0]]));
  const view = context.AgentFactoryConductorFlowView({ nodes, edges }, {});
  assert.deepEqual(Array.from(view.flows, flow => flow.id), ids);
  for (const flow of view.flows) {
    assert.deepEqual(Array.from(flow.nodes, node => node.id), ['owner', flow.id]);
    assert.deepEqual(Array.from(flow.edges, edge => edge.id), [flow.id]);
  }
  assert.ok(reads <= 3 * (nodes.length + edges.length), 'Membership lookup must not rescan the graph for each request');
});

test('queue workers stay with their request in input order without rereading every row per request', () => {
  let reads = 0;
  const row = (key, payload) => ({ get key() { reads++; return key; }, payload });
  const rows = [row('conductor:c', { id: 'c', status: 'running' })];
  for (let i = 0; i < 64; i++) {
    rows.push(row('worker:w' + i, { id: 'w' + i, requestId: 'q' + i, status: 'running' }));
    rows.push(row('request:q' + i, { id: 'q' + i, conductorId: 'c', status: 'running' }));
  }
  rows.push(row('worker:last', { id: 'last', requestId: 'q0', status: 'completed' }));
  rows.push(row('worker:orphan', { id: 'orphan', requestId: 'unassigned', status: 'running' }));
  const graph = build({ rows });
  const workers = graph.nodes.filter(node => node.kind === 'performer');
  assert.equal(workers.length, 65);
  assert.deepEqual(workers.filter(node => node.queueRequestId === 'q0').map(node => node.delegationId), ['w0', 'last']);
  assert.ok(workers.every(node => node.requests.length === 1 && node.requests[0] === JSON.stringify(['queue-request', node.queueRequestId])));
  assert.ok(reads <= 6 * rows.length, 'The number of row scans must be independent of the number of requests');
});

test('session labels appear on the exact conductor and are searchable without renaming queries', () => {
  const source = chat(); source.sessionLabels = { 'main-a': '화면 개발', 'main-a-c1': '런타임' };
  const internal = { ...run('r2', 'm2'), agentId: 'main-a-c1' };
  source.routes[1].agentId = internal.agentId; source.outputs.push({ id: 'internal', runs: [internal] });
  const graph = build({ chats: [source] });
  const owners = graph.nodes.filter(node => node.kind === 'conductor');
  assert.deepEqual(owners.map(node => [node.agentId, node.sessionLabel]), [['main-a', '화면 개발'], ['main-a-c1', '런타임']]);
  const view = context.AgentFactoryConductorFlowView(graph, { search: '런타임' });
  assert.deepEqual(Array.from(view.flows, flow => flow.root.title), ['m2']);
  assert.equal(graph.nodes.find(node => node.messageId === 'm1').title, 'm1');
});

test('display grouping preserves every query identity and separates owners, constraints and code', () => {
  const group = queries => JSON.parse(JSON.stringify(context.AgentFactoryWorkQueryGroups(queries)));
  const query = (id, title, extra = {}) => ({ id, title, chatId: 'chat', assignedSessionId: 'main-a', ...extra });
  const queries = [query('a', '화면  정보 확인.'), query('b', '다른 질의'), query('c', '화면 정보 확인!'),
    query('d', '화면 정보 확인 2'), query('e', '화면 정보를 변경하지 마세요'), query('f', '화면 정보 확인.', { assignedSessionId: 'main-b' }),
    query('g', '화면 정보 확인.', { chatId: 'another' }), query('h', 'run `A  B`'), query('i', 'run `A B`')];
  const before = structuredClone(queries), grouped = group(queries);
  assert.deepEqual(grouped.map(items => items.map(item => item.id)), [['b'], ['a', 'c'], ['d'], ['e'], ['f'], ['g'], ['h'], ['i']]);
  assert.deepEqual(queries, before, 'Grouping never modifies the messages or their order in storage');
});

test('attempt history is chronological and does not replace an earlier report with a later run', () => {
  const first = { id: 'first', agentId: 'worker', runId: 'first', startedAt: '2026-10-26T10:00:00Z', updatedAt: '2026-10-26T12:00:00Z', resultRecorded: true };
  const second = { id: 'next', agentId: 'worker', runId: 'next', startedAt: '2026-10-26T11:00:00Z', resultRecorded: false };
  const attempts = JSON.parse(JSON.stringify(context.AgentFactoryWorkAttempts({ attempts: [first, second, first] })));
  assert.deepEqual(attempts.map(item => [item.runId, item.resultRecorded]), [['first', true], ['next', false]]);
  assert.deepEqual(JSON.parse(JSON.stringify(context.AgentFactoryWorkAttempts({ attempts: [{ id: 'latest' }, { id: 'earliest' }] }))).map(item => item.id), ['earliest', 'latest']);
});

test('work model labels retain exact execution settings, latest session identity and registered aliases', () => {
  const first = { ...run('run-20261025T080000000000Z-first', 'm1'), model: 'gpt-6-astra', reasoningEffort: 'high' };
  const second = { ...run('run-20261025T081000000000Z-second', 'm2'), model: 'claude-opus-5-5', reasoningEffort: 'medium' };
  const snapshot = chat([first, second]);
  // Outputs may finish out of order. A queued route's model is the router, not the conductor.
  snapshot.routes = [route('m2'), route('m1'), { ...route('queued'), model: 'router-model' }];
  snapshot.outputs = [{ id: 'new', runs: [second] }, { id: 'old', runs: [first] }];
  const work = task('models', 'completed', first.runId);
  Object.assign(work.runs[0], { model: 'gpt-6-sol', provider: 'codex', reasoningEffort: 'low' });
  const team = { status: 'ok', workers: [{ agentId: 'worker-models', model: 'current-setting', latestRun: { runId: 'different-run', model: 'unrelated-model', reasoningEffort: 'max' } }] };
  const input = { chats: [snapshot], entries: [entry([work])], team, modelAliases: { 'claude-opus-5-5': 'opus-5.5', 'gpt-6-sol': '6-sol' } };
  let graph = build(input);
  const owner = graph.nodes.find(node => node.kind === 'conductor');
  assert.equal(owner.model, second.model); assert.equal(owner.reasoningEffort, 'medium'); assert.equal(owner.modelLabel, 'opus-5.5');
  const queries = graph.nodes.filter(node => node.kind === 'request');
  assert.equal(queries.find(node => node.messageId === 'm1').model, first.model);
  assert.equal(queries.find(node => node.messageId === 'queued').model, undefined);
  const worker = graph.nodes.find(node => node.runId === work.runs[0].runId);
  assert.equal(worker.modelLabel, '6-sol'); assert.equal(worker.model, 'gpt-6-sol'); assert.equal(worker.reasoningEffort, 'low'); assert.equal(worker.provider, 'codex');
  delete work.runs[0].model; delete work.runs[0].reasoningEffort;
  graph = build(input);
  assert.equal(graph.nodes.find(node => node.runId === work.runs[0].runId).model, undefined, 'An old run cannot take a different run or current setting');
  assert.equal(graph.nodes.find(node => node.runId === work.runs[0].runId).reasoningEffort, undefined);
  team.workers[0].latestRun = { runId: work.runs[0].runId, model: 'gpt-6-luna', reasoningEffort: 'low' };
  graph = build(input);
  assert.equal(graph.nodes.find(node => node.runId === work.runs[0].runId).model, 'gpt-6-luna', 'An exact roster run can supply captured settings');
  delete second.model; delete second.reasoningEffort;
  graph = build(input);
  assert.equal(graph.nodes.find(node => node.kind === 'conductor').model, first.model, 'The session header retains its last recorded execution model');
  assert.equal(graph.nodes.find(node => node.kind === 'conductor').modelRunId, first.runId);
  assert.equal(graph.nodes.find(node => node.messageId === 'm2').model, undefined, 'The unknown execution does not inherit the session header model');
  snapshot.routes = [route('m1'), { ...route('m2'), follows: first.runId }];
  graph = build(input);
  assert.equal(graph.nodes.find(node => node.kind === 'conductor').model, first.model, 'A follow-up without model metadata does not erase the session model');
  assert.equal(graph.nodes.find(node => node.kind === 'request').runId, second.runId);
  assert.equal(graph.nodes.find(node => node.kind === 'request').model, undefined, 'A followed query uses its current attempt, including unknown model metadata');
});

test('session headers select the latest known model regardless of output order and keep sessions isolated', () => {
  const first = { ...run('run-20261025T080000000000Z-first', 'm1'), model: 'gpt-6-astra', reasoningEffort: 'high' };
  const changed = { ...run('run-20261025T081000000000Z-changed', 'm2'), model: 'claude-opus-5-5' };
  const unknown = run('run-20261025T082000000000Z-unknown', 'm3');
  const other = { ...run('run-20261025T083000000000Z-other', 'm4'), agentId: 'main-a-c1' };
  for (const ordered of [[first, changed, unknown], [unknown, changed, first], [changed, unknown, first]]) {
    const snapshot = chat([...ordered, other]);
    snapshot.routes = [...ordered, other].map(item => route(item.messageIds[0], item.agentId));
    const before = JSON.stringify(snapshot);
    const graph = build({ chats: [snapshot] });
    const owner = graph.nodes.find(node => node.kind === 'conductor' && node.agentId === first.agentId);
    assert.equal(owner.model, changed.model);
    assert.equal(owner.modelRunId, changed.runId);
    assert.equal(owner.reasoningEffort, undefined, 'A model change cannot inherit the earlier model reasoning effort');
    assert.equal(graph.nodes.find(node => node.kind === 'conductor' && node.agentId === other.agentId).model, undefined, 'A session with no recorded model stays unknown');
    assert.equal(JSON.stringify(snapshot), before, 'Displaying a known model never rewrites execution records');
  }
});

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
    assert.equal(graph.nodes.find(node => node.kind === 'output').status, 'completed');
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

test("the conductor screen reports failed live team reads while other screens keep their read policy", async () => {
  const compiled = await bundle({ entryPoints: ["src/infrastructure/vscode/windows/control-center-window.ts"], bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name), console, process, Buffer });
  const host = new module.exports.ControlCenterWindows({ localResourceRoots: [], render: async () => "" }, async () => [], async () => {});
  const cached = { status: "ok", workers: [] };
  host.team = { async live() { throw new Error("live read unavailable"); } };
  const screen = view => ({ view, team: { roster: cached, readAt: Date.now(), basis: "unchanged" } });
  assert.equal((await host.teamScreen.readTeam("/project", screen("flow"), "unchanged")).status, "error", "The conductor screen reports failed live reads instead of claiming cached active states");
  assert.equal(await host.teamScreen.readTeam("/project", screen("performers"), "unchanged"), cached, "Other screens retain their existing read policy");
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
  await host.flowHost.settleFlows("/project", center, true);
  const status = () => Object.fromEntries(posted.at(-1).chats.map(chat => [chat.outputs[0].runs[0].runId, chat.outputs[0].runs[0].status]));
  assert.deepEqual(status(), { r1: "completed", r2: "running", r3: "needs-human-decision", r4: "failed", r5: "running" });
  assert.deepEqual(reads, ["r1", "r2", "r3", "r4", "r5"]);
  reads.length = 0; posted.length = 0;
  await host.flowHost.settleFlows("/project", center);
  assert.deepEqual(reads, [], "Runs still in progress are not read on every timer tick");
  assert.equal(posted.length, 0, "Nothing changed, nothing is posted");
  records.r2 = "completed";
  await host.flowHost.settleFlows("/project", center, true);
  assert.deepEqual(reads, ["r2", "r5"], "Settled runs are not read again; opening or refreshing asks about the rest now");
  assert.equal(status().r2, "completed");
  host.dispose?.();
});

const view = (model, filter) => JSON.parse(JSON.stringify(context.AgentFactoryConductorFlowView(model, filter)));

test("the host recovers missing execution labels for completed runs and throttles unavailable records", async () => {
  const compiled = await bundle({ entryPoints: ["src/infrastructure/vscode/windows/control-center-window.ts"], bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name), console, process, Buffer, setTimeout, clearTimeout });
  const host = new module.exports.ControlCenterWindows({ localResourceRoots: [], render: async () => "" }, async () => [], async () => {});
  const reads = [], posted = [];
  host.team = {
    async runStatus() { throw new Error("Completed runs need no status command"); },
    async runExecution(root, agentId, runId) { reads.push([root, agentId, runId]); if (runId === "missing") throw new Error("unavailable"); return { model: "gpt-6-astra", reasoningEffort: "medium" }; }
  };
  for (const runId of ["old", "missing", "known"]) host.recordFlow("/project", "chat-" + runId, "Conductor", { output: { id: "output-" + runId, producer: "chat", revision: 1,
    runs: [{ agentId: "main-a", runId, request: "", messageIds: [], status: "completed", text: "Answer", final: true, conflicts: [],
      ...(runId === "known" ? { model: "claude-opus-5-5", reasoningEffort: "high" } : {}) }] } });
  const center = { ready: true, closed: false, panel: { webview: { postMessage(message) { posted.push(message); return Promise.resolve(true); } } } };
  await host.flowHost.settleFlows("/project", center);
  assert.deepEqual(reads, [["/project", "main-a", "old"], ["/project", "main-a", "missing"]]);
  const runs = posted.at(-1).chats.flatMap(chat => chat.outputs.flatMap(output => output.runs));
  assert.equal(runs[0].reasoningEffort, "medium");
  assert.equal(runs[1].model, undefined);
  assert.equal(runs[2].model, "claude-opus-5-5");
  reads.length = 0; posted.length = 0;
  await host.flowHost.settleFlows("/project", center);
  assert.deepEqual(reads, []);
  assert.equal(posted.length, 0);
  await host.flowHost.settleFlows("/project", center, true);
  assert.deepEqual(reads, [["/project", "main-a", "missing"]], "Explicit refresh retries only missing metadata");
  host.dispose();
});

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

test("a chat's actual Main sessions retain separate queries, runs and performer assignments", () => {
  const primary = "main-d8e4d06a-0000-4000-8000-000000000000", internal = primary + "-c1";
  const lane = (agentId, runId, messageId) => ({ ...run(runId, messageId), agentId });
  const graph = build({ chats: [{ chatId: "chat", title: "Main chat", routes: [route("m1", primary), route("m2", internal)],
    outputs: [{ id: "first", runs: [lane(primary, "r1", "m1")] }, { id: "second", runs: [lane(internal, "r2", "m2")] }] }],
  entries: [{ ...entry([task("lane task", "running", "r2")]), mainAgentId: internal }] });
  const conductors = graph.nodes.filter(node => node.kind === "conductor");
  assert.deepEqual(conductors.map(node => node.agentId), [primary, internal]);
  assert.deepEqual(conductors.map(node => node.runId), ["r1", "r2"], "Each header links its own run");
  const groups = view(graph, { status: "all" }).groups;
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(group => group.flows.map(flow => flow.root.messageId)), [["m1"], ["m2"]]);
  const second = groups[1].flows[0];
  assert.equal(second.root.agentId, internal);
  assert.ok(second.nodes.some(node => node.kind === "task" && node.taskId === "lane task"));
  const tree = JSON.parse(JSON.stringify(context.AgentFactoryWorkTree(view(graph, { status: "all" }))));
  assert.deepEqual(tree.map(branch => [branch.item.sessionId, branch.item.agentId, branch.item.runId]), [[primary, primary, "r1"], [internal, internal, "r2"]]);
  assert.equal(tree[0].queries[0].workers.length, 0);
  assert.equal(tree[1].queries[0].workers[0].agentId, "worker-lane task");
});

test("two chats with an internal session each display four actual conductor sessions", () => {
  const ids = ["main-0df76aa5-b9d7-4e65-a9ea-7134f831c65a", "main-bfceed70-801f-4c8c-918e-bee8ac3625d7"];
  const chats = ids.map((primary, index) => ({ chatId: "chat-" + index, title: "Chat " + index,
    routes: [route("p" + index, primary), route("c" + index, primary + "-c1")],
    outputs: [{ id: "p" + index, runs: [{ ...run("rp" + index, "p" + index), agentId: primary }] },
      { id: "c" + index, runs: [{ ...run("rc" + index, "c" + index), agentId: primary + "-c1" }] }] }));
  const groups = view(build({ chats }), { status: "all" }).groups;
  assert.deepEqual(groups.map(group => group.owner.agentId), ids.flatMap(id => [id, id + "-c1"]));
  assert.deepEqual(groups.map(group => group.flows.map(flow => flow.root.messageId)), [["p0"], ["c0"], ["p1"], ["c1"]]);
});


test('the session overview hides only acknowledged history and retains live descendants and unreviewed results', () => {
  const snapshot = chat([run('r1', 'm1'), run('r2', 'm2')]);
  snapshot.acknowledged = { m1: '2026-10-23T13:00:00Z' };
  const graph = build({ chats: [snapshot] });
  const active = context.AgentFactoryConductorFlowView(graph, { attentionOnly: true });
  assert.deepEqual(Array.from(active.flows, flow => flow.root.messageId), ['m2']);
  assert.equal(context.AgentFactoryConductorFlowView(graph, {}).flows.length, 2, 'Review does not delete history');
  const live = build({ chats: [snapshot], entries: [entry([task('active', 'running')])] });
  assert.equal(context.AgentFactoryConductorFlowView(live, { attentionOnly: true }).flows.length, 2, 'A live child keeps its parent visible');
  const id = JSON.stringify(['message', 'chat', 'm1']);
  const tracked = build({ chats: [chat()], tracked: [{ id, stage: 'completed' }] });
  assert.ok(!context.AgentFactoryConductorFlowView(tracked, { attentionOnly: true }).flows.some(flow => flow.id === id));
});

const tree = graph => JSON.parse(JSON.stringify(context.AgentFactoryWorkTree(context.AgentFactoryConductorFlowView(graph, { attentionOnly: true }))));
const flatten = branch => [branch.item, ...(branch.children || []).flatMap(flatten)];

test('conductor roots contain chronological query rows with their exact performer assignments', () => {
  const snapshot = chat([run('r1', 'm1'), run('r2', 'm2')]);
  snapshot.routes[0].observedAt = '2026-10-24T03:00:00Z';
  snapshot.routes[1].observedAt = '2026-10-24T02:00:00Z';
  snapshot.outputs = snapshot.outputs[0].runs.map((run, i) => ({ id: 'o' + i, runs: [run] }));
  const first = task('first', 'completed'); first.runs[0].agentId = 'shared-worker';
  const next = task('next', 'running', 'r2'); next.runs[0].agentId = 'shared-worker';
  const other = { chatId: 'other', title: 'Other', routes: [route('m3', 'main-b')], outputs: [] };
  const projected = tree(build({ chats: [snapshot, other], entries: [entry([first, next])] }));
  assert.equal(projected.length, 2); assert.ok(projected.every(branch => branch.item.kind === 'conductor'));
  const owner = projected.find(branch => branch.item.sessionId === 'main-a');
  assert.equal(owner.queries.length, 2, 'Queries share a single conductor row');
  assert.deepEqual(owner.queries.map(query => query.assignedSessionId), ['main-a', 'main-a']);
  assert.equal(owner.children.length, 3, 'Each query is one child of its conductor, then the performers it called');
  assert.deepEqual(owner.children.slice(0, 2).map(child => child.item.messageId), ['m1', 'm2'], 'A later status observation on an older query cannot move it below a newer query');
  // The performers the conductor called, once each, with the live run first (Human request 2026-11-07, message d8bdae8d).
  const performers = owner.children[2].item;
  assert.equal(performers.kind, 'performer-group');
  assert.deepEqual(performers.workers.map(worker => [worker.agentId, worker.runId, worker.status]), [['shared-worker', 'run-next', 'running']]);
  assert.deepEqual(performers.workers[0].attempts.map(run => run.runId), ['run-next', 'run-first'], 'Earlier runs of the same performer stay as its attempts');
  assert.equal(performers.status, 'running');
  assert.deepEqual(owner.queries.map(query => query.workers.map(worker => worker.runId)), [['run-first'], ['run-next']]);
  assert.deepEqual(owner.queries.map(query => query.workers[0].agentId), ['shared-worker', 'shared-worker'], 'A shared performer links each query to its own run');
  assert.equal(projected.flatMap(flatten).some(item => ['user', 'router', 'output'].includes(item.kind)), false, 'User, routing and result text do not create extra relationship nodes');
});

test('unassigned queries retain their actual assignment state without a fictional conductor', () => {
  for (const [status, restored, expected] of [['waiting', false, 'waiting'], ['running', false, 'running'], ['failed', false, 'failed'],
    ['cancelled', false, 'cancelled'], ['running', true, 'unknown'], ['failed', true, 'failed']]) {
    const projected = tree(build({ chats: [{ chatId: 'routing', routes: [{ messageId: 'new', request: '배정 전 요청', status, restored }], outputs: [] }] }));
    const query = projected[0].children[0].item;
    assert.equal(query.title, '배정 전 요청');
    assert.equal(query.assignmentKey, 'work.routing.' + expected);
    assert.equal(projected[0].item.titleKey, 'work.routing.' + expected);
    assert.equal(projected[0].item.status, expected, 'failure and cancellation cannot be labelled as waiting');
    assert.equal(flatten(projected[0]).some(item => item.kind === 'conductor'), false);
  }
  const projected = tree(build({ chats: [{ chatId: 'mixed', routes: ['waiting', 'failed', 'cancelled'].map(status =>
    ({ messageId: status, request: status, status })), outputs: [] }] }));
  assert.deepEqual(projected.map(branch => [branch.item.status, branch.children.map(child => child.item.messageId)]),
    [['waiting', ['waiting']], ['failed', ['failed']], ['cancelled', ['cancelled']]]);
});

test('unbound task and roster records never become sibling rows or fill an unrelated query cell', () => {
  const unbound = task('unbound', 'completed'); delete unbound.runs[0].parentRunId;
  const snapshot = chat();
  snapshot.outputs.push({ id: 'internal', runs: [{ ...run('internal-run'), messageIds: [], request: 'Work result report' }] });
  const model = build({ chats: [snapshot], entries: [entry([task('linked', 'running'), unbound, task('internal', 'completed', 'internal-run')])],
    team: { status: 'ok', workers: [{ agentId: 'roster-only', latestRun: { runId: 'roster-run', status: 'completed' } }] } });
  const branches = tree(model);
  assert.deepEqual(branches.flatMap(flatten).map(item => item.kind), ['conductor', 'request', 'request', 'performer-group']);
  // The conductor's performer status lists every performer recorded under that conductor, including tasks whose query
  // link is missing; they never fill a query cell. A roster record with no task of this conductor is not listed.
  assert.deepEqual(branches[0].children.at(-1).item.workers.map(worker => worker.agentId).sort(), ['worker-internal', 'worker-linked', 'worker-unbound']);
  assert.deepEqual(branches[0].queries.map(query => query.workers.map(worker => worker.agentId)), [['worker-linked'], []]);
  assert.ok(model.nodes.some(item => item.agentId === 'worker-unbound' && item.runId === 'run-unbound'), 'Unbound execution records are preserved');
  assert.ok(model.nodes.some(item => item.agentId === 'roster-only'), 'Roster history is preserved outside the query projection');
  const domains = context.AgentFactoryWorkTree(context.AgentFactoryConductorFlowView(model, { grouping: 'domain' }));
  assert.equal(domains.flatMap(flatten).some(item => ['performer', 'verification', 'unlinked'].includes(item.kind)), false, 'Domain grouping cannot reintroduce independent performer rows');
});

test('runs of one task link only to their recorded parent queries', () => {
  const mixed = task('mixed', 'running');
  mixed.runs = [{ ...mixed.runs[0], agentId: 'first-worker', runId: 'first-run' },
    { ...mixed.runs[0], agentId: 'second-worker', runId: 'second-run', parentRunId: 'r2' },
    { ...mixed.runs[0], agentId: 'unbound-worker', runId: 'unbound-run', parentRunId: undefined }];
  const model = build({ chats: [chat([run('r1', 'm1'), run('r2', 'm2')])], entries: [entry([mixed])] });
  assert.deepEqual(tree(model)[0].queries.map(query => query.workers.map(worker => worker.runId)), [['first-run'], ['second-run']]);
  assert.equal(model.nodes.filter(item => item.kind === 'performer').length, 3, 'Projection does not delete the unbound run');
});

test('delivered follow-ups select their own query and exact attempt despite retaining the original parent', () => {
  const snapshot = chat([run('r1', 'm1'), run('r2', 'm2'), run('r3', 'm3')]);
  snapshot.routes = ['m1', 'm2', 'm3'].map(id => ({ ...route(id), request: 'Repeated identical request' }));
  const shared = task('shared', 'completed');
  shared.runs = [
    { ...shared.runs[0], agentId: 'worker', runId: 'initial' },
    { ...shared.runs[0], agentId: 'worker', runId: 'follow-up', sourceMessageIds: ['m2'] },
    { ...shared.runs[0], agentId: 'verifier', runId: 'checked-follow-up', role: 'verification', sourceMessageIds: ['m2'] }
  ];
  const other = { chatId: 'other-chat', routes: [route('m2', 'main-b')] };
  const branches = tree(build({ chats: [snapshot, other], entries: [entry([shared])] }));
  assert.deepEqual(branches.find(branch => branch.item.agentId === 'main-a').queries.map(query => query.workers.map(worker => worker.runId)),
    [['initial'], ['follow-up', 'checked-follow-up'], []]);
  assert.deepEqual(branches.find(branch => branch.item.agentId === 'main-b').queries[0].workers, [], 'Message references are scoped to their conductor');
  shared.runs[1].sourceMessageIds = ['not-in-snapshot']; shared.runs.pop();
  const missing = build({ chats: [snapshot], entries: [entry([shared])] });
  assert.deepEqual(tree(missing)[0].queries.map(query => query.workers.map(worker => worker.runId)), [['initial'], [], []],
    'Missing follow-up evidence never falls back to an unrelated original query');
  assert.ok(missing.nodes.some(node => node.runId === 'follow-up'), 'Unbound execution remains retained');
});

test('source messages honor explicit conversation continuations but never ambiguous duplicates', () => {
  const snapshot = chat([run('r1', 'm1'), run('r2', 'm2')]); snapshot.routes[1].follows = 'r1';
  const shared = task('shared', 'completed'); shared.runs[0].sourceMessageIds = ['m2'];
  const bound = tree(build({ chats: [snapshot], entries: [entry([shared])] }));
  assert.equal(bound[0].queries.length, 1);
  assert.equal(bound[0].queries[0].workers[0].runId, 'run-shared');
  delete snapshot.routes[1].follows;
  const duplicate = { chatId: 'duplicate-chat', routes: [route('m2')] };
  const ambiguous = tree(build({ chats: [snapshot, duplicate], entries: [entry([shared])] }));
  assert.ok(ambiguous[0].queries.every(query => query.workers.length === 0), 'Ambiguous message identities cannot assign a performer by guess');
});

test('soloist sessions keep their queries in the tree and a conductor’s direct replies stay assigned to it', () => {
  const snapshot = chat([{ ...run('direct', 'm1'), taskMode: 'direct' }]); snapshot.routes = [route('m1')];
  snapshot.sessionRole = 'conductor';
  const owner = tree(build({ chats: [snapshot] }))[0];
  assert.equal(owner.item.taskMode, 'direct');
  assert.equal(owner.children.length, 1);
  assert.deepEqual(owner.children[0].item.workers, []);
  assert.equal(owner.children[0].item.status, 'completed', 'An absent performer does not turn a direct answer into waiting or failure');
  assert.equal(owner.queries[0].resultText, 'Answer');
  // A soloist session owns its queries as an owner does (live audit L1, 2026-12-04: the tree read "질의가 없습니다" while a
  // soloist's helpers ran).
  snapshot.sessionRole = 'soloist';
  const solo = tree(build({ chats: [snapshot] }));
  assert.deepEqual(solo.map(branch => [branch.item.sessionRole, branch.queries.length, branch.queries[0].resultText]), [['soloist', 1, 'Answer']]);
});

test('every helper screen names a helper the same way', () => {
  const t = (key, ...values) => ({ 'helper.unnumbered': 'Helper', 'helper.numbered': 'Helper {0}', 'helper.kind.explore': 'Explore', 'helper.kind.work': 'Build',
    'helper.kind.verification': 'Verify' })[key]?.replace('{0}', values[0]) ?? key;
  const name = input => JSON.parse(JSON.stringify(context.AgentFactoryComponents.helperName(input, t)));
  assert.deepEqual(name({ number: 15, ownerNumber: 'A01', profile: 'explore' }), { name: 'A01-15', kind: 'Explore', role: 'explore', label: 'A01-15 · Explore' });
  assert.deepEqual(name({ number: 3, ownerNumber: 'S001' }), { name: 'S001-3', kind: 'Build', role: 'work', label: 'S001-3 · Build' }, 'A soloist session numbers its helpers too');
  assert.equal(name({ number: 15, profile: 'explore' }).label, 'Helper 15 · Explore', 'An owner without a number');
  assert.equal(name({ ownerNumber: 'A01', profile: 'work', role: 'verification' }).label, 'Helper · Verify', 'A helper without a number; Verification by its role');
  assert.equal(name({ number: 2, profile: 'unknown-profile' }).label, 'Helper 2', 'An unknown profile adds no word');
});

test('a Work agent’s own chat is not drawn as a conductor session row', () => {
  // Observed 2026-11-02: "Work agent · work-topic-references-1019" appeared as "지휘자 … + 도메인 … 대기".
  const performer = chat([{ ...run('work-run', 'm1'), agentId: 'work-topic-references-1019' }]);
  performer.chatId = 'work-chat'; performer.title = 'Work agent · work-topic-references-1019'; performer.sessionRole = 'performer';
  performer.routes = [{ ...route('m1', 'work-topic-references-1019') }];
  const model = build({ chats: [performer, chat()] });
  const rows = tree(model);
  assert.deepEqual(JSON.parse(JSON.stringify(rows.map(row => row.item.sessionId))), ['main-a']);
  assert.ok(model.nodes.some(node => node.runId === 'work-run'), 'The Work chat record is kept');
});

test('explicit continuation and ledger-linked reports refresh the original query result', () => {
  const snapshot = chat(); snapshot.routes = [route('m1'), { ...route('continue'), follows: 'r1', followKind: 'continue' }, { ...route('report'), request: '[Engine workflow result — not a new Human request] returned result' }];
  snapshot.outputs.push({ id: 'continued', runs: [{ ...run('r2', 'continue'), text: 'Continued result' }] });
  snapshot.outputs.push({ id: 'report-output', runs: [{ ...run('report-run', 'report'), text: 'Integrated task result' }] });
  const id = JSON.stringify(['message', 'chat', 'm1']);
  const owner = tree(build({ chats: [snapshot], tracked: [{ id, stage: 'result-check', runs: [{ kind: 'report', agentId: 'main-a', runId: 'report-run' }] }] }))[0];
  assert.equal(owner.queries.length, 1);
  assert.equal(owner.queries[0].title, 'm1');
  assert.equal(owner.queries[0].runId, 'report-run');
  assert.equal(owner.queries[0].resultText, 'Integrated task result');
});

test('a report that receives an earlier result keeps its inherited links for the next query', () => {
  const report = message => ({ ...route(message), request: '[Engine workflow result — not a new Human request] result' });
  const id = message => JSON.stringify(['message', 'chat', message]);
  const snapshot = chat([]);
  snapshot.routes = [route('query'), report('first'), report('second'), report('unrelated')];
  snapshot.outputs = snapshot.routes.map(({ messageId }) => ({
    id: messageId, runs: [run('run-' + messageId, messageId)]
  }));
  const resultRun = { kind: 'report', agentId: 'main-a', runId: 'run-second' };
  const graph = build({ chats: [snapshot], tracked: [
    { id: id('first'), runs: [resultRun] },
    { id: id('query'), runs: [{ ...resultRun, agentId: 'other' }, resultRun, resultRun] }
  ] });
  const output = message => graph.nodes.find(node => node.kind === 'output' && node.identity === message);
  for (const [message, expected] of [
    ['first', ['first', 'query']], ['second', ['second', 'first', 'query']], ['unrelated', ['unrelated']]
  ]) {
    assert.deepEqual(output(message).requests, expected.map(id));
    assert.deepEqual(graph.edges.find(edge => edge.to === output(message).id).requests, expected.map(id));
  }
  assert.equal(graph.nodes.find(node => node.id === id('query')).runId, 'run-second');
});

test('linking independent ledger reports scans the graph a bounded number of times', () => {
  let visited = 0;
  class CountingMap extends Map {
    *values() { for (const value of super.values()) { visited++; yield value; } }
  }
  const isolated = vm.createContext({ Map: CountingMap, AgentFactoryRunStatus });
  vm.runInContext(flowSource, isolated);
  const size = 100, routes = [], outputs = [], tracked = [];
  for (let i = 0; i < size; i++) {
    const message = 'report-' + i, runId = 'run-' + i;
    routes.push({ ...route(message), request: '[Engine workflow result — not a new Human request] result' });
    outputs.push({ id: message, runs: [run(runId, message)] });
    tracked.push({ id: 'query-' + i, runs: [{ kind: 'report', agentId: 'main-a', runId }] });
  }
  const graph = isolated.AgentFactoryConductorFlowModel({ chats: [{ chatId: 'chat', routes, outputs }], tracked });
  assert.equal(graph.nodes.filter(node => node.tracked && node.runId).length, size);
  assert.ok(visited < 20 * (graph.nodes.length + graph.edges.length), 'A report must not rescan every node or edge');
});

test('an execution without a recorded message stays reachable without inventing a user query', () => {
  const snapshot = chat([{ ...run('unbound-run'), messageIds: [], request: 'Work result report' }]); snapshot.routes = [];
  const model = build({ chats: [snapshot] });
  assert.equal(tree(model).length, 0, 'No empty waiting row is created');
  assert.ok(model.nodes.some(item => item.runId === 'unbound-run'), 'The original record remains available');
});

test("a stopped loop shows as failed, never as an unknown state under a spinning query", () => {
  // Observed 2026-10-29: a loop at runtime-error with a still-running task showed "상태 미확인" on its conductor.
  const stopped = { ...entry([task("stuck", "running")]), status: "runtime-error" };
  let graph = build({ chats: [chat()], entries: [stopped] });
  assert.equal(graph.nodes.find(node => node.kind === "task").status, "failed");
  assert.notEqual(graph.nodes.find(node => node.kind === "conductor").status, "unknown");
  // A run's own stop and a Verification step are named states, not unknown ones.
  graph = build({ entries: [entry([task("run-stop", "runtime-error"), task("checking", "verifying")])] });
  const performers = graph.nodes.filter(node => node.kind === "performer");
  assert.deepEqual(performers.map(node => node.status).sort(), ["failed", "running"]);
});

test("a completion report is linked by the run it continues even after an earlier report became the latest run", async () => {
  // Observed 2026-10-29: a stop report arrived first; the later completion report named the original conductor run as its
  // parent, so asking only about the latest run left the query at "보고 대기" for good.
  const compiled = await bundle({ entryPoints: ["src/infrastructure/vscode/windows/control-center-window.ts"], bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name), console, process, Buffer, setTimeout, clearTimeout });
  const host = new module.exports.ControlCenterWindows({ localResourceRoots: [], render: async () => "" }, async () => [], async () => {});
  const conductorRun = "run-20261028T173218168375Z-d100f6a3", stopReport = "run-20261028T174010121380Z-29df38a0", doneReport = "run-20261028T182627271076Z-53a4c301";
  const marker = parent => `[Engine workflow result — not a new Human request]\n${JSON.stringify({ parentAgentId: "main-a", parentRunId: parent })}`;
  host.recordFlow("/project", "chat", "Main", { route: { messageId: "m1", producer: "chat", revision: 1, observedAt: "2026-10-28T17:32:10Z", status: "completed", agentId: "main-a", request: "m1" } });
  host.recordFlow("/project", "chat", "Main", { output: { id: "output-c", producer: "chat", revision: 1,
    runs: [{ agentId: "main-a", runId: conductorRun, request: "m1", messageIds: ["m1"], status: "completed", text: "Accepted", final: true, conflicts: [] }] } });
  host.recordFlow("/project", "chat", "Main", { output: { id: "output-stop", producer: "chat", revision: 1,
    runs: [{ agentId: "main-a", runId: stopReport, request: marker(conductorRun), messageIds: [], status: "completed", text: "Stopped", final: true, conflicts: [] }] } });
  host.flowHost.requestEntries.set("/project", { readAt: Date.now(), entries: [{ id: "wf", mainAgentId: "main-a", status: "completed", tasks: [{ id: "task", title: "task", workStatus: "completed",
    runs: [{ role: "work", agentId: "worker", runId: "run-20261028T173301904911Z-f629bc9e", parentRunId: conductorRun, status: "completed", finishedAt: "2026-10-28T18:25:03Z" }] }] }] });
  const asked = [];
  host.team = {
    async runStatus() { return "completed"; },
    async reportRuns(_root, _conductor, parents) { asked.push(...parents); return { [conductorRun]: { agentId: "main-a", runId: doneReport }, [stopReport]: undefined }; }
  };
  const center = { ready: true, closed: false, panel: { webview: { postMessage() { return Promise.resolve(true); } } } };
  await host.flowHost.settleFlows("/project", center, true);
  assert.ok(asked.includes(conductorRun), "The dispatching run is asked about, not only the latest one");
  const runs = host.flowHost.flowStore("/project").snapshot().flatMap(chat => chat.outputs.flatMap(output => output.runs));
  assert.ok(runs.some(run => run.runId === doneReport), "The later completion report is linked to the query");
  host.dispose?.();
});

test("a query whose work just ended looks for its report again within seconds, an old one every few minutes", async () => {
  const compiled = await bundle({ entryPoints: ["src/infrastructure/vscode/windows/control-center-window.ts"], bundle: true, write: false, platform: "node", format: "cjs", external: ["vscode"] });
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(compiled.outputFiles[0].text, { module, exports: module.exports, require: name => name === "vscode" ? {} : require(name), console, process, Buffer, setTimeout, clearTimeout });
  const host = new module.exports.ControlCenterWindows({ localResourceRoots: [], render: async () => "" }, async () => [], async () => {});
  const stamp = ms => { const d = new Date(ms); const p = n => String(n).padStart(2, "0"); return `run-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}000000Z`; };
  const now = Date.now(), entries = [];
  for (const [name, endedAgo] of [["fresh", 60_000], ["old", 60 * 60_000]]) {
    const conductorRun = `${stamp(now - endedAgo - 120_000)}-${name}`;
    host.recordFlow("/project", "chat", "Main", { route: { messageId: name, producer: "chat", revision: 1, observedAt: new Date(now - endedAgo - 130_000).toISOString(), status: "completed", agentId: "main-a", request: name } });
    host.recordFlow("/project", "chat", "Main", { output: { id: "output-" + name, producer: "chat", revision: 1,
      runs: [{ agentId: "main-a", runId: conductorRun, request: name, messageIds: [name], status: "completed", text: "Accepted", final: true, conflicts: [] }] } });
    entries.push({ id: "wf-" + name, mainAgentId: "main-a", status: "completed", tasks: [{ id: "task", title: "task", workStatus: "completed",
      runs: [{ role: "work", agentId: "worker", runId: `${stamp(now - endedAgo - 60_000)}-w${name}`, parentRunId: conductorRun, status: "completed", finishedAt: new Date(now - endedAgo).toISOString() }] }] });
  }
  // The store stamps when it first saw a run end; a saved observation keeps that time across restarts.
  const saved = JSON.parse(JSON.stringify(host.flowHost.flowStore("/project").snapshot()));
  for (const flow of saved) for (const output of flow.outputs) for (const item of output.runs) if (item.runId.endsWith("-old")) item.endedAt = new Date(now - 62 * 60_000).toISOString();
  host.flowHost.flows.set("/project", new (host.flowHost.flowStore("/project").constructor)(saved));
  host.flowHost.requestEntries.set("/project", { readAt: now, entries });
  host.team = { async runStatus() { return "completed"; }, async reportRuns() { return {}; } };
  const center = { ready: true, closed: false, panel: { webview: { postMessage() { return Promise.resolve(true); } } } };
  await host.flowHost.settleFlows("/project", center, true);
  const due = name => host.flowHost.flowChecked.get(JSON.stringify(["/project", "report", JSON.stringify(["message", "chat", name])])) - Date.now();
  assert.ok(due("fresh") <= 15_000, `fresh query rechecked within 15 s, got ${due("fresh")}`);
  assert.ok(due("old") > 60_000, `old query keeps the slow cadence, got ${due("old")}`);
  host.dispose?.();
});

test("a conductor header follows its query rows, not raw observations the ledger has settled", () => {
  // A routed message without a run is a raw unknown; the ledger already knows its query was answered.
  const source = chat([run("r1", "m1")]);
  source.routes = [route("m1"), { ...route("m2"), restored: true }];
  const tracked = [{ id: JSON.stringify(["message", "chat", "m1"]), chatId: "chat", messageId: "m1", stage: "result-check", runs: [] },
    { id: JSON.stringify(["message", "chat", "m2"]), chatId: "chat", messageId: "m2", stage: "result-check", runs: [] }];
  const owner = graph => graph.nodes.find(node => node.kind === "conductor").status;
  assert.equal(owner(build({ chats: [source] })), "unknown", "Without the ledger the raw observation is unknown");
  assert.equal(owner(build({ chats: [source], tracked })), "idle");
  tracked[1].stage = "waiting-internal";
  assert.equal(owner(build({ chats: [source], tracked })), "waiting-worker");
  tracked[1].stage = "needs-human-decision";
  const graph = build({ chats: [source], tracked });
  assert.equal(owner(graph), "needs-human-decision");
  assert.equal(graph.nodes.find(node => node.kind === "conductor").attention, true);
});

test('internal-only historical sessions keep evidence without creating empty waiting rows', () => {
  const chats = Array.from({ length: 30 }, (_, i) => ({ chatId: 'old-' + i, title: '지휘자', routes: [],
    outputs: [{ id: 'internal-' + i, runs: [{ ...run('internal-' + i, undefined, 'running'), agentId: 'main-old-' + i,
      request: '', messageIds: [] }] }] }));
  const model = build({ chats });
  assert.equal(model.nodes.filter(node => node.kind === 'conductor').length, 30);
  assert.deepEqual(tree(model), []);
  const withUser = build({ chats: [...chats, chat()] });
  assert.equal(tree(withUser).length, 1);
  assert.equal(tree(withUser)[0].queries.length, 2);
});


test('historical loop owners without chat observations do not become empty waiting sessions', () => {
  // Production trigger: project.tasks still contains old loops, while no user query
  // observation remains for their original Main sessions (2026-11-01).
  const old = Array.from({ length: 39 }, (_, i) => ({ id: 'past-loop-' + i, mainAgentId: 'main-past-' + i,
    status: i === 0 ? 'cancelled' : 'completed', tasks: [{ id: 'past-task-' + i, title: 'Past work', workStatus: 'completed',
      runs: [{ agentId: 'past-worker-' + i, runId: 'past-run-' + i, role: 'work', status: 'completed' }] }] }));
  const model = build({ entries: old });
  const overview = context.AgentFactoryConductorFlowView(model, { status: 'all', period: 'all' });
  assert.equal(model.nodes.filter(node => node.kind === 'conductor').length, 39);
  assert.equal(model.nodes.filter(node => node.kind === 'task').length, 39);
  assert.equal(model.nodes.filter(node => node.kind === 'performer').length, 39);
  assert.equal(context.AgentFactoryWorkTree(overview).length, 0, 'No empty session headers are manufactured from loop ownership');
  const mixed = build({ entries: old, chats: [chat()] });
  const rows = context.AgentFactoryWorkTree(context.AgentFactoryConductorFlowView(mixed, { status: 'all' }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].queries.length, 2, 'Actual user queries remain visible');
  const live = { id: 'live-loop', mainAgentId: 'main-live', status: 'active', tasks: [{ id: 'live-task', title: 'Live work', workStatus: 'running',
    runs: [{ agentId: 'live-worker', runId: 'live-run', role: 'work', status: 'running' }] }] };
  const withLive = context.AgentFactoryWorkTree(context.AgentFactoryConductorFlowView(build({ entries: [...old, live] }), { status: 'all', period: 'all' }));
  assert.deepEqual(JSON.parse(JSON.stringify(withLive.map(row => row.item.sessionId))), ['main-live'], 'A session with an active recorded task is not hidden with past owners');
});
