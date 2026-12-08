// Security checker with a baseline ratchet (part of `npm run check`).
//
//   node scripts/check-security.mjs            fail when a file or package has more findings of a rule than recorded
//   node scripts/check-security.mjs --update   only lower or remove recorded counts after fixes; never adds one
//   node scripts/check-security.mjs --init     record a missing baseline once
//
// Tools (counts per location and rule in scripts/check-security.baseline.json, see finding-ratchet.mjs):
// - semgrep: the public registry rule sets p/javascript, p/typescript and p/security-audit over the product sources.
// - secrets: semgrep's p/secrets and p/gitleaks (the gitleaks rules) over every tracked or untracked, not ignored file of
//   the work tree, so a leaked key is caught before it is committed. Git history is not scanned.
// - npm-audit: `npm audit` advisories (dev dependencies included) per package and advisory id.
// semgrep needs to be installed (https://semgrep.dev/docs/getting-started/); semgrep rule sets and npm audit need the network.
// Without them the tool is skipped here with a warning and fails in CI (see finding-ratchet.mjs).
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { capture, runRatchet } from "./finding-ratchet.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = /^(src|static\/js|scripts|templates|desktop-bot)\//;
const SKIPPED = /(^|\/)(node_modules|dist|static\/vendor)\/|\.min\.js$|\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|vsix|zip|gz|pdf|mp4|wasm)$/i;
const CODE_RULES = ["p/javascript", "p/typescript", "p/security-audit"];
const SECRET_RULES = ["p/secrets", "p/gitleaks"];

async function workTreeFiles() {
  const run = await capture("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root });
  if (run.status !== 0) throw new Error(`git ls-files failed: ${run.stderr.trim()}`);
  const { existsSync } = await import("node:fs");
  return [...new Set(run.stdout.split("\0").filter(Boolean))].filter(file => !SKIPPED.test(file) && existsSync(join(root, file))).sort();
}

async function semgrepScan(configs, files) {
  const command = process.env.SEMGREP ?? "semgrep";
  // No per-file timeout: a rule timing out on a busy machine would drop findings and lower counts by chance.
  const args = ["scan", "--metrics=off", "--disable-version-check", "--quiet", "--json", "--timeout", "0", ...configs.flatMap(config => ["--config", config]), "--", ...files];
  const run = await capture(command, args, { cwd: root });
  if (run.missing) return { unavailable: `${command} is not installed` };
  let report;
  try { report = JSON.parse(run.stdout); } catch { return { unavailable: `semgrep exited ${run.status}: ${run.stderr.trim().split("\n").slice(-2).join(" ")}` }; }
  const fatal = (report.errors ?? []).filter(error => error.level === "error");
  if (fatal.length) throw new Error(`semgrep errors: ${fatal.slice(0, 3).map(error => error.message ?? error.type).join("; ")}`);
  return { findings: (report.results ?? []).map(result => ({ location: result.path, rule: result.check_id, line: result.start?.line,
    message: `[${result.extra?.severity}] ${(result.extra?.message ?? "").split("\n")[0].slice(0, 160)}` })) };
}

const semgrep = async () => semgrepScan(CODE_RULES, (await workTreeFiles()).filter(file => SOURCES.test(file)));
const secrets = async () => semgrepScan(SECRET_RULES, await workTreeFiles());

async function npmAudit() {
  const npmCli = process.env.npm_execpath;
  const run = npmCli ? await capture(process.execPath, [npmCli, "audit", "--json"], { cwd: root }) : await capture("npm", ["audit", "--json"], { cwd: root });
  let report;
  try { report = JSON.parse(run.stdout); } catch { return { unavailable: `npm audit exited ${run.status}: ${run.stderr.trim().split("\n").slice(-2).join(" ")}` }; }
  if (report.error) return { unavailable: `npm audit: ${report.error.summary ?? report.error.code ?? "error"}` };
  const findings = new Map();
  for (const vulnerability of Object.values(report.vulnerabilities ?? {})) {
    for (const via of vulnerability.via ?? []) {
      if (typeof via !== "object") continue;
      const advisory = String(via.url ?? via.source).split("/").pop();
      findings.set(`${via.name} ${advisory}`, { location: via.name, rule: advisory, message: `[${via.severity}] ${via.title} (${via.range})` });
    }
  }
  return { findings: [...findings.values()] };
}

process.exit(await runRatchet({
  title: "security",
  baselinePath: join(root, "scripts", "check-security.baseline.json"),
  note: "Security checker findings per location and rule (2026-12-08). Counts may only fall: npm run check:security -- --update. See docs/skills/rule-extension-development.",
  tools: { semgrep, secrets, "npm-audit": npmAudit },
}));
