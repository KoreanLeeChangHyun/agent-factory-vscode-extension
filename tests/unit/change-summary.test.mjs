import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { AgentFactoryRunStatus } from "../support/chat-source.mjs";

// A finished answer's change line (Human 2026-12-08, interview answer 4 = 1): the files its run changed and their lines,
// from the run's file rows (activity-model.js changeSummary).
const AgentFactoryI18n = createRequire(import.meta.url)("../../static/js/localization.js");
const context = { AgentFactoryI18n, AgentFactoryRunStatus, URL };
runInNewContext(await readFile(new URL("../../static/js/chat/timeline/activity-model.js", import.meta.url), "utf8"), context);
const summary = events => JSON.parse(JSON.stringify(context.agentFactoryActivityRows.changeSummary(events) ?? null));
const diff = (path, added, removed) => ["diff --git a/" + path + " b/" + path, "--- a/" + path, "+++ b/" + path, "@@ -1 +1 @@",
  ...Array.from({ length: added }, (_, index) => "+added " + index), ...Array.from({ length: removed }, (_, index) => "-removed " + index)].join("\n");
const row = (id, fields) => ({ type: "activity", id: "run-a:" + id, category: "file", phase: "completed", ...fields });

test("a file edited again counts once, with its latest row's lines against HEAD", () => {
  assert.deepEqual(summary([
    row("1", { text: "src/a.ts", diff: diff("src/a.ts", 2, 1) }),
    row("2", { text: "src/b.ts, src/c.css", diff: diff("src/b.ts", 4, 0) + "\n" + diff("src/c.css", 0, 3) }),
    row("3", { text: "src/a.ts", diff: diff("src/a.ts", 5, 1) })
  ]), { files: [{ path: "src/a.ts", additions: 5, deletions: 1 }, { path: "src/b.ts", additions: 4, deletions: 0 }, { path: "src/c.css", additions: 0, deletions: 3 }],
    count: 3, measured: true, additions: 9, deletions: 4 });
});

test("rows without a diff name their files without lines, and the files their text leaves out still count", () => {
  assert.deepEqual(summary([
    row("1", { text: "extension/static/a.js" }),
    row("2", { text: "extension/b.js, extension/c.js and 3 more" }),
    row("3", { text: "extension/b.js, extension/c.js and 3 more" })
  ]), { files: [{ path: "extension/static/a.js" }, { path: "extension/b.js" }, { path: "extension/c.js" }], count: 6, measured: false, additions: 0, deletions: 0 });
  // A file measured by one row keeps its lines when a later row has no diff.
  assert.deepEqual(summary([row("1", { text: "a.ts", diff: diff("a.ts", 1, 0) }), row("2", { text: "a.ts" })]),
    { files: [{ path: "a.ts", additions: 1, deletions: 0 }], count: 1, measured: true, additions: 1, deletions: 0 });
});

test("only finished file rows count; an answer that changed nothing has no line", () => {
  assert.equal(summary([]), null);
  assert.equal(summary([
    row("1", { phase: "started", text: "a.ts" }),
    row("2", { phase: "failed", text: "b.ts", diff: diff("b.ts", 1, 0) }),
    { type: "activity", id: "run-a:3", category: "command", phase: "completed", text: "git diff", diff: diff("c.ts", 1, 0) }
  ]), null);
});
