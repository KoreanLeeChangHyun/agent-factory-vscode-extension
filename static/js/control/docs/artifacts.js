(function () {
  "use strict";
  /**
   * The documents tab's artifact mode (design-main-chat 33.9): the project artifact list (viewers/artifacts/list.js).
   * A row opens in the chat of the conversation that made it; the host opens that chat first when it is closed.
   */
  globalThis.AgentFactoryControlArtifacts = function ({ view, vscode, t, language }) {
    const waiting = new Map();
    let counter = 0, list, notice;
    function call(op, args) {
      return new Promise((resolve, reject) => {
        const requestId = "control-artifact-" + (++counter);
        waiting.set(requestId, { resolve, reject });
        vscode.postMessage({ type: "artifact.call", requestId, op, args: args || {} });
      });
    }
    function show(text) {
      if (!notice) return;
      notice.textContent = text || "";
      notice.hidden = !text;
    }
    function reveal(item) {
      show("");
      const owner = item.source?.ownerAgentId || item.source?.agentId;
      void call("reveal", { id: item.id, ...(owner ? { ownerAgentId: owner } : {}) })
        .then(data => { if (!data.delivered) show(t("artifact.reveal.none")); })
        .catch(error => show(error.message));
    }
    return {
      activate() {
        const host = document.createElement("div");
        host.className = "control-artifacts";
        notice = document.createElement("p");
        notice.className = "docs-status docs-error";
        notice.setAttribute("role", "status");
        notice.hidden = true;
        const container = document.createElement("div");
        container.className = "artifact-list-host";
        host.append(notice, container);
        view.replaceChildren(host);
        list = globalThis.AgentFactoryArtifactList.create({ container, t, components: globalThis.AgentFactoryComponents,
          locale: language, request: args => call("list", args), onOpen: reveal });
        void list.refresh();
        list.focus();
      },
      deactivate() { list = notice = undefined; },
      /** Takes this mode's host replies; true when the message was one. */
      receive(message) {
        if (message.type !== "artifact.reply") return false;
        const entry = waiting.get(message.requestId);
        if (!entry) return true;
        waiting.delete(message.requestId);
        if (message.ok) entry.resolve(message.data || {}); else entry.reject(new Error(message.error || t("artifact.error")));
        return true;
      }
    };
  };
})();
