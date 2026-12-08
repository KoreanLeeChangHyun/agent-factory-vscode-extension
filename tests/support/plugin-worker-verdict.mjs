/**
 * The plugin's worker command verdicts (`tasks/loop/commands.worker_command`, `task_actions`; unit E8) as screen ports
 * for host tests: `screen.py refresh --agent X --force` writes the agent snapshot's `actions.workerCommand` and the
 * project snapshot's `workflows[].actions` from the loop states under `agentsRoot`, with the plugin's own functions.
 * Every refresh (also `--project-only`, unit 30) writes the project snapshot's workflows (`screen.project.workflow`) and
 * the task list (`screen.tasks.build`) the same way. Both are written past their `freshUntil`, so the client asks again
 * at every read and sees the records the test changed meanwhile. Both name this plugin's contract parts (`features`) and
 * the project snapshot its orphaned questions (helper-ux HP L2, L4).
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { importTypeScript } from "./import-typescript.mjs";

const { ScreenClient } = await importTypeScript("src/infrastructure/agent-factory/screen/screen-client.ts");
const RUNTIME = join(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), "plugin/runtime");
const SCRIPT = `
import json, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from pathlib import Path
from types import SimpleNamespace
from tasks.loop import commands
from screen import project, tasks
from storage.files import safe_read_json
given = json.loads(sys.stdin.read())
agents, screen = Path(given["agents"]), Path(given["screen"])
by_worker, workflows = {}, []
for path in sorted(agents.glob("*/loops/*/state.json")):
    try:
        loop = {**safe_read_json(path), "loopId": path.parent.name}  # As project.build: no linked path component.
    except Exception:
        continue
    by_worker.setdefault(path.parents[2].name, []).append((path, loop))
parents = {}
for worker, loops in by_worker.items():
    states = [loop for _path, loop in loops]
    for path, loop in loops:
        workflows.append({**project.workflow(path, loop, parents), "actions": commands.task_actions(loop, states)})
project.link_retries(workflows)  # Each failed workflow's \`retriedBy\` (single chat 2026-12-08 retry).
header = {"schemaVersion": 1, "revision": 1, "generatedAt": "2026-12-03T00:00:00Z", "freshUntil": None, "pluginVersion": None, "projectId": "project-test"}
shared = {**header, "freshUntil": "2000-01-01T00:00:00Z"}
screen.mkdir(parents=True, exist_ok=True)
agent = given["agent"]
if agent:
    (screen / "agents").mkdir(parents=True, exist_ok=True)
    states = [loop for _path, loop in by_worker.get(agent, [])]
    actions = {"workerCommand": commands.worker_command(states)} if states else {}
    (screen / "agents" / (agent + ".json")).write_text(json.dumps({**header, "kind": "agent", "agentId": agent, "actions": actions}))
from contracts.screen import FEATURES  # The contract parts this plugin names (helper-ux HP L2).
(screen / "project.json").write_text(json.dumps({**shared, "kind": "project", "features": list(FEATURES["project"]), "conductors": [], "workflows": workflows,
                                                 "orphanQuestions": project.orphan_questions([loop for loops in by_worker.values() for loop in loops], workflows)}))
body, _active = tasks.build(SimpleNamespace(agents_root=agents))
(screen / "tasks.json").write_text(json.dumps({**shared, "kind": "tasks", "features": list(FEATURES["tasks"]), **body}))
print(json.dumps({"schemaVersion": 1, "kind": "screen-refresh", "written": [], "checkedAgents": 1}))
`;

/** A ScreenClient over snapshots the plugin's own functions write for the loops and runs under `agentsRoot`. */
export function pluginVerdictScreen(agentsRoot, screenRoot) {
  return new ScreenClient({
    root: async () => screenRoot,
    async run(args) {
      const agent = args.includes("--agent") ? args[args.indexOf("--agent") + 1] : null;
      const result = spawnSync(process.env.AF_TEST_PYTHON || "python3", ["-c", SCRIPT, RUNTIME],
        { input: JSON.stringify({ agents: agentsRoot, screen: screenRoot, agent }), encoding: "utf8" });
      return { exitCode: result.status, stdout: result.stdout, stderr: result.stderr };
    }
  });
}
