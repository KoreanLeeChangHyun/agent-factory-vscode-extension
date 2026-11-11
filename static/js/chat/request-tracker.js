globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Shows a request's original message (or the question awaiting an answer) when the conductor screen asks for it.
// The chat has no open-request list of its own: the conductor graph carries them. Nothing here sends or starts a run.
globalThis.AgentFactoryChat.requestTracker = function (host) {
  "use strict";
  const { t, reveal, focusComposer, notice, report } = host;
  let pending, cursor;
  function show() {
    if (!pending) return;
    const message = pending, found = reveal(message.messageId, message.runIds || [], message.focus === "decision", message.helper);
    const before = host.historyCursor?.();
    if (!found && before && before !== cursor && host.loadHistory) {
      cursor = before; host.loadHistory(before); return;
    }
    pending = undefined;
    if (report) report(message, found);
    else if (!found) notice(t("requests.notLoaded"));
    if (found && message.focus === "decision") focusComposer();
  }
  return {
    /** The conductor screen asked to show a request here. */
    reveal(message) {
      pending = message; cursor = undefined; show();
    },
    historyLoaded: show
  };
};
