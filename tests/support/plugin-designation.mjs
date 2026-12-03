/**
 * The plugin's conductor designation (unit P14 `runtime/conductor/routing/designation.py`, K15) as a `conductor_queue.py`
 * command for host tests (unit E8): `designation`, `conductor-on`, `conductor-off` and `conductor-recover` run the
 * plugin's own functions over a private temporary record, with the runtime sessions the test lists.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RUNTIME = join(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), "plugin/runtime");
const SCRIPT = `
import json, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import os
from pathlib import Path
given = json.loads(sys.stdin.read())
os.environ["AGENT_FACTORY_HOME"] = given["home"]
from conductor.routing import designation
from storage import paths as runtime_paths
from storage.errors import ContractError
sessions = set(given["sessions"])
designation.messages.agent_exists = lambda _root, agent: agent in sessions
project = Path(given["project"])
project.mkdir(exist_ok=True)
binding = runtime_paths.resolve(project.resolve(), create=True)
root, agents, args = Path(binding["runtimeRoot"]), Path(binding["agentsRoot"]), given["args"]
option = lambda name: args[args.index(name) + 1] if name in args else None
flows = json.loads(Path(option("--flows-file")).read_text()) if "--flows-file" in args else []
try:
    if args[0] == "designation":
        out = {"conductor": designation.view(root, agents)}
    elif args[0] == "conductor-on":
        out = designation.turn_on(root, agents, chat_id=option("--chat-id"), agent_id=option("--agent"), flows=flows)
    elif args[0] == "conductor-off":
        out = {"conductor": designation.turn_off(root)}
    else:
        out = designation.recover(root, agents, flows)
    print(json.dumps({"kind": "conductor-designation", **out, "recordPath": str(root / designation.FILE)}))
except ContractError as error:
    print(json.dumps({"kind": "error", "error": {"code": error.code, "message": error.message}}))
    sys.exit(2)
`;

/**
 * A `queueCommand` that answers the designation commands. `sessions()` lists the agent IDs the runtime holds; `calls`
 * records each command's arguments; `record()` is the plugin's `conductor.json`; `dispose()` removes the record.
 */
export function pluginDesignationCommand(sessions) {
  const root = mkdtempSync(join(tmpdir(), "af-designation-test-"));
  const calls = [];
  let recordPath;
  const command = async args => {
    calls.push([...args]);
    const result = spawnSync(process.env.AF_TEST_PYTHON || "python3", ["-c", SCRIPT, RUNTIME],
      { input: JSON.stringify({ home: join(root, "home"), project: join(root, "project"), args, sessions: sessions() }), encoding: "utf8" });
    try { recordPath = JSON.parse(result.stdout).recordPath ?? recordPath; } catch { /* a refusal has no record path */ }
    return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  return {
    command, calls,
    /** The private temporary folder; `pluginOwnerCommands({ shared })` uses the same runtime record. */
    root,
    record() { try { return JSON.parse(readFileSync(recordPath, "utf8")); } catch { return undefined; } },
    dispose() { rmSync(root, { recursive: true, force: true }); }
  };
}
