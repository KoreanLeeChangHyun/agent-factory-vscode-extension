/**
 * The decisions module's shapes and outside capabilities (refactoring unit E2).
 *
 * The message shapes are structural copies of the protocol's (`decision.approve`, `queue.answer`, `workflow.*`,
 * `decision.pending`, `agents.list`): importing protocol/messages.ts here would put this module into the protocol ↔
 * runtime client import cycle, as the timeline and chat-panels modules note (units E4, E6). The manager's port passes
 * the replies on as host messages.
 */
import type { ExecutionOptions } from "../../common/types/agent-runtime";

/** The Human's input on a decision, from the chat view. */
export type DecisionRequest =
  | { readonly type: "decision.approve"; readonly runId: string; readonly language?: "ko" | "en" }
  | { readonly type: "queue.answer" }
  | { readonly type: "workflow.close"; readonly workAgentId: string; readonly loopId: string }
  | { readonly type: "workflow.restart"; readonly workAgentId: string; readonly loopId: string }
  | { readonly type: "workflow.decision"; readonly workAgentId: string; readonly loopId: string; readonly decision: "continue" | "stop" }
  | { readonly type: "workflow.answer"; readonly workAgentId: string; readonly loopId: string; readonly decisionId: string; readonly questionHash: string; readonly answer: string };

export const DECISION_REQUESTS: readonly DecisionRequest["type"][] = ["decision.approve", "queue.answer", "workflow.close", "workflow.restart", "workflow.decision", "workflow.answer"];

/** The host messages the decisions module posts. */
export type DecisionMessage =
  | { readonly type: "decision.pending"; readonly runId: null }
  | { readonly type: "host.notice"; readonly level: "warning" | "error"; readonly text: string }
  | { readonly type: "agents.list"; readonly agents: readonly unknown[]; readonly workflows: readonly Record<string, unknown>[] };

/** The session input a decision answer goes through (the chat's session controller). */
export interface DecisionController {
  approveDecision(runId: string, execution: ExecutionOptions, language?: "ko" | "en"): boolean;
  answerDecisionWithQueued(): boolean;
}

/** The plugin commands of a task loop's decision (`loop.py close|answer|extend-revisions`). */
export interface WorkflowDecisionClient {
  closeWorkflow?(mainAgentId: string, workAgentId: string, loopId: string): Promise<Record<string, unknown>>;
  restartWorkflow?(mainAgentId: string, workAgentId: string, loopId: string): Promise<Record<string, unknown>>;
  answerWorkflow?(mainAgentId: string, workAgentId: string, loopId: string, decisionId: string, questionHash: string, answer: string): Promise<Record<string, unknown>>;
  decideRevisionLimit?(mainAgentId: string, workAgentId: string, loopId: string, decision: "continue" | "stop"): Promise<Record<string, unknown>>;
}

/** What the host needs of one open chat panel. */
export interface DecisionPanel {
  readonly disposed?: boolean;
  readonly sessionTransition?: unknown;
  readonly controller?: DecisionController;
  readonly state: {
    readonly agentId?: string;
    readonly role?: string;
    readonly conversationId?: string;
    readonly projectRoot?: string;
  };
}

/** Capabilities of the panel manager, called when used so a replaced manager method is the one called. */
export interface DecisionPorts<Panel extends DecisionPanel, Client extends WorkflowDecisionClient> {
  post(panel: Panel, message: DecisionMessage): Promise<void>;
  /** The execution settings a one-click approval is sent with (the chat's execution mode, a verified work run). */
  approvalExecution(panel: Panel): ExecutionOptions;
  connect(panel: Panel): Promise<{ readonly available: true; readonly client: Client } | { readonly available: false }>;
  /** The chat's child sessions after a workflow decision, for its task cards. */
  childSessions(client: Client, agentId: string): Promise<readonly unknown[]>;
  /** Bumped when the panel's conversation history is replaced; a decision started before must not report into it. */
  historyRevision(panel: Panel): number;
  /** The panel's agent identity (project and agent), for one decision action at a time. */
  identity(panel: Panel): string;
}
