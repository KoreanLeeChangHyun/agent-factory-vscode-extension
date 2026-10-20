import { AGENT_ROLES, mergeAgentSettings, type AgentDefaults } from "../../../core/config/agent-settings";
import type { AgentModelSetting } from "../../../common/types/agent-models";
import { MAESTRO_SET_ID, MAESTRO_SET_NAME, maestroFallbackSettings } from "./maestro-selection";

/** Supplied sets removed by the Human (2026-10-17, message f5e66b85); libraries drop them on upgrade. */
export const RETIRED_FACTORY_SET_IDS = ["factory-mixed", "factory-super"] as const;

/** Agent Factory supplies these sets. CLI preferences do not redefine their contents. */
const model = (model: string, reasoningEffort: AgentModelSetting["reasoningEffort"]): AgentModelSetting => ({model, reasoningEffort, fast: false});
export function factoryAgentPresets(): {id: string; name: string; settings: AgentDefaults}[] {
  const astra = model("gpt-6-astra", "medium"), astraHigh = model("gpt-6-astra", "high");
  const sol = model("gpt-6.1-sol", "high"), luna = model("gpt-6-luna", "high");
  const opus = model("claude-opus-5-5", "high");
  const sets: [string, string, AgentModelSetting[]][] = [
    ["codex", "Codex", [astra, sol, luna, astraHigh]],
    ["claude", "Claude", [model("claude-opus-5-5", "medium"), opus, model("claude-sonnet-5-5", "medium"), opus]],
    // Antigravity also runs Claude (Human request 2026-10-17, message b4212bbd): Opus/Sonnet take the Claude set's
    // tiers, their effort fixed by the ID and recorded to match; Gemini 4 Argon verifies as another vendor's model.
    ["antigravity", "Antigravity", [model("antigravity/claude-opus-5-5-medium", "medium"), model("antigravity/claude-opus-5-5-high", "high"),
      model("antigravity/claude-sonnet-5-5-medium", "medium"), model("gemini-4-argon", "high")]]
  ];
  // The Designer takes an OpenAI or Google model only, so the Claude set leaves it unset (Human request 2026-10-21,
  // message c1c85ffb).
  const designers: Record<string, AgentModelSetting | undefined> = {codex: luna, claude: undefined, antigravity: model("gemini-4-argon", "high")};
  return [...sets.map(([id, name, models]) => ({id: `factory-${id}`, name,
    // Explorer and Scribe start from the Worker (workLight) model of each set. Supplied sets never choose a Resolver.
    settings: mergeAgentSettings({...Object.fromEntries(AGENT_ROLES.filter(role => role !== "resolver" && role !== "router" && role !== "editor" && role !== "direct" && role !== "designer").map((role, index) => [role, {...(models[index] ?? models[2])}])),
      ...(designers[id] ? {designer: {...designers[id]}} : {})})})),
  // Maestro's stored roles follow the host's providers (refreshMaestroSet); this is its value before the first observation.
  {id: MAESTRO_SET_ID, name: MAESTRO_SET_NAME, settings: mergeAgentSettings(maestroFallbackSettings())}];
}
