#!/usr/bin/env node
// Summarizes a V8 .cpuprofile (browser harness AF_BROWSER_PROFILE, `node --cpu-prof`, DevTools export)
// by self and total time per function, so hotspots can be compared before and after a change.
//
//   node scripts/profile-summary.mjs <file.cpuprofile> [--top 25] [--filter static/js] [--json]
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const file = args.find(value => !value.startsWith("--") && value !== option("--top") && value !== option("--filter"));
if (!file) { console.error("usage: node scripts/profile-summary.mjs <file.cpuprofile> [--top N] [--filter text] [--json]"); process.exit(2); }
const top = Number(option("--top") ?? 25);
const filter = option("--filter");
const profile = JSON.parse(readFileSync(file, "utf8"));

const nodes = new Map(profile.nodes.map(node => [node.id, node]));
const parent = new Map();
for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
// Sample i lasted timeDeltas[i + 1]; the last sample's duration is unknown and is counted as zero.
const selfMs = new Map();
const deltas = profile.timeDeltas ?? [];
profile.samples.forEach((id, index) => selfMs.set(id, (selfMs.get(id) ?? 0) + (deltas[index + 1] ?? 0) / 1000));

const label = node => {
  const frame = node.callFrame;
  const url = frame.url ? frame.url.replace(/^https?:\/\/[^/]+\//, "").replace(/^file:\/\//, "") : "";
  return (frame.functionName || "(anonymous)") + (url ? " " + url + ":" + (frame.lineNumber + 1) : "");
};
const totals = new Map();
for (const [id, ms] of selfMs) {
  if (!ms) continue;
  const self = label(nodes.get(id));
  const entry = totals.get(self) ?? { self: 0, total: 0 };
  entry.self += ms;
  totals.set(self, entry);
  // Count each function once per stack so recursion does not inflate its total.
  const seen = new Set();
  for (let current = id; current !== undefined; current = parent.get(current)) {
    const name = label(nodes.get(current));
    if (seen.has(name)) continue;
    seen.add(name);
    const item = totals.get(name) ?? { self: 0, total: 0 };
    item.total += ms;
    totals.set(name, item);
  }
}
const elapsedMs = (profile.endTime - profile.startTime) / 1000;
const idle = [...totals].filter(([name]) => /^\((idle|program|garbage collector)\)/.test(name)).map(([name, value]) => ({ name, ms: Math.round(value.self) }));
const rows = [...totals].filter(([name]) => !filter || name.includes(filter)).filter(([name]) => !/^\((root|idle|program)\)/.test(name));
const bySelf = rows.toSorted((a, b) => b[1].self - a[1].self).slice(0, top).map(([name, value]) => ({ name, selfMs: Math.round(value.self), totalMs: Math.round(value.total) }));
const byTotal = rows.toSorted((a, b) => b[1].total - a[1].total).slice(0, top).map(([name, value]) => ({ name, totalMs: Math.round(value.total), selfMs: Math.round(value.self) }));
const summary = { file, elapsedMs: Math.round(elapsedMs), special: idle, bySelf, byTotal };
if (args.includes("--json")) console.log(JSON.stringify(summary, null, 2));
else {
  console.log(`Profile ${file}: ${summary.elapsedMs} ms elapsed; ` + idle.map(item => `${item.name} ${item.ms} ms`).join(", "));
  console.log("\nTop self time (ms)");
  for (const row of bySelf) console.log(String(row.selfMs).padStart(8) + String(row.totalMs).padStart(8) + "  " + row.name);
  console.log("\nTop total time (ms)");
  for (const row of byTotal) console.log(String(row.totalMs).padStart(8) + String(row.selfMs).padStart(8) + "  " + row.name);
}
