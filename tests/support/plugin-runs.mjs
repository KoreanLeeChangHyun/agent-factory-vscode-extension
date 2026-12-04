/**
 * The plugin's run projections (`screen.py runs` and `find-runs`, unit 30 마무리 lane 2) for a client whose exec script
 * is not `tests/fixtures/fake-exec.py`: its `screen.py` calls for them run `tests/fixtures/screen.py`, the real plugin
 * code over the client's own runtime; every other plugin script call stays the client's.
 */
import { spawn } from "node:child_process";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE = fileURLToPath(new URL("../fixtures/screen.py", import.meta.url));

/** Runs the fixture `screen.py` with these arguments (the client's own runtime binding appended, as it does). */
export function runPluginRuns(args) {
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AGENT_FACTORY_")));
  return new Promise((done, fail) => {
    const child = spawn("python3", [FIXTURE, ...args], { stdio: ["ignore", "pipe", "pipe"], env: environment });
    const out = [], err = [];
    child.stdout.on("data", chunk => out.push(chunk));
    child.stderr.on("data", chunk => err.push(chunk));
    child.on("error", fail);
    child.on("close", exitCode => done({ exitCode, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }));
  });
}

/** Routes the client's `screen.py runs|find-runs` calls to the plugin's projections over its own runtime. */
export function usePluginRuns(client) {
  const original = client.pluginProcess.bind(client);
  client.pluginProcess = async (script, args) => {
    if (script !== "screen.py" || !["runs", "find-runs"].includes(args[0])) return original(script, args);
    const { home, projectId, agentsRoot } = await client.location();
    return runPluginRuns([...args, "--project-root", client.projectRoot, "--runtime-home", home, "--project-id", projectId,
      ...(agentsRoot ? ["--agents-root", agentsRoot] : [])]);
  };
  // `pluginCommand` (find-runs) names the binding itself and runs through `scriptProcess`.
  const script = client.scriptProcess.bind(client);
  client.scriptProcess = async (name, args, environment) => {
    if (name !== "screen.py" || !["runs", "find-runs"].includes(args[0])) return script(name, args, environment);
    const { agentsRoot } = await client.location();
    return runPluginRuns([...args, ...(agentsRoot ? ["--agents-root", agentsRoot] : [])]);
  };
  return client;
}

/** The runtime location of a test's own agents directory (`<home>/projects/<project>/agents`). */
export function locationOf(agentsRoot) {
  const runtime = dirname(agentsRoot);
  return { home: dirname(dirname(runtime)), projectId: basename(runtime), agentsRoot };
}
