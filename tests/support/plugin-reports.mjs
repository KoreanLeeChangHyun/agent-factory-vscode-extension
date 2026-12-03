/**
 * What the plugin decides for the chat's helpers (unit P12), for host tests (unit E7), built by the plugin's own functions:
 * the report texts it puts on a session's ledger (`runtime/conductor/reports.py`: the workflow result report and the
 * background continuation, so the tests check that the chat still shows them as internal notifications) and the helper
 * numbers it publishes (`runtime/tasks/helpers.py`).
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RUNTIME = join(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), "plugin/runtime");
const SCRIPT = `
import json, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from conductor import reports
from tasks import helpers
given = json.loads(sys.stdin.read())
if given["kind"] == "numbers":
    print(json.dumps(helpers.numbers(given["calls"])))
elif given["kind"] == "workflow":
    print(json.dumps(reports.workflow_message(given["loop"], given["session"], given["parentRunId"])))
else:
    print(json.dumps(reports.child_message(given["state"])))
`;

function plugin(given) {
  const result = spawnSync(process.env.AF_TEST_PYTHON || "python3", ["-c", SCRIPT, RUNTIME], { input: JSON.stringify(given), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`plugin reports failed: ${result.stderr}`);
  return JSON.parse(result.stdout);
}

/** The plugin's workflow result report for a loop record (`loopId`, `status`, `workflow`, `decisions`, …). */
export function workflowReport(loop, session = "main-one", parentRunId = "run-parent") {
  return plugin({ kind: "workflow", loop: { statePath: `/runtime/agents/${loop.workAgentId ?? "work-one"}/loops/${loop.loopId}/state.json`, ...loop }, session, parentRunId });
}

/** The plugin's background continuation for a settled child run state (`agentId`, `runId`, `status`, …). */
export function childReport(state) {
  return plugin({ kind: "child", state });
}

/** The plugin's helper numbers (owner → helper → number) for helper calls `{ owner, helper, at?, rank? }`. */
export function pluginHelperNumbers(calls) {
  return plugin({ kind: "numbers", calls });
}
