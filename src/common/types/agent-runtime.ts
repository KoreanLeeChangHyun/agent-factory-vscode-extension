import type { AgentModels } from "./agent-models";
import type { AgentPermissions } from "./agent-permissions";
import type { BusinessMode, InterviewAnswerSelection, InterviewQuestion } from "./business-mode";
import type { GeneratedImage } from "./generated-image";

/** Latest account-wide limit windows reported by one provider, independent of any chat's context. */
export interface AccountLimits {
  readonly provider: string;
  readonly weeklyUsedPercent?: number;
  readonly fiveHourUsedPercent?: number;
  readonly weeklyResetsAt?: number;
  readonly fiveHourResetsAt?: number;
}

export interface ExecutionCapabilities {
  readonly documentContext?: boolean;
  readonly intentUnderstanding?: boolean;
  readonly model: boolean;
  readonly reasoning: boolean;
  readonly fast: boolean;
  readonly goal: boolean;
  readonly sessionProvider?: "codex" | "claude" | "antigravity";
  readonly images?: boolean;
  readonly automaticRequestHash?: boolean;
  readonly worktrees?: boolean;
  /** Captured per-task Work Units, checked integration and same-session conflict revisions. */
  readonly taskWorkspaces?: boolean;
  /** Main runs accept `--work-isolation on|off`, the Human's Work isolation toggle that loops inherit. */
  readonly workIsolation?: boolean;
  /** The runtime accepts and records `loop.py start --work-profile`. */
  readonly workProfile?: boolean;
  /** `--work-profile` also accepts explore and scribe. The name is historical: a current runtime runs them with the authorized permissions. */
  readonly restrictedWorkProfiles?: boolean;
  /** Receipt-bound Main commits and exact task-bound Explorer Documents are enforced. */
  readonly roleDirectExceptions?: boolean;
  /** Optional allocation evidence is validated and retained in taskBinding. */
  readonly taskAllocation?: boolean;
  /** Allocation taskType with a host modelCatalog file yields a recorded detected-model recommendation. */
  readonly modelRecommendation?: boolean;
  /** loop.py handoff moves the current Work task to a new linked session on another provider or model. */
  readonly providerHandoff?: boolean;
  /** The runtime's orchestrate route instruction carries the complete conductor-mode guidance, so the host sends none of its own. */
  readonly conductorGuidance?: boolean;
  /** exec.py --agent-models captures role model settings (with candidates) with the Main run for loop.py start. */
  readonly roleModelCandidates?: boolean;
  /** A stopped loop reports `failureClass`; Main is then told what to do for each class. */
  readonly failureClass?: boolean;
  /** A loop stopped on its revision limit carries a structured `pause`; the task panel then offers the Human's decision. */
  readonly revisionLimitPause?: boolean;
  readonly taskModes?: readonly TaskMode[];
  readonly diagnostic?: string;
}

export const TASK_MODES = ["orchestrate", "direct", "work", "plan", "verification", "plan-work", "work-verification", "plan-work-verification"] as const;
export type TaskMode = typeof TASK_MODES[number];

export type ExecutionMode = "cli-default" | "workspace-write" | "danger-full-access" | "bypass";

/** Runtime exec.py dispatch identity; distinct from agent/run identifiers. */
// Strict end-of-input matches Python fullmatch (JS `$` also accepts a final newline).
export const DISPATCH_ID = /^dispatch-[A-Za-z0-9][A-Za-z0-9._:-]{0,127}(?![\s\S])/;

/**
 * The client refused the input before `exec.py` ran (the runtime does not support one of its settings): no run can have
 * taken it, so the queue ledger records the batch's start failure at once instead of offering it again (defect #5:
 * 2026-12-02 a refused report was sent 344 times in four minutes).
 */
export function refusedBeforeSend(message: string): Error {
  return Object.assign(new Error(message), { code: "runtime_unsupported", refusedBeforeSend: true });
}

export function wasRefusedBeforeSend(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { refusedBeforeSend?: unknown }).refusedBeforeSend === true);
}

export interface ExecutionOptions {
  readonly documentContext?: import("./document-context").DocumentContext;
  readonly intentAnswer?: import("./business-mode").IntentAnswerBinding;
  readonly messageId?: string;
  readonly receivedAt?: string;
  /** Host-owned idempotency identity for a durable engine-result delivery. */
  readonly deliveryId?: string;
  /**
   * The chat session a delivery continues when it is one of the chat's internal sessions (`<primary>-cN`): the
   * session that dispatched the reported work. Without it a delivery continues the primary session.
   */
  readonly sessionAgentId?: string;
  /** Host-owned composer outbox identity, independent of engine-result delivery. */
  readonly composerDispatchId?: string;
  readonly composerMessageIds?: readonly string[];
  readonly inspectionOnly?: boolean;
  readonly businessMode?: BusinessMode;
  readonly taskMode?: TaskMode;
  readonly executionMode?: ExecutionMode;
  /** The chat's Claude Code permission mode (design-main-chat 26); the plugin maps it per provider. */
  readonly permissionMode?: import("../permission-modes").PermissionMode;
  /** The chat's Claude Code output style (design-main-chat 31.2); managed helpers inherit it in the plugin. */
  readonly outputStyle?: string;
  readonly model?: string;
  readonly agentModels?: AgentModels;
  readonly agentPermissions?: AgentPermissions;
  /** The Human's per-project Work isolation toggle; sent only to a runtime advertising `workIsolation`. */
  readonly workIsolation?: boolean;
  readonly reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  readonly fast?: boolean;
  readonly goalMode?: boolean;
  readonly goalObjective?: string;
  readonly actor?: "main" | "human";
  readonly verifiedWorkRunId?: string;
  /**
   * Which conversation a message sent during a running request belongs to: "current" continues that request (it waits
   * for it, as before); "new" (the default) is an independent message another session of the chat may answer meanwhile.
   */
  readonly conversationTarget?: "current" | "new";
  /** The exact Main session of this chat chosen in its session tab; the message goes there without routing (Human 2026-11-08, "지휘자 세션 탭"). */
  readonly sessionTarget?: string;
  /**
   * Host-only: the message continues the target session's own work (its provider move), so it reaches that session
   * even while the owner window hides it. Never accepted from a webview.
   */
  readonly ownerWork?: true;
  /** The session target is the session conducting the open interview. */
  readonly interviewTarget?: true;
  readonly interviewAnswer?: InterviewAnswerSelection;
  /**
   * The owner numbers ("A01", "A02") one message mentioned together (Human 2026-11-10, message 18de6733): the same
   * message goes to each of them and they share their answers in the owners' room.
   */
  readonly mentionGroup?: readonly string[];
  /** The message is one copy of a "@전체" mention of every open owner of a conductor chat (Human 2026-11-16). */
  readonly everyone?: true;
  /** Sent from the chat's "+" session tab: start a new Main session of this chat without routing (Human 2026-11-09). */
  readonly newSession?: true;
  /** Host-built block of the Human's shell-mode commands appended after the message text; never accepted from the view as text. */
  readonly shellContext?: string;
  /**
   * Host-owned: the delegated roles this send moved off a used-up provider (Human decision 2026-10-18). Main is told,
   * so a follow-up for a session on that provider starts on the switched model instead of asking; never from the view.
   */
  readonly providerSwitch?: readonly { readonly role: string; readonly from: string; readonly to: string; readonly provider: string }[];
}

export interface NativeGoal {
  readonly threadId: string;
  readonly objective: string;
  readonly status: "active" | "paused" | "blocked" | "usageLimited" | "budgetLimited" | "complete";
  readonly tokensUsed: number;
  readonly timeUsedSeconds: number;
  readonly tokenBudget?: number | null;
}

export interface TaskStopTarget {
  readonly workflowId: string;
  readonly taskId: string;
  readonly agentId?: string;
  readonly runId?: string;
  readonly workAgentId?: string;
  readonly loopId?: string;
}

export type GoalAction = "get" | "refresh" | "pause" | "cancel" | "disable" | "reopen";

export interface SavedConversation {
  readonly conversationId: string | null;
  readonly startedAt: string;
  readonly runCount: number;
  /**
   * The Human's messages in the conversation, oldest first, separated from their recorded guidance (single-uiux H):
   * the list shows the first as the conversation's title and searches them all. Absent from older plugins.
   */
  readonly questions?: readonly string[];
}

export interface WorktreeRepository {
  readonly path: string; readonly branches: readonly string[]; readonly defaultBranch: string | null;
  /** The plugin's evidence for the default-branch notice (K33); absent without Git evidence or from older plugins. */
  readonly defaultBranchEvidence?: DefaultBranchEvidence | null;
}
export interface DefaultBranchEvidence { readonly key: string; readonly branch: string; readonly onDefaultBranch: boolean; readonly operations: readonly string[] }
/** `exec.py worktree branch` (K32): the branch a Work Unit name gets and whether it can be created. */
export interface WorkUnitBranchChoice { readonly branch: string; readonly valid: boolean; readonly error?: { readonly code: string; readonly message: string } }
/** `exec.py worktree merge-preview` (K32): the targets, recorded target first, and the change summary into `target`. */
export interface WorkUnitMergePreview {
  readonly branch: string; readonly target: string; readonly recordedTarget: string; readonly targets: readonly string[];
  readonly diffStat: string; readonly empty: boolean;
}

export interface ConversationWorktree {
  readonly agentId: string;
  readonly workspaceRoot: string;
  readonly workingDirectory: string;
  readonly branch: string | null;
  readonly dirty: boolean;
  readonly available: boolean;
  readonly conflicts: readonly string[];
  readonly worktree: { readonly workUnit?: boolean; readonly cleaned?: boolean; readonly repositoryRoot?: string; readonly name?: string; readonly id: string; readonly path: string; readonly branch: string; readonly targetBranch: string; readonly phase: "creating" | "active" | "merging" | "conflict" | "merged" } | null;
}

export interface WorktreeOptions {
  readonly repository?: string;
  readonly name?: string;
  readonly branch?: string;
  readonly base?: string;
  readonly target?: string;
  readonly changes?: "keep" | "copy";
  readonly path?: string;
  readonly executionMode?: ExecutionMode;
  /** Selects the provider when the worktree creates the conversation's first session. */
  readonly model?: string;
}

/** How a restored user message was submitted (protocol `MessageSubmission`). */
export interface HistorySubmission {
  readonly backgroundContinuation?: boolean;
  readonly runId?: string;
  readonly acceptedAt?: string;
  readonly taskMode: TaskMode;
  readonly businessMode: BusinessMode;
  readonly goal: boolean;
  readonly guidance?: string;
}

/** An attachment a restored user message was sent with, as its recorded reference block names it (no identity). */
export interface HistoryAttachmentReference {
  readonly kind: "file" | "folder" | "image";
  readonly name: string;
  readonly uri?: string;
  readonly mediaType?: string;
  readonly size?: number;
}

/** A restored message's attachment as the webview shows it; an image staged by this chat keeps its staged identity. */
export interface HistoryAttachment extends HistoryAttachmentReference { readonly id: string }

/** One restored timeline message. */
export interface HistoryMessage {
  readonly type: "user" | "assistant" | "interview";
  readonly secureInput?: boolean;
  readonly id: string;
  readonly runId: string;
  readonly text: string;
  readonly question?: InterviewQuestion;
  readonly phase?: "final";
  readonly submission?: HistorySubmission;
  readonly capturedRequest?: string;
  readonly attachments?: readonly HistoryAttachment[];
  readonly images?: readonly GeneratedImage[];
  /** The chat's Main session that holds this message, set by the host when it merges the chat's sessions. */
  readonly agentId?: string;
}

/** One page of restored conversation, oldest message first. */
export interface ConversationHistory {
  readonly conversationId?: string;
  readonly nextBefore?: string;
  readonly messages: readonly HistoryMessage[];
}
