import type { ProjectTaskEntry } from "../../protocol/messages";

/**
 * Helpers (보조자) are named after the owner session that called them: A04's first helper is A04-1, its second A04-2
 * (Human decision 2026-11-10, proposal "보조자 호출 표시"). The number is derived from the records alone: an owner's
 * helpers are counted in the order of their first dispatch, so a number is never reused and the chat and the work tab,
 * which read the same loops, show the same name. The owner's own number (A04) is added by each screen.
 */
export interface HelperCall {
  readonly owner: string;
  readonly helper: string;
  readonly at?: string;
  /** Within one dispatch the work helper comes before its verifier (0 work, 1 verification). */
  readonly rank?: number;
}
/** owner agent ID → helper agent ID → 1-based number. */
export type HelperNumbers = Readonly<Record<string, Readonly<Record<string, number>>>>;

const text = (value: unknown): string | undefined => typeof value === "string" && value ? value : undefined;

interface FirstCall { readonly at: string | undefined; readonly rank: number }
// An unrecorded time sorts after every recorded one; the role and then the helper ID break ties the same way on every
// screen. Plain code-unit comparison keeps the order independent of the display locale.
function compare(left: FirstCall, right: FirstCall): number {
  if (left.at !== right.at) return left.at === undefined ? 1 : right.at === undefined ? -1 : left.at < right.at ? -1 : 1;
  return left.rank - right.rank;
}

export function helperNumbers(calls: Iterable<HelperCall>): HelperNumbers {
  const first = new Map<string, Map<string, FirstCall>>();
  for (const call of calls) {
    if (!call.owner || !call.helper || call.owner === call.helper) continue;
    const helpers = first.get(call.owner) ?? new Map<string, FirstCall>();
    first.set(call.owner, helpers);
    const candidate = { at: call.at, rank: call.rank ?? 0 };
    const known = helpers.get(call.helper);
    if (!known || compare(candidate, known) < 0) helpers.set(call.helper, candidate);
  }
  const numbers: Record<string, Record<string, number>> = {};
  for (const [owner, helpers] of first) {
    numbers[owner] = Object.fromEntries([...helpers].sort(([a, left], [b, right]) => compare(left, right) || (a < b ? -1 : a > b ? 1 : 0))
      .map(([helper], index) => [helper, index + 1]));
  }
  return numbers;
}

function loopCalls(owner: string | undefined, at: string | undefined, loop: Record<string, unknown>, tasks: readonly unknown[]): HelperCall[] {
  if (!owner) return [];
  const helpers = new Map<string, number>();
  const add = (value: unknown, rank: number) => {
    const helper = text(value);
    if (helper) helpers.set(helper, Math.min(helpers.get(helper) ?? rank, rank));
  };
  add(loop.workAgentId, 0);
  add(loop.verificationAgentId, 1);
  for (const value of tasks) {
    const task = value && typeof value === "object" ? value as Record<string, unknown> : {};
    add(task.workAgentId, 0);
    add(task.verificationAgentId, 1);
  }
  return [...helpers].map(([helper, rank]) => ({ owner, helper, rank, ...(at ? { at } : {}) }));
}

/** The calls recorded in the chat's loop snapshots (parentAgentId = the owner session that started the loop). */
export function workflowHelperCalls(workflows: readonly Record<string, unknown>[]): HelperCall[] {
  return workflows.flatMap(flow => {
    const workflow = flow.workflow && typeof flow.workflow === "object" ? flow.workflow as Record<string, unknown> : {};
    return loopCalls(text(flow.parentAgentId), text(flow.dispatchedAt) ?? text(flow.createdAt), flow, Array.isArray(workflow.tasks) ? workflow.tasks : []);
  });
}

/** The calls recorded in the project's task entries (mainAgentId = the owner session that started the loop). */
export function taskEntryHelperCalls(entries: readonly ProjectTaskEntry[]): HelperCall[] {
  return entries.flatMap(entry => loopCalls(entry.mainAgentId, entry.createdAt, entry as unknown as Record<string, unknown>, entry.tasks));
}
