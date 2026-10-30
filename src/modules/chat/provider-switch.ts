/**
 * Automatic provider switching (Human decision 2026-10-18, message 73404444): when a provider's usage limit runs out,
 * every role, the conductor included, moves to the same role's model on a provider with quota left, and the Human is
 * told about each switch. The role ranking is Maestro's; this only skips used-up providers.
 */
import type { AccountUsage } from "../../protocol/messages";
import type { AgentModelSetting } from "../../common/types/agent-models";
import { MAESTRO_CANDIDATES, modelProvider, type MaestroRole } from "../../infrastructure/agent-factory/providers/maestro-selection";

/** A window at or above this share counts as used up for new work; a longer run would stop before it finishes. */
export const QUOTA_EXHAUSTED_PERCENT = 95;
const WINDOW_MS = { fiveHour: 5 * 3600_000, weekly: 7 * 24 * 3600_000 } as const;

/** Providers whose 5-hour or weekly window is used up now. A window past its reset time has refilled. */
export function exhaustedProviders(accounts: Readonly<Record<string, AccountUsage>>, now = Date.now()): Set<string> {
  const exhausted = new Set<string>();
  for (const [provider, usage] of Object.entries(accounts)) {
    for (const window of ["fiveHour", "weekly"] as const) {
      const used = usage[`${window}UsedPercent`], resets = usage[`${window}ResetsAt`];
      if (typeof used !== "number" || used < QUOTA_EXHAUSTED_PERCENT) continue;
      // resetsAt is Unix seconds; without it, the report itself ages out after one window.
      const refilledAt = typeof resets === "number" && resets > 0 ? resets * 1000 : usage.reportedAt + WINDOW_MS[window];
      if (refilledAt > now) exhausted.add(provider);
    }
  }
  return exhausted;
}

export interface ProviderSwitch {
  readonly role: string;
  readonly from: string;
  readonly to: string;
  /** The used-up provider the role left. */
  readonly provider: string;
}

/** The role's best candidate outside the used-up providers among the models this host offers. */
export function fallbackModel(role: string, exhausted: ReadonlySet<string>, available: readonly string[]): AgentModelSetting | undefined {
  const candidates = MAESTRO_CANDIDATES[role as MaestroRole];
  if (!candidates) return undefined;
  const offered = new Set(available);
  const chosen = candidates.find(candidate => offered.has(candidate.model) && !exhausted.has(modelProvider(candidate.model)));
  return chosen ? { ...chosen } : undefined;
}

/** Read-only preview of the exact fallback used when each provider is exhausted. */
export function providerFallbackModels(available: readonly string[], exhausted: ReadonlySet<string> = new Set()): Readonly<Record<string, Readonly<Record<string, AgentModelSetting>>>> {
  return Object.fromEntries([...Object.keys(MAESTRO_CANDIDATES), "direct"].map(role => [role,
    Object.fromEntries(["codex", "claude", "antigravity"].flatMap(provider => {
      // Direct-mode sends use the primary session's fallback policy.
      const setting = fallbackModel(role === "direct" ? "main" : role, new Set([...exhausted, provider]), available);
      return setting ? [[provider, setting]] : [];
    }))]));
}

/**
 * Role settings with every role on a used-up provider moved to its fallback. A role without a fallback keeps its model
 * (the run then reports the provider's refusal).
 */
export function switchRoleModels<T extends Readonly<Record<string, AgentModelSetting | undefined>>>(models: T, exhausted: ReadonlySet<string>,
  available: readonly string[]): { readonly models: T; readonly switches: readonly ProviderSwitch[] } {
  if (!exhausted.size) return { models, switches: [] };
  const next: Record<string, AgentModelSetting | undefined> = { ...models };
  const switches: ProviderSwitch[] = [];
  for (const [role, setting] of Object.entries(models)) {
    const model = setting?.model;
    if (!model || !exhausted.has(modelProvider(model))) continue;
    const fallback = fallbackModel(role, exhausted, available);
    if (!fallback?.model) continue;
    next[role] = fallback;
    switches.push({ role, from: model, to: fallback.model, provider: modelProvider(model) });
  }
  return { models: next as T, switches };
}
