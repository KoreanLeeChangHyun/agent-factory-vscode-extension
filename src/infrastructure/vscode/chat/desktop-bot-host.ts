/** Extension Host side of the single desktop bot. Chat webviews (always on the user's PC) hold the
 *  loopback link; the host only describes each chat, routes "open this chat" back to its panel and,
 *  when it runs on the user's own desktop, may start the locally installed bot app. */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import * as vscode from "vscode";
import {
  DESKTOP_BOT_CALLBACK_PATH, DESKTOP_BOT_PORT, desktopBotCallbackClient, planDesktopBotLaunch,
  type DesktopBotClientMessage, type DesktopBotConfigMessage, type DesktopBotHostMessage
} from "../../../modules/chat/desktop-bot";

interface DesktopBotPanel {
  readonly panel: vscode.WebviewPanel;
  disposed?: boolean;
}

export class DesktopBotHost {
  private readonly clientIds = new WeakMap<vscode.WebviewPanel, string>();
  private readonly connected = new WeakMap<vscode.WebviewPanel, boolean>();

  public constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly panels: () => Iterable<DesktopBotPanel>,
    private readonly post: (panel: vscode.WebviewPanel, message: DesktopBotHostMessage) => Promise<void>,
    private readonly log: (event: string, detail?: Record<string, unknown>) => void = () => {}
  ) {}

  private clientId(panel: vscode.WebviewPanel): string {
    let id = this.clientIds.get(panel);
    if (!id) { id = "chat-" + randomBytes(9).toString("base64url"); this.clientIds.set(panel, id); }
    return id;
  }

  /** VS Code routes this URI to the window that created it and brings that window forward. */
  private async callbackUri(clientId: string): Promise<string | undefined> {
    try {
      const uri = vscode.Uri.parse(`${vscode.env.uriScheme}://${this.context.extension.id}${DESKTOP_BOT_CALLBACK_PATH}`).with({ query: "client=" + clientId });
      return (await vscode.env.asExternalUri(uri)).toString(true);
    } catch (error) {
      this.log("desktopBot.callback.unavailable", { message: error instanceof Error ? error.message : String(error) });
      return undefined;
    }
  }

  public async config(managed: DesktopBotPanel): Promise<DesktopBotConfigMessage> {
    const clientId = this.clientId(managed.panel);
    const folder = vscode.workspace.workspaceFolders?.[0];
    return {
      type: "desktopBot.config",
      // Browser-hosted VS Code cannot reach a loopback app from its webview origin.
      // Keep the settings link alive when bots are turned off, so the desktop can hide and
      // later show again. The webview reports the user's bot visibility separately.
      enabled: vscode.env.uiKind === vscode.UIKind.Desktop,
      port: DESKTOP_BOT_PORT,
      clientId,
      title: managed.panel.title,
      workspace: vscode.workspace.name ?? (folder ? basename(folder.uri.path) : ""),
      host: vscode.env.remoteName ?? "local",
      callbackUri: await this.callbackUri(clientId)
    };
  }

  /** Never throws: the desktop link is optional and must not interrupt chat initialization. */
  public async sendConfig(managed: DesktopBotPanel): Promise<void> {
    try {
      if (!managed.disposed) await this.post(managed.panel, await this.config(managed));
    } catch (error) {
      this.log("desktopBot.config.failed", { message: error instanceof Error ? error.message : String(error) });
    }
  }

  public async refresh(): Promise<void> {
    await Promise.all([...this.panels()].map(managed => this.sendConfig(managed)));
  }

  public handleMessage(managed: DesktopBotPanel, message: DesktopBotClientMessage): void {
    if (message.type === "desktopBot.reveal") {
      this.log("desktopBot.reveal", { client: this.clientIds.get(managed.panel) });
      if (!managed.disposed) managed.panel.reveal(managed.panel.viewColumn, false);
    } else {
      this.connected.set(managed.panel, message.connected);
      this.log("desktopBot.status", { client: this.clientIds.get(managed.panel), connected: message.connected, visible: message.visible });
    }
  }

  /** `<scheme>://<extension>/desktop-bot/open?client=<id>` from the bot app. */
  public handleUri(uri: vscode.Uri): boolean {
    const client = desktopBotCallbackClient(uri.path, uri.query);
    if (!client) return false;
    const managed = [...this.panels()].find(item => !item.disposed && this.clientIds.get(item.panel) === client);
    this.log("desktopBot.callback", { client, found: !!managed });
    if (managed) managed.panel.reveal(managed.panel.viewColumn, false);
    return true;
  }

  public async command(action: "show" | "hide"): Promise<void> {
    // Any linked chat can relay the command: there is only one bot on this desktop.
    const linked = [...this.panels()].find(item => !item.disposed && this.connected.get(item.panel));
    if (linked) {
      await this.post(linked.panel, { type: "desktopBot.command", action });
      return;
    }
    if (action === "hide") return;
    const appDir = join(this.context.extensionPath, "desktop-bot");
    const plan = planDesktopBotLaunch({
      remoteName: vscode.env.remoteName,
      uiKind: vscode.env.uiKind === vscode.UIKind.Desktop ? "desktop" : "web",
      appDir,
      electron: localElectron(appDir)
    });
    this.log("desktopBot.launch", { plan: plan.kind, reason: plan.kind === "guide" ? plan.reason : undefined });
    if (plan.kind === "spawn") {
      const environment = { ...process.env };
      // The Extension Host itself is Electron in Node mode; the bot must start as a normal Electron app.
      delete environment.ELECTRON_RUN_AS_NODE;
      const child = spawn(plan.executable, [plan.appDir], { cwd: plan.appDir, env: environment, detached: true, stdio: "ignore", windowsHide: false });
      const started = Date.now();
      child.once("exit", code => {
        // The single-instance guard exits a duplicate quickly with 0; anything else is a failed start.
        if (code !== 0 && Date.now() - started < 10_000) void this.guide("not-installed");
      });
      child.once("error", () => void this.guide("not-installed"));
      child.unref();
      return;
    }
    await this.guide(plan.reason);
  }

  private async guide(reason: "remote" | "web" | "not-installed"): Promise<void> {
    const ko = vscode.env.language.toLowerCase().startsWith("ko");
    const text = {
      remote: ko ? "원격 작업 공간에서는 데스크톱 봇을 서버에서 실행하지 않습니다. 화면이 있는 PC에서 desktop-bot 앱을 실행하면 이 채팅이 자동으로 연결됩니다."
        : "A remote workspace never starts the desktop bot on the server. Start the desktop-bot app on the PC that shows VS Code; this chat connects automatically.",
      web: ko ? "브라우저용 VS Code에서는 데스크톱 봇에 연결할 수 없습니다." : "VS Code for the Web cannot connect to the desktop bot.",
      "not-installed": ko ? "데스크톱 봇 앱을 시작하지 못했습니다. desktop-bot 실행 안내를 확인해 주세요."
        : "The desktop bot app could not start. See the desktop-bot setup guide."
    }[reason];
    const open = ko ? "실행 안내 열기" : "Open guide";
    const readme = vscode.Uri.joinPath(this.context.extensionUri, "desktop-bot", "README.md");
    const hasGuide = existsSync(readme.fsPath);
    const choice = await vscode.window.showInformationMessage(text, ...(hasGuide && reason !== "web" ? [open] : []));
    if (choice === open) await vscode.commands.executeCommand("markdown.showPreview", readme);
  }
}

/** Electron installed by `npm install` in desktop-bot (its package writes the binary path to path.txt). */
function localElectron(appDir: string): string | undefined {
  try {
    const relative = readFileSync(join(appDir, "node_modules", "electron", "path.txt"), "utf8").trim();
    const executable = join(appDir, "node_modules", "electron", "dist", relative);
    return relative && existsSync(executable) ? executable : undefined;
  } catch {
    return undefined;
  }
}
