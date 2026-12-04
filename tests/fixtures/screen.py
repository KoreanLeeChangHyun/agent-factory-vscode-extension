#!/usr/bin/env python3
"""The plugin's `screen.py runs` and `find-runs` beside fixtures/fake-exec.py (unit 30 마무리 lane 2).

The runtime client reads run state, sessions, requests and reports only through these plugin projections. Tests that lay
out a runtime by hand under the fake runtime home keep their scenario: this script runs the real plugin's
`runtime/screen/runs.py` over the runtime its arguments name, as the plugin's own `screen.py` does over a registered
one. Every other `screen.py` command stays absent from the fixture, as before, so the client's snapshot fallbacks hold.
Tests that write their own exec script elsewhere run this file through `tests/support/plugin-runs.mjs`.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
PLUGIN = Path(__file__).resolve().parents[3] / "plugin"
ARGS = sys.argv[1:]
if not ARGS or ARGS[0] not in {"runs", "find-runs"}:
    sys.stderr.write(f"python3: can't open file '{Path(__file__)}': screen.py {ARGS[:1]} is not part of the test fixture\n")
    sys.exit(2)


def values(flag: str) -> list[str]:
    return [ARGS[index + 1] for index, value in enumerate(ARGS[:-1]) if value == flag]


def value(flag: str) -> str | None:
    found = values(flag)
    return found[-1] if found else None


sys.path.insert(0, str(PLUGIN / "runtime"))
from screen import runs, store  # noqa: E402
from storage import paths  # noqa: E402
from storage.files import emit  # noqa: E402

home, project_id = Path(value("--runtime-home") or ""), value("--project-id") or ""
# `--agents-root` (tests/support/plugin-runs.mjs): a client whose test pins its own runtime location.
agents = Path(value("--agents-root") or home / "projects" / project_id / "agents")
runtime = agents.parent
for directory, _, _ in os.walk(runtime):
    os.chmod(directory, 0o700)  # The plugin writes only under private runtime directories; tests make theirs with mkdir.
location = store.Location(Path(value("--project-root") or ".").resolve(), runtime, agents, project_id, home)
# Tests lay out a runtime by hand (fake-exec.py names its project); pin it as a plugin command pins its binding.
paths._BINDINGS["test"] = {"runtimeRoot": str(runtime)}
store.locate = lambda _root: location
if ARGS[0] == "runs":
    emit(runs.runs(location.project_root, runs_asked=values("--run"), latest=values("--latest"), sessions=values("--session"),
                   loop_states=values("--loop-state"), with_card="--card" in ARGS, request="--request" in ARGS,
                   result="--result" in ARGS, with_files="--files" in ARGS, loop="--loop" in ARGS))
else:
    emit(runs.find_runs(location.project_root, agents=values("--agent"), messages=values("--message"),
                        report_parents=values("--report-parent")))
