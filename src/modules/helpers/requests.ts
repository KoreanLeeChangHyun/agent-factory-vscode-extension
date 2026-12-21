/**
 * The approvals, plans and questions a chat's helpers wait on the Human for (design-main-chat 26.6): which are new since
 * the chat's last helper list, so each raises the editor's "응답 필요" notification once (design 32.2). A request is read
 * where the host put it: the helper's `pendingPermissions` (its own and its nested helpers') and the helper loop's work
 * run (`workflow.tasks[].workRun`). The notification leads to the helper whose row shows it.
 */

/** One waiting request as the notification names it: the helper row it belongs to and what it asks. */
export interface HelperRequestChange {
  readonly kind: "request";
  readonly helper: { readonly agentId: string; readonly loopId: string; readonly title: string };
  readonly request: { readonly id: string; readonly ask: "tool" | "plan" | "question" };
}

type Waiting = { readonly helperAgentId: string; readonly id: string; readonly ask: HelperRequestChange["request"]["ask"] };

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : undefined;
}

function requestsOf(helperAgentId: string, value: unknown): Waiting[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const request = record(item), id = request?.id;
    if (typeof id !== "string" || !id) return [];
    const ask = request?.kind === "plan" || request?.kind === "question" ? request.kind : "tool";
    return [{ helperAgentId, id, ask }];
  });
}

/** Every request a helper of the list waits on, by request id. */
export function waitingRequests(agents: readonly { readonly agentId: string; readonly pendingPermissions?: unknown }[],
  workflows: readonly Record<string, unknown>[] | undefined): ReadonlyMap<string, Waiting> {
  const found = new Map<string, Waiting>();
  for (const agent of agents) for (const request of requestsOf(agent.agentId, agent.pendingPermissions)) found.set(request.id, request);
  for (const request of (workflows ?? []).flatMap(loopRequests)) if (!found.has(request.id)) found.set(request.id, request);
  return found;
}

/** The requests of a helper loop's work runs. */
function loopRequests(flow: Record<string, unknown>): Waiting[] {
  const tasks = record(flow.workflow)?.tasks;
  if (typeof flow.workAgentId !== "string" || !Array.isArray(tasks)) return [];
  const helper = flow.workAgentId;
  return tasks.flatMap(task => requestsOf(helper, record(record(task)?.workRun)?.pendingPermissions));
}

/**
 * The requests not in `known` (the ids of the chat's previous list), each with the helper row's loop and title: the
 * newest loop of that helper. `known` absent (the chat's first list) still names every waiting request, since each still
 * waits; the notification's own record keeps one from being told twice.
 */
export function helperRequestChanges(known: ReadonlySet<string> | undefined, waiting: ReadonlyMap<string, Waiting>,
  workflows: readonly Record<string, unknown>[] | undefined): readonly HelperRequestChange[] {
  const changes: HelperRequestChange[] = [];
  for (const request of waiting.values()) {
    if (known?.has(request.id)) continue;
    const flow = (workflows ?? []).filter(candidate => candidate.workAgentId === request.helperAgentId && typeof candidate.loopId === "string")
      .sort((left, right) => String(left.loopId).localeCompare(String(right.loopId))).at(-1);
    const title = record(flow?.workflow)?.title;
    changes.push({ kind: "request", request: { id: request.id, ask: request.ask },
      helper: { agentId: request.helperAgentId, loopId: typeof flow?.loopId === "string" ? flow.loopId : "", title: typeof title === "string" ? title : "" } });
  }
  return changes;
}
