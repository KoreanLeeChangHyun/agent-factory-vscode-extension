import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { domains } from '../support/artifact-output.cjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Lessons and generated artifacts belong to the workspace docs/, not to this repository.
test("extension repository has no stray docs or out directories", () => {
  for (const name of ["docs", "out"]) {
    assert.equal(existsSync(path.join(root, name)), false,
      `${name}/ must not exist in extension/; move its files to the workspace docs/lessons-learned or docs/artifact/<fixed-domain>/<filename>`);
  }
});

test("browser tests write screenshots to workspace docs/artifact instead of out/", () => {
  const directory = path.join(root, "tests/browser");
  for (const name of readdirSync(directory)) {
    const source = readFileSync(path.join(directory, name), "utf8");
    assert.doesNotMatch(source, /['"`](?:\.\.\/\.\.\/)?out\//, `${name} writes generated files under extension/out`);
    assert.doesNotMatch(source, /(?:resolve|join)\([^\n]*['"](?:\.\.\/)+docs\/artifact\//,
      `${name} must use artifactDirectory for workspace output`);
  }
});

test('workspace artifact tree contains exactly nine flat domains', t => {
  const artifact = path.join(root, '../docs/artifact');
  if (!existsSync(artifact)) return t.skip('Standalone extension checkout has no workspace artifacts');
  const entries = readdirSync(artifact, { withFileTypes: true });
  assert.deepEqual(entries.filter(p => p.isDirectory()).map(p => p.name).sort(), [...domains].sort());
  for (const entry of entries) {
    assert.equal(entry.isSymbolicLink(), false, entry.name);
    if (entry.isDirectory()) {
      for (const name of readdirSync(path.join(artifact, entry.name))) {
        assert.ok(lstatSync(path.join(artifact, entry.name, name)).isFile(), `${entry.name}/${name} must be a regular file`);
      }
    } else assert.equal(entry.name, 'index.json');
  }
});
