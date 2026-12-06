/**
 * Observed 2026-12-05 (Main session main-c2146e4d…): each Human message of the single chat ran twice. Message
 * `74f492b3` ran at 15:23:08 (run …152308…) and again at 15:30:13 (run …153013…), the moment the next message
 * `37d67d99` arrived; that one ran again when `7b1af38f` arrived, and so on (`ebee9e9c`, `d480d263`, `1df3d85e`,
 * `eba45c7b`, `1a963047`). The ledger gave the first batch the identity `dispatch-queue-5e4b…` (diagnostics
 * `batch.dispatch`), but `exec.py send` ran with `--dispatch-id dispatch-3e09bece-…`: the composer outbox, which wraps the
 * session's runtime, replaced the batch's identity with its own. No run carried the batch's identity, so the ledger kept
 * the row `dispatching` and offered it again at the next take. These checks run the session controller on the real
 * plugin ledger (`conductor_queue.py`) through the composer outbox, as the panel host does, with run records that carry
 * the dispatch id each send was given, as `exec.py send` writes them.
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
const { ChatOutbox } = await importTypeScript("src/modules/chat-queue/outbox.ts");
const AGENT = "main-c2146e4d-a0a5-4826-a988-8ef551436df0";

function pluginProject(t) {
  const base = mkdtempSync(join(tmpdir(), "af-queue-outbox-"));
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
  /** The run record `exec.py send` leaves: its run id and the dispatch id it was sent with, here already ended. */
  const recordRun = (runId, dispatchId) => {
    const directory = join(agentsRoot, AGENT, "runs", runId);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "state.json"), JSON.stringify({ agentId: AGENT, runId, status: "completed", dispatchId,
      startedAt: "2026-12-05T15:30:13Z", finishedAt: "2026-12-05T15:30:24Z", updatedAt: "2026-12-05T15:30:24Z" }));
  };
  return { queueCommand, recordRun };
}

function memoryStorage() {
  const values = new Map();
  return { get(key, fallback) { return structuredClone(values.get(key) ?? fallback); },
    async update(key, value) { values.set(key, structuredClone(value)); } };
}

/** The panel's session: the runtime wrapped by the composer outbox, as `sessions.ts` builds it. */
function panelSession(t) {
  const { queueCommand, recordRun } = pluginProject(t);
  const sends = [];
  const runtime = {
    queueCommand,
    async activeRun() {},
    async updates() { return { cursor: 0, updates: [] }; },
    async status() { return { status: "completed" }; },
    async result() { return { status: "completed", text: "" }; },
    async send(agentId, text, execution) {
      const runId = `run-20261205T1530${String(sends.length).padStart(2, "0")}000000Z-0000000${sends.length}`;
      sends.push({ text: text.split("\n")[0], dispatchId: execution.composerDispatchId });
      recordRun(runId, execution.composerDispatchId);
      return { agentId, runId };
    }
  };
  const outbox = new ChatOutbox(memoryStorage(), "project/panel");
  const events = { onBound() {}, onRunningChanged() {}, onAssistantText() {}, onProgress() {}, onActivity() {}, onUsage() {}, onError() {} };
  const controller = new ChatSessionController(outbox.wrap(runtime), events, AGENT, { pollIntervalMs: 0 });
  t.after(() => controller.dispose());
  /** The host's `chat.send`: the input reaches the outbox first, then the session. */
  const say = async (id, text) => {
    const execution = { taskMode: "direct", messageId: id };
    await outbox.enqueue({ type: "chat.send", id, text, attachments: [], execution }, "bypass", false);
    await controller.send(text, [], execution);
    const started = Date.now();
    while (controller.running && Date.now() - started < 20_000) await new Promise(done => setTimeout(done, 10));
  };
  return { queueCommand, controller, sends, say };
}

test("a Human message the outbox holds runs once, under the ledger's batch identity, on the real ledger", async t => {
  const { queueCommand, controller, sends, say } = panelSession(t);
  await say("74f492b3", "first message");
  assert.equal(sends.length, 1);
  assert.match(sends[0].dispatchId, /^dispatch-queue-/, "the run carries the ledger batch's identity");
  const view = JSON.parse((await queueCommand(["queue", "--agent", AGENT])).stdout);
  assert.deepEqual(view.items, [], "the ledger saw the run take the batch; nothing waits");

  // The next trigger (a report's collect) finds nothing to send again.
  assert.equal(await controller.collectLedger(), "empty");
  assert.deepEqual(sends.map(send => send.text), ["first message"]);
});

test("the next Human message does not run the previous one again, on the real ledger", async t => {
  const { queueCommand, sends, say } = panelSession(t);
  await say("74f492b3", "first message");
  await say("37d67d99", "second message");
  // Whatever the ledger still offers (its retry wait is 2 s after the second offer) leaves within this time.
  const waiting = async () => JSON.parse((await queueCommand(["queue", "--agent", AGENT])).stdout).items.length;
  const started = Date.now();
  while (await waiting() && Date.now() - started < 10_000) await new Promise(done => setTimeout(done, 200));
  await new Promise(done => setTimeout(done, 300));
  assert.deepEqual(sends.map(send => send.text), ["first message", "second message"], "each message runs exactly once");
  assert.notEqual(sends[0].dispatchId, sends[1].dispatchId);
  const view = JSON.parse((await queueCommand(["queue", "--agent", AGENT])).stdout);
  assert.deepEqual(view.items, []);
});
