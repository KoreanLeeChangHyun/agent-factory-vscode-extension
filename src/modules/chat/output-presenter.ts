import { randomUUID } from "node:crypto";
import type { LocalizedMessage } from "../../common/localization";
import type { ExecutionOptions, TaskMode } from "../../common/types/agent-runtime";
import type { GeneratedImage, ImageDelivery } from "../../common/types/generated-image";
import { outputSourceKey, semanticExecution, synthesizeOutput, type SemanticInference } from "./semantic-dialogue";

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
  readonly sessionStatus?: "unknown";
  readonly sessionError?: string;
  /**
   * The run this message follows, recorded only on paths that deliver it there: an answer to that run's open decision,
   * or "Continue current request" behind that running run. Request tracking attaches the message to that request.
   */
  readonly follows?: string;
  readonly followKind?: "answer" | "continue";
  /** The workflow selected for this message (interview, planning, …); absent for an ordinary message. */
  readonly businessMode?: string;
}

/** A presentation projection, never an execution/approval or completion authority. */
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
  readonly activity?: { readonly id: string; readonly phase: string; readonly text: string };
  readonly localization?: LocalizedMessage;
  readonly final: boolean;
  readonly images?: readonly (GeneratedImage & { readonly delivery?: ImageDelivery })[];
  /** Completion of delivery, separate from the provider's execution status. */
  readonly imageDelivery?: ImageDelivery;
  readonly conflicts: readonly string[];
}

export interface ChatOutput {
  readonly id: string;
  readonly producer: string;
  readonly revision: number;
  readonly runs: readonly PresentedRun[];
  /** Orchestrated answers become visible only after the single output queue delivers them. */
  readonly delivery?: "pending" | "ready";
  readonly synthesis?: { readonly status: "pending" | "ready" | "failed"; readonly sourceKey: string; readonly text?: string };
  readonly editor?: { readonly status: "waiting" | "running" | "completed" | "failed" | "skipped"; readonly model?: string; readonly reason?: string; readonly startedAt?: string };
}

interface OutputGroup {
  revision: number;
  runs: Map<string, PresentedRun>;
  execution?: ExecutionOptions;
  synthesis?: ChatOutput["synthesis"];
  inference?: AbortController;
  /** The editor model cannot run on this host; the original answers are shown as they are. */
  editorUnavailable?: boolean;
  /**
   * Earlier outputs this one continues or consolidates (the router's explicit relations). They stay where they
   * were shown; the editor reads their finished answers as context for this output only.
   */
  context: string[];
  queueKey?: string;
  delivered?: boolean;
}

/**
 * One output owner. Only explicit request relationships can relate results, never timing. Every output keeps its
 * own block under its own message; finished answers that relate to earlier ones wait in ONE editor queue, and the
 * editor takes them one at a time, only once every answer it reads has finished (Human decision 2026-10-18,
 * message 08676610: an earlier answer moved under a follow-up and an interim summary called it still running).
 */
export class ChatOutputPresenter {
  private readonly producer = randomUUID();
  private readonly groups = new Map<string, OutputGroup>();
  private readonly membership = new Map<string, string>();
  private readonly drafts = new Map<string, Map<string, string>>();
  private readonly related = new Map<string, readonly string[]>();
  /** Finished earlier answers restored from history; context for the editor, never republished. */
  private readonly history = new Map<string, PresentedRun>();
  private readonly editorQueue: string[] = [];
  private editing: { readonly id: string; readonly controller: AbortController; readonly startedAt: string } | undefined;

  public constructor(private readonly publish: (output: ChatOutput) => void, private readonly infer?: SemanticInference) {}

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
    // A selected output keeps its place; this output reads it as context. Resolve an original run to its output.
    const context = messageIds.flatMap(messageId => this.related.get(messageId) ?? [])
      .map(other => this.groups.has(other) || this.history.has(other) ? other : this.membership.get(other.slice("output-".length)))
      .filter((other): other is string => Boolean(other) && other !== id);
    const group: OutputGroup = this.groups.get(id) ?? { revision: 0, runs: new Map<string, PresentedRun>(), context: [] };
    group.context = [...new Set([...group.context, ...context])];
    for (const messageId of messageIds) this.related.delete(messageId);
    // Without its own settings an output edits with the settings of the answer it continues.
    group.execution = execution ?? group.execution ?? group.context.map(other => this.groups.get(other)?.execution).find(Boolean);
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
    this.update(runId, { ...run, ...(stream === "commentary" ? { activity: undefined } : {}), [stream === "final" ? "text" : "commentary"]: joined });
  }

  public progress(runId: string, commentary: string): void {
    const run = this.get(runId);
    if (run && !run.final && (run.commentary !== commentary || run.activity)) this.update(runId, { ...run, commentary, activity: undefined });
  }

  public activity(runId: string, activity: NonNullable<PresentedRun["activity"]>): void {
    const run = this.get(runId);
    if (run && !run.final) this.update(runId, { ...run, activity });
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
    for (const group of this.groups.values()) group.inference?.abort();
    this.groups.clear(); this.membership.clear(); this.drafts.clear(); this.related.clear(); this.history.clear();
    this.editorQueue.length = 0; this.editing = undefined;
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

  private update(runId: string, value: PresentedRun): void {
    const id = this.membership.get(runId)!;
    this.groups.get(id)!.runs.set(runId, value);
    this.emit(id);
    if (!value.final) return;
    this.queueEditor(id);
    // Outputs that read this one as context may have been waiting for it to finish.
    for (const [other, group] of this.groups) if (group.context.includes(id)) this.queueEditor(other);
  }

  private contextRuns(group: OutputGroup): PresentedRun[] {
    return group.context.flatMap(id => this.history.has(id) ? [this.history.get(id)!] : [...this.groups.get(id)?.runs.values() ?? []]);
  }

  /** Only prepared, finished results enter the single output queue. Preparation never occupies the output worker. */
  private queueEditor(id: string): void {
    const group = this.groups.get(id)!;
    const runs = [...group.runs.values()], context = this.contextRuns(group);
    if (!runs.every(run => run.final) || !context.every(run => run.final)) return;
    const sourceKey = outputSourceKey([...context, ...runs]);
    // The same finished answers are already queued, being edited, edited or failed.
    if (group.queueKey === sourceKey) return;
    // A changed answer (a conflicting terminal replay) replaces an edit in progress.
    if (this.editing?.id === id) this.editing.controller.abort();
    group.queueKey = sourceKey;
    group.synthesis = this.infer && !group.editorUnavailable && group.context.length ? { status: "pending", sourceKey } : undefined;
    // Performer conversations keep their own direct streaming/delivery path.
    if (group.execution?.taskMode === "direct") { group.synthesis = undefined; group.delivered = true; this.emit(id); return; }
    if (!this.editorQueue.includes(id)) this.editorQueue.push(id);
    this.emit(id);
    this.drainEditor();
  }

  /** The editor takes one output at a time, in the order they finished. */
  private drainEditor(): void {
    // An aborted provider call still owns the slot until it actually settles.
    if (this.editing) return;
    while (this.editorQueue.length) {
      const id = this.editorQueue.shift()!;
      const group = this.groups.get(id);
      if (!group) continue;
      if (!this.infer || !group.synthesis) {
        group.delivered = true;
        this.emit(id);
        continue;
      }
      const runs = [...group.runs.values()], context = this.contextRuns(group);
      const sourceKey = group.synthesis.sourceKey;
      const controller = new AbortController();
      this.editing = { id, controller, startedAt: new Date().toISOString() };
      group.inference = controller;
      this.emit(id);
      const current = () => !controller.signal.aborted && this.groups.get(id) === group && group.synthesis?.sourceKey === sourceKey;
      void synthesizeOutput(this.infer, runs, group.execution ?? {}, controller.signal, context).then(text => {
        if (!current()) return;
        group.synthesis = { status: "ready", sourceKey, text };
        group.delivered = true;
        this.emit(id);
      }, (error: unknown) => {
        if (!current()) return;
        // No editor model can run on this host: show the original answers without a failure notice.
        if ((error as { code?: unknown })?.code === "semantic_unavailable") { group.editorUnavailable = true; group.synthesis = undefined; }
        else group.synthesis = { status: "failed", sourceKey };
        group.delivered = true;
        this.emit(id);
      }).finally(() => {
        if (this.editing?.controller === controller) this.editing = undefined;
        this.drainEditor();
      });
      return;
    }
  }

  private emit(id: string): void {
    const group = this.groups.get(id)!;
    const runs = [...group.runs.values()].map(run => ({ ...run, messageIds: [...run.messageIds], conflicts: [...run.conflicts] }));
    const current = group.synthesis?.sourceKey === outputSourceKey([...this.contextRuns(group), ...runs]) ? group.synthesis : undefined;
    // The webview checks a synthesis against this output's own answers; the context answers stay in their blocks.
    const synthesis = current && { ...current, sourceKey: outputSourceKey(runs) };
    const queued = current?.status === "pending" && this.editing?.id !== id;
    const editor: ChatOutput["editor"] = synthesis ? {
      status: queued ? "waiting" : synthesis.status === "pending" ? "running" : synthesis.status === "ready" ? "completed" : "failed",
      model: semanticExecution(group.execution ?? {}, "editor").model,
      ...(this.editing?.id === id ? { startedAt: this.editing.startedAt } : {})
    } : !this.infer || group.editorUnavailable || !group.context.length ? { status: "skipped", reason: !this.infer || group.editorUnavailable ? "unavailable" : "single-source" }
      : { status: "waiting" };
    const hasImages = runs.some(run => run.images?.length);
    const imagesDisplayed = runs.every(run => !run.images?.length || run.imageDelivery === "displayed");
    this.publish({ id, producer: this.producer, revision: ++group.revision, runs, synthesis, editor,
      ...(group.execution?.taskMode === "orchestrate" || hasImages
        ? { delivery: group.delivered && imagesDisplayed ? "ready" : "pending" } : {}) });
  }
}
