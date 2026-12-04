/**
 * The plugin's run-log reads (unit 30 마무리 lane 1, plugin `runtime/screen/run_logs.py`) as the `screen.py log-*`
 * port of the run-log screens (`runtime/runs/logs.ts`), over a test's own agents directory: the plugin's functions read
 * that directory as the project's run records. Its derived cache has no runtime to live in and is not written.
 */
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RUNTIME = join(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), "plugin/runtime");
const SCRIPT = `
import json, sys
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from screen import run_logs, store
from storage.files import emit
agents, args = Path(sys.argv[2]), sys.argv[3:]
location = store.Location(agents.parent, agents.parent / "runtime", agents, "project-test", agents.parent / "home")
option = lambda name: next((value.split("=", 1)[1] for value in args if value.startswith(name + "=")), None)
try:
    if args[0] == "log-catalog":
        emit(run_logs.logs_catalog(location, analysis="--analysis" in args))
    elif args[0] == "log-requests":
        emit(run_logs.requests(location, option("--reference")))
    else:
        runs = [tuple(value.split("=", 1)[1].split("/", 1)) for value in args if value.startswith("--run=")]
        selection = run_logs.Selection(search=option("--search"), event=option("--event"),
                                       errors_only="--errors-only" in args, low_level="--low-level" in args)
        emit(run_logs.logs_records(location, runs, selection))
except (run_logs.Unsafe, ValueError) as error:
    emit({"schemaVersion": 1, "kind": "error", "error": {"code": "invalid_arguments", "message": str(error)}})
    sys.exit(2)
`;

/** A `RunLogPorts` whose `screen.py` reads the runs under `agentsRoot`. */
export function pluginRunLogPorts(agentsRoot) {
  return {
    run: args => new Promise((done, fail) => {
      const child = spawn("python3", ["-c", SCRIPT, RUNTIME, agentsRoot, ...args], { stdio: ["ignore", "pipe", "pipe"] });
      const out = [], err = [];
      child.stdout.on("data", chunk => out.push(chunk));
      child.stderr.on("data", chunk => err.push(chunk));
      child.on("error", fail);
      child.on("close", exitCode => done({ exitCode, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }));
    })
  };
}
