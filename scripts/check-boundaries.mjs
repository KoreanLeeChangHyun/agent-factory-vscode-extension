// Mechanical check of the extension's module boundaries (docs/skills/design-workspace-architecture, "의존 규칙").
//
//   node scripts/check-boundaries.mjs            fail on any violation that is not in the recorded baseline
//   node scripts/check-boundaries.mjs --update   only remove fixed entries, narrow shrunk cycles and lower ceilings; never adds a violation
//   node scripts/check-boundaries.mjs --init     record today's violations as the baseline (refactoring phase 1 only)
//
// The baseline is a ratchet: a violation that is not recorded fails, a recorded one that no longer exists also fails
// until --update removes it, and a recorded oversized file may shrink but never grow.
//
// The layout part enforces the directory hierarchy ("디렉터리 계층과 새 코드의 위치"): code files only under known roots
// and depths, no prefixed-sibling file groups, no crowded directories, and a public entry in every feature folder.
// Recorded prefix groups and crowded directories are ceilings like file sizes.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = join(root, "scripts", "check-boundaries.baseline.json");
/** Lines above which a source file has more than one feature in it; existing larger files are recorded ceilings. */
export const SIZE_LIMIT = 800;
/** Run and loop statuses whose sets must come from one vocabulary, not be listed again where they are judged. */
const STATUS_PATTERNS = ["completed", "failed", "cancelled", "needs-human-decision", "runtime-error"]
  .map(status => new RegExp(`["']${status}["']`));
/** The vocabulary's homes: the host module and the webview script loaded from it (target of migration unit E0). */
const STATUS_HOMES = new Set(["src/common/run-status.ts", "static/js/rules/run-status.js"]);
/** Code files one directory may hold (entry files excluded) before it must split into sub-feature folders. */
export const DIRECTORY_LIMIT = 12;
/** Sibling code files sharing a name prefix (`queue-a.ts`, `queue-b.ts`, `queue-c.ts`) that must become a folder. */
export const PREFIX_GROUP = 3;
const NAME = "[a-z0-9]+(?:-[a-z0-9]+)*";
/** Where code files may live: the target tree's roots, with folder names in kebab case and the allowed depth. */
const KNOWN_ROOTS = [
  /^src\/extension\.ts$/,
  new RegExp(`^src/(?:core|common|protocol)/(?:${NAME}/)?[^/]+$`),
  /^src\/webview\/[^/]+$/,
  new RegExp(`^src/modules/${NAME}/(?:${NAME}/)?[^/]+$`),
  new RegExp(`^src/infrastructure/${NAME}/(?:${NAME}/){0,2}[^/]+$`),
  new RegExp(`^static/js/(?:rules/|boot/|shared/(?:components/)?|(?:chat|control)/(?:${NAME}/)?|viewers/${NAME}/)?[^/]+$`),
  new RegExp(`^static/css/(?:base/(?:components/)?|(?:chat|control)/(?:${NAME}/)?|viewers/${NAME}/)?[^/]+$`),
  /^templates\/[^/]+$/,
  /^scripts\/[^/]+$/,
  /^tests\/(?:unit|browser|integration|benchmarks|support|fixtures)\/[^/]+$/,
];
const CODE = [".ts", ".js", ".mjs", ".cjs", ".css", ".html", ".py"];
/** Roots whose folders hold product code; prefix groups and crowding are judged here (tests and scripts stay flat). */
const PRODUCT_ROOTS = ["src", "static/js", "static/css"];
const ENTRY_FILES = new Set(["index.ts"]);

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

/**
 * Runtime record files the extension must not open (design-workspace-architecture, unit E3): a run's or agent's own
 * records and task loops. The screen shows the plugin's snapshots instead; only the snapshot reader names them.
 */
const RUNTIME_RECORD = /(?<![\w.-])(?:state\.json|events\.jsonl|session\.json|request\.md|result\.md)(?![\w-])|["'`]loops["'`/]|\/loops\//g;
const RECORD_READERS = new Set(["src/infrastructure/agent-factory/screen/screen-client.ts"]);

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

/** Every finding of the current tree, as stable strings, plus file sizes above the limit. */
export function inspect() {
  const imports = [], cycles = [], statusSets = [], crossScripts = [], sizes = {}, runtimeRecords = {};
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
    const records = RECORD_READERS.has(file) ? 0 : [...text.matchAll(RUNTIME_RECORD)].length;
    if (records) runtimeRecords[file] = records;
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
        if (!/^\s*["']/.test(match[1])) continue;
        if (STATUS_PATTERNS.filter(pattern => pattern.test(match[1])).length >= 2) count++;
      }
      if (count) statusSets.push(`${file} x${count}`);
    }
  }
  // A webview feature script reaches another feature only through what chat.js hands it (its host object).
  // The scripts of one feature folder (static/js/chat/<feature>/) share the objects any of them defines.
  const chatScripts = scripts.filter(path => path.startsWith("static/js/chat/"));
  const unitOf = file => /^static\/js\/chat\/[^/]+\//.test(file) ? file.split("/").slice(0, 4).join("/") : file;
  const defined = new Map();
  for (const file of chatScripts) {
    const text = stripComments(readFileSync(join(root, file), "utf8"));
    const names = defined.get(unitOf(file)) ?? new Set();
    for (const match of text.matchAll(/AgentFactoryChat\.([A-Za-z]+)\s*=(?!=)/g)) names.add(match[1]);
    defined.set(unitOf(file), names);
  }
  for (const file of chatScripts) {
    const text = stripComments(readFileSync(join(root, file), "utf8"));
    const own = defined.get(unitOf(file));
    for (const name of new Set([...text.matchAll(/AgentFactoryChat\.([A-Za-z]+)/g)].map(match => match[1]))) {
      if (!own.has(name)) crossScripts.push(`${file} -> AgentFactoryChat.${name}`);
    }
  }
  return { imports: imports.sort(), cycles: cycles.sort(), statusSets: statusSets.sort(), crossScripts: crossScripts.sort(), sizes, runtimeRecords,
    ...inspectLayout([...["src", "static/js", "static/css", "templates", "scripts", "tests"]
      .flatMap(directory => walk(join(root, directory), CODE, path => path.startsWith("static/vendor") || path.includes("node_modules")))
      .map(path => posix(relative(root, path)))]) };
}

/** Whether a repository-relative code file lies under a known root at an allowed depth. */
export function knownPlace(file) {
  return KNOWN_ROOTS.some(pattern => pattern.test(file));
}

/**
 * Layout findings of a list of repository-relative code files: files outside the known roots, feature folders without
 * their public entry, and (in product roots) prefixed-sibling groups and crowded directories with their file counts.
 */
export function inspectLayout(files) {
  const strayFiles = files.filter(file => !knownPlace(file)).sort();
  const byDirectory = new Map();
  for (const file of files) {
    const directory = file.slice(0, file.lastIndexOf("/"));
    if (!byDirectory.has(directory)) byDirectory.set(directory, []);
    byDirectory.get(directory).push(file.slice(directory.length + 1));
  }
  const prefixGroups = {}, crowdedDirs = {}, missingEntries = [];
  for (const [directory, names] of [...byDirectory].sort(([a], [b]) => a.localeCompare(b))) {
    if (/^src\/modules\/[^/]+$/.test(directory) && !names.includes("index.ts")) missingEntries.push(directory);
    if (!PRODUCT_ROOTS.some(product => directory === product || directory.startsWith(`${product}/`))) continue;
    const code = names.filter(name => !ENTRY_FILES.has(name));
    if (code.length > DIRECTORY_LIMIT) crowdedDirs[directory] = code.length;
    const prefixes = new Map();
    for (const name of code) {
      const stem = name.replace(/\.[^.]+$/, ""), head = stem.split("-")[0];
      if (head !== stem) prefixes.set(head, (prefixes.get(head) ?? 0) + 1);
    }
    for (const [head, count] of prefixes) if (count >= PREFIX_GROUP) prefixGroups[`${directory}/${head}-*`] = count;
  }
  return { strayFiles, missingEntries, prefixGroups, crowdedDirs };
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

const LISTS = ["imports", "cycles", "statusSets", "crossScripts", "strayFiles", "missingEntries"];
/** Recorded counts that may only fall: file lines, prefixed-sibling group sizes and crowded directory sizes. */
const CEILINGS = {
  sizes: { what: "oversized file", unit: "lines", limit: `limit ${SIZE_LIMIT}` },
  prefixGroups: { what: "prefixed-sibling group (make it a folder)", unit: "files", limit: `groups start at ${PREFIX_GROUP}` },
  crowdedDirs: { what: "crowded directory (split into sub-feature folders)", unit: "code files", limit: `limit ${DIRECTORY_LIMIT}` },
  runtimeRecords: { what: "runtime record read (read the plugin's screen snapshot instead)", unit: "record names",
    limit: "none outside screen-client.ts" },
};
/**
 * A cycle that lost members is the recorded one shrinking, as a file below its ceiling is: moving a member out of a
 * recorded cycle changes its text, but no new dependency loop was made. Strict subsets of a recorded cycle are allowed
 * and `--update` narrows the record to them; a cycle with any member not in a recorded one is new.
 */
const cycleMembers = cycle => new Set(cycle.split(" <-> "));
/**
 * Files a directory move renamed (docs/skills/design-workspace-architecture "남은 디렉터리 이동"). A recorded cycle
 * keeps its members under their new paths: moving a file makes no new dependency loop.
 */
export const MOVES = {
  // D11 (unit E10): the control center scripts into static/js/control/<tab>/, their styles into static/css/control/.
  "static/js/chat/notes.js": "static/js/control/notes/notes.js",
  "static/js/control-center.js": "static/js/boot/control-center.js",
  "static/js/control-dashboard.js": "static/js/control/dashboard/dashboard.js",
  "static/js/control-usage.js": "static/js/control/dashboard/usage.js",
  "static/js/control-docs.js": "static/js/control/docs/docs.js",
  "static/js/control-experience.js": "static/js/control/docs/experience.js",
  "static/js/control-flow.js": "static/js/control/flow/flow.js",
  "static/js/control-flow-model.js": "static/js/control/flow/model.js",
  "static/js/control-flow-graph.js": "static/js/control/flow/graph.js",
  "static/js/control-home.js": "static/js/control/home/home.js",
  "static/js/control-logs.js": "static/js/control/logs/logs.js",
  "static/js/control-tools.js": "static/js/control/tools/tools.js",
  "static/css/control-dashboard.css": "static/css/control/dashboard.css",
  "static/css/control-docs.css": "static/css/control/docs.css",
  "static/css/control-flow.css": "static/css/control/flow.css",
  "static/css/control-home.css": "static/css/control/home.css",
  "static/css/control-logs.css": "static/css/control/logs.css",
  "static/css/control-tools.css": "static/css/control/tools.css",
  "src/infrastructure/agent-factory/runtime/run-events.ts": "src/infrastructure/agent-factory/runtime/runs/events.ts",
  "src/infrastructure/agent-factory/runtime/runs/run-events.ts": "src/infrastructure/agent-factory/runtime/runs/events.ts",
  "src/infrastructure/agent-factory/runtime/observed-run-cache.ts": "src/infrastructure/agent-factory/runtime/runs/observed-run-cache.ts",
  // D12 (unit E5): the composer settings scripts into static/js/chat/composer-settings/.
  "static/js/chat/agent-settings.js": "static/js/chat/composer-settings/agent-settings.js",
  "static/js/chat/providers.js": "static/js/chat/composer-settings/providers.js",
  // D8 (unit E5): providers/ into setup/, accounts/ and models/.
  "src/infrastructure/agent-factory/providers/provider-cli-installer.ts": "src/infrastructure/agent-factory/providers/setup/cli-installer.ts",
  "src/infrastructure/agent-factory/providers/provider-detection.ts": "src/infrastructure/agent-factory/providers/setup/detection.ts",
  "src/infrastructure/agent-factory/providers/provider-setup.ts": "src/infrastructure/agent-factory/providers/setup/setup.ts",
  "src/infrastructure/agent-factory/providers/provider-defaults.ts": "src/infrastructure/agent-factory/providers/setup/defaults.ts",
  "src/infrastructure/agent-factory/providers/provider-version-catalog.ts": "src/infrastructure/agent-factory/providers/setup/version-catalog.ts",
  "src/infrastructure/agent-factory/providers/wsl-discovery.ts": "src/infrastructure/agent-factory/providers/setup/wsl-discovery.ts",
  "src/infrastructure/agent-factory/providers/process-environment.ts": "src/infrastructure/agent-factory/providers/setup/process-environment.ts",
  "src/infrastructure/agent-factory/providers/managed-tools.ts": "src/infrastructure/agent-factory/providers/setup/managed-tools.ts",
  "src/infrastructure/agent-factory/providers/provider-authentication.ts": "src/infrastructure/agent-factory/providers/accounts/authentication.ts",
  "src/infrastructure/agent-factory/providers/provider-account-usage.ts": "src/infrastructure/agent-factory/providers/accounts/account-usage.ts",
  "src/infrastructure/agent-factory/providers/provider-token-history.ts": "src/infrastructure/agent-factory/providers/accounts/token-history.ts",
  "src/infrastructure/agent-factory/providers/antigravity-usage.ts": "src/infrastructure/agent-factory/providers/accounts/antigravity-usage.ts",
  "src/infrastructure/agent-factory/providers/model-aliases.ts": "src/infrastructure/agent-factory/providers/models/model-aliases.ts",
  "src/infrastructure/agent-factory/providers/model-catalog.ts": "src/infrastructure/agent-factory/providers/models/model-catalog.ts",
  "src/infrastructure/agent-factory/providers/maestro-selection.ts": "src/infrastructure/agent-factory/providers/models/maestro-selection.ts",
  // D12/D11 (unit E7): the helpers scripts into static/js/chat/helpers/, the helper report window into viewers/.
  "static/js/chat/task-flow.js": "static/js/chat/helpers/task-flow.js",
  "static/js/chat/agents.js": "static/js/chat/helpers/agents.js",
  "static/js/helper-report.js": "static/js/viewers/helper-report/helper-report.js",
  // The helper board belongs to the owner window (사용자님 2026-12-22): its scripts and styles into control/.
  "static/js/chat/conductor/center-model.js": "static/js/control/helpers/board-model.js",
  "static/js/chat/conductor/flow-view.js": "static/js/control/helpers/task-view.js",
  "static/js/chat/conductor/workers-view.js": "static/js/control/helpers/helper-view.js",
  "static/js/chat/conductor/maestro.js": "static/js/control/helpers/board.js",
  "static/css/chat/maestro.css": "static/css/control/helper-board.css",
  "static/css/chat/conductor-ui.css": "static/css/chat/panel-bar.css",
  // D12 (unit E9): the owners' room and mentions into static/js/chat/owners/, the owner window into static/js/control/owners/.
  "static/js/chat/owner-room.js": "static/js/chat/owners/owner-room.js",
  "static/js/chat/session-mentions.js": "static/js/chat/owners/session-mentions.js",
  "static/js/work-list.js": "static/js/control/owners/work-list.js",
  "static/js/work-detail.js": "static/js/control/owners/work-detail.js",
  // D6 (unit E10): the panel shell into vscode/chat/panels/, the brokers, the debug bridge and the bot adapters into their folders.
  "src/infrastructure/vscode/chat/chat-panel-manager.ts": "src/infrastructure/vscode/chat/panels/chat-panel-manager.ts",
  "src/infrastructure/vscode/chat/managed-panel.ts": "src/infrastructure/vscode/chat/panels/managed-panel.ts",
  "src/infrastructure/vscode/chat/chat-template-renderer.ts": "src/infrastructure/vscode/chat/panels/chat-template-renderer.ts",
  "src/infrastructure/vscode/chat/chat-bots.ts": "src/infrastructure/vscode/bots/chat-bots.ts",
  "src/infrastructure/vscode/chat/desktop-bot-host.ts": "src/infrastructure/vscode/bots/desktop-bot-host.ts",
  // D7 (unit E10): runtime/ into runs/, records/ and client/, without the folder's name as a prefix.
  "src/infrastructure/agent-factory/runtime/run-logs.ts": "src/infrastructure/agent-factory/runtime/runs/logs.ts",
  "src/infrastructure/agent-factory/runtime/run-log-steps.ts": "src/infrastructure/agent-factory/runtime/runs/log-steps.ts",
  "src/infrastructure/agent-factory/runtime/run-measurements.ts": "src/infrastructure/agent-factory/runtime/runs/measurements.ts",
  "src/infrastructure/agent-factory/runtime/usage-analysis.ts": "src/infrastructure/agent-factory/runtime/runs/usage-analysis.ts",
  "src/infrastructure/agent-factory/runtime/runtime-records.ts": "src/infrastructure/agent-factory/runtime/records/records.ts",
  "src/infrastructure/agent-factory/runtime/runtime-types.ts": "src/infrastructure/agent-factory/runtime/records/types.ts",
  "src/infrastructure/agent-factory/runtime/runtime-process.ts": "src/infrastructure/agent-factory/runtime/records/process.ts",
  "src/infrastructure/agent-factory/runtime/agent-client.ts": "src/infrastructure/agent-factory/runtime/client/agent-client.ts",
};
export function movedCycle(cycle) {
  return [...cycleMembers(cycle)].map(member => MOVES[member] ?? member).sort().join(" <-> ");
}
/** Recorded size ceilings with moved files at their new paths. */
export function movedCeilings(ceilings) {
  return ceilings && Object.fromEntries(Object.entries(ceilings).map(([file, ceiling]) => [MOVES[file] ?? file, ceiling]));
}
/** A recorded import violation with its moved files at their new paths (the same debt, not a new entry). */
export function movedImport(entry) {
  return entry.split(" -> ").map(member => MOVES[member] ?? member).join(" -> ");
}
export function narrowedCycles(current, recorded) {
  return (current ?? []).filter(cycle => !(recorded ?? []).includes(cycle)).filter(cycle => (recorded ?? []).some(outer => {
    const members = cycleMembers(outer), inner = cycleMembers(cycle);
    return inner.size < members.size && [...inner].every(member => members.has(member));
  }));
}
export function compare(current, recordedBaseline) {
  const baseline = { ...recordedBaseline, cycles: (recordedBaseline.cycles ?? []).map(movedCycle),
    imports: (recordedBaseline.imports ?? []).map(movedImport), sizes: movedCeilings(recordedBaseline.sizes),
    runtimeRecords: movedCeilings(recordedBaseline.runtimeRecords) };
  const errors = [], notes = [];
  for (const key of LISTS) {
    const recorded = new Set(baseline[key] ?? []);
    const narrowed = key === "cycles" ? narrowedCycles(current[key], baseline[key]) : [];
    for (const item of current[key] ?? []) {
      if (narrowed.includes(item)) notes.push(`cycle shrank to ${cycleMembers(item).size} files (--update narrows the record): ${item}`);
      else if (!recorded.has(item)) errors.push(`new ${key} violation: ${item}`);
    }
    const present = new Set(current[key] ?? []);
    for (const item of recorded) {
      if (present.has(item)) continue;
      const shrunk = narrowed.some(cycle => [...cycleMembers(cycle)].every(member => cycleMembers(item).has(member)));
      if (!shrunk) errors.push(`fixed ${key} entry still recorded (run --update): ${item}`);
    }
  }
  for (const [key, { what, unit, limit }] of Object.entries(CEILINGS)) {
    const found = current[key] ?? {}, ceilings = baseline[key] ?? {};
    for (const [item, count] of Object.entries(found)) {
      const ceiling = ceilings[item];
      if (ceiling === undefined) errors.push(`new ${what}: ${item} has ${count} ${unit} (${limit})`);
      else if (count > ceiling) errors.push(`${what} grew: ${item} has ${count} ${unit} (recorded ceiling ${ceiling})`);
      else if (count < ceiling) notes.push(`${item} shrank to ${count} ${unit} (ceiling ${ceiling}; --update lowers it)`);
    }
    for (const item of Object.keys(ceilings)) {
      if (!(item in found)) errors.push(key === "sizes"
        ? `file is within the limit or gone; remove its ceiling (run --update): ${item}`
        : `${key} entry is within the limit or gone; remove its ceiling (run --update): ${item}`);
    }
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
    console.log(`recorded ${LISTS.map(key => `${current[key].length} ${key}`).join(", ")}, ${Object.keys(CEILINGS).map(key => `${Object.keys(current[key]).length} ${key}`).join(", ")}`);
  } else {
    const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
    if (process.argv.includes("--update")) {
      if (baseline.cycles) baseline.cycles = baseline.cycles.map(movedCycle);
      if (baseline.imports) baseline.imports = baseline.imports.map(movedImport);
      if (baseline.sizes) baseline.sizes = movedCeilings(baseline.sizes);
      if (baseline.runtimeRecords) baseline.runtimeRecords = movedCeilings(baseline.runtimeRecords);
      const keep = Object.fromEntries(LISTS.map(key => [key, [...(baseline[key] ?? []).filter(item => current[key].includes(item)),
        ...(key === "cycles" ? narrowedCycles(current[key], baseline[key]) : [])].sort()]));
      // A category this baseline has never recorded is recorded once as found (a new check starts from today's debt).
      const ceilings = Object.fromEntries(Object.keys(CEILINGS).map(key => [key, !(key in baseline) ? current[key] : Object.fromEntries(
        Object.entries(baseline[key] ?? {}).filter(([item]) => item in current[key])
          .map(([item, ceiling]) => [item, Math.min(ceiling, current[key][item])]))]));
      write({ ...keep, ...ceilings });
    }
    const { errors, notes } = compare(current, process.argv.includes("--update") ? JSON.parse(readFileSync(baselinePath, "utf8")) : baseline);
    for (const note of notes) console.log(`note: ${note}`);
    for (const error of errors) console.error(`boundary: ${error}`);
    const recorded = LISTS.map(key => `${(baseline[key] ?? []).length} ${key}`).join(", ");
    const ceilings = Object.keys(CEILINGS).map(key => `${Object.keys(baseline[key] ?? {}).length} ${key}`).join(", ");
    console.log(errors.length ? `${errors.length} boundary violations` : `boundaries ok (recorded debt: ${recorded}, ceilings: ${ceilings})`);
    process.exitCode = errors.length ? 1 : 0;
  }
}
