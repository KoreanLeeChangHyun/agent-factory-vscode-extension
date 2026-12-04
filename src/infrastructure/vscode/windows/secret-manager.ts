import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { localize } from "../../../common/localization";
import { parseClientMessage } from "../../../protocol/validator";
import type { HostMessage, VariablesSection } from "../../../protocol/messages";
import type { SecretBroker } from "../brokers/secret-broker";
import { PromptShortcutError, type PromptShortcutStore } from "../settings/prompt-shortcut-store";
import { createLoadingWebviewPanel, withPageLoader } from "../webview-loading";

/** Opens the page from the command palette, the agents view and the control center home. */
export const SECRET_MANAGER_COMMAND = "agentFactory.secureValues.manage";
/** Challenges from this page are bound to this owner, never to a chat panel. */
const OWNER = "secret-manager";

/**
 * The Variables page (formerly the secure key page; Human 2026-11-15, message c06d8830): one editor tab with two tabs,
 * the Human's prompt shortcuts ("/", user-wide) and this workspace's secure keys ("$", names and times only). Key values
 * only travel sealed from the page to the extension host, exactly like the chat's secure input. Shortcuts use the same
 * store as every chat, so a change on either side reaches the other at once.
 */
export class SecretManagerWindow {
  private static panel: vscode.WebviewPanel | undefined;
  /** A tab asked for while the page was not loaded; it is shown once the page asks for its first data. */
  private static pendingSection: VariablesSection | undefined;

  /** Without a section the page opens the tab last viewed. */
  public static async open(extensionUri: vscode.Uri, broker: SecretBroker, shortcuts: PromptShortcutStore, section?: VariablesSection): Promise<void> {
    if (this.panel) {
      const panel = this.panel;
      // A hidden tab reloads its page when revealed (retainContextWhenHidden is off), so the tab waits for that load.
      if (section && panel.visible) void panel.webview.postMessage({ type: "variables.section", section } satisfies HostMessage).then(undefined, () => undefined);
      else this.pendingSection = section;
      panel.reveal(vscode.ViewColumn.Active);
      return;
    }
    this.pendingSection = section;
    const panel = createLoadingWebviewPanel("agentFactory.secureValues", localize("secretManager.title"), vscode.ViewColumn.Active, {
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
    const deliverSection = () => {
      const pending = this.pendingSection;
      this.pendingSection = undefined;
      if (pending) post({ type: "variables.section", section: pending });
    };
    const subscriptions = [
      broker.onDidChange(list),
      shortcuts.onDidChange(items => post({ type: "promptShortcuts.result", shortcuts: items })),
      panel.webview.onDidReceiveMessage(async raw => {
        const message = parseClientMessage(raw);
        switch (message?.type) {
          case "secret.list":
            deliverSection();
            list();
            break;
          case "promptShortcuts.list":
            deliverSection();
            post({ type: "promptShortcuts.result", shortcuts: await shortcuts.list() });
            break;
          case "promptShortcuts.save":
          case "promptShortcuts.delete": {
            // The same store, rules and messages as the chat's "/" editor; the change event updates every chat.
            const action = message.type === "promptShortcuts.save" ? "save" as const : "delete" as const;
            const id = message.type === "promptShortcuts.save" ? message.shortcut.id : message.id;
            try {
              if (message.type === "promptShortcuts.save") await shortcuts.save(message.shortcut);
              else await shortcuts.delete(message.id, message.revision);
              post({ type: "promptShortcuts.result", shortcuts: await shortcuts.list(), action, id });
            } catch (error) {
              post({ type: "promptShortcuts.result", shortcuts: await shortcuts.list(), action, id,
                error: error instanceof Error ? error.message : String(error), ...(error instanceof PromptShortcutError ? { code: error.code } : {}) });
            }
            break;
          }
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
      if (this.panel === panel) { this.panel = undefined; this.pendingSection = undefined; }
    });
    panel.webview.html = await render(panel.webview, extensionUri);
  }
}

async function render(webview: vscode.Webview, extensionUri: vscode.Uri): Promise<string> {
  const template = Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, "templates", "secret-manager.html"))).toString("utf8");
  const uri = (...path: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "static", ...path)).toString();
  const nonce = randomBytes(24).toString("base64url");
  const replacements: Readonly<Record<string, string>> = {
    "{{hostLanguage}}": vscode.env.language,
    "{{cspSource}}": webview.cspSource,
    "{{nonce}}": nonce,
    "{{styleUri}}": uri("css", "secret-manager.css"),
    "{{focusScriptUri}}": uri("js", "focus-modality.js"),
    "{{localizationScriptUri}}": uri("js", "localization.js"),
    "{{sealScriptUri}}": uri("js", "seal-for-host.js"),
    "{{helpTipScriptUri}}": uri("js", "shared", "components", "help-tip.js"),
    "{{scriptUri}}": uri("js", "secret-manager.js")
  };
  return withPageLoader(Object.entries(replacements).reduce((html, [placeholder, value]) => html.replaceAll(placeholder, escapeAttribute(value)), template), nonce, webview);
}

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
