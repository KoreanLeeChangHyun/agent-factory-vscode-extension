globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The run progress line above the composer: its phase, elapsed time and settled feedback, and the stop request
// (split from chat.js at unit 30).
globalThis.AgentFactoryChat.progressLine = function (host) {
  "use strict";

  const {
    conducting, localizedText, runElapsed, runStatusLabel, statusBar, t, vscode
  } = host;

  // Outcomes that need no action stay briefly after a run, then the status line clears; failures and decisions remain.
  const SETTLED_FEEDBACK = globalThis.AgentFactoryRunStatus.chatFeedback.settled;
  const SETTLED_FEEDBACK_MS = 4000;
  let settledFeedbackTimer;
  // A run's outcome is newer than an input notice shown before it (an empty send, a busy resend): the floating status row
  // shows one of them (composer.css hides the run line while a notice shows), so the earlier notice gives way to it.
  const RUN_OUTCOMES = [...globalThis.AgentFactoryRunStatus.terminal, "ended"];
  let shownPhase;
  function cancelRun(retry = false) {
    if (!host.state.running || (host.state.cancellationRequested && !retry)) {
      return;
    }
    host.state.cancellationRequested = true;
    vscode.postMessage({ type: "run.cancel" });
    renderRunStatus();
    host.chatStatusBar.renderStatusBar();
  }




  function renderRunStatus() {
    // The status bar's status item tells the same run state as this line (single-chat package C).
    host.chatStatusBar.renderStatusBar();
    // The conversation surface belongs to Router and Output. Managed sessions have their own control-center views.
    const orchestrating = conducting();
    document.getElementById("agent-progress").dataset.glyph = orchestrating ? "conductor" : "single";
    if (host.chatPipelineStatus.render(orchestrating)) {
      document.querySelector(".composer").classList.remove("is-progressing");
      stopElapsedTimer();
      return;
    }
    const pending = host.state.pendingRequests || [];
    const phase = !host.state.running && pending.length
      ? pending.some(item => item.rejected) ? pending.some(item => item.rejected && !item.retryable) ? "rejected" : "sendFailed"
        : pending.some(item => !item.hostAcknowledged) ? "sending" : "queued"
      : host.state.chatFeedback;
    scheduleSettledFeedback(phase);
    if (phase !== shownPhase && RUN_OUTCOMES.includes(phase)) document.getElementById("input-feedback").hidden = true;
    shownPhase = phase;
    // A run waiting for the user's answer shows no progress line: the answer itself asks (Human 2026-11-13, "이런 상태는 없애자").
    document.getElementById("agent-progress").hidden = (!host.state.running && !phase) || phase === "decision" || Boolean(host.state.pendingDecisionRunId);
    document.getElementById("agent-progress").dataset.feedback = phase || "";
    // The elapsed time shows once: the status bar's elapsed item, when chosen, already counts it.
    runElapsed.hidden = !host.state.running || phase === "checking" || Boolean(statusBar.querySelector('[data-item-id="elapsed"]'));
    const progressing = host.state.running && host.state.runExecutionStatus === "running" &&
      (!phase || ["awaiting", "waiting", "streaming", "response"].includes(phase)) && !host.state.pendingDecisionRunId && !host.state.cancellationRequested;
    document.querySelector(".composer").classList.toggle("is-progressing", progressing);
    document.getElementById("agent-progress").classList.toggle("is-progressing", progressing);
    // Single execution spins only after the run is observed running; waiting breathes in place.
    document.getElementById("agent-progress").dataset.flow = host.state.pendingDecisionRunId || phase === "decision" ? "decision"
      : progressing ? "single"
        : (host.state.running && !host.state.cancellationRequested) || ["sending", "queued", "checking", "awaiting", "waiting"].includes(phase) ? "hold"
          : "settled";
    if (!host.state.running || phase === "checking") {
      stopElapsedTimer();
      runStatusLabel.textContent = t("ui.task.workflow");
      runStatusLabel.title = t("ui.task.workflow");
      if (phase) runStatusLabel.textContent = runStatusLabel.title = t("feedback." + phase);
      runElapsed.textContent = t("duration.seconds", 0);
      return;
    }
    if (!host.state.runStartedAt) {
      host.state.runStartedAt = Date.now();
    }
    const elapsed = Math.max(0, Date.now() - host.state.runStartedAt);
    runStatusLabel.textContent = host.state.cancellationRequested ? t("ui.cancellation.requested") : localizedText(host.state.runProgress, host.state.runProgressLocalization) || t("ui.working");
    // A stop request is not a confirmed end, and finished effects are not undone; the title says so.
    runStatusLabel.title = host.state.cancellationRequested ? t("ui.cancellation.requested") + " — " + t("ui.cancellation.requested.note") : localizedText(host.state.runProgress, host.state.runProgressLocalization) || t("ui.working");
    if (phase && (!host.state.cancellationRequested || globalThis.AgentFactoryRunStatus.terminal.includes(phase))) {
      const label = t("feedback." + phase);
      runStatusLabel.textContent = label;
      runStatusLabel.title = label + " · " + (localizedText(host.state.runProgress, host.state.runProgressLocalization) || t("ui.working"));
    }
    // With messages waiting, the line names why they wait; the queued count sits at the end of the same line.
    if (pending.some(item => !item.rejected) && !host.state.cancellationRequested && !host.state.pendingDecisionRunId &&
      (!phase || ["awaiting", "waiting", "streaming", "response"].includes(phase))) {
      runStatusLabel.title = t("feedback.queueBehind") + " · " + runStatusLabel.title;
      runStatusLabel.textContent = t("feedback.queueBehind");
    }
    runElapsed.textContent = formatElapsed(elapsed);
    host.chatStatusBar.tickElapsed();
    host.chatStatusBar.refreshStatusPreview();
    if (!host.elapsedTimerId && !document.hidden) {
      host.elapsedTimerId = window.setInterval(renderRunStatus, 1000);
    }
  }

  function scheduleSettledFeedback(phase) {
    const settled = !host.state.running && SETTLED_FEEDBACK.includes(phase);
    if (!settled || settledFeedbackTimer?.phase !== phase) {
      clearTimeout(settledFeedbackTimer?.id);
      settledFeedbackTimer = undefined;
    }
    if (!settled || settledFeedbackTimer) return;
    settledFeedbackTimer = { phase, id: setTimeout(function () {
      settledFeedbackTimer = undefined;
      if (!host.state.running && host.state.chatFeedback === phase) {
        host.state.chatFeedback = undefined;
        renderRunStatus();
      }
    }, SETTLED_FEEDBACK_MS) };
  }

  function stopElapsedTimer() {
    if (host.elapsedTimerId) {
      window.clearInterval(host.elapsedTimerId);
      host.elapsedTimerId = undefined;
    }
  }

  function formatElapsed(milliseconds) {
    const totalSeconds = Math.floor(milliseconds / 1000);
    const seconds = totalSeconds % 60;
    const totalMinutes = Math.floor(totalSeconds / 60);
    if (totalMinutes === 0) {
      return t("duration.seconds", seconds);
    }
    const minutes = totalMinutes % 60;
    const hours = Math.floor(totalMinutes / 60);
    return hours ? t("duration.hours", hours, minutes, seconds) : t("duration.minutes", minutes, seconds);
  }


  return { cancelRun, formatElapsed, renderRunStatus };
};
