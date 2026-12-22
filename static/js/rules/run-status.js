/*
 * Run and loop status vocabulary: the one place where sets of run statuses are listed (refactoring unit E0,
 * docs/skills/design-workspace-architecture). The host requires it through src/common/run-status.ts; webview pages
 * load it before their feature scripts and read globalThis.AgentFactoryRunStatus. Sets are frozen arrays: membership
 * is `.includes(status)`; ordered lists keep their order because callers pick the first match or draw in that order.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AgentFactoryRunStatus = api;
})(globalThis, function () {
  "use strict";
  const freeze = value => {
    if (value && typeof value === "object") for (const item of Object.values(value)) freeze(item);
    return Object.freeze(value);
  };
  return freeze({
    // Statuses the plugin runtime writes for a run or a loop task.
    /** Finished for good. */
    terminal: ["completed", "failed", "cancelled"],
    /** No longer running for the client: finished, or stopped to wait for 사용자님's decision. */
    settled: ["completed", "failed", "cancelled", "needs-human-decision"],
    /** Settled, or stopped by a runtime error. */
    stopped: ["completed", "failed", "cancelled", "needs-human-decision", "runtime-error"],
    /** Finished, or stopped by a runtime error (a loop engine). */
    terminalOrError: ["completed", "failed", "cancelled", "runtime-error"],
    /** A loop task that will not run again. */
    taskTerminal: ["completed", "failed", "cancelled", "skipped"],
    /** A request ledger entry that is no longer open. */
    requestClosed: ["completed", "failed", "cancelled", "skipped", "needs-human-decision"],
    /** A run whose report reaches its requester (a cancelled run reports nothing). */
    delivered: ["completed", "failed", "needs-human-decision"],
    /** A recorded delivery state that is final for a workflow report. */
    deliveryFinal: ["completed", "blocked", "failed"],
    /** Ended without a result. */
    unsuccessful: ["failed", "cancelled"],
    /** A loop or entry that is over without a failure. */
    closed: ["completed", "cancelled"],
    /** A helper that is over and shows its result. */
    helperDone: ["completed", "cancelled", "skipped"],
    /** A helper's run the runtime accepted and has not started yet (shown as starting in the helper dock). */
    helperStarting: ["accepted", "queued", "starting"],
    /** Failure statuses of a run. */
    failure: ["failed", "runtime-error"],
    /** Failure statuses as run log records spell them. */
    logFailure: ["failed", "error", "runtime-error"],
    /** An agent that waits for 사용자님. */
    attention: ["needs-human-decision", "failed"],
    /** Statuses that show the runtime accepted a managed request. */
    requestAccepted: ["accepted", "queued", "starting", "running", "active", "completed", "failed", "cancelled", "needs-human-decision"],
    /** Statuses of a task agent whose run the runtime accepted. */
    taskAccepted: ["accepted", "queued", "starting", "running", "cancelling", "needs-human-decision", "completed", "failed", "cancelled"],
    /** A route whose query will not start by itself. */
    routeStopped: ["failed", "cancelled", "unknown"],

    // Activity events (tool and step progress).
    eventPhases: ["started", "completed", "failed"],
    eventEnded: ["completed", "failed"],

    // Chat status line (chat.js): feedback names that reuse run statuses.
    chatFeedback: {
      /** Outcomes that need no action; they clear after a short time. */
      settled: ["completed", "ended", "cancelled", "ready", "restored", "removed", "removeLate"],
      /** Shown after a run; a newly observed running status replaces them. */
      afterRun: ["checking", "decision", "ready", "ended", "completed", "failed", "cancelled"],
      /** Kept when the run stops; any other feedback becomes "ended". */
      kept: ["completed", "failed", "cancelled", "decision"],
      /** Waiting for the run's first sign; an answer, commentary or activity of the run ends them. */
      beforeOutput: ["awaiting", "waiting"]
    },

    // Chat status bar (chat/runs/status-bar.js): what its status item says. The run, helper and decision facts are the
    // host's, read from the plugin's screen snapshots; these only name what the item shows.
    chatStatus: {
      /** States of the status item: the first that holds is shown. */
      // helperQuestion/helperFailed: an owner's helpers wait for an answer or failed; ended: a helper window's run is over
      // (helper screens L7).
      order: ["cancelling", "decision", "running", "failed", "offline", "helperQuestion", "helperFailed", "helpers", "ended", "idle"],
      /** States that ask for 사용자님's attention or an action. */
      attention: ["decision", "failed", "offline", "helperQuestion", "helperFailed"],
      /** States of work in progress. */
      working: ["running", "helpers"]
    },

    // Helper board (control/helpers/board.js).
    helperBoard: {
      /** Run statuses shown under another board state. */
      aliases: { "needs-human-decision": "decision", "runtime-error": "failed", queued: "waiting", pending: "waiting" },
      /** Run statuses shown as themselves. */
      shown: ["running", "completed", "failed", "cancelled", "blocked"],
      /** Filter states with their own filter label. */
      ownFilterLabel: ["verifying", "completed", "cancelled", "unknown", "decision"],
      /** Filter states in display order. */
      filters: ["running", "verifying", "waiting", "blocked", "decision", "completed", "failed", "cancelled", "unknown"],
      /** Board columns and the task states each holds; blocked and decision share a column. */
      columns: [["waiting", ["waiting"]], ["running", ["running"]], ["verifying", ["verifying"]], ["decision", ["decision", "blocked"]],
        ["completed", ["completed"]], ["ended", ["failed", "cancelled"]], ["unknown", ["unknown"]]],
      /** Recorded run states with their own label. */
      recordedLabels: ["running", "failed", "cancelled", "unknown"]
    },

    // One reading of a helper run for every helper screen (shared/components/state-mark.js runState; helper screens H1/H8).
    runState: {
      /** A run at work. */
      working: ["running", "planning", "streaming", "cancelling", "cancel-requested", "awaiting-synthesis", "verifying", "active"],
      /** A run that waits on something other than 사용자님. */
      waiting: ["waiting", "pending", "ready", "dispatched", "held", "blocked", "awaiting-answer", "queued-for-instance", "delegated", "awaiting-workers"],
      /** A run that asks 사용자님. */
      question: ["needs-human-decision", "awaiting-approval"],
      /** Ended without a result and without a failure. */
      stopped: ["cancelled", "skipped"]
    },

    /** Task states a task flow block may record. */
    taskFlow: ["pending", "running", "verifying", "completed", "failed", "blocked", "cancelled"],

    // Owner flow (control/flow/model.js, control/flow/graph.js).
    flow: {
      /** Statuses a flow node shows as themselves. */
      shown: ["running", "waiting", "failed", "completed", "cancelled"],
      /** Statuses kept as they are when normalizing. */
      kept: ["idle", "completed", "failed", "cancelled", "skipped"],
      /** Aggregate of several statuses: the first present wins. */
      aggregate: ["running", "needs-human-decision", "waiting-worker", "waiting", "unknown", "failed", "cancelled", "completed", "skipped", "idle"],
      /** Request ledger stages and the flow status each shows. */
      stages: { "not-started": "not-started", interviewing: "interviewing", planning: "planning", running: "running",
        "needs-human-decision": "needs-human-decision", "waiting-internal": "waiting-worker", failed: "failed", cancelled: "cancelled",
        "result-check": "result-check", completed: "completed", unconfirmed: "unknown" },
      /** Request priority: the first present wins. */
      priority: ["running", "needs-human-decision", "waiting-worker", "not-started", "interviewing", "planning", "waiting", "unknown",
        "failed", "result-check", "cancelled", "completed", "skipped", "idle"],
      /** Routing statuses shown as themselves. */
      routing: ["running", "waiting", "failed", "cancelled"],
      /** A worker group's status: the first present wins. */
      workerGroup: ["needs-human-decision", "running", "waiting", "failed"],
      /** Unassigned message groups in display order. */
      unassigned: ["running", "waiting", "failed", "cancelled", "unknown"],
      /** Filter buttons in display order. */
      filters: ["all", "running", "waiting", "failed", "completed", "cancelled", "unknown"],
      /** Tracked stages whose detail text is shown. */
      detailStages: ["failed", "needs-human-decision", "interviewing", "planning"],
      /** Statuses whose state is shown even when the item has performers. */
      stateShown: ["failed", "cancelled", "needs-human-decision"]
    }
  });
});
