/**
 * A run's task list and the review of the files it changed, as the webview sees them (design-main-chat 29.2, 29.3).
 * Questions travel with the permission messages (features/permissions.ts).
 */

/** One item of a provider's task list, normalized by the plugin (`plan.progress.items`). */
export interface TodoItem {
  readonly text: string;
  readonly status: "pending" | "in_progress" | "completed";
  readonly activeForm?: string;
}

/** One file a run changed, read from its checkpoints (`exec.py changes`). */
export interface RunChangedFile {
  readonly path: string;
  readonly status: string;
  readonly additions?: number;
  readonly deletions?: number;
  readonly binary?: boolean;
  /** The Human's latest whole-file decision and its hunks' decisions (design-main-chat 29.6). */
  readonly review?: RunChangeReview;
}

export interface RunChangeReview {
  readonly decision?: "accepted" | "reverted";
  readonly hunks?: Readonly<Record<string, "accepted" | "reverted">>;
}

/** The webview messages of this feature; one part of `ClientMessage` (protocol/messages.ts). */
export type RunReviewClientMessage =
  | { readonly type: "changes.request"; readonly agentId: string; readonly runId: string }
  | { readonly type: "changes.open"; readonly agentId: string; readonly runId: string; readonly path: string }
  | { readonly type: "changes.review"; readonly agentId: string; readonly runId: string; readonly path: string; readonly decision: "accept" | "revert"; readonly hunk?: number }
  | { readonly type: "helper.workspace"; readonly workAgentId: string; readonly loopId: string; readonly action: "merge" | "discard" };

/** The host messages of this feature; one part of `HostMessage` (protocol/messages.ts). */
export type RunReviewHostMessage =
  | { readonly type: "run.todos"; readonly runId: string; readonly agentId?: string; readonly items: readonly TodoItem[]; readonly completed: number; readonly total: number }
  | { readonly type: "changes.result"; readonly agentId: string; readonly runId: string; readonly available: boolean; readonly completed?: boolean; readonly reason?: string; readonly code?: "missing" | "native" | "failed"; readonly files: readonly RunChangedFile[] }
  | { readonly type: "changes.reviewed"; readonly agentId: string; readonly runId: string; readonly path: string; readonly hunk?: number; readonly status: string; readonly reason?: string }
  | { readonly type: "helper.workspace.result"; readonly workAgentId: string; readonly loopId: string; readonly action: "merge" | "discard"; readonly status: string; readonly message?: string; readonly files?: readonly string[] };

const MANAGED = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const STATUSES = new Set(["pending", "in_progress", "completed"]);

/** Validates one message of this feature (`parseClientMessage` has already checked its type name). */
export function parseRunReviewMessage(value: Record<string, unknown>): RunReviewClientMessage | undefined {
  if (value.type === "helper.workspace") return parseHelperWorkspace(value);
  const { agentId, runId, path } = value;
  if (typeof agentId !== "string" || !MANAGED.test(agentId) || typeof runId !== "string" || !MANAGED.test(runId)) return undefined;
  if (value.type === "changes.request") return { type: "changes.request", agentId, runId };
  if (typeof path !== "string" || !path || path.length > 4096 || path.includes("\0")) return undefined;
  if (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.split(/[\\/]/).includes("..")) return undefined;
  if (value.type === "changes.open") return { type: "changes.open", agentId, runId, path };
  if (value.type !== "changes.review" || (value.decision !== "accept" && value.decision !== "revert")) return undefined;
  if (value.hunk !== undefined && !(Number.isSafeInteger(value.hunk) && (value.hunk as number) >= 0)) return undefined;
  return { type: "changes.review", agentId, runId, path, decision: value.decision, ...(value.hunk === undefined ? {} : { hunk: value.hunk as number }) };
}

function parseHelperWorkspace(value: Record<string, unknown>): RunReviewClientMessage | undefined {
  const { workAgentId, loopId, action } = value;
  if (typeof workAgentId !== "string" || !MANAGED.test(workAgentId) || typeof loopId !== "string" || !MANAGED.test(loopId)) return undefined;
  return action === "merge" || action === "discard" ? { type: "helper.workspace", workAgentId, loopId, action } : undefined;
}

/** The Human's decisions a changed-file row carries; anything else is dropped. */
function readReview(value: unknown): RunChangeReview | undefined {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : undefined;
  if (!record) return undefined;
  const known = (item: unknown): item is "accepted" | "reverted" => item === "accepted" || item === "reverted";
  const hunks = record.hunks && typeof record.hunks === "object"
    ? Object.fromEntries(Object.entries(record.hunks as Record<string, unknown>).filter((entry): entry is [string, "accepted" | "reverted"] => /^\d{1,6}$/.test(entry[0]) && known(entry[1])))
    : {};
  const review = { ...(known(record.decision) ? { decision: record.decision } : {}), ...(Object.keys(hunks).length ? { hunks } : {}) };
  return Object.keys(review).length ? review : undefined;
}

/** The task list of one `plan` display event; undefined without a usable list. */
export function readTodoItems(value: unknown): readonly TodoItem[] | undefined {
  if (!Array.isArray(value) || value.length > 200) return undefined;
  const items: TodoItem[] = [];
  for (const item of value) {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    if (typeof record.text !== "string" || !record.text.trim() || typeof record.status !== "string" || !STATUSES.has(record.status)) continue;
    items.push({ text: record.text.slice(0, 300), status: record.status as TodoItem["status"],
      ...(typeof record.activeForm === "string" && record.activeForm.trim() ? { activeForm: record.activeForm.slice(0, 300) } : {}) });
  }
  return items;
}

/** The changed files of an `exec.py changes` answer; malformed rows are dropped. */
export function readChangedFiles(value: unknown): readonly RunChangedFile[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).flatMap(item => {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    if (typeof record.path !== "string" || !record.path) return [];
    const count = (field: unknown) => Number.isSafeInteger(field) && (field as number) >= 0 ? field as number : undefined;
    const additions = count(record.additions), deletions = count(record.deletions);
    const review = readReview(record.review);
    return [{ path: record.path, status: typeof record.status === "string" ? record.status.slice(0, 2) : "M",
      ...(additions !== undefined && deletions !== undefined ? { additions, deletions } : {}), ...(record.binary === true ? { binary: true } : {}),
      ...(review ? { review } : {}) }];
  });
}
