/**
 * The plugin's owner set (unit P13 `runtime/conductor/owners/__init__.py`, K16, K18) as the `messages.py` owner commands
 * for host tests (unit E9): `owners`, `owner-add`, `owner-close`, `owner-open`, `owner-label`, `owner-limit` and `numbers`
 * run the plugin's own functions over a private temporary record. Every session counts as started unless the test lists
 * the started ones; `demote(agentIds)` records demoted conductor chats as the plugin's designation does. With `shared` (a
 * `pluginDesignationCommand(...).root`) both helpers use one runtime record, so the designation's demotions apply.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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
from conductor import owners
from storage import paths as runtime_paths
from storage.errors import ContractError
started = given.get("started")
owners.messages.agent_exists = lambda _root, agent: started is None or agent in started
project = Path(given["project"])
project.mkdir(exist_ok=True)
binding = runtime_paths.resolve(project.resolve(), create=True)
root, agents, args = Path(binding["runtimeRoot"]), Path(binding["agentsRoot"]), given["args"]
option = lambda name: args[args.index(name) + 1] if name in args else None
try:
    if given.get("demoted") is not None:
        (root / "conductor.json").write_text(json.dumps({"schemaVersion": 1, "enabled": True, "chatId": "kept", "agentId": given.get("kept"),
            "demoted": [{"chatId": agent, "agentId": agent, "at": "2026-12-03T00:00:00Z"} for agent in given["demoted"]]}))
        out = {"demoted": given["demoted"]}
    elif args[0] == "owners":
        out = owners.view_of(root, agents)
    elif args[0] == "owner-add":
        out = owners.add(root, option("--room"), option("--agent"))
    elif args[0] in ("owner-close", "owner-open"):
        out = owners.set_closed(root, option("--room"), option("--agent"), args[0] == "owner-close")
    elif args[0] == "owner-label":
        out = owners.set_label(root, agents, option("--room"), option("--agent"), option("--label"))
    elif args[0] == "owner-limit":
        out = owners.set_limit(root, int(option("--count")))
    elif args[0] == "numbers":
        given_numbers = args[args.index("--set") + 1:]
        out = {"room": option("--room"), "numbers": owners.set_numbers(root, option("--room"), dict(item.split("=", 1) for item in given_numbers))}
    else:
        raise ContractError("unknown_command", args[0])
    print(json.dumps({"kind": "team-messages-result", "command": args[0] if args else "demote", **out}))
except ContractError as error:
    print(json.dumps({"kind": "error", "error": {"code": error.code, "message": error.message}}))
    sys.exit(2)
`;

/**
 * `command(args)` answers like `AgentFactoryClient.ownerSetCommand` (the parsed document, or an error with the plugin's
 * code); `calls` records each command's arguments; `started` (optional) lists the sessions that have runs.
 */
export function pluginOwnerCommands({ started, shared } = {}) {
  const root = shared ?? mkdtempSync(join(tmpdir(), "af-owners-test-"));
  const calls = [];
  const run = (args, extra = {}) => {
    const result = spawnSync(process.env.AF_TEST_PYTHON || "python3", ["-c", SCRIPT, RUNTIME],
      { input: JSON.stringify({ home: join(root, "home"), project: join(root, "project"), args, ...(started ? { started: [...started] } : {}), ...extra }), encoding: "utf8" });
    let document;
    try { document = JSON.parse(result.stdout); } catch { document = undefined; }
    if (result.status !== 0 || !document || document.kind === "error") {
      throw Object.assign(new Error(document?.error?.message ?? (result.stderr || result.stdout)), { code: document?.error?.code ?? "" });
    }
    return document;
  };
  return {
    calls,
    command: async args => { calls.push([...args]); return run(args); },
    /** The plugin's view now (`messages.py owners`). */
    view: () => run(["owners"]).owners,
    /** Records the conductor chats the designation demoted (their primary sessions), `kept` being the current one. */
    demote: (agentIds, kept) => run(["owners"], { demoted: [...agentIds], kept }),
    dispose() { if (!shared) rmSync(root, { recursive: true, force: true }); }
  };
}
