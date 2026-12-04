/**
 * helper-ux HP (2026-12-04): the host side of the plugin's helper contracts. A failed task restarts through
 * `loop.py restart` only on the plugin's `canRestart` (L17); an orphaned question closes without a parent binding (L4);
 * the helper column reads its loops in one `loop.py status-many` process, or one by one from an older plugin (L19); a
 * project snapshot without the contract parts this extension needs is rebuilt, and a plugin that still lacks them is
 * named once instead of emptying the helper list (L2).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";
import { pluginVerdictScreen } from "../support/plugin-worker-verdict.mjs";

const runtimeHome = await mkdtemp(join(tmpdir(), "af-helper-hp-home-"));
process.env.AGENT_FACTORY_HOME = runtimeHome;
test.after(() => rm(runtimeHome, { recursive: true, force: true }));
const agentsRoot = root => join(runtimeHome, "projects", "project-" + createHash("sha256").update(root).digest("hex").slice(0, 32), "agents");

/**
 * Two loops of `work-one` started by `main-owner` (one failed, one active) and one orphaned question of `work-two`,
 * with a fake loop.py that records each invocation and answers `status`, `status-many` (unless `batch` is false),
 * `restart` and `close`.
 */
async function helperLoops(t, { batch = true } = {}) {
  const { AgentFactoryClient } = await importTypeScript("src/infrastructure/agent-factory/runtime/client/agent-client.ts");
  const root = await mkdtemp(join(tmpdir(), "af-helper-hp-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = agentsRoot(root);
  const parent = join(directory, "main-owner", "runs", "run-parent", "state.json");
  await mkdir(dirname(parent), { recursive: true });
  const policy = { schemaVersion: 1, sandboxPolicy: { type: "workspace-write", writable_roots: [root] }, approvalPolicy: "never" };
  await writeFile(parent, JSON.stringify({ executionPolicy: policy }));
  const loop = async (agent, loopId, state) => {
    await mkdir(join(directory, agent, "loops", loopId), { recursive: true });
    await writeFile(join(directory, agent, "loops", loopId, "state.json"), JSON.stringify({ createdAt: "2026-12-04T10:00:00Z", ...state }));
  };
  const task = runId => ({ workflow: { id: "flow", tasks: [{ id: "task-one", workRunId: runId }] }, execution: { taskBinding: { taskId: "task-one" } } });
  await loop("work-one", "loop-failed", { ...task("run-failed"), status: "runtime-error", parentStatePath: parent,
    currentChild: { agentId: "work-one", runId: "run-failed", role: "work" } });
  await loop("work-one", "loop-running", { ...task("run-running"), status: "active", parentStatePath: parent });
  await loop("work-two", "loop-orphan", { ...task("run-orphan"), status: "needs-human-decision", judgement: { decisionOpen: true },
    parentStatePath: join(directory, "main-gone", "runs", "run-gone", "state.json") });
  const calls = join(root, "loop-calls.jsonl");
  await writeFile(join(root, "loop.py"), [
    "import json, os, sys",
    `open(${JSON.stringify(calls)}, 'a').write(json.dumps({'argv': sys.argv[1:], 'parent': os.environ.get('AGENT_FACTORY_PARENT_STATE')}) + '\\n')`,
    "def value(name): return sys.argv[sys.argv.index(name) + 1]",
    "def status(agent, loop): return {'kind': 'work-verification-loop', 'workAgentId': agent, 'loopId': loop, 'status': 'active', 'workflow': {'id': 'flow', 'tasks': [{'id': 'task-one'}]}}",
    "command = sys.argv[1]",
    `if command == 'status-many' and not ${batch ? "True" : "False"}:`,
    "    print(json.dumps({'kind': 'error', 'error': {'code': 'invalid_arguments', 'message': \"argument command: invalid choice: 'status-many'\"}})); sys.exit(2)",
    "if command == 'status-many':",
    "    loops = [item.split('/') for index, item in enumerate(sys.argv) if sys.argv[index - 1] == '--loop']",
    "    print(json.dumps({'kind': 'loop-status-batch', 'schemaVersion': 1, 'loops': [{'workAgentId': a, 'loopId': l, 'status': status(a, l)} for a, l in loops]}))",
    "else:",
    "    print(json.dumps({**status(value('--work-agent'), value('--loop-id')), **({'status': 'cancelled'} if command == 'close' else {})}))", ""].join("\n"));
  const client = new AgentFactoryClient(join(root, "exec.py"), root);
  client.location = async () => ({ home: runtimeHome, projectId: "project-test", agentsRoot: directory });
  client.screen = pluginVerdictScreen(directory, join(root, "screen"));
  client.capabilities = async () => ({ submit: {}, send: {} });
  const recorded = async () => (await readFile(calls, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  const children = [{ agentId: "work-one", role: "work", status: "completed", runId: "run-one" }];
  return { client, root, parent, recorded, children };
}

const option = (argv, name) => argv[argv.indexOf(name) + 1];

test("restart and orphan close are bounded client messages", async () => {
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  for (const type of ["workflow.restart", "task.orphan.close"]) {
    const request = { type, workAgentId: "work-one", loopId: "loop-one" };
    assert.deepEqual(parseClientMessage({ ...request, extra: "dropped" }), request);
    assert.equal(parseClientMessage({ ...request, loopId: "../other" }), undefined);
    assert.equal(parseClientMessage({ ...request, workAgentId: undefined }), undefined);
  }
});

test("the helper column reads its loops in one status-many process with each loop's verdicts", async t => {
  const fixture = await helperLoops(t);
  const snapshots = await fixture.client.advanceWorkflows("main-owner", fixture.children, false);
  assert.deepEqual(snapshots.map(snapshot => snapshot.loopId).sort(), ["loop-failed", "loop-running"]);
  const calls = await fixture.recorded();
  assert.deepEqual(calls.map(call => call.argv[0]), ["status-many"], "one process for both loops");
  assert.deepEqual(calls[0].argv.filter((_value, index, argv) => argv[index - 1] === "--loop").sort(), ["work-one/loop-failed", "work-one/loop-running"]);
  assert.equal(calls[0].parent, null, "status reads no parent binding");
  const failed = snapshots.find(snapshot => snapshot.loopId === "loop-failed");
  assert.deepEqual(failed.taskActions.canRestart, { allowed: true });
  assert.deepEqual(snapshots.find(snapshot => snapshot.loopId === "loop-running").taskActions.canRestart, { allowed: false, reason: "restart_not_failed" });
});

test("an older plugin without status-many is asked one loop at a time, bound to the parent run", async t => {
  const fixture = await helperLoops(t, { batch: false });
  const first = await fixture.client.advanceWorkflows("main-owner", fixture.children, true);
  assert.equal(first.length, 2);
  const calls = await fixture.recorded();
  assert.deepEqual(calls.map(call => call.argv[0]), ["status-many", "status", "status"]);
  assert.deepEqual(calls.slice(1).map(call => call.parent), [fixture.parent, fixture.parent]);
  await fixture.client.advanceWorkflows("main-owner", fixture.children, true);
  assert.equal((await fixture.recorded()).filter(call => call.argv[0] === "status-many").length, 1, "the client remembers the older plugin");
});

test("restart runs only on the plugin's canRestart, as the Human, with the failed run in its reference", async t => {
  const fixture = await helperLoops(t);
  await assert.rejects(fixture.client.restartWorkflow("main-owner", "work-one", "loop-running"), error => error.code === "restart_not_failed");
  await assert.rejects(fixture.client.restartWorkflow("main-other", "work-one", "loop-failed"), /does not belong/);
  assert.deepEqual(await fixture.recorded(), []);
  await fixture.client.restartWorkflow("main-owner", "work-one", "loop-failed");
  const [call] = await fixture.recorded();
  assert.equal(call.argv[0], "restart");
  assert.equal(option(call.argv, "--actor"), "human");
  assert.equal(option(call.argv, "--authorization-reference"), "chat:main-owner:workflow:loop-failed:restart:run-failed");
  assert.equal(call.parent, fixture.parent);
});

test("an orphaned question is listed and closes without a parent binding; others are refused", async t => {
  const fixture = await helperLoops(t);
  const orphans = await fixture.client.orphanQuestions();
  assert.deepEqual(orphans.map(entry => [entry.workAgentId, entry.loopId, entry.mainAgentId, entry.reason]), [["work-two", "loop-orphan", "main-gone", "orphan_parent_missing"]]);
  await assert.rejects(fixture.client.closeOrphanQuestion("work-one", "loop-failed"), /no longer waiting/);
  const closed = await fixture.client.closeOrphanQuestion("work-two", "loop-orphan");
  assert.equal(closed.status, "cancelled");
  const [call] = await fixture.recorded();
  assert.equal(call.argv[0], "close");
  assert.equal(option(call.argv, "--authorization-reference"), "project:orphan:loop-orphan");
  assert.equal(call.parent, null);
});

test("a project snapshot without the needed parts is rebuilt; a plugin that cannot add them is named, not hidden", async t => {
  const { ScreenClient } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
  const root = await mkdtemp(join(tmpdir(), "af-helper-hp-screen-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const header = { kind: "project", schemaVersion: 1, revision: 1, generatedAt: "2026-12-04T00:00:00Z", freshUntil: "2999-01-01T00:00:00Z", pluginVersion: "1.0.32", projectId: "project-test" };
  const workflow = { workAgentId: "work-one", loopId: "loop-one", workflowId: "flow", status: "active" };
  const write = document => writeFile(join(root, "project.json"), JSON.stringify(document));
  let clock = Date.parse("2026-12-04T00:00:00Z");
  const runs = [];
  let publish = async () => {};
  const screen = new ScreenClient({ root: async () => root, async run(args) { runs.push(args); await publish(); return { exitCode: 0, stdout: "{}", stderr: "" }; } }, () => clock);
  // An older plugin's fresh snapshot without parents: the current plugin rebuilds it with `--force`.
  await write({ ...header, workflows: [workflow] });
  publish = () => write({ ...header, pluginVersion: "1.0.33", features: ["orphanQuestions", "taskRestart", "workflowParent"], workflows: [{ ...workflow, parent: null }] });
  assert.equal((await screen.workflows()).length, 1);
  assert.deepEqual(runs, [["refresh", "--project-only", "--force"]]);
  assert.equal(screen.mismatch(), undefined);
  // The extension's own plugin is the older one: the list stays, the mismatch is named and asked again only after 30 s.
  runs.length = 0;
  await write({ ...header, workflows: [workflow] });
  publish = () => write({ ...header, workflows: [workflow] });
  assert.equal((await screen.workflows()).length, 1);
  assert.deepEqual(screen.mismatch(), { kind: "project", pluginVersion: "1.0.32", missing: ["workflowParent"] });
  await screen.workflows();
  assert.equal(runs.length, 1, "no refresh per read while the same plugin is known to lack the part");
  clock += 30_001;
  await screen.workflows();
  assert.equal(runs.length, 2);
});
