import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";
const { summarizeHome } = await importTypeScript("src/infrastructure/vscode/windows/control-home-summary.ts");
const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
const worker = (agentId, status, extra = {}) => ({ agentId, removed: false, current: [], queued: [], failed: [], holds: [], taskCounts: {}, runCount: 100,
  availability: "idle", latestRun: { runId: agentId + "-latest", status }, ...extra });
const entry = (agentId, status = "active", workStatus = "failed") => ({ id: agentId, title: agentId, status,
  tasks: [{ id: agentId, title: agentId, workStatus, workAgentId: agentId, runs: [{ agentId, runId: agentId + "-latest", role: "work" }] }] });

test("summary counts each current session once, ignoring historical totals, removed workers and ended/reassigned tasks", () => {
  const workers = [worker("running", "running"), worker("waiting", "needs-human-decision"), worker("error", "failed"),
    worker("historical", "failed"), worker("closed", "failed"), worker("cancelled", "needs-human-decision"),
    worker("removed", "running", { removed: true }), worker("finished", "running", { latestRun: { runId: "done", status: "running", finishedAt: "2026-10-21T00:00:00Z" } }),
    worker("main", "running"), worker("reassigned", "failed")];
  const entries = [entry("waiting", "active", "blocked"), entry("error"), entry("closed", "completed"), entry("cancelled", "cancelled"),
    { ...entry("reassigned"), tasks: [{ ...entry("reassigned").tasks[0], workAgentId: "replacement" }] }];
  assert.deepEqual(summarizeHome([{ id: "main", status: "running" }, { id: "decision", status: "needs-human-decision" },
    { id: "failed-chat", status: "failed" }, { id: "done-chat", status: "completed" }], workers, entries), { running: 2, waiting: 2, failed: 2 });
  assert.deepEqual(summarizeHome([], Array.from({ length: 150 }, (_, index) => worker("old-" + index, "failed")), []), { running: 0, waiting: 0, failed: 0 });
});

test("summary follows the latest role attempt, including Verification, and clears errors after recovery", () => {
  const task = { id: "task", title: "Task", workAgentId: "old", workStatus: "completed", verificationAgentId: "verify", verificationStatus: "blocked",
    runs: [{ agentId: "old", runId: "old-latest", role: "work" }, { agentId: "verify", runId: "old-verify", role: "verification" }, { agentId: "verify", runId: "verify-latest", role: "verification" }] };
  const workers = [worker("old", "failed"), worker("verify", "runtime-error")];
  const entries = [{ id: "flow", title: "Flow", status: "active", tasks: [task] }];
  assert.deepEqual(summarizeHome([], workers, entries), { running: 0, waiting: 0, failed: 1 });
  workers[1] = worker("verify", "completed");
  assert.deepEqual(summarizeHome([], workers, entries), { running: 0, waiting: 0, failed: 0 });
});

test("removed home resource actions are rejected while summary refresh and settings remain available", () => {
  for (const type of ["control.home.open", "control.home.pin", "control.home.folder", "control.home.visit"]) assert.equal(parseClientMessage({ type, key: "old", pinned: true, scope: "workspace", id: "note" }), undefined);
  assert.deepEqual(parseClientMessage({ type: "control.home.request" }), { type: "control.home.request" });
  assert.equal(parseClientMessage({ type: "control.home.settings", section: "bad" }), undefined);
  assert.deepEqual(parseClientMessage({ type: "control.home.settings", section: "providers" }), { type: "control.home.settings", section: "providers" });
});
