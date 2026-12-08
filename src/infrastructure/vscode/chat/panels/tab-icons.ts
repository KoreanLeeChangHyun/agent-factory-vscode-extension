import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rename } from "node:fs/promises";
import { extname, join } from "node:path";
import * as vscode from "vscode";
import { FRAME_COUNT } from "./running-title";

/**
 * A tab that needs the Human (research 2026-12-08 #5): "asking" while the chat waits for an answer, "unseen" when a run
 * ended while the tab was not the active one, until it is shown. The role icon gets a small dot in a theme chart colour.
 */
export type TabAttention = "asking" | "unseen";
const ATTENTION_ICONS = ["conductor", "soloist"].flatMap(role => ["asking", "unseen"].flatMap(attention =>
  ["light", "dark"].map(theme => `tab-${role}-${attention}-${theme}.svg`)));

// agent-factory.png stays for tabs restored with the icon saved before role icons existed.
export const TAB_ICON_FILES = ["agent-factory.png", "tab-conductor.svg", "tab-soloist.svg", "tab-soloist-light.svg", "control-flow-light.svg", "control-flow-dark.svg", ...ATTENTION_ICONS, ...Array.from({ length: FRAME_COUNT }, (_, frame) => `loading-squares-${frame}.svg`)];

/** The idle tab icon names the chat's role, with the attention dot when the tab needs the Human. */
export function idleTabIcon(chatRole: "main" | "work" | "verification" | undefined, reported?: "conductor" | "performer", attention?: TabAttention): string {
  const role = (reported ?? ((chatRole ?? "main") === "main" ? "conductor" : "performer")) === "conductor" ? "conductor" : "soloist";
  return attention ? `tab-${role}-${attention}.svg` : `tab-${role}.svg`;
}

/** The attention a tab shows: an open question first, then an unseen finished run. */
export function tabAttention(panel: { readonly tabAsking?: boolean; readonly tabUnseen?: boolean }): TabAttention | undefined {
  if (panel.tabAsking) return "asking";
  return panel.tabUnseen ? "unseen" : undefined;
}

/** Where the tab icons live and the stored file name of each bundled icon. */
export interface TabIconSet {
  root: vscode.Uri;
  files: Readonly<Record<string, string>>;
}

/** Share the Work tab's conductor asset and the editor tabs' light/dark palette. */
export function resolveTabIcon(icons: TabIconSet, name: string): vscode.Uri | { light: vscode.Uri; dark: vscode.Uri } {
  const file = (bundled: string) => vscode.Uri.joinPath(icons.root, icons.files[bundled] ?? bundled);
  if (name === "tab-conductor.svg") return { light: file("control-flow-light.svg"), dark: file("control-flow-dark.svg") };
  if (name === "tab-soloist.svg") return { light: file("tab-soloist-light.svg"), dark: file(name) };
  if (/^tab-(conductor|soloist)-(asking|unseen)\.svg$/.test(name)) return { light: file(name.replace(/\.svg$/, "-light.svg")), dark: file(name.replace(/\.svg$/, "-dark.svg")) };
  return file(name);
}

/** The stored name carries the content hash: the workbench caches icons by URI, and builds sharing storage keep their own copy. */
export function storedTabIconName(name: string, content: Buffer): string {
  const extension = extname(name);
  return `${name.slice(0, name.length - extension.length)}.${createHash("sha256").update(content).digest("hex").slice(0, 12)}${extension}`;
}

/**
 * VS Code restores background webview tabs with the icon URI saved at shutdown and revives
 * them only when shown. Bundled URIs contain the extension version, so an update that removes
 * the previous folder leaves those tabs without an icon; global storage survives updates.
 * Earlier stored files stay so tabs restored with their URIs keep an icon until revived.
 */
export async function prepareTabIcons(extensionUri: vscode.Uri, storageUri: vscode.Uri | undefined): Promise<TabIconSet> {
  const bundled = vscode.Uri.joinPath(extensionUri, "static", "images");
  if (!storageUri) return { root: bundled, files: {} };
  try {
    const stable = vscode.Uri.joinPath(storageUri, "tab-icons");
    await mkdir(stable.fsPath, { recursive: true });
    const files: Record<string, string> = {};
    for (const name of TAB_ICON_FILES) {
      const source = join(bundled.fsPath, name), expected = await readFile(source);
      files[name] = storedTabIconName(name, expected);
      const target = join(stable.fsPath, files[name]);
      if (await readFile(target).then(current => current.equals(expected), () => false)) continue;
      const temporary = `${target}.${process.pid}.tmp`;
      await copyFile(source, temporary);
      await rename(temporary, target);
    }
    return { root: stable, files };
  } catch {
    return { root: bundled, files: {} };
  }
}
