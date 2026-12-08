// Code checker with a baseline ratchet (part of `npm run check`).
//
//   node scripts/check-quality.mjs            fail when a file has more findings of a rule than recorded
//   node scripts/check-quality.mjs --update   only lower or remove recorded counts after fixes; never adds one
//   node scripts/check-quality.mjs --init     record a missing baseline once
//
// Tools (counts per file and rule in scripts/check-quality.baseline.json, see finding-ratchet.mjs):
// - eslint: SonarJS recommended rules and function complexity above 25 (eslint.quality.config.mjs) over src and static/js.
// - jscpd: exact clones of 15 or more lines in src and static/js (one entry per clone, recorded on its first file).
// - knip: unused files, dependencies, unlisted or unresolved imports and binaries. Unused exports and types are left
//   out: the unit tests import source files by path strings (tests/support/import-typescript.mjs) that knip cannot see.
// Import cycles are already held at zero by check-boundaries.mjs, so madge (`npm run analyze:cycles`) is not repeated.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { capture, runRatchet } from "./finding-ratchet.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const posix = path => path.split(sep).join("/");
const bin = name => join(root, "node_modules", ".bin", name);
const CLONE_PATHS = ["src", "static/js"];
const KNIP_TYPES = ["files", "dependencies", "devDependencies", "optionalPeerDependencies", "unlisted", "binaries", "unresolved"];

async function eslint() {
  const { ESLint } = await import("eslint");
  const linter = new ESLint({ cwd: root, overrideConfigFile: join(root, "eslint.quality.config.mjs"), cache: true,
    cacheLocation: join(tmpdir(), "agent-factory-eslint-quality.cache"), cacheStrategy: "content" });
  const results = await linter.lintFiles(["src", "static/js"]);
  return { findings: results.flatMap(result => result.messages.map(message => ({ location: posix(relative(root, result.filePath)),
    rule: message.ruleId ?? "parse-error", line: message.line, message: message.message }))) };
}

async function jscpd() {
  const findings = [];
  for (const path of CLONE_PATHS) {
    const output = mkdtempSync(join(tmpdir(), "agent-factory-jscpd-"));
    try {
      const run = await capture(bin("jscpd"), ["--silent", "--min-lines", "15", "--ignore", "**/vendor/**,**/*.json", "--reporters", "json",
        "--output", output, path], { cwd: root });
      if (run.missing) return { unavailable: "jscpd is not installed (npm install)" };
      const report = JSON.parse(readFileSync(join(output, "jscpd-report.json"), "utf8"));
      for (const clone of report.duplicates ?? []) {
        const first = `${path}/${clone.firstFile.name}`, second = `${path}/${clone.secondFile.name}`;
        findings.push({ location: first, rule: "clone", line: clone.firstFile.start,
          message: `${clone.lines} lines also in ${second}:${clone.secondFile.start}` });
      }
    } finally { rmSync(output, { recursive: true, force: true }); }
  }
  return { findings };
}

async function knip() {
  const run = await capture(bin("knip"), ["--no-progress", "--reporter", "json", "--include", KNIP_TYPES.join(",")], { cwd: root });
  if (run.missing) return { unavailable: "knip is not installed (npm install)" };
  if (!run.stdout.trim()) throw new Error(`knip exited ${run.status}: ${run.stderr.trim().split("\n").slice(-3).join(" ")}`);
  const findings = [];
  for (const issue of JSON.parse(run.stdout).issues ?? []) {
    for (const type of KNIP_TYPES) {
      const entries = Array.isArray(issue[type]) ? issue[type] : Object.values(issue[type] ?? {});
      for (const entry of entries) findings.push({ location: issue.file, rule: type, line: entry.line, message: entry.name });
    }
  }
  return { findings };
}

process.exit(await runRatchet({
  title: "quality",
  baselinePath: join(root, "scripts", "check-quality.baseline.json"),
  note: "Code checker findings per file and rule (2026-12-08). Counts may only fall: npm run check:quality -- --update. See docs/skills/rule-extension-development.",
  tools: { eslint, jscpd, knip },
}));
