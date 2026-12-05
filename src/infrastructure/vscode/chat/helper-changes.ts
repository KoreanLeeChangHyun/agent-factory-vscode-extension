/**
 * An ended helper's changed files on the host (helper UI 2026-12-06): how many lines each differs from HEAD in its own
 * repository's working tree, and one file opened in a VS Code diff against HEAD. The files are the paths of the helper's
 * receipt, relative to the project; a path that leaves the project is never read. A file the working tree no longer shows
 * changed (its change was committed) has no line counts, and it opens as it is.
 */
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { localize } from "../../../common/localization";

const run = promisify(execFile);
/** A new file larger than this is listed without its line count. */
const COUNTED_BYTES = 4 * 1024 * 1024;

export interface HelperChangeCount { readonly path: string; readonly added?: number; readonly removed?: number }

/** The file a receipt path names inside one of the roots (the first where it exists, else the last), or undefined. */
export function projectFile(roots: readonly string[], path: string): Promise<string | undefined> {
  const inside = (root: string) => {
    if (!path || path.includes("\0") || isAbsolute(path)) return undefined;
    const full = resolve(root, path), base = resolve(root);
    return full.startsWith(base.endsWith(sep) ? base : base + sep) ? full : undefined;
  };
  return (async () => {
    const candidates = roots.map(inside).filter((value): value is string => value !== undefined);
    for (const candidate of candidates) if (await exists(candidate)) return candidate;
    return candidates.at(-1);
  })();
}

async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch { return false; }
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  return (await run("git", [...args], { cwd, maxBuffer: 16 * 1024 * 1024, timeout: 15_000, windowsHide: true, encoding: "utf8" })).stdout;
}

/** The working tree the file belongs to (a nested repository is its own), from its nearest existing folder. */
async function repositoryOf(file: string, known: Map<string, Promise<string | undefined>>): Promise<string | undefined> {
  let folder = dirname(file);
  while (!(await exists(folder)) && dirname(folder) !== folder) folder = dirname(folder);
  let found = known.get(folder);
  if (!found) {
    found = git(folder, ["rev-parse", "--show-toplevel"]).then(text => text.trim() || undefined, () => undefined);
    known.set(folder, found);
  }
  return found;
}

/** `git diff --numstat -z` entries: a path (the new one of a rename) and its counts; a binary file has none. */
function numstat(text: string): Map<string, { added?: number; removed?: number }> {
  const counts = new Map<string, { added?: number; removed?: number }>();
  const parts = text.split("\0");
  for (let index = 0; index < parts.length; index++) {
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[index]!);
    if (!match) continue;
    let path = match[3]!;
    // A rename gives an empty path and then its old and new paths.
    if (!path) { path = parts[index + 2] ?? ""; index += 2; }
    if (!path) continue;
    counts.set(path, match[1] === "-" ? {} : { added: Number(match[1]), removed: Number(match[2]) });
  }
  return counts;
}

/** Each path with the lines its working tree adds and removes against HEAD; a new untracked file counts all its lines. */
export async function helperChangeCounts(roots: readonly string[], paths: readonly string[]): Promise<readonly HelperChangeCount[]> {
  const known = new Map<string, Promise<string | undefined>>();
  const located = await Promise.all(paths.map(async path => {
    const file = await projectFile(roots, path);
    return { path, file, repository: file ? await repositoryOf(file, known) : undefined };
  }));
  const byRepository = new Map<string, { path: string; relative: string }[]>();
  for (const entry of located) {
    if (!entry.file || !entry.repository) continue;
    const name = relative(entry.repository, entry.file).split(sep).join("/");
    if (!name || name.startsWith("../")) continue;
    byRepository.set(entry.repository, [...(byRepository.get(entry.repository) ?? []), { path: entry.path, relative: name }]);
  }
  const counts = new Map<string, { added?: number; removed?: number }>();
  await Promise.all([...byRepository].map(async ([repository, files]) => {
    const names = files.map(file => file.relative);
    const [changed, untracked] = await Promise.all([
      git(repository, ["diff", "--numstat", "-z", "HEAD", "--", ...names]).then(numstat, () => new Map<string, { added?: number; removed?: number }>()),
      git(repository, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...names]).then(text => new Set(text.split("\0").filter(Boolean)), () => new Set<string>())
    ]);
    await Promise.all(files.map(async file => {
      const found = changed.get(file.relative);
      if (found) { counts.set(file.path, found); return; }
      if (!untracked.has(file.relative)) return;
      try {
        const full = resolve(repository, file.relative);
        if ((await stat(full)).size > COUNTED_BYTES) return;
        const text = await readFile(full, "utf8");
        counts.set(file.path, { added: text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0, removed: 0 });
      } catch { /* A file gone since the listing has no count. */ }
    }));
  }));
  return paths.map(path => ({ path, ...counts.get(path) }));
}

/** The git extension's read-only URI of a file at a revision (its `toGitUri`), which `vscode.diff` shows on the left. */
function gitUri(file: string, ref: string): vscode.Uri {
  return vscode.Uri.file(file).with({ scheme: "git", query: JSON.stringify({ path: file, ref }) });
}

/** Opens one changed file: a diff against HEAD when its working tree differs, else the file (or HEAD's copy of a deleted one). */
export async function openHelperChange(roots: readonly string[], path: string): Promise<void> {
  const file = await projectFile(roots, path);
  if (!file) throw new Error(localize("helper.change.missing", path));
  const present = await exists(file);
  const repository = await repositoryOf(file, new Map());
  const name = repository ? relative(repository, file).split(sep).join("/") : "";
  const inHead = Boolean(repository && name && !name.startsWith("../")
    && await git(repository, ["cat-file", "-e", "HEAD:" + name]).then(() => true, () => false));
  const changed = inHead && present && await git(repository!, ["diff", "--quiet", "HEAD", "--", name]).then(() => false, () => true);
  if (changed) {
    await vscode.commands.executeCommand("vscode.diff", gitUri(file, "HEAD"), vscode.Uri.file(file),
      `${basename(file)} (HEAD ↔ ${localize("helper.change.workingTree")})`, { preview: true });
  } else if (present) {
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(file), { preview: true });
  } else if (inHead) {
    await vscode.commands.executeCommand("vscode.open", gitUri(file, "HEAD"), { preview: true });
  } else throw new Error(localize("helper.change.missing", path));
}
