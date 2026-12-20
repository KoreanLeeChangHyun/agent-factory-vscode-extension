/**
 * Following one run until it ends (refactoring unit E3, moved from the session controller's `pollUntilTerminal`).
 *
 * The display reads the run's `events` screen snapshot after its last shown event (`updates`, quickly while text streams)
 * and the run's status from the agent snapshot every 750 ms (`status`); neither starts a process for a shown run. When
 * the status has ended, the run's answer (`result`) is presented once. The session controller keeps what belongs to the
 * session: whether the Human stopped it, the queue and the decision that follow (E11, decisions).
 */
import { localize, describeLocalizedMessage, joinLocalizedMessages, type LocalizedMessage } from "../../common/localization";
import { runStatus } from "../../common/run-status";
import type { RunFollowHost, RunOutput, RunResultView } from "./ports";

/** Follows the run's display until it ends and presents its answer. */
export async function followRun(host: RunFollowHost, agentId: string, runId: string): Promise<void> {
  const { runtime, events, output, options } = host;
  // Reattached runs have authoritative identities even when their request text is not cached.
  output.start(agentId, runId);
  // Observation duration is not an execution deadline. Long-running work remains attached.
  const maxPolls = options.maxPolls ?? Number.POSITIVE_INFINITY;
  const interval = options.pollIntervalMs ?? 250;
  // While text is streaming, poll faster so previews track the runtime's ~80 ms flushes.
  const streamingInterval = options.pollIntervalMs ?? 60;
  // The status is read on a time budget, not per poll.
  const statusIntervalMs = options.pollIntervalMs === undefined ? 750 : 0;
  let lastStatusAt = Number.NEGATIVE_INFINITY;
  // Reconnection continues the same event stream, so already displayed deltas are not appended again.
  const observationKey = JSON.stringify([agentId, runId]);
  let observation = host.observations.get(observationKey);
  if (!observation) {
    observation = { cursor: 0, openActivities: new Map() };
    host.observations.set(observationKey, observation);
  }
  let { cursor, lastCommentary } = observation;
  // Activities whose completion event never arrives (e.g. a cancelled compaction) must not keep spinning.
  const openActivities = observation.openActivities;
  for (let poll = 0; poll < maxPolls; poll += 1) {
    if (host.disposed()) return;
    const updates = await runtime.updates(agentId, runId, cursor);
    if (host.disposed()) return;
    cursor = updates.cursor;
    let streaming = false;
    let pendingDelta: { runId: string; stream: "commentary" | "final"; id: string; text: string } | undefined;
    const flushDelta = () => {
      if (pendingDelta && !host.cancelled()) {
        if (events.onOutput) output.delta(runId, pendingDelta.id, pendingDelta.text, pendingDelta.stream);
        else events.onAssistantDelta?.(pendingDelta);
      }
      pendingDelta = undefined;
    };
    for (const update of updates.updates) {
      // Continue observing termination and diagnostics, but freeze the cancelled turn's output.
      if (host.cancelled() && (update.kind === "delta" || update.kind === "commentary"
        || update.kind === "interviewQuestion" || update.kind === "status"
        || (update.kind === "activity" && update.phase === "started"))) continue;
      if (update.kind === "delta") {
        streaming = true;
        // Merge consecutive fragments of one block into a single webview message.
        if (pendingDelta && pendingDelta.stream === update.stream && pendingDelta.id === update.id) pendingDelta.text += update.text;
        else {
          flushDelta();
          pendingDelta = { runId, stream: update.stream, id: update.id, text: update.text };
        }
        continue;
      }
      flushDelta();
      if (update.kind === "generatedImage") {
        output.image(runId, update.image);
      } else if (update.kind === "interviewQuestion") {
        events.onInterviewQuestion?.(update.question, runId);
      } else if (update.kind === "permission") {
        events.onPermission?.(update.event, runId);
      } else if (update.kind === "todos") {
        events.onTodos?.({ items: update.items, completed: update.completed, total: update.total }, runId);
      } else if (update.kind === "commentary") {
        if (update.text.trim() && update.text !== lastCommentary) {
          if (events.onOutput) output.progress(runId, update.text);
          else events.onAssistantText(update.text, "commentary", runId);
          lastCommentary = update.text;
        }
      } else if (update.kind === "status") {
        events.onProgress(update.text);
      } else if (update.kind === "goal") {
        events.onGoal?.(update.goal, update.error);
      } else if (update.kind === "contextObservation") {
        events.onContextObservation?.(update.observation, runId);
        if (options.handoffExperiment && host.agentId && runtime.handoff) {
          try {
            const handoff = await runtime.handoff(host.agentId, "status");
            if (handoff.state?.preparation) events.onHandoffPreparation?.(handoff);
          } catch (error) {
            // Standby preparation failure does not interrupt A's live response.
            events.onHandoffError?.(error);
          }
        }
      } else if (update.kind === "usage") {
        events.onUsage(update.usedTokens, update.contextWindowTokens, update.weeklyUsedPercent, update.fiveHourUsedPercent,
          update.weeklyResetsAt, update.fiveHourResetsAt);
      } else if (update.kind === "accountLimits") {
        events.onAccountLimits?.(update.limits);
      } else {
        lastCommentary = undefined;
        const { kind: _update, activityKind, ...fields } = update;
        const activity = { ...fields, ...(activityKind ? { kind: activityKind } : {}), id: `${runId}:${update.id}` };
        if (activity.phase === "started") openActivities.set(activity.id, activity);
        else openActivities.delete(activity.id);
        events.onActivity(activity);
        // The work tab names the owner's current activity like the chat's activity rows, so it needs the kind and target too.
        if (events.onOutput) output.activity(runId, { id: activity.id, phase: activity.phase, text: activity.title || activity.text,
          ...(typeof activity.category === "string" ? { category: activity.category } : {}),
          ...(activity.title ? { title: activity.title, raw: activity.text } : {}), ...(typeof activity.kind === "string" ? { kind: activity.kind } : {}),
          ...(typeof activity.target === "string" ? { target: activity.target } : {}), ...(typeof activity.scope === "string" ? { scope: activity.scope } : {}),
          ...(Number.isSafeInteger(activity.lineStart) ? { lineStart: activity.lineStart } : {}), ...(Number.isSafeInteger(activity.lineEnd) ? { lineEnd: activity.lineEnd } : {}) });
      }
    }
    flushDelta();
    observation.cursor = cursor;
    observation.lastCommentary = lastCommentary;
    if (Date.now() - lastStatusAt >= statusIntervalMs) {
      lastStatusAt = Date.now();
      const status = await runtime.status(agentId, runId);
      if (host.disposed()) return;
      events.onStatusObserved?.(status.status);
      // Whether the run ended is the plugin's judgement when its snapshot shows the run; the vocabulary reads a CLI status.
      const ended = status.ended ?? runStatus.settled.includes(status.status);
      if (!ended) output.observed(runId);
      if (ended) {
        const result = await runtime.result(agentId, runId);
        if (host.disposed()) return;
        await presentEnded(host, agentId, runId, status, result, openActivities);
        host.observations.delete(observationKey);
        return;
      }
    }
    await delay(streaming ? streamingInterval : interval);
  }
  throw new Error(localize("ui.timed.out.checking.agent.factory.run.status.check.the.run.in.the.runtime.records"));
}

/** Presents a followed run's end: its images, report, answer or failure, and the decision it ended with. */
async function presentEnded(host: RunFollowHost, agentId: string, runId: string, status: { readonly taskMode?: RunResultView["taskMode"];
  readonly error?: RunResultView["error"]; readonly goalError?: string }, result: RunResultView,
openActivities: ReadonlyMap<string, Parameters<RunFollowHost["events"]["onActivity"]>[0]>): Promise<void> {
  const { events, output } = host;
  for (const image of result.images ?? []) output.image(runId, image);
  if (result.outcome) output.outcome(runId, result.outcome);
  host.noteTopic(agentId, result.text, runId);
  // A refused stop cannot suppress an already completed answer. A cancelled run still follows the existing cancellation policy.
  if (host.takeTerminalRefusal(agentId, runId) && result.status === "completed") host.clearCancellation();
  if (result.status === "cancelled" || result.status === "failed") {
    const compactionTitle = localize("ui.context.compaction");
    for (const activity of openActivities.values()) {
      events.onActivity({ ...activity, phase: "failed",
        text: activity.title === compactionTitle ? localize("ui.context.compaction.interrupted") : activity.text });
    }
  }
  const diagnostic = result.error ?? status.error;
  const goalError = result.goalError ?? status.goalError;
  if (goalError) events.onGoal?.(null, goalError);
  const summary = terminalSummary(result.status);
  let presented = false;
  const present = (text: string, localization?: LocalizedMessage) => {
    presented = true;
    if (events.onOutput) output.finish(runId, result.status, text, localization);
    else events.onAssistantText(text, "final", runId, localization);
  };
  events.onProgress(summary);
  if ((result.status !== "completed" && result.status !== "needs-human-decision") || diagnostic || goalError) {
    const noticeLevel = result.status === "cancelled" && !diagnostic && !goalError ? "cancelled" : "error";
    events.onError(joinLocalizedMessages([summary, diagnostic ? `${diagnostic.code}: ${diagnostic.message}` : "", diagnostic?.code === "execution_preflight_failed" ? localize("ui.execution.environment.check.failed.after.the.run.finishes.select.the.required.permissions.and.retry.with.your.next.message") : "", goalError ?? ""]), noticeLevel);
    if (result.status === "cancelled") {
      // The terminal notice already carries the cancellation summary.
      const partialResult = result.text.trim();
      if (!host.cancelled() && partialResult && partialResult !== summary) {
        const text = localize("ui.preserved.partial.result.completion.unconfirmed.0", partialResult);
        present(text, describeLocalizedMessage(text));
      }
    } else {
      const text = !host.cancelled() && result.text.trim() ? localize("ui.0.preserved.partial.result.completion.unconfirmed.1", describeLocalizedMessage(summary) ?? summary, result.text.trim()) : summary;
      present(text, describeLocalizedMessage(text));
    }
  } else if (!host.cancelled()) {
    present(result.text.trim() || summary, result.text.trim() ? undefined : describeLocalizedMessage(summary));
  }
  if (!presented) output.finish(runId, result.status, summary, describeLocalizedMessage(summary));
  if (result.status === "completed" && !host.cancelled() && result.text.trim()) host.remember(result.text);
  if (!host.cancelled() && result.status === "needs-human-decision" && result.text.trim() && !diagnostic && !goalError) {
    // The plugin judges whether the decision is open and approvable (unit E2, modules/decisions).
    await host.decisionEnded({ agentId, runId, text: result.text, taskMode: status.taskMode });
  }
}

/** A run of this chat that ended while no screen followed it (found again on reconnection): shown as it ended. */
export function presentEndedRun(output: Pick<RunOutput, "start" | "image" | "outcome" | "finish">, agentId: string, runId: string, result: RunResultView): void {
  output.start(agentId, runId);
  for (const image of result.images ?? []) output.image(runId, image);
  if (result.outcome) output.outcome(runId, result.outcome);
  output.finish(runId, result.status, result.text);
}

export function terminalSummary(status: string): string {
  if (status === "cancelled") return localize("ui.the.run.was.cancelled");
  if (status === "needs-human-decision") return localize("ui.your.decision.is.required.to.continue.the.run");
  if (status === "failed") return localize("ui.the.agent.factory.run.failed");
  return localize("ui.the.agent.factory.run.completed");
}

function delay(milliseconds: number): Promise<void> {
  return new Promise(resolvePromise => setTimeout(resolvePromise, milliseconds));
}
