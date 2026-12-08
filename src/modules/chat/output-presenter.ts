import { diagnostics } from "../../common/diagnostics";
import { randomUUID } from "node:crypto";
import type { LocalizedMessage } from "../../common/localization";
import type { ExecutionOptions, TaskMode } from "../../common/types/agent-runtime";
import type { GeneratedImage, ImageDelivery } from "../../common/types/generated-image";

/** Observed routing only; never a scheduling or execution authority. */
export interface MessageRoute {
  readonly messageId: string;
  readonly producer: string;
  readonly revision: number;
  readonly observedAt: string;
  readonly status: "waiting" | "running" | "completed" | "skipped" | "failed" | "cancelled";
  readonly model?: string;
  readonly agentId?: string;
  readonly topic?: string;
  /** free: the topical owner was busy and an independent message went to a free session of this chat. */
  readonly selection?: "existing" | "new" | "free";
  readonly reason?: string;
  readonly explanation?: string;
  readonly request?: string;
  readonly interviewAnswer?: ExecutionOptions["interviewAnswer"];
  /**
   * unknown: the session's state after an error is not known (it may have started, or the message waits to be sent again).
   * `failed` is only in routes saved before unit E11; the store reads them as `startFailure`.
   */
  readonly sessionStatus?: "unknown" | "failed";
  readonly sessionError?: string;
  /**
   * The start failure the queue ledger recorded (unit E11; plugin `conductor_queue.py start-failed`, the same code and
   * message): the chosen session never took the message, so it waits nowhere. Screens show this record as it is.
   */
  readonly startFailure?: { readonly code: string; readonly message?: string };
  /**
   * The run this message follows, recorded only on paths that deliver it there: an answer to that run's open decision,
   * or "Continue current request" behind that running run. Request tracking attaches the message to that request.
   */
  readonly follows?: string;
  readonly followKind?: "answer" | "continue";
  /** Semantic presentation-only links. They do not change routing, execution context, or source text. */
  readonly displayGroupOutputIds?: readonly string[];
  /** The workflow selected for this message (interview, planning, …); absent for an ordinary message. */
  readonly businessMode?: string;
}

/** A presentation projection, never an execution/approval or completion authority. */
/** The latest activity, with what the chat's activity rows need to name it ("검색함 …"): kind, target and scope. */
export interface PresentedActivity {
  readonly id: string;
  readonly phase: string;
  readonly text: string;
  readonly category?: string;
  /** The raw command or tool text when `text` holds a title instead. */
  readonly title?: string;
  readonly raw?: string;
  readonly kind?: string;
  readonly target?: string;
  readonly scope?: string;
  readonly lineStart?: number;
  readonly lineEnd?: number;
}

export interface PresentedRun {
  readonly agentId: string;
  readonly runId: string;
  readonly request: string;
  readonly messageIds: readonly string[];
  readonly status: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
  readonly taskMode?: TaskMode;
  readonly text: string;
  readonly commentary?: string;
  /** Latest observed tool/file/command activity, independent of assistant prose. */
  readonly activity?: PresentedActivity;
  readonly localization?: LocalizedMessage;
  readonly final: boolean;
  readonly images?: readonly (GeneratedImage & { readonly delivery?: ImageDelivery })[];
  /** Completion of delivery, separate from the provider's execution status. */
  readonly imageDelivery?: ImageDelivery;
  readonly conflicts: readonly string[];
  /** What the run reported it did (changed paths, own checks); absent for runs recorded before the report existed. */
  readonly outcome?: { readonly changedPaths: readonly string[]; readonly checks: "passed" | "failed" | "not-run" };
}

export interface ChatOutput {
  readonly id: string;
  readonly producer: string;
  readonly revision: number;
  readonly runs: readonly PresentedRun[];
  /** Delivery tracks terminal source results and image acknowledgement, never an editor model. */
  readonly delivery?: "pending" | "ready";
  readonly synthesis?: { readonly status: "pending" | "ready" | "failed"; readonly sourceKey: string; readonly text?: string };
  readonly editor?: { readonly status: "waiting" | "running" | "completed" | "failed" | "skipped"; readonly model?: string; readonly reason?: string; readonly startedAt?: string };
}

/**
 * Text appended to one run's answer or progress by a streamed delta, nothing else changed. The webview adds it to the
 * output it holds at the previous revision; a full output carries the same result (performance part C, 2026-12-08).
 */
export interface OutputAppend {
  readonly runId: string;
  readonly field: "text" | "commentary";
  readonly text: string;
}

/** What the chat webview receives for one published output: the appended text when that is the only change. */
export function webviewOutputMessage(output: ChatOutput, change?: OutputAppend):
    { readonly type: "chat.output"; readonly output: ChatOutput }
    | { readonly type: "chat.output.append"; readonly id: string; readonly producer: string; readonly revision: number } & OutputAppend {
  return change
    ? { type: "chat.output.append", id: output.id, producer: output.producer, revision: output.revision, runId: change.runId, field: change.field, text: change.text }
    : { type: "chat.output", output };
}

interface OutputGroup {
  revision: number;
  runs: Map<string, PresentedRun>;
  execution?: ExecutionOptions;
}

/** Layout projection only. Source answers are delivered without model calls or rewriting. */
export class ChatOutputPresenter {
  private readonly producer = randomUUID();
  private readonly groups = new Map<string, OutputGroup>();
  private readonly membership = new Map<string, string>();
  private readonly drafts = new Map<string, Map<string, string>>();
  private readonly related = new Map<string, readonly string[]>();
  /** Finished earlier answers restored from history; source context, never republished. */
  private readonly history = new Map<string, PresentedRun>();
  public constructor(private readonly publish: (output: ChatOutput, change?: OutputAppend) => void) {}

  public requests(): readonly { id: string; runs: readonly PresentedRun[] }[] {
    return [...this.groups].map(([id, group]) => ({ id, runs: [...group.runs.values()] }));
  }

  /** Explicitly related sources for the receiving conductor; unfinished answers never masquerade as final text. */
  public relatedSources(ids: readonly string[]): readonly PresentedRun[] {
    return ids.flatMap(id => this.history.has(id) ? [this.history.get(id)!] : [...this.groups.get(id)?.runs.values() ?? []])
      .map(run => ({ ...run, text: run.final ? run.text : "", messageIds: [...run.messageIds], conflicts: [...run.conflicts] }));
  }

  /** Routing records presentation relationships only; it cannot alter source execution. */
  public relate(messageId: string, outputIds: readonly string[]): void {
    this.related.set(messageId, [...outputIds]);
  }

  /** An answer from an earlier conversation turn the router selected; it is read as context, never shown again. */
  public recall(agentId: string, runId: string, request: string, status: string, text: string): void {
    if (this.membership.has(runId)) return;
    this.history.set(`output-${runId}`, { agentId, runId, request, messageIds: [], status, text, final: true, conflicts: [] });
  }

  public start(agentId: string, runId: string, request = "", messageIds: readonly string[] = [], execution?: ExecutionOptions): void {
    if (this.membership.has(runId)) return;
    const id = `output-${runId}`;
    const group: OutputGroup = { revision: 0, runs: new Map(), execution };
    for (const messageId of messageIds) this.related.delete(messageId);
    this.groups.set(id, group);
    this.membership.set(runId, id);
    group.runs.set(runId, { agentId, runId, request, messageIds: [...messageIds], model: execution?.model, reasoningEffort: execution?.reasoningEffort,
      taskMode: execution ? execution.taskMode ?? "direct" : undefined, status: "running", text: "", final: false, conflicts: [] });
    this.emit(id);
  }

  public delta(runId: string, blockId: string, text: string, stream: "final" | "commentary" = "final"): void {
    const run = this.get(runId);
    if (!run || run.final) return;
    const blocks = this.drafts.get(runId) ?? new Map<string, string>();
    const key = stream + ":" + blockId;
    blocks.set(key, (blocks.get(key) ?? "") + text);
    this.drafts.set(runId, blocks);
    const joined = [...blocks].filter(([id]) => id.startsWith(stream + ":")).map(([, value]) => value).join("\n\n");
    const field = stream === "final" ? "text" : "commentary";
    const before = run[field] ?? "";
    // Only the added text travels when the delta extends the shown text and changes nothing else.
    const change = joined.startsWith(before) && (stream === "final" || !run.activity) ? { runId, field, text: joined.slice(before.length) } as const : undefined;
    this.update(runId, { ...run, ...(stream === "commentary" ? { activity: undefined } : {}), [field]: joined }, change);
  }

  public progress(runId: string, commentary: string): void {
    const run = this.get(runId);
    if (run && !run.final && (run.commentary !== commentary || run.activity)) this.update(runId, { ...run, commentary, activity: undefined });
  }

  public activity(runId: string, activity: NonNullable<PresentedRun["activity"]>): void {
    const run = this.get(runId);
    if (run && !run.final) this.update(runId, { ...run, activity });
  }

  /** Records the run's reported outcome; the answer and status stay as they are. */
  public outcome(runId: string, outcome: NonNullable<PresentedRun["outcome"]>): void {
    const run = this.get(runId);
    if (run && JSON.stringify(run.outcome) !== JSON.stringify(outcome)) this.update(runId, { ...run, outcome });
  }

  public finish(runId: string, status: string, text: string, localization?: LocalizedMessage): void {
    const run = this.get(runId);
    if (!run) return;
    if (run.final) {
      if (run.text === text && run.status === status) return;
      // An inconsistent terminal replay is evidence to show, not permission to replace an answer.
      const alternative = JSON.stringify({ status, text });
      if (!run.conflicts.includes(alternative)) this.update(runId, { ...run, conflicts: [...run.conflicts, alternative] });
      return;
    }
    this.drafts.delete(runId);
    diagnostics("extension.output").info("source.finished", { runId, status, characters: text.length, layoutOnly: true });
    this.update(runId, { ...run, status, text, localization, final: true });
  }

  public image(runId: string, image: GeneratedImage): void {
    const run = this.get(runId);
    if (!run) return;
    const images = [...run.images ?? []];
    const index = images.findIndex(previous => previous.id === image.id);
    const old = images[index];
    // Replayed starts cannot erase a completed generation or an acknowledged image.
    if (old && (image.phase === "generating" || (old.digest === image.digest && old.phase === image.phase))) return;
    const next = { ...image, delivery: image.phase === "failed" ? "failed" as const : "pending" as const };
    if (index < 0) images.push(next); else images[index] = next;
    this.update(runId, { ...run, images, imageDelivery: this.delivery(images) });
  }

  public imageDisplayed(runId: string, imageId: string, digest: string, displayed: boolean): void {
    const run = this.get(runId);
    const image = run?.images?.find(value => value.id === imageId && value.digest === digest && value.phase === "ready");
    const delivery: ImageDelivery = displayed ? "displayed" : "failed";
    if (!run || !image || image.delivery === delivery) return;
    const images = run.images!.map(value => value === image ? { ...value, delivery } : value);
    this.update(runId, { ...run, images, imageDelivery: this.delivery(images) });
  }

  private delivery(images: readonly (GeneratedImage & { readonly delivery?: ImageDelivery })[]): ImageDelivery {
    if (images.some(image => image.phase === "failed" || image.delivery === "failed")) return "failed";
    return images.every(image => image.delivery === "displayed") ? "displayed" : "pending";
  }

  public uncertain(runId: string): void {
    const run = this.get(runId);
    if (run && !run.final && run.status !== "unknown") this.update(runId, { ...run, status: "unknown" });
  }

  public observed(runId: string): void {
    const run = this.get(runId);
    if (run && !run.final && run.status === "unknown") this.update(runId, { ...run, status: "running" });
  }

  public clear(): void {
    this.groups.clear(); this.membership.clear(); this.drafts.clear(); this.related.clear(); this.history.clear();
  }

  /** Reattach a webview to current observations without starting inference or execution. */
  public replay(): void {
    // A new webview must confirm its own image load; a previous page's ack is not evidence.
    for (const group of this.groups.values()) for (const [id, run] of group.runs) {
      if (!run.images?.length) continue;
      const images = run.images.map(image => ({ ...image, delivery: image.phase === "failed" ? "failed" as const : "pending" as const }));
      group.runs.set(id, { ...run, images, imageDelivery: this.delivery(images) });
    }
    for (const id of this.groups.keys()) this.emit(id);
  }

  private get(runId: string): PresentedRun | undefined {
    return this.groups.get(this.membership.get(runId) ?? "")?.runs.get(runId);
  }

  private update(runId: string, value: PresentedRun, change?: OutputAppend): void {
    const id = this.membership.get(runId)!;
    this.groups.get(id)!.runs.set(runId, value);
    this.emit(id, change);
  }

  private emit(id: string, change?: OutputAppend): void {
    const group = this.groups.get(id)!;
    const runs = [...group.runs.values()].map(run => ({ ...run, messageIds: [...run.messageIds], conflicts: [...run.conflicts] }));
    const hasImages = runs.some(run => run.images?.length);
    const imagesDisplayed = runs.every(run => !run.images?.length || run.imageDelivery === "displayed");
    this.publish({ id, producer: this.producer, revision: ++group.revision, runs, editor: { status: "skipped", reason: "layout-only" },
      ...(group.execution?.taskMode === "orchestrate" || hasImages
        ? { delivery: runs.every(run => run.final) && imagesDisplayed ? "ready" : "pending" } : {}) }, change);
  }

  /** Publishes one output whole again, for a webview that could not add a streamed delta to what it holds. */
  public republish(id: string): void {
    if (this.groups.has(id)) this.emit(id);
  }
}
