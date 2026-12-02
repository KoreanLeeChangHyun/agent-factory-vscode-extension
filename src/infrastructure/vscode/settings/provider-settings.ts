import * as vscode from "vscode";
import { execFile } from "node:child_process";
import { localize } from "../../../common/localization";
import { readInstalledCodexPlugin, type InstalledCodexPlugin } from "../../agent-factory/plugin/plugin-dependency";
import { ensureAgentFactoryCodexRuntime } from "../../agent-factory/plugin/codex-plugin-setup";
import { ensureAgentFactoryClaudePlugin, readInstalledClaudePluginVersion } from "../../agent-factory/plugin/claude-plugin-dependency";
import { ensureAgentFactoryAntigravityPlugin, installedAntigravityPluginVersion } from "../../agent-factory/plugin/antigravity-plugin-dependency";
import { developmentPluginRoot } from "../../agent-factory/plugin/development-plugin";
import {
  canInstallSpecificPluginVersion, detectProviders, pluginVersionIsCurrent, PROVIDER_IDS, PROVIDER_PATH_SETTINGS, providerStatuses,
  type ProviderId, type ProviderPaths, type ProviderStatus, type PluginUpdateMode
} from "../../agent-factory/providers/setup/detection";
import { initializeAgentDefaults, refreshMaestroSet } from "./agent-settings-store";
import { readProviderModels } from "../../agent-factory/providers/models/model-catalog";
import { basename, isAbsolute, join } from "node:path";
import { readFile } from "node:fs/promises";
import { FACTORY_SOFTWARE_IDS, type FactorySoftwareId, type FactorySoftwarePaths } from "../../../common/types/provider";
import { probeVersionOutput } from "../../agent-factory/providers/setup/setup";
import { existingManagedSoftware } from "../../agent-factory/providers/setup/managed-tools";

const SECTION = "agentFactory.mainChat";

export function configuredFactoryPaths(): FactorySoftwarePaths {
  const settings = vscode.workspace.getConfiguration(SECTION);
  return Object.fromEntries(FACTORY_SOFTWARE_IDS.map(id => [id, settings.get<string>(`${id}Path`)?.trim() || ""]));
}

/**
 * The software the runtime actually uses: a path chosen by hand first, then Agent Factory's recommended managed
 * copy. A missing managed copy leaves the entry empty, so the system command is used until it is installed.
 */
export function effectiveFactoryPaths(): FactorySoftwarePaths {
  const configured = configuredFactoryPaths();
  const managed = existingManagedSoftware();
  return Object.fromEntries(FACTORY_SOFTWARE_IDS.map(id => [id, configured[id] || managed[id as keyof typeof managed] || ""]));
}

export function affectsFactoryPaths(event: vscode.ConfigurationChangeEvent): boolean {
  return FACTORY_SOFTWARE_IDS.some(id => event.affectsConfiguration(`${SECTION}.${id}Path`));
}

/** Validate before replacing a working setting. Empty input restores automatic detection. */
export async function saveFactoryPath(id: FactorySoftwareId, value: string): Promise<void> {
  const path = value.trim();
  if (path && (!isAbsolute(path) || !(await validFactoryPath(id, path)))) throw new Error(localize("ui.providers.dependency.invalid", id));
  await vscode.workspace.getConfiguration(SECTION).update(`${id}Path`, path || undefined, vscode.ConfigurationTarget.Global);
}

/** Whether a chosen path really is the software it is saved for. */
async function validFactoryPath(id: FactorySoftwareId, path: string): Promise<boolean> {
  // Playwright is the installed package folder the runtime loads with require().
  if (id === "playwright") {
    try {
      const manifest = JSON.parse(await readFile(join(path, "package.json"), "utf8"));
      return manifest.name === "playwright" && typeof manifest.version === "string";
    } catch {
      return false;
    }
  }
  const expected: Record<Exclude<FactorySoftwareId, "playwright">, RegExp> = {
    python: /^Python \d+\.\d+/i, git: /^git version \d+\.\d+/i, node: /^v\d+\.\d+/, npm: /^\d+\.\d+/, chromium: /(Chromium|Chrome)\D*\d+\.\d+/i
  };
  // Runtime scripts invoke Git/Node/npm by their standard command name from the selected directory.
  const standardName = id === "python" || id === "chromium" || [id, `${id}.exe`, `${id}.cmd`, `${id}.bat`].includes(basename(path).toLowerCase());
  return standardName && expected[id].test((await probeVersionOutput(path, ["--version"]) ?? "").trim());
}

export interface ProviderSnapshot {
  readonly providers: readonly ProviderStatus[];
  /** Plugin setup failures for providers found by this detection, keyed by provider. */
  readonly errors: Partial<Readonly<Record<ProviderId, string>>>;
}

export function configuredProviderPaths(): ProviderPaths {
  const settings = vscode.workspace?.getConfiguration(SECTION);
  return Object.fromEntries(PROVIDER_IDS.map(id => [id, settings?.get<string>(PROVIDER_PATH_SETTINGS[id])?.trim() ?? ""]));
}

/** An explicit development path overrides F5's default; production never uses it. */
export function configuredDevelopmentPluginRoot(): string | undefined {
  return vscode.workspace?.getConfiguration(SECTION)?.get<string>("developmentPluginRoot")?.trim() || undefined;
}

export function affectsProviderPaths(event: vscode.ConfigurationChangeEvent): boolean {
  return PROVIDER_IDS.some(id => event.affectsConfiguration(`${SECTION}.${PROVIDER_PATH_SETTINGS[id]}`));
}

/** Machine-scoped manual path; an empty value returns the provider to automatic detection. */
export async function saveProviderPath(id: ProviderId, path: string): Promise<void> {
  await vscode.workspace.getConfiguration(SECTION)
    .update(PROVIDER_PATH_SETTINGS[id], path.trim() || undefined, vscode.ConfigurationTarget.Global);
}

/** "auto" keeps each detected CLI's Agent Factory plugin in sync with this extension version; "manual" only updates it on request. */
export function pluginUpdateMode(): PluginUpdateMode {
  return vscode.workspace?.getConfiguration(SECTION)?.get<string>("pluginUpdateMode") === "manual" ? "manual" : "auto";
}

export async function savePluginUpdateMode(mode: PluginUpdateMode): Promise<void> {
  await vscode.workspace.getConfiguration(SECTION).update("pluginUpdateMode", mode, vscode.ConfigurationTarget.Global);
}

export function affectsPluginUpdateMode(event: vscode.ConfigurationChangeEvent): boolean {
  return event.affectsConfiguration(`${SECTION}.pluginUpdateMode`);
}

const PLUGIN_INSTALLERS: Readonly<Record<ProviderId, (version: string) => Promise<void>>> = {
  codex: ensureAgentFactoryCodexRuntime,
  claude: ensureAgentFactoryClaudePlugin,
  antigravity: version => ensureAgentFactoryAntigravityPlugin(version)
};

async function installPlugins(
  context: vscode.ExtensionContext,
  ids: readonly ProviderId[],
  requestedVersion?: string,
  explicit = false
): Promise<Partial<Record<ProviderId, string>>> {
  const errors: Partial<Record<ProviderId, string>> = {};
  const requiredVersion: unknown = requestedVersion ?? context.extension?.packageJSON?.version;
  // A development host runs the workspace plugin, so only an explicit update touches the installed one.
  const development = Boolean(developmentPluginRoot(context.extensionMode === vscode.ExtensionMode.Development, process.env, configuredDevelopmentPluginRoot()));
  if (typeof requiredVersion !== "string" || (development && !explicit)) return errors;
  for (const id of ids) {
    try {
      if (requestedVersion && id === "antigravity") {
        const installed = await installedAntigravityPluginVersion();
        if (!canInstallSpecificPluginVersion(id, installed, requestedVersion)) {
          errors[id] = localize("antigravity.plugin.specific.version.unsupported", requestedVersion);
        }
        continue;
      }
      await PLUGIN_INSTALLERS[id](requiredVersion);
    } catch (error) {
      errors[id] = error instanceof Error ? error.message : String(error);
    }
  }
  return errors;
}

/**
 * Detect again after a manual change and, in automatic update mode, prepare the plugin for each
 * provider now found, so a chat opened without any CLI becomes usable without reloading the window.
 */
export async function redetectProviders(context: vscode.ExtensionContext): Promise<ProviderSnapshot> {
  const before = new Map(providerStatuses().map(status => [status.id, status.path]));
  const providers = await detectProviders(configuredProviderPaths());
  const changed = providers.filter(status => status.detected && before.get(status.id) !== status.path).map(status => status.id);
  const errors = pluginUpdateMode() === "auto" && changed.length ? await installPlugins(context, changed) : {};
  const detected = (id: ProviderId) => providers.some(status => status.id === id && status.detected);
  const selection = {codex: detected("codex"), claude: detected("claude"), antigravity: detected("antigravity")};
  await initializeAgentDefaults(context.globalState, selection, context.workspaceState);
  // A provider found or lost changes which models Maestro can choose.
  await refreshMaestroSet(context.globalState, await readProviderModels(undefined, undefined, undefined, undefined, selection), context.workspaceState);
  return { providers, errors };
}

/** Update or install the requested Agent Factory plugin version for every detected provider. */
export async function updateProviderPlugins(context: vscode.ExtensionContext, version?: string): Promise<Partial<Record<ProviderId, string>>> {
  return installPlugins(context, providerStatuses().filter(status => status.detected).map(status => status.id), version, true);
}

export interface ProviderVersions {
  /** The detected CLI's own `--version` output. */
  readonly cli?: string;
  /** The installed Agent Factory plugin's version, if any. */
  readonly plugin?: string;
  /** Whether the installed plugin's base version matches the extension version; absent while it cannot be read. */
  readonly pluginCurrent?: boolean;
  /** Why the installed plugin version could not be read (for example, the CLI's own plugin list failed). */
  readonly pluginError?: string;
  /** CLI evidence for the displayed Codex version, retained across settings refreshes. */
  readonly pluginSource?: InstalledCodexPlugin["source"];
}

const VERSION_PROBE_TIMEOUT_MS = 5_000;
const PLUGIN_VERSION_READERS: Readonly<Record<ProviderId, (requiredVersion?: string) => Promise<Pick<ProviderVersions, "plugin" | "pluginSource">>>> = {
  codex: async requiredVersion => {
    const installed = await readInstalledCodexPlugin(undefined, requiredVersion);
    return installed ? { plugin: installed.version, pluginSource: installed.source } : {};
  },
  claude: async () => ({ plugin: await readInstalledClaudePluginVersion() }),
  antigravity: async () => ({ plugin: await installedAntigravityPluginVersion() })
};

function probeCliVersion(executable: string): Promise<string | undefined> {
  return new Promise(resolve => {
    execFile(executable, ["--version"], { timeout: VERSION_PROBE_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      if (error) { resolve(undefined); return; }
      resolve(/(?<!\d)\d+\.\d+(?:\.\d+)?[\w.-]*/.exec(stdout)?.[0] ?? (stdout.trim().slice(0, 40) || undefined));
    });
  });
}

let cachedVersions: Partial<Record<ProviderId, ProviderVersions>> = {};

export function providerVersions(): Partial<Readonly<Record<ProviderId, ProviderVersions>>> {
  return cachedVersions;
}

/**
 * Look up each detected provider's CLI and Agent Factory plugin version. Read-only: never installs
 * or updates anything. Codex can query each configured marketplace separately, so this is
 * called on request (opening the providers settings tab, or a manual refresh), not on every detect.
 */
export async function refreshProviderVersions(requiredVersion?: string): Promise<Partial<Readonly<Record<ProviderId, ProviderVersions>>>> {
  const detected = providerStatuses().filter((status): status is ProviderStatus & { path: string } => status.detected && typeof status.path === "string");
  const entries = await Promise.all(detected.map(async status => {
    const [cli, read] = await Promise.all([probeCliVersion(status.path), PLUGIN_VERSION_READERS[status.id](requiredVersion).then(
      result => result,
      (error: unknown) => ({ plugin: undefined, error: error instanceof Error && error.message ? error.message : String(error) })
    )]);
    const { plugin } = read;
    // A list that failed says nothing about the installed version; report the failure, not "update required".
    if ("error" in read) return [status.id, { ...(cli ? { cli } : {}), pluginError: read.error }] as const;
    return [status.id, {
      ...(cli ? { cli } : {}),
      ...(plugin ? { plugin } : {}),
      ...("pluginSource" in read && read.pluginSource ? { pluginSource: read.pluginSource } : {}),
      ...(requiredVersion ? { pluginCurrent: pluginVersionIsCurrent(plugin, requiredVersion) } : {})
    }] as const;
  }));
  cachedVersions = Object.fromEntries(entries);
  return cachedVersions;
}
