/**
 * Decisions host (refactoring unit E2): the Human's answers and approvals from a chat panel, moved from the panel
 * manager without changing behaviour. A chat decision's approval or queued answer goes through the session as its next
 * message (`exec.py send`); a task loop's decision goes to the plugin's loop commands (`loop.py close|answer|
 * extend-revisions`). Whether a decision can be answered is the plugin's verdict (`session.ts`).
 */
import { localize } from "../../common/localization";
import { DECISION_REQUESTS, type DecisionPanel, type DecisionPorts, type DecisionRequest, type WorkflowDecisionClient } from "./ports";

export class DecisionsHost<Panel extends DecisionPanel, Client extends WorkflowDecisionClient> {
  /** Workflow decisions in flight, one per panel identity and message. */
  private readonly workflowActionsPending = new Set<string>();

  public constructor(private readonly ports: DecisionPorts<Panel, Client>) {}

  public handles(message: { readonly type: string }): message is DecisionRequest {
    return (DECISION_REQUESTS as readonly string[]).includes(message.type);
  }

  public async handle(panel: Panel, message: DecisionRequest): Promise<void> {
    switch (message.type) {
      case "decision.approve":
        if (!panel.controller?.approveDecision(message.runId, this.ports.approvalExecution(panel), message.language)) {
          await this.ports.post(panel, { type: "decision.pending", runId: null });
          await this.ports.post(panel, { type: "host.notice", level: "warning", text: localize("ui.this.request.has.already.been.answered.or.has.expired.reply.directly.in.the.current.conversation") });
        }
        return;
      case "queue.answer":
        if (!panel.controller?.answerDecisionWithQueued()) {
          await this.ports.post(panel, { type: "host.notice", level: "warning", text: localize("ui.queue.answer.unavailable") });
        }
        return;
      // These actions share one asynchronous conversation boundary and replay guard.
      case "workflow.close":
      case "workflow.restart":
      case "workflow.answer":
      case "workflow.decision":
        await this.workflow(panel, message);
        return;
    }
  }

  private async workflow(panel: Panel, message: Extract<DecisionRequest, { readonly type: `workflow.${string}` }>): Promise<void> {
    // Reaches the runtime only from a Human's click in this Main chat; no Agent output produces this message.
    if (!panel.state.agentId || (panel.state.role ?? "main") !== "main") return;
    const agentId = panel.state.agentId, conversationId = panel.state.conversationId;
    const revision = this.ports.historyRevision(panel), projectRoot = panel.state.projectRoot;
    const current = () => !panel.disposed && !panel.sessionTransition && panel.state.agentId === agentId &&
      panel.state.conversationId === conversationId && panel.state.projectRoot === projectRoot && revision === this.ports.historyRevision(panel);
    const key = JSON.stringify([this.ports.identity(panel), message]);
    if (this.workflowActionsPending.has(key)) return;
    this.workflowActionsPending.add(key);
    try {
      const connection = await this.ports.connect(panel);
      if (!current()) return;
      let snapshot: Record<string, unknown>;
      if (message.type === "workflow.close") {
        if (!connection.available || !connection.client.closeWorkflow) throw new Error("Workflow closure is unavailable in this runtime");
        snapshot = await connection.client.closeWorkflow(agentId, message.workAgentId, message.loopId);
      } else if (message.type === "workflow.restart") {
        // helper-ux HP L17: the plugin allows it only for a failed task (`canRestart`) and starts it once per failure.
        if (!connection.available || !connection.client.restartWorkflow) throw new Error("Task restart is unavailable in this runtime");
        snapshot = await connection.client.restartWorkflow(agentId, message.workAgentId, message.loopId);
      } else if (message.type === "workflow.answer") {
        if (!connection.available || !connection.client.answerWorkflow) throw new Error("Workflow answers are unavailable in this runtime");
        snapshot = await connection.client.answerWorkflow(agentId, message.workAgentId, message.loopId, message.decisionId, message.questionHash, message.answer);
      } else {
        if (!connection.available || !connection.client.decideRevisionLimit) throw new Error("Revision-limit decisions are unavailable in this runtime");
        snapshot = await connection.client.decideRevisionLimit(agentId, message.workAgentId, message.loopId, message.decision);
      }
      if (!current()) return;
      const agents = await this.ports.childSessions(connection.client, agentId);
      if (!current()) return;
      await this.ports.post(panel, { type: "agents.list", agents, workflows: [snapshot] });
    } catch (error) {
      if (!current()) return;
      await this.ports.post(panel, { type: "host.notice", level: "error", text: String(error) });
    } finally { this.workflowActionsPending.delete(key); }
  }
}
