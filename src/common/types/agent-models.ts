import { OWNER_CHOOSES } from "../stored-names";

/** One registered model of a delegated role, with its own effort and Fast. */
export interface AgentModelCandidate {
  readonly model: string;
  readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  readonly fast?: boolean;
}
/** Model overrides for agents delegated by Main; Main retains its own model fields. */
export interface AgentModelSetting {
  readonly model?: string;
  readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  /** Codex service tier. Independent from reasoning effort; omitted for non-Codex routes. */
  readonly fast?: boolean;
  /**
   * A delegated role's registered models (Human request 2026-10-19, message a21da853). The role's own fields stay
   * the fixed or default model, so a setting without candidates behaves exactly as before.
   */
  readonly candidates?: readonly AgentModelCandidate[];
  /** OWNER_CHOOSES: Main chooses one candidate per task and states why; "fixed" (default): the role's own model. */
  readonly selection?: "fixed" | typeof OWNER_CHOOSES;
}
/**
 * Delegated roles with their own model settings; explore and scribe fall back to workLight. designer (Designer, 도안자)
 * makes images, so it has no fallback and takes only OpenAI or Google models (Human request 2026-10-21, message c1c85ffb).
 */
export const DELEGATED_MODEL_ROLES = ["work", "workLight", "verification", "explore", "scribe", "designer"] as const;
/** Tool-free chat roles, independent of managed performer profiles. */
export const SEMANTIC_MODEL_ROLES = ["router"] as const;
/**
 * Roles that no longer exist. The Output (editor, 출력자) role was removed on 2026-11-09 (Human, message c43ad6b4): answers
 * are shown as their sources wrote them. Settings saved before that are read without it instead of being rejected.
 */
const RETIRED_MODEL_ROLES: readonly string[] = ["editor"];
export type SemanticModelRole = typeof SEMANTIC_MODEL_ROLES[number];
/**
 * The chat's own settings for performer (direct) mode, apart from Main's and from every delegated
 * profile (Human request 2026-10-19, messages d161092a and 82b9a0a9). It is never sent as a delegated model.
 */
export const DIRECT_MODEL_ROLE = "direct";
/** Chat also keeps direct, inference and Resolver rows; delegation guidance omits those roles. */
export const CHAT_MODEL_ROLES = [...DELEGATED_MODEL_ROLES, "resolver", ...SEMANTIC_MODEL_ROLES, DIRECT_MODEL_ROLE] as const;
export type AgentModels = Partial<Record<typeof CHAT_MODEL_ROLES[number], AgentModelSetting>>;
export type ModelFastModes = Readonly<Record<string, boolean>>;
/** Role-scoped Fast preferences of saved role sets; resolver is a set row only, not a delegated chat model. */
export type AgentFastModes = Partial<Record<"main" | typeof CHAT_MODEL_ROLES[number], ModelFastModes>>;
/** Work profile Main recorded at dispatch: `work` is Expert, `workLight` Worker, `explore` Explorer, `scribe` Scribe and `designer` Designer. */
export type WorkProfile = "work" | "workLight" | "explore" | "scribe" | "designer";

export function parseWorkProfile(value: unknown): WorkProfile | undefined {
  return value === "work" || value === "workLight" || value === "explore" || value === "scribe" || value === "designer" ? value : undefined;
}

export function parseAgentModels(value: unknown): AgentModels | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const result: AgentModels = {};
  for (const [role, setting] of Object.entries(value)) {
    if (RETIRED_MODEL_ROLES.includes(role)) continue;
    if (!(CHAT_MODEL_ROLES as readonly string[]).includes(role)) return undefined;
    if (typeof setting !== "object" || setting === null || Array.isArray(setting)) return undefined;
    const fields = setting as Record<string, unknown>;
    // Only delegated roles register candidates; chat inference rows, direct and the Resolver keep one model.
    const delegated = (DELEGATED_MODEL_ROLES as readonly string[]).includes(role);
    if (Object.keys(fields).some(key => key !== "model" && key !== "reasoningEffort" && key !== "fast" && !(delegated && (key === "candidates" || key === "selection")))) return undefined;
    const own = parseModelFields(fields, false);
    if (!own) return undefined;
    if (fields.selection !== undefined && fields.selection !== "fixed" && fields.selection !== OWNER_CHOOSES) return undefined;
    let candidates: AgentModelCandidate[] | undefined;
    if (fields.candidates !== undefined) {
      if (!Array.isArray(fields.candidates)) return undefined;
      candidates = [];
      for (const item of fields.candidates) {
        if (typeof item !== "object" || item === null || Array.isArray(item)) return undefined;
        const candidate = parseModelFields(item as Record<string, unknown>, true);
        if (!candidate?.model || candidates.some(other => other.model === candidate.model)) return undefined;
        candidates.push(candidate as AgentModelCandidate);
      }
    }
    result[role as keyof AgentModels] = { ...own, ...(candidates ? { candidates } : {}), ...(fields.selection ? { selection: fields.selection as AgentModelSetting["selection"] } : {}) };
  }
  return result;
}

function parseModelFields(fields: Record<string, unknown>, candidate: boolean): Pick<AgentModelSetting, "model" | "reasoningEffort" | "fast"> | undefined {
  if (candidate && Object.keys(fields).some(key => key !== "model" && key !== "reasoningEffort" && key !== "fast")) return undefined;
  if (fields.model !== undefined && (typeof fields.model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(fields.model))) return undefined;
  if (fields.reasoningEffort !== undefined && (typeof fields.reasoningEffort !== "string" || !["none", "low", "medium", "high", "xhigh", "max"].includes(fields.reasoningEffort))) return undefined;
  if (fields.fast !== undefined && typeof fields.fast !== "boolean") return undefined;
  return { ...(fields.model ? { model: fields.model as string } : {}), ...(fields.reasoningEffort ? { reasoningEffort: fields.reasoningEffort as AgentModelSetting["reasoningEffort"] } : {}), ...(typeof fields.fast === "boolean" ? { fast: fields.fast } : {}) };
}

export function parseModelFastModes(value: unknown): ModelFastModes | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const result: Record<string, boolean> = {};
  for (const [model, enabled] of Object.entries(value)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/.test(model) || typeof enabled !== "boolean") return undefined;
    result[model] = enabled;
  }
  return result;
}

export function parseAgentFastModes(value: unknown): AgentFastModes | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const result: AgentFastModes = {};
  for (const [role, modes] of Object.entries(value)) {
    if (RETIRED_MODEL_ROLES.includes(role)) continue;
    if (role !== "main" && !(CHAT_MODEL_ROLES as readonly string[]).includes(role)) return undefined;
    const parsed = parseModelFastModes(modes);
    if (!parsed) return undefined;
    result[role as keyof AgentFastModes] = parsed;
  }
  return result;
}
