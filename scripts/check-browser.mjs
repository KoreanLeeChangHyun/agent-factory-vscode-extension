#!/usr/bin/env node
// Runs the browser fixture scenarios of tests/browser/chat-rendering.cjs in parallel and compares the outcome with a saved
// baseline, so a failure a change caused is told apart from one that already existed (rule-extension-development §13.4).
//
//   node scripts/check-browser.mjs [--only --a-only,--b-only] [--jobs 4] [--save-baseline] [--baseline <file>] [--strict]
//
// Without a baseline every failure counts. --save-baseline stores this run as the baseline. Exit code 1 when a scenario
// fails that passed in the baseline (or any fails without one). Evidence of new failures stays in the system temp
// directory and its path is printed; evidence of passing scenarios and of failures the baseline already had is removed.
// --strict fails on every failed scenario and retains its evidence, including failures already in the baseline.
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const runner = join(root, "tests", "browser", "chat-rendering.cjs");
const bridge = join(homedir(), ".vscode-server", "data", "User", "globalStorage", "agent-factory.agent-factory-main-chat", "debug-bridge");
const args = process.argv.slice(2);
const strict = args.includes("--strict");
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const jobs = Math.max(1, Number(option("--jobs") ?? 4));
const baselinePath = option("--baseline") ?? (existsSync(bridge) ? join(bridge, "browser-baseline.json") : join(tmpdir(), "agent-factory-browser-baseline.json"));

const listed = execFileSync(process.execPath, [runner, "--list"], { encoding: "utf8" }).split("\n").filter(line => /^--[\w-]+-only$/.test(line.trim())).map(line => line.trim());
const only = option("--only")?.split(",").map(flag => flag.trim()).filter(Boolean);
const unknown = (only ?? []).filter(flag => !listed.includes(flag));
if (unknown.length) { console.error(`Unknown scenarios: ${unknown.join(", ")}. Use node tests/browser/chat-rendering.cjs --list.`); process.exit(1); }
// --real-*-only render the Human's real records for a person or the AI to look at; they need input and are not checks.
const flags = only ?? listed.filter(flag => !flag.startsWith("--real-"));

function runOne(flag) {
  return new Promise(resolve => {
    void mkdtemp(join(tmpdir(), "af-browser-")).then(evidence => {
      const started = Date.now();
      const child = spawn(process.execPath, [runner, flag], { cwd: root, env: { ...process.env, AF_BROWSER_EVIDENCE_DIR: evidence }, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      child.stdout.on("data", chunk => { output += chunk; });
      child.stderr.on("data", chunk => { output += chunk; });
      const timer = setTimeout(() => child.kill("SIGKILL"), 300_000);
      child.on("close", async code => {
        clearTimeout(timer);
        const ok = code === 0;
        // The first line that states the failure ("locator.click: Timeout …", "AssertionError …"), not a stack or name line.
        const lines = output.split("\n").map(line => line.trim());
        const error = ok ? undefined : (lines.find(line => /^(\w+(\.\w+)*: |AssertionError|Error: )/.test(line) && !/^name: /.test(line)) ?? lines.find(line => /Error|assert/i.test(line)) ?? `exit ${code}`).slice(0, 240);
        if (ok) await rm(evidence, { recursive: true, force: true });
        resolve({ flag, ok, seconds: Math.round((Date.now() - started) / 1000), ...(ok ? {} : { error, evidence, output }) });
      });
    });
  });
}

const results = [];
let next = 0;
await Promise.all(Array.from({ length: Math.min(jobs, flags.length) }, async () => {
  while (next < flags.length) {
    const result = await runOne(flags[next++]);
    results.push(result);
    console.log(`${result.ok ? "pass" : "FAIL"} ${result.flag} (${result.seconds} s)${result.ok ? "" : ` — ${result.error}`}`);
  }
}));
results.sort((left, right) => left.flag.localeCompare(right.flag));

const source = (() => {
  try {
    return { head: execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      worktree: createHash("sha1").update(execFileSync("git", ["-C", root, "diff", "HEAD"], { maxBuffer: 1 << 28 })).digest("hex").slice(0, 12) };
  } catch { return undefined; }
})();
const run = { schemaVersion: 1, at: new Date().toISOString(), strict, source, results };
let baseline;
try { baseline = JSON.parse(readFileSync(baselinePath, "utf8")); } catch { baseline = undefined; }
const before = new Map((baseline?.results ?? []).map(result => [result.flag, result.ok]));
const failed = results.filter(result => !result.ok);
const regressions = baseline ? failed.filter(result => before.get(result.flag) === true) : failed;
const existing = baseline ? failed.filter(result => before.get(result.flag) === false) : [];
const unseen = baseline ? failed.filter(result => !before.has(result.flag)) : [];
const fixed = baseline ? results.filter(result => result.ok && before.get(result.flag) === false) : [];
// Evidence is kept for failures that need a look: new ones, or every failure when there is no baseline.
if (!strict) {
  for (const result of existing) { await rm(result.evidence, { recursive: true, force: true }); delete result.evidence; }
}
const runPath = join(tmpdir(), `af-browser-${run.at.replace(/[-:.]/g, "").slice(0, 15)}-${randomUUID()}.json`);
await writeFile(runPath, JSON.stringify(run, null, 1));
if (args.includes("--save-baseline")) await writeFile(baselinePath, JSON.stringify(run, null, 1));

console.log(`\n${results.length - failed.length}/${results.length} passed · results ${runPath}`);
if (baseline) {
  console.log(`baseline ${baselinePath} (${baseline.at}${baseline.source ? `, ${baseline.source.head.slice(0, 8)}+${baseline.source.worktree}` : ""})`);
  console.log(`new failures ${regressions.length}${regressions.length ? ": " + regressions.map(result => result.flag).join(" ") : ""}`);
  if (unseen.length) console.log(`failures of scenarios the baseline did not run ${unseen.length}: ${unseen.map(result => result.flag).join(" ")}`);
  console.log(`existing failures ${existing.length} · now passing ${fixed.length}${fixed.length ? ": " + fixed.map(result => result.flag).join(" ") : ""}`);
} else console.log(`no baseline at ${baselinePath}${args.includes("--save-baseline") ? " before this run; saved this run as the baseline" : "; --save-baseline stores one"}`);
process.exit((strict ? failed.length : regressions.length || unseen.length) ? 1 : 0);
