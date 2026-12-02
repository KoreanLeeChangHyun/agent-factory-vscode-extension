/**
 * The plugin's automatic provider switch (unit P11, `runtime/execution/providers/policy.py`) for host tests (unit E5):
 * the switch state `settings.py show` reports for given account windows and observed models, computed by the plugin's
 * own rule and tables, so host tests check the extension's lookups against the plugin's answers.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RUNTIME = join(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), "plugin/runtime");
const SCRIPT = `
import json, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from adapters import catalog
from execution.providers import policy
given = json.loads(sys.stdin.read())
result = {"state": policy.state(given["accounts"], given["available"], catalog=catalog, now_ms=given["now"]),
          "roleFallback": dict(catalog.ROLE_FALLBACK),
          "fallbackCandidates": {role: list(items) for role, items in catalog.FALLBACK_CANDIDATES.items()}}
if given.get("models") is not None:
    switched, switches = policy.switch_role_models(given["models"], set(result["state"]["exhaustedProviders"]), given["available"], catalog=catalog)
    result["switched"] = {"models": switched, "switches": switches}
print(json.dumps(result))
`;

/** Account windows marking each provider used up now (100% of the 5-hour window, resetting in an hour). */
export function usedUp(providers, now = Date.now()) {
  return Object.fromEntries(providers.map(provider => [provider, { fiveHourUsedPercent: 100, fiveHourResetsAt: Math.floor(now / 1000) + 3600, reportedAt: now }]));
}

/** The plugin's switch state (and, given role models, its own switch of them) for these inputs. */
export function pluginSwitch({ accounts = {}, available = [], now = Date.now(), models } = {}) {
  const output = spawnSync("python3", ["-c", SCRIPT, RUNTIME], { input: JSON.stringify({ accounts, available, now, models: models ?? null }), encoding: "utf8" });
  if (output.status !== 0) throw new Error(output.stderr || "plugin switch policy failed");
  return JSON.parse(output.stdout);
}
