// Performance H (plugin `screen/project.py` `publish_background`, `screen/store.py` `SAME_HEADER`): a background job's
// outcome goes to the small companion file `project-background.json` instead of a rewrite of the 0.9 MB project snapshot,
// and the extension parses the project snapshot once per write. While two plugin versions run side by side (an earlier
// one writes only the snapshot's `background`), each job's later outcome of the two is shown.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const project = (background, extra = {}) => ({ kind: "project", schemaVersion: 1, revision: 3, generatedAt: "2026-12-08T00:00:00Z",
  freshUntil: null, pluginVersion: "1.0.32-a", projectId: "project-test", features: ["orphanQuestions", "taskRestart", "workflowParent"],
  conductors: [], workflows: [{ loopId: "loop", workAgentId: "worker", status: "active" }], ...(background ? { background } : {}), ...extra });
const job = (at, extra = {}) => ({ lastRunAt: at, finishedAt: at.replace(/:(\d\d)Z$/, (_, s) => `:${String(Number(s) + 1).padStart(2, "0")}Z`), pid: 7, outcome: {}, ...extra });
const companion = (jobs, extra = {}) => ({ kind: "project-background", schemaVersion: 1, revision: 9, generatedAt: "2026-12-08T00:01:00Z",
  freshUntil: null, pluginVersion: "1.0.32-b", projectId: "project-test", jobs, ...extra });

async function client(t) {
  const { ScreenClient } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
  const root = await mkdtemp(join(tmpdir(), "af-screen-project-background-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const runs = [];
  const screen = new ScreenClient({ root: async () => root, async run(args) { runs.push(args); return { exitCode: 0, stdout: "{}", stderr: "" }; } });
  return { screen, root, runs };
}

test("single version: the companion file gives each job's outcome; without it the project snapshot's", async t => {
  const { screen, root } = await client(t);
  await writeFile(join(root, "project.json"), JSON.stringify(project({ reports: job("2026-12-08T00:00:10Z") })));
  // An earlier plugin writes no companion: the project snapshot's value.
  assert.deepEqual(await screen.background(), { reports: { lastRunAt: "2026-12-08T00:00:10Z", finishedAt: "2026-12-08T00:00:11Z" } });
  // Each job now updates only the companion; the project snapshot keeps the value of its last write.
  await writeFile(join(root, "project-background.json"), JSON.stringify(companion({ reports: job("2026-12-08T00:00:20Z"), heal: job("2026-12-08T00:00:15Z") })));
  assert.deepEqual(await screen.background(), { reports: { lastRunAt: "2026-12-08T00:00:20Z", finishedAt: "2026-12-08T00:00:21Z" },
    heal: { lastRunAt: "2026-12-08T00:00:15Z", finishedAt: "2026-12-08T00:00:16Z" } });
  await writeFile(join(root, "project-background.json"), JSON.stringify(companion({ reports: job("2026-12-08T00:00:30Z") })));
  assert.equal((await screen.background()).reports.finishedAt, "2026-12-08T00:00:31Z");
  // A file of another kind or an unreadable one is not read as the companion.
  await writeFile(join(root, "project-background.json"), JSON.stringify({ ...companion({ reports: job("2026-12-08T00:09:00Z") }), kind: "project" }));
  assert.equal((await screen.background()).reports.finishedAt, "2026-12-08T00:00:11Z");
  await writeFile(join(root, "project-background.json"), "{");
  assert.equal((await screen.background()).reports.finishedAt, "2026-12-08T00:00:11Z");
});

test("versions side by side: an earlier plugin's later outcome in the project snapshot is shown", async t => {
  const { backgroundJobs } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
  const shown = { reports: job("2026-12-08T00:00:40Z"), sweep: job("2026-12-08T00:00:05Z") };
  const published = { reports: job("2026-12-08T00:00:30Z"), heal: job("2026-12-08T00:00:35Z"), sweep: job("2026-12-08T00:00:50Z") };
  assert.deepEqual(backgroundJobs(shown, published), {
    reports: { lastRunAt: "2026-12-08T00:00:40Z", finishedAt: "2026-12-08T00:00:41Z" },
    sweep: { lastRunAt: "2026-12-08T00:00:50Z", finishedAt: "2026-12-08T00:00:51Z" },
    heal: { lastRunAt: "2026-12-08T00:00:35Z", finishedAt: "2026-12-08T00:00:36Z" } });
  assert.deepEqual(backgroundJobs(undefined, undefined), {});
  assert.deepEqual(backgroundJobs({ reports: "x" }, { reports: { lastRunAt: 5 } }), { reports: {} });
  const { screen, root } = await client(t);
  await writeFile(join(root, "project.json"), JSON.stringify(project(shown)));
  await writeFile(join(root, "project-background.json"), JSON.stringify(companion(published)));
  assert.equal((await screen.background()).reports.finishedAt, "2026-12-08T00:00:41Z");
});

test("the project snapshot is parsed once per write, whichever plugin version wrote it", async t => {
  const { screen, root, runs } = await client(t);
  await writeFile(join(root, "project.json"), JSON.stringify(project({ reports: job("2026-12-08T00:00:10Z") })));
  const realNow = Date.now;
  Date.now = () => realNow() + 10_000; // The file's last change counts as older than a file-time tick.
  try {
    const first = await screen.workflows();
    assert.equal((await screen.workflows())[0], first[0], "the same parsed snapshot");
    assert.equal((await screen.orphanQuestions()).length, 0);
    assert.deepEqual(runs, [], "a current snapshot is read without the plugin");
    // A rewrite (here by another plugin version) is read again.
    await writeFile(join(root, "project.json"), JSON.stringify(project(undefined, { pluginVersion: "1.0.32-b", workflows: [
      { loopId: "loop", workAgentId: "worker", status: "completed" }] })));
    const next = await screen.workflows();
    assert.equal(next[0].status, "completed");
    assert.notEqual(next[0], first[0]);
  } finally { Date.now = realNow; }
});
