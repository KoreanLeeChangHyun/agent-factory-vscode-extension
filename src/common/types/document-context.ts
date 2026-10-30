/** Explicit, versioned evidence for one submission. Selection never confers authority. */
export interface DocumentSelection { readonly path: string; readonly anchor?: string; readonly revision?: string }
export type EvidenceSource =
  | { readonly kind: "run"; readonly agentId: string; readonly runId: string; readonly document: "request" | "result" | "receipt" | "facts"; readonly revision?: string }
  | { readonly kind: "lesson"; readonly id: string; readonly revision?: string }
  | ({ readonly kind: "document" } & DocumentSelection);
export interface DocumentContext {
  readonly query?: string;
  readonly scope?: string;
  readonly allowPartial?: boolean;
  readonly discoverScopes?: boolean;
  readonly includeHistory?: boolean;
  readonly required?: readonly DocumentSelection[];
  readonly selections?: readonly DocumentSelection[];
  readonly evidenceSelections?: readonly EvidenceSource[];
}
export type ExperienceAction = "runs" | "lessons" | "read" | "select" | "sync-status";
export interface ExperienceInput {
  readonly query?: string;
  readonly scope?: string;
  readonly offset?: number;
  readonly limit?: number;
  readonly length?: number;
  readonly source?: EvidenceSource;
}
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
const text = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim());
const revision = (value: unknown) => typeof value === "string" && value.length === 64 && /^[a-f0-9]{64}$/.test(value);
const path = (value: unknown): value is string => text(value) && value.startsWith("docs/") && !value.includes("\\") && !value.includes("\0") && !value.split("/").includes("..");

export function parseEvidenceSource(value: unknown, pinned = false): EvidenceSource | undefined {
  if (!object(value) || Object.values(value).some(item => typeof item === "string" && /[\r\n\0]/.test(item)) || ((pinned || value.revision !== undefined) && !revision(value.revision))) return undefined;
  if (value.kind === "run" && exact(value, ["kind", "agentId", "runId", "document", "revision"]) &&
      typeof value.agentId === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value.agentId) &&
      typeof value.runId === "string" && /^run-[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.runId) &&
      ["request", "result", "receipt", "facts"].includes(String(value.document))) return { ...value } as EvidenceSource;
  if (value.kind === "lesson" && exact(value, ["kind", "id", "revision"]) &&
      typeof value.id === "string" && /^[a-z0-9][a-z0-9-]{0,100}$/.test(value.id)) return { ...value } as EvidenceSource;
  if (value.kind === "document" && exact(value, ["kind", "path", "anchor", "revision"]) && path(value.path) &&
      (value.anchor === undefined || text(value.anchor))) return { ...value } as EvidenceSource;
  return undefined;
}

export function parseDocumentContext(value: unknown): DocumentContext | undefined {
  if (!object(value) || !exact(value, ["query", "scope", "allowPartial", "discoverScopes", "includeHistory", "required", "selections", "evidenceSelections"])) return undefined;
  if (["query", "scope"].some(key => value[key] !== undefined && !text(value[key]))) return undefined;
  if (["allowPartial", "discoverScopes", "includeHistory"].some(key => value[key] !== undefined && typeof value[key] !== "boolean")) return undefined;
  for (const key of ["required", "selections"]) {
    const rows = value[key];
    if (rows !== undefined && (!Array.isArray(rows) || rows.some(row => !object(row) || !exact(row, ["path", "anchor", "revision"]) || !parseEvidenceSource({ ...row, kind: "document" })))) return undefined;
  }
  const evidence = value.evidenceSelections;
  if (evidence !== undefined && (!Array.isArray(evidence) || evidence.some(row => !object(row) || row.kind === "document" || !parseEvidenceSource(row, true)))) return undefined;
  if (!value.query && ![value.required, value.selections, evidence].some(rows => Array.isArray(rows) && rows.length)) return undefined;
  return structuredClone(value) as DocumentContext;
}

export function parseExperienceInput(action: ExperienceAction | "use", value: unknown): ExperienceInput | undefined {
  if (!object(value)) return undefined;
  if (action === "sync-status") return exact(value, []) ? {} : undefined;
  if (action === "runs" || action === "lessons") {
    if (!exact(value, ["query", "scope", "offset", "limit"]) || (value.query !== undefined && typeof value.query !== "string") ||
        (value.scope !== undefined && !text(value.scope))) return undefined;
  } else if (!exact(value, ["source", "offset", "length"]) || !parseEvidenceSource(value.source)) return undefined;
  if (["offset", "limit", "length"].some(key => value[key] !== undefined && (!Number.isSafeInteger(value[key]) || Number(value[key]) < (key === "offset" ? 0 : 1)))) return undefined;
  return structuredClone(value) as ExperienceInput;
}
