globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// A single joins a conductor chat as its owner (사용자님 2026-12-05, messages 54b69f92 and 27b4de82: "담당자는 지휘자에게
// 통제 받는 단독자"). The same session keeps its conversation; the plugin records the move (`conductor_queue.py
// owner-join`) and the host closes this chat, whose questions then show in the owner window and answers in the conductor
// chat. This module only shows the button beside the one-to-one button of a single chat with a session and asks the host.
globalThis.AgentFactoryChat.joinChat = function (host) {
  "use strict";

  const { state, t, vscode, anchor } = host;
  const SVG = "http://www.w3.org/2000/svg";
  const button = document.createElement("button");
  button.id = "owner-join-button";
  button.type = "button";
  button.className = "utility-button circular-action owner-join-button";
  button.hidden = true;
  const icon = document.createElementNS(SVG, "svg");
  icon.setAttribute("viewBox", "0 0 24 24"); icon.setAttribute("aria-hidden", "true"); icon.setAttribute("focusable", "false");
  for (const [tag, attributes] of [["path", { d: "M3 12h9m-3.5-3.5L12 12l-3.5 3.5" }], ["circle", { cx: "17.5", cy: "8.5", r: "2.5" }],
    ["path", { d: "M14.5 18.5a3.5 3.5 0 0 1 7 0" }]]) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    icon.append(shape);
  }
  button.append(icon);
  button.addEventListener("click", () => { button.disabled = true; vscode.postMessage({ type: "session.join" }); });
  anchor?.after(button);

  /** Shown in a single chat once it has a session, as the one-to-one button is. */
  function render() {
    const single = state.role === "main" && state.conductorChat === false && Boolean(state.agentId);
    button.hidden = !single;
    button.title = t("ownerMove.join");
    button.setAttribute("aria-label", button.title);
  }

  render();
  globalThis.addEventListener?.("message", event => {
    const data = event.data;
    if (data?.type === "session.join.result") button.disabled = false;
    if (["host.initialize", "session.bound", "session.join.result"].includes(data?.type)) setTimeout(render, 0);
  });
  return { render };
};
