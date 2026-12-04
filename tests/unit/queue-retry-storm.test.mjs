/**
 * Defect #5 (single chat package B): on 2026-12-02 13:07–13:11Z a background report whose send the client refused
 * ("update the plugin and Codex to versions that support the selected task mode") was sent 344 times, 0.16 s apart
 * (diagnostics `batch.failed` ×345). With the plugin queue ledger (units E11, P10) the same refusal left the batch
 * `dispatching`, so every take offered it again. These checks run the session controller on the real plugin ledger
 * (`conductor_queue.py`): a refusal made before `exec.py` ran fails the batch once, and a send that keeps failing
 * without a recorded refusal is offered again only after the ledger's growing retry wait.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { importTypeScript } from "../support/import-typescript.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PLUGIN = join(ROOT, "plugin/scripts");
const { ChatSessionController } = await importTypeScript("src/modules/chat/session-controller.ts");
const { refusedBeforeSend } = await importTypeScript("src/common/types/agent-runtime.ts");
const AGENT = "main-56359a98-3db2-4f06-9130-3cc55ddd326a";
const REPORT = "dispatch-report-e3f9d35ec0c759abda5ecdd8c8e22697-1";
const REFUSAL = "Update the Agent Factory plugin and Codex to versions that support the selected task mode.";

function pluginQueue(t) {
  const base = mkdtempSync(join(tmpdir(), "af-queue-storm-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AGENT_FACTORY_"))), AGENT_FACTORY_HOME: join(base, "home") };
  const project = join(base, "project");
  mkdirSync(project);
  const init = spawnSync("python3", [join(PLUGIN, "exec.py"), "init", "--project-root", project], { env, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  return args => new Promise((done, fail) => {
    const child = spawn("python3", [join(PLUGIN, "conductor_queue.py"), ...args, "--project-root", project], { env });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", exitCode => done({ exitCode, stdout, stderr }));
  });
}

/** A session on the real ledger with the report queued; `refuse` is what each send throws. */
async function reportSession(t, refuse) {
  const queueCommand = pluginQueue(t);
  const calls = { sends: [], errors: [] };
  const runtime = {
    queueCommand,
    async activeRun() {},
    async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: "completed" }; },
    async result() { return { status: "completed", text: "" }; },
    async send(agentId, text) { calls.sends.push(text); throw refuse(); }
  };
  const events = { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {},
    onError(message) { calls.errors.push(message); } };
  const controller = new ChatSessionController(runtime, events, AGENT, { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  const enqueued = await queueCommand(["enqueue", "--agent", AGENT, "--input-json", JSON.stringify({ dispatchId: REPORT, text: "[report]",
    attachments: [], execution: { taskMode: "direct", deliveryId: REPORT } })]);
  assert.equal(enqueued.exitCode, 0, enqueued.stderr);
  const queue = async () => JSON.parse((await queueCommand(["queue", "--agent", AGENT])).stdout);
  const view = async () => (await queue()).items;
  return { runtime, controller, calls, view, queue };
}

/** The host asks again at each trigger (helper refresh, run end, background job): 20 asks in a row. */
async function hostTriggers(controller, count = 20) {
  const outcomes = [];
  for (let index = 0; index < count; index++) {
    outcomes.push(await controller.collectLedger());
    // The batch a take gave goes on after the take answered; the next trigger comes after it ended.
    while (controller.running) await new Promise(done => setTimeout(done, 5));
  }
  return outcomes;
}

test("defect #5: a report the client refused before exec.py ran fails once, is kept, and the next input goes", async t => {
  const { runtime, controller, calls, view } = await reportSession(t, () => refusedBeforeSend(REFUSAL));
  const outcomes = await hostTriggers(controller);
  assert.equal(calls.sends.length, 1, `one send, not one per trigger (outcomes ${[...new Set(outcomes)]})`);
  assert.deepEqual(calls.errors, [REFUSAL], "the cause and what to do are shown once");
  const [report] = await view();
  assert.deepEqual([report.status, report.error.code, report.actions.canWithdraw.allowed], ["failed", "runtime_unsupported", true],
    "the report stays listed as failed; the Human may dismiss it");
  const human = [];
  runtime.send = async (agentId, text) => { human.push(text); return { agentId, runId: "run-human" }; };
  await controller.send("next question", [], {});
  assert.deepEqual(human, ["next question"], "the waiting Human input is not blocked behind the failed report");
});

test("defect #5: a send that keeps failing without a recorded refusal waits longer each time", async t => {
  const { controller, calls, queue } = await reportSession(t, () => new Error("the runtime did not answer"));
  const started = Date.now();
  const outcomes = await hostTriggers(controller);
  // The plugin offers again at once, then after 2, 4, 8 and 16 s. Count the offers the schedule allows in the time the
  // 20 triggers took, so a slow, loaded machine (each trigger runs the plugin CLI) does not fail the bound.
  const elapsed = (Date.now() - started) / 1000;
  const allowed = 2 + [2, 6, 14, 30].filter(offset => offset <= elapsed).length;
  assert.ok(calls.sends.length <= allowed && calls.sends.length < 20,
    `offered by the backoff schedule, not once per trigger (sent ${calls.sends.length}, allowed ${allowed} in ${elapsed.toFixed(1)} s)`);
  assert.ok(outcomes.includes("held"), "the ledger holds it during its retry wait");
  const { hold, items: [report] } = await queue();
  assert.equal(report.status, "dispatching", "still the ledger's to offer again later");
  assert.equal(hold, "retry_wait", "the next offer is in the future");
});
