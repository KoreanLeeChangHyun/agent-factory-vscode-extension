/** Provider domain of the main chat: Codex, Claude and Antigravity CLI status shared across panels. */
import type { ClientMessageOf, ManagedPanel, PostMessage, RuntimeConnection } from "./panels/managed-panel";
import type { HostMessage } from "../../../protocol/messages";
import type { AgentModelSetting } from "../../../common/types/agent-models";
import { PROVIDER_LABELS, type FactorySoftwareId } from "../../../common/types/provider";
import { ProviderAuthentication } from "../settings/provider-authentication";
import { type ProviderId, isProviderDetected, providerStatuses } from "../../agent-factory/providers/setup/detection";
import { installProviderCliVersion } from "../../agent-factory/providers/setup/cli-installer";
import { localize } from "../../../common/localization";
import { pluginUpdateMode, providerVersions, redetectProviders, refreshProviderVersions, savePluginUpdateMode, saveProviderPath, updateProviderPlugins, configuredFactoryPaths, effectiveFactoryPaths, saveFactoryPath, configuredDevelopmentPluginRoot } from "../settings/provider-settings";
import { expectsToolServer, locateAgentFactoryExec, pluginRootOf, providerPluginRoot } from "../../agent-factory/plugin/plugin-locator";
import { developmentPluginRoot, runtimeExecOverride } from "../../agent-factory/plugin/development-plugin";
import { readProviderModels } from "../../agent-factory/providers/models/model-catalog";
import { readProviderVersionCatalog } from "../../agent-factory/providers/setup/version-catalog";
import { pythonAvailable, readFactoryDependencies, setupLaunch, SETUP_TARGETS, type SetupTarget } from "../../agent-factory/providers/setup/setup";
import { installManagedSoftware, managedSoftwareComplete, managedToolsRoot } from "../../agent-factory/providers/setup/managed-tools";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { configureFactorySoftware, defaultPythonCommand } from "../../agent-factory/providers/setup/process-environment";
import * as vscode from "vscode";

export interface ProviderHubHost {
  readonly context: vscode.ExtensionContext;
  readonly panels: () => Iterable<ManagedPanel>;
  readonly post: PostMessage;
  readonly broadcast: (message: HostMessage) => Promise<void>;
  readonly connectPanelRuntime: (managed: ManagedPanel) => Promise<RuntimeConnection>;
  readonly effectiveModel: (managed: ManagedPanel) => string | undefined;
  /**
   * The plugin's fallback for each role when each provider is used up, shown beside the model menu, and the role whose
   * settings an unset role takes (unit E5).
   */
  readonly fallbacks?: (managed: ManagedPanel) => Promise<{ readonly fallbacks: Readonly<Record<string, Readonly<Record<string, AgentModelSetting>>>>;
    readonly roleFallback?: Readonly<Record<string, string>> }>;
}

/** Provider CLIs shared by every chat: detection, plugin updates, CLI installs, sign-in state and the model list. */
export class ProviderHub implements vscode.Disposable {
  private providerRefresh?: Promise<void>;
  private providerRefreshQueued = false;
  private providerErrors: Partial<Record<ProviderId, string>> = {};
  private providerAuth?: ProviderAuthentication;
  private setupTerminal?: vscode.Terminal;
  private setupListener?: vscode.Disposable;
  /** The panel that started the running installer; its runtime rechecks the test tools afterwards. */
  private setupPanel?: ManagedPanel;
  private setupReadRevision = 0;
  private testToolsCheck?: Promise<void>;
  /** Test tools are installed by themselves once per session when the check finds them missing. */
  private testToolsInstallTried = false;
  private toolServerUpdateTried = false;
  private managedInstall?: Promise<void>;
  private managedState: { readonly state: "ready" | "installing" | "failed"; readonly step?: string; readonly error?: string } = { state: "ready" };
  /** The Node.js and Playwright package the last test tool check used, for installing Chromium's system libraries. */
  private testToolRuntime?: { readonly node: string; readonly module: string };
  private dependencyErrors: Partial<Record<FactorySoftwareId, string>> = {};

  public constructor(private readonly host: ProviderHubHost) {}

  public dispose(): void {
    this.providerAuth?.dispose();
    this.setupListener?.dispose();
  }

  public async handleMessage(managed: ManagedPanel, message: ClientMessageOf<"providers.request" | "providers.detect" | "providers.configure" | "providers.pick" | "providers.updateMode.select" | "providers.update" | "providers.cli.install" | "providers.auth.request" | "providers.login" | "providers.versions.request" | "providers.setup" | "providers.dependencies.detect" | "providers.dependencies.configure" | "providers.dependencies.pick" | "providers.testTools.detect" | "providers.testTools.setup" | "providers.managed.install">): Promise<void> {
    switch (message.type) {
      case "providers.testTools.detect":
      case "providers.testTools.setup":
        await this.checkTestTools(managed, message.type === "providers.testTools.setup" ? "setup" : "doctor");
        return;
      case "providers.dependencies.detect":
        await this.publishSetupState();
        return;
      case "providers.dependencies.configure":
      case "providers.dependencies.pick": {
        try {
          // Playwright is a package folder; everything else is an executable file.
          const folder = message.dependency === "playwright";
          const path = message.type === "providers.dependencies.configure" ? message.path : (await vscode.window.showOpenDialog({
            canSelectFiles: !folder, canSelectFolders: folder, canSelectMany: false,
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
        // A chosen or cleared test tool path is checked again with the runtime environment it now produces.
        if (message.dependency === "playwright" || message.dependency === "chromium") {
          configureFactorySoftware(configuredFactoryPaths());
          await this.checkTestTools(managed, "doctor");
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
      case "providers.login": {
        const login = this.providerAuthentication().login(message.provider);
        if (login === "unavailable") {
          await this.host.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.providers.login.unavailable") });
        } else if (login === "signed-in") {
          // agy has no sign-in command; opening its session is only useful for switching accounts.
          const provider = message.provider;
          const open = localize("ui.providers.login.open-session");
          void vscode.window.showInformationMessage(localize("ui.providers.login.already", PROVIDER_LABELS[provider]), open).then(choice => {
            if (choice === open) this.providerAuthentication().login(provider, { force: true });
          });
        }
        return;
      }
      case "providers.setup":
        await this.startSetup(managed, message.targets);
        return;
      case "providers.managed.install":
        await this.ensureManagedSoftware(true);
        return;
      case "providers.versions.request":
        void this.publishSetupState();
        void this.providerAuthentication().refresh();
        await refreshProviderVersions(this.host.context.extension?.packageJSON?.version);
        await this.host.broadcast({ type: "providers.status", providers: providerStatuses(), busy: this.providerRefresh !== undefined, errors: this.providerErrors, pluginUpdateMode: pluginUpdateMode(), versions: providerVersions() });
        // The providers' plugin copies are known only now that their versions were read.
        void this.publishSetupState();
        await this.host.post(managed.panel, { type: "providers.catalog", catalog: await readProviderVersionCatalog(
          providerStatuses(), Object.fromEntries(Object.entries(providerVersions()).map(([id, value]) => [id, value?.plugin]))
        ) });
        return;
    }
  }

  /** Python and the other plugin runtime dependencies, and which missing pieces this machine has an installer for. */
  public async publishSetupState(): Promise<void> {
    const revision = ++this.setupReadRevision;
    // The software the runtime is started with: a path chosen by hand, the managed copy, or the system command.
    const configured = configuredFactoryPaths();
    const paths = effectiveFactoryPaths();
    const pythonCommand = paths.python || defaultPythonCommand();
    const [python, dependencies, runtime] = await Promise.all([
      pythonAvailable(pythonCommand), readFactoryDependencies(undefined, undefined, pythonCommand, paths, undefined, configured), this.runtimeLocation()]);
    const installable = SETUP_TARGETS.filter(target => setupLaunch([target], { playwright: this.testToolRuntime }) !== undefined);
    if (revision !== this.setupReadRevision) return;
    await this.host.broadcast({ type: "providers.setup.state", python, running: this.setupTerminal !== undefined, installable, dependencies,
      dependencyErrors: { ...this.dependencyErrors }, runtime, managed: { ...this.managedState, root: managedToolsRoot() } });
  }

  /**
   * Install Python, Git, Node.js and PyYAML into the recommended tools folder when they are not there yet, without
   * administrator rights. Runs by itself at startup; `force` repairs or retries from the providers tab. The plugin's
   * `tools.py install` is the tools tree's one writer (unit P15, K25); the extension's own install is only the
   * bootstrap before a plugin and its Python can run.
   */
  public ensureManagedSoftware(force = false): Promise<void> {
    if (this.managedInstall) return this.managedInstall;
    if (!force && managedSoftwareComplete()) return Promise.resolve();
    this.managedInstall = (async () => {
      const publish = (state: typeof this.managedState) => { this.managedState = state; return this.publishSetupState(); };
      try {
        await publish({ state: "installing", step: "download" });
        const plugin = await this.pluginTools();
        if (plugin) await installWithPlugin(plugin.python, plugin.script);
        else await installManagedSoftware({ onStep: step => { void publish({ state: "installing", step }); } });
        this.managedState = { state: "ready" };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Another window holds the install; wait for it instead of reporting a failure.
        if (existsSync(join(managedToolsRoot(), ".install.lock")) && /Another window/.test(message)) {
          await publish({ state: "installing", step: "elsewhere" });
          while (existsSync(join(managedToolsRoot(), ".install.lock"))) await new Promise(resolve => setTimeout(resolve, 5_000));
          this.managedState = managedSoftwareComplete() ? { state: "ready" } : { state: "failed", error: message };
        } else {
          this.managedState = { state: "failed", error: message };
        }
      } finally {
        this.managedInstall = undefined;
      }
      // Every subsequent runtime process uses the managed copies.
      configureFactorySoftware(effectiveFactoryPaths());
      await this.publishSetupState();
    })();
    return this.managedInstall;
  }

  /**
   * The plugin's test tools (Playwright and Chromium), detected or installed by its own testing runtime. Node.js is the
   * Agent Factory software row, so only these two are reported. Every panel receives the result of a running check.
   */
  private checkTestTools(managed: ManagedPanel, command: "doctor" | "setup"): Promise<void> {
    let installAfter = false;
    this.testToolsCheck ??= (async () => {
      await this.host.broadcast({ type: "providers.testTools", busy: true });
      try {
        const connection = await this.host.connectPanelRuntime(managed);
        if (!connection.available) throw new Error(connection.diagnostic);
        if (!connection.client.testing) throw new Error(localize("ui.providers.testTools.unsupported"));
        // A failed install still leaves something to show: the check that follows says what is installed now.
        let failure: string | undefined;
        const result = await connection.client.testing(command).catch(async (error: unknown) => {
          if (command !== "setup") throw error;
          failure = error instanceof Error ? error.message : String(error);
          return connection.client.testing!("doctor");
        });
        const paths = configuredFactoryPaths();
        const dependencies = (Array.isArray(result.dependencies) ? result.dependencies : [])
          .filter((item): item is Record<string, unknown> => item !== null && typeof item === "object");
        const pathOf = (id: string) => dependencies.find(item => item.id === id && item.available === true && typeof item.path === "string")?.path as string | undefined;
        const node = pathOf("node"), module = pathOf("playwright");
        this.testToolRuntime = node && module ? { node, module } : undefined;
        const tools = dependencies.filter(item => item.id === "playwright" || item.id === "chromium")
          .map(item => ({
            id: item.id as "playwright" | "chromium", available: item.available === true,
            ...(typeof item.version === "string" ? { version: item.version } : {}),
            ...(typeof item.path === "string" ? { path: item.path } : {}),
            ...(typeof item.error === "string" ? { error: item.error } : {}),
            ...(paths[item.id as "playwright" | "chromium"] ? { configuredPath: paths[item.id as "playwright" | "chromium"] } : {}),
            // Downloaded but unable to start for missing shared libraries (checked on a clean ubuntu:24.04, 2026-10-28).
            ...(item.id === "chromium" && item.available !== true && typeof item.error === "string"
              && /error while loading shared libraries|missing dependencies/i.test(item.error) ? { systemLibraries: true } : {})
          }));
        await this.host.broadcast({ type: "providers.testTools", busy: false, tools, ...(failure ? { error: failure } : {}) });
        if (tools.some(tool => "systemLibraries" in tool)) void this.publishSetupState();
        // Missing test tools install into the recommended folder by themselves, once per session.
        if (command === "doctor" && !this.testToolsInstallTried && tools.some(tool => !tool.available && !("systemLibraries" in tool))) {
          this.testToolsInstallTried = true;
          installAfter = true;
        }
      } catch (error) {
        await this.host.broadcast({ type: "providers.testTools", busy: false, error: error instanceof Error ? error.message : String(error) });
      } finally {
        this.testToolsCheck = undefined;
      }
      if (installAfter) await this.checkTestTools(managed, "setup");
    })();
    return this.testToolsCheck;
  }

  /** The plugin's `tools.py` and a Python that runs it, when both are there; otherwise the bootstrap installs. */
  private async pluginTools(): Promise<{ readonly python: string; readonly script: string } | undefined> {
    const located = await this.locatedRuntime();
    const script = "path" in located ? join(located.path, "scripts", "tools.py") : undefined;
    const python = effectiveFactoryPaths().python || defaultPythonCommand();
    return script && existsSync(script) && await pythonAvailable(python) ? { python, script } : undefined;
  }

  /** The plugin root a chat connection uses, found by the same rules and overrides as the connection itself. */
  private async runtimeLocation(): Promise<({ readonly path: string } | { readonly error: string }) & { readonly copies?: readonly { readonly provider: ProviderId; readonly version: string; readonly path?: string }[]; readonly toolServer?: "present" | "missing" | "outdated" }> {
    // Every detected provider keeps its own copy; each is shown so they can be compared with the one chats run.
    const versions = providerVersions();
    const copies = await Promise.all(providerStatuses().filter(status => status.detected)
      .flatMap(status => typeof versions[status.id]?.plugin === "string" ? [{ provider: status.id, version: versions[status.id]!.plugin as string }] : [])
      .map(async copy => ({ ...copy, ...(await providerPluginRoot(copy.provider, copy.version).then(path => path ? { path } : {}, () => ({}))) })));
    const located = await this.locatedRuntime();
    // One tool server serves every run: the one in the copy chats run. A copy without it, while this extension
    // expects it, is an outdated plugin; the plugin update installs it, once per session.
    let toolServer: "present" | "missing" | "outdated" | undefined;
    if ("path" in located) {
      toolServer = existsSync(join(located.path, "scripts", "tool_server.py")) ? "present"
        : expectsToolServer(this.host.context.extension?.packageJSON?.version) ? "outdated" : "missing";
      if (toolServer === "outdated" && !this.toolServerUpdateTried) {
        this.toolServerUpdateTried = true;
        void this.updateProviderPluginsNow();
      }
    }
    return { ...located, ...(copies.length ? { copies } : {}), ...(toolServer ? { toolServer } : {}) };
  }

  private async locatedRuntime(): Promise<{ readonly path: string } | { readonly error: string }> {
    try {
      const isDevelopment = this.host.context.extensionMode === vscode.ExtensionMode.Development;
      const configuredPath = runtimeExecOverride(isDevelopment, developmentPluginRoot(isDevelopment, process.env, configuredDevelopmentPluginRoot()),
        vscode.workspace.getConfiguration("agentFactory.mainChat").get<string>("runtimeExecPath"));
      const location = await locateAgentFactoryExec({ configuredPath, requiredVersion: this.host.context.extension?.packageJSON?.version });
      return location.available ? { path: pluginRootOf(location.execPath) } : { error: location.diagnostic };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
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
    const launch = setupLaunch(targets, { playwright: this.testToolRuntime });
    if (!launch) {
      await this.host.post(managed.panel, { type: "host.notice", level: "error", text: localize("ui.providers.setup.unavailable") });
      return;
    }
    const terminal = vscode.window.createTerminal({ name: localize("ui.providers.setup.terminal"), shellPath: launch.file, shellArgs: [...launch.args] });
    this.setupTerminal = terminal;
    this.setupPanel = managed;
    this.setupListener ??= vscode.window.onDidCloseTerminal(closed => {
      if (closed !== this.setupTerminal) return;
      this.setupTerminal = undefined;
      void this.refreshProviders().then(() => this.publishSetupState());
      // Installed software may be what the test tools were missing.
      if (this.setupPanel && !this.setupPanel.disposed) void this.checkTestTools(this.setupPanel, "doctor");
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
      // Plugin copies and their paths follow the versions just read.
      void this.publishSetupState();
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
      // Plugin copies and their paths follow the versions just read.
      void this.publishSetupState();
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
      // Plugin copies and their paths follow the versions just read.
      void this.publishSetupState();
    })();
    this.providerRefresh = refresh;
    return refresh;
  }

  /** The models of the detected providers; undetected providers contribute none. Undefined when unreadable. */
  public providerModels(): Promise<readonly string[] | undefined> {
    return readProviderModels(undefined, undefined, undefined, undefined, {
      codex: isProviderDetected("codex"), claude: isProviderDetected("claude"), antigravity: isProviderDetected("antigravity")
    });
  }

  public async sendModelList(managed: ManagedPanel): Promise<void> {
    const message = await this.modelList(managed);
    if (message) await this.host.post(managed.panel, message);
  }

  /**
   * The chat's model list message, read without showing it: a starting chat reads it while its earlier steps run and
   * shows it at its usual place (단독자 추가 lag, 2026-12-09). Undefined when the models are unreadable.
   */
  public async modelList(managed: ManagedPanel): Promise<Extract<HostMessage, { type: "models.list" }> | undefined> {
    // Undetected providers contribute no models; with none detected the picker is empty.
    const models = await this.providerModels();
    if (models === undefined) return undefined;
    return { type: "models.list", models, ...await this.host.fallbacks?.(managed).catch(() => ({ fallbacks: {} })) ?? { fallbacks: {} },
      fastProviders: await this.fastProviders(managed) };
  }

  /**
   * Providers whose account can run Fast now. Codex's Fast is a service tier its runtime checks per model; Claude's fast
   * mode is billed to usage credits only, so its switch is enabled only for an account that turned them on (Human
   * decision 2026-11-10). The runtime reads the account state Claude Code last observed; any failure counts as off.
   */
  private async fastProviders(managed: ManagedPanel): Promise<readonly string[]> {
    const providers: string[] = isProviderDetected("codex") ? ["codex"] : [];
    if (isProviderDetected("claude")) {
      const connection = await this.host.connectPanelRuntime(managed).catch(() => undefined);
      const claude = connection?.available ? await connection.client.capabilities(undefined, "claude-opus-5-5").catch(() => undefined) : undefined;
      if (claude?.submit.fast === true) providers.push("claude");
    }
    return providers;
  }
}

/** `tools.py install`: the plugin installs or repairs the managed environment and answers with JSON (K25). */
function installWithPlugin(python: string, script: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(python, [script, "install"], { maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      let value: { readonly error?: { readonly message?: string } } | undefined;
      try { value = JSON.parse(stdout || "{}"); } catch { value = undefined; }
      if (value?.error || error) reject(new Error(value?.error?.message || stderr.trim() || error?.message || "tools.py install failed"));
      else resolve();
    });
  });
}
