import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import type { HostDialogRequest } from "../../../protocol/features/brokers";
export type { HostDialogRequest } from "../../../protocol/features/brokers";

/**
 * Shows Host-initiated confirmations inside an Agent Factory Webview so they
 * follow its theme. Native modal dialogs cannot be styled; they remain the
 * fallback when no ready Agent Factory Webview is visible.
 */
export class HostDialogs {
  private readonly panels = new Set<vscode.WebviewPanel>();
  private readonly pending = new Map<string, (confirmed: boolean) => void>();

  /** Webviews register after their script reported client.ready; disposed ones are pruned on use. */
  public register(panel: vscode.WebviewPanel): void {
    this.panels.add(panel);
  }

  private visiblePanels(): vscode.WebviewPanel[] {
    return [...this.panels].filter(panel => {
      try { return panel.visible; }
      catch { this.panels.delete(panel); return false; }
    });
  }

  public respond(id: string, confirmed: boolean): void {
    const resolve = this.pending.get(id);
    if (!resolve) return;
    this.pending.delete(id);
    resolve(confirmed);
  }

  /** Resolves true only when the confirm button of this exact dialog was chosen. */
  public async show(request: HostDialogRequest): Promise<boolean> {
    const visible = this.visiblePanels();
    const panel = visible.find(candidate => candidate.active) ?? visible[0];
    if (panel) {
      const id = randomUUID();
      const result = new Promise<boolean>(resolve => this.pending.set(id, resolve));
      const disposed = panel.onDidDispose(() => this.respond(id, false));
      try {
        if (await panel.webview.postMessage({ type: "host.dialog", id, ...request })) {
          panel.reveal(undefined, false);
          return await result;
        }
      } catch {
        // An undeliverable Webview falls back to the native dialog below.
      } finally {
        disposed.dispose();
        this.pending.delete(id);
      }
    }
    const detail = request.detail ? { modal: true, detail: request.detail } : { modal: true };
    if (request.kind === "alert") {
      await vscode.window.showErrorMessage(request.message, detail);
      return false;
    }
    return await vscode.window.showWarningMessage(request.message, detail, request.confirmLabel) === request.confirmLabel;
  }
}

export const hostDialogs = new HostDialogs();
