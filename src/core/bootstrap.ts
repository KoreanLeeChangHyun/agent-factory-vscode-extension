import * as vscode from "vscode";
import { AgentSidebar } from "../infrastructure/vscode/windows/agent-sidebar";
import { createContainer } from "./container";
import { ChatPanelSerializer } from "../infrastructure/vscode/chat/chat-panel-serializer";
import { LoadingAnimationGallery } from "../infrastructure/vscode/windows/loading-animation-gallery";
import { ArchifyEditor } from "../infrastructure/vscode/windows/archify-editor";
import { CONTROL_CENTER_VIEW_TYPE } from "../infrastructure/vscode/windows/control-center-window";
import { installDiagnosticsLog } from "../infrastructure/vscode/diagnostics-log";
import { describeError } from "../common/diagnostics";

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
  ArchifyEditor.register(context);

  context.subscriptions.push(
    container.chatPanels,
    new AgentSidebar(context, container.chatPanels),
    command("agentFactory.mainChat.open", () => container.chatPanels.openDraft()),
    command("agentFactory.mainChat.resume", () => container.chatPanels.requestResume()),
    command("agentFactory.mainChat.rename", () => container.chatPanels.renameActive()),
    command("agentFactory.mainChat.clearConversation", () => container.chatPanels.clearActiveConversation()),
    command("agentFactory.loadingAnimations.preview", () => LoadingAnimationGallery.open(context.extensionUri)),
    command("agentFactory.diagnostics.open", () => log.open()),
    vscode.window.registerWebviewPanelSerializer(
      container.chatPanels.viewType,
      new ChatPanelSerializer(container.chatPanels)
    ),
    // Restores control center tabs that were open at reload/restart; tabs the user closed are not in VS Code's layout.
    vscode.window.registerWebviewPanelSerializer(CONTROL_CENTER_VIEW_TYPE, {
      deserializeWebviewPanel: (panel, state) => container.chatPanels.reviveControlCenter(panel, state)
    })
  );
  // Let a command that activated the extension open its requested chat first.
  const startup = setTimeout(() => { void container.chatPanels.openStartup().catch(error => log.diagnostics.warn("startup.chat.failed", { error: describeError(error) })); }, 0);
  context.subscriptions.push(new vscode.Disposable(() => clearTimeout(startup)));
}
