/** Permission modes, approval cards and plan review as the webview sees them (design-main-chat 26.4). */
import {
  PERMISSION_DECISIONS, isPermissionMode, readQuestionAnswers,
  type PermissionDecision, type PermissionEvent, type PermissionMode, type QuestionAnswers
} from "../../common/permission-modes";

/** The permission messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type PermissionsClientMessage =
  | { readonly type: "permission.mode.select"; readonly mode: PermissionMode }
  | {
      readonly type: "permission.respond"; readonly agentId: string; readonly runId: string; readonly requestId: string;
      readonly decision: PermissionDecision; readonly message?: string;
      /** A question request's answers (design-main-chat 29.1.1). */
      readonly answers?: QuestionAnswers;
    };

/** The permission messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type PermissionsHostMessage =
  | { readonly type: "permission.event"; readonly event: PermissionEvent; readonly runId: string }
  | { readonly type: "permission.updated"; readonly mode: PermissionMode }
  | { readonly type: "permission.failed"; readonly requestId: string; readonly text: string };

const MANAGED = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** Validates one permission message (`parseClientMessage` has already checked its type name). */
export function parsePermissionsMessage(value: Record<string, unknown>): PermissionsClientMessage | undefined {
  if (value.type === "permission.mode.select") return isPermissionMode(value.mode) ? { type: "permission.mode.select", mode: value.mode } : undefined;
  if (value.type !== "permission.respond") return undefined;
  const { agentId, runId, requestId, decision, message, answers } = value;
  if (typeof agentId !== "string" || !MANAGED.test(agentId) || typeof runId !== "string" || !MANAGED.test(runId)) return undefined;
  if (typeof requestId !== "string" || !/^perm-[A-Za-z0-9]{1,64}$/.test(requestId)) return undefined;
  if (typeof decision !== "string" || !(PERMISSION_DECISIONS as readonly string[]).includes(decision)) return undefined;
  if (message !== undefined && (typeof message !== "string" || message.length > 20_000)) return undefined;
  const read = answers === undefined ? undefined : readQuestionAnswers(answers);
  if (answers !== undefined && !read) return undefined;
  return { type: "permission.respond", agentId, runId, requestId, decision: decision as PermissionDecision,
    ...(typeof message === "string" && message.trim() ? { message: message.trim() } : {}), ...(read ? { answers: read } : {}) };
}
