/**
 * Decisions (refactoring unit E2): interviews and Human decisions shown from the plugin's verdict, and the Human's
 * answers and approvals sent through the plugin CLI. The plugin judges whether a decision is open and whether one click
 * may approve it (agent screen snapshot `openDecision`, `actions.canAnswer`·`canApprove`); this module keeps no
 * judgment of its own on whether a decision can be answered. The webview side is static/js/chat/decisions/. Other
 * features and adapters import this file only.
 *
 *   host.ts       the panel's decision input: decision.approve, queue.answer, workflow.close|answer|decision
 *   session.ts    a chat session's open decision from the plugin's verdict, its approval and queued answer
 *   approval.ts   what a one-click approval quotes, and the irreversible operations that keep it from one click
 *   ports.ts      the message shapes and what the feature needs from outside
 */
export { DecisionsHost } from "./host";
export { SessionDecisions, type DecisionEvents, type DecisionExecution, type DecisionLane, type DecisionRuntime, type EndedDecisionRun, type LaneDecision } from "./session";
export { approvalMessage, decisionRequest, describeDecisionApproval, irreversibleOperations, type DecisionApproval } from "./approval";
export type { DecisionController, DecisionMessage, DecisionPanel, DecisionPorts, DecisionRequest, WorkflowDecisionClient } from "./ports";
