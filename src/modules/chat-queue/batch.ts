import type { ExecutionOptions } from "../../common/types/agent-runtime";

/**
 * The index of the first queued message that cannot share one dispatch with the first, or -1 when all can.
 * Each input retains its action; incompatible actions cannot share a dispatch.
 */
export function batchBoundary(next: readonly { readonly execution: ExecutionOptions }[]): number {
  return next.findIndex((item, index) => (index > 0 && Boolean(item.execution.intentAnswer || next[0]!.execution.intentAnswer))
    || (item.execution.businessMode === "maestro") !== (next[0]!.execution.businessMode === "maestro")
    || (item.execution.taskMode ?? "direct") !== (next[0]!.execution.taskMode ?? "direct")
    || item.execution.deliveryId !== next[0]!.execution.deliveryId
    || JSON.stringify(item.execution.documentContext ?? null) !== JSON.stringify(next[0]!.execution.documentContext ?? null)
    || JSON.stringify(item.execution.agentPermissions ?? {}) !== JSON.stringify(next[0]!.execution.agentPermissions ?? {})
    || JSON.stringify(item.execution.agentModels ?? {}) !== JSON.stringify(next[0]!.execution.agentModels ?? {})
    // A sent message keeps the model, effort and Fast captured at send; only identical settings share a dispatch
    // (Human request 2026-10-19).
    || item.execution.model !== next[0]!.execution.model
    || item.execution.reasoningEffort !== next[0]!.execution.reasoningEffort
    || Boolean(item.execution.fast) !== Boolean(next[0]!.execution.fast)
    || Boolean(item.execution.inspectionOnly) !== Boolean(next[0]!.execution.inspectionOnly)
    || Boolean(item.execution.workIsolation) !== Boolean(next[0]!.execution.workIsolation)
    || Boolean(item.execution.goalMode) !== Boolean(next[0]!.execution.goalMode)
    || (item.execution.goalMode === true && item.execution.goalObjective !== next[0]!.execution.goalObjective));
}
