import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { localize } from "../../../common/localization";
import { parseClientMessage } from "../../../protocol/validator";
import type { HostMessage } from "../../../protocol/messages";
import type { SecretBroker } from "../chat/secret-broker";

/** Opens the page from the command palette, the agents view and the control center home. */
export const SECRET_MANAGER_COMMAND = "agentFactory.secureValues.manage";
/** Challenges from this page are bound to this owner, never to a chat panel. */
const OWNER = "secret-manager";

/**
 * The secure key management page: one editor tab listing the workspace's registered keys
 * (names and times only) where the Human adds, replaces or deletes them. Values only travel
 * sealed from the page to the extension host, exactly like the chat's secure input.
 */
export class SecretManagerWindow {
  private static panel: vscode.WebviewPanel | undefined;

  public static async open(extensionUri: vscode.Uri, broker: SecretBroker): Promise<void> {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    const panel = vscode.window.createWebviewPanel("agentFactory.secureValues", localize("secretManager.title"), vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: false,
      localResourceRoots: [vscode.Uri.joinPath(extensionUri, "static")]
    });
    // The lock of the shared icon set, as on the settings tile (static/js/icon-set.js, scripts/generate-icons.mjs).
    const images = vscode.Uri.joinPath(extensionUri, "static", "images");
    panel.iconPath = { light: vscode.Uri.joinPath(images, "control-secrets-light.svg"), dark: vscode.Uri.joinPath(images, "control-secrets-dark.svg") };
    this.panel = panel;
    const post = (message: HostMessage) => { void panel.webview.postMessage(message).then(undefined, () => undefined); };
    const list = () => post({ type: "secret.entries", entries: broker.entries() });
    const subscriptions = [
      broker.onDidChange(list),
      panel.webview.onDidReceiveMessage(async raw => {
        const message = parseClientMessage(raw);
        switch (message?.type) {
          case "secret.list":
            list();
            break;
          case "secret.prepare":
            post({ type: "secret.challenge", id: message.id, publicKey: broker.challenge(OWNER, message.id) });
            break;
          case "secret.store": {
            let failed = false;
            try { await broker.store(OWNER, message.id, message.name, message); }
            catch { failed = true; }
            post({ type: "secret.stored", id: message.id, name: message.name, ...(failed ? { failed: true as const } : {}) });
            break;
          }
          case "secret.delete": {
            let failed = false;
            try { await broker.remove(message.name); }
            catch { failed = true; }
            post({ type: "secret.deleted", name: message.name, ...(failed ? { failed: true as const } : {}) });
            break;
          }
        }
      })
    ];
    panel.onDidDispose(() => {
      for (const subscription of subscriptions) subscription.dispose();
      if (this.panel === panel) this.panel = undefined;
    });
    panel.webview.html = await render(panel.webview, extensionUri);
  }
}

async function render(webview: vscode.Webview, extensionUri: vscode.Uri): Promise<string> {
  const template = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, "templates", "secret-manager.html"))).toString("utf8");
  const uri = (...path: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "static", ...path)).toString();
  const replacements: Readonly<Record<string, string>> = {
    "{{hostLanguage}}": vscode.env.language,
    "{{cspSource}}": webview.cspSource,
    "{{nonce}}": randomBytes(24).toString("base64url"),
    "{{styleUri}}": uri("css", "secret-manager.css"),
    "{{localizationScriptUri}}": uri("js", "localization.js"),
    "{{sealScriptUri}}": uri("js", "seal-for-host.js"),
    "{{scriptUri}}": uri("js", "secret-manager.js")
  };
  return Object.entries(replacements).reduce((html, [placeholder, value]) => html.replaceAll(placeholder, escapeAttribute(value)), template);
}

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
