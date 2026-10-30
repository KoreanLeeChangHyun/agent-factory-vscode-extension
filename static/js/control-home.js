// The project entry screen names the project and opens feature panels.
globalThis.AgentFactoryControlHome = function (host) {
  "use strict";
  const { container, vscode, t, projectRoot } = host;
  const project = document.getElementById("control-home-project");
  function setProject(root) {
    if (typeof root !== "string") return;
    project.textContent = root.split(/[\\/]/).filter(Boolean).at(-1) || root;
    project.title = root;
  }
  project.textContent = t("control.home.projectPending"); setProject(projectRoot);
  container.addEventListener("click", event => {
    const button = event.target.closest("button[data-home-settings]");
    if (button) vscode.postMessage({ type: "control.home.settings", section: button.dataset.homeSettings });
  });
  return {
    setVisible(value) { container.hidden = !value; },
    receive(message) {
      if (message.type === "control.center.project") setProject(message.projectRoot);
    }
  };
};
