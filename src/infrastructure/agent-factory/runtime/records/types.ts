import type * as GeneratedImageTypes from "../../../../common/types/generated-image";
import type * as BusinessModeTypes from "../../../../common/types/business-mode";
import type * as MessagesTypes from "../../../../protocol/messages";
/** Run, session and workflow records exchanged with the Agent Factory runtime. */
import type { AccountLimits, NativeGoal, TaskMode } from "../../../../common/types/agent-runtime";
import type { ActivityDetails as ProtocolActivityDetails, ActivityKind } from "../../../../protocol/messages";
import type { WorkProfile } from "../../../../common/types/agent-models";

/** Activity details inside a RunUpdate, whose own `kind` is the update discriminant. */
export type ActivityDetails = Omit<ProtocolActivityDetails, "kind"> & { readonly activityKind?: ActivityKind };

export const COMPACTION_STATUSES = ["compacted", "busy", "unsupported", "unsupported-instructions", "no-conversation"] as const;

/** The runtime's answer to compacting one session's conversation now (`exec.py compact-conversation`). */
export interface ConversationCompaction {
  readonly status: typeof COMPACTION_STATUSES[number];
  readonly provider?: string;
  /** Why nothing was compacted (busy, unsupported, no conversation). */
  readonly reason?: string;
  readonly before?: { readonly usedTokens: number; readonly contextWindowTokens?: number };
  readonly after?: { readonly usedTokens: number; readonly contextWindowTokens?: number };
  readonly compactedAt?: string;
  /** How it compacted (design-main-chat 28.3): in place, or continuing in a new provider conversation from a summary. */
  readonly mode?: "in-place" | "continue";
  readonly instructions?: string;
  /** The provider's summary of the compacted conversation, when it shows one. */
  readonly summary?: string;
}

export interface ContextUsage {
  readonly usedTokens: number;
  readonly contextWindowTokens: number;
  readonly weeklyUsedPercent?: number;
  readonly fiveHourUsedPercent?: number;
  /** Unix seconds when each account window next refills, as reported by the provider. */
  readonly weeklyResetsAt?: number;
  readonly fiveHourResetsAt?: number;
}

export interface ContextUsageSnapshot {
  readonly checkedAt: number;
  readonly limitsSignature?: string;
  readonly rolloutPath?: string;
  readonly signature?: string;
  readonly nextLookupAt?: number;
  readonly usage?: ContextUsage;
}

export interface RunAcceptance {
  readonly preparationGuidance?: string;
  readonly agentId: string;
  readonly runId: string;
  /** When the run was accepted; known for an active run a chat reconnects to. */
  readonly acceptedAt?: string;
}

export interface RuntimeImageInput {
  readonly path: string;
  readonly mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
}

export interface RunStatus {
  /** The plugin's judgement that the run no longer goes on (agent snapshot `judgement.active` false, unit E3). */
  readonly ended?: boolean;
  readonly taskMode?: TaskMode;
  readonly error?: { readonly code: string; readonly message: string };
  readonly goalError?: string;
  readonly status: string;
}

/** What a run reported it did: the paths it changed itself and its own checks (never a separate Verification pass). */
export interface RunOutcome {
  readonly changedPaths: readonly string[];
  readonly checks: "passed" | "failed" | "not-run";
}

export interface RunResult extends RunStatus {
  readonly images?: readonly GeneratedImageTypes.GeneratedImage[];
  readonly decisionKind?: "approval" | "clarification";
  readonly outcome?: RunOutcome;
  readonly text: string;
}

export interface RunUpdates {
  readonly cursor: number;
  readonly updates: readonly RunUpdate[];
}

/** Last inference observation for opt-in experiments; never cumulative billing usage. */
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

export interface HandoffStatus {
  readonly state: null | {
    readonly owner: "A" | "B";
    readonly epoch: number;
    readonly preparation: null | { readonly status: string; readonly slot: "A" | "B" };
  };
  readonly preparationSnapshot: Record<string, unknown> | null;
}

export type RunUpdate =
  | { readonly kind: "generatedImage"; readonly image: GeneratedImageTypes.GeneratedImage }
  | { readonly kind: "contextObservation"; readonly observation: ContextObservation }
  | { readonly kind: "interviewQuestion"; readonly question: BusinessModeTypes.InterviewQuestion }
  | { readonly kind: "permission"; readonly event: import("../../../../common/permission-modes").PermissionEvent }
  /** The run's task list as the provider last wrote it (design-main-chat 29.2). */
  | { readonly kind: "todos"; readonly items: readonly import("../../../../protocol/features/run-review").TodoItem[]; readonly completed: number; readonly total: number }
  | { readonly kind: "commentary"; readonly text: string }
  /** Live preview of text still being generated; the complete commentary or final result supersedes it. */
  | { readonly kind: "delta"; readonly stream: "commentary" | "final"; readonly id: string; readonly text: string }
  | { readonly kind: "status"; readonly text: string }
  | { readonly kind: "goal"; readonly goal: NativeGoal | null; readonly error?: string }
  | {
      readonly kind: "usage";
      readonly usedTokens: number;
      readonly contextWindowTokens: number;
      readonly weeklyUsedPercent?: number;
      readonly fiveHourUsedPercent?: number;
      readonly weeklyResetsAt?: number;
      readonly fiveHourResetsAt?: number;
    }
  | { readonly kind: "accountLimits"; readonly limits: AccountLimits }
  | ({
      readonly kind: "activity";
      readonly id: string;
      readonly category: "command" | "file" | "tool";
      readonly phase: "started" | "completed" | "failed";
      readonly text: string;
      readonly title?: string;
      readonly diff?: string;
      readonly output?: string;
    } & ActivityDetails);

export interface MainAgentSession {
  readonly agentId: string;
  readonly sessionId?: string;
  readonly conversationId?: string;
  readonly updatedAt?: string;
  readonly model?: string;
}

/**
 * One Main session as the Agent sidebar and its restore list show it (`screen.py sessions`): the person's first question
 * of its conversation, its run count, running or waiting, last activity and working helpers.
 */
export interface MainSessionSummary {
  readonly agentId: string;
  readonly model?: string;
  readonly runCount: number;
  readonly active: boolean;
  readonly waiting: boolean;
  readonly lastActivity?: string;
  readonly firstQuestion?: string;
  readonly workingHelpers: number;
}

/** One page of restored conversation; the timeline module owns its shape (refactoring unit E4). */
export type { ConversationHistory } from "../../../../modules/timeline";

/** A child run a Main run started: from the run's child index, or from the plugin's run records (unit E7). */
export interface ChildAgentReference {
  parentRunId?: string;
  readonly agentId: string;
  runId?: string;
  pending?: boolean;
}

export interface ChildAgentSession {
  /** Exact run evidence, separate from workflow completion. */
  readonly card?: Pick<MessagesTypes.ProjectTaskRun, "result" | "receipt" | "verification"> & { readonly error?: string };
  readonly provider?: string;
  readonly runUpdatedAt?: string;
  readonly taskBinding?: Record<string, unknown>;
  readonly parentRunId?: string;
  /**
   * The Main session that dispatched this run: the chat's primary or one of its internal sessions (`<primary>-cN`).
   * Its completion is reported back to that session, which holds the delegation context.
   */
  readonly parentAgentId?: string;
  readonly parentConversationId?: string;
  readonly currentConversation?: boolean;
  readonly taskMode?: TaskMode;
  readonly agentId: string;
  readonly runId?: string;
  readonly role: "work" | "verification";
  readonly status: string;
  /** The plugin's judgement of this run when its agent snapshot shows it with the same status (helper screens L7). */
  readonly judgement?: { readonly active: boolean; readonly ended: boolean; readonly decisionOpen: boolean };
  readonly model?: string;
  readonly reasoningEffort?: string;
  /** Recorded by the runtime at dispatch; absent on runs that predate the record. */
  readonly workProfile?: WorkProfile;
  readonly updatedAt?: string;
  /** When the runtime accepted this run; orders task cards, unlike `updatedAt` it never changes. */
  readonly dispatchedAt?: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly verifiedWorkRunId?: string;
  /** Steps the agent's own to-do list reports done; absent when it keeps no list. */
  readonly planProgress?: PlanProgress;
  /** The first line of the agent's latest commentary. */
  readonly activity?: string;
  /** Localizable current phase from this exact run’s provider events. */
  readonly progressKey?: string;
  /** A running helper's approvals, plans and questions waiting for the Human, its nested helpers' included (design-main-chat 26.6). */
  readonly pendingPermissions?: readonly import("../../../../common/permission-modes").PermissionRequest[];
}

export interface PlanProgress { readonly completed: number; readonly total: number; }

export type RevisionLimitDecision = "continue" | "stop";
/** Revisions one "계속" click authorizes after a loop stopped on its revision limit. */
export const REVISION_LIMIT_EXTENSION = 3;

export interface WorkerCommandResult { readonly mode: "addition" | "task" | "revision"; readonly loopId: string; readonly runId?: string; readonly taskId?: string;
  readonly rework?: { readonly workflowId: string; readonly taskId: string } }
/** What the sender saw: the running loop/run for an addition, or the ended task a rework revises. */
export interface WorkerCommandTarget { readonly loopId?: string; readonly runId?: string; readonly rework?: { readonly workflowId: string; readonly taskId: string; readonly runId?: string } }
