import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("strict browser checks fail and retain evidence even when the baseline also failed", () => {
  const root = mkdtempSync(join(tmpdir(), "af-browser-runner-test-"));
  const reports = [];
  try {
    mkdirSync(join(root, "scripts"));
    mkdirSync(join(root, "tests/browser"), { recursive: true });
    copyFileSync(new URL("../../scripts/check-browser.mjs", import.meta.url), join(root, "scripts/check-browser.mjs"));
    execFileSync("git", ["init", "-q", root]);
    writeFileSync(join(root, "tests/browser/chat-rendering.cjs"), `
      if (process.argv.includes('--list')) { console.log('--fixture-only'); }
      else if (process.env.AF_FIXTURE_PASS !== '1') {
        require('node:fs').writeFileSync(require('node:path').join(process.env.AF_BROWSER_EVIDENCE_DIR, 'failure.txt'), 'fixture failure');
        console.error('AssertionError: fixture failure'); process.exitCode = 1;
      }
    `);
    const baseline = join(root, "baseline.json");
    writeFileSync(baseline, JSON.stringify({ at: "fixture", results: [{ flag: "--fixture-only", ok: false }] }));
    for (const [strict, passing, expected] of [[false, false, 0], [true, false, 1], [true, true, 0]]) {
      const result = spawnSync(process.execPath,
        [join(root, "scripts/check-browser.mjs"), "--baseline", baseline, ...(strict ? ["--strict"] : [])],
        { encoding: "utf8", env: { ...process.env, AF_FIXTURE_PASS: passing ? "1" : "0" }, timeout: 10000 });
      const reportPath = result.stdout.match(/results (.+)\n/)?.[1];
      assert.ok(reportPath, result.stdout + result.stderr);
      const report = JSON.parse(readFileSync(reportPath, "utf8"));
      reports.push({ path: reportPath, report });
      assert.equal(result.status, expected, result.stdout + result.stderr);
      assert.equal(report.strict, strict);
      assert.equal(report.results[0].ok, passing);
      if (strict && !passing) {
        assert.ok(existsSync(join(report.results[0].evidence, "failure.txt")));
      }
    }
    assert.equal(new Set(reports.map(report => report.path)).size, reports.length);
  } finally {
    for (const { path, report } of reports) {
      for (const result of report.results) {
        if (result.evidence) rmSync(result.evidence, { recursive: true, force: true });
      }
      rmSync(path, { force: true });
    }
    rmSync(root, { recursive: true, force: true });
  }
});
