export const FRAME_COUNT = 6;

const FRAME_INTERVAL_MS = 160 / 1.5;

const ACTIVE_CHILD_RUN_STATUSES = new Set(["accepted", "queued", "starting", "running", "verifying", "cancelling"]);

export function shouldShowTabLoading(
  mainRunning: boolean,
  childRuns: readonly { readonly status: string }[] = []
): boolean {
  return mainRunning || childRuns.some(child => ACTIVE_CHILD_RUN_STATUSES.has(child.status));
}

/**
 * Every running tab advances on one shared timer instead of a timer of its own (performance part C, 2026-12-08): the
 * same frames at the same period, one wake-up for all tabs. Each tab keeps its own frame, starting at its first frame.
 */
const running = new Set<RunningTitle>();
let ticker: ReturnType<typeof setInterval> | undefined;

function join(title: RunningTitle): void {
  running.add(title);
  ticker ??= setInterval(() => { for (const item of [...running]) item.advance(); }, FRAME_INTERVAL_MS);
}

function leave(title: RunningTitle): void {
  running.delete(title);
  if (running.size || !ticker) return;
  clearInterval(ticker);
  ticker = undefined;
}

/** Animates the tab icon while preserving the human-readable title. */
export class RunningTitle {
  private active = false;
  private frame = 0;

  public constructor(
    private readonly title: () => string,
    private readonly render: (title: string, frame?: number) => void
  ) {}

  public setRunning(isRunning: boolean): void {
    if (!isRunning) {
      this.dispose();
      this.render(this.title());
      return;
    }
    if (this.active) return;
    this.active = true;
    this.frame = 0;
    this.refresh();
    join(this);
  }

  /** The shared timer's tick: the next frame. */
  public advance(): void {
    if (!this.active) return;
    this.frame = (this.frame + 1) % FRAME_COUNT;
    this.refresh();
  }

  public refresh(): void {
    this.render(this.title(), this.frame);
  }

  public dispose(): void {
    this.active = false;
    leave(this);
  }
}
