// Where a notification's action leads in the chat (design-main-chat 32.2): the host has already shown the chat; this brings
// the card into view and focuses its first control, as Claude Code's and Codex's notifications return to the prompt that
// waits. A permission, plan or question card is the run's `permission-<id>` timeline entry; a provider's question is in the
// interview dock above the composer; a finished, failed or deciding run is its answer. A card no longer shown (answered,
// or outside the kept timeline) falls back to the run's answer, then to the latest message.
(function (root) {
  "use strict";

  const CONTROLS = "button:not(:disabled):not(.answer-copy):not(.answer-fork):not(.answer-regenerate), textarea:not(:disabled), input:not([type=hidden]):not(:disabled)";
  const byId = id => id ? [...document.querySelectorAll("[data-id]")].find(element => element.dataset.id === id) : undefined;

  function find(target, answerOf) {
    if (target.card === "permission" && target.id) {
      const card = byId("permission-" + target.id);
      if (card) return card;
    }
    if (target.card === "question") {
      const dock = document.getElementById("interview-dock");
      if (dock && !dock.hidden) return dock;
    }
    return byId(answerOf(target.runId));
  }

  /** Scrolls to the target's card and focuses it; true when something was found. */
  function focus(target, answerOf) {
    if (!target || typeof target.runId !== "string") return false;
    const element = find(target, answerOf) || [...document.querySelectorAll("#timeline [data-id]")].at(-1);
    if (!element) return false;
    element.scrollIntoView({ block: "center" });
    const control = element.querySelector(CONTROLS);
    if (control) control.focus({ preventScroll: true });
    else {
      if (!element.hasAttribute("tabindex")) element.setAttribute("tabindex", "-1");
      element.focus({ preventScroll: true });
    }
    return true;
  }

  root.AgentFactoryNotificationFocus = { focus };
})(globalThis);
