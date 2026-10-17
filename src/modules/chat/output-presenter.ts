import { randomUUID } from "node:crypto";
import type { LocalizedMessage } from "../../common/localization";
import type { ExecutionOptions } from "../../common/types/agent-runtime";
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
}

/** A presentation projection, never an execution/approval or completion authority. */
export interface PresentedRun {
  readonly agentId: string;
  readonly runId: string;
  readonly request: string;
  readonly messageIds: readonly string[];
  readonly status: string;
  readonly model?: string;
  readonly text: string;
  readonly commentary?: string;
  readonly localization?: LocalizedMessage;
  readonly final: boolean;
  readonly conflicts: readonly string[];
}

export interface ChatOutput {
  readonly id: string;
  readonly producer: string;
  readonly revision: number;
  readonly runs: readonly PresentedRun[];
  readonly synthesis?: { readonly status: "pending" | "ready" | "failed"; readonly sourceKey: string; readonly text?: string };
  readonly editor?: { readonly status: "waiting" | "running" | "completed" | "failed" | "skipped"; readonly model?: string; readonly reason?: string };
}

interface OutputGroup {
  revision: number;
  runs: Map<string, PresentedRun>;
  execution?: ExecutionOptions;
  synthesis?: ChatOutput["synthesis"];
  inference?: AbortController;
}

/** One output owner. Only explicit request relationships can join results, never timing. */
export class ChatOutputPresenter {
  private readonly producer = randomUUID();
  private readonly groups = new Map<string, OutputGroup>();
  private readonly membership = new Map<string, string>();
  private readonly drafts = new Map<string, Map<string, string>>();
  private readonly related = new Map<string, readonly string[]>();

  public constructor(private readonly publish: (output: ChatOutput) => void, private readonly infer?: SemanticInference) {}

  public requests(): readonly { id: string; runs: readonly PresentedRun[] }[] {
    return [...this.groups].map(([id, group]) => ({ id, runs: [...group.runs.values()] }));
  }

  /** Routing records presentation relationships only; it cannot alter source execution. */
  public relate(messageId: string, outputIds: readonly string[]): void {
    this.related.set(messageId, [...outputIds]);
  }

  public start(agentId: string, runId: string, request = "", messageIds: readonly string[] = [], execution?: ExecutionOptions): void {
    if (this.membership.has(runId)) return;
    // A selected group may have since merged. Resolve its original run to the current owner.
    const selected = [...new Set(messageIds.flatMap(messageId => this.related.get(messageId) ?? [])
      .map(id => this.groups.has(id) ? id : this.membership.get(id.slice("output-".length)))
      .filter((id): id is string => Boolean(id && this.groups.has(id))))];
    const id = selected[0] ?? `output-${runId}`;
    const group: OutputGroup = this.groups.get(id) ?? { revision: 0, runs: new Map<string, PresentedRun>() };
    for (const otherId of selected.slice(1)) {
      const other = this.groups.get(otherId)!;
      other.inference?.abort();
      for (const [key, run] of other.runs) { group.runs.set(key, run); this.membership.set(key, id); }
      this.groups.delete(otherId);
    }
    for (const messageId of messageIds) this.related.delete(messageId);
    group.execution = execution ?? group.execution;
    this.groups.set(id, group);
    this.membership.set(runId, id);
    group.runs.set(runId, { agentId, runId, request, messageIds: [...messageIds], model: execution?.model, status: "running", text: "", final: false, conflicts: [] });
    this.emit(id);
    this.synthesize(id);
  }

  public delta(runId: string, blockId: string, text: string, stream: "final" | "commentary" = "final"): void {
    const run = this.get(runId);
    if (!run || run.final) return;
    const blocks = this.drafts.get(runId) ?? new Map<string, string>();
    const key = stream + ":" + blockId;
    blocks.set(key, (blocks.get(key) ?? "") + text);
    this.drafts.set(runId, blocks);
    const joined = [...blocks].filter(([id]) => id.startsWith(stream + ":")).map(([, value]) => value).join("\n\n");
    this.update(runId, { ...run, [stream === "final" ? "text" : "commentary"]: joined });
  }

  public progress(runId: string, commentary: string): void {
    const run = this.get(runId);
    if (run && !run.final && run.commentary !== commentary) this.update(runId, { ...run, commentary });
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
    this.groups.clear(); this.membership.clear(); this.drafts.clear(); this.related.clear();
  }

  /** Reattach a webview to current observations without starting inference or execution. */
  public replay(): void {
    for (const id of this.groups.keys()) this.emit(id);
  }

  private get(runId: string): PresentedRun | undefined {
    return this.groups.get(this.membership.get(runId) ?? "")?.runs.get(runId);
  }

  private update(runId: string, value: PresentedRun): void {
    const id = this.membership.get(runId)!;
    this.groups.get(id)!.runs.set(runId, value);
    this.emit(id);
    this.synthesize(id);
  }

  private synthesize(id: string): void {
    const group = this.groups.get(id)!;
    if (!this.infer || group.runs.size < 2 || ![...group.runs.values()].some(run => run.final)) return;
    const runs = [...group.runs.values()];
    const sourceKey = outputSourceKey(runs);
    if (group.synthesis?.sourceKey === sourceKey) return;
    group.inference?.abort();
    const controller = new AbortController();
    group.inference = controller;
    group.synthesis = { status: "pending", sourceKey };
    this.emit(id);
    void synthesizeOutput(this.infer, runs, group.execution ?? {}, controller.signal).then(text => {
      if (controller.signal.aborted || this.groups.get(id) !== group || group.synthesis?.sourceKey !== sourceKey) return;
      group.synthesis = { status: "ready", sourceKey, text };
      this.emit(id);
    }, () => {
      if (controller.signal.aborted || this.groups.get(id) !== group || group.synthesis?.sourceKey !== sourceKey) return;
      group.synthesis = { status: "failed", sourceKey };
      this.emit(id);
    });
  }

  private emit(id: string): void {
    const group = this.groups.get(id)!;
    const runs = [...group.runs.values()].map(run => ({ ...run, messageIds: [...run.messageIds], conflicts: [...run.conflicts] }));
    const synthesis = group.synthesis?.sourceKey === outputSourceKey(runs) ? group.synthesis : undefined;
    const editor: ChatOutput["editor"] = synthesis ? {
      status: synthesis.status === "pending" ? "running" : synthesis.status === "ready" ? "completed" : "failed",
      model: semanticExecution(group.execution ?? {}, "editor").model
    } : !this.infer || runs.length < 2 ? { status: "skipped", reason: !this.infer ? "unavailable" : "single-source" }
      : { status: "waiting" };
    this.publish({ id, producer: this.producer, revision: ++group.revision, runs, synthesis, editor });
  }
}
