import { diagnostics, describeError } from "../../../common/diagnostics";

const log = diagnostics("runtime");

/**
 * How often the extension host settles loops left `running` after their child ended (Human decision 2026-11-15,
 * issue #25: "2분마다 자동 정리"). Each tick runs the same step as the manual `loop.py reconcile` used before.
 */
export const STALE_LOOP_SWEEP_MS = 120_000;

export interface StaleLoopSweepTarget {
  sweepStaleLoops?(): Promise<number>;
}

interface IntervalTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const systemTimers: IntervalTimers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: handle => clearInterval(handle as ReturnType<typeof setInterval>)
};

/**
 * Sweeps every project the host has connected to, on one shared timer. A project is tracked once a runtime connection
 * to it succeeded, so a workspace that never used Agent Factory is never registered by this timer. A tick that is still
 * running when the next is due is not repeated, and one project's failure never stops the others.
 */
export class StaleLoopSweeper {
  private readonly roots = new Set<string>();
  private timer: unknown;
  private running = false;

  public constructor(
    private readonly connect: (projectRoot: string) => Promise<StaleLoopSweepTarget | undefined>,
    private readonly intervalMs = STALE_LOOP_SWEEP_MS,
    private readonly timers: IntervalTimers = systemTimers
  ) {}

  public track(projectRoot: string): void {
    this.roots.add(projectRoot);
    if (this.timer !== undefined) return;
    this.timer = this.timers.setInterval(() => { void this.sweep(); }, this.intervalMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** One pass over the tracked projects; resolves to how many loops changed. */
  public async sweep(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let swept = 0;
    try {
      for (const root of [...this.roots]) {
        try {
          const target = await this.connect(root);
          swept += await target?.sweepStaleLoops?.() ?? 0;
        } catch (error) {
          log.warn("loop.sweep.project.failed", { error: describeError(error) });
        }
      }
    } finally {
      this.running = false;
    }
    return swept;
  }

  public dispose(): void {
    if (this.timer !== undefined) this.timers.clearInterval(this.timer);
    this.timer = undefined;
    this.roots.clear();
  }
}
