// Mechanical check of the extension's module boundaries (docs/skills/design-workspace-architecture, "의존 규칙").
//
//   node scripts/check-boundaries.mjs            fail on any violation that is not in the recorded baseline
//   node scripts/check-boundaries.mjs --update   only remove fixed entries and lower ceilings; never adds a violation
//   node scripts/check-boundaries.mjs --init     record today's violations as the baseline (refactoring phase 1 only)
//
// The baseline is a ratchet: a violation that is not recorded fails, a recorded one that no longer exists also fails
// until --update removes it, and a recorded oversized file may shrink but never grow.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = join(root, "scripts", "check-boundaries.baseline.json");
/** Lines above which a source file has more than one feature in it; existing larger files are recorded ceilings. */
export const SIZE_LIMIT = 800;
/** Run and loop statuses whose sets must come from one vocabulary, not be listed again where they are judged. */
const STATUSES = ["completed", "failed", "cancelled", "needs-human-decision", "runtime-error"];
/** The vocabulary's homes: the host module and the webview script loaded from it (target of migration unit E0). */
const STATUS_HOMES = new Set(["src/common/run-status.ts", "static/js/rules/run-status.js"]);

const posix = path => path.split(sep).join("/");
function walk(directory, suffixes, skip = () => false) {
  const out = [];
  if (!existsSync(directory)) return out;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (skip(posix(relative(root, path)))) continue;
    if (entry.isDirectory()) out.push(...walk(path, suffixes, skip));
    else if (suffixes.some(suffix => entry.name.endsWith(suffix))) out.push(path);
  }
  return out.sort();
}

/** The architectural zone of one source file. */
export function zoneOf(file) {
  const parts = file.split("/");
  if (file === "src/extension.ts") return "entry";
  if (parts[0] !== "src") return "outside";
  if (parts[1] === "modules") return `module:${parts[2]}`;
  return { core: "core", common: "common", protocol: "protocol", infrastructure: "infrastructure", webview: "webview" }[parts[1]] ?? "outside";
}

/**
 * Whether `from` may import `to` (both repository-relative). Features meet only at their public entry
 * (src/modules/<feature>/index.ts); `vscode` stays in adapters, the composition root and the entry point.
 */
export function allowed(from, to) {
  const source = zoneOf(from), target = to === "vscode" ? "vscode" : zoneOf(to);
  if (target === "vscode") return ["infrastructure", "core", "entry"].includes(source);
  if (to.startsWith("static/js/")) return source === "common" || source.startsWith("module:");
  if (source === target) return true;
  const publicEntry = target.startsWith("module:") && /^src\/modules\/[^/]+\/index\.ts$/.test(to);
  switch (source) {
    case "entry": return target === "core" || target === "common";
    case "core": return target !== "entry";
    case "common": return false;
    case "protocol": return target === "common";
    case "webview": return target === "common";
    case "infrastructure": return target === "common" || target === "protocol" || publicEntry;
    default:
      if (source.startsWith("module:")) return target === "common" || target === "protocol" || publicEntry;
      return true;
  }
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s+)?["']([^"']+)["']|(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;
function resolveImport(file, specifier) {
  if (specifier === "vscode") return "vscode";
  if (!specifier.startsWith(".")) return undefined;
  const base = resolve(root, dirname(file), specifier);
  for (const candidate of [base, `${base}.ts`, join(base, "index.ts")]) {
    if (existsSync(candidate) && !candidate.endsWith(sep) && /\.(ts|js)$/.test(candidate)) return posix(relative(root, candidate));
  }
  return undefined;
}

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

/** Every finding of the current tree, as stable strings, plus file sizes above the limit. */
export function inspect() {
  const imports = [], cycles = [], statusSets = [], crossScripts = [], sizes = {};
  const sources = walk(join(root, "src"), [".ts"]).map(path => posix(relative(root, path)));
  const graph = new Map();
  for (const file of sources) {
    const text = stripComments(readFileSync(join(root, file), "utf8"));
    const targets = new Set();
    for (const match of text.matchAll(IMPORT)) {
      const target = resolveImport(file, match[1] ?? match[2]);
      if (!target) continue;
      targets.add(target);
      if (!allowed(file, target)) imports.push(`${file} -> ${target}`);
    }
    graph.set(file, [...targets].filter(target => target.startsWith("src/")));
  }
  cycles.push(...findCycles(graph));
  const scripts = walk(join(root, "static", "js"), [".js"], path => path.startsWith("static/js/vendor"))
    .map(path => posix(relative(root, path)));
  for (const file of [...sources, ...scripts]) {
    const raw = readFileSync(join(root, file), "utf8");
    const lines = raw.split("\n").length - (raw.endsWith("\n") ? 1 : 0);
    // localization.js is the message catalogue (data), not code with features.
    if (lines > SIZE_LIMIT && file !== "static/js/localization.js") sizes[file] = lines;
    if (!STATUS_HOMES.has(file)) {
      const text = stripComments(raw);
      let count = 0;
      for (const match of text.matchAll(/[[{(]([^[\]{}()]{0,400})[\]})]/g)) {
        const listed = STATUSES.filter(status => new RegExp(`["']${status}["']`).test(match[1]));
        if (listed.length >= 2 && /^\s*["']/.test(match[1])) count++;
      }
      if (count) statusSets.push(`${file} x${count}`);
    }
  }
  // A webview feature script reaches another feature only through what chat.js hands it (its host object).
  for (const file of scripts.filter(path => path.startsWith("static/js/chat/"))) {
    const text = stripComments(readFileSync(join(root, file), "utf8"));
    const own = new Set([...text.matchAll(/AgentFactoryChat\.([A-Za-z]+)\s*=(?!=)/g)].map(match => match[1]));
    for (const name of new Set([...text.matchAll(/AgentFactoryChat\.([A-Za-z]+)/g)].map(match => match[1]))) {
      if (!own.has(name)) crossScripts.push(`${file} -> AgentFactoryChat.${name}`);
    }
  }
  return { imports: imports.sort(), cycles: cycles.sort(), statusSets: statusSets.sort(), crossScripts: crossScripts.sort(), sizes };
}

function findCycles(graph) {
  let index = 0;
  const stack = [], onStack = new Set(), indexes = new Map(), low = new Map(), found = [];
  const visit = node => {
    indexes.set(node, index); low.set(node, index); index++; stack.push(node); onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!indexes.has(next)) { visit(next); low.set(node, Math.min(low.get(node), low.get(next))); }
      else if (onStack.has(next)) low.set(node, Math.min(low.get(node), indexes.get(next)));
    }
    if (low.get(node) === indexes.get(node)) {
      const component = [];
      let member;
      do { member = stack.pop(); onStack.delete(member); component.push(member); } while (member !== node);
      if (component.length > 1) found.push(component.sort().join(" <-> "));
    }
  };
  for (const node of graph.keys()) if (!indexes.has(node)) visit(node);
  return found;
}

const LISTS = ["imports", "cycles", "statusSets", "crossScripts"];
export function compare(current, baseline) {
  const errors = [], notes = [];
  for (const key of LISTS) {
    const recorded = new Set(baseline[key] ?? []);
    for (const item of current[key]) if (!recorded.has(item)) errors.push(`new ${key} violation: ${item}`);
    const present = new Set(current[key]);
    for (const item of recorded) if (!present.has(item)) errors.push(`fixed ${key} entry still recorded (run --update): ${item}`);
  }
  for (const [file, lines] of Object.entries(current.sizes)) {
    const ceiling = baseline.sizes?.[file];
    if (ceiling === undefined) errors.push(`new oversized file: ${file} has ${lines} lines (limit ${SIZE_LIMIT})`);
    else if (lines > ceiling) errors.push(`oversized file grew: ${file} has ${lines} lines (recorded ceiling ${ceiling})`);
    else if (lines < ceiling) notes.push(`${file} shrank to ${lines} lines (ceiling ${ceiling}; --update lowers it)`);
  }
  for (const file of Object.keys(baseline.sizes ?? {})) {
    if (!(file in current.sizes)) errors.push(`file is within the limit or gone; remove its ceiling (run --update): ${file}`);
  }
  return { errors, notes };
}

function write(value) {
  writeFileSync(baselinePath, JSON.stringify({ ...value,
    note: "Recorded debt of refactoring phase 1 (2026-12-01). Entries may only be removed; see docs/skills/design-workspace-architecture." },
  null, 1) + "\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const current = inspect();
  if (process.argv.includes("--init")) {
    write(current);
    console.log(`recorded ${LISTS.map(key => `${current[key].length} ${key}`).join(", ")}, ${Object.keys(current.sizes).length} size ceilings`);
  } else {
    const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
    if (process.argv.includes("--update")) {
      const keep = Object.fromEntries(LISTS.map(key => [key, (baseline[key] ?? []).filter(item => current[key].includes(item))]));
      const sizes = Object.fromEntries(Object.entries(baseline.sizes ?? {}).filter(([file]) => file in current.sizes)
        .map(([file, ceiling]) => [file, Math.min(ceiling, current.sizes[file])]));
      write({ ...keep, sizes });
    }
    const { errors, notes } = compare(current, process.argv.includes("--update") ? JSON.parse(readFileSync(baselinePath, "utf8")) : baseline);
    for (const note of notes) console.log(`note: ${note}`);
    for (const error of errors) console.error(`boundary: ${error}`);
    const recorded = LISTS.map(key => `${(baseline[key] ?? []).length} ${key}`).join(", ");
    console.log(errors.length ? `${errors.length} boundary violations` : `boundaries ok (recorded debt: ${recorded}, ${Object.keys(baseline.sizes ?? {}).length} size ceilings)`);
    process.exitCode = errors.length ? 1 : 0;
  }
}
