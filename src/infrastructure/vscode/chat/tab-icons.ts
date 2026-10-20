import { copyFile, mkdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { FRAME_COUNT } from "./running-title";

// agent-factory.png stays for tabs restored with the icon saved before role icons existed.
export const TAB_ICON_FILES = ["agent-factory.png", "tab-conductor.svg", "tab-soloist.svg", ...Array.from({ length: FRAME_COUNT }, (_, frame) => `loading-squares-${frame}.svg`)];

/** The idle tab icon names the chat's role: an ensemble for the Conductor, a soloist for a performer. */
export function idleTabIcon(chatRole: "main" | "work" | "verification" | undefined, reported?: "conductor" | "performer"): string {
  return (reported ?? ((chatRole ?? "main") === "main" ? "conductor" : "performer")) === "conductor" ? "tab-conductor.svg" : "tab-soloist.svg";
}

/**
 * VS Code restores background webview tabs with the icon URI saved at shutdown and revives
 * them only when shown. Bundled URIs contain the extension version, so an update that removes
 * the previous folder leaves those tabs without an icon; global storage survives updates.
 */
export async function prepareTabIcons(extensionUri: vscode.Uri, storageUri: vscode.Uri | undefined): Promise<vscode.Uri> {
  const bundled = vscode.Uri.joinPath(extensionUri, "static", "images");
  if (!storageUri) return bundled;
  try {
    const stable = vscode.Uri.joinPath(storageUri, "tab-icons");
    await mkdir(stable.fsPath, { recursive: true });
    for (const name of TAB_ICON_FILES) {
      const source = join(bundled.fsPath, name), target = join(stable.fsPath, name);
      const expected = await readFile(source);
      if (await readFile(target).then(current => current.equals(expected), () => false)) continue;
      const temporary = `${target}.${process.pid}.tmp`;
      await copyFile(source, temporary);
      await rename(temporary, target);
    }
    return stable;
  } catch {
    return bundled;
  }
}
