/**
 * A chat session's open Human decision (refactoring unit E2, moved from the session controller).
 *
 * The plugin judges the decision (agent screen snapshot `openDecision`, plugin runs/actions.py): whether it is still open
 * and answered by the session's next message (`canAnswer` via `send`), and whether one click may approve it
 * (`canApprove`). The session keeps the verdict it read last, shows it (`onDecision`) and forwards the Human's input: a
 * one-click approval or the queued messages as the answer, each sent as the session's next message.
 *
 * Two things stay here until their units: the queue holds messages behind an open decision (P10 moves the hold to the
 * plugin's queue ledger, E11 shows it), and irreversible operations quoted in the proposal never get one-click approval
 * (`approval.ts`; the Human names them in a reply).
 */
import { diagnostics } from "../../common/diagnostics";
import type { ExecutionOptions } from "../../common/types/agent-runtime";
import type { DecisionApproval, DecisionVerdict } from "../../common/types/decision";
import type { MessageSubmission } from "../../protocol/messages";
import { PrimaryQueue, type QueueEvents, type QueueRuntime, type QueuedMessage } from "../chat-queue/index";
import { approvalMessage, describeDecisionApproval } from "./approval";

// Decisions write under the controller's diagnostics scope, as they did inside the controller.
const log = diagnostics("controller");

/** Another session of the chat that can hold its own decision. */
export interface DecisionLane {
  readonly agentId: string;
  readonly busy: boolean;
}

/** The settings a decision's answer keeps from the message that led to it. */
export type DecisionExecution = Pick<ExecutionOptions, "agentPermissions" | "agentModels" | "taskMode" | "businessMode" | "inspectionOnly">;

/** An open decision of another session of the chat; its next message answers it. */
export interface LaneDecision<TLane extends DecisionLane> {
  readonly lane: TLane;
  readonly runId: string;
  readonly canApprove: boolean;
  readonly approval?: DecisionApproval;
  readonly execution: ExecutionOptions;
}

/** The runtime capability decisions read: the plugin's verdict on an agent's open decision. */
export interface DecisionRuntime extends QueueRuntime {
  pendingDecision?(agentId: string): Promise<DecisionVerdict | undefined>;
}

export interface DecisionEvents extends QueueEvents {
  readonly onDecision?: (runId: string | null, canApprove?: boolean, approval?: DecisionApproval) => void;
  readonly onHumanDecision?: (text: string, submission: MessageSubmission) => void;
}

/** A run that ended needing the Human, as its session observed it. */
export interface EndedDecisionRun<TLane extends DecisionLane> {
  readonly agentId: string;
  readonly runId: string;
  readonly text: string;
  readonly taskMode?: ExecutionOptions["taskMode"];
  /** Set when another session of the chat ran it. */
  readonly lane?: { readonly lane: TLane; readonly execution: ExecutionOptions };
}

export abstract class SessionDecisions<TItem extends QueuedMessage, TLane extends DecisionLane> extends PrimaryQueue<TItem> {
  protected pendingDecisionRunId: string | undefined;
  private pendingDecisionCanApprove = false;
  private pendingDecisionApproval: DecisionApproval | undefined;
  /** The settings of the primary session's latest dispatch, kept for the decision its run may end in. */
  protected submittedDecisionExecution?: DecisionExecution;
  private pendingDecisionExecution?: DecisionExecution;
  protected laneDecision: LaneDecision<TLane> | undefined;

  protected abstract override readonly runtime: DecisionRuntime;
  protected abstract override readonly events: DecisionEvents;
  /** Run a message on another session of the chat; `decisionAnswer` marks it as the answer to that session's decision. */
  protected abstract runOnLane(lane: TLane, item: Omit<QueuedMessage, "handoffId" | "handoffRecord">, decisionAnswer: boolean): Promise<void>;
  protected abstract blockedReason(decision: boolean): string | undefined;

  /**
   * A run ended needing the Human's decision: open it when the plugin says the session's next message answers it. A
   * plugin that cannot be read leaves it open by the run's own status, without one-click approval.
   */
  protected async decisionEnded(run: EndedDecisionRun<TLane>): Promise<void> {
    let verdict: DecisionVerdict | undefined;
    try {
      verdict = this.runtime.pendingDecision ? await this.runtime.pendingDecision(run.agentId) : { runId: run.runId };
    } catch (error) {
      log.warn("decision.verdict-unavailable", { agentId: run.agentId, runId: run.runId, error: error instanceof Error ? error.message : String(error) });
      verdict = { runId: run.runId };
    }
    if (verdict?.runId !== run.runId) {
      log.info("decision.closed-by-plugin", { agentId: run.agentId, runId: run.runId, open: verdict?.runId });
      return;
    }
    // Irreversible operations are never approvable by one click; the Human names them in a reply.
    const approval = verdict.canApprove ? describeDecisionApproval(run.text) : undefined;
    const canApprove = approval !== undefined && approval.irreversible.length === 0;
    if (run.lane) {
      this.laneDecision = { lane: run.lane.lane, runId: run.runId, canApprove, approval,
        execution: { ...run.lane.execution, taskMode: run.taskMode ?? run.lane.execution.taskMode } };
    } else {
      log.info("decision.set", { agentId: run.agentId, runId: run.runId, canApprove: verdict.canApprove === true, queued: this.queuedSends.length });
      this.pendingDecisionRunId = run.runId;
      this.pendingDecisionApproval = approval;
      this.pendingDecisionCanApprove = canApprove;
      this.pendingDecisionExecution = { ...this.submittedDecisionExecution, taskMode: run.taskMode ?? this.submittedDecisionExecution?.taskMode };
    }
    if (approval) this.events.onDecision?.(run.runId, canApprove, approval);
    else this.events.onDecision?.(run.runId, canApprove);
  }

  /** The decision the plugin holds open for the reconnected primary session (no response text: no one-click approval). */
  protected restoreDecision(pending: DecisionVerdict | undefined): void {
    if (pending) {
      this.pendingDecisionRunId = pending.runId;
      this.pendingDecisionCanApprove = false;
      this.pendingDecisionApproval = undefined;
      this.events.onDecision?.(pending.runId, false);
    } else if (this.pendingDecisionRunId) {
      this.clearDecision();
    }
  }

  /**
   * Why a background report to this chat session must wait. An open Human decision holds only the session that asked
   * it: the primary's question held every other session's reports (observed 2026-11-07, provider-switch scenario).
   */
  public reportBlockedReason(sessionAgentId?: string): string | undefined {
    const internal = Boolean(sessionAgentId && sessionAgentId !== this.agentId);
    return this.blockedReason(internal ? this.laneDecision?.lane.agentId === sessionAgentId : Boolean(this.pendingDecisionRunId));
  }

  public approveDecision(runId: string, execution: ExecutionOptions, language?: "ko" | "en"): boolean {
    const laneDecision = this.laneDecision;
    if (laneDecision?.runId === runId) {
      if (!laneDecision.canApprove || laneDecision.lane.busy) return false;
      this.laneDecision = undefined;
      this.events.onDecision?.(this.pendingDecisionRunId ?? null);
      const text = approvalMessage(runId, laneDecision.approval?.request, language);
      if (execution.messageId !== laneDecision.execution.messageId) this.traceFollow({ ...execution, taskMode: laneDecision.execution.taskMode }, runId, "answer");
      void this.runOnLane(laneDecision.lane, { text, attachments: [], execution: { ...execution, ...laneDecision.execution, actor: "human" },
        onStarted: submission => this.events.onHumanDecision?.(text, submission) }, true);
      return true;
    }
    if (!this.pendingDecisionCanApprove || this.busy || this.goalControlPending || this.pendingDecisionRunId !== runId) return false;
    const text = approvalMessage(runId, this.pendingDecisionApproval?.request, language);
    const { taskMode, businessMode, inspectionOnly, agentModels, agentPermissions } = this.pendingDecisionExecution ?? {};
    this.traceFollow({ ...execution, ...(taskMode ? { taskMode } : {}) }, runId, "answer");
    void this.sendAndDrainQueue(text, [], { ...execution, agentModels, agentPermissions, inspectionOnly, ...(taskMode ? { taskMode } : {}), ...(businessMode ? { businessMode } : {}), actor: "human" }, true, (submission) => this.events.onHumanDecision?.(text, submission));
    return true;
  }

  /**
   * Send the messages already waiting in this chat's queue as the answer to the pending decision, in one batch.
   * The Human chose them as the reply; nothing is cancelled and each message keeps its captured settings.
   */
  public answerDecisionWithQueued(): boolean {
    log.info("decision.answer-with-queued", { agentId: this.agentId, pendingDecisionRunId: this.pendingDecisionRunId, busy: this.busy, queued: this.queuedSends.length });
    if (!this.pendingDecisionRunId || this.busy || this.goalControlPending || !this.queuedSends.length) return false;
    const batch = this.queuedSends.splice(0);
    this.events.onQueueChanged?.(this.queueLength);
    for (const item of batch) this.traceFollow(item.execution, this.pendingDecisionRunId, "answer");
    const first = batch[0]!;
    void this.sendAndDrainQueue(first.text, first.attachments, { ...first.execution, actor: "human" }, false, first.onStarted, batch);
    return true;
  }

  protected clearDecision(): void {
    if (this.pendingDecisionRunId) log.info("decision.cleared", { agentId: this.agentId, runId: this.pendingDecisionRunId });
    this.pendingDecisionRunId = undefined;
    this.pendingDecisionCanApprove = false;
    this.pendingDecisionApproval = undefined;
    this.pendingDecisionExecution = undefined;
    // Another session's open decision stays visible when the primary one clears.
    const lane = this.laneDecision;
    if (lane) this.events.onDecision?.(lane.runId, lane.canApprove, lane.approval);
    else this.events.onDecision?.(null);
  }
}
