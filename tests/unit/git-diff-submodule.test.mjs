import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

// An edit row's diff (runtime/runs/events.ts readGitDiff) shows the lines of a file in a submodule or another repository
// inside the project, diffed in that repository with the project's path in its headers. The outer repository records only
// the submodule's commit, so before this every edit of extension/ or docs/ files in this workspace had no +/− (2026-12-08).
const { readGitDiff } = await importTypeScript("src/infrastructure/agent-factory/runtime/runs/events.ts");
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=check", "-c", "user.email=check@example.invalid", "-c", "commit.gpgsign=false",
  "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const lines = (diff, path) => {
  const part = diff.split(/^(?=diff --git )/m).find(chunk => chunk.startsWith(`diff --git a/${path} b/${path}\n`));
  if (!part) return undefined;
  const body = part.split("\n").filter(line => !line.startsWith("+++") && !line.startsWith("---"));
  return { additions: body.filter(line => line.startsWith("+")).length, deletions: body.filter(line => line.startsWith("-")).length };
};

test("files in a nested repository are diffed there, with the project's paths, beside the outer repository's files", async () => {
  const root = await mkdtemp(join(tmpdir(), "af-git-diff-"));
  try {
    const nested = join(root, "ext");
    await mkdir(join(nested, "src"), { recursive: true });
    await mkdir(join(nested, "gone"), { recursive: true });
    git(nested, "init", "-q");
    await writeFile(join(nested, "src", "a.ts"), "one\ntwo\nthree\n");
    await writeFile(join(nested, "gone", "old.ts"), "old\n");
    git(nested, "add", ".");
    git(nested, "commit", "-q", "-m", "nested");
    git(root, "init", "-q");
    await writeFile(join(root, "top.txt"), "top\n");
    git(root, "add", "top.txt", "ext");
    git(root, "commit", "-q", "-m", "outer");
    // The outer repository's own diff of the nested file is empty: only the nested repository's commit is recorded.
    await writeFile(join(nested, "src", "a.ts"), "one\n2\nthree\nfour\n");
    assert.equal(git(root, "diff", "HEAD", "--", "ext/src/a.ts"), "");

    await writeFile(join(root, "top.txt"), "top\nmore\n");
    await writeFile(join(nested, "src", "new.ts"), "a\nb\n");
    await rm(join(nested, "gone"), { recursive: true });
    const changes = ["top.txt", "ext/src/a.ts", "ext/src/new.ts", "ext/gone/old.ts"].map(path => ({ path: join(root, path), kind: "update" }));
    const diff = await readGitDiff(changes, root);
    assert.deepEqual(lines(diff, "top.txt"), { additions: 1, deletions: 0 }, "An outer file keeps its diff");
    assert.deepEqual(lines(diff, "ext/src/a.ts"), { additions: 2, deletions: 1 }, "A nested file shows its lines under the project's path");
    assert.deepEqual(lines(diff, "ext/src/new.ts"), { additions: 2, deletions: 0 }, "A new nested file shows its lines");
    assert.deepEqual(lines(diff, "ext/gone/old.ts"), { additions: 0, deletions: 1 }, "A nested file whose folder is gone shows its removal");

    // Only nested files: the same paths, from a project root that is the outer repository.
    assert.deepEqual(lines(await readGitDiff([{ path: join(nested, "src", "a.ts") }], root), "ext/src/a.ts"), { additions: 2, deletions: 1 });
    // Unchanged files and paths outside the project give no diff.
    assert.equal(await readGitDiff([{ path: join(root, "missing.txt") }], root), undefined);
    assert.equal(await readGitDiff([{ path: join(tmpdir(), "outside.txt") }], root), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
