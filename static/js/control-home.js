// The project entry screen opens feature panels and shows only the current session summary.
globalThis.AgentFactoryControlHome = function (host) {
  "use strict";
  const { container, vscode, t, projectRoot } = host;
  const project = document.getElementById("control-home-project"), status = document.getElementById("control-home-status");
  const metrics = [...container.querySelectorAll("[data-home-summary]")];
  let visible = false, loading = true, error = "", summary;
  function setProject(root) {
    if (typeof root !== "string") return;
    project.textContent = root.split(/[\\/]/).filter(Boolean).at(-1) || root;
    project.title = root;
  }
  project.textContent = t("control.home.projectPending"); setProject(projectRoot);
  document.getElementById("control-home-refresh").addEventListener("click", () => {
    loading = true; error = ""; render(); vscode.postMessage({ type: "control.home.request" });
  });
  container.addEventListener("click", event => {
    const button = event.target.closest("button[data-home-settings]");
    if (button) vscode.postMessage({ type: "control.home.settings", section: button.dataset.homeSettings });
  });
  function render() {
    if (!visible) return;
    for (const button of metrics) {
      const key = button.dataset.homeSummary, value = !loading && !error && summary ? String(summary[key]) : "—";
      const node = button.querySelector("strong");
      if (node.textContent !== value) node.textContent = value;
      const target = t(button.dataset.controlOpen === "logs" ? "logs.tab" : "messageFlow.tab");
      button.setAttribute("aria-label", t("control.home.metric", t("control.home." + key), value, target));
    }
    status.hidden = !error && !loading;
    status.setAttribute("role", error ? "alert" : "status");
    status.textContent = error || t("control.home.loading");
    container.setAttribute("aria-busy", String(loading));
  }
  return {
    setVisible(value) { visible = value; container.hidden = !value; render(); },
    receive(message) {
      if (message.type === "control.center.project") setProject(message.projectRoot);
      else if (message.type === "control.home.state") {
        loading = false;
        error = message.error ? t("control.home.error", message.error) : !message.summary ? t("control.home.unavailable") : "";
        summary = message.summary;
      } else if (message.type === "host.notice" && message.level === "error") { error = message.text; loading = false; }
      else return;
      render();
    }
  };
};
