#!/usr/bin/env node
// The development host's end-to-end scenarios moved to the workspace integration tests: tests/system/debug-scenario.mjs
// (decision 2026-11-12: repository tests stay here, cross-component tests live at the workspace root). This forwarder
// keeps the old command working for sessions that still call it; it runs the moved script with the same arguments.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const target = fileURLToPath(new URL("../../tests/system/debug-scenario.mjs", import.meta.url));
if (!existsSync(target)) {
  console.error(`Moved to <workspace>/tests/system/debug-scenario.mjs, which is not present beside this checkout (${target}).`);
  process.exit(1);
}
console.error("note: moved to tests/system/debug-scenario.mjs in the workspace root; forwarding.");
const result = spawnSync(process.execPath, [target, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(result.status ?? 1);
