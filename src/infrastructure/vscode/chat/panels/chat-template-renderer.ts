import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import { withPageLoader } from "../../webview-loading";

export class ChatTemplateRenderer {
  public constructor(private readonly extensionUri: vscode.Uri) {}

  public get localResourceRoots(): readonly vscode.Uri[] {
    return [vscode.Uri.joinPath(this.extensionUri, "static")];
  }

  public async render(webview: vscode.Webview, templateName: "chat.html" | "control-center.html" = "chat.html", options: { readonly controlView?: string; readonly nonce?: string;
    /** The welcome art shown before the view initializes: a new soloist chat opens with its own art, not the Conductor's. */
    readonly initialRole?: "conductor" | "performer";
    readonly embedded?: { readonly chatId: string; readonly state: unknown; readonly writable: boolean } } = {}): Promise<string> {
    const settingsHome = templateName === "control-center.html" && options.controlView === "home";
    const templateUri = vscode.Uri.joinPath(this.extensionUri, "templates", settingsHome ? "chat.html" : templateName);
    let template = Buffer.from(await vscode.workspace.fs.readFile(templateUri)).toString("utf8");
    const home = templateName === "control-center.html" ? Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(this.extensionUri, "templates", "control-home.html"))).toString("utf8") : "";
    template = template.replaceAll("{{homeContent}}", home);
    const nonce = options.nonce ?? randomBytes(24).toString("base64url");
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
      "{{settingsHome}}": settingsHome ? "true" : "false",
      "{{controlView}}": options.controlView ?? "",
      "{{initialRole}}": options.initialRole ?? "conductor",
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

    let html = Object.entries(replacements).reduce(
      (html, [placeholder, value]) => html.replaceAll(placeholder, escapeAttribute(value)),
      template
    );
    if (options.embedded) {
      // Session state is source data: never substitute template tokens inside drafts or transcripts.
      const bootstrap = JSON.stringify(options.embedded).replaceAll("<", "\\u003c");
      const scripts = escapeAttribute(replacements["{{chatModuleBaseUri}}"]!);
      const styles = escapeAttribute(replacements["{{chatStyleBaseUri}}"]!);
      html = html.replace("</head>", `<link rel="stylesheet" href="${styles}/work-chat.css" /></head>`)
        .replace("<head>", `<head><script id="work-chat-bootstrap" type="application/json" nonce="${escapeAttribute(nonce)}">${bootstrap}</script><script nonce="${escapeAttribute(nonce)}" src="${scripts}/work-chat-api.js"></script>`);
    }
    // The tab's loading screen continues in the page until its first data is drawn. An embedded chat opens later
    // inside another page, so it counts toward the slow notice from its own start, not from that page's tab.
    return withPageLoader(html, nonce, options.embedded ? undefined : webview);
  }
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
