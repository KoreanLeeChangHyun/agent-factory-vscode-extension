export const PROVIDER_IDS = ["codex", "claude", "antigravity"] as const;
export type ProviderId = typeof PROVIDER_IDS[number];
export const PROVIDER_LABELS: Readonly<Record<ProviderId, string>> = { codex: "Codex", claude: "Claude Code", antigravity: "Antigravity" };

/** `agentFactory.mainChat.pluginUpdateMode`: keep each detected CLI's Agent Factory plugin in sync automatically, or only on request. */
export const PLUGIN_UPDATE_MODES = ["auto", "manual"] as const;
export type PluginUpdateMode = typeof PLUGIN_UPDATE_MODES[number];

/** Sign-in state reported by the CLI itself; `unknown` covers unsupported checks, timeouts and errors. */
export type ProviderAuthState = "signed-in" | "signed-out" | "unknown" | "missing";
export type ProviderAuthMethod = "account" | "api-key";

export interface ProviderAuthStatus {
  readonly state: ProviderAuthState;
  readonly method?: ProviderAuthMethod;
  readonly reason?: "unsupported" | "timeout" | "error";
  /** The executable that was asked, so a result for a replaced path is not shown. */
  readonly path?: string;
}

/** What the providers tab can install: a provider CLI or the Python the plugin runtime runs on. */
export type SetupTarget = ProviderId | "python";
export const SETUP_TARGETS: readonly SetupTarget[] = ["codex", "claude", "antigravity", "python"];

/** Software and Python libraries the Agent Factory plugin runtime uses on this host. */
export type FactoryDependencyId = "python" | "git" | "node" | "npm" | "pyyaml";
export const FACTORY_SOFTWARE_IDS = ["python", "git", "node", "npm"] as const;
export type FactorySoftwareId = typeof FACTORY_SOFTWARE_IDS[number];
export type FactorySoftwarePaths = Partial<Readonly<Record<FactorySoftwareId, string>>>;

export interface FactoryDependencyStatus {
  readonly id: FactoryDependencyId;
  readonly kind: "software" | "library";
  /** Required dependencies stop runtime features when absent; optional ones only limit a few tools. */
  readonly required: boolean;
  /** The version the dependency reports; absent when it is not installed or does not answer. */
  readonly version?: string;
  readonly configuredPath?: string;
  /** Absolute executable found on the runtime PATH after a successful version probe; never a saved override. */
  readonly detectedPath?: string;
}
