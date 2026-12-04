globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
/**
 * The chat's view of the removed conductor queue harness (refactoring unit 30, 사용자님 decision ca53e78c). Nothing
 * turns that harness on any more, so the view is always off: the timeline, composer, status bar and decisions get
 * their unchanged defaults here, and an entry the harness left in a saved timeline shows its label and text, read-only.
 */
globalThis.AgentFactoryChat.conductorUi = function (host) {
  "use strict";
  function renderEntry(content, event) {
    content.classList.add("conductor-entry"); content.dataset.kind = event.kind;
    const label = document.createElement("div"); label.className = "conductor-entry-label";
    label.textContent = [event.kind === "reply" || event.kind === "question" ? host.t("ui.main") : event.label, event.kind === "status" ? "" : event.title].filter(Boolean).join(" · ");
    const body = document.createElement("div"); body.className = "conductor-entry-body";
    body.textContent = event.text || [event.title, event.status && host.t("conductorQueue.status." + event.status)].filter(Boolean).join(" · ");
    content.append(...(label.textContent ? [label] : []), body);
  }
  return {
    render() {}, events: all => all, key: () => "", prepareTimeline() {}, finishTimeline() {}, renderEntry,
    submissionTarget() { return undefined; }, submissionError: () => "", statusLabel() { return undefined; }, openSessions() {},
    roleLabel() { return undefined; }, canAnswerChoice() { return undefined; }, enabled: false
  };
};
