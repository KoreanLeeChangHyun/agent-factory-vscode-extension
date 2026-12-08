/**
 * Unit E11: the host tests' queue ledger stand-in (tests/support/queue-ledger.mjs) gives the same batches and withdrawal
 * verdicts as the plugin ledger (conductor_queue.py, unit P10) for the same inputs, and the extension's ledger client
 * reads the plugin's answers (`pluginLedger`).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { importTypeScript } from "../support/import-typescript.mjs";
import { memoryLedger } from "../support/queue-ledger.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PLUGIN = join(ROOT, "plugin/scripts");
const { pluginLedger, LedgerRefusal } = await importTypeScript("src/modules/chat-queue/index.ts");

function pluginProject(t) {
  const base = mkdtempSync(join(tmpdir(), "af-ledger-parity-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AGENT_FACTORY_"))), AGENT_FACTORY_HOME: join(base, "home") };
  const project = join(base, "project");
  mkdirSync(project);
  const init = spawnSync("python3", [join(PLUGIN, "exec.py"), "init", "--project-root", project], { env, encoding: "utf8" });
  assert.equal(init.status, 0, init.stderr);
  const command = args => new Promise((done, fail) => {
    const child = spawn("python3", [join(PLUGIN, "conductor_queue.py"), ...args, "--project-root", project], { env });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", fail);
    child.on("close", exitCode => done({ exitCode, stdout, stderr }));
  });
  return pluginLedger(command);
}

const INPUTS = [
  { text: "a", execution: { taskMode: "direct" } },
  { text: "b", execution: {} },
  { text: "c", execution: { model: "gpt-x", reasoningEffort: "high" } },
  { text: "d", execution: { reasoningEffort: "high", model: "gpt-x" } },
  { text: "e", execution: { model: "gpt-x", reasoningEffort: "high", fast: true } },
  { text: "f", execution: { taskMode: "work", agentPermissions: { work: "bypass", main: "ask" } } },
  { text: "g", execution: { taskMode: "work", agentPermissions: { main: "ask", work: "bypass" } } },
  { text: "h", execution: { intentAnswer: { agentId: "main-p", runId: "run-q" } } },
  { text: "i", execution: { goalMode: true, goalObjective: "one" } },
  { text: "j", execution: { goalMode: true, goalObjective: "two" } },
  { text: "k", execution: { inspectionOnly: true } },
  { text: "l", execution: { documentContext: { path: "docs/x.md" } } },
  { text: "m", execution: { documentContext: { path: "docs/x.md" } } },
  { text: "n", execution: { businessMode: "maestro" } },
  { text: "o", execution: {} }
];

async function batches(ledger, agentId) {
  for (const [index, input] of INPUTS.entries()) {
    await ledger.enqueue(agentId, { dispatchId: `dispatch-input-${index}`, messageId: `m-${index}`, text: input.text, attachments: [], execution: input.execution });
  }
  const verdicts = [];
  for (const id of ["dispatch-input-1", "dispatch-input-14"]) {
    try { verdicts.push((await ledger.withdraw(agentId, id)).status); } catch (error) { verdicts.push(error.code); }
  }
  const groups = [];
  for (;;) {
    const batch = await ledger.take(agentId);
    if (!batch.items.length) { groups.push(`hold:${batch.hold ?? "none"}`); break; }
    groups.push(batch.items.map(item => item.text).join(""));
    try { await ledger.withdraw(agentId, batch.items[0].id); verdicts.push("withdrawn"); } catch (error) { verdicts.push(error.code); }
    await ledger.startFailed(agentId, batch.dispatchId, "parity_check", "next batch");
  }
  return { groups, verdicts };
}

test("the stand-in ledger and the plugin ledger give the same batches and withdrawal verdicts", async t => {
  const plugin = await batches(pluginProject(t), "main-parity");
  const memory = await batches(memoryLedger(), "main-parity");
  assert.deepEqual(memory, plugin);
  assert.deepEqual(plugin.groups, ["a", "cd", "e", "fg", "h", "i", "j", "k", "lm", "n", "hold:none"]);
});

test("the plugin ledger client reads refusals by code and failed batches with their error", async t => {
  const ledger = pluginProject(t);
  const queued = await ledger.enqueue("main-client", { dispatchId: "dispatch-input-one", messageId: "one", text: "one", attachments: [], execution: {} });
  assert.equal(queued.status, "queued");
  const batch = await ledger.take("main-client");
  assert.match(batch.dispatchId, /^dispatch-queue-/);
  assert.deepEqual(batch.items.map(item => item.messageId), ["one"]);
  await assert.rejects(ledger.withdraw("main-client", "one"), error => error instanceof LedgerRefusal && error.code === "queue_item_dispatching");
  await ledger.startFailed("main-client", batch.dispatchId, "provider_move_failed", "the provider move failed");
  const again = await ledger.take("main-client");
  assert.deepEqual(again.items, []);
  assert.equal((await ledger.withdraw("main-client", "one")).status, "withdrawn", "a failed input is dismissed by withdrawing it");
  await assert.rejects(ledger.enqueue("main-client", { dispatchId: "bad id", text: "x", attachments: [], execution: {} }),
    error => error instanceof LedgerRefusal && error.code === "invalid_dispatch_id");
});

test("enqueue-take records this window's inputs and takes the batch in one call; a report the plugin queued leaves alone first", async t => {
  // Unit E7 (plugin unit 30): one plugin process instead of `enqueue` per input and a `take`.
  const ledger = pluginProject(t);
  await ledger.enqueue("main-take", { dispatchId: "dispatch-report-abc-1", text: "[report]", attachments: [], execution: { taskMode: "direct", deliveryId: "dispatch-report-abc-1" } });
  const inputs = ["one", "two"].map(text => ({ dispatchId: `dispatch-input-${text}`, messageId: text, text, attachments: [], execution: {} }));
  const report = await ledger.enqueueTake("main-take", inputs);
  assert.deepEqual(report.items.map(item => item.text), ["[report]"], "a delivery leaves alone, before the inputs recorded after it");
  assert.equal(report.items[0].execution.deliveryId, "dispatch-report-abc-1");
  await ledger.startFailed("main-take", report.dispatchId, "parity_check", "next batch");
  const human = await ledger.enqueueTake("main-take", inputs);
  assert.deepEqual(human.items.map(item => item.messageId), ["one", "two"], "inputs already recorded are recorded once");
  assert.match(human.dispatchId, /^dispatch-queue-/);
});

// "Send now" (2026-12-08 interview answer 3): a promoted input leaves first, the latest promotion first; one a batch took
// is refused by code.
async function promoted(ledger, agentId) {
  for (const text of ["p", "q", "r", "s"]) {
    await ledger.enqueue(agentId, { dispatchId: `dispatch-input-${text}`, messageId: `m-${text}`, text, attachments: [],
      execution: text === "q" ? { model: "other" } : {} });
  }
  await ledger.promote(agentId, "m-r");
  await ledger.promote(agentId, "dispatch-input-q");
  const groups = [], verdicts = [];
  for (;;) {
    const batch = await ledger.take(agentId);
    if (!batch.items.length) break;
    groups.push(batch.items.map(item => item.text).join(""));
    try { await ledger.promote(agentId, batch.items[0].id); verdicts.push("promoted"); } catch (error) { verdicts.push(error.code); }
    await ledger.startFailed(agentId, batch.dispatchId, "parity_check", "next batch");
  }
  return { groups, verdicts };
}

test("the stand-in ledger and the plugin ledger promote a waiting input the same way", async t => {
  const plugin = await promoted(pluginProject(t), "main-promote");
  assert.deepEqual(await promoted(memoryLedger(), "main-promote"), plugin);
  assert.deepEqual(plugin, { groups: ["q", "rps"], verdicts: ["queue_item_dispatching", "queue_item_dispatching"] });
});
