// Status dot component (static/css/base/components/status-dot.css), refactoring unit E12.
// statusDot({ status, tone, pulse, label }) draws one small round mark in a run status tone; statusTone(status) maps a run
// status to that tone through the one vocabulary (static/js/rules/run-status.js), so screens never list statuses again.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  /** neutral, active, success, attention or error for a run, loop or activity status. */
  function statusTone(status) {
    const vocabulary = root.AgentFactoryRunStatus;
    if (!status) return "neutral";
    if (status === "needs-human-decision" || status === "decision") return "attention";
    if (status === "error" || vocabulary?.failure.includes(status)) return "error";
    if (status === "completed") return "success";
    if (vocabulary?.stopped.includes(status)) return "neutral";
    // Accepted and not stopped: the runtime is working on it (accepted, queued, starting, running, cancelling).
    if (vocabulary?.taskAccepted.includes(status) || status === "active" || status === "started") return "active";
    return "neutral";
  }

  function statusDot(options) {
    const { status, label } = options || {};
    const tone = (options && options.tone) || statusTone(status);
    const pulse = options && options.pulse !== undefined ? Boolean(options.pulse) : tone === "active";
    const dot = document.createElement("span");
    dot.className = "af-status-dot";
    dot.dataset.tone = tone;
    if (status) dot.dataset.status = status;
    if (pulse) dot.dataset.pulse = "true";
    if (label) { dot.setAttribute("role", "img"); dot.setAttribute("aria-label", label); }
    else dot.setAttribute("aria-hidden", "true");
    return dot;
  }

  components.statusTone = statusTone;
  components.statusDot = statusDot;
})(globalThis);
