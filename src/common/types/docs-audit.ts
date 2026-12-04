/** The Human's periodic documents check interval; a check is report-only (Explorer). */
export const DOCS_AUDIT_INTERVALS = { off: 0, daily: 24 * 60 * 60 * 1000, weekly: 7 * 24 * 60 * 60 * 1000, custom: 0 } as const;
export type DocsAuditInterval = keyof typeof DOCS_AUDIT_INTERVALS;
export interface DocsAuditSchedule {
  readonly interval: DocsAuditInterval;
  /** Calendar schedules use the Extension Host's local clock. Absent on legacy elapsed schedules. */
  readonly time?: string;
  readonly weekday?: number;
  readonly hours?: number;
}
/** `experience.py` documents check actions (refactoring unit P16, K26); the plugin keeps the schedule, due rule and records. */
export type DocsAuditAction = "docs-audit" | "docs-audit-set" | "docs-audit-record" | "docs-audit-fail" | "docs-audit-accept" | "docs-audit-import";
/** What every documents check action returns: the schedule, whether a check is due now, the request text and the records. */
export interface DocsAuditView {
  readonly schedule: DocsAuditSchedule;
  readonly lastRunAt?: number;
  readonly due: boolean;
  readonly checkIntervalMs: number;
  readonly request: string;
  readonly records: readonly DocsAuditRecord[];
  /** `docs-audit-record` only: false when the check was not due, so it is not recorded. */
  readonly accepted?: boolean;
  /** `docs-audit-import` only: true when taken now, false when the project already had a record (later imports change nothing). */
  readonly imported?: boolean;
}
export interface DocsAuditRecord {
  readonly messageId: string;
  readonly requestedAt: number;
  readonly agentId: string;
  readonly runId?: string;
  /** Submission failed before the runtime accepted a run; distinct from runtime status. */
  readonly submissionFailed?: true;
  readonly status?: string;
}

/** Reject malformed settings at both the protocol and stored-preference boundaries. */
export function parseDocsAuditSchedule(value: unknown): DocsAuditSchedule | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { interval, time, weekday, hours } = value as Record<string, unknown>;
  if (typeof interval !== "string" || !Object.hasOwn(DOCS_AUDIT_INTERVALS, interval)) return undefined;
  if (time !== undefined && (typeof time !== "string" || time.length !== 5 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) return undefined;
  if (weekday !== undefined && (typeof weekday !== "number" || !Number.isInteger(weekday) || weekday < 0 || weekday > 6)) return undefined;
  if (hours !== undefined && (typeof hours !== "number" || !Number.isSafeInteger(hours) || hours < 1 || !Number.isSafeInteger(hours * 3_600_000))) return undefined;
  if (interval === "custom" && hours === undefined) return undefined;
  return { interval: interval as DocsAuditInterval,
    ...((interval === "daily" || interval === "weekly") && time !== undefined ? { time: time as string } : {}),
    ...(interval === "weekly" && weekday !== undefined ? { weekday: weekday as number } : {}),
    ...(interval === "custom" ? { hours: hours as number } : {}) };
}
