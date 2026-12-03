// Static checks of the webview sources.
//
//   node scripts/check-static.mjs            syntax-check every browser script and run the component ratchet
//   node scripts/check-static.mjs --update   component ratchet: only remove fixed entries and lower ceilings; never adds one
//   node scripts/check-static.mjs --init     record the component baseline once (refactoring unit E12); refuses to overwrite
//
// Component ratchet (unit E12, docs/skills/design-refactoring-plan "공통 컴포넌트"): the displays the common components own
// (static/css/base/components/<name>.css) must not be defined again elsewhere. Outside base/components/ the baseline
// records today's spin/pulse @keyframes, small round dots and rings, button classes and badge/chip classes; a definition that is
// not recorded fails, a recorded one that is gone fails until --update removes it, and a file's dot count never grows.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { MOVES } from "./check-boundaries.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath = join(root, "scripts", "check-static.baseline.json");
/** Where the common components live; their definitions are the allowed ones. */
export const COMPONENT_HOME = "static/css/base/components/";
/** Dots at most this wide (px) are status dots, not avatars or round buttons. */
export const DOT_LIMIT = 10;
const posix = path => path.split(sep).join("/");

function scriptFiles() {
  // Feature folders under static/js/chat (static/js/chat/<feature>/) and the shared components are checked too.
  const chatFolders = readdirSync(join(root, "static/js/chat"), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => `static/js/chat/${entry.name}`).sort();
  return ["static/js", "static/js/chat", ...chatFolders, "static/js/rules", "static/js/shared", "static/js/shared/components"]
    .filter(directory => existsSync(join(root, directory)))
    .flatMap(directory => readdirSync(join(root, directory)).filter(file => file.endsWith(".js")).sort().map(file => `${directory}/${file}`));
}

function cssFiles(directory = join(root, "static/css")) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? cssFiles(join(directory, entry.name))
    : entry.name.endsWith(".css") ? [posix(relative(root, join(directory, entry.name)))] : []).sort();
}

const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, "");
const isSpinOrPulse = (name, body) => (/(spin|orbit|turn|breathe|pulse)/.test(name) && !/^(bot|companion)-/.test(name)) || /rotate\(\s*(360deg|1turn)\s*\)/.test(body);

/** Component definitions in one stylesheet's text. */
export function inspectStylesheet(file, source) {
  const text = stripComments(source);
  const keyframes = [], buttons = [], badges = [];
  for (const match of text.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
    if (isSpinOrPulse(match[1], match[2])) keyframes.push(`${file} @keyframes ${match[1]}`);
  }
  let dots = 0;
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const body = match[2];
    if (!/border-radius:\s*50%/.test(body)) continue;
    // A dot or ring sized with the component tokens is the component drawn again, so it counts too.
    const tokenSized = /(?:width|height):\s*var\(--af-(?:status-dot|spinner)-size/.test(body);
    const size = body.match(/(?:^|[;\s])(?:width|height):\s*([\d.]+)px/) ?? body.match(/flex:\s*0 0 ([\d.]+)px/);
    if (tokenSized || (size && Number(size[1]) <= DOT_LIMIT)) dots++;
  }
  const selectors = text.replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, "").replace(/\{[^{}]*\}/g, "{}");
  for (const name of [...new Set([...selectors.matchAll(/\.([a-z][\w-]*)/g)].map(match => match[1]))].sort()) {
    if (/(^|-)(button|btn)$/.test(name)) buttons.push(`${file} .${name}`);
    if (/(^|-)(badge|chip|pill)(-|$)/.test(name) && !/-(name|text|label|icon|remove)$/.test(name)) badges.push(`${file} .${name}`);
  }
  return { keyframes, dots, buttons, badges };
}

/** Every component definition outside the component home, as stable strings plus dot counts per file. */
export function inspectComponents(files = cssFiles(), read = file => readFileSync(join(root, file), "utf8")) {
  const found = { keyframes: [], buttons: [], badges: [], dots: {} };
  for (const file of files.filter(file => !file.startsWith(COMPONENT_HOME))) {
    const { keyframes, dots, buttons, badges } = inspectStylesheet(file, read(file));
    found.keyframes.push(...keyframes); found.buttons.push(...buttons); found.badges.push(...badges);
    if (dots) found.dots[file] = dots;
  }
  for (const key of ["keyframes", "buttons", "badges"]) found[key].sort();
  return found;
}

const LISTS = { keyframes: "spin or pulse @keyframes (use af-spin or af-status-pulse)", buttons: "button class (use af-button or af-icon-button)",
  badges: "badge or chip class (use af-badge)" };
/** Recorded entries follow a moved file (`MOVES` in check-boundaries.mjs): a move neither adds nor fixes debt. */
export function followMoves(baseline, moves = MOVES) {
  const path = file => moves[file] ?? file;
  const item = entry => { const space = entry.indexOf(" "); return space < 0 ? path(entry) : path(entry.slice(0, space)) + entry.slice(space); };
  return { ...baseline, ...Object.fromEntries(Object.keys(LISTS).map(key => [key, (baseline[key] ?? []).map(item).sort()])),
    dots: Object.fromEntries(Object.entries(baseline.dots ?? {}).map(([file, ceiling]) => [path(file), ceiling]).sort(([a], [b]) => a.localeCompare(b))) };
}

export function compareComponents(current, baseline) {
  const errors = [], notes = [];
  for (const [key, what] of Object.entries(LISTS)) {
    const recorded = new Set(baseline[key] ?? []), present = new Set(current[key] ?? []);
    for (const item of present) if (!recorded.has(item)) errors.push(`new ${what}: ${item}`);
    for (const item of recorded) if (!present.has(item)) errors.push(`fixed ${key} entry still recorded (run --update): ${item}`);
  }
  const ceilings = baseline.dots ?? {};
  for (const [file, count] of Object.entries(current.dots ?? {})) {
    const ceiling = ceilings[file];
    if (ceiling === undefined) errors.push(`new round status dot outside ${COMPONENT_HOME} (use af-status-dot): ${file} has ${count}`);
    else if (count > ceiling) errors.push(`round status dots grew (use af-status-dot): ${file} has ${count} (recorded ceiling ${ceiling})`);
    else if (count < ceiling) notes.push(`${file} dots shrank to ${count} (ceiling ${ceiling}; --update lowers it)`);
  }
  for (const file of Object.keys(ceilings)) if (!(file in (current.dots ?? {}))) errors.push(`dots entry is gone; remove its ceiling (run --update): ${file}`);
  return { errors, notes };
}

export function countComponents(value) {
  return { keyframes: (value.keyframes ?? []).length, dots: Object.values(value.dots ?? {}).reduce((sum, count) => sum + count, 0),
    dotFiles: Object.keys(value.dots ?? {}).length, buttons: (value.buttons ?? []).length, badges: (value.badges ?? []).length };
}

function write(value) {
  writeFileSync(baselinePath, JSON.stringify({ keyframes: value.keyframes, dots: value.dots, buttons: value.buttons, badges: value.badges,
    note: "Component definitions outside static/css/base/components/ at refactoring unit E12 (2026-12-02). Entries may only be removed; see docs/skills/design-refactoring-plan." },
  null, 1) + "\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  let failed = false;
  // Syntax-check every browser script so a new chat module cannot be missed.
  for (const file of scriptFiles()) {
    const result = spawnSync(process.execPath, ["--check", join(root, file)], { stdio: "inherit" });
    if (result.status !== 0) failed = true;
  }
  const current = inspectComponents();
  if (process.argv.includes("--init")) {
    if (existsSync(baselinePath)) { console.error("component baseline exists; use --update (it only removes entries)"); process.exit(1); }
    write(current);
    console.log(`recorded component baseline ${JSON.stringify(countComponents(current))}`);
  } else {
    const baseline = followMoves(JSON.parse(readFileSync(baselinePath, "utf8")));
    if (process.argv.includes("--update")) {
      const keep = Object.fromEntries(Object.keys(LISTS).map(key => [key, (baseline[key] ?? []).filter(item => current[key].includes(item))]));
      const dots = Object.fromEntries(Object.entries(baseline.dots ?? {}).filter(([file]) => file in current.dots).map(([file, ceiling]) => [file, Math.min(ceiling, current.dots[file])]));
      write({ ...keep, dots });
    }
    const recorded = process.argv.includes("--update") ? followMoves(JSON.parse(readFileSync(baselinePath, "utf8"))) : baseline;
    const { errors, notes } = compareComponents(current, recorded);
    for (const note of notes) console.log(`note: ${note}`);
    for (const error of errors) console.error(`components: ${error}`);
    console.log(errors.length ? `${errors.length} component violations` : `components ok (recorded debt: ${JSON.stringify(countComponents(recorded))})`);
    if (errors.length) failed = true;
  }
  process.exit(failed ? 1 : 0);
}
