// State mark (static/css/base/components/state-mark.css), single-uiux L (Orca pattern 2): one mark in the status icon box
// that tells a run's state by shape as well as tone, with the state's name as its tip: the spinner while it works or
// starts, a speech bubble with ? when it asks 사용자님, a circle with ! when it failed, a dot once it ended.
// The status bar draws its run state with the same shapes (chat/runs/status-bar.js).
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});
  const SVG = "http://www.w3.org/2000/svg";
  const SHAPES = {
    cancelling: [["path", "M5 5h6v6H5z"]],
    decision: [["path", "M2.25 3.25h11.5v7.5H6.5l-3 2.5v-2.5H2.25z"], ["path", "M6.6 5.6a1.4 1.4 0 1 1 1.9 1.3c-.35.15-.5.4-.5.8M8 9.1v.1"]],
    failed: [["circle", 8, 8, 6], ["path", "M8 4.75v3.75M8 10.85v.1"]]
  };
  const TONES = { working: "active", starting: "active", question: "attention", failed: "error", done: "success", stopped: "neutral" };

  /** An outlined 16-unit glyph from one of SHAPES. */
  function stateGlyph(shapes, className) {
    const icon = document.createElementNS(SVG, "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    if (className) icon.setAttribute("class", className);
    for (const [kind, ...values] of shapes || []) {
      const shape = document.createElementNS(SVG, kind);
      if (kind === "path") shape.setAttribute("d", values[0]);
      else { shape.setAttribute("cx", String(values[0])); shape.setAttribute("cy", String(values[1])); shape.setAttribute("r", String(values[2])); }
      icon.append(shape);
    }
    return icon;
  }

  /** options: { kind: working|starting|question|failed|done|stopped, label } — the label is the tip and the accessible name. */
  function stateMark(options) {
    const { kind, label } = options || {};
    const tone = TONES[kind] || "neutral";
    const mark = document.createElement("span");
    mark.className = "af-state-mark";
    mark.dataset.kind = kind || "stopped";
    mark.dataset.tone = tone;
    if (kind === "working" || kind === "starting") mark.append(components.spinner());
    else if (kind === "question") mark.append(stateGlyph(SHAPES.decision, "af-state-mark-glyph"));
    else if (kind === "failed") mark.append(stateGlyph(SHAPES.failed, "af-state-mark-glyph"));
    else mark.append(components.statusDot({ tone, pulse: false }));
    if (label) { mark.title = label; mark.setAttribute("role", "img"); mark.setAttribute("aria-label", label); }
    else mark.setAttribute("aria-hidden", "true");
    return mark;
  }

  // Run state (helper screens HT: H1, H8, H9): the one reading of a helper run's state that every helper screen shows —
  // the control center's work tree and flow graph, and the chat's helper column and task cards. The plugin judges a run
  // (`judgement` {active, ended, decisionOpen} on the `tasks` snapshot's runs and the agent snapshot's runs, the same
  // functions its commands use); this only names what that judgement looks like: the mark kind above, the flow status the
  // control center groups by, its tone and the label key. Without a judgement (an older snapshot, a chat record) the
  // run's recorded status is read with the same rules (rules/run-status.js `runState`). No DOM: the flow model and its
  // unit tests load this file as they load rules/run-status.js.
  //   runState({ status, judgement }) -> { kind, flow, tone, labelKey }
  //     kind      working | starting | question | failed | done | stopped | waiting | unknown (the last two draw the dot)
  //     flow      running | waiting | needs-human-decision | failed | completed | cancelled | unknown
  //     tone      the graph's tone: running | waiting | input | failed | completed | cancelled | unknown
  //     labelKey  localization key of the state's name
  const KINDS = Object.freeze({
    working: Object.freeze({ flow: "running", tone: "running", labelKey: "conductorFlow.status.running" }),
    starting: Object.freeze({ flow: "waiting", tone: "waiting", labelKey: "helper.starting" }),
    waiting: Object.freeze({ flow: "waiting", tone: "waiting", labelKey: "conductorFlow.status.waiting" }),
    question: Object.freeze({ flow: "needs-human-decision", tone: "input", labelKey: "conductorFlow.phase.input" }),
    failed: Object.freeze({ flow: "failed", tone: "failed", labelKey: "conductorFlow.status.failed" }),
    done: Object.freeze({ flow: "completed", tone: "completed", labelKey: "conductorFlow.status.completed" }),
    // Cancelled by someone, or a question nothing can answer any more (the loop that asked it ended).
    stopped: Object.freeze({ flow: "cancelled", tone: "cancelled", labelKey: "conductorFlow.status.cancelled" }),
    unknown: Object.freeze({ flow: "unknown", tone: "unknown", labelKey: "conductorFlow.status.unknown" })
  });
  // The recorded statuses of each reading live with the other status sets (rules/run-status.js `runState`).
  const rules = () => root.AgentFactoryRunStatus;

  function kindOfStatus(status) {
    const { runState: sets, helperStarting, failure } = rules();
    if (sets.question.includes(status)) return "question";
    if (helperStarting.includes(status)) return "starting";
    if (sets.working.includes(status)) return "working";
    if (sets.waiting.includes(status)) return "waiting";
    if (failure.includes(status)) return "failed";
    if (status === "completed") return "done";
    if (sets.stopped.includes(status)) return "stopped";
    return "unknown";
  }
  function judged(judgement) {
    return judgement && typeof judgement === "object" && ["active", "ended", "decisionOpen"].every(name => typeof judgement[name] === "boolean");
  }
  function kindOf(status, judgement) {
    if (!judged(judgement)) return kindOfStatus(status);
    if (judgement.decisionOpen) return "question";
    if (judgement.active) return rules().helperStarting.includes(status) ? "starting" : "working";
    if (judgement.ended) {
      const recorded = kindOfStatus(status);
      // An ended run that was asking: no live loop holds it, so nobody can answer; it is over, not waiting for 사용자님.
      return ["failed", "done", "stopped"].includes(recorded) ? recorded : "stopped";
    }
    // Neither at work, ended nor asking (a superseded question): it waits on its owner.
    const recorded = kindOfStatus(status);
    return recorded === "question" ? "waiting" : recorded;
  }
  /** input: { status, judgement } of one run (a plugin snapshot run, or a recorded status alone). */
  function runState(input) {
    const { status, judgement } = input || {};
    const kind = kindOf(status, judgement);
    // The question the ended loop left behind is named as such, not as a cancellation.
    const released = kind === "stopped" && rules().runState.question.includes(status);
    return { kind, ...KINDS[kind], ...(released ? { labelKey: "runState.released" } : {}) };
  }

  // Helper name (helper screens HT, live audit L5): the one name every helper screen gives a helper — the chat's helper
  // column and timeline, the control center's work tree and the logs (observed 2026-12-04: "탐색 …", "보조자 15 · 탐색",
  // "A01-15 · 탐색" and "보조자 · 개발" for one helper). A helper is named after the owner session that started it (A04-1,
  // S001-3; Human 2026-11-10, proposal "보조자 호출 표시"), "보조자 N" while the owner has no number and "보조자" while the
  // helper has none; its kind is its work profile's name. Each screen passes what its records hold: the number from the
  // host's helperNumbers (keyed by owner agent, then helper agent), the owner's session number and the run's profile.
  //   helperName({ number, ownerNumber, profile, role }, t) -> { name, kind, role, label }
  //     role   "verification" for a Verification run, else the work profile (explore, work, workLight, scribe, designer)
  //     label  name and kind together, "A04-1 · 탐색"
  function helperName(input, t) {
    const { number, ownerNumber, profile, role } = input || {};
    const name = !Number.isSafeInteger(number) ? t("helper.unnumbered") : ownerNumber ? ownerNumber + "-" + number : t("helper.numbered", number);
    const named = role === "verification" ? "verification" : profile || "work", key = "helper.kind." + named;
    const kind = t(key) === key ? "" : t(key);
    return { name, kind, role: named, label: [name, kind].filter(Boolean).join(" · ") };
  }

  components.helperName = helperName;
  components.stateShapes = SHAPES;
  components.runStateKinds = KINDS;
  components.runState = runState;
  components.stateGlyph = stateGlyph;
  components.stateMark = stateMark;
})(globalThis);
