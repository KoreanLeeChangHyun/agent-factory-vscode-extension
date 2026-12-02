/**
 * What the composer shows and sends of the plugin's automatic provider switch (Human decision 2026-10-18, message
 * 73404444; decision Q1 moved the rule to the plugin, unit P11). The plugin decides which providers are used up (95%)
 * and each role's fallback per used-up provider; these functions only look those answers up for the chat's own roles,
 * so the composer, the switch notice, the delegated-role guidance and the quota handoff show the plugin's choice.
 */
import type { AgentModelSetting } from "../../common/types/agent-models";
import type { ProviderSwitch, SwitchState } from "./plugin-settings";

/** The provider that runs a model ID (the plugin catalog's prefix rule, `adapters/catalog.py:provider_of`). */
export function modelProvider(model: string): "codex" | "claude" | "antigravity" {
  return model.startsWith("claude-") ? "claude" : model.startsWith("gemini-") || model.startsWith("antigravity/") ? "antigravity" : "codex";
}

/** A switch state with nothing used up: what the composer assumes while the plugin cannot be read. */
export const NO_SWITCH: SwitchState = { quotaExhaustedPercent: 95, exhaustedProviders: [], quotaHandoffLimit: 0, fallbacks: {} };

/** The plugin's fallback for a role whose provider is used up; undefined when the plugin has none. */
export function pluginFallback(state: SwitchState, role: string, provider: string): AgentModelSetting | undefined {
  // Direct-mode sends use the primary session's fallback policy.
  const chosen = state.fallbacks[role]?.[provider] ?? (role === "direct" ? state.fallbacks.main?.[provider] : undefined);
  return chosen?.model ? { ...chosen } : undefined;
}

/**
 * The roles the plugin moves off a used-up provider, with the model each takes. A role without a plugin fallback keeps
 * its model (the run then reports the provider's refusal).
 */
export function switchedRoles<T extends Readonly<Record<string, AgentModelSetting | undefined>>>(models: T, state: SwitchState):
  { readonly models: T; readonly switches: readonly ProviderSwitch[] } {
  const exhausted = new Set(state.exhaustedProviders);
  if (!exhausted.size) return { models, switches: [] };
  const next: Record<string, AgentModelSetting | undefined> = { ...models };
  const switches: ProviderSwitch[] = [];
  for (const [role, setting] of Object.entries(models)) {
    const model = setting?.model;
    if (!model || !exhausted.has(modelProvider(model))) continue;
    const fallback = pluginFallback(state, role, modelProvider(model));
    if (!fallback?.model) continue;
    next[role] = fallback;
    switches.push({ role, from: model, to: fallback.model, provider: modelProvider(model) });
  }
  return { models: next as T, switches };
}

/**
 * The model a task stopped by its provider's usage limit continues on: the plugin's fallback for its role on another
 * provider. Undefined when the task already moved as often as the plugin allows or the plugin names no fallback.
 */
export function quotaHandoffModel(state: SwitchState, role: string, failedProvider: string | undefined, quotaHandoffs: number): string | undefined {
  if (quotaHandoffs >= state.quotaHandoffLimit) return undefined;
  const provider = failedProvider ?? state.exhaustedProviders[0];
  const target = provider ? pluginFallback(state, role, provider)?.model : undefined;
  return target && modelProvider(target) !== provider ? target : undefined;
}

/** Used-up providers with the ones a development test marks as used up. */
export function withSimulated(state: SwitchState, simulated: ReadonlySet<string>): SwitchState {
  if (!simulated.size) return state;
  return { ...state, exhaustedProviders: [...new Set([...state.exhaustedProviders, ...simulated])] };
}
