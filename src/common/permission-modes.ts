/**
 * Claude Code permission modes, per-tool approval requests and plan review of the single–helper chat
 * (design-main-chat 26, docs/skills/design-main-chat/references/permission-modes.md). The plugin decides what each
 * provider supports (capability `permissions`); the host only carries modes, requests and decisions.
 */
export const PERMISSION_MODES = ["default", "acceptEdits", "plan", "auto", "bypassPermissions"] as const;
export type PermissionMode = typeof PERMISSION_MODES[number];

export const PERMISSION_DECISIONS = ["allow", "deny", "always", "acceptEdits", "default", "keepPlanning", "answer", "decline"] as const;
export type PermissionDecision = typeof PERMISSION_DECISIONS[number];

/** What the provider's chat path supports and why the rest is unavailable (capability `permissions`). */
export interface PermissionCapability {
  readonly modes: readonly PermissionMode[];
  readonly prompts: boolean;
  readonly alwaysAllow: boolean;
  readonly planReview: boolean;
  /** Whether a run can take the answer to its provider's question (design-main-chat 29.1); false names a reason. */
  readonly questions: boolean;
  readonly reasons: Readonly<Record<string, string>>;
}

/** One question of a provider's question request (Claude AskUserQuestion, Codex request_user_input; design 29.1.1). */
export interface ProviderQuestion {
  readonly id: string;
  readonly header?: string;
  readonly text: string;
  readonly options: readonly { readonly label: string; readonly description?: string }[];
  readonly multiSelect: boolean;
  readonly secret: boolean;
}

/** The Human's answers to a question request: question id to its answers. */
export type QuestionAnswers = Readonly<Record<string, readonly string[]>>;

/** One open approval or plan request of a run (`permission.requested`). */
export interface PermissionRequest {
  readonly id: string;
  readonly kind: "tool" | "plan" | "question";
  readonly category: string;
  readonly tool?: string;
  readonly title?: string;
  readonly command?: string;
  readonly path?: string;
  readonly diff?: string;
  readonly plan?: string;
  readonly questions?: readonly ProviderQuestion[];
  readonly choices: readonly PermissionDecision[];
  readonly disabled: Readonly<Record<string, string>>;
  readonly agentId: string;
  readonly runId: string;
  readonly provider?: string;
}

export type PermissionEvent =
  | { readonly kind: "request"; readonly request: PermissionRequest }
  | { readonly kind: "resolved"; readonly id: string; readonly decision: string; readonly source: string; readonly message?: string; readonly answers?: QuestionAnswers }
  | { readonly kind: "mode"; readonly mode: PermissionMode };

/** The former execution permission values and their nearest mode (design 26.2). */
const LEGACY: Readonly<Record<string, PermissionMode>> = {
  "cli-default": "default", "read-only": "default", "workspace-write": "acceptEdits",
  "danger-full-access": "bypassPermissions", bypass: "bypassPermissions"
};

export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === "string" && (PERMISSION_MODES as readonly string[]).includes(value);
}

/** A mode, or a former execution permission value moved to its nearest mode; undefined for anything else. */
export function permissionModeOf(value: unknown): PermissionMode | undefined {
  if (isPermissionMode(value)) return value;
  return typeof value === "string" ? LEGACY[value] : undefined;
}

/**
 * The execution policy a mode's run is captured with. As in Claude Code, the mode itself is the approval: tool calls are
 * approved in the chat and plan mode reviews the plan, so the run carries no separate run-level approval gate (which
 * made Codex stop before starting, observed 2026-12-20). The sandbox stays full access because a narrower OS sandbox
 * fails outright where user namespaces are unavailable (bwrap "Failed RTM_NEWADDR").
 */
export function executionModeForPermission(_mode: PermissionMode): "bypass" {
  return "bypass";
}

const STRICTNESS: readonly PermissionMode[] = ["plan", "default", "acceptEdits", "auto", "bypassPermissions"];

/** The more restrictive of two modes, for merging queued messages. */
export function stricterPermissionMode(first: PermissionMode, second: PermissionMode): PermissionMode {
  return STRICTNESS.indexOf(first) <= STRICTNESS.indexOf(second) ? first : second;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function reasons(value: unknown): Readonly<Record<string, string>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string" && Boolean(entry[1])));
}

export function readPermissionCapability(value: unknown): PermissionCapability | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.modes)) return undefined;
  return {
    modes: record.modes.filter(isPermissionMode), prompts: record.prompts === true, alwaysAllow: record.alwaysAllow === true,
    planReview: record.planReview === true, questions: record.questions === true, reasons: reasons(record.reasons)
  };
}

export function readPermissionRequest(value: unknown): PermissionRequest | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const id = text(record.id), agentId = text(record.agentId), runId = text(record.runId);
  if (!id || !/^perm-[A-Za-z0-9]{1,64}$/.test(id) || !agentId || !runId || !["tool", "plan", "question"].includes(record.kind as string)) return undefined;
  const choices = Array.isArray(record.choices) ? record.choices.filter((choice): choice is PermissionDecision =>
    (PERMISSION_DECISIONS as readonly string[]).includes(choice as string)) : [];
  if (!choices.length) return undefined;
  const optional = Object.fromEntries((["tool", "title", "command", "path", "diff", "plan", "provider"] as const)
    .map(key => [key, text(record[key])]).filter(([, field]) => field !== undefined));
  const questions = record.kind === "question" ? readQuestions(record.questions) : undefined;
  if (record.kind === "question" && !questions) return undefined;
  return { id, kind: record.kind as PermissionRequest["kind"], category: text(record.category) ?? "tool", ...optional,
    ...(questions ? { questions } : {}), choices, disabled: reasons(record.disabled), agentId, runId };
}

/** A question request's questions; undefined when any is malformed (the plugin normalized them, design 29.1.1). */
export function readQuestions(value: unknown): readonly ProviderQuestion[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > 8) return undefined;
  const questions: ProviderQuestion[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return undefined;
    const record = item as Record<string, unknown>;
    const id = text(record.id), body = text(record.text);
    if (!id || !body || !Array.isArray(record.options) || record.options.length > 12) return undefined;
    const options = record.options.map(option => {
      const entry = option && typeof option === "object" ? option as Record<string, unknown> : {};
      const label = text(entry.label), description = text(entry.description);
      return label ? { label, ...(description ? { description } : {}) } : undefined;
    });
    if (options.some(option => !option)) return undefined;
    const header = text(record.header);
    questions.push({ id, ...(header ? { header } : {}), text: body, options: options as ProviderQuestion["options"],
      multiSelect: record.multiSelect === true, secret: record.secret === true });
  }
  return questions;
}

/** Answers keyed by question id: lists of nonempty strings, bounded; anything else is dropped. */
export function readQuestionAnswers(value: unknown): QuestionAnswers | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>).slice(0, 8).flatMap(([key, items]) => {
    const list = Array.isArray(items) ? items.filter((item): item is string => typeof item === "string" && Boolean(item.trim()) && item.length <= 8000).slice(0, 13) : [];
    return key && key.length <= 300 && list.length ? [[key, list] as const] : [];
  });
  return Object.fromEntries(entries);
}

/** The permission update of one screen event (`permissionRequest`, `permissionResolved`, `permissionMode`). */
export function readPermissionEvent(event: { readonly type: string } & Readonly<Record<string, unknown>>): PermissionEvent | undefined {
  if (event.type === "permissionRequest") {
    const request = readPermissionRequest(event.request);
    return request ? { kind: "request", request } : undefined;
  }
  if (event.type === "permissionResolved") {
    const id = text(event.id), decision = text(event.decision);
    if (!id || !decision) return undefined;
    const message = text(event.message), answers = readQuestionAnswers(event.answers);
    return { kind: "resolved", id, decision, source: text(event.source) ?? "user", ...(message ? { message } : {}),
      ...(answers && Object.keys(answers).length ? { answers } : {}) };
  }
  if (event.type === "permissionMode") return isPermissionMode(event.mode) ? { kind: "mode", mode: event.mode } : undefined;
  return undefined;
}
