/**
 * Decision shapes several features share (refactoring unit E2): the protocol's `decision.pending` carries the approval
 * description, the runtime client returns the plugin's verdict and the decisions module applies both.
 */

/**
 * Describes what the one-click approval button approves, using only text from the pending response. Proposals that
 * show irreversible operations are not approvable by one click: the Human must name the operation in a direct reply.
 */
export interface DecisionApproval {
  /** The response's last decision-request sentence, quoted verbatim (whitespace collapsed). */
  readonly request?: string;
  /** Irreversible operations shown in the response, quoted verbatim. */
  readonly irreversible: readonly string[];
}

/**
 * The plugin's verdict on an agent's open decision (agent screen snapshot `openDecision`, plugin runs/actions.py): the
 * run whose decision the agent's next message answers (`actions.canAnswer` allowed `via: send`), and whether one click
 * may approve it (`actions.canApprove`).
 */
export interface DecisionVerdict {
  readonly runId: string;
  readonly canApprove?: boolean;
}
