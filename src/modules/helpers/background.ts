/**
 * The host's timer for the plugin's background jobs (refactoring unit E7; plugin unit P12, `scripts/background.py`).
 * The plugin decides what is due and what changes: which loops lost their driver (`heal`), which active loops' children
 * already ended (`sweep`), and which finished work is reported to the session that dispatched it (`reports`, put on that
 * session's queue ledger). This timer only decides when to call. Each job is idempotent and runs under a project lease, so
 * two windows calling at once do the work once (the second answers `busy`).
 *
 * The owners' reservations (`reservations`, unit E9) are called the same way: the plugin starts each due reservation on its
 * owner's ledger and answers when to call again (`nextCheckSeconds`: 5, 10 or 30 seconds by the most important pending
 * one), and this timer calls it then.
 */
import { diagnostics, describeError } from "../../common/diagnostics";

const log = diagnostics("runtime");

export type BackgroundJob = "heal" | "sweep" | "reports" | "reservations";

/** One report or continuation `reports` put on a session's ledger. */
export interface QueuedReport {
  readonly agentId: string;
  readonly dispatchId: string;
  readonly kind?: string;
  readonly deduplicated?: boolean;
}

/** What one job call answered (`kind: "background"`); counts are present for the job that has them. */
export interface BackgroundOutcome {
  readonly job: BackgroundJob;
  readonly status: "done" | "busy";
  readonly healed?: number;
  readonly swept?: number;
  readonly targets?: number;
  readonly queued?: readonly QueuedReport[];
  readonly baseline?: number;
  /** `reservations`: started, let go and still pending reservations, and when the plugin asks to be called again. */
  readonly fired?: readonly ReservationEntry[];
  readonly skipped?: readonly ReservationEntry[];
  readonly pending?: readonly ReservationEntry[];
  readonly nextCheckSeconds?: number;
}

/** One reservation as `background.py reservations` lists it. */
export interface ReservationEntry {
  readonly id?: string;
  readonly room?: string;
  readonly owner?: string;
  readonly dueAt?: string;
  readonly note?: string;
  readonly importance?: string;
  readonly dispatchId?: string;
}

export interface BackgroundTarget {
  backgroundJob?(job: BackgroundJob): Promise<BackgroundOutcome>;
}

/**
 * How often each job is called. `heal` is due per loop at most every 15 s in the plugin, so calling it at that interval
 * advances a driverless loop as soon as the plugin allows. `sweep` keeps the Human's "2분마다 자동 정리" (2026-11-15,
 * issue #25). `reports` reads every loop and settled run of the project (about 0.6 s on a large project, P12): every 10 s
 * reports finished work about as soon as the chat's own refresh used to. `reservations` is called every 30 s without
 * a pending reservation (the plugin's idle interval) and sooner when the plugin's answer asks for it.
 */
export const BACKGROUND_INTERVALS: Readonly<Record<BackgroundJob, number>> = {
  heal: 15_000,
  sweep: 120_000,
  reports: 10_000,
  reservations: 30_000
};

/** The closest the plugin asks reservations to be checked (an important one: every 5 s, Human 2026-11-10, message 3c7c9976). */
export const RESERVATION_CHECK_MIN_MS = 5_000;

interface IntervalTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const systemTimers: IntervalTimers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: handle => clearInterval(handle as ReturnType<typeof setInterval>)
};

/**
 * The tick that checks which jobs are due: the shortest interval, and no longer than the closest reservation check, so no
 * job waits longer than its own interval or the time the plugin asked for. A tick without a due job calls nothing.
 */
const TICK_MS = Math.min(RESERVATION_CHECK_MIN_MS, ...Object.values(BACKGROUND_INTERVALS));

/**
 * Calls the due jobs of every project the host has connected to, on one shared timer. A project is tracked once a runtime
 * connection to it succeeded, so a workspace that never used Agent Factory is never called. A tick still running when the
 * next is due is not repeated; one project's or job's failure never stops the others. `onOutcome` hears every answer
 * (the chat takes the reports a session's ledger now holds).
 */
export class BackgroundJobs {
  private readonly roots = new Set<string>();
  private readonly lastCalled = new Map<string, number>();
  /** When a job asked to be called next (`nextCheckSeconds`), by project and job. */
  private readonly nextDue = new Map<string, number>();
  private timer: unknown;
  private running = false;

  public constructor(
    private readonly connect: (projectRoot: string) => Promise<BackgroundTarget | undefined>,
    private readonly onOutcome: (projectRoot: string, outcome: BackgroundOutcome) => void | Promise<void> = () => undefined,
    private readonly intervals: Readonly<Partial<Record<BackgroundJob, number>>> = BACKGROUND_INTERVALS,
    private readonly timers: IntervalTimers = systemTimers,
    private readonly now: () => number = Date.now
  ) {}

  public track(projectRoot: string): void {
    this.roots.add(projectRoot);
    if (this.timer !== undefined) return;
    const tick = Math.min(TICK_MS, ...Object.values(this.intervals).filter((value): value is number => typeof value === "number"));
    this.timer = this.timers.setInterval(() => { void this.run(); }, tick);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** One pass: every due job of every tracked project, in order. Resolves to the answers of the jobs it called. */
  public async run(force = false): Promise<readonly BackgroundOutcome[]> {
    if (this.running) return [];
    this.running = true;
    const outcomes: BackgroundOutcome[] = [];
    try {
      for (const root of [...this.roots]) {
        let target: BackgroundTarget | undefined;
        try { target = await this.connect(root); }
        catch (error) { log.warn("background.project.failed", { error: describeError(error) }); continue; }
        if (!target?.backgroundJob) continue;
        for (const [job, interval] of Object.entries(this.intervals) as [BackgroundJob, number][]) {
          const key = `${root}\n${job}`, now = this.now();
          const asked = this.nextDue.get(key);
          if (!force && (asked !== undefined ? now < asked : now - (this.lastCalled.get(key) ?? -Infinity) < interval)) continue;
          this.lastCalled.set(key, now);
          this.nextDue.delete(key);
          try {
            const outcome = await target.backgroundJob(job);
            outcomes.push(outcome);
            const seconds = outcome.nextCheckSeconds;
            if (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0) {
              this.nextDue.set(key, now + Math.max(RESERVATION_CHECK_MIN_MS, Math.min(interval, seconds * 1000)));
            }
            if (outcome.status === "done" && ((outcome.healed ?? 0) || (outcome.swept ?? 0) || outcome.queued?.length || outcome.fired?.length || outcome.skipped?.length)) {
              log.info("background.job.changed", { job, healed: outcome.healed, swept: outcome.swept, queued: outcome.queued?.length,
                fired: outcome.fired?.length, skipped: outcome.skipped?.length });
            }
            await this.onOutcome(root, outcome);
          } catch (error) {
            log.warn("background.job.failed", { job, error: describeError(error) });
          }
        }
      }
    } finally {
      this.running = false;
    }
    return outcomes;
  }

  public dispose(): void {
    if (this.timer !== undefined) this.timers.clearInterval(this.timer);
    this.timer = undefined;
    this.roots.clear();
    this.lastCalled.clear();
    this.nextDue.clear();
  }
}
