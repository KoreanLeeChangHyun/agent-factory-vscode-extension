// Baseline ratchet shared by the code checker (check-quality.mjs) and the security checker (check-security.mjs).
//
// A tool reports findings as { location, rule, line, message }: the location is a repository file (or a package for
// dependency audits) and the rule the tool's rule or advisory id. The baseline records, per tool, how many findings each
// location has per rule. A count above the recorded one fails; a count below it is a note until `--update` lowers it.
// `--update` only lowers or removes entries and `--init` records a missing baseline once, so a new finding is never
// accepted silently: fix it, or edit the baseline by hand in the same commit and say why in the commit message.
//
// A tool that cannot run here (not installed, offline) is skipped with a warning; in CI (`CI=true`) or with
// `AF_CHECK_REQUIRED=1` it fails instead.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { MOVES } from "./check-boundaries.mjs";

export const required = () => process.env.CI === "true" || process.env.AF_CHECK_REQUIRED === "1";

/** Counts per location and rule: { [location]: { [rule]: count } }. */
export function countFindings(findings) {
  const counts = {};
  for (const { location, rule } of findings) {
    counts[location] ??= {};
    counts[location][rule] = (counts[location][rule] ?? 0) + 1;
  }
  return counts;
}

/** Recorded locations follow a moved file (`MOVES` in check-boundaries.mjs): a move neither adds nor fixes a finding. */
export function followMoves(section = {}, moves = MOVES) {
  const moved = {};
  for (const [location, rules] of Object.entries(section)) {
    const target = moves[location] ?? location;
    moved[target] ??= {};
    for (const [rule, count] of Object.entries(rules)) moved[target][rule] = (moved[target][rule] ?? 0) + count;
  }
  return moved;
}

/** Errors for counts above the record, notes for counts below it. */
export function compareCounts(tool, current, recorded) {
  const errors = [], notes = [];
  const keys = new Set([...Object.keys(current), ...Object.keys(recorded)]);
  for (const location of [...keys].sort()) {
    const now = current[location] ?? {}, then = recorded[location] ?? {};
    for (const rule of [...new Set([...Object.keys(now), ...Object.keys(then)])].sort()) {
      const count = now[rule] ?? 0, ceiling = then[rule] ?? 0;
      if (count > ceiling) errors.push({ tool, location, rule, count, ceiling });
      else if (count < ceiling) notes.push(`${tool} ${location} ${rule}: ${count} (recorded ${ceiling}; --update lowers it)`);
    }
  }
  return { errors, notes };
}

/** The record lowered to today's counts; nothing is ever added. */
export function lowered(current, recorded) {
  const out = {};
  for (const [location, rules] of Object.entries(recorded)) {
    for (const [rule, ceiling] of Object.entries(rules)) {
      const count = Math.min(ceiling, current[location]?.[rule] ?? 0);
      if (count > 0) (out[location] ??= {})[rule] = count;
    }
  }
  return out;
}

export function total(section = {}) {
  return Object.values(section).reduce((sum, rules) => sum + Object.values(rules).reduce((a, b) => a + b, 0), 0);
}

export function totalsByRule(section = {}) {
  const totals = {};
  for (const rules of Object.values(section)) for (const [rule, count] of Object.entries(rules)) totals[rule] = (totals[rule] ?? 0) + count;
  return Object.fromEntries(Object.entries(totals).sort(([, a], [, b]) => b - a));
}

const sortedSection = section => Object.fromEntries(Object.keys(section).sort().map(location =>
  [location, Object.fromEntries(Object.keys(section[location]).sort().map(rule => [rule, section[location][rule]]))]));

/** One line per location keeps the file short and its diffs readable. */
export function serialize(baseline, tools) {
  const lines = ["{", ` "note": ${JSON.stringify(baseline.note)},`];
  tools.forEach((tool, toolIndex) => {
    const section = sortedSection(baseline[tool] ?? {});
    const entries = Object.entries(section);
    lines.push(` ${JSON.stringify(tool)}: {`);
    entries.forEach(([location, rules], index) => lines.push(`  ${JSON.stringify(location)}: ${JSON.stringify(rules)}${index < entries.length - 1 ? "," : ""}`));
    lines.push(` }${toolIndex < tools.length - 1 ? "," : ""}`);
  });
  lines.push("}");
  return lines.join("\n") + "\n";
}

/**
 * Runs every tool, compares it with the baseline and handles --init/--update. `tools` maps a name to an async function
 * returning { findings } or { unavailable: reason }. Returns the process exit code.
 */
export async function runRatchet({ title, baselinePath, note, tools, argv = process.argv }) {
  const init = argv.includes("--init"), update = argv.includes("--update");
  const names = Object.keys(tools);
  const started = Date.now();
  const results = Object.fromEntries(await Promise.all(names.map(async name => {
    const begin = Date.now();
    try { return [name, { ...(await tools[name]()), seconds: (Date.now() - begin) / 1000 }]; }
    catch (error) { return [name, { failed: String(error?.message ?? error), seconds: (Date.now() - begin) / 1000 }]; }
  })));
  if (init && existsSync(baselinePath)) { console.error(`${title}: baseline exists; use --update (it only lowers entries)`); return 1; }
  const stored = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : { note };
  let failed = false;
  const next = { note: stored.note ?? note };
  for (const name of names) {
    const result = results[name];
    const recorded = followMoves(stored[name] ?? {});
    if (result.failed || result.unavailable) {
      next[name] = recorded;
      const reason = result.failed ?? result.unavailable;
      if (result.failed || required() || init) { console.error(`${title}: ${name} could not run: ${reason}`); failed = true; }
      else console.warn(`${title}: ${name} skipped here (${reason}); CI runs it`);
      continue;
    }
    const current = countFindings(result.findings);
    if (init) { next[name] = current; continue; }
    const base = update ? lowered(current, recorded) : recorded;
    next[name] = base;
    const { errors, notes } = compareCounts(name, current, base);
    for (const line of notes.slice(0, 20)) console.log(`note: ${line}`);
    if (notes.length > 20) console.log(`note: ${notes.length - 20} more lowered counts; run --update`);
    for (const error of errors) {
      console.error(`${title}: new ${name} finding: ${error.location} ${error.rule}: ${error.count} (recorded ${error.ceiling})`);
      const where = result.findings.filter(finding => finding.location === error.location && finding.rule === error.rule).slice(0, 10);
      for (const finding of where) console.error(`  ${finding.location}${finding.line ? `:${finding.line}` : ""} ${finding.message ?? ""}`.trimEnd());
    }
    if (errors.length) failed = true;
    console.log(`${title}: ${name} ${errors.length ? `${errors.length} new` : "ok"} (recorded ${total(base)}, now ${total(current)}, ${result.seconds.toFixed(1)}s)`);
  }
  if (init || update) {
    writeFileSync(baselinePath, serialize(next, names));
    console.log(`${title}: ${init ? "recorded" : "lowered"} baseline ${JSON.stringify(Object.fromEntries(names.map(name => [name, total(next[name])])))}`);
  }
  console.log(`${title}: ${failed ? "failed" : "passed"} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return failed ? 1 : 0;
}

/** Spawns a command and collects its output; resolves { status, stdout, stderr, missing }. */
export async function capture(command, args, options = {}) {
  const { spawn } = await import("node:child_process");
  return new Promise(resolve => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    const out = [], err = [];
    child.stdout.on("data", chunk => out.push(chunk));
    child.stderr.on("data", chunk => err.push(chunk));
    child.on("error", error => resolve({ status: null, stdout: "", stderr: String(error.message), missing: error.code === "ENOENT" }));
    child.on("close", status => resolve({ status, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), missing: false }));
  });
}
