/**
 * The plugin's model, provider and execution settings as this extension reads and writes them (refactoring unit E5;
 * plugin unit P11, `scripts/settings.py`, `runtime/tasks/models/settings.py`). The plugin owns the values every send
 * applies and the automatic provider switch (decision Q1): `show` returns the settings with the switch state the plugin
 * derives (used-up providers, each role's fallback per provider, the quota handoff limit), `set` applies a partial
 * document, and `import` takes this extension's former settings once (later changes go through `set`).
 */
import type { AgentModelSetting } from "../../common/types/agent-models";

/** One `settings.py` process result. */
export interface SettingsProcess {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs `settings.py <args>` with a project's runtime binding. */
export type SettingsCommand = (args: readonly string[]) => Promise<SettingsProcess>;

/** An account's 5-hour and weekly windows (percent 0–100, resets in Unix seconds, `reportedAt` in ms). */
export interface AccountWindows {
  readonly fiveHourUsedPercent?: number;
  readonly fiveHourResetsAt?: number;
  readonly weeklyUsedPercent?: number;
  readonly weeklyResetsAt?: number;
  readonly reportedAt: number;
}

/** The latest switch the plugin applied to a send (`<runtimeRoot>/provider-switches.jsonl`). */
export interface SwitchNotice {
  readonly agentId?: string;
  readonly runId?: string | null;
  readonly switches: readonly ProviderSwitch[];
  readonly recordedAt?: string;
}

/** One role the plugin moved off a used-up provider. */
export interface ProviderSwitch {
  readonly role: string;
  readonly from: string;
  readonly to: string;
  /** The used-up provider the role left. */
  readonly provider: string;
}

/** The plugin's switch state (`settings.py show` → `providerSwitch`). */
export interface SwitchState {
  readonly quotaExhaustedPercent: number;
  readonly exhaustedProviders: readonly string[];
  readonly quotaHandoffLimit: number;
  /** Each role's fallback when each provider is used up, among the models the host observed. */
  readonly fallbacks: Readonly<Record<string, Readonly<Record<string, AgentModelSetting>>>>;
  readonly lastNotice?: SwitchNotice | null;
}

/** What this extension reads of `settings.py show`. */
export interface PluginSettingsView {
  readonly revision: number;
  readonly models: readonly { readonly id: string; readonly provider: string }[];
  readonly fallbackCandidates: Readonly<Record<string, readonly AgentModelSetting[]>>;
  /** The role whose settings an unset role takes (Explorer and Scribe the Worker's, the Worker the Expert's). */
  readonly roleFallback: Readonly<Record<string, string>>;
  readonly accountUsage: Readonly<Record<string, AccountWindows>>;
  readonly providerSwitch: SwitchState;
}

/** A partial settings document (`settings.py set`); a null section or entry removes it. */
export interface SettingsPatch {
  readonly roles?: Readonly<Record<string, unknown>> | null;
  readonly fastModes?: Readonly<Record<string, unknown>> | null;
  readonly sessions?: Readonly<Record<string, unknown>> | null;
  readonly execution?: Readonly<Record<string, unknown>> | null;
  readonly observedModels?: Readonly<Record<string, unknown>> | null;
  readonly accountUsage?: Readonly<Record<string, AccountWindows>>;
}

/** This extension's former settings, taken once per project (`settings.py import`, kind `extension-settings`). */
export interface ExtensionSettingsPayload {
  readonly roleDefaults?: Readonly<Record<string, unknown>>;
  readonly sessionModels?: Readonly<Record<string, unknown>>;
  readonly workIsolation?: boolean;
  readonly sessionWorkIsolation?: Readonly<Record<string, boolean>>;
  readonly accountUsage?: Readonly<Record<string, AccountWindows>>;
  readonly modelCatalog?: Readonly<Record<string, unknown>>;
}

/** A refusal of `settings.py`, by its code (`model_settings_invalid`, `project_uninitialized`, …). */
export class SettingsRefusal extends Error {
  public constructor(public readonly code: string, message: string) { super(message); }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

async function run(command: SettingsCommand, args: readonly string[]): Promise<Record<string, unknown>> {
  const output = await command(args);
  let document: Record<string, unknown> | undefined;
  try { document = record(JSON.parse(output.stdout)); } catch { document = undefined; }
  const error = record(document?.error);
  if (output.exitCode !== 0 || !document || document.kind === "error" || error) {
    throw new SettingsRefusal(typeof error?.code === "string" ? error.code : "settings_failed",
      typeof error?.message === "string" ? error.message : output.stderr.trim() || "settings.py failed");
  }
  return document;
}

/** The switch state as the plugin wrote it; unreadable parts read as nothing used up and no fallbacks. */
export function readSwitchState(value: unknown): SwitchState {
  const state = record(value) ?? {};
  const fallbacks: Record<string, Record<string, AgentModelSetting>> = {};
  for (const [role, providers] of Object.entries(record(state.fallbacks) ?? {})) {
    const options: Record<string, AgentModelSetting> = {};
    for (const [provider, setting] of Object.entries(record(providers) ?? {})) {
      const value = record(setting);
      if (typeof value?.model === "string") options[provider] = value as AgentModelSetting;
    }
    fallbacks[role] = options;
  }
  const notice = record(state.lastNotice);
  return {
    quotaExhaustedPercent: typeof state.quotaExhaustedPercent === "number" ? state.quotaExhaustedPercent : 95,
    exhaustedProviders: Array.isArray(state.exhaustedProviders) ? state.exhaustedProviders.filter((item): item is string => typeof item === "string") : [],
    quotaHandoffLimit: typeof state.quotaHandoffLimit === "number" ? state.quotaHandoffLimit : 0,
    fallbacks,
    ...(notice && Array.isArray(notice.switches) ? { lastNotice: notice as unknown as SwitchNotice } : {})
  };
}

/** `settings.py show` as this extension reads it. */
export function readSettingsView(document: Record<string, unknown>): PluginSettingsView {
  const models = Array.isArray(document.models) ? document.models.map(record)
    .filter((item): item is Record<string, unknown> => typeof item?.id === "string" && typeof item.provider === "string")
    .map(item => ({ id: item.id as string, provider: item.provider as string })) : [];
  const candidates: Record<string, AgentModelSetting[]> = {};
  for (const [role, list] of Object.entries(record(document.fallbackCandidates) ?? {})) {
    if (Array.isArray(list)) candidates[role] = list.map(record).filter((item): item is Record<string, unknown> => typeof item?.model === "string") as AgentModelSetting[];
  }
  const accounts: Record<string, AccountWindows> = {};
  for (const [account, windows] of Object.entries(record(document.accountUsage) ?? {})) {
    const value = record(windows);
    if (typeof value?.reportedAt === "number") accounts[account] = value as unknown as AccountWindows;
  }
  const roleFallback = Object.fromEntries(Object.entries(record(document.roleFallback) ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  return { revision: typeof document.revision === "number" ? document.revision : 0, models, fallbackCandidates: candidates, roleFallback,
    accountUsage: accounts, providerSwitch: readSwitchState(document.providerSwitch) };
}

/** The plugin's settings commands for one project. */
export class PluginSettings {
  public constructor(private readonly command: SettingsCommand) {}

  public async show(): Promise<PluginSettingsView> {
    return readSettingsView(await run(this.command, ["show"]));
  }

  public async set(patch: SettingsPatch, expectedRevision?: number): Promise<{ readonly revision: number; readonly applied: readonly string[] }> {
    const result = await run(this.command, ["set", "--json", JSON.stringify(patch),
      ...(expectedRevision === undefined ? [] : ["--expected-revision", String(expectedRevision)])]);
    return { revision: typeof result.revision === "number" ? result.revision : 0,
      applied: Array.isArray(result.applied) ? result.applied.filter((item): item is string => typeof item === "string") : [] };
  }

  /** Takes the extension's former settings once; `already-imported` when this project took them before. */
  public async import(payload: ExtensionSettingsPayload): Promise<{ readonly status: string; readonly skipped: readonly unknown[] }> {
    const result = await run(this.command, ["import", "--json", JSON.stringify({ kind: "extension-settings", schemaVersion: 1, ...payload })]);
    return { status: typeof result.status === "string" ? result.status : "unknown", skipped: Array.isArray(result.skipped) ? result.skipped : [] };
  }
}
