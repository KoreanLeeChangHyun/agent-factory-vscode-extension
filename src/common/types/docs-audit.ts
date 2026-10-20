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

/** Calendar occurrences and elapsed intervals catch up once after the last request or enabling time. */
export function docsAuditDue(setting: { readonly interval?: string; readonly time?: string; readonly weekday?: number; readonly hours?: number; readonly lastRunAt?: number } | undefined, now: number): boolean {
  const schedule = parseDocsAuditSchedule(setting);
  const last = setting?.lastRunAt;
  if (!schedule || schedule.interval === "off" || !Number.isFinite(now) || typeof last !== "number" || !Number.isFinite(last) || last > now) return false;
  if (schedule.time) {
    const [hour, minute] = schedule.time.split(":").map(Number);
    const date = new Date(now);
    const day = date.getDate() - (schedule.interval === "weekly" ? (date.getDay() - (schedule.weekday ?? 1) + 7) % 7 : 0);
    let occurrence = new Date(date.getFullYear(), date.getMonth(), day, hour!, minute!);
    if (occurrence.getTime() > now) occurrence = new Date(date.getFullYear(), date.getMonth(), day - (schedule.interval === "weekly" ? 7 : 1), hour!, minute!);
    return occurrence.getTime() > last;
  }
  const period = schedule.interval === "custom" ? schedule.hours! * 3_600_000 : DOCS_AUDIT_INTERVALS[schedule.interval];
  return period > 0 && now - last >= period;
}
