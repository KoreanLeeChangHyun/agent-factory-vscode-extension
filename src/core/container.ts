import { localize } from "../common/localization";
import * as vscode from "vscode";
import { resolveStatusItems } from "./config/resolver";
import { ChatPanelManager } from "../infrastructure/vscode/chat/panels/chat-panel-manager";
import { ChatTemplateRenderer } from "../infrastructure/vscode/chat/panels/chat-template-renderer";
import { locateAgentFactoryExec } from "../infrastructure/agent-factory/plugin/plugin-locator";
import { AgentFactoryClient } from "../infrastructure/agent-factory/runtime/client/agent-client";
import { BackgroundJobs } from "../modules/helpers";
import { AsyncCache } from "../common/async-cache";
import { developmentPluginRoot, runtimeExecOverride } from "../infrastructure/agent-factory/plugin/development-plugin";
import { configureFactorySoftware, defaultPythonCommand } from "../infrastructure/agent-factory/providers/setup/process-environment";
import { affectsProviderPaths, affectsPluginUpdateMode, configuredDevelopmentPluginRoot, affectsFactoryPaths, effectiveFactoryPaths } from "../infrastructure/vscode/settings/provider-settings";

type RuntimeConnection = { readonly available: true; readonly client: AgentFactoryClient; readonly projectRoot: string } | { readonly available: false; readonly diagnostic: string };

export interface Container {
  readonly chatPanels: ChatPanelManager;
}

export function createContainer(context: vscode.ExtensionContext): Container {
  configureFactorySoftware(effectiveFactoryPaths());
  const requiredVersion: string = context.extension.packageJSON.version;
  const templateRenderer = new ChatTemplateRenderer(context.extensionUri);
  const connections = new AsyncCache<RuntimeConnection>(30_000, 4);
  // A connection is checked again after 30 s (the plugin may have moved, been updated or stopped running). While it is the
  // same plugin at the same path, the same client goes on after its check, so its read caches (run records, helper
  // progress, snapshot read positions, the runtime binding) are kept instead of being read again in full (performance J,
  // 2026-12-09: every 30 s a new client read the project's shown runs and sessions again, about 20 of each).
  const clients = new Map<string, { readonly execPath: string; readonly client: AgentFactoryClient }>();
  const connect = async (boundProjectRoot?: string): Promise<RuntimeConnection> => {
    const projectRoot = boundProjectRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!projectRoot) {
      return { available: false, diagnostic: localize("host.workspace.required") };
    }
    const isDevelopment = context.extensionMode === vscode.ExtensionMode.Development;
    const developmentRoot = developmentPluginRoot(isDevelopment, process.env, configuredDevelopmentPluginRoot());
    const configuredPath = runtimeExecOverride(isDevelopment, developmentRoot,
      vscode.workspace.getConfiguration("agentFactory.mainChat").get<string>("runtimeExecPath"));
    const pythonPath = effectiveFactoryPaths().python || defaultPythonCommand();
    const key = JSON.stringify([projectRoot, configuredPath, pythonPath, process.env.CODEX_HOME, process.env.PATH]);
    return connections.get(key, async () => {
      const location = await locateAgentFactoryExec({ configuredPath, requiredVersion });
      if (!location.available) return location;
      const kept = clients.get(key);
      const client = kept?.execPath === location.execPath ? kept.client : new AgentFactoryClient(location.execPath, projectRoot, pythonPath, undefined, async () => {
        const refreshed = await locateAgentFactoryExec({ configuredPath, requiredVersion });
        if (!refreshed.available) throw new Error(refreshed.diagnostic);
        return refreshed.execPath;
      }, undefined, developmentRoot);
      const diagnosis = await client.diagnose();
      if (!diagnosis.available) { clients.delete(key); return diagnosis; }
      clients.delete(key);
      clients.set(key, { execPath: location.execPath, client });
      if (clients.size > 4) clients.delete(clients.keys().next().value!);
      return { available: true, client, projectRoot };
    }, (connection) => connection.available);
  };
  // The plugin's background jobs (loop heal and sweep, result reports, owners' reservations) are called for each project
  // this host connected to (units E7, E9); the chat takes the reports and reservation starts a session's ledger receives.
  let panels: ChatPanelManager | undefined;
  const background = new BackgroundJobs(async projectRoot => {
    const connection = await connect(projectRoot);
    return connection.available ? connection.client : undefined;
  }, (projectRoot, outcome) => panels?.backgroundOutcome(projectRoot, outcome));
  context.subscriptions.push({ dispose: () => background.dispose() });
  const chatPanels = new ChatPanelManager(
    context,
    templateRenderer,
    () => resolveStatusItems(vscodeConfiguration()),
    async (boundProjectRoot?: string) => {
      const connection = await connect(boundProjectRoot);
      if (connection.available) background.track(connection.projectRoot);
      return connection;
    }
  );

  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
    if (affectsFactoryPaths(event)) {
      configureFactorySoftware(effectiveFactoryPaths());
      connections.deleteWhere(() => true);
      clients.clear();
      void chatPanels.refreshFactoryDependencies();
    }
    if (event.affectsConfiguration("agentFactory.mainChat.botsEnabled") || event.affectsConfiguration("agentFactory.mainChat.botPrompt")) void chatPanels.refreshBots();
    if (affectsProviderPaths(event)) void chatPanels.refreshProviders();
    if (affectsPluginUpdateMode(event)) void chatPanels.refreshProviders();
    if (event.affectsConfiguration("agentFactory.mainChat.statusItems") || event.affectsConfiguration("agentFactory.mainChat.performerStatusItems")) {
      void chatPanels.refreshStatusItems();
    }
  }));

  panels = chatPanels;
  // Agent Factory's own Python, Git, Node.js and PyYAML live in the recommended tools folder; a missing copy is installed there.
  void chatPanels.ensureManagedSoftware();
  return { chatPanels };
}

function vscodeConfiguration(): readonly unknown[] | undefined {
  return vscode.workspace
    .getConfiguration("agentFactory.mainChat")
    .get<readonly unknown[]>("statusItems");
}
