import { parseAgentFastModes, parseModelFastModes, SEMANTIC_MODEL_ROLES, type AgentFastModes, type AgentModelSetting, type ModelFastModes } from "../../common/types/agent-models";
// workLight is the optional light Work profile Main uses for bounded, already-decided changes.
// explore (Explorer) and scribe (Scribe) are optional restricted Work profiles; unset fields fall back to workLight.
// designer (Designer) makes images with an image-generation tool: it takes only OpenAI or Google models and has no
// fallback, because the Worker or Expert may be an Anthropic model without an image generator.
// resolver (Resolver) is a tier above Expert for the conductor queue; it has no fallback, so an unset row means the
// Human must still select its model. It is not a delegated Main profile and never enters a chat's agentModels.
export const AGENT_ROLES = ["main", "direct", ...SEMANTIC_MODEL_ROLES, "work", "workLight", "verification", "explore", "scribe", "designer", "resolver"] as const;
/** Each optional Work profile's fallback when its own setting is empty. */
export const AGENT_ROLE_FALLBACK: Partial<Record<typeof AGENT_ROLES[number], typeof AGENT_ROLES[number]>> = { workLight: "work", explore: "workLight", scribe: "workLight" };
export type AgentRole = typeof AGENT_ROLES[number];
/** Roles every complete settings set and preset must contain; older sets omit workLight. */
export const REQUIRED_AGENT_ROLES = ["main", "work", "verification"] as const;
export const AGENT_FIELDS = ["model", "reasoningEffort", "fast"] as const;
export interface AgentDefaults extends Partial<Record<typeof AGENT_ROLES[number], AgentModelSetting>> {
  /** Current role-scoped model preferences. */
  fastByRoleModel?: AgentFastModes;
  /** Legacy model-wide preferences, read only for compatibility. */
  fastByModel?: ModelFastModes;
}
/** Materialize old sets' Main settings once when copying into a chat, retaining independent role overrides. */
/**
 * The Router and Editor run for every routed message and every consolidated answer, so an unset role uses the
 * fast, affordable model of the main model's provider instead of copying the main model (Human decision
 * 2026-10-17, message 9764a5f7: token cost and speed come first). GPT-6 Luna takes its Fast tier by default:
 * it stays far cheaper than any other tier and every routed message waits on it (Human decision 2026-10-17,
 * messages 101115f5 and 1f2fcf58). A model or Fast choice the Human selects always wins.
 */
export function semanticDefaultModel(main: AgentModelSetting | undefined): AgentModelSetting {
  const model = main?.model ?? "";
  if (/^(gpt-|codex-)/.test(model)) return { model: "gpt-6-luna", reasoningEffort: "low", fast: true };
  if (model.startsWith("claude-")) return { model: "claude-haiku-5-5", fast: false };
  return { ...main };
}

export function semanticProfileModels(settings: AgentDefaults): Pick<AgentDefaults, "router" | "editor"> {
  return Object.fromEntries(SEMANTIC_MODEL_ROLES.map(role => {
    const own = settings[role] ?? {};
    const copied = own.model ? { ...own } : { ...semanticDefaultModel(settings.main), ...own };
    const model = copied.model;
    // The main model's Fast choice applies only when the default is still the main model itself.
    const mainFast = !own.model && model && model === settings.main?.model ? settings.fastByRoleModel?.main?.[model] : undefined;
    return [role, { ...copied, fast: (model ? settings.fastByRoleModel?.[role]?.[model] : undefined) ?? own.fast ?? mainFast ?? copied.fast ?? false }];
  }));
}
/**
 * The chat's performer (direct) mode settings. A set or chat without its own row starts from a copy of the
 * Conductor's (Main's) settings, made once when a chat takes the values; afterwards both are kept independently
 * (Human request 2026-10-19, message 82b9a0a9).
 */
export function directProfileModel(settings: AgentDefaults): AgentModelSetting {
  const own = settings.direct ?? {};
  const copied = own.model ? { ...own } : { ...settings.main, ...own };
  const model = copied.model;
  // A copied Main model also takes Main's remembered Fast choice for that model.
  const fast = (model ? settings.fastByRoleModel?.direct?.[model] ?? (own.model ? undefined : settings.fastByRoleModel?.main?.[model]) : undefined) ?? copied.fast;
  return { ...(model ? { model } : {}), ...(copied.reasoningEffort ? { reasoningEffort: copied.reasoningEffort } : {}), ...(typeof fast === "boolean" ? { fast } : {}) };
}
export type AgentPresetScope = "global" | "project" | "chat";
export interface AgentPreset {
  builtIn?: boolean;
  id?: string;
  inUse?: boolean;
  scope: AgentPresetScope;
  name: string;
  settings: AgentDefaults;
  isDefault?: boolean;
}
export interface AgentDefaultsSnapshot {
  defaultSetId?: string;
  presets?: AgentPreset[];
  global: AgentDefaults;
  project: AgentDefaults;
  projectAvailable: boolean;
}
/**
 * Product Resolver defaults by provider (Human request 2026-10-13: a high-end tier; Anthropic uses Fable). They apply only
 * while a set or chat has no explicit Resolver model; an explicit model, effort or Fast is always kept. Antigravity has
 * no default, so its Resolver stays "selection required".
 */
export const RESOLVER_DEFAULTS: Readonly<Record<"codex" | "claude", AgentModelSetting>> = {
  codex: { model: "gpt-6-astra", reasoningEffort: "high" },
  claude: { model: "claude-fable-5-1", reasoningEffort: "high" }
};
export function modelRouteOf(model: string | undefined): "codex" | "claude" | "antigravity" | undefined {
  if (!model) return undefined;
  if (model.startsWith("antigravity/") || model.startsWith("gemini-")) return "antigravity";
  return model.startsWith("claude-") ? "claude" : "codex";
}
/** The Resolver setting a set or chat effectively uses, and whether it is explicit or the provider default. */
export function effectiveResolver(settings: AgentDefaults): { readonly setting?: AgentModelSetting; readonly source: "explicit" | "default" | "unset" } {
  const own = settings.resolver ?? {};
  if (own.model) return { setting: { ...own }, source: "explicit" };
  const provider = modelRouteOf(settings.work?.model ?? settings.main?.model);
  const fallback = provider === "codex" || provider === "claude" ? RESOLVER_DEFAULTS[provider] : undefined;
  if (!fallback) return { source: "unset" };
  return { setting: { ...fallback, ...(own.reasoningEffort ? { reasoningEffort: own.reasoningEffort } : {}), ...(typeof own.fast === "boolean" ? { fast: own.fast } : {}) }, source: "default" };
}
export function validAgentValue(field: string, value: unknown): value is string | boolean {
  if (field === "fast") return typeof value === "boolean";
  return typeof value === "string" && (field === "model"
    ? /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(value)
    : field === "reasoningEffort" && ["none", "low", "medium", "high", "xhigh", "max"].includes(value));
}
export function mergeAgentSettings(...layers: AgentDefaults[]): AgentDefaults {
  const result: AgentDefaults = {};
  const fastByRoleModel: Record<string, Record<string, boolean>> = {};
  for (const layer of layers) {
    const explicit = parseAgentFastModes(layer.fastByRoleModel);
    if (explicit) for (const role of AGENT_ROLES) {
      if (explicit[role]) Object.assign(fastByRoleModel[role] ??= {}, explicit[role]);
    }
    const legacy = parseModelFastModes(layer.fastByModel);
    if (legacy) for (const role of AGENT_ROLES) {
      const roleModes = fastByRoleModel[role] ??= {};
      for (const [model, enabled] of Object.entries(legacy)) if (roleModes[model] === undefined) roleModes[model] = enabled;
    }
    for (const role of AGENT_ROLES) {
      const setting = layer[role];
      if (setting?.model && typeof setting.fast === "boolean") {
        const roleModes = fastByRoleModel[role] ??= {};
        if (roleModes[setting.model] === undefined) roleModes[setting.model] = setting.fast;
      }
    }
  }
  for (const role of AGENT_ROLES) {
    const setting: { model?: string; reasoningEffort?: AgentModelSetting["reasoningEffort"]; fast?: boolean } = {};
    for (const layer of layers) for (const field of AGENT_FIELDS) {
      const value = layer[role]?.[field];
      if (!validAgentValue(field, value)) continue;
      if (field === "model") setting.model = value as string;
      else if (field === "reasoningEffort") setting.reasoningEffort = value as AgentModelSetting["reasoningEffort"];
      else setting.fast = value as boolean;
    }
    result[role] = setting;
  }
  const populatedFast = Object.fromEntries(Object.entries(fastByRoleModel).filter(([, modes]) => Object.keys(modes).length));
  if (Object.keys(populatedFast).length) result.fastByRoleModel = populatedFast;
  return result;
}
