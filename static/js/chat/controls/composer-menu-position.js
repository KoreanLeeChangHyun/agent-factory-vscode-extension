globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Where a composer popup of the composer's own width opens (models and reasoning, sent messages): above the action row,
// and above the run status line ("실행 실패", "입력 대기 중"…) and the input notice while they show, so the state stays
// readable while the popup is used (live audit #16). Every such popup uses this one placement.
globalThis.AgentFactoryChat.composerMenuPosition = function (host) {
  "use strict";

  const composer = host.prompt.closest(".composer");
  const statusLines = ["agent-progress", "input-feedback"].map(id => document.getElementById(id)).filter(Boolean);
  /** Keeps the popup in place while it is open; returns the placement to run when it opens. */
  return function attach(menu, button) {
    const position = () => {
      if (menu.hidden) return;
      const frame = composer.getBoundingClientRect();
      // The whole action row, so wrapped buttons share the same available height.
      const top = Math.min(button.closest(".composer-actions").getBoundingClientRect().top,
        ...statusLines.filter(line => !line.hidden && line.getClientRects().length).map(line => line.getBoundingClientRect().top));
      const margin = 12, gap = 8;
      menu.style.width = frame.width + "px";
      menu.style.maxWidth = frame.width + "px";
      menu.style.left = frame.left + "px";
      menu.style.bottom = (window.innerHeight - top + gap) + "px";
      menu.style.maxHeight = Math.max(0, top - gap - margin) + "px";
    };
    window.addEventListener("resize", position);
    const observer = new ResizeObserver(position);
    for (const element of [button, composer.closest(".composer-region"), document.getElementById("status-bar"), ...statusLines]) {
      if (element) observer.observe(element);
    }
    return position;
  };
};
