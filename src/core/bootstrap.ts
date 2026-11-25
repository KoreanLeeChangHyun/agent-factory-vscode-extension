import * as vscode from "vscode";
import { AgentSidebar } from "../infrastructure/vscode/windows/agent-sidebar";
import { createContainer } from "./container";
import { ChatPanelSerializer } from "../infrastructure/vscode/chat/chat-panel-serializer";
import { LoadingAnimationGallery } from "../infrastructure/vscode/windows/loading-animation-gallery";
import { SECRET_MANAGER_COMMAND } from "../infrastructure/vscode/windows/secret-manager";
import { ArchifyEditor } from "../infrastructure/vscode/windows/archify-editor";
import { CONTROL_CENTER_VIEW_TYPE } from "../infrastructure/vscode/windows/control-center-window";
import { installDiagnosticsLog } from "../infrastructure/vscode/diagnostics-log";
import { addDiagnosticsListener, describeError } from "../common/diagnostics";
import { DebugBridge, DEBUG_BRIDGE_DIRECTORY } from "../infrastructure/vscode/chat/debug-bridge";
import { join } from "node:path";
import { registerServiceAuthentication } from "../infrastructure/vscode/settings/service-authentication";

export function bootstrap(context: vscode.ExtensionContext): void {
  const log = installDiagnosticsLog(context);
  const diagnostics = log.diagnostics.child("host.commands");
  /** Every command invocation and its outcome is recorded; errors are rethrown for VS Code to show. */
  const command = (id: string, run: () => Promise<void>) => vscode.commands.registerCommand(id, async () => {
    const started = Date.now();
    diagnostics.info("command.invoked", { id });
    try { await run(); diagnostics.debug("command.completed", { id, durationMs: Date.now() - started }); }
    catch (error) { diagnostics.error("command.failed", { id, durationMs: Date.now() - started, error: describeError(error) }); throw error; }
  });
  const container = createContainer(context);
  const serviceAuthentication = registerServiceAuthentication(context);
  ArchifyEditor.register(context);

  context.subscriptions.push(
    container.chatPanels,
    new AgentSidebar(context, container.chatPanels),
    command("agentFactory.mainChat.open", () => container.chatPanels.openDraft()),
    command("agentFactory.mainChat.toggleConductor", () => container.chatPanels.setConductorEnabled(true)),
    command("agentFactory.mainChat.toggleConductorOff", () => container.chatPanels.setConductorEnabled(false)),
    command("agentFactory.mainChat.resume", () => container.chatPanels.requestResume()),
    command("agentFactory.mainChat.rename", () => container.chatPanels.renameActive()),
    command("agentFactory.mainChat.clearConversation", () => container.chatPanels.clearActiveConversation()),
    command(SECRET_MANAGER_COMMAND, () => container.chatPanels.openSecretManager()),
    command("agentFactory.loadingAnimations.preview", () => LoadingAnimationGallery.open(context.extensionUri)),
    command("agentFactory.diagnostics.open", () => log.open()),
    command("agentFactory.desktopBot.show", () => container.chatPanels.desktopBot.command("show")),
    command("agentFactory.desktopBot.hide", () => container.chatPanels.desktopBot.command("hide")),
    // The desktop bot opens <scheme>://<this extension>/desktop-bot/open; VS Code routes it to the chat's own window.
    vscode.window.registerUriHandler({ handleUri: uri => {
      if (uri.path === "/login/callback") serviceAuthentication.authentication.acceptCallback(uri.toString());
      else container.chatPanels.desktopBot.handleUri(uri);
    } }),
    vscode.window.registerWebviewPanelSerializer(
      container.chatPanels.viewType,
      new ChatPanelSerializer(container.chatPanels)
    ),
    // Restores control center tabs that were open at reload/restart; tabs the user closed are not in VS Code's layout.
    vscode.window.registerWebviewPanelSerializer(CONTROL_CENTER_VIEW_TYPE, {
      deserializeWebviewPanel: (panel, state) => container.chatPanels.reviveControlCenter(panel, state)
    })
  );
  // Development host only: an agent tests a designated chat through files under <globalStorage>/debug-bridge.
  if (context.extensionMode === vscode.ExtensionMode.Development) {
    const root = context.globalStorageUri;
    const bridge = new DebugBridge(join(root.scheme === "vscode-userdata" ? vscode.Uri.file(root.fsPath).fsPath : root.fsPath, DEBUG_BRIDGE_DIRECTORY),
      container.chatPanels.debugHost());
    container.chatPanels.debugTap = bridge;
    const removeListener = addDiagnosticsListener(event => bridge.diagnostic(event));
    context.subscriptions.push(new vscode.Disposable(() => { removeListener(); bridge.dispose(); container.chatPanels.debugTap = undefined; }));
    void bridge.start().catch(error => log.diagnostics.warn("debug.bridge.failed", { error: describeError(error) }));
  }
  // Let a command that activated the extension open its requested chat first.
  const startup = setTimeout(() => { void container.chatPanels.openStartup().catch(error => log.diagnostics.warn("startup.chat.failed", { error: describeError(error) })); }, 0);
  // After visible tabs had time to revive, chats with messages still waiting resume in the background.
  const resume = setTimeout(() => { void container.chatPanels.resumePendingQueues().catch(error => log.diagnostics.warn("queue.resume.failed", { error: describeError(error) })); }, 5_000);
  // A project keeps one conductor chat: a designation lost with the workspace state is restored, and a duplicate is demoted.
  const conductor = setTimeout(() => { void container.chatPanels.repairConductorChats().catch(error => log.diagnostics.warn("conductor.repair.failed", { error: describeError(error) })); }, 5_000);
  context.subscriptions.push(new vscode.Disposable(() => { clearTimeout(startup); clearTimeout(resume); clearTimeout(conductor); }));
}
