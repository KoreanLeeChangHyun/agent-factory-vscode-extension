// Badge (static/css/base/components/badge.css), refactoring unit E12: a short count, state or mark beside a title.
// Chip (single-uiux L, the helper strip): a pressable rounded item with a mark and a one-line label.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  /** options: { tone: neutral|active|success|attention|error, title, className } */
  function badge(text, options) {
    const settings = options || {};
    const node = document.createElement("span");
    node.className = "af-badge" + (settings.className ? " " + settings.className : "");
    if (settings.tone) node.dataset.tone = settings.tone;
    if (settings.title) node.title = settings.title;
    node.textContent = text ?? "";
    return node;
  }


  /** options: { mark, label, tip, count, onPress(button) } — count keeps the chip's whole width. */
  function chip(options) {
    const settings = options || {};
    const button = document.createElement("button");
    button.type = "button";
    button.className = "af-chip";
    if (settings.count) button.dataset.count = "true";
    const label = document.createElement("span");
    label.className = "af-chip-label";
    label.textContent = settings.label ?? "";
    if (settings.mark) button.append(settings.mark);
    button.append(label);
    if (settings.tip) button.title = settings.tip;
    if (settings.onPress) button.addEventListener("click", () => settings.onPress(button));
    return button;
  }

  components.badge = badge;
  components.chip = chip;
})(globalThis);
