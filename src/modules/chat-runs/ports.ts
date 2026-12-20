/**
 * The chat-runs module's shapes and what it needs from outside (refactoring unit E3).
 *
 * The run shapes are structural copies of the runtime client's (infrastructure/agent-factory/runtime/runtime-types.ts):
 * the client reads them from the plugin's screen snapshots, and importing it here would put a feature module on an
 * adapter (the boundary rule) and into the protocol ↔ runtime client import cycle, as the decisions module notes.
 */
import type { LocalizedMessage } from "../../common/localization";
import type { AccountLimits, NativeGoal, TaskMode } from "../../common/types/agent-runtime";
import type { InterviewQuestion } from "../../common/types/business-mode";
import type { GeneratedImage } from "../../common/types/generated-image";
import type { ActivityDetails as ProtocolActivityDetails, ActivityKind } from "../../protocol/messages";

/** A run's status as the plugin shows it (agent screen snapshot, or `exec.py status` for a run it does not show). */
export interface RunStatusView {
  readonly status: string;
  /** The plugin's judgement that the run no longer goes on; absent when the status came from `exec.py status`. */
  readonly ended?: boolean;
  readonly taskMode?: TaskMode;
  readonly error?: { readonly code: string; readonly message: string };
  readonly goalError?: string;
}

/** An ended run's answer: its text, images and what it reported it did. */
export interface RunResultView extends RunStatusView {
  readonly text: string;
  readonly images?: readonly GeneratedImage[];
  readonly outcome?: { readonly changedPaths: readonly string[]; readonly checks: "passed" | "failed" | "not-run" };
}

/** The last inference observation of a run (opt-in experiments). */
export interface ContextObservation {
  readonly usedTokens: number | null;
  readonly contextWindowTokens: number | null;
  readonly observedAt: string | null;
  readonly sessionId: string | null;
  readonly turnId: string | null;
  readonly source: string | null;
  readonly estimated: boolean;
  readonly providerVersion: string | null;
}

/** The handoff experiment's state, as `exec.py handoff status` reports it. */
export interface HandoffStatus {
  readonly state: null | {
    readonly owner: "A" | "B";
    readonly epoch: number;
    readonly preparation: null | { readonly status: string; readonly slot: "A" | "B" };
  };
  readonly preparationSnapshot: Record<string, unknown> | null;
}

/** One display update of a run, from its events snapshot. */
export type RunUpdate =
  | { readonly kind: "generatedImage"; readonly image: GeneratedImage }
  | { readonly kind: "contextObservation"; readonly observation: ContextObservation }
  | { readonly kind: "interviewQuestion"; readonly question: InterviewQuestion }
  | { readonly kind: "permission"; readonly event: import("../../common/permission-modes").PermissionEvent }
  /** The run's task list as the provider last wrote it (design-main-chat 29.2). */
  | { readonly kind: "todos"; readonly items: readonly import("../../protocol/features/run-review").TodoItem[]; readonly completed: number; readonly total: number }
  | { readonly kind: "commentary"; readonly text: string }
  | { readonly kind: "delta"; readonly stream: "commentary" | "final"; readonly id: string; readonly text: string }
  | { readonly kind: "status"; readonly text: string }
  | { readonly kind: "goal"; readonly goal: NativeGoal | null; readonly error?: string }
  | { readonly kind: "usage"; readonly usedTokens: number; readonly contextWindowTokens: number; readonly weeklyUsedPercent?: number;
      readonly fiveHourUsedPercent?: number; readonly weeklyResetsAt?: number; readonly fiveHourResetsAt?: number }
  | { readonly kind: "accountLimits"; readonly limits: AccountLimits }
  | ({ readonly kind: "activity"; readonly id: string; readonly category: "command" | "file" | "tool";
      readonly phase: "started" | "completed" | "failed"; readonly text: string; readonly title?: string; readonly diff?: string;
      readonly output?: string } & Omit<ProtocolActivityDetails, "kind"> & { readonly activityKind?: ActivityKind });

/** A run's activity as the chat's activity rows show it. */
export type RunActivity = {
  readonly id: string;
  readonly category: "command" | "file" | "tool";
  readonly phase: "started" | "completed" | "failed";
  readonly text: string;
  readonly title?: string;
  readonly diff?: string;
  readonly output?: string;
} & ProtocolActivityDetails;

/** The plugin reads run tracking uses: new display events, the status and the ended run's answer. */
export interface RunTrackingRuntime {
  updates(agentId: string, runId: string, cursor: number): Promise<{ readonly cursor: number; readonly updates: readonly RunUpdate[] }>;
  status(agentId: string, runId: string): Promise<RunStatusView>;
  result(agentId: string, runId: string): Promise<RunResultView>;
  handoff?(agentId: string, action: "status"): Promise<HandoffStatus>;
}

/** The chat's run output (modules/chat/output-presenter.ts), as run tracking writes to it. */
export interface RunOutput {
  start(agentId: string, runId: string): void;
  delta(runId: string, blockId: string, text: string, stream?: "final" | "commentary"): void;
  progress(runId: string, commentary: string): void;
  activity(runId: string, activity: { readonly id: string; readonly phase: string; readonly text: string; readonly category?: string;
    readonly title?: string; readonly raw?: string; readonly kind?: string; readonly target?: string; readonly scope?: string;
    readonly lineStart?: number; readonly lineEnd?: number }): void;
  image(runId: string, image: GeneratedImage): void;
  outcome(runId: string, outcome: NonNullable<RunResultView["outcome"]>): void;
  observed(runId: string): void;
  finish(runId: string, status: string, text: string, localization?: LocalizedMessage): void;
}

/** What the chat shows as a run goes on (the session controller's events). */
export interface RunEvents {
  readonly onOutput?: unknown;
  readonly onAssistantText: (text: string, phase?: "commentary" | "final", runId?: string, localization?: LocalizedMessage) => void;
  readonly onAssistantDelta?: (delta: { readonly runId: string; readonly stream: "commentary" | "final"; readonly id: string; readonly text: string }) => void;
  readonly onInterviewQuestion?: (question: InterviewQuestion, runId: string) => void;
  /** An approval or plan request of the run, its decision, or a mode change the provider made (design-main-chat 26). */
  readonly onPermission?: (event: import("../../common/permission-modes").PermissionEvent, runId: string) => void;
  /** The run's task list changed (design-main-chat 29.2). */
  readonly onTodos?: (todos: { readonly items: readonly import("../../protocol/features/run-review").TodoItem[]; readonly completed: number; readonly total: number }, runId: string) => void;
  readonly onProgress: (text: string) => void;
  readonly onUsage: (usedTokens: number, contextWindowTokens: number, weeklyUsedPercent?: number, fiveHourUsedPercent?: number,
    weeklyResetsAt?: number, fiveHourResetsAt?: number) => void;
  readonly onAccountLimits?: (limits: AccountLimits) => void;
  readonly onActivity: (activity: RunActivity) => void;
  readonly onGoal?: (goal: NativeGoal | null, error?: string) => void;
  readonly onContextObservation?: (observation: ContextObservation, runId: string) => void;
  readonly onHandoffPreparation?: (status: HandoffStatus) => void;
  readonly onHandoffError?: (error: unknown) => void;
  readonly onStatusObserved?: (status: string) => void;
  readonly onError: (message: string, level?: "error" | "cancelled") => void;
}

/** Where a followed run is in its events: kept across reconnections so shown deltas are not appended again. */
export interface RunObservation {
  cursor: number;
  lastCommentary?: string;
  readonly openActivities: Map<string, RunActivity>;
}

/** The session a followed run belongs to: its state and the steps that stay with the session controller. */
export interface RunFollowHost {
  readonly runtime: RunTrackingRuntime;
  readonly events: RunEvents;
  readonly output: RunOutput;
  readonly options: { readonly maxPolls?: number; readonly pollIntervalMs?: number; readonly handoffExperiment?: boolean };
  /** The chat's primary session, for the handoff experiment. */
  readonly agentId: string | undefined;
  readonly observations: Map<string, RunObservation>;
  disposed(): boolean;
  /** The Human stopped this run's session: its output stays frozen while its end is still observed. */
  cancelled(): boolean;
  /** A stop the runtime refused because the run had already ended; true once for that run. */
  takeTerminalRefusal(agentId: string, runId: string): boolean;
  clearCancellation(): void;
  noteTopic(agentId: string, text: string, runId: string): void;
  remember(text: string): void;
  /** The run ended needing the Human; the decisions module reads the plugin's verdict. */
  decisionEnded(run: { readonly agentId: string; readonly runId: string; readonly text: string; readonly taskMode?: TaskMode }): Promise<void>;
}
