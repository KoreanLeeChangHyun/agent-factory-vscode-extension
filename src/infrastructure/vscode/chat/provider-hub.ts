/** Provider domain of the main chat: Codex, Claude and Antigravity CLI status shared across panels. */
import type { ClientMessageOf, ManagedPanel, PostMessage, RuntimeConnection } from "./managed-panel";
import type { HostMessage } from "../../../protocol/messages";
import { PROVIDER_LABELS, type FactorySoftwareId } from "../../../common/types/provider";
import { ProviderAuthentication } from "../settings/provider-authentication";
import { type ProviderId, isProviderDetected, providerStatuses } from "../../agent-factory/providers/provider-detection";
import { installProviderCliVersion } from "../../agent-factory/providers/provider-cli-installer";
import { localize } from "../../../common/localization";
import { pluginUpdateMode, providerVersions, redetectProviders, refreshProviderVersions, savePluginUpdateMode, saveProviderPath, updateProviderPlugins, configuredFactoryPaths, saveFactoryPath } from "../settings/provider-settings";
import { readProviderModels } from "../../agent-factory/providers/model-catalog";
import { readProviderVersionCatalog } from "../../agent-factory/providers/provider-version-catalog";
import { findPackageManager, pythonAvailable, readFactoryDependencies, setupLaunch, SETUP_TARGETS, type SetupTarget } from "../../agent-factory/providers/provider-setup";
import { defaultPythonCommand } from "../../agent-factory/providers/process-environment";
import * as vscode from "vscode";

export interface ProviderHubHost {
  readonly context: vscode.ExtensionContext;
  readonly panels: () => Iterable<ManagedPanel>;
  readonly post: PostMessage;
  readonly broadcast: (message: HostMessage) => Promise<void>;
  readonly connectPanelRuntime: (managed: ManagedPanel) => Promise<RuntimeConnection>;
  readonly effectiveModel: (managed: ManagedPanel) => string | undefined;
}

/** Provider CLIs shared by every chat: detection, plugin updates, CLI installs, sign-in state and the model list. */
export class ProviderHub implements vscode.Disposable {
  private providerRefresh?: Promise<void>;
  private providerRefreshQueued = false;
  private providerErrors: Partial<Record<ProviderId, string>> = {};
  private providerAuth?: ProviderAuthentication;
  private setupTerminal?: vscode.Terminal;
  private setupListener?: vscode.Disposable;
  private setupReadRevision = 0;
  private dependencyErrors: Partial<Record<FactorySoftwareId, string>> = {};

  public constructor(private readonly host: ProviderHubHost) {}

  public dispose(): void {
    this.providerAuth?.dispose();
    this.setupListener?.dispose();
  }

  public async handleMessage(managed: ManagedPanel, message: ClientMessageOf<"providers.request" | "providers.detect" | "providers.configure" | "providers.pick" | "providers.updateMode.select" | "providers.update" | "providers.cli.install" | "providers.auth.request" | "providers.login" | "providers.versions.request" | "providers.setup" | "providers.dependencies.detect" | "providers.dependencies.configure" | "providers.dependencies.pick">): Promise<void> {
    switch (message.type) {
      case "providers.dependencies.detect":
        await this.publishSetupState();
        return;
      case "providers.dependencies.configure":
      case "providers.dependencies.pick": {
        try {
          const path = message.type === "providers.dependencies.configure" ? message.path : (await vscode.window.showOpenDialog({
            canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
            title: localize("ui.providers.path", message.dependency), openLabel: localize("ui.providers.pick")
          }))?.[0]?.fsPath;
          if (path !== undefined) {
            await saveFactoryPath(message.dependency, path);
            delete this.dependencyErrors[message.dependency];
          }
        } catch (error) {
          this.dependencyErrors[message.dependency] = error instanceof Error ? error.message : String(error);
        } finally {
          await this.publishSetupState();
        }
        return;
      }
      case "providers.request":
        await this.host.post(managed.panel, { type: "providers.status", providers: providerStatuses(), busy: this.providerRefresh !== undefined, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
        return;
      case "providers.detect":
        await this.refreshProviders();
        return;
      case "providers.configure":
        try {
          await saveProviderPath(message.provider, message.path);
        } catch (error) {
          await this.host.post(managed.panel, { type: "host.notice", level: "error", text: error instanceof Error ? error.message : String(error) });
        }
        // The configuration listener also refreshes; both calls share one detection.
        await this.refreshProviders();
        return;
      case "providers.pick": {
        const selected = await vscode.window.showOpenDialog({
          canSelectFiles: true,
          canSelectFolders: false,
          canSelectMany: false,
          title: localize("ui.providers.pick.title"),
          openLabel: localize("ui.providers.pick")
        });
        const executable = selected?.[0];
        if (!executable) return;
        try {
          await saveProviderPath(message.provider, executable.fsPath);
          await this.refreshProviders();
        } catch (error) {
          await this.host.post(managed.panel, { type: "host.notice", level: "error", text: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
      case "providers.updateMode.select":
        await savePluginUpdateMode(message.mode);
        await this.host.post(managed.panel, { type: "providers.status", providers: providerStatuses(), busy: this.providerRefresh !== undefined, errors: this.providerErrors, pluginUpdateMode: message.mode, versions: providerVersions() });
        return;
      case "providers.update":
        await this.updateProviderPluginsNow(message.version);
        return;
      case "providers.cli.install":
        await this.installProviderCliNow(message.provider, message.version);
        return;
      case "providers.auth.request":
        await this.host.post(managed.panel, { type: "providers.auth", ...this.providerAuthentication().snapshot() });
        await this.providerAuthentication().refresh();
        return;
      case "providers.login":
        if (this.providerAuthentication().login(message.provider) === "unavailable") {
          await this.host.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.providers.login.unavailable") });
        }
        return;
      case "providers.setup":
        await this.startSetup(managed, message.targets);
        return;
      case "providers.versions.request":
        void this.publishSetupState();
        void this.providerAuthentication().refresh();
        await refreshProviderVersions(this.host.context.extension?.packageJSON?.version);
        await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: this.providerRefresh !== undefined, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
        await this.host.post(managed.panel, { type: "providers.catalog", catalog: await readProviderVersionCatalog(
          providerStatuses(), Object.fromEntries(Object.entries(providerVersions()).map(([id, value]) => [id, value?.plugin]))
        ) });
        return;
    }
  }

  /** Python and the other plugin runtime dependencies, and which missing pieces this machine has an installer for. */
  public async publishSetupState(): Promise<void> {
    const revision = ++this.setupReadRevision;
    // The Python the runtime is started with: the configured path, or the platform default.
    const paths = configuredFactoryPaths();
    const pythonCommand = paths.python || defaultPythonCommand();
    const [python, packageManager, dependencies] = await Promise.all([
      pythonAvailable(pythonCommand), findPackageManager(), readFactoryDependencies(undefined, undefined, pythonCommand, paths)]);
    const installable = SETUP_TARGETS.filter(target => setupLaunch([target], { packageManager }) !== undefined);
    if (revision !== this.setupReadRevision) return;
    await this.host.broadcast({ type: "providers.setup.state", python, running: this.setupTerminal !== undefined, installable, dependencies, dependencyErrors: { ...this.dependencyErrors } });
  }

  /**
   * Run the vendors' own installers in one visible terminal. When it closes, detection runs again; a newly
   * found CLI then gets its Agent Factory plugin through the automatic update, and sign-in is checked.
   */
  private async startSetup(managed: ManagedPanel, targets: readonly SetupTarget[]): Promise<void> {
    if (this.setupTerminal) {
      this.setupTerminal.show();
      return;
    }
    const launch = setupLaunch(targets, { packageManager: await findPackageManager() });
    if (!launch) {
      await this.host.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.providers.setup.unavailable") });
      return;
    }
    const terminal = vscode.window.createTerminal({ name: localize("ui.providers.setup.terminal"), shellPath: launch.file, shellArgs: [...launch.args] });
    this.setupTerminal = terminal;
    this.setupListener ??= vscode.window.onDidCloseTerminal(closed => {
      if (closed !== this.setupTerminal) return;
      this.setupTerminal = undefined;
      void this.refreshProviders().then(() => this.publishSetupState());
    });
    terminal.show();
    await this.publishSetupState();
  }

  /** Created on first use so sign-in state is only checked once the providers tab asks for it. */
  public providerAuthentication(): ProviderAuthentication {
    this.providerAuth ??= new ProviderAuthentication({
      window: vscode.window,
      statuses: providerStatuses,
      publish: snapshot => this.host.broadcast({ type: "providers.auth", ...snapshot }),
      terminalName: id => localize("ui.providers.login.terminal", PROVIDER_LABELS[id])
    });
    return this.providerAuth;
  }

  /** Detect provider CLIs again and bring every open chat up to date without a window reload. */
  public refreshProviders(): Promise<void> {
    if (this.providerRefresh) {
      this.providerRefreshQueued = true;
      return this.providerRefresh;
    }
    const refresh = (async () => {
      try {
        do {
          this.providerRefreshQueued = false;
          await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: true, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
          this.providerErrors = { ...(await redetectProviders(this.host.context)).errors };
        } while (this.providerRefreshQueued);
      } catch (error) {
        console.error("[Agent Factory] Provider detection failed", error);
      } finally {
        this.providerRefresh = undefined;
      }
      await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: false, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
      // A changed executable may belong to another account; never show the old sign-in state for it.
      if (this.providerAuth) void this.providerAuth.refresh();
      try {
        for (const managed of this.host.panels()) {
          if (managed.disposed) continue;
          const connection = await this.host.connectPanelRuntime(managed);
          await this.sendModelList(managed);
          const capabilities = connection.available
            ? await connection.client.capabilities(managed.state.agentId, this.host.effectiveModel(managed)).catch(() => undefined) : undefined;
          await this.host.post(managed.panel, { type: "runtime.updated", runtimeAvailable: connection.available, capabilities });
        }
      } catch (error) {
        console.error("[Agent Factory] Runtime refresh after provider detection failed", error);
      }
    })();
    this.providerRefresh = refresh;
    return refresh;
  }

  /** Update Agent Factory plugins for all detected providers. */
  public updateProviderPluginsNow(version?: string): Promise<void> {
    if (this.providerRefresh) return this.providerRefresh;
    const refresh = (async () => {
      try {
        await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: true, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
        // Every detected provider is updated again, so its earlier failure is replaced by this result.
        this.providerErrors = await updateProviderPlugins(this.host.context, version);
        await refreshProviderVersions(this.host.context.extension?.packageJSON?.version);
      } catch (error) {
        console.error("[Agent Factory] Provider plugin update failed", error);
      } finally {
        this.providerRefresh = undefined;
      }
      await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: false, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
    })();
    this.providerRefresh = refresh;
    return refresh;
  }

  public installProviderCliNow(provider: "codex" | "claude", version: string): Promise<void> {
    if (this.providerRefresh) return this.providerRefresh;
    const selected = providerStatuses().find(status => status.id === provider && status.detected && status.path);
    const executable = selected?.path;
    if (!executable) return Promise.resolve();
    const refresh = (async () => {
      try {
        await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: true, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
        await installProviderCliVersion(provider, executable, version);
        this.providerErrors = { ...(await redetectProviders(this.host.context)).errors };
        await refreshProviderVersions(this.host.context.extension?.packageJSON?.version);
      } catch (error) {
        await this.host.broadcast({ type: "host.notice", level: "error", text: error instanceof Error ? error.message : String(error) });
      } finally {
        this.providerRefresh = undefined;
      }
      await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: false, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
    })();
    this.providerRefresh = refresh;
    return refresh;
  }

  public async sendModelList(managed: ManagedPanel): Promise<void> {
    // Undetected providers contribute no models; with none detected the picker is empty.
    const models = await readProviderModels(undefined, undefined, undefined, undefined, {
      codex: isProviderDetected("codex"), claude: isProviderDetected("claude"), antigravity: isProviderDetected("antigravity")
    });
    if (models !== undefined) await this.host.post(managed.panel, { type: "models.list", models });
  }
}
