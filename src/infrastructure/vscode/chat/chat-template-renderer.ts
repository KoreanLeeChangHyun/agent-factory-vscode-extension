import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

export class ChatTemplateRenderer {
  public constructor(private readonly extensionUri: vscode.Uri) {}

  public get localResourceRoots(): readonly vscode.Uri[] {
    return [vscode.Uri.joinPath(this.extensionUri, "static")];
  }

  public async render(webview: vscode.Webview, templateName: "chat.html" | "control-center.html" = "chat.html", options: { readonly controlView?: string } = {}): Promise<string> {
    const templateUri = vscode.Uri.joinPath(this.extensionUri, "templates", templateName);
    const template = Buffer.from(await vscode.workspace.fs.readFile(templateUri)).toString("utf8");
    const nonce = randomBytes(24).toString("base64url");
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "static", "css", "chat.css")
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "static", "js", "chat.js")
    );
    const markdownScriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "static", "vendor", "markdown-it.min.js")
    );
    const syntaxScriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "static", "vendor", "syntax-highlighter.js")
    );
    const iconUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, "static", "images", "agent-factory.svg")
    );
    const roleArtUri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "static", "images", name)).toString();

    const replacements: Readonly<Record<string, string>> = {
      "{{controlView}}": options.controlView ?? "",
    "{{localizationScriptUri}}": webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "static", "js", "localization.js")).toString(),
      "{{hostLanguage}}": vscode.env.language,
      "{{cspSource}}": webview.cspSource,
      "{{nonce}}": nonce,
      "{{styleUri}}": styleUri.toString(),
      "{{chatStyleBaseUri}}": webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "static", "css")).toString(),
      "{{scriptUri}}": scriptUri.toString(),
      "{{chatModuleBaseUri}}": webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "static", "js")).toString(),
      "{{markdownScriptUri}}": markdownScriptUri.toString(),
      "{{syntaxScriptUri}}": syntaxScriptUri.toString(),
      "{{ansiScriptUri}}": webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "static", "js", "ansi-renderer.js")).toString(),
      "{{executionReferencesScriptUri}}": webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "static", "js", "execution-references.js")).toString(),
      "{{iconUri}}": iconUri.toString(),
      "{{conductorArtUri}}": roleArtUri("role-conductor.svg"),
      "{{performerArtUri}}": roleArtUri("role-soloist.svg")
    };

    return Object.entries(replacements).reduce(
      (html, [placeholder, value]) => html.replaceAll(placeholder, escapeAttribute(value)),
      template
    );
  }
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
