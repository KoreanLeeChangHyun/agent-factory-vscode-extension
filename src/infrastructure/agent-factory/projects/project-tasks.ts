/** Read-only projections of loop state into project task and domain records. */
import { MANAGED_ID, readRecordOrUndefined, textOf } from "../runtime/runtime-records";
import type { ProjectDomains, ProjectTaskEntry } from "../../../protocol/messages";
import { sep } from "node:path";

/** Read-only loop projection preserving complete briefs; private paths remain in the host. */
export function projectTaskEntry(state: Record<string, unknown>, workAgentId?: string, loopId?: string): ProjectTaskEntry | undefined {
  const workflow = readRecordOrUndefined(state.workflow);
  if (!workflow || typeof workflow.id !== "string" || !MANAGED_ID.test(workflow.id) || typeof workflow.title !== "string" || !Array.isArray(workflow.tasks)) return undefined;
  const parentPath = typeof state.parentStatePath === "string" ? state.parentStatePath.split(sep) : [];
  const mainAgentId = parentPath.at(-4);
  const contract = readRecordOrUndefined(state.contract);
  // The domain ID linked at start applies to the tasks that recorded the same allocation domain name.
  const linked = readRecordOrUndefined(readRecordOrUndefined(state.domainLinks)?.work);
  const fold = (value: unknown) => String(value ?? "").split(/\s+/).filter(Boolean).join(" ").toLocaleLowerCase();
  const tasks = workflow.tasks.flatMap(value => {
    const task = readRecordOrUndefined(value);
    if (!task || typeof task.id !== "string" || typeof task.title !== "string") return [];
    // The existing control-center contract uses the loop's explicit role binding when a task has no override.
    const assignedWork = task.workAgentId ?? state.workAgentId;
    const assignedVerification = task.verificationAgentId ?? state.verificationAgentId;
    const allocation = projectTaskAllocation(task.allocation);
    return [{ id: task.id, title: task.title,
      // The work area Main recorded at assignment; absent means none was recorded, and it is never inferred.
      ...(typeof allocation?.domain === "string" ? { domain: allocation.domain } : {}),
      ...(typeof linked?.domainId === "string" && /^domain-[0-9a-f]{12}$/.test(linked.domainId) && typeof allocation?.domain === "string"
        && fold(linked.allocationDomain) === fold(allocation.domain) ? { domainId: linked.domainId } : {}),
      ...(typeof task.description === "string" ? { description: task.description } : {}),
      ...(typeof task.completionCriteria === "string" ? { completionCriteria: task.completionCriteria } : {}),
      ...(Number.isSafeInteger(task.userRevisionCount) ? { userRevisionCount: Number(task.userRevisionCount) } : {}),
      ...(allocation ? { allocation } : {}),
      ...(typeof task.workStatus === "string" ? { workStatus: task.workStatus } : {}),
      ...(typeof assignedWork === "string" && MANAGED_ID.test(assignedWork) ? { workAgentId: assignedWork } : {}),
      ...(typeof assignedVerification === "string" && MANAGED_ID.test(assignedVerification) ? { verificationAgentId: assignedVerification } : {}),
      ...(["work", "plan-work"].includes(String(readRecordOrUndefined(state.execution)?.taskMode))
        ? { verificationDisposition: "not-requested" as const }
        : state.humanSkip && task.verificationStatus !== "completed" && task.workStatus === "completed"
          ? { verificationDisposition: "human-skipped" as const } : {}),
      ...(typeof task.verificationStatus === "string" ? { verificationStatus: task.verificationStatus } : {}) }];
  });
  return {
    id: workflow.id, title: workflow.title, ...(workAgentId ? { workAgentId } : {}), ...(loopId ? { loopId } : {}),
    ...(state.requestedBy === "human" ? { requestedBy: "human" as const } : {}),
    ...(typeof state.latestWorkRunId === "string" && MANAGED_ID.test(state.latestWorkRunId) ? { latestWorkRunId: state.latestWorkRunId } : {}),
    ...(Array.isArray(state.handoffs) && state.handoffs.length ? { handoffs: projectTaskHandoffs(state.handoffs) } : {}),
    ...(typeof state.phase === "string" ? { phase: state.phase } : {}), status: typeof state.status === "string" ? state.status : "unknown", tasks,
    ...(typeof state.createdAt === "string" ? { createdAt: state.createdAt } : {}),
    ...(typeof state.updatedAt === "string" ? { updatedAt: state.updatedAt } : {}),
    ...(mainAgentId && MANAGED_ID.test(mainAgentId) && parentPath.at(-3) === "runs" ? { mainAgentId } : {}),
    ...(contract && typeof contract.id === "string" && contract.id
      ? { contract: { id: contract.id, ...(Number.isInteger(contract.version) ? { version: contract.version as number } : {}) } } : {})
  };
}

/** Handoff facts for display; the authorization reference, evidence and bundle stay in the loop record. */
export function projectTaskHandoffs(values: readonly unknown[]): import("../../../protocol/messages").ProjectTaskHandoff[] {
  return values.flatMap(value => {
    const record = readRecordOrUndefined(value);
    if (!record || typeof record.id !== "string" || typeof record.fromAgentId !== "string" || typeof record.toAgentId !== "string") return [];
    const text = (key: string) => typeof record[key] === "string" && record[key] ? { [key]: (record[key] as string).slice(0, 2_000) } : {};
    return [{ id: record.id, fromAgentId: record.fromAgentId, toAgentId: record.toAgentId,
      ...text("taskId"), ...text("fromProvider"), ...text("toProvider"), ...text("fromModel"), ...text("toModel"),
      ...text("reason"), ...text("actor"), ...text("createdAt"), ...text("toRunId") }];
  });
}

/** Supervision verdicts for display: known fields only, never state paths. */
export function projectSupervision(value: Record<string, unknown>): Record<string, unknown> {
  const row = (item: unknown) => {
    const record = readRecordOrUndefined(item);
    if (!record) return [];
    const pick = Object.fromEntries(["loopId", "taskId", "title", "verdict", "state", "loopStatus", "phase", "decisionId", "nextAction", "trigger", "reportedAt"]
      .flatMap(key => typeof record[key] === "string" ? [[key, record[key]]] : []));
    const seconds = Object.fromEntries(["elapsedSeconds", "idleSeconds", "waitingSeconds"]
      .flatMap(key => typeof record[key] === "number" ? [[key, record[key]]] : []));
    return [{ ...pick, ...seconds, reasons: Array.isArray(record.reasons) ? record.reasons.filter(reason => typeof reason === "string") : [] }];
  };
  const list = (key: string) => Array.isArray(value[key]) ? (value[key] as unknown[]).flatMap(row) : [];
  return { observedAt: typeof value.observedAt === "string" ? value.observedAt : undefined,
    settings: readRecordOrUndefined(value.settings) ?? {}, verdicts: list("verdicts"), alerts: list("alerts"),
    errors: Array.isArray(value.errors) ? value.errors.flatMap(item => typeof readRecordOrUndefined(item)?.error === "string" ? [String(readRecordOrUndefined(item)!.error)] : []) : [] };
}

/** Only known allocation fields leave the host, never private run payloads or credentials. */
export function projectTaskAllocation(value: unknown): Record<string, unknown> | undefined {
  const allocation = readRecordOrUndefined(value);
  if (!allocation || allocation.schemaVersion !== 1) return undefined;
  const strings = (record: unknown, keys: string[]) => {
    const source = readRecordOrUndefined(record);
    if (!source) return {};
    return Object.fromEntries(keys.flatMap(key => typeof source[key] === "string" || typeof source[key] === "boolean" ? [[key, source[key]]] : []));
  };
  const list = (key: string, keys: string[]) => Array.isArray(allocation[key]) ? (allocation[key] as unknown[]).map(item => strings(item, keys)) : [];
  const domain = typeof allocation.domain === "string" && allocation.domain.trim() && allocation.domain.length <= 80 && !/[\u0000-\u001f\u007f]/.test(allocation.domain)
    ? allocation.domain.trim() : undefined;
  return { schemaVersion: 1, ...strings(allocation, ["unitReason", "writeScopeReason", "parallelCandidate"]), ...(domain ? { domain } : {}),
    profile: strings(allocation.profile, ["id", "reason"]), session: strings(allocation.session, ["strategy", "reason"]),
    readScope: Array.isArray(allocation.readScope) ? allocation.readScope.filter(item => typeof item === "string") : [],
    inputs: list("inputs", ["source", "revision", "capturedAt", "confirmed"]),
    dependencies: list("dependencies", ["taskId", "source", "revision", "capturedAt", "confirmed"]),
    sharedResources: list("sharedResources", ["resource", "ownerTaskId", "confirmed", "evidence"]) };
}

/** Commands the worker received for one task, from managed loop records only: the accepted request, then additions. */
export function projectTaskCommands(state: Record<string, unknown>, task: { id: string; description?: string }, runs: readonly import("../../../protocol/messages").ProjectTaskRun[]): import("../../../protocol/messages").ProjectTaskCommand[] {
  const ended = state.status === "completed" || state.status === "cancelled" || state.status === "failed" || state.status === "runtime-error";
  const firstWork = runs.find(run => run.role === "work");
  const sender = state.requestedBy === "human" ? "human" as const : typeof state.parentStatePath === "string" ? "main" as const : undefined;
  const commands: import("../../../protocol/messages").ProjectTaskCommand[] = [];
  if (typeof task.description === "string") {
    commands.push({ kind: "request", text: task.description, ...(sender ? { sender } : {}),
      ...(typeof state.createdAt === "string" ? { at: state.createdAt } : {}),
      // Delivery is recorded only once a Work run exists; before that the request is accepted and waiting.
      status: firstWork ? "delivered" : ended ? "undelivered" : "queued", ...(firstWork ? { runId: firstWork.runId } : {}) });
  }
  for (const value of Array.isArray(state.steering) ? state.steering : []) {
    const item = readRecordOrUndefined(value);
    if (!item || item.taskId !== task.id || typeof item.message !== "string") continue;
    const delivered = item.status === "delivered";
    commands.push({ kind: "addition", text: item.message,
      ...(item.actor === "human" || item.actor === "ai" || item.actor === "main" ? { sender: item.actor } : {}),
      ...(typeof item.createdAt === "string" ? { at: item.createdAt } : {}),
      status: delivered ? "delivered" : ended ? "undelivered" : "queued",
      ...(delivered && typeof item.continuationRunId === "string" ? { runId: item.continuationRunId } : {}) });
  }
  for (const value of Array.isArray(state.userRevisions) ? state.userRevisions : []) {
    const item = readRecordOrUndefined(value);
    if (!item || item.taskId !== task.id || typeof item.message !== "string") continue;
    commands.push({ kind: "revision", text: item.message,
      ...(Number.isSafeInteger(item.number) ? { number: Number(item.number) } : {}),
      ...(Number.isSafeInteger(item.baseRequestRevision) ? { baseRevision: Number(item.baseRequestRevision) } : {}),
      ...(item.actor === "human" || item.actor === "main" ? { sender: item.actor } : {}),
      ...(textOf(item.createdAt) ? { at: String(item.createdAt) } : {}),
      status: item.status === "delivered" ? "delivered" : ended ? "undelivered" : "queued",
      ...(textOf(item.continuationRunId) ? { runId: String(item.continuationRunId) } : {}) });
  }
  return commands.sort((left, right) => left.kind === "request" ? -1 : right.kind === "request" ? 1
    : left.at && right.at ? left.at.localeCompare(right.at) : 0);
}

/** Only the known editable domain fields leave the host. */
export function projectDomains(value: Record<string, unknown>): ProjectDomains {
  const change = (record: unknown) => {
    const source = readRecordOrUndefined(record);
    return { actor: source?.actor === "human" ? "human" as const : "ai" as const,
      at: typeof source?.at === "string" ? source.at : "", source: typeof source?.source === "string" ? source.source : "" };
  };
  const domains = (Array.isArray(value.domains) ? value.domains : []).flatMap(item => {
    const domain = readRecordOrUndefined(item);
    if (!domain || typeof domain.id !== "string" || !/^domain-[0-9a-f]{12}$/.test(domain.id) || typeof domain.name !== "string") return [];
    return [{ id: domain.id, name: domain.name,
      ...(domain.provisional === true ? { provisional: true } : {}), ...(domain.proposed === true ? { proposed: true } : {}),
      ...(domain.common === true ? { common: true } : {}),
      ...(readRecordOrUndefined(domain.archived) ? { archived: change(domain.archived) } : {}), aliases: Array.isArray(domain.aliases) ? domain.aliases.filter((alias): alias is string => typeof alias === "string") : [],
      createdBy: change(domain.createdBy), nameSetBy: change(domain.nameSetBy) }];
  });
  const assignments = Object.fromEntries(Object.entries(readRecordOrUndefined(value.assignments) ?? {}).flatMap(([agentId, item]) => {
    const assignment = readRecordOrUndefined(item);
    if (!MANAGED_ID.test(agentId) || !assignment || !(assignment.domainId === null || domains.some(domain => domain.id === assignment.domainId))) return [];
    return [[agentId, { domainId: assignment.domainId as string | null, setBy: change(assignment.setBy) }]];
  }));
  const removedWorkers = Object.fromEntries(Object.entries(readRecordOrUndefined(value.removedWorkers) ?? {}).flatMap(([agentId, item]) =>
    MANAGED_ID.test(agentId) && readRecordOrUndefined(item) ? [[agentId, { removedBy: change(readRecordOrUndefined(item)!.removedBy) }]] : []));
  // Merged IDs stay resolvable so tasks that recorded them follow the merge.
  const mergedDomains = Object.fromEntries(Object.entries(readRecordOrUndefined(value.mergedDomains) ?? {}).flatMap(([domainId, item]) => {
    const merged = readRecordOrUndefined(item);
    return /^domain-[0-9a-f]{12}$/.test(domainId) && merged && typeof merged.name === "string" && typeof merged.mergedInto === "string"
      ? [[domainId, { name: merged.name, aliases: Array.isArray(merged.aliases) ? merged.aliases.filter((alias): alias is string => typeof alias === "string") : [], mergedInto: merged.mergedInto }]] : [];
  }));
  const conductors = Object.fromEntries(Object.entries(readRecordOrUndefined(value.conductors) ?? {}).flatMap(([agentId, item]) => {
    const label = readRecordOrUndefined(item);
    return MANAGED_ID.test(agentId) && label && typeof label.domainId === "string" && /^domain-[0-9a-f]{12}$/.test(label.domainId)
      ? [[agentId, { domainId: label.domainId, setBy: change(label.setBy) }]] : [];
  }));
  return { revision: Number.isSafeInteger(value.revision) ? value.revision as number : 0, domains, assignments, removedWorkers,
    ...(Object.keys(mergedDomains).length ? { mergedDomains } : {}), ...(Object.keys(conductors).length ? { conductors } : {}) };
}

/**
 * The report's outcome in one short line, by rule only: sentences that state an output, a value, a count or a remaining
 * problem win over narration ("I ran the command"), boilerplate about lessons, audits and Verification is skipped, and long
 * inline code (a command) is dropped since the full report stays one click away. Words and numbers are only removed,
 * never added or rewritten. Undefined when no sentence states such an outcome; the caller then falls back.
 */
export function resultHighlight(text: string): string | undefined {
  // The outcome is stated near the top: the first two prose paragraphs, each line its own sentence source.
  const paragraphs = text.split(/\r?\n\s*\r?\n/).map(block => block.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !/^(#{1,6}\s|```|~~~|\||-{3,}$|>)/.test(line)).map(line => line.replace(/^(?:[-*+]|\d+[.)])\s+/, "")))
    .filter(lines => lines.length).slice(0, 2);
  const sentences = paragraphs.flat().flatMap(line => line.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").split(/(?<=[.!?。])\s+/))
    .map(value => value.trim()).filter(value => value.length >= 6 && value.length <= 200).slice(0, 8);
  const boilerplate = /lesson|교훈|audit|감사|Verification|검증은 요청|Goal 사용량|tokens|변경 경로는 없|changedPaths|작업트리 변경은 보존|사용자님 결정은 없|run-local|occurrence/i;
  const outcome = /(출력|stdout|stderr|결과는|결과가|종료 코드|exit code|통과|실패|성공|오류|남은|미해결|미확인|확인하지 못|\d+\s*(회|건|개|개의|%|초|분|행|명|줄|파일|tests?|passed|failed))/i;
  const scored = sentences.map((sentence, index) => {
    if (boilerplate.test(sentence)) return { sentence, index, score: -1 };
    const value = /`[^`]{1,24}`|\d/.test(sentence) ? 2 : 0;
    return { sentence, index, score: (outcome.test(sentence) ? 2 : 0) + value };
  }).filter(item => item.score >= 3);
  if (!scored.length) return undefined;
  const best = scored.sort((left, right) => right.score - left.score || left.index - right.index)[0]!.sentence;
  // Drop long inline code (commands) with the particle that tied it to the sentence; short code keeps its text.
  const line = best.replace(/`([^`]{25,})`\s*(?:의|를|을|로|으로|에서)?\s*/g, "").replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__/g, "").replace(/\(\s*\)/g, "").replace(/^(사용자님|Dear user)[,，]\s*/, "").replace(/\s+/g, " ").trim().replace(/^[:：·,，;\s]+/, "");
  return line.length >= 6 ? line : undefined;
}

/** A result's summary line: its first prose line (a heading such as "Summary" says little), else its first heading. */
export function resultSummaryLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const prose = lines.find(line => !/^(#{1,6}\s|```|~~~|\||-{3,}$|\*{3,}$|_{3,}$)/.test(line));
  const line = prose ?? lines[0]?.replace(/^#+\s*/, "");
  return line?.replace(/^(?:[-*+]|\d+[.)])\s+/, "").trim() || undefined;
}

export function projectTaskRun(run: Record<string, unknown>, receipt?: Record<string, unknown>, expectedWorkRunId?: string): import("../../../protocol/messages").ProjectTaskRun {
  const options = readRecordOrUndefined(run.executionOptions);
  const fields = Object.fromEntries(["parentRunId", "sessionId", "acceptedAt", "startedAt", "finishedAt", "updatedAt", "workProfile"].flatMap(key => typeof run[key] === "string" && run[key] ? [[key, run[key]]] : []));
  const binding = readRecordOrUndefined(run.taskBinding);
  const tokens = readRecordOrUndefined(run.tokenUsage);
  const usage = tokens && Object.fromEntries(["inputTokens", "cachedInputTokens", "outputTokens", "reasoningOutputTokens"].map(key => [key, typeof tokens[key] === "number" && Number.isSafeInteger(tokens[key]) && Number(tokens[key]) >= 0 ? tokens[key] : null]));
  const contextSource = readRecordOrUndefined(run.contextUsage);
  const context = contextSource && Object.fromEntries(["availability", "usedTokens", "contextWindowTokens", "usedPercent", "observedAt", "source", "estimated", "sessionId", "turnId"].flatMap(key => ["string", "number", "boolean"].includes(typeof contextSource[key]) || contextSource[key] === null ? [[key, contextSource[key]]] : []));
  const handoff = readRecordOrUndefined(run.handoffBinding);
  const error = readRecordOrUndefined(run.error);
  const checks = readRecordOrUndefined(receipt?.tests);
  const expectedHash = run.receiptRequestHash ?? run.requestHash;
  const boundReceipt = run.role === "work" && receipt?.runId === run.runId && receipt?.requestHash === expectedHash
    && ["completed", "implemented"].includes(String(receipt?.outcome));
  const verifiedWorkRunId = expectedWorkRunId ?? run.verifiedWorkRunId;
  const rawFindings = Array.isArray(receipt?.findings) ? receipt.findings : undefined;
  const findings = rawFindings?.flatMap(value => {
    const finding = readRecordOrUndefined(value);
    if (!finding || ["id", "path", "location", "problem", "evidence", "correction"].some(key => typeof finding[key] !== "string")
      || !finding.id || !finding.problem || !finding.evidence || !finding.correction) return [];
    return [{ id: String(finding.id), path: String(finding.path), location: String(finding.location),
      problem: String(finding.problem), evidence: String(finding.evidence), correction: String(finding.correction) }];
  });
  // Recorded Verification is distinct from Work own checks and must identify the exact inspected Work run.
  const boundVerification = run.role === "verification" && receipt?.schemaVersion === "0.1.0" && receipt?.kind === "verification-receipt"
    && receipt?.runId === run.runId && typeof expectedHash === "string" && expectedHash.length > 0 && receipt?.verifiedRequestHash === expectedHash
    && typeof verifiedWorkRunId === "string" && receipt?.verifiedWorkRunId === verifiedWorkRunId
    && (run.verifiedWorkRunId === undefined || run.verifiedWorkRunId === verifiedWorkRunId)
    && findings && findings.length === rawFindings?.length
    && (receipt?.decision === "pass" ? findings.length === 0 : receipt?.decision === "fail" && findings.length > 0);
  return { agentId: String(run.agentId), runId: String(run.runId), role: run.role === "verification" ? "verification" : "work", status: typeof run.status === "string" ? run.status : "unknown",
    ...fields, ...(typeof options?.model === "string" ? { model: options.model } : {}),
    ...(typeof options?.reasoningEffort === "string" ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(typeof binding?.description === "string" ? { instruction: binding.description } : {}),
    // Without a recorded model the run used its provider's default; the provider still identifies it.
    ...(typeof run.provider === "string" && run.provider ? { provider: run.provider } : {}),
    ...(Number.isInteger(run.attempt) ? { attempt: Number(run.attempt) } : {}),
    ...(boundReceipt ? { receipt: { outcome: String(receipt?.outcome), ...(typeof checks?.run === "boolean" ? { checksRun: checks.run } : {}), ...(typeof checks?.reason === "string" ? { checks: checks.reason } : {}), ...(Array.isArray(receipt?.changedPaths) ? { changedPaths: receipt.changedPaths.filter((path): path is string => typeof path === "string") } : {}) } } : {}),
    ...(boundVerification ? { verification: { decision: receipt?.decision as "pass" | "fail", verifiedWorkRunId: String(verifiedWorkRunId), findings: findings! } } : {}),
    ...(usage ? { usage: usage as Record<string, number | null> } : {}),
    ...(context ? { context: context as Record<string, string | number | boolean | null> } : {}),
    ...(handoff ? { handoff: { ...(typeof handoff.slot === "string" ? { slot: handoff.slot } : {}), ...(Number.isInteger(handoff.epoch) ? { epoch: Number(handoff.epoch) } : {}) } } : {}),
    ...(typeof error?.code === "string" ? { errorCode: error.code } : {}) };
}
