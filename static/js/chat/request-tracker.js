globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Shows a request's original message (or the question awaiting an answer) when the conductor screen asks for it.
// The chat has no open-request list of its own: the conductor graph carries them. Nothing here sends or starts a run.
globalThis.AgentFactoryChat.requestTracker = function (host) {
  "use strict";
  const { t, reveal, focusComposer, notice } = host;
  return {
    /** The conductor screen asked to show a request here. */
    reveal(message) {
      if (!reveal(message.messageId, message.runIds || [], message.focus === "decision")) notice(t("requests.notLoaded"));
      else if (message.focus === "decision") focusComposer();
    }
  };
};
