// A run's `events` screen snapshot written by the real plugin (runtime/screen/events.py) from the run's own log, as the
// run worker does while the run writes it (refactoring unit E3). Tests that used to hand the extension a run's
// `events.jsonl` keep their scenario: they write the log, publish it with this, and the extension reads the snapshot.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNTIME = fileURLToPath(new URL('../../../plugin/runtime', import.meta.url));
const SCRIPT = `
import sys
from pathlib import Path
from screen import events, store
from storage import paths
import os
for directory, _, _ in os.walk(Path(sys.argv[1]).parents[2]):
    os.chmod(directory, 0o700)  # The plugin writes only under private runtime directories; tests make theirs with mkdir.
agents = Path(sys.argv[1]); runtime = agents.parent
# Tests lay out a runtime by hand (fixtures/fake-exec.py names its project); pin it as a plugin command pins its binding.
paths._BINDINGS["test"] = {"runtimeRoot": str(runtime)}
location = store.Location(Path(sys.argv[2]), runtime, agents, runtime.name, runtime.parent.parent)
for run in sys.argv[4:]:
    events.sync(location, sys.argv[3], run)
`;

/** The screen directory beside a runtime `agents` directory. */
export function screenRootOf(agentsRoot) {
  return join(dirname(agentsRoot), 'screen');
}

/** Appends the runs' new log lines to their events snapshots, as the plugin does. */
export function publishRunEvents(agentsRoot, projectRoot, agentId, ...runIds) {
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('AGENT_FACTORY_')));
  const done = spawnSync('python3', ['-c', SCRIPT, agentsRoot, projectRoot, agentId, ...runIds],
    { encoding: 'utf8', env: { ...environment, AGENT_FACTORY_HOME: dirname(dirname(dirname(agentsRoot))), PYTHONPATH: RUNTIME,
      PYTHONDONTWRITEBYTECODE: '1' } });
  if (done.status !== 0) throw new Error(`plugin events snapshot failed: ${done.stderr}`);
}

/** The first line of an events snapshot, for tests that write one by hand. */
export function eventsHeader(agentId, runId, extra = {}) {
  return { kind: 'events', schemaVersion: 1, revision: 0, generatedAt: '2026-12-01T09:00:00.000Z', freshUntil: null,
    pluginVersion: '1.0.32', projectId: 'project-0123456789abcdef0123456789abcdef', seq: 0, agentId, runId, ...extra };
}
