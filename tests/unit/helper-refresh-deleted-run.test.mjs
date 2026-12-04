/**
 * Defect #6 (single chat package B): on 2026-12-02 the helper list of an October session failed as a whole because one
 * of its Main runs (run-…-779b7f51) had been deleted: `advanceWorkflows` stat'ed that run's state file, threw ENOENT,
 * and the host showed the raw path and sent no helper list. Since unit 30 the plugin's project snapshot names a loop's
 * parent only when the parent run's state file exists (`screen/project.py` `loop_parent`); the client observes only
 * the loops with a parent. This pins that path: the loop of the deleted run is skipped, the rest are listed.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";
import { pluginVerdictScreen } from "../support/plugin-worker-verdict.mjs";

const home = await mkdtemp(join(tmpdir(), "af-helper-refresh-home-"));
process.env.AGENT_FACTORY_HOME = home;
test.after(() => rm(home, { recursive: true, force: true }));

test("defect #6: a deleted Main run skips only its own loop; the other helpers are still listed", async t => {
  const { AgentFactoryClient } = await importTypeScript("src/infrastructure/agent-factory/runtime/client/agent-client.ts");
  const root = await mkdtemp(join(tmpdir(), "af-helper-refresh-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const agents = join(home, "projects", "project-" + createHash("sha256").update(root).digest("hex").slice(0, 32), "agents");
  const parent = join(agents, "main-owner", "runs", "run-kept", "state.json");
  const deleted = join(agents, "main-owner", "runs", "run-20261015T151834606284Z-779b7f51", "state.json");
  await mkdir(dirname(parent), { recursive: true });
  await writeFile(parent, JSON.stringify({ executionPolicy: { schemaVersion: 1, approvalPolicy: "never" } }));
  for (const [loopId, parentStatePath] of [["loop-kept", parent], ["loop-orphan", deleted]]) {
    await mkdir(join(agents, "work-one", "loops", loopId), { recursive: true });
    await writeFile(join(agents, "work-one", "loops", loopId, "state.json"),
      JSON.stringify({ workflow: { id: loopId }, status: "completed", parentStatePath }));
  }
  const observed = join(root, "observed.txt");
  await writeFile(join(root, "loop.py"), `import json, pathlib, sys\nloop = sys.argv[sys.argv.index('--loop-id') + 1]\n` +
    `pathlib.Path(${JSON.stringify(observed)}).open('a').write(loop + '\\n')\n` +
    `print(json.dumps({'kind':'work-verification-loop','loopId':loop,'status':'completed'}))\n`);
  const client = new AgentFactoryClient(join(root, "exec.py"), root);
  client.location = async () => ({ home, projectId: "project-test", agentsRoot: agents });
  client.screen = pluginVerdictScreen(agents, join(root, "screen"));
  const flows = await client.advanceWorkflows("main-owner", [{ agentId: "work-one", role: "work", status: "completed", runId: "run-one" }], false);
  assert.deepEqual(flows.map(flow => flow.loopId), ["loop-kept"], "the helper list is sent; only the deleted run's loop is left out");
  assert.deepEqual((await readFile(observed, "utf8")).trim().split("\n"), ["loop-kept"], "the deleted run is never read");
});
