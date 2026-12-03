/**
 * Helper numbers as the plugin publishes them (refactoring unit E7; plugin unit P12, `tasks/helpers.py`). Helpers (보조자)
 * are named after the owner session that called them: A04's first helper is A04-1, its second A04-2 (Human decision
 * 2026-11-10, proposal "보조자 호출 표시"). The plugin numbers each owner's helpers from the loop records, in the order of
 * their first dispatch; the project snapshot carries them as `helpers` (owner → helper → number). The extension only
 * reads them; the owner's own number (A04) is added by each screen.
 */

/** owner agent ID → helper agent ID → 1-based number. */
export type HelperNumbers = Readonly<Record<string, Readonly<Record<string, number>>>>;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** The valid part of a snapshot's `helpers`: positive integer numbers under owner and helper IDs. */
export function helperNumbersOf(value: unknown): HelperNumbers {
  const numbers: Record<string, Record<string, number>> = {};
  for (const [owner, helpers] of Object.entries(record(value) ?? {})) {
    const valid = Object.entries(record(helpers) ?? {}).filter(([helper, number]) =>
      helper && helper !== owner && Number.isSafeInteger(number) && (number as number) > 0);
    if (owner && valid.length) numbers[owner] = Object.fromEntries(valid) as Record<string, number>;
  }
  return numbers;
}

/** The helpers asked for that no owner numbers yet (a loop started after the snapshot was published). */
export function unnumbered(numbers: HelperNumbers, helpers: Iterable<string>): string[] {
  const known = new Set(Object.values(numbers).flatMap(owner => Object.keys(owner)));
  return [...new Set(helpers)].filter(helper => helper && !known.has(helper));
}

/** The work and verification agents a chat's loop snapshots name: the helpers its screens number. */
export function workflowHelpers(workflows: readonly Record<string, unknown>[]): string[] {
  const helpers = new Set<string>();
  const add = (value: unknown) => { if (typeof value === "string" && value) helpers.add(value); };
  for (const flow of workflows) {
    add(flow.workAgentId);
    add(flow.verificationAgentId);
    const tasks = record(flow.workflow)?.tasks;
    for (const task of Array.isArray(tasks) ? tasks : []) {
      add(record(task)?.workAgentId);
      add(record(task)?.verificationAgentId);
    }
  }
  return [...helpers];
}

/** The work and verification agents a project task list names (the owner window's helpers). */
export function taskEntryHelpers(entries: readonly { readonly workAgentId?: string; readonly tasks: readonly { readonly workAgentId?: string; readonly verificationAgentId?: string }[] }[]): string[] {
  return workflowHelpers(entries.map(entry => ({ workAgentId: entry.workAgentId, workflow: { tasks: entry.tasks } })));
}
