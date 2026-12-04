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

  components.stateShapes = SHAPES;
  components.stateGlyph = stateGlyph;
  components.stateMark = stateMark;
})(globalThis);
