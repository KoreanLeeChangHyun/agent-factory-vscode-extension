/**
 * Observed 2026-12-05 (Main session main-c2146e4d…, helpers explore-chat-render-code/web): a helper's loop ended at
 * 15:50:55, `background.py reports` put its report on the session's ledger at 15:51:02, but the report turn started only
 * at 15:54:05 (and the next helper's, queued 15:54:02, at 15:56:50). The collect the report triggered was given an older
 * Human input waiting in the same ledger, answered "taken", and the host stopped waiting; after that input's run ended
 * nothing took the report until another outside trigger. These checks run the session controller on the real plugin
 * ledger (`conductor_queue.py`) with run records that carry each batch's dispatch id, as `exec.py send` writes them.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { importTypeScript } from "../support/import-typescript.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PLUGIN = join(ROOT, "plugin/scripts");
const { ChatSessionController } = await importTypeScript("src/modules/chat/session-controller.ts");
const AGENT = "main-c2146e4d-a0a5-4826-a988-8ef551436df0";
const REPORT = "dispatch-report-3610214ad42d10b1472ed9af577d54c3-1";

function pluginProject(t) {
  const base = mkdtempSync(join(tmpdir(), "af-report-wake-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AGENT_FACTORY_"))), AGENT_FACTORY_HOME: join(base, "home") };
  const project = join(base, "project");
  mkdirSync(project);
  const init = spawnSync("python3", [join(PLUGIN, "exec.py"), "init", "--project-root", project], { env, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  const projects = join(base, "home", "projects");
  const agentsRoot = join(projects, readdirSync(projects)[0], "agents");
  const queueCommand = args => new Promise((done, fail) => {
    const child = spawn("python3", [join(PLUGIN, "conductor_queue.py"), ...args, "--project-root", project], { env });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", exitCode => done({ exitCode, stdout, stderr }));
  });
  /** The run record `exec.py send` leaves: its run id and the batch's dispatch id, here already ended. */
  const recordRun = (runId, dispatchId) => {
    const directory = join(agentsRoot, AGENT, "runs", runId);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "state.json"), JSON.stringify({ agentId: AGENT, runId, status: "completed", dispatchId,
      startedAt: "2026-12-05T15:51:06Z", finishedAt: "2026-12-05T15:51:15Z", updatedAt: "2026-12-05T15:51:15Z" }));
  };
  return { queueCommand, recordRun };
}

async function enqueue(queueCommand, input) {
  const result = await queueCommand(["enqueue", "--agent", AGENT, "--input-json", JSON.stringify(input)]);
  assert.equal(result.exitCode, 0, result.stderr);
}

test("a report queued behind an older input starts right after that input's run ended, on the real ledger", async t => {
  const { queueCommand, recordRun } = pluginProject(t);
  const sends = [];
  const runtime = {
    queueCommand,
    async activeRun() {},
    async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: "completed" }; },
    async result() { return { status: "completed", text: "" }; },
    async send(agentId, text, execution) {
      const runId = `run-20261205T15510${sends.length + 5}000000Z-0000000${sends.length}`;
      sends.push({ text: text.split("\n")[0], dispatchId: execution.composerDispatchId, at: Date.now() });
      recordRun(runId, execution.composerDispatchId);
      return { agentId, runId };
    }
  };
  const events = { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError() {} };
  const controller = new ChatSessionController(runtime, events, AGENT, { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  // The Human input another delivery left waiting (row 47 of the observed ledger), then the helper's report (row 49).
  await enqueue(queueCommand, { dispatchId: "dispatch-input-ebee9e9c", messageId: "ebee9e9c", text: "older input", attachments: [],
    execution: { taskMode: "direct", messageId: "ebee9e9c" } });
  await enqueue(queueCommand, { dispatchId: REPORT, text: "[Engine workflow result — not a new Human request]\n{}", attachments: [],
    execution: { taskMode: "direct", deliveryId: REPORT } });

  const started = Date.now();
  assert.equal(await controller.collectLedger(), "taken", "the take gives the older input first, alone");
  while (controller.running && Date.now() - started < 20_000) await new Promise(done => setTimeout(done, 10));

  assert.deepEqual(sends.map(send => send.text), ["older input", "[Engine workflow result — not a new Human request]"],
    "the report leaves from the same collect, with no other trigger");
  assert.notEqual(sends[0].dispatchId, sends[1].dispatchId, "each batch has its own identity");
  assert.ok(sends[1].at - started < 10_000, `the report starts within seconds (${sends[1].at - started} ms), not minutes`);
  const view = JSON.parse((await queueCommand(["queue", "--agent", AGENT])).stdout);
  assert.deepEqual(view.items, [], "nothing waits in the ledger afterwards");
});

test("a batch whose run is not recorded yet is not sent again by the follow-up take", async t => {
  const { queueCommand } = pluginProject(t);
  const sends = [];
  const runtime = {
    queueCommand,
    async activeRun() {},
    async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: "completed" }; },
    async result() { return { status: "completed", text: "" }; },
    // No run record: the ledger still sees the batch dispatching when its run ended.
    async send(agentId, text) { sends.push(text.split("\n")[0]); return { agentId, runId: "run-unrecorded" }; }
  };
  const events = { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError() {} };
  const controller = new ChatSessionController(runtime, events, AGENT, { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  await enqueue(queueCommand, { dispatchId: REPORT, text: "[report]", attachments: [], execution: { taskMode: "direct", deliveryId: REPORT } });
  assert.equal(await controller.collectLedger(), "taken");
  const started = Date.now();
  while (controller.running && Date.now() - started < 20_000) await new Promise(done => setTimeout(done, 10));
  assert.deepEqual(sends, ["[report]"], "sent once; the ledger's retry wait decides any later offer");
});
