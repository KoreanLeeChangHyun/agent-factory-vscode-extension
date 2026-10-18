globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
/** Host-initiated confirmations and alerts, drawn in the Agent Factory theme instead of a native modal. */
globalThis.AgentFactoryChat.hostDialog = function (host) {
  "use strict";

  const { vscode } = host;
  const dialog = document.createElement("dialog");
  dialog.className = "host-dialog";
  dialog.setAttribute("aria-labelledby", "host-dialog-title");
  dialog.setAttribute("aria-describedby", "host-dialog-message");
  const header = document.createElement("header");
  const title = document.createElement("strong");
  title.id = "host-dialog-title";
  header.append(title);
  const body = document.createElement("div");
  body.className = "host-dialog-body";
  const text = document.createElement("p");
  text.id = "host-dialog-message";
  const detail = document.createElement("p");
  detail.className = "host-dialog-detail";
  body.append(text, detail);
  const footer = document.createElement("footer");
  const cancel = document.createElement("button");
  cancel.type = "button";
  const confirm = document.createElement("button");
  confirm.type = "button";
  confirm.className = "host-dialog-confirm";
  footer.append(cancel, confirm);
  dialog.append(header, body, footer);
  document.body.append(dialog);

  let current = null;
  function settle(confirmed) {
    if (!current) return;
    const id = current.id;
    current = null;
    if (dialog.open) dialog.close();
    vscode.postMessage({ type: "host.dialog.result", id, confirmed });
  }
  cancel.addEventListener("click", () => settle(false));
  confirm.addEventListener("click", () => settle(current?.kind === "confirm"));
  // Escape always cancels; it never confirms a destructive action.
  dialog.addEventListener("cancel", event => { event.preventDefault(); settle(false); });

  function open(request) {
    if (current) settle(false);
    current = { id: request.id, kind: request.kind === "confirm" ? "confirm" : "alert" };
    dialog.dataset.kind = current.kind;
    title.textContent = String(request.title || "");
    text.textContent = String(request.message || "");
    detail.textContent = String(request.detail || "");
    detail.hidden = !request.detail;
    confirm.textContent = String(request.confirmLabel || "");
    cancel.textContent = String(request.cancelLabel || "");
    cancel.hidden = current.kind !== "confirm";
    if (!dialog.open) dialog.showModal();
    // A confirmation starts on Cancel so Enter alone cannot delete.
    (current.kind === "confirm" ? cancel : confirm).focus();
  }

  window.addEventListener("message", ({ data: message }) => {
    if (message && message.type === "host.dialog" && typeof message.id === "string") open(message);
  });
  return { open };
};
