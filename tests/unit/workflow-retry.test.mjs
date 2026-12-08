// Single chat 2026-12-08 (사용자님's answer "1" to the retry question): a failed helper whose task Main gave to another
// helper (`loop.py start --retry-of`) reaches the chat with the plugin's link, `retriedBy`, from the project snapshot.
// Starting the second loop changes nothing in the failed loop's own record, so the host must not keep its earlier,
// unlinked snapshot of it.
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";
import { pluginVerdictScreen } from "../support/plugin-worker-verdict.mjs";

const runtimeTestHome = await mkdtemp(join(tmpdir(), "af-extension-home-"));
process.env.AGENT_FACTORY_HOME = runtimeTestHome;
test.after(() => rm(runtimeTestHome, { recursive: true, force: true }));
const agentsRoot = root => join(runtimeTestHome, "projects", "project-" + createHash("sha256").update(root).digest("hex").slice(0, 32), "agents");

// A loop.py that answers `status` and `status-many` with each named loop's identity.
const LOOP = `import json, sys
a = sys.argv
if "status-many" in a:
    named = [a[i + 1].split("/") for i, x in enumerate(a) if x == "--loop"]
    print(json.dumps({"kind": "loop-status-batch", "schemaVersion": 1, "loops": [{"workAgentId": w, "loopId": l,
        "status": {"kind": "work-verification-loop", "loopId": l, "workAgentId": w, "status": "runtime-error"}} for w, l in named]}))
else:
    print(json.dumps({"kind": "work-verification-loop", "loopId": a[a.index("--loop-id") + 1], "status": "runtime-error"}))
`;

test("a failed loop shows the loops that took it over, also when its own record did not change", async t => {
  const { AgentFactoryClient } = await importTypeScript("src/infrastructure/agent-factory/runtime/client/agent-client.ts");
  const root = await mkdtemp(join(tmpdir(), "af-loop-retry-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = agentsRoot(root), parent = join(directory, "main-owner", "runs", "run-parent", "state.json");
  await mkdir(dirname(parent), { recursive: true });
  await writeFile(parent, JSON.stringify({ executionPolicy: { schemaVersion: 1 } }));
  const write = async (agent, loop, state) => {
    await mkdir(join(directory, agent, "loops", loop), { recursive: true });
    await writeFile(join(directory, agent, "loops", loop, "state.json"), JSON.stringify({ parentStatePath: parent, updatedAt: "2026-12-08T14:05:00Z", ...state }));
  };
  await write("work-one", "loop-one", { workflow: { id: "one" }, status: "runtime-error", stateRevision: 3 });
  await writeFile(join(root, "loop.py"), LOOP);
  const client = new AgentFactoryClient(join(root, "exec.py"), root);
  client.location = async () => ({ home: runtimeTestHome, projectId: "project-test", agentsRoot: directory });
  client.screen = pluginVerdictScreen(directory, join(root, "screen"));
  const children = [{ agentId: "work-one", role: "work" }, { agentId: "work-two", role: "work" }];
  const refresh = async () => Object.fromEntries((await client.refreshWorkflows("main-owner", children, false)).map(flow => [flow.loopId, flow]));

  const before = await refresh();
  assert.equal(before["loop-one"].retriedBy, undefined, "nothing is linked without a recorded retry");
  // A loop with the same title but no recorded link is not a retry.
  await write("work-two", "loop-same", { workflow: { id: "one" }, status: "completed" });
  assert.equal((await refresh())["loop-one"].retriedBy, undefined);
  await write("work-two", "loop-two", { workflow: { id: "two" }, status: "active", retryOf: { workAgentId: "work-one", loopId: "loop-one" } });
  const after = await refresh();
  assert.deepEqual(after["loop-one"].retriedBy, [{ workAgentId: "work-two", loopId: "loop-two" }]);
  assert.equal(after["loop-two"].retriedBy, undefined);
});
