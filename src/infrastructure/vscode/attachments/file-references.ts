/**
 * The host side of the composer's "@" file references (design-main-chat 27.4).
 *
 * "@" lists the working directory's files the way Claude Code does: ripgrep (`rg --files --hidden`, honouring .gitignore,
 * here the copy bundled with VS Code), else `git ls-files`, else VS Code's file search. Folders come from the file paths.
 * The webview filters the list itself; a list is reused for 30 seconds per folder.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as vscode from "vscode";

export interface FileReferenceList {
  readonly files: readonly string[];
  readonly directories: readonly string[];
  readonly error?: string;
}

const REUSE_MS = 30_000;
const lists = new Map<string, { readonly at: number; readonly list: Promise<FileReferenceList> }>();

/** The working directory's files and folders, relative and with "/" separators. */
export function listFileReferences(root: string): Promise<FileReferenceList> {
  const cached = lists.get(root);
  if (cached && Date.now() - cached.at < REUSE_MS) return cached.list;
  const list = readList(root);
  lists.set(root, { at: Date.now(), list });
  void list.catch(() => lists.delete(root));
  return list;
}

async function readList(root: string): Promise<FileReferenceList> {
  let files: string[] | undefined;
  let error: string | undefined;
  for (const source of [ripgrepFiles, gitFiles, workspaceFiles]) {
    try {
      files = await source(root);
      if (files) break;
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
    }
  }
  if (!files) return { files: [], directories: [], ...(error ? { error } : {}) };
  const normalized = [...new Set(files.map(file => file.replaceAll("\\", "/").replace(/^\.\//, "")).filter(Boolean))].sort();
  const directories = new Set<string>();
  for (const file of normalized) {
    const parts = file.split("/");
    for (let index = 1; index < parts.length; index += 1) directories.add(parts.slice(0, index).join("/") + "/");
  }
  return { files: normalized, directories: [...directories].sort() };
}

function run(command: string, args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, [...args], { cwd, maxBuffer: 256 * 1024 * 1024, windowsHide: true, encoding: "utf8" }, (failure, stdout) => {
      if (failure && !stdout) reject(failure);
      else resolve(stdout);
    });
  });
}

/** VS Code ships ripgrep with its search; this finds that copy. */
function bundledRipgrep(): string | undefined {
  const name = process.platform === "win32" ? "rg.exe" : "rg";
  const appRoot = vscode.env.appRoot;
  if (!appRoot) return undefined;
  return [join(appRoot, "node_modules", "@vscode", "ripgrep", "bin", name), join(appRoot, "node_modules.asar.unpacked", "@vscode", "ripgrep", "bin", name)]
    .find(candidate => existsSync(candidate));
}

async function ripgrepFiles(root: string): Promise<string[] | undefined> {
  const rg = bundledRipgrep();
  if (!rg) return undefined;
  const output = await run(rg, ["--files", "--hidden", "--glob", "!.git", "--no-messages"], root);
  return output.split(/\r?\n/).filter(Boolean);
}

async function gitFiles(root: string): Promise<string[] | undefined> {
  const output = await run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], root);
  const files = output.split("\0").filter(Boolean);
  return files.length ? files : undefined;
}

async function workspaceFiles(root: string): Promise<string[]> {
  const base = vscode.Uri.file(root);
  const found = await vscode.workspace.findFiles(new vscode.RelativePattern(base, "**/*"), "**/{.git,node_modules}/**");
  return found.filter(uri => uri.fsPath.startsWith(root)).map(uri => uri.fsPath.slice(root.length).replace(/^[\\/]/, ""));
}
