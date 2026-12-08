// The Agent sidebar's chats (사용자님 2026-12-06, answer "1"): which chats it lists, how each is titled, its state line and
// order, and the plugin's session list (`screen.py sessions`) they are read from in one call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { sidebarAgents } = await importTypeScript("src/modules/chat-panels/sidebar/listing.ts");
const { SavedChats, SIDEBAR_AGENTS_KEY } = await importTypeScript("src/modules/chat-panels/sidebar/saved-chats.ts");
const { questionTitle, relativeTime, sidebarOrder, sidebarStatus, sidebarTitle } = await importTypeScript("src/modules/chat-panels/sidebar/presentation.ts");
const { ScreenClient } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
const { sessionSummaries } = await importTypeScript("src/infrastructure/agent-factory/runtime/client/conversations.ts");

const ROOT = "/projects/A";
const NOW = Date.parse("2026-12-06T12:00:00Z");
const summary = (agentId, fields = {}) => ({ agentId, runCount: 1, active: false, waiting: false, workingHelpers: 0, ...fields });

function listingFixture({ saved = [], sessions = [], summaries, live = [] } = {}) {
  const storage = new Map([[SIDEBAR_AGENTS_KEY, saved]]);
  const store = { get: key => storage.get(key), async update(key, value) { storage.set(key, value); } };
  const chats = new SavedChats({ store: () => store, workspaceRoots: () => [ROOT] });
  const client = { async listSessions() { return sessions.map(agentId => ({ agentId })); },
    ...(summaries ? { async sessionSummaries() { return summaries; } } : {}) };
  const ports = { store: () => store, workspaceRoots: () => [ROOT], panels: () => live,
    connect: async () => ({ available: true, client }), running: panel => Boolean(panel.running), listed: () => true,
    pinned: state => state.panelId === "conductor", internalSession: agentId => /-c\d+$/.test(agentId) };
  return () => sidebarAgents(chats, ports);
}

const byAgent = agents => Object.fromEntries(agents.map(agent => [agent.state.agentId ?? agent.state.panelId, agent]));

test("saved, open and working chats are listed; waiting runtime-only, other and empty sessions are hidden but still known", async () => {
  const saved = [{ panelId: "kept", title: "단독자", role: "main", projectRoot: ROOT, agentId: "main-kept" },
    { panelId: "kept-asks", title: "단독자", role: "main", projectRoot: ROOT, agentId: "main-kept-asks" },
    { panelId: "kept-empty", title: "단독자", role: "main", projectRoot: ROOT, agentId: "main-kept-empty" },
    { panelId: "conductor", title: "지휘자", role: "main", projectRoot: ROOT, agentId: "main-conductor" },
    { panelId: "draft", title: "단독자", role: "main", projectRoot: ROOT }];
  const live = [{ state: { panelId: "open-empty", title: "단독자", role: "main", projectRoot: ROOT, agentId: "main-open-empty" }, panel: {} }];
  const sessions = ["main-kept", "main-kept-asks", "main-kept-empty", "main-conductor", "main-conductor-c1", "main-open-empty", "main-idle", "main-busy",
    "main-asks", "main-empty"];
  const summaries = [summary("main-kept", { lastActivity: "2026-12-06T11:00:00Z", requests: [], firstQuestion: "사이드바 고쳐 줘\n자세히" }),
    summary("main-kept-asks", { waiting: true }), summary("main-kept-empty", { runCount: 0 }), summary("main-conductor", { runCount: 0 }),
    summary("main-conductor-c1", { active: true, workingHelpers: 2, lastActivity: "2026-12-06T11:59:00Z" }),
    summary("main-open-empty", { runCount: 0 }), summary("main-idle", { lastActivity: "2026-12-01T00:00:00Z", firstQuestion: "old topic" }),
    summary("main-busy", { active: true }), summary("main-asks", { waiting: true }), summary("main-empty", { runCount: 0, active: true })];
  const agents = byAgent(await listingFixture({ saved, sessions, summaries, live })());
  const hidden = Object.entries(agents).filter(([, agent]) => agent.hidden).map(([id]) => id).sort();
  assert.deepEqual(hidden, ["main-asks", "main-empty", "main-idle", "main-kept-empty"]);
  assert.ok(!("main-conductor-c1" in agents), "internal sessions have no chat of their own");
  // Every known chat stays in the list for lookups by session (the control center).
  assert.equal(Object.keys(agents).length, 10);
  assert.equal(agents["main-kept"].firstQuestion, "사이드바 고쳐 줘\n자세히");
  assert.equal(agents["main-kept"].lastActivity, "2026-12-06T11:00:00Z");
  assert.equal(agents["main-idle"].runCount, 1);
  assert.equal(agents["main-busy"].running, true);
  assert.equal(agents["main-asks"].waiting, true, "a hidden waiting session still says so in the restore list");
  assert.deepEqual([agents["main-kept-asks"].waiting, agents["main-kept-asks"].hidden], [true, undefined], "a saved waiting chat stays listed");
  // The conductor chat shows its owners' work, and is listed before it has a run of its own.
  assert.deepEqual([agents["main-conductor"].running, agents["main-conductor"].workingHelpers, agents["main-conductor"].lastActivity],
    [true, 2, "2026-12-06T11:59:00Z"]);
  assert.equal(agents["main-conductor"].hidden, undefined);
  assert.equal(agents.draft.hidden, undefined, "a new chat without a session stays listed");
  assert.equal(agents["main-open-empty"].hidden, undefined, "an open chat stays listed");
});

test("without the plugin's session list, saved chats stay listed and runtime-only sessions are hidden", async () => {
  const saved = [{ panelId: "kept", title: "단독자", role: "main", projectRoot: ROOT, agentId: "main-kept" }];
  const agents = byAgent(await listingFixture({ saved, sessions: ["main-kept", "main-other"] })());
  assert.equal(agents["main-kept"].hidden, undefined);
  assert.equal(agents["main-other"].hidden, true);
  assert.equal(agents["main-other"].state.title, "main-other");
});

test("a chat is titled by its name, else by its first question's first line, else as a new chat", () => {
  const state = (title, agentId = "main-one") => ({ panelId: "p", title, agentId });
  assert.equal(sidebarTitle({ state: state("릴리스 정리"), firstQuestion: "다른 질문" }), "릴리스 정리");
  for (const title of ["단독자", "Main Agent", "수행자", "main-one", ""]) {
    assert.equal(sidebarTitle({ state: state(title), firstQuestion: "\n  사이드바에 무엇을 보여 줄까  \n둘째 줄" }), "사이드바에 무엇을 보여 줄까");
  }
  assert.equal(sidebarTitle({ state: state("단독자") }), "New chat");
  assert.equal(questionTitle("가".repeat(80)), "가".repeat(59) + "…");
  assert.equal(questionTitle("  \n "), undefined);
});

test("the state line says waiting, working or how long ago, with the working helpers", () => {
  const state = { panelId: "p", title: "t" };
  assert.equal(sidebarStatus({ state, running: true, waiting: true, workingHelpers: 2 }, NOW), "Needs reply · 2 helpers");
  assert.equal(sidebarStatus({ state, running: true }, NOW), "Working");
  assert.equal(sidebarStatus({ state, running: false, lastActivity: "2026-12-06T11:59:40Z" }, NOW), "just now");
  assert.equal(sidebarStatus({ state, running: false, lastActivity: "2026-12-06T11:55:00Z" }, NOW), "5 min ago");
  assert.equal(sidebarStatus({ state, running: false, lastActivity: "2026-12-06T09:00:00Z" }, NOW), "3 h ago");
  assert.equal(sidebarStatus({ state, running: false, lastActivity: "2026-12-03T12:00:00Z" }, NOW), "3 d ago");
  assert.equal(sidebarStatus({ state, running: false }, NOW), undefined);
  assert.equal(relativeTime("not a time", NOW), undefined);
});

test("waiting chats come first, then working ones, and the rest keep their order", () => {
  const rows = [{ id: "a" }, { id: "b", running: true }, { id: "c", waiting: true }, { id: "d" }, { id: "e", running: true, waiting: true }];
  assert.deepEqual(sidebarOrder(rows).map(row => row.id), ["c", "e", "b", "a", "d"]);
});

test("the plugin's session list is read in one call and titled by the person's first question", async () => {
  const runs = [];
  const sessions = [{ agentId: "main-one", model: "gpt-x", runCount: 3, active: false, waiting: true, lastActivity: "2026-12-06T11:00:00Z",
    workingHelpers: 1, joinedChat: "main-chat",
    requests: [{ runId: "run-1", taskMode: "direct", goalMode: false, request: "첫 질문입니다\n\n[Chat proposal references; chat data, not Human text]\n" +
      JSON.stringify({ kind: "chat-proposal-references", selected: [] }) + "\nThe JSON line above is chat data.\n[End chat proposal references]" }] },
  { agentId: "main-empty", runCount: 0, active: false, waiting: false, lastActivity: null, workingHelpers: 0, requests: [] }];
  const screen = new ScreenClient({ root: async () => "/unused", run: async args => {
    runs.push(args);
    return { exitCode: 0, stdout: JSON.stringify({ schemaVersion: 1, kind: "screen-sessions", sessions }), stderr: "" };
  } });
  const listed = await sessionSummaries({ screen });
  assert.deepEqual(runs, [["sessions"]]);
  assert.deepEqual(listed, [
    { agentId: "main-one", runCount: 3, active: false, waiting: true, workingHelpers: 1, model: "gpt-x", lastActivity: "2026-12-06T11:00:00Z",
      firstQuestion: "첫 질문입니다", joinedChat: "main-chat" },
    { agentId: "main-empty", runCount: 0, active: false, waiting: false, workingHelpers: 0 }]);
  // A plugin without the command gives no list; an invalid answer is an error.
  const older = new ScreenClient({ root: async () => "/unused", run: async () => ({ exitCode: 2, stderr: "",
    stdout: JSON.stringify({ kind: "error", error: { code: "invalid_arguments", message: "argument command: invalid choice: 'sessions'" } }) }) });
  assert.equal(await sessionSummaries({ screen: older }), undefined);
  const broken = new ScreenClient({ root: async () => "/unused", run: async () => ({ exitCode: 0, stderr: "",
    stdout: JSON.stringify({ kind: "screen-sessions", sessions: [{ agentId: "main-one" }] }) }) });
  await assert.rejects(sessionSummaries({ screen: broken }), /Invalid session list response/);
});

/**
 * A plugin answering `screen.py sessions` as runtime/screen/sessions.py does (performance P): every entry with its
 * revision, and for `--part --known AGENT=REVISION` only whether the list is unchanged, or the ids with the entries the
 * reader lacks.
 */
function sessionsPlugin(current) {
  const calls = [];
  const revised = () => current.map(entry => ({ ...entry, revision: createHash("sha256").update(JSON.stringify(entry)).digest("hex").slice(0, 32) }));
  const listRevision = entries => entries.reduce((digest, entry) => digest.update(`\0${entry.agentId}\0${entry.revision}`),
    createHash("sha256").update("screen-sessions-revision-1")).digest("hex");
  const run = async args => {
    calls.push(args);
    const entries = revised(), revision = listRevision(entries);
    let document = { schemaVersion: 1, kind: "screen-sessions", revision, sessions: entries };
    if (args.includes("--part")) {
      const known = new Map(args.flatMap((value, index) => args[index - 1] === "--known" ? [value.split("=")] : []));
      document = known.size === entries.length && entries.every(entry => known.get(entry.agentId) === entry.revision)
        ? { schemaVersion: 1, kind: "screen-sessions-unchanged", revision }
        : { schemaVersion: 1, kind: "screen-sessions-part", revision, agentIds: entries.map(entry => entry.agentId),
          sessions: entries.filter(entry => known.get(entry.agentId) !== entry.revision) };
    }
    const stdout = JSON.stringify(document);
    calls.at(-1).bytes = Buffer.byteLength(stdout);
    return { exitCode: 0, stdout, stderr: "" };
  };
  return { calls, run };
}

test("a held session list is read again as only what changed, and still shows every change at once", async () => {
  const entry = (agentId, fields = {}) => ({ agentId, runCount: 1, active: false, waiting: false, lastActivity: "2026-12-09T00:00:00Z",
    workingHelpers: 0, requests: [{ runId: `run-${agentId}`, taskMode: "direct", goalMode: false, request: `${agentId} 질문` }], ...fields });
  const current = [entry("main-one"), entry("main-two")];
  const plugin = sessionsPlugin(current);
  const screen = new ScreenClient({ root: async () => "/unused", run: plugin.run });
  const read = async () => (await sessionSummaries({ screen })).map(({ agentId, firstQuestion, active, runCount }) => ({ agentId, firstQuestion, active, runCount }));
  const expected = () => current.map(({ agentId, requests, active, runCount }) => ({ agentId, firstQuestion: requests[0]?.request, active, runCount }));
  const step = async () => {
    assert.deepEqual(await read(), expected());
    const call = plugin.calls.at(-1);
    return { part: call.includes("--part"), known: call.filter((_, index) => call[index - 1] === "--known").length, bytes: call.bytes };
  };

  assert.deepEqual(await step(), { part: false, known: 0, bytes: plugin.calls[0].bytes }, "the first read is a full one");
  const full = plugin.calls[0].bytes;
  const unchanged = await step();
  assert.deepEqual([unchanged.part, unchanged.known], [true, 2]);
  assert.ok(unchanged.bytes < full / 2, "an unchanged list is answered without its entries");
  current.push(entry("main-three"));  // Added.
  assert.equal((await step()).known, 2);
  current[1] = entry("main-two", { requests: [{ runId: "run-new", taskMode: "direct", goalMode: false, request: "새 제목" }] });  // Retitled.
  assert.equal((await step()).known, 3);
  current[0] = entry("main-one", { active: true, runCount: 2 });  // Its state.
  await step();
  current.splice(1, 1);  // Removed.
  await step();
  assert.equal(plugin.calls.filter(call => !call.includes("--part")).length, 1, "every later read was a part");

  // A part whose merge does not give the plugin's revision is read again in full.
  const wrong = new ScreenClient({ root: async () => "/unused", run: async args => args.includes("--part")
    ? { exitCode: 0, stderr: "", stdout: JSON.stringify({ kind: "screen-sessions-part", revision: "0", agentIds: ["main-one"], sessions: [] }) }
    : plugin.run(args) });
  const before = plugin.calls.length;
  await sessionSummaries({ screen: wrong });
  assert.deepEqual((await sessionSummaries({ screen: wrong })).map(session => session.agentId), current.map(session => session.agentId));
  assert.equal(plugin.calls.slice(before).filter(call => !call.includes("--part")).length, 2);
});

test("a plugin without session parts is read in full on every call", async () => {
  const runs = [];
  const sessions = [{ agentId: "main-one", runCount: 1, active: false, waiting: false, lastActivity: null, workingHelpers: 0, requests: [], revision: "aa" }];
  const revision = createHash("sha256").update("screen-sessions-revision-1").update("\0main-one\0aa").digest("hex");
  const screen = new ScreenClient({ root: async () => "/unused", run: async args => {
    runs.push(args);
    return args.includes("--part")
      ? { exitCode: 2, stderr: "", stdout: JSON.stringify({ kind: "error", error: { code: "invalid_arguments", message: "unrecognized arguments: --part" } }) }
      : { exitCode: 0, stderr: "", stdout: JSON.stringify({ schemaVersion: 1, kind: "screen-sessions", revision, sessions }) };
  } });
  for (let call = 0; call < 3; call++) assert.deepEqual((await sessionSummaries({ screen })).map(session => session.agentId), ["main-one"]);
  assert.deepEqual(runs, [["sessions"], ["sessions", "--part", "--known", "main-one=aa"], ["sessions"], ["sessions"]]);
});
