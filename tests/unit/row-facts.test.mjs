import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// Helper screen A–E (사용자님 2026-12-20, a0aa14e5, answer "3"): what a helper dock row says besides its state, name and
// title, and the one time rule its rows and detail share (static/js/chat/helpers/row-facts.js; design-main-chat 29.5).
const root = new URL("../../", import.meta.url);
const row = createRequire(import.meta.url)(new URL("static/js/chat/helpers/row-facts.js", root).pathname);
const t = (key, ...values) => key + (values.length ? "(" + values.join("|") + ")" : "");

test("C: a lead-in several rows repeat is left out of the list; one on a single row stays", function () {
  const titles = ["단독자 채팅 — 다음 개선 후보 조사 2차", "단독자 채팅 — 코드 글자 경로", "단독자 채팅 렌더링·UI — 남은 개선점",
    "Owner chat: first", "Owner chat: second", "plain title", "A - b"];
  assert.deepEqual(row.listTitles(titles), ["다음 개선 후보 조사 2차", "코드 글자 경로", "단독자 채팅 렌더링·UI — 남은 개선점",
    "first", "second", "plain title", "A - b"]);
  assert.deepEqual(row.listTitles(["solo — only one"]), ["solo — only one"], "a lone row keeps its whole title");
  assert.deepEqual(row.listTitles(["X — ", "X — "]), ["X — ", "X — "], "nothing is left out when nothing would remain");
});

test("A: a helper at work shows its task progress and its step now; without a task list only the step", function () {
  const headline = event => ({ text: event.category + ":" + event.text + ":" + event.phase });
  const todos = [{ text: "a", status: "completed" }, { text: "b", status: "completed" }, { text: "c", status: "completed" },
    { text: "Build", status: "in_progress", activeForm: "Building" }, { text: "e", status: "pending" }, { text: 1, status: "pending" }];
  const steps = [{ category: "file", phase: "completed", text: "a.js" }, { category: "command", phase: "started", text: "npm run build" }];
  assert.deepEqual(row.workNote({ todos, steps, activity: "Reading." }, headline, t),
    { progress: { done: 3, total: 5 }, step: "command:npm run build:started", text: "3/5 · command:npm run build:started" });
  // Between steps it is on the task its list marks in progress; with neither, what the runtime says.
  assert.equal(row.workNote({ todos, steps: steps.slice(0, 1) }, headline, t).text, "3/5 · Building");
  assert.equal(row.workNote({ todos: [], steps: [], activity: "Reading." }, headline, t).text, "Reading.");
  assert.equal(row.workNote({ steps }, headline, t).text, "command:npm run build:started", "no task list: the step only");
  assert.equal(row.workNote({}, headline, t).text, "");
});

test("B: an ended helper's changes come from its run's checkpoint, else its receipt's files without lines", function () {
  const reading = { available: true, files: [{ path: "a.js", additions: 50, deletions: 1 }, { path: "b.js", additions: 2, deletions: 2 }, { path: "c.png", binary: true }] };
  assert.deepEqual(row.changeSummary(reading, { changedPaths: ["a.js"] }), { count: 3, measured: true, exact: true, additions: 52, deletions: 3 });
  assert.deepEqual(row.changeSummary({ available: false, files: [] }, { changedPaths: ["a.js", "a.js", "b.js", ""] }),
    { count: 2, measured: false, exact: false, additions: 0, deletions: 0 });
  assert.deepEqual(row.changeSummary(undefined, { changedPaths: ["a.js"] }).count, 1, "until the checkpoint is read, the receipt");
  assert.equal(row.changeSummary({ available: true, files: [] }, { changedPaths: ["a.js"] }), undefined, "a checkpoint with no changes has none");
  assert.equal(row.changeSummary(undefined, undefined), undefined);
});

test("E: rows and the detail share one time rule — elapsed while at work or asking, the end time once ended", function () {
  const deps = { t, locale: "en", durationText: ms => Math.round(ms / 60000) + "m",
    timeText: at => ({ short: "S" + new Date(at).toISOString().slice(11, 16), full: "F" + new Date(at).toISOString() }) };
  const startedAt = "2026-12-20T10:00:00.000Z", finishedAt = "2026-12-20T10:30:00.000Z";
  assert.deepEqual(row.timeMeta({ running: true, startedAt }, deps), { start: Date.parse(startedAt) });
  assert.deepEqual(row.timeMeta({ asking: true, startedAt, askedAt: "2026-12-20T10:10:00.000Z" }, deps), { start: Date.parse("2026-12-20T10:10:00.000Z") });
  assert.deepEqual(row.timeMeta({ asking: true, updatedAt: finishedAt }, deps), { start: Date.parse(finishedAt) }, "a question without its time: the last update");
  assert.deepEqual(row.timeMeta({ startedAt, finishedAt }, deps),
    { text: "S10:30", tip: "helper.column.ended(F2026-12-20T10:30:00.000Z)\nhelper.row.took(30m)" });
  assert.deepEqual(row.timeMeta({ startedAt, finishedAt }, { ...deps }), row.timeMeta({ startedAt, finishedAt, detail: true }, deps), "the detail reads the same");
  assert.deepEqual(row.timeMeta({ updatedAt: finishedAt }, deps), { text: "S10:30", tip: "helper.column.ended(F2026-12-20T10:30:00.000Z)" });
  const retried = row.timeMeta({ startedAt, finishedAt, retriedName: "Helper 2" }, deps);
  assert.equal(retried.text, "helper.column.retried(Helper 2)");
  assert.match(retried.tip, /^helper\.column\.retried\.tip\(Helper 2\)\nhelper\.column\.ended\(/);
  assert.equal(row.timeMeta({ startedAt, finishedAt, retriedName: "Helper 2", detail: true }, deps).text, "S10:30", "its detail shows when it ended");
  assert.equal(row.timeMeta({ running: true }, deps), undefined);
});
