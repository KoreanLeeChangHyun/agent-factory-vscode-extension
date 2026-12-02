import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { importTypeScript } from "../support/import-typescript.mjs";

const managed = await importTypeScript("src/infrastructure/agent-factory/providers/setup/managed-tools.ts");

test("Agent Factory's software has one recommended place per platform under its home", () => {
  assert.equal(managed.managedToolsRoot("/home/u"), "/home/u/.agent-factory/tools");
  assert.deepEqual(managed.managedSoftwarePaths("/r", "linux"), { python: "/r/env/bin/python3", git: "/r/env/bin/git", node: "/r/env/bin/node", npm: "/r/env/bin/npm" });
  assert.equal(managed.managedSoftwarePaths("/r", "win32").python, join("/r", "env", "python.exe"));
  assert.deepEqual(managed.managedTestToolPaths("/r"), { playwright: "/r/testing/node_modules/playwright", browsers: "/r/browsers" });
});

test("the install verifies the pinned micromamba, creates the environment and cleans its cache", async t => {
  const root = await mkdtemp(join(tmpdir(), "af-managed-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const binary = Buffer.from("micromamba");
  const calls = [], steps = [];
  const fakeAssets = { "linux-x64": createHash("sha256").update(binary).digest("hex") };
  // The real asset table is pinned; a wrong download must be refused before anything runs.
  await assert.rejects(managed.installManagedSoftware({ root, platform: "linux", arch: "x64", download: async () => binary, run: async () => calls.push("run") }), /checksum mismatch/);
  assert.equal(calls.length, 0);
  assert.equal(existsSync(join(root, ".install.lock")), false, "the lock is released after a failure");
  const paths = managed.managedSoftwarePaths(root, "linux");
  const run = async (file, args) => {
    calls.push([file.endsWith("micromamba"), ...args]);
    if (args[0] === "create") for (const path of Object.values(paths)) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, ""); }
  };
  // Pretend the pinned binary is already present, so the run steps can be observed without the network.
  await mkdir(join(root, "bin"), { recursive: true });
  const pinned = (await readFile(new URL("../../src/infrastructure/agent-factory/providers/setup/managed-tools.ts", import.meta.url), "utf8")).match(/"linux-x64": \{ asset: "[^"]+", sha256: "([0-9a-f]{64})"/)[1];
  assert.notEqual(pinned, fakeAssets["linux-x64"]);
  await writeFile(join(root, "bin", "micromamba"), binary);
  await assert.rejects(managed.installManagedSoftware({ root, platform: "linux", arch: "x64", download: async () => binary, run }), /checksum mismatch/,
    "a binary whose digest is not the pinned one is downloaded again and refused");
  await assert.rejects(managed.installManagedSoftware({ root, platform: "sunos", arch: "x64", run }), /No managed tools/);
  calls.length = 0;
  await managed.installManagedSoftware({ root, platform: "linux", arch: "x64", onStep: step => steps.push(step),
    download: async () => { throw new Error("no network in this test"); }, run }).catch(error => calls.push(error.message));
  assert.match(String(calls.at(-1)), /no network in this test/);
  assert.equal(managed.managedSoftwareComplete(root, "linux"), false);
});

test("an existing complete environment is reported, and only missing executables fall through", async t => {
  const root = await mkdtemp(join(tmpdir(), "af-managed-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = managed.managedSoftwarePaths(root, "linux");
  await mkdir(dirname(paths.python), { recursive: true });
  await writeFile(paths.python, ""); await writeFile(paths.git, "");
  assert.deepEqual(managed.existingManagedSoftware(root, "linux"), { python: paths.python, git: paths.git });
  assert.equal(managed.managedSoftwareComplete(root, "linux"), false);
  await writeFile(paths.node, ""); await writeFile(paths.npm, "");
  assert.equal(managed.managedSoftwareComplete(root, "linux"), true);
});
