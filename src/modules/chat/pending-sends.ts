/** Pending composer sends: the queue item shape, merged delegation envelopes and attachment references. */
import type { AttachmentReference } from "../../common/types/attachment";
import type { ExecutionOptions } from "../../common/types/agent-runtime";
import type { MessageSubmission } from "../../protocol/messages";
import { fileURLToPath } from "node:url";
import type { QueuedMessage } from "../chat-queue/index";
import { localize } from "../../common/localization";
import { ATTACHMENT_REFERENCES_HEADING, ATTACHMENT_REFERENCES_NOTE } from "../../common/request-envelope";
import { withBusinessMode } from "../../common/types/business-mode";
import { withInspectionGuidance, withContractExecutionGuidance } from "./task-selection";
import { stricterPermissionMode } from "../../common/permission-modes";
import { backgroundWorkflowGuidance, delegatedModelGuidance, delegatedPermissionGuidance, orchestratorModeGuidance, ownerWorkspaceGuidance, taskWorkspaceGuidance, workIsolationUnavailableGuidance } from "./delegation-guidance";

/** A queued message (the queue item of `modules/chat-queue`). */
export type PendingSend = QueuedMessage;

export function mergePendingSends(items: readonly PendingSend[], workProfileRecorded = false, failureClassReported = false, taskWorkspaces = false, workIsolation = false, restrictedProfiles = false, roleDirectExceptions = false, taskAllocation = false, modelRecommendation = false, delegationGuidance = false): Pick<PendingSend, "text" | "attachments" | "execution"> & { submissions: MessageSubmission[] } {
  const first = items[0]!;
  if (items.length > 1 && items.some(item => item.execution.intentAnswer)) {
    throw new Error("A linked clarification answer must retain its own request and source message");
  }
  const mode = first.execution.taskMode ?? "direct";
  // Off (the default) keeps the shared checkout; only the Human's toggle selects isolated Work Units.
  // An owner's helpers wait in their worktrees for the Human's merge; delegated tasks are integrated by the runtime.
  const workspaceGuidance = mode === "direct" ? ownerWorkspaceGuidance : taskWorkspaceGuidance;
  const isolationGuidance = first.execution.workIsolation !== true ? ""
    : taskWorkspaces && workIsolation ? workspaceGuidance : workIsolationUnavailableGuidance;
  // A runtime advertising delegationGuidance states every delegation-mode rule in its route instruction; the host then adds
  // only the Human-selected settings, so each rule reaches Main once.
  const routeOwnsDelegation = mode === "orchestrate" && delegationGuidance;
  const routeGuidance = mode !== "orchestrate" ? backgroundWorkflowGuidance
    : routeOwnsDelegation ? "" : orchestratorModeGuidance(workProfileRecorded, failureClassReported, restrictedProfiles, roleDirectExceptions, taskAllocation, modelRecommendation);
  // A direct session works itself and may start helpers (Human decision 2026-11-10), so it gets the Human-selected
  // helper models and permissions, without any delegation-mode route guidance.
  const modelGuidance = mode === "direct"
    ? delegatedModelGuidance(first.execution.agentModels, workProfileRecorded, false, first.execution.providerSwitch) + delegatedPermissionGuidance(first.execution.agentPermissions) + isolationGuidance
    : routeGuidance + delegatedModelGuidance(first.execution.agentModels, workProfileRecorded, routeOwnsDelegation, first.execution.providerSwitch) + delegatedPermissionGuidance(first.execution.agentPermissions) + isolationGuidance;
  const inspectionGuidance = first.execution.inspectionOnly ? withInspectionGuidance("") : "";
  const workflowGuidanceParts: string[] = [];
  const submissions = items.map(item => {
    const restricted = item.execution.inspectionOnly || item.execution.taskMode === "verification";
    const businessMode = restricted ? "normal" : item.execution.businessMode ?? "normal";
    const reference = item.execution.messageId ? `\n[Message reference: ${item.execution.messageId}; receivedAt: ${item.execution.receivedAt ?? "unknown"}]\n` : "";
    const workflowGuidance = reference + withBusinessMode("", businessMode) + withContractExecutionGuidance(item.execution.taskMode);
    workflowGuidanceParts.push(workflowGuidance);
    return {
      taskMode: item.execution.taskMode ?? "direct",
      businessMode,
      goal: !restricted && item.execution.goalMode === true,
      guidance: items.length === 1
        ? modelGuidance + workflowGuidance + inspectionGuidance
        : workflowGuidance + modelGuidance + inspectionGuidance
    };
  });
  if (items.length === 1) return {
    ...first,
    text: withAttachmentReferences(first.text, first.attachments) + (first.execution.shellContext ?? "") + submissions[0]!.guidance,
    submissions
  };
  const composerMessageIds = items.flatMap(item => item.execution.messageId ? [item.execution.messageId] : []);
  const execution = { ...first.execution, ...(composerMessageIds.length ? { composerMessageIds } : {}) };
  if (items.some(item => JSON.stringify(item.execution.documentContext ?? null) !== JSON.stringify(execution.documentContext ?? null))) {
    throw new Error("Queued messages with different evidence selections must run separately");
  }
  // cli-default/omitted can inherit read-only or another unknown session policy.
  // Never infer its permissions from an explicit mode on a different message.
  const inherited = (value: ExecutionOptions["executionMode"]) => value === undefined || value === "cli-default";
  const modes = items.map(item => item.execution.executionMode);
  if (modes.some(inherited) && !modes.every(inherited)) {
    throw new Error(localize("ui.cannot.safely.merge.inherited.and.explicit.permissions.for.queued.messages.restore.them.to.the.input.and.resend.with.matching.execution.permissions"));
  }
  if (items.some(item => item.execution.actor !== execution.actor || item.execution.verifiedWorkRunId !== execution.verifiedWorkRunId)) {
    throw new Error(localize("ui.queued.messages.have.different.execution.owners.or.verification.targets.and.were.not.merged.restore.the.input.for.each.original.target"));
  }
  if (!modes.some(inherited)) {
    execution.executionMode = modes.includes("workspace-write") ? "workspace-write"
      : modes.includes("danger-full-access") ? "danger-full-access" : "bypass";
  }
  // Merged messages run in the most restrictive permission mode any of them was sent in (design-main-chat 26.1).
  const permissionModes = items.flatMap(item => item.execution.permissionMode ? [item.execution.permissionMode] : []);
  if (permissionModes.length) execution.permissionMode = permissionModes.reduce(stricterPermissionMode);
  // Goal continuation needs agreement from every original request.
  if (!items.every(item => item.execution.goalMode === true && item.execution.goalObjective === execution.goalObjective)) {
    execution.goalMode = false;
    delete execution.goalObjective;
  }
  // Each original retains its workflow; do not apply the first workflow to the batch.
  execution.businessMode = "normal";
  return {
    // The queue groups identical delegated settings. Keep each displayed submission
    // complete, but send the common settings once and retain per-message workflows.
    text: modelGuidance + "\n" + items.map((item, index) => `--- 대기 메시지 ${index + 1} 시작 ---\n${withAttachmentReferences(item.text, item.attachments) + (item.execution.shellContext ?? "") + workflowGuidanceParts[index]! + inspectionGuidance}\n--- 대기 메시지 ${index + 1} 끝 ---`).join("\n\n"),
    attachments: items.flatMap(item => [...item.attachments]),
    submissions,
    execution
  };
}

export function withAttachmentReferences(
  text: string,
  attachments: readonly AttachmentReference[]
): string {
  if (attachments.length === 0) return text;
  // Names and URIs are literal reference data, including newlines and tags.
  // Keep every reference and leave image bytes on the native image path.
  const references = attachments.map(attachment => ({
    kind: attachment.kind, name: attachment.name,
    uri: attachment.uri ?? null, mediaType: attachment.mediaType, size: attachment.size
  }));
  const data = JSON.stringify(references).replace(/[<>\u2028\u2029]/g,
    character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `${text}\n\n${ATTACHMENT_REFERENCES_HEADING}\n${data}\n${ATTACHMENT_REFERENCES_NOTE}`;
}

export function runtimeImages(attachments: readonly AttachmentReference[]) {
  return attachments.filter((attachment) => attachment.kind === "image").map((attachment) => {
    if (!attachment.uri?.startsWith("file:") || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(attachment.mediaType ?? "")) {
      throw new Error(localize("ui.unable.to.prepare.the.image.attachment.as.a.safe.local.file.0", attachment.name));
    }
    return {
      path: fileURLToPath(attachment.uri),
      mediaType: attachment.mediaType as "image/png" | "image/jpeg" | "image/gif" | "image/webp"
    };
  });
}
