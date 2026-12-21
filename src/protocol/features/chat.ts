/** Chat (refactoring unit E10, protocol split): shapes of the chat's own messages that host modules also use. */
import { isPermissionMode, type PermissionMode } from "../../common/permission-modes";
import type { BusinessMode } from "../../common/types/business-mode";
import type { TaskSelection } from "./composer-settings";
import { isRecord, isRuntimeId } from "../../common/field-checks";
import type { AttachmentReference } from "../../common/types/attachment";

/** One command the Human ran, as the next message carries it. */
export interface UserShellRecord {
  readonly command: string;
  readonly cwd?: string;
  readonly exitCode: number | null;
  readonly signal?: string;
  readonly stopped?: boolean;
  readonly error?: string;
  readonly output: string;
  readonly truncated: boolean;
}

/** Why a send's acceptance could not be confirmed: no host record, not found in the run records, the lookup failed, or it belongs to another session. */
export type ChatRejectionReason = "no-record" | "not-found" | "lookup-failed" | "other-session";

/** Captured submission intent and app-added guidance, never the full provider prompt. */
/** What one timeline action did and touched; every field is optional and omitted when unobserved. */
export type ActivityKind = "read" | "search" | "list" | "run" | "test" | "git" | "edit" | "web" | "page" | "tool" | "think" | "skill";

export interface ActivityDetails {
  readonly kind?: ActivityKind;
  /** Path, pattern, query, URL or tool identity the action acted on. */
  readonly target?: string;
  /** Where a search/list ran, or a tool's key argument. */
  readonly scope?: string;
  readonly lineStart?: number;
  readonly lineEnd?: number;
  readonly durationMs?: number;
  /** Only nonzero exit codes are reported. */
  readonly exitCode?: number;
  readonly error?: string;
  /** Reasoning summary shown when a thinking row is opened. */
  readonly summary?: string;
}

export interface MessageSubmission {
  readonly backgroundContinuation?: boolean;
  readonly runId?: string;
  readonly acceptedAt?: string;
  readonly taskMode: TaskSelection;
  readonly businessMode: BusinessMode;
  readonly goal: boolean;
  readonly guidance?: string;
}

/** The chat messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type AttachmentsClientMessage =
  | { readonly type: "contract.open"; readonly id: string }
  | { readonly type: "reference.copy"; readonly id: string }
  | { readonly type: "image.displayed"; readonly runId: string; readonly imageId: string; readonly digest: string; readonly displayed: boolean }
  /** The webview could not add a streamed delta to the output it holds and asks for that output whole. */
  | { readonly type: "chat.output.resync"; readonly id: string }
  | { readonly type: "attachments.addUris"; readonly requestId?: string; readonly uris: readonly string[] }
  | { readonly type: "attachments.createText"; readonly text: string }
  | { readonly type: "attachments.createImage"; readonly id: string; readonly name: string; readonly mediaType: string; readonly size: number; readonly data: string }
  | { readonly type: "attachments.createFile"; readonly id: string; readonly name: string; readonly size: number; readonly data: string }
  | { readonly type: "attachments.restore"; readonly attachments: readonly { readonly id: string; readonly name: string; readonly target: "composer" | "history" }[] }
  | { readonly type: "attachment.convert"; readonly id: string; readonly name: string; readonly requestId: string; readonly mediaType: string }
  | { readonly type: "attachment.converted"; readonly id: string; readonly name: string; readonly mediaType: string; readonly size: number; readonly data: string }
  | { readonly type: "attachment.revealConverted"; readonly id: string }
  /** Settings image tool: an image already resized or re-encoded in the webview, saved as a new file. */
  | { readonly type: "image.tool.save"; readonly id: string; readonly name: string; readonly mediaType: string; readonly size: number; readonly data: string }
  | { readonly type: "image.tool.reveal"; readonly id: string }
  | { readonly type: "attachment.conversionFailed"; readonly id: string }
  | { readonly type: "attachment.open"; readonly id: string }
  | { readonly type: "attachment.remove"; readonly id: string };

/** The chat messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type AttachmentsHostMessage =
  | { readonly type: "attachment.conversionResult"; readonly id: string; readonly path?: string; readonly error?: string }
  | { readonly type: "image.tool.saved"; readonly id: string; readonly path?: string; readonly error?: string }
  | { readonly type: "attachment.encode"; readonly id: string; readonly source: string; readonly mediaType: string; readonly name: string }
  | {
      readonly type: "attachments.add";
      readonly requestId?: string;
      readonly attachments: readonly AttachmentReference[];
    }
  | {
      readonly type: "attachments.restored";
      readonly attachments: readonly (AttachmentReference & { readonly target: "composer" | "history" })[];
    }
  | { readonly type: "attachment.rejected"; readonly id: string }
  | { readonly type: "image.resolved"; readonly href: string; readonly src?: string };

/** Validates one chat message (`parseClientMessage` has already checked its type name). */
export function parseAttachmentsMessage(value: Record<string, unknown>): AttachmentsClientMessage | undefined {
  switch (value.type) {
  case "chat.output.resync":
    return typeof value.id === "string" && /^output-/.test(value.id) && isRuntimeId(value.id.slice(7)) ? { type: value.type, id: value.id } : undefined;
  case "image.displayed":
    return isRuntimeId(value.runId) && typeof value.imageId === "string" && value.imageId.length > 0 && value.imageId.length <= 512 &&
      typeof value.digest === "string" && /^[a-f0-9]{64}$/.test(value.digest) && typeof value.displayed === "boolean"
      ? { type: value.type, runId: value.runId, imageId: value.imageId, digest: value.digest, displayed: value.displayed } : undefined;
  case "attachments.createText":
    if (typeof value.text !== "string" || value.text.length < 8_000) return undefined;
    return { type: value.type, text: value.text };
  case "attachments.createFile": {
    if (!isRuntimeId(value.id)
        || typeof value.name !== "string" || !value.name || value.name.length > 255 || /[\\/\x00-\x1f]/.test(value.name) || [".", ".."].includes(value.name)
        || !Number.isSafeInteger(value.size) || (value.size as number) < 0
        || typeof value.data !== "string") return undefined;
    const content = Buffer.from(value.data, "base64");
    if (content.byteLength !== value.size || content.toString("base64") !== value.data) return undefined;
    return { type: value.type, id: value.id, name: value.name, size: value.size as number, data: value.data };
  }
  case "attachment.converted":
  case "image.tool.save":
  case "attachments.createImage": {
    if (!isRuntimeId(value.id)
        || typeof value.name !== "string" || !value.name || value.name.length > 255
        || typeof value.mediaType !== "string" || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(value.mediaType)
        || typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size < 1
        || typeof value.data !== "string"
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data)) return undefined;
    if (value.type !== "attachments.createImage" && value.mediaType === "image/gif") return undefined;
    const content = Buffer.from(value.data, "base64");
    if (content.byteLength !== value.size || content.toString("base64") !== value.data) return undefined;
    return { type: value.type, id: value.id, name: value.name, mediaType: value.mediaType, size: value.size, data: value.data };
  }
  case "attachments.restore": {
    if (!Array.isArray(value.attachments)) return undefined;
    const attachments = value.attachments.filter((item): item is { id: string; name: string; target: "composer" | "history" } => isRecord(item)
      && isRuntimeId(item.id)
      && typeof item.name === "string" && item.name.length > 0 && item.name.length <= 255
      && (item.target === "composer" || item.target === "history"))
      .map(item => ({ id: item.id, name: item.name, target: item.target }));
    if (attachments.length !== value.attachments.length) return undefined;
    return { type: value.type, attachments };
  }
  case "attachment.convert":
    if (!isRuntimeId(value.id)
        || typeof value.name !== "string" || !value.name || value.name.length > 255
        || !isRuntimeId(value.requestId)
        || typeof value.mediaType !== "string" || !["image/png", "image/jpeg", "image/webp"].includes(value.mediaType)) return undefined;
    return { type: value.type, id: value.id, name: value.name, requestId: value.requestId, mediaType: value.mediaType };
  case "contract.open":
  case "reference.copy":
  case "attachment.revealConverted":
  case "image.tool.reveal":
  case "attachment.conversionFailed":
  case "attachment.open":
  case "attachment.remove":
    if (!isRuntimeId(value.id)) return undefined;
    return { type: value.type, id: value.id };
  case "attachments.addUris":
    if (!Array.isArray(value.uris) || value.uris.length < 1 ||
        (value.requestId !== undefined && !isRuntimeId(value.requestId)) ||
        !value.uris.every(uri => typeof uri === "string" && uri.length <= 4096 && !/[\u0000-\u001f]/.test(uri))) return undefined;
    return { type: value.type, uris: value.uris as string[], ...(value.requestId === undefined ? {} : { requestId: value.requestId as string }) };
  }
  return undefined;
}

// Side questions (/btw), recaps (/recap) and the per-message session options (permission mode, output style), design-main-chat 31.
/** The webview messages of this feature; one part of `ClientMessage` (protocol/messages.ts). */
export type SideQuestionClientMessage =
  | { readonly type: "sideQuestion.ask"; readonly id: string; readonly question?: string; readonly recap?: true };

/** The host messages of this feature; one part of `HostMessage` (protocol/messages.ts). */
export type SideQuestionHostMessage =
  | { readonly type: "sideQuestion.answer"; readonly id: string; readonly answer?: string; readonly error?: string };

export const MAX_SIDE_QUESTION = 2000;
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
/** An output style name as the plugin takes it (`--output-style`). */
export const OUTPUT_STYLE_NAME = /^[A-Za-z0-9][\w .:-]{0,63}$/;

/** Validates one message of this feature (`parseClientMessage` has already checked its type name). */
export function parseSideQuestionMessage(value: Record<string, unknown>): SideQuestionClientMessage | undefined {
  const { id, question, recap } = value;
  if (typeof id !== "string" || !ID.test(id) || (recap !== undefined && recap !== true)) return undefined;
  if (recap === true) return question === undefined ? { type: "sideQuestion.ask", id, recap: true } : undefined;
  if (typeof question !== "string" || !question.trim() || question.length > MAX_SIDE_QUESTION) return undefined;
  return { type: "sideQuestion.ask", id, question };
}

/** Whether a `chat.send` execution's session options are valid: its permission mode and output style, when present. */
export function validSessionExecution(execution: Record<string, unknown>): boolean {
  return (execution.permissionMode === undefined || isPermissionMode(execution.permissionMode))
    && (execution.outputStyle === undefined || (typeof execution.outputStyle === "string" && OUTPUT_STYLE_NAME.test(execution.outputStyle)));
}

/** The session options of a valid `chat.send` execution. */
export function sessionExecution(execution: Record<string, unknown>): { readonly permissionMode?: PermissionMode; readonly outputStyle?: string } {
  return { ...(isPermissionMode(execution.permissionMode) ? { permissionMode: execution.permissionMode } : {}),
    ...(typeof execution.outputStyle === "string" && OUTPUT_STYLE_NAME.test(execution.outputStyle) ? { outputStyle: execution.outputStyle } : {}) };
}

// Tokens and cost by answer, helper and conversation (design-main-chat 32.4) ---------------------------------------------
/**
 * Tokens and cost of a conversation's answers and helpers, and their total (design-main-chat 32.4), as the plugin reports
 * them (`exec.py conversation-usage`). Every number is what the runs recorded: unknown stays `null`, never zero. Cost is
 * the provider's list-price estimate (Claude `total_cost_usd`); a provider without one leaves it `null`.
 */

/** One answer's, helper's or conversation's usage. `provider` names the answer's provider, for the reason cost is absent. */
export interface UsageView {
  readonly inputTokens: number | null;
  readonly cachedInputTokens: number | null;
  readonly cacheWriteInputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costUsd: number | null;
  /** Runs that reported usage, and those that reported none (helpers and the total only). */
  readonly runs?: number;
  readonly unreportedRuns?: number;
  /** Reporting runs whose cost is unknown (helpers and the total only). */
  readonly costUnknownRuns?: number;
  /** The answer reported cost, though its share could not be separated (`costReports` > 0 with `costUsd` null). */
  readonly costReported?: boolean;
  readonly provider?: string;
}

/** The host messages of this feature; one part of `HostMessage` (protocol/messages.ts). */
export type RunUsageHostMessage =
  | { readonly type: "usage.conversation"; readonly agentId: string; readonly conversationId: string | null;
    readonly answers: Readonly<Record<string, UsageView>>; readonly helpers: Readonly<Record<string, UsageView>>; readonly total: UsageView };

const COUNTS = ["inputTokens", "cachedInputTokens", "cacheWriteInputTokens", "outputTokens"] as const;
const RUN_COUNTS = ["runs", "unreportedRuns", "costUnknownRuns"] as const;
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/;
const MAX_ENTRIES = 2000;

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** One usage record of the plugin's document, or undefined when it reported nothing to show. */
export function readUsageView(value: unknown): UsageView | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  const cost = typeof record.costUsd === "number" && Number.isFinite(record.costUsd) && record.costUsd >= 0 ? record.costUsd : null;
  const view: Record<string, unknown> = Object.fromEntries(COUNTS.map(key => [key, count(record[key])]));
  view.costUsd = cost;
  for (const key of RUN_COUNTS) if (count(record[key]) !== null) view[key] = record[key];
  if (cost === null && count(record.costReports) && Number(record.costReports) > 0) view.costReported = true;
  if (typeof record.provider === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(record.provider)) view.provider = record.provider;
  if (view.inputTokens === null && view.outputTokens === null && cost === null) return undefined;
  return view as unknown as UsageView;
}

function readMap(value: unknown): Record<string, UsageView> {
  const result: Record<string, UsageView> = {};
  if (!value || typeof value !== "object") return result;
  for (const [key, entry] of Object.entries(value).slice(-MAX_ENTRIES)) {
    const view = KEY.test(key) ? readUsageView(entry) : undefined;
    if (view) result[key] = view;
  }
  return result;
}

const EMPTY: UsageView = { inputTokens: null, cachedInputTokens: null, cacheWriteInputTokens: null, outputTokens: null, costUsd: null };

/** The `usage.conversation` message from `exec.py conversation-usage`, or undefined for another document. */
export function readConversationUsage(document: unknown, agentId: string): RunUsageHostMessage | undefined {
  if (!document || typeof document !== "object") return undefined;
  const record = document as Record<string, unknown>;
  if (record.kind !== "conversation-usage" || record.agentId !== agentId) return undefined;
  return { type: "usage.conversation", agentId,
    conversationId: typeof record.conversationId === "string" ? record.conversationId : null,
    answers: readMap(record.answers), helpers: readMap(record.helpers), total: readUsageView(record.total) ?? EMPTY };
}
