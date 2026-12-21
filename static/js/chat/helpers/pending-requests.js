// What a helper waits on 사용자님 for, in its detail in the helper dock (design-main-chat 26.6): its approvals and plans as
// the conversation's own approval and plan cards (chat/decisions/permissions.js renderEntry, the same buttons, decisions
// and Markdown), and its questions, which the interview box under the dock asks with their options and free text
// (provider-questions.js, design 29.1). A nested helper's request shows with the helper that started it, naming the one
// that asked. Each card carries its request id, so a notification's action and the row's answer action reach it.
globalThis.AgentFactoryHelperRequests = function (host) {
  "use strict";

  const { t, permissions, markdown } = host;
  const components = globalThis.AgentFactoryComponents;

  function questionCard(request) {
    const card = document.createElement("div");
    card.className = "permission-card helper-request-question";
    card.dataset.kind = "question";
    const heading = document.createElement("p");
    heading.className = "permission-card-title";
    if (request.agentId !== request.owner) heading.append(Object.assign(document.createElement("span"), { className: "permission-card-agent", textContent: host.helperName?.(request.agentId) || request.agentId }));
    heading.append(Object.assign(document.createElement("strong"), { textContent: t("questions.title") }));
    card.append(heading);
    for (const asked of request.questions || []) card.append(Object.assign(document.createElement("p"), { className: "helper-request-text", textContent: asked.text }));
    // The answer is given in the interview box with the conversation's own question controls.
    const actions = document.createElement("div");
    actions.className = "permission-card-actions";
    actions.append(components.button({ label: t("helper.request.answer"), variant: "primary", size: "small", onClick: () => focusInterview() }));
    card.append(actions);
    return card;
  }
  function focusInterview() {
    const box = document.getElementById("interview-dock");
    if (!box || box.hidden) return false;
    box.scrollIntoView({ block: "nearest" });
    (box.querySelector(".interview-dock-option:not(:disabled), .interview-dock-input:not(:disabled)") || box).focus({ preventScroll: true });
    return true;
  }

  /** The detail's block of one dock helper's open requests; undefined when it waits on nothing. */
  function block(owner) {
    const cards = permissions()?.helperCards(owner) || [];
    if (!cards.length) return undefined;
    const section = document.createElement("section");
    section.className = "helper-requests";
    section.setAttribute("aria-label", t("helper.requests"));
    for (const card of cards) {
      let node;
      if (card.question) node = questionCard(card.question);
      else {
        node = document.createElement("div");
        permissions().renderEntry(node, card, markdown);
      }
      node.dataset.requestId = (card.question || card.request).id;
      section.append(node);
    }
    return section;
  }
  /** Focuses a request's first control in the open detail (a question's in the interview box); true when found. */
  function focus(detail, requestId) {
    const card = requestId ? [...detail.querySelectorAll(".helper-requests [data-request-id]")].find(node => node.dataset.requestId === requestId)
      : detail.querySelector(".helper-requests [data-request-id]");
    if (!card) return false;
    if (card.dataset.kind === "question" && focusInterview()) return true;
    card.scrollIntoView({ block: "nearest" });
    const control = card.querySelector("button:not(:disabled), textarea:not(:disabled)");
    // A card whose answer is on its way has no control left; the card itself takes the focus.
    if (!control && !card.hasAttribute("tabindex")) card.setAttribute("tabindex", "-1");
    (control || card).focus({ preventScroll: true });
    return true;
  }
  return { block, focus, key: owner => permissions()?.helperKey(owner) || "[]", count: owner => (permissions()?.helperCards(owner) || []).length };
};
