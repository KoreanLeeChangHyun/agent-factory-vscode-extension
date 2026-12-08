// The task list's live file (performance D1, plugin `screen/tasks.py` `LIVE`): the plugin rewrites `tasks.json` only when
// more than its runs' changing fields (`updatedAt`) changed and publishes the newer values in `tasks-live.json`. The
// extension merges them when it reads, so the list it shows is the list a full write gives, at the same time.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const header = { kind: "tasks", schemaVersion: 1, revision: 4, generatedAt: "2026-12-08T00:00:00Z", freshUntil: "2026-12-08T00:05:00Z",
  pluginVersion: "1.0.32", projectId: "project-test", features: ["runJudgement"] };
const run = (runId, extra = {}) => ({ agentId: "worker", runId, role: "work", status: "running", ...extra });
const list = (first, second) => ({ ...header, origins: {}, briefs: [
  { id: "flow", tasks: [{ id: "task", runs: [first] }, { id: "two", runs: [second] }] },
  { id: "other", tasks: [{ id: "done", runs: [run("w3", { status: "completed", updatedAt: "2026-12-01T00:00:00Z" })] }] }] });
const live = (runs, extra = {}) => ({ kind: "tasks-live", schemaVersion: 1, revision: 9, generatedAt: "2026-12-08T00:01:00Z",
  freshUntil: "2026-12-08T00:06:00Z", pluginVersion: "1.0.32", projectId: "project-test", base: 4, fields: ["updatedAt"], runs, ...extra });

test("the merged list is the list a full write gives: changed, added and removed changing fields", async () => {
  const { mergeTasks } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
  const published = list(run("w1", { updatedAt: "2026-12-08T00:00:00Z" }), run("w2", { updatedAt: "2026-12-08T00:00:01Z" }));
  const snapshot = structuredClone(published);
  const full = { ...list(run("w1", { updatedAt: "2026-12-08T00:00:10Z" }), run("w2")), freshUntil: "2026-12-08T00:06:00Z" };
  const merged = mergeTasks(published, live({ "worker/w1": { updatedAt: "2026-12-08T00:00:10Z" }, "worker/w2": {} }));
  assert.deepEqual(merged, full);
  assert.deepEqual(published, snapshot, "the published list is never changed");
  assert.equal(merged.briefs[1], published.briefs[1], "parts without a newer value are the list's own");
  assert.equal(merged.briefs[0].tasks[0].runs[0].status, "running");
  // A field that appears.
  assert.deepEqual(mergeTasks(list(run("w1"), run("w2")), live({ "worker/w2": { updatedAt: "2026-12-08T00:00:11Z" } })).briefs[0].tasks[1].runs[0],
    run("w2", { updatedAt: "2026-12-08T00:00:11Z" }));
  // No newer values: the list with the live file's freshness.
  assert.deepEqual(mergeTasks(published, live({})), { ...published, freshUntil: "2026-12-08T00:06:00Z" });
});

test("a live file of another revision, kind or shape is not merged", async () => {
  const { mergeTasks } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
  const published = list(run("w1", { updatedAt: "2026-12-08T00:00:00Z" }), run("w2"));
  const newer = { "worker/w1": { updatedAt: "2026-12-08T00:09:00Z" } };
  assert.equal(mergeTasks(published, live(newer, { base: 3 })), published);
  assert.equal(mergeTasks(published, live(newer, { kind: "tasks" })), published);
  assert.equal(mergeTasks(published, live(newer, { fields: "updatedAt" })), published);
  assert.equal(mergeTasks(published, undefined), published);
});

test("the client reads the list once per file change, merges the live file and takes its freshness", async t => {
  const { ScreenClient } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
  const root = await mkdtemp(join(tmpdir(), "af-screen-tasks-live-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const clock = Date.parse("2026-12-08T00:02:00Z");
  const runs = [];
  let publish = async () => {};
  const screen = new ScreenClient({ root: async () => root, async run(args) { runs.push(args); await publish(); return { exitCode: 0, stdout: "{}", stderr: "" }; } }, () => clock);
  const published = list(run("w1", { updatedAt: "2026-12-08T00:00:00Z" }), run("w2"));
  await writeFile(join(root, "tasks.json"), JSON.stringify(published));
  // The list's own freshness has passed; the live file keeps it current, so no refresh is asked for.
  await writeFile(join(root, "tasks.json"), JSON.stringify({ ...published, freshUntil: "2026-12-08T00:01:00Z" }));
  await writeFile(join(root, "tasks-live.json"), JSON.stringify(live({ "worker/w1": { updatedAt: "2026-12-08T00:01:30Z" } })));
  const first = await screen.tasks();
  assert.deepEqual(runs, []);
  assert.equal(first.briefs[0].tasks[0].runs[0].updatedAt, "2026-12-08T00:01:30Z");
  assert.equal(first.freshUntil, "2026-12-08T00:06:00Z");
  // An unchanged list file is parsed once (here its last change counts as older than a file-time tick).
  const realNow = Date.now;
  Date.now = () => realNow() + 10_000;
  try {
    const cached = await screen.tasks();
    assert.equal((await screen.tasks()).briefs[1], cached.briefs[1], "the same parsed list");
  } finally { Date.now = realNow; }
  // A heartbeat rewrites only the live file: the next read shows its value.
  await writeFile(join(root, "tasks-live.json"), JSON.stringify(live({ "worker/w1": { updatedAt: "2026-12-08T00:01:55Z" } })));
  assert.equal((await screen.tasks()).briefs[0].tasks[0].runs[0].updatedAt, "2026-12-08T00:01:55Z");
  // A live file written for a newer list than the one read: the list is read again, and that newer list is shown.
  await writeFile(join(root, "tasks-live.json"), JSON.stringify(live({}, { base: 5 })));
  let rewrites = 0;
  const rewritten = { ...list(run("w1", { status: "completed", updatedAt: "2026-12-08T00:01:58Z" }), run("w2")), revision: 5 };
  const original = screen.published.bind(screen);
  screen.published = async (folder, kind) => {
    if (kind === "tasks" && rewrites++ === 1) await writeFile(join(root, "tasks.json"), JSON.stringify(rewritten));
    return original(folder, kind);
  };
  const reread = await screen.tasks();
  assert.equal(reread.revision, 5);
  assert.equal(reread.briefs[0].tasks[0].runs[0].status, "completed");
  // A live file past its freshness asks the plugin, as a list past its own did.
  screen.published = original;
  await writeFile(join(root, "tasks-live.json"), JSON.stringify(live({}, { base: 5, freshUntil: "2026-12-08T00:01:59Z" })));
  await screen.tasks();
  assert.deepEqual(runs, [["refresh", "--project-only"]]);
});
