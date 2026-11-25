/* Settings developer tab, shown only in the Agent Factory source workspace: applies the sandbox build (the extension
   and plugin working trees) to this project's VS Code server at once. The host runs the workspace's release tooling. */
(function () {
  "use strict";
  globalThis.AgentFactoryDeveloperTools = function ({ container, tab, vscode, t }) {
    const button = (key, className) => {
      const el = document.createElement("button"); el.type = "button"; el.className = "maestro-button " + className;
      el.dataset.i18n = key; el.textContent = t(key); return el;
    };
    const apply = button("developer.apply", "developer-apply is-primary");
    const reload = button("developer.reload", "developer-reload"); reload.hidden = true;
    const status = document.createElement("p"); status.className = "developer-status";
    status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    container.replaceChildren(apply, reload, status);
    let running = false;

    function show(text, error = false) {
      status.textContent = text; status.dataset.error = String(error);
      apply.disabled = running; apply.setAttribute("aria-busy", String(running));
    }
    apply.addEventListener("click", function () {
      if (running) return;
      running = true; reload.hidden = true;
      show(t("developer.apply.running"));
      vscode.postMessage({ type: "developer.apply" });
    });
    reload.addEventListener("click", function () { vscode.postMessage({ type: "developer.reload" }); });

    return {
      receive(data) {
        if (data.type === "developer.tools") {
          tab.hidden = false; running = data.running === true;
          show(running ? t("developer.apply.running") : status.textContent, status.dataset.error === "true");
        } else if (data.type === "developer.apply.progress") {
          running = true; reload.hidden = true;
          show(t("developer.apply.stage." + data.stage));
        } else if (data.type === "developer.apply.result") {
          running = false; reload.hidden = Boolean(data.error);
          show(data.error ? t("developer.apply.failed", data.error) : t("developer.apply.done"), Boolean(data.error));
        }
      }
    };
  };
})();
