import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createTypeScriptImporter, importTypeScript } from "../support/import-typescript.mjs";

// An ended helper's changed files in the helper dock (helper UI 2026-12-06): the host counts each receipt path's lines
// against HEAD in its own repository (a nested one too), counts a new file's lines, leaves a committed or outside path
// without counts, and opens a changed file in a diff against HEAD, an unchanged one as it is.
const commands = [];
const load = createTypeScriptImporter({ plugins: [{ name: "vscode", setup(build) {
  build.onResolve({ filter: /^vscode$/ }, () => ({ path: "vscode", namespace: "mock" }));
  build.onLoad({ filter: /.*/, namespace: "mock" }, () => ({ contents: `
    const uri = (fields) => ({ ...fields, with(change) { return uri({ ...this, ...change }); } });
    export const Uri = { file: path => uri({ scheme: "file", path, fsPath: path, query: "" }) };
    export const commands = { executeCommand: async (...args) => { globalThis.helperChangeCommands.push(args); } };
  ` }));
} }] });
globalThis.helperChangeCommands = commands;
const { helperChangeCounts, openHelperChange } = await load("src/infrastructure/vscode/chat/helper-changes.ts");

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, stdio: "pipe" });
async function project(t) {
  const root = await mkdtemp(join(tmpdir(), "af-helper-changes-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, "nested", "lib"), { recursive: true });
  await writeFile(join(root, "src", "a.js"), "one\ntwo\nthree\n");
  await writeFile(join(root, "src", "same.js"), "same\n");
  await writeFile(join(root, "src", "gone.js"), "gone\n");
  git(root, "init", "-q"); git(root, "add", "src"); git(root, "commit", "-q", "-m", "base");
  await writeFile(join(root, "nested", "lib", "b.js"), "b\n");
  git(join(root, "nested"), "init", "-q"); git(join(root, "nested"), "add", "."); git(join(root, "nested"), "commit", "-q", "-m", "base");
  // The helper's changes: one edited, one new, one deleted, and one edit in the nested repository.
  await writeFile(join(root, "src", "a.js"), "one\n2\nthree\nfour\n");
  await writeFile(join(root, "src", "new.js"), "x\ny\n");
  await rm(join(root, "src", "gone.js"));
  await writeFile(join(root, "nested", "lib", "b.js"), "b\nc\nd\n");
  return root;
}

test("a helper's changed files are counted against HEAD in their own repository", async t => {
  const root = await project(t);
  const counts = await helperChangeCounts([root], ["src/a.js", "src/new.js", "src/gone.js", "src/same.js", "nested/lib/b.js", "../outside.js", "src/missing.js"]);
  assert.deepEqual(counts, [
    { path: "src/a.js", added: 2, removed: 1 },
    { path: "src/new.js", added: 2, removed: 0 },
    { path: "src/gone.js", added: 0, removed: 1 },
    { path: "src/same.js" },
    { path: "nested/lib/b.js", added: 2, removed: 0 },
    { path: "../outside.js" },
    { path: "src/missing.js" }]);
});

test("a changed file opens in a diff against HEAD, an unchanged one as it is, an outside one never", async t => {
  const root = await project(t);
  commands.length = 0;
  await openHelperChange([root], "src/a.js");
  const [command, left, right] = commands[0];
  assert.equal(command, "vscode.diff");
  assert.equal(left.scheme, "git");
  assert.deepEqual(JSON.parse(left.query), { path: join(root, "src", "a.js"), ref: "HEAD" });
  assert.equal(right.fsPath, join(root, "src", "a.js"));
  commands.length = 0;
  await openHelperChange([root], "src/same.js");
  assert.deepEqual(commands.map(([name, uri]) => [name, uri.scheme]), [["vscode.open", "file"]]);
  commands.length = 0;
  await openHelperChange([root], "src/gone.js");
  assert.deepEqual(commands.map(([name, uri]) => [name, uri.scheme]), [["vscode.open", "git"]], "A deleted file opens HEAD's copy");
  await assert.rejects(openHelperChange([root], "../outside.js"));
  await assert.rejects(openHelperChange([root], "src/missing.js"));
});

test("the webview's change requests carry a run key and project-relative paths only", async () => {
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  assert.deepEqual(parseClientMessage({ type: "helper.changes.request", key: "work-1/run-1", paths: ["src/a.js", "src/a.js"] }),
    { type: "helper.changes.request", key: "work-1/run-1", paths: ["src/a.js"] });
  for (const paths of [["/etc/passwd"], ["C:\\\\x"], ["a\nb"], [""], Array(501).fill("a")]) {
    assert.equal(parseClientMessage({ type: "helper.changes.request", key: "work-1/run-1", paths }), undefined);
  }
  assert.equal(parseClientMessage({ type: "helper.changes.request", key: "../x", paths: [] }), undefined);
  assert.deepEqual(parseClientMessage({ type: "helper.change.open", path: "src/a.js" }), { type: "helper.change.open", path: "src/a.js" });
  assert.equal(parseClientMessage({ type: "helper.change.open", path: "/etc/passwd" }), undefined);
});
