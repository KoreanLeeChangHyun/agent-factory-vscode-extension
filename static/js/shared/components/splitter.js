// Splitter (static/css/base/components/splitter.css), single-uiux L: the handle on a column's edge that 사용자님 drag to
// set the column's width; arrow keys move it by a step and Home/End go to the narrowest and widest. The caller keeps and
// saves the width.
(function (root) {
  "use strict";
  const components = root.AgentFactoryComponents || (root.AgentFactoryComponents = {});

  /**
   * options: { label, width(): current width, min, max(): widest now, step, edge: "start"|"end", onChange(width, done) }.
   * edge "start" is a handle on the column's left edge (a column on the right grows as the handle moves left).
   */
  function splitter(options) {
    const settings = { min: 200, step: 16, edge: "start", ...options };
    const handle = document.createElement("div");
    handle.className = "af-splitter";
    handle.dataset.edge = settings.edge;
    handle.tabIndex = 0;
    handle.setAttribute("role", "separator");
    handle.setAttribute("aria-orientation", "vertical");
    if (settings.label) { handle.setAttribute("aria-label", settings.label); handle.title = settings.label; }
    const widest = () => Math.max(settings.min, Math.floor(settings.max ? settings.max() : Infinity));
    const clamp = value => Math.round(Math.min(widest(), Math.max(settings.min, value)));
    const sign = settings.edge === "start" ? -1 : 1;
    function describe(width) {
      handle.setAttribute("aria-valuemin", String(settings.min));
      handle.setAttribute("aria-valuemax", String(widest()));
      handle.setAttribute("aria-valuenow", String(width));
    }
    function set(width, done) { const value = clamp(width); describe(value); settings.onChange?.(value, done); }
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX, startWidth = settings.width();
      handle.setPointerCapture?.(event.pointerId);
      handle.dataset.dragging = "true";
      const move = moved => set(startWidth + sign * (moved.clientX - startX), false);
      const end = ended => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
        delete handle.dataset.dragging;
        set(startWidth + sign * (ended.clientX - startX), true);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
    handle.addEventListener("keydown", event => {
      const width = settings.width();
      const next = event.key === "ArrowLeft" ? width - sign * settings.step : event.key === "ArrowRight" ? width + sign * settings.step
        : event.key === "Home" ? settings.min : event.key === "End" ? widest() : undefined;
      if (next === undefined) return;
      event.preventDefault();
      set(next, true);
    });
    handle.refresh = () => describe(clamp(settings.width()));
    return handle;
  }

  components.splitter = splitter;
})(globalThis);
