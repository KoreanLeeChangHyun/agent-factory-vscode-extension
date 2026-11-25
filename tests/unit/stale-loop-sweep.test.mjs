import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// Issue #25 (Human decision 2026-11-15: "2분마다 자동 정리"): a loop left `running` after its Work run ended is
// settled automatically every 2 minutes; a loop whose Work still runs is never changed.

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value));
}

/** Timers whose interval callbacks the test fires itself, standing in for 2 minutes passing. */
function manualTimers() {
  const intervals = [];
  return {
    intervals,
    setInterval: (callback, ms) => { const handle = { callback, ms, cleared: false }; intervals.push(handle); return handle; },
    clearInterval: handle => { handle.cleared = true; }
  };
}

/**
 * A project whose fake plugin `loop.py` follows the `sweep` contract: it settles a loop only when its current child's run
 * already ended, and answers every other command with the loop's status unchanged.
 */
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "af-stale-loop-sweep-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const agentsRoot = join(root, "agents"), operations = join(root, "operations.txt");
  const parent = join(agentsRoot, "main-a", "runs", "run-parent", "state.json");
  await writeJson(parent, { executionPolicy: { schemaVersion: 1, sandboxPolicy: { type: "danger-full-access" }, approvalPolicy: "never" } });
  const loopPath = (agent, loop) => join(agentsRoot, agent, "loops", loop, "state.json");
  const loop = async (agent, loopId, status, run, extra = {}) => {
    await writeJson(join(agentsRoot, agent, "runs", run.runId, "state.json"), { agentId: agent, runId: run.runId, status: run.status });
    await writeJson(loopPath(agent, loopId), { status, phase: status === "active" ? "work-running" : "ended", parentStatePath: parent, workAgentId: agent,
      currentChild: { role: "work", agentId: agent, runId: run.runId }, execution: { taskMode: "work" },
      workflow: { id: "brief-" + loopId, title: loopId, tasks: [{ id: "task", title: "Task", workStatus: "running" }] }, ...extra });
  };
  await writeFile(join(root, "loop.py"), [
    "import json, pathlib, sys",
    "args = sys.argv[1:]",
    "agent, loop = args[args.index('--work-agent') + 1], args[args.index('--loop-id') + 1]",
    `agents = pathlib.Path(${JSON.stringify(agentsRoot)})`,
    `pathlib.Path(${JSON.stringify(operations)}).open('a').write(args[0] + ' ' + loop + '\\n')`,
    "path = agents / agent / 'loops' / loop / 'state.json'",
    "state = json.loads(path.read_text())",
    "swept = False",
    "if args[0] == 'sweep' and state['status'] == 'active':",
    "    child = state['currentChild']",
    "    run = json.loads((agents / child['agentId'] / 'runs' / child['runId'] / 'state.json').read_text())",
    "    if run['status'] in ('completed', 'failed', 'cancelled', 'needs-human-decision'):",
    "        swept = True",
    "        state.update(status='completed', phase='ended', currentChild=None)",
    "        state['workflow']['tasks'][0]['workStatus'] = 'completed'",
    "        path.write_text(json.dumps(state))",
    "print(json.dumps({'status': state['status'], 'swept': swept}))",
    ""].join("\n"));
  const { AgentFactoryClient } = await importTypeScript("src/infrastructure/agent-factory/runtime/agent-client.ts");
  const client = new AgentFactoryClient(join(root, "exec.py"), root);
  client.location = async () => ({ home: root, projectId: "project-test", agentsRoot });
  const sweeps = async () => (await readFile(operations, "utf8").catch(() => "")).trim().split("\n").filter(line => line.startsWith("sweep ")).sort();
  return { root, client, loop, loopPath, sweeps };
}

test("every 2 minutes a loop whose Work run ended is settled and the task list shows it; a running loop is untouched", async t => {
  const { STALE_LOOP_SWEEP_MS, StaleLoopSweeper } = await importTypeScript("src/infrastructure/agent-factory/runtime/stale-loop-sweeper.ts");
  const { root, client, loop, loopPath, sweeps } = await fixture(t);
  await loop("work-stuck", "loop-stuck", "active", { runId: "run-ended", status: "completed" });
  await loop("work-running", "loop-running", "active", { runId: "run-live", status: "running" });
  await loop("work-waiting", "loop-waiting", "needs-human-decision", { runId: "run-asked", status: "needs-human-decision" });
  await loop("work-dispatch", "loop-dispatch", "active", { runId: "run-ended-2", status: "completed" }, { pendingDispatch: { role: "verification" } });
  const runningBefore = await readFile(loopPath("work-running", "loop-running"), "utf8");
  const status = async loopId => (await client.listProjectTasks()).find(entry => entry.loopId === loopId);
  assert.equal((await status("loop-stuck")).status, "active", "Before the sweep the finished task still looks running");

  const timers = manualTimers();
  const sweeper = new StaleLoopSweeper(async projectRoot => projectRoot === root ? client : undefined, undefined, timers);
  t.after(() => sweeper.dispose());
  sweeper.track(root);
  sweeper.track(root);
  assert.equal(timers.intervals.length, 1, "One shared timer for every tracked project");
  assert.equal(timers.intervals[0].ms, STALE_LOOP_SWEEP_MS);
  assert.ok(STALE_LOOP_SWEEP_MS <= 2 * 60 * 1000, "A stuck loop is settled within 2 minutes");

  // Two minutes pass: the timer fires once.
  timers.intervals[0].callback();
  for (let attempt = 0; attempt < 250 && sweeper.running; attempt++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sweeper.running, false, "The timed pass finished");
  assert.deepEqual(await sweeps(), ["sweep loop-running", "sweep loop-stuck"],
    "Only active loops with a confirmed current child reach the plugin; a stopped loop or an unconfirmed dispatch never does");
  assert.equal(await sweeper.sweep(), 0, "A second pass finds nothing left to settle");
  assert.deepEqual(await sweeps(), ["sweep loop-running", "sweep loop-running", "sweep loop-stuck"],"The settled loop is not swept again");
  const stuck = JSON.parse(await readFile(loopPath("work-stuck", "loop-stuck"), "utf8"));
  assert.equal(stuck.status, "completed");
  assert.equal(await readFile(loopPath("work-running", "loop-running"), "utf8"), runningBefore, "A loop whose Work still runs is not changed");

  // The task list cache was dropped, so the work list reads the settled state at once.
  const settled = await status("loop-stuck");
  assert.equal(settled.status, "completed");
  assert.equal(settled.tasks[0].workStatus, "completed");
  assert.equal((await status("loop-running")).status, "active");
});

test("the sweeper repeats nothing while a pass runs, isolates a failing project and stops on dispose", async () => {
  const { StaleLoopSweeper } = await importTypeScript("src/infrastructure/agent-factory/runtime/stale-loop-sweeper.ts");
  const timers = manualTimers();
  const calls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const targets = {
    "/broken": { sweepStaleLoops: async () => { calls.push("/broken"); throw new Error("plugin unavailable"); } },
    "/slow": { sweepStaleLoops: async () => { calls.push("/slow"); await gate; return 2; } },
    "/plain": { sweepStaleLoops: async () => { calls.push("/plain"); return 1; } }
  };
  const sweeper = new StaleLoopSweeper(async root => {
    if (root === "/offline") throw new Error("no runtime");
    return targets[root];
  }, 1000, timers);
  assert.equal(timers.intervals.length, 0, "No timer before a project connected");
  for (const root of ["/broken", "/offline", "/slow", "/plain"]) sweeper.track(root);
  const first = sweeper.sweep();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(await sweeper.sweep(), 0, "An overlapping pass does nothing");
  release();
  assert.equal(await first, 3, "One project's failure does not stop the others");
  assert.deepEqual(calls, ["/broken", "/slow", "/plain"]);
  sweeper.dispose();
  assert.equal(timers.intervals[0].cleared, true);
  assert.equal(await sweeper.sweep(), 0, "Nothing is tracked after dispose");
});
