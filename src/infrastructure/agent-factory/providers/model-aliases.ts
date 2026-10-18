/**
 * Short display names for model IDs, kept in a separate repository so a new alias needs only a commit there,
 * not an extension release. A model without an alias is shown with its full ID.
 */
export const MODEL_ALIASES_URL = "https://raw.githubusercontent.com/KoreanLeeChangHyun/agent-factory-model-aliases/main/aliases.json";
const MAX_AGE_MS = 10 * 60_000;
const MAX_ALIAS_LENGTH = 32;

export type ModelAliases = Readonly<Record<string, string>>;

/** Keeps only string-to-string entries with a non-empty, bounded alias. */
export function parseModelAliases(value: unknown): ModelAliases {
  const aliases = value && typeof value === "object" ? (value as { aliases?: unknown }).aliases : undefined;
  if (!aliases || typeof aliases !== "object" || Array.isArray(aliases)) return {};
  const result: Record<string, string> = {};
  for (const [model, alias] of Object.entries(aliases)) {
    if (typeof alias === "string" && alias.trim() && alias.length <= MAX_ALIAS_LENGTH) result[model] = alias.trim();
  }
  return result;
}

/** Reads the alias file at most once per 10 minutes; concurrent callers share one request and a failure yields no aliases. */
export function modelAliasReader(read: () => Promise<unknown> = async () => {
  const response = await fetch(MODEL_ALIASES_URL, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Model aliases: HTTP ${response.status}`);
  return response.json();
}, now: () => number = Date.now): () => Promise<ModelAliases> {
  let cached: { readonly at: number; readonly aliases: ModelAliases } | undefined;
  let pending: Promise<ModelAliases> | undefined;
  return () => {
    if (cached && now() - cached.at < MAX_AGE_MS) return Promise.resolve(cached.aliases);
    return pending ??= read().then(parseModelAliases, () => cached?.aliases ?? {}).then(aliases => {
      cached = { at: now(), aliases }; pending = undefined; return aliases;
    });
  };
}
