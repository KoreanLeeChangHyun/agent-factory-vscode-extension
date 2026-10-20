/**
 * Maestro: a supplied set that chooses each role's model from the providers actually available on this
 * host (Human request 2026-10-17, message f5e66b85). The ranking below is a researched selection policy,
 * not a provider catalog: the catalog only says which candidates can be used right now.
 *
 * Selection method (web research 2026-10-17; public scores disagree, so ranks follow the consistent
 * pattern across sources rather than one number):
 * - Agentic coding quality: Claude Opus 5.5 and Sonnet 5.5 lead Terminal-Bench 4.0 and coding rankings;
 *   GPT-6 Astra and GPT-6.1 Sol follow; Gemini 4 Argon leads Gemini 3.8 Flash.
 * - Price per million tokens (input/output): Haiku 5.5 and GPT-6 Luna $0.10/$0.50, Gemini 3.8 Flash
 *   $0.75/$3.75, GPT-6.1 Sol and Sonnet 5.5 $2/$10, Gemini 4 Argon $2/$10, Opus 5.5 $4/$20,
 *   GPT-6 Astra and Fable 5.1 $10/$50.
 * - Routing practice: a frontier model for agentic work, a small fast model for classification and
 *   short synthesis; using a large model to route defeats the purpose.
 * Roles: per-message Router/Editor take the cheapest fast tier; Explorer reads at low cost; Worker and
 * Scribe take the best price-performance tier; Conductor and Expert take frontier agentic quality, the
 * Conductor at medium effort because it runs every turn; the Verifier prefers a model vendor other than the
 * Expert's (not merely another CLI) for an independent review. The Resolver is the last resort when the Expert could not solve the task
 * and the Human is unhappy, so it takes the strongest model: Claude Fable 5.1, else GPT-6 Astra, both at high
 * effort (Human decision 2026-10-17, messages e8297d55 and d9bc2a30); without either, the strongest model available.
 * Sources: benchlm.ai/coding, morphllm.com/best-ai-coding-agents-2026, lindy.ai/blog/gpt-6,
 * tech-insider.org (Claude 5.5 pricing), apidog.com (Gemini 4 Argon vs 3.8 Flash),
 * mindstudio.ai/blog/ai-model-routing-frontier-vs-cheap-models-agent-stack.
 */
import type { AgentModelSetting } from "../../../common/types/agent-models";
import type { AgentDefaults } from "../../../core/config/agent-settings";

export const MAESTRO_SET_ID = "factory-maestro";
export const MAESTRO_SET_NAME = "Maestro";
export const MAESTRO_POLICY_RESEARCHED_AT = "2026-10-17";

export type MaestroRole = "main" | "router" | "editor" | "work" | "workLight" | "verification" | "explore" | "scribe" | "designer" | "resolver";
type Candidate = AgentModelSetting & { readonly model: string };
const c = (model: string, reasoningEffort?: AgentModelSetting["reasoningEffort"]): Candidate =>
  ({ model, ...(reasoningEffort ? { reasoningEffort } : {}), fast: false });

/**
 * Ordered candidates per role; the first one whose model the host's providers offer is selected. Every
 * provider combination is covered (Codex, Claude, Antigravity alone or together): native IDs come first and
 * Antigravity's Claude models (`antigravity/claude-*-<effort>`) fill the same tiers when only Antigravity is
 * present, ahead of Gemini where the research ranks Claude higher. Their effort is fixed by the ID and the
 * runtime sends none for them; the matching level is recorded only because a copied set needs one per role.
 */
const ag = (model: string): Candidate => c(`antigravity/${model}`, /-(low|medium|high)$/.exec(model)?.[1] as AgentModelSetting["reasoningEffort"]);
export const MAESTRO_CANDIDATES: Readonly<Record<MaestroRole, readonly Candidate[]>> = {
  // Human request 2026-10-19 (31b022ca): the Conductor starts on Codex GPT-6 Astra, still at medium effort.
  main: [c("gpt-6-astra", "medium"), c("claude-opus-5-5", "medium"), c("gpt-6.1-sol", "high"), c("claude-sonnet-5-5", "high"), ag("claude-opus-5-5-medium"),
    c("gemini-4-argon", "high"), ag("claude-sonnet-5-5-high"), c("gemini-3.8-flash", "high")],
  // Router and Editor run in the extension's semantic transport, which supports Codex and Claude only. With
  // Antigravity alone they stay unset: routing then uses the primary session and answers are shown uncombined.
  // Every routed message waits on them, so GPT-6 Luna takes its Fast tier: at twice Luna's price it is still the
  // cheapest tier listed above (Human decision 2026-10-17, messages 101115f5 and 1f2fcf58). Haiku has no Fast tier here.
  router: [{ ...c("gpt-6-luna", "low"), fast: true }, c("claude-haiku-5-5")],
  editor: [{ ...c("gpt-6-luna", "low"), fast: true }, c("claude-haiku-5-5")],
  work: [c("claude-opus-5-5", "high"), c("claude-sonnet-5-5", "high"), c("gpt-6-astra", "high"), c("gpt-6.1-sol", "high"), ag("claude-opus-5-5-high"),
    c("gemini-4-argon", "high"), ag("claude-sonnet-5-5-high"), c("gemini-3.8-flash", "high")],
  workLight: [c("claude-sonnet-5-5", "medium"), c("gpt-6.1-sol", "medium"), ag("claude-sonnet-5-5-medium"), c("gemini-3.8-flash", "high"), c("gpt-6-luna", "high")],
  verification: [c("gpt-6-astra", "high"), c("claude-opus-5-5", "high"), c("gpt-6.1-sol", "high"), ag("claude-opus-5-5-high"), c("gemini-4-argon", "high"),
    c("claude-sonnet-5-5", "high"), ag("claude-sonnet-5-5-high"), c("gemini-3.8-flash", "high")],
  explore: [c("gpt-6-luna", "medium"), c("claude-haiku-5-5"), c("gemini-3.8-flash", "medium"), c("claude-sonnet-5-5", "low"), ag("claude-sonnet-5-5-low")],
  scribe: [c("claude-sonnet-5-5", "medium"), c("gpt-6.1-sol", "low"), c("gemini-3.8-flash", "medium"), ag("claude-sonnet-5-5-medium"), c("gpt-6-luna", "high")],
  // The Designer makes images with the CLI's image tool (Codex image_generation, Antigravity generate_image): OpenAI or
  // Google models only, never Anthropic's, which have no image generator (Human request 2026-10-21, message c1c85ffb).
  designer: [c("gpt-6.1-sol", "medium"), c("gemini-3.8-flash", "high"), c("gpt-6-luna", "high"), c("gemini-4-argon", "medium")],
  // Fable, else Astra (the Human's rule); without both, the strongest model this host has.
  resolver: [c("claude-fable-5-1", "high"), c("gpt-6-astra", "high"), c("claude-opus-5-5", "high"), ag("claude-opus-5-5-high"), c("gemini-4-argon", "high"),
    c("gpt-6.1-sol", "high"), c("claude-sonnet-5-5", "high"), ag("claude-sonnet-5-5-high"), c("gemini-3.8-flash", "high")]
};

export function modelProvider(model: string): "codex" | "claude" | "antigravity" {
  return model.startsWith("claude-") ? "claude" : model.startsWith("gemini-") || model.startsWith("antigravity/") ? "antigravity" : "codex";
}

/** Who made the model, whichever CLI runs it: Antigravity's Claude is still Anthropic's. */
export function modelVendor(model: string): "anthropic" | "openai" | "google" | "other" {
  const id = model.startsWith("antigravity/") ? model.slice("antigravity/".length) : model;
  return id.startsWith("claude-") ? "anthropic" : id.startsWith("gemini-") ? "google" : /^(gpt-|codex-|o\d)/.test(id) ? "openai" : "other";
}

/**
 * The Maestro set for the models the host can use now. A role without any available candidate stays unset;
 * the Verifier takes the best candidate from a vendor other than the Expert's, then any other model.
 */
export function selectMaestroModels(available: readonly string[]): AgentDefaults {
  const offered = new Set(available);
  const pick = (role: MaestroRole, accept: (candidate: Candidate) => boolean = () => true) =>
    MAESTRO_CANDIDATES[role].find(candidate => offered.has(candidate.model) && accept(candidate));
  const settings: AgentDefaults = {};
  for (const role of Object.keys(MAESTRO_CANDIDATES) as MaestroRole[]) {
    if (role === "verification") continue;
    const chosen = pick(role);
    settings[role] = chosen ? { ...chosen } : {};
  }
  const work = settings.work?.model;
  const verifier = work === undefined ? pick("verification")
    : pick("verification", candidate => modelVendor(candidate.model) !== modelVendor(work))
      ?? pick("verification", candidate => candidate.model !== work) ?? pick("verification");
  settings.verification = verifier ? { ...verifier } : {};
  return settings;
}

/**
 * Maestro in a conversation already bound to one provider: the chat's own role takes that provider's best
 * available candidate, else keeps its current model, so selecting Maestro never asks to change provider.
 * Other roles run in their own sessions and keep the host-wide selection.
 */
export function maestroForProvider(settings: AgentDefaults, role: MaestroRole, provider: string,
  available: readonly string[], current: AgentModelSetting): AgentDefaults {
  const own = settings[role]?.model;
  if (own && modelProvider(own) === provider) return settings;
  const offered = new Set(available);
  const chosen = MAESTRO_CANDIDATES[role].find(candidate => modelProvider(candidate.model) === provider && offered.has(candidate.model));
  return { ...settings, [role]: chosen ? { ...chosen } : { ...current } };
}

/** Every candidate offered: the set as it reads before the host's providers have been observed. */
export function maestroFallbackSettings(): AgentDefaults {
  return selectMaestroModels(Object.values(MAESTRO_CANDIDATES).flatMap(candidates => candidates.map(candidate => candidate.model)));
}
