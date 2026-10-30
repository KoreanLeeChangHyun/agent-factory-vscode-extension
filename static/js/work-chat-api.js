/* The normal chat UI inside the work screen. Only the owning parent can deliver host messages. */
(function () {
  "use strict";
  const config = JSON.parse(document.getElementById("work-chat-bootstrap").textContent);
  let saved = config.state, writable = config.writable;
  const emit = fields => parent.postMessage({ channel: "agent-factory-work-chat", chatId: config.chatId, ...fields }, "*");
  globalThis.acquireVsCodeApi = () => ({
    getState: () => saved,
    setState(value) { saved = value; emit({ action: "state", state: value }); return value; },
    postMessage(message) { emit({ action: "message", message }); }
  });
  function mode() { document.documentElement.dataset.workReadonly = String(!writable); }
  mode();
  window.addEventListener("message", event => {
    if (event.source !== parent || event.data?.channel !== "agent-factory-work-host" || event.data.chatId !== config.chatId) return;
    if (event.data.action === "appearance") {
      for (const [name, value] of Object.entries(event.data.variables || {})) if (name.startsWith("--vscode-")) document.documentElement.style.setProperty(name, value);
      if (document.body) {
        for (const name of [...document.body.classList]) if (name.startsWith("vscode-")) document.body.classList.remove(name);
        for (const name of event.data.classes || []) if (name.startsWith("vscode-")) document.body.classList.add(name);
      }
    }
    if (event.data.action === "mode") { writable = event.data.writable === true; mode(); }
    if (event.data.action === "message") window.dispatchEvent(new MessageEvent("message", { data: event.data.message }));
  });
})();
