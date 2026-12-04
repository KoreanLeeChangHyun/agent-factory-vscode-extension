// Help tip (static/css/base/components/help-tip.css): a small ? icon beside a control whose explanation opens on hover or
// keyboard focus and closes with Escape. It replaces help text under or beside controls (Human 2026-12-03, message
// d9579d68; docs/skills/rule-ui-design §3). The button names itself "Help" and is described by the bubble
// (aria-describedby), so a screen reader reads the explanation when the icon is focused.
// Template markup: <span class="af-help-tip"><button type="button" class="af-help-tip-button" aria-label="Help"
// data-i18n-aria-label="helpTip.label"></button><span class="af-help-tip-bubble" role="tooltip" data-i18n="…"></span></span>;
// the icon, the id link and the behaviour are added here, so templates and scripts draw the same tip.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});
  const SVG = "http://www.w3.org/2000/svg";
  const EDGE = 8, GAP = 4, CLOSE_DELAY = 150;
  let serial = 0;

  function defaultLabel() {
    const i18n = root.AgentFactoryI18n;
    return i18n?.format ? i18n.format("helpTip.label", root.document?.documentElement?.lang) : "Help";
  }

  function icon() {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("focusable", "false");
    const ring = document.createElementNS(SVG, "circle");
    ring.setAttribute("cx", "8"); ring.setAttribute("cy", "8"); ring.setAttribute("r", "6.3");
    const mark = document.createElementNS(SVG, "path");
    mark.setAttribute("d", "M6.2 6.3a1.85 1.85 0 0 1 3.6.55c0 1.2-1.8 1.5-1.8 2.65");
    const dot = document.createElementNS(SVG, "circle");
    dot.setAttribute("class", "af-help-tip-dot"); dot.setAttribute("cx", "8"); dot.setAttribute("cy", "11.4"); dot.setAttribute("r", ".8");
    svg.append(ring, mark, dot);
    return svg;
  }

  const supportsPopover = () => typeof root.HTMLElement === "function" && typeof root.HTMLElement.prototype.showPopover === "function";
  const partsOf = tip => ({ button: tip.querySelector(".af-help-tip-button"), bubble: tip.querySelector(".af-help-tip-bubble") });

  /** Adds the icon, the bubble id and its aria-describedby link to a tip drawn by a template or by helpTip. */
  function prepare(tip) {
    const { button, bubble } = partsOf(tip);
    if (!button || !bubble || tip.dataset.helpTipReady) return tip;
    tip.dataset.helpTipReady = "true";
    button.type = "button";
    if (!button.querySelector("svg")) button.append(icon());
    if (!button.getAttribute("aria-label")) button.setAttribute("aria-label", defaultLabel());
    if (!bubble.id) bubble.id = "af-help-tip-" + (++serial);
    bubble.setAttribute("role", "tooltip");
    button.setAttribute("aria-describedby", bubble.id);
    if (supportsPopover() && !bubble.hasAttribute("popover")) bubble.setAttribute("popover", "manual");
    return tip;
  }

  /** options: { label (accessible name, default "Help"), className, id (bubble id) } */
  function helpTip(text, options) {
    const settings = options || {};
    const tip = document.createElement("span");
    tip.className = "af-help-tip" + (settings.className ? " " + settings.className : "");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "af-help-tip-button";
    button.setAttribute("aria-label", settings.label || defaultLabel());
    const bubble = document.createElement("span");
    bubble.className = "af-help-tip-bubble";
    if (settings.id) bubble.id = settings.id;
    bubble.textContent = text ?? "";
    tip.append(button, bubble);
    return prepare(tip);
  }

  /** Changes the explanation in place; an empty text hides the whole tip. */
  function setHelpTip(tip, text) {
    const { bubble } = partsOf(tip);
    if (!bubble) return;
    bubble.textContent = text ?? "";
    tip.hidden = !bubble.textContent;
    if (tip.hidden) close(tip);
    else if (tip.dataset.open) place(tip);
  }

  // Places the bubble below the icon (above when there is no room), inside the viewport with an 8px margin.
  function place(tip) {
    const { button, bubble } = partsOf(tip);
    const view = { width: root.innerWidth || document.documentElement.clientWidth, height: root.innerHeight || document.documentElement.clientHeight };
    const anchor = button.getBoundingClientRect();
    bubble.style.left = "0px"; bubble.style.top = "0px";
    const size = bubble.getBoundingClientRect();
    const left = Math.min(Math.max(EDGE, anchor.left + anchor.width / 2 - size.width / 2), Math.max(EDGE, view.width - EDGE - size.width));
    const below = anchor.bottom + GAP, above = anchor.top - GAP - size.height;
    const top = below + size.height <= view.height - EDGE || above < EDGE ? Math.min(below, Math.max(EDGE, view.height - EDGE - size.height)) : above;
    bubble.style.left = Math.round(left) + "px"; bubble.style.top = Math.round(top) + "px";
    bubble.dataset.side = top < anchor.top ? "above" : "below";
  }

  function open(tip) {
    prepare(tip);
    const { bubble } = partsOf(tip);
    if (!bubble || tip.hidden || !bubble.textContent.trim() || tip.dataset.open) return;
    for (const other of document.querySelectorAll(".af-help-tip[data-open]")) if (other !== tip) close(other);
    tip.dataset.open = "true";
    if (bubble.hasAttribute("popover") && supportsPopover()) { if (!bubble.matches(":popover-open")) bubble.showPopover(); }
    else bubble.dataset.open = "true";
    place(tip);
  }

  function close(tip) {
    const { bubble } = partsOf(tip);
    delete tip.dataset.open; delete tip.dataset.pinned;
    if (!bubble) return;
    if (bubble.hasAttribute("popover") && supportsPopover()) { if (bubble.matches(":popover-open")) bubble.hidePopover(); }
    delete bubble.dataset.open;
  }

  const keyboardFocused = tip => {
    const button = tip.querySelector(".af-help-tip-button");
    try { return Boolean(button && button === button.ownerDocument.activeElement && button.matches(":focus-visible")); } catch { return false; }
  };
  const tipOf = target => target instanceof root.Element ? target.closest(".af-help-tip") : null;

  /** Prepares every tip under a container (templates call this once their text is localized). */
  function enhanceHelpTips(container) {
    for (const tip of (container || document).querySelectorAll(".af-help-tip")) prepare(tip);
  }

  function install(doc) {
    if (!doc || doc.afHelpTipInstalled) return;
    doc.afHelpTipInstalled = true;
    // Leaving waits briefly so the pointer can cross the gap onto the bubble and read it there.
    const timers = new WeakMap();
    const cancel = tip => { clearTimeout(timers.get(tip)); timers.delete(tip); };
    doc.addEventListener("pointerover", event => {
      const tip = tipOf(event.target);
      if (!tip) return;
      cancel(tip);
      if (!tip.contains(event.relatedTarget)) { delete tip.dataset.dismissed; open(tip); }
    });
    doc.addEventListener("pointerout", event => {
      const tip = tipOf(event.target);
      if (!tip || tip.contains(event.relatedTarget) || tip.dataset.pinned) return;
      if (keyboardFocused(tip) && !tip.dataset.dismissed) return;
      cancel(tip);
      timers.set(tip, setTimeout(() => { timers.delete(tip); if (!tip.dataset.pinned) close(tip); }, CLOSE_DELAY));
    });
    // Keyboard focus opens and holds a tip; focus a menu or dialog moves there by pointer or on opening does not.
    doc.addEventListener("focusin", event => {
      const tip = tipOf(event.target);
      if (tip && event.target.classList.contains("af-help-tip-button") && keyboardFocused(tip)) { delete tip.dataset.dismissed; open(tip); }
    });
    doc.addEventListener("focusout", event => {
      const tip = tipOf(event.target);
      if (tip && !tip.contains(event.relatedTarget) && !tip.matches(":hover")) close(tip);
    });
    // A click pins the tip open for touch and pointer users; a second click or Escape closes it.
    doc.addEventListener("click", event => {
      const tip = tipOf(event.target);
      for (const other of doc.querySelectorAll(".af-help-tip[data-pinned]")) if (other !== tip) close(other);
      if (!tip || !event.target.closest(".af-help-tip-button")) return;
      event.preventDefault();
      if (tip.dataset.pinned) { close(tip); tip.dataset.dismissed = "true"; return; }
      open(tip); tip.dataset.pinned = "true";
    });
    // Escape closes an open tip before any menu or dialog around it reacts.
    doc.defaultView?.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      const shown = Array.from(doc.querySelectorAll(".af-help-tip[data-open]"));
      if (!shown.length) return;
      for (const tip of shown) { close(tip); tip.dataset.dismissed = "true"; }
      event.preventDefault(); event.stopImmediatePropagation();
    }, true);
    const reposition = () => { for (const tip of doc.querySelectorAll(".af-help-tip[data-open]")) place(tip); };
    doc.defaultView?.addEventListener("resize", reposition);
    doc.addEventListener("scroll", () => { for (const tip of doc.querySelectorAll(".af-help-tip[data-open]")) close(tip); }, true);
    const ready = () => enhanceHelpTips(doc);
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", ready, { once: true });
    else ready();
  }

  components.helpTip = helpTip;
  components.setHelpTip = setHelpTip;
  components.enhanceHelpTips = enhanceHelpTips;
  if (root.document?.addEventListener) install(root.document);
})(globalThis);
