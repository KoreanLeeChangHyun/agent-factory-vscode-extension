globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The software rows of the providers tab: Python (with PyYAML), Git, Node.js, npm and the plugin's test tools, each
// with its version, path, 찾기·저장 and install (split from providers.js at unit 30). The setup state stays with the
// providers tab, which reads the host's setup report.
globalThis.AgentFactoryChat.dependencies = function (host) {
  "use strict";

  const { t, vscode, showProgress, renderSetupButton, renderProviderSettings } = host;

  const dependencyNames = { python: "Python", git: "Git", node: "Node.js", npm: "npm", pyyaml: "PyYAML", playwright: "Playwright", chromium: "Chromium" };
  let dependenciesChecking = false;
  let dependencyOperation;
  const dependencyDrafts = new Map();
  // The plugin's test tools; unknown until the first check, which runs when the providers tab opens.
  const testToolNames = { playwright: "Playwright", chromium: "Chromium" };
  let testTools = { busy: false, tools: undefined, error: undefined, installing: false };

  // The reported software and library rows; a finished save or pick drops its typed path.
  function receiveDependencies(message) {
    const dependencies = Array.isArray(message.dependencies) ? message.dependencies.filter(item => item && Object.hasOwn(dependencyNames, item.id)
      && (item.kind === "software" || item.kind === "library")) : [];
    if (dependencyOperation && !message.dependencyErrors?.[dependencyOperation.id]) {
      const item = dependencies.find(item => item.id === dependencyOperation.id);
      if (dependencyOperation.action === "save" || item?.configuredPath !== dependencyOperation.previousPath) {
        dependencyDrafts.delete(dependencyOperation.id);
      }
    }
    dependencyOperation = undefined;
    dependenciesChecking = false;
    return dependencies;
  }

  function detectTestTools() {
    vscode.postMessage({ type: "providers.testTools.detect" });
  }

  function receiveTestTools(message) {
    const busy = message.busy === true;
    testTools = {
      busy,
      tools: Array.isArray(message.tools) ? message.tools.filter(item => item && Object.hasOwn(testToolNames, item.id)) : testTools.tools,
      error: typeof message.error === "string" ? message.error : undefined,
      installing: busy && testTools.installing
    };
    renderProviderSettings();
  }

  function renderFactoryCard(kind, titleKey, ids) {
    const card = document.createElement("div");
    card.className = "provider-row provider-factory-card";
    card.dataset.factoryCard = kind;
    const head = document.createElement("div");
    head.className = "provider-row-head";
    const title = document.createElement("span");
    title.className = "provider-card-title";
    title.textContent = t(titleKey);
    head.append(title);
    card.append(head, renderDependencyEditor(ids));
    return card;
  }

  function renderDependencyRefresh() {
    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.className = "provider-dependency-action provider-dependency-refresh";
    refresh.dataset.providerControl = "dependencies:detect";
    refresh.textContent = t("ui.providers.detect");
    refresh.disabled = dependenciesChecking;
    refresh.addEventListener("click", function () {
      dependenciesChecking = true;
      vscode.postMessage({ type: "providers.dependencies.detect" });
      detectTestTools();
      renderProviderSettings();
    });
    return refresh;
  }

  // Every software path has its own row laid out like a provider card: its installed version as text, then the path
  // with its actions. PyYAML belongs to the Python environment, so it is read on the Python row.
  // Each row is found automatically and installed with one button; 찾기·저장 only replaces a detection that failed.
  function renderDependencyEditor(ids) {
    const editor = document.createElement("div");
    editor.className = "provider-dependency-editor";
    const managed = ids.includes("python") ? host.setupState.managed : undefined;
    // The recommended tools folder is being filled or could not be: one line says so, with a retry after a failure.
    if (managed?.state === "installing") {
      const status = document.createElement("p");
      status.className = "provider-managed-state";
      status.dataset.managedState = "installing";
      status.append(globalThis.AgentFactoryLoading.indicator(t("ui.providers.managed." + (managed.step || "download"), managed.root)));
      editor.append(status);
    } else if (managed?.state === "failed") {
      const error = document.createElement("p");
      error.className = "provider-error";
      error.dataset.managedState = "failed";
      const text = document.createElement("span");
      text.className = "provider-error-text";
      text.textContent = t("ui.providers.managed.failed", managed.error || "");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "provider-repair";
      retry.dataset.providerControl = "managed:retry";
      retry.textContent = t("ui.providers.managed.retry");
      retry.addEventListener("click", function () { vscode.postMessage({ type: "providers.managed.install" }); });
      error.append(text, retry);
      editor.append(error);
    }
    for (const id of ids) editor.append(renderDependencyPath(id));
    if (ids.includes("playwright") && testTools.error) {
      const error = document.createElement("p");
      error.className = "provider-error";
      error.dataset.dependencyError = "testTools";
      error.textContent = testTools.error;
      editor.append(error);
    }
    return editor;
  }

  // Test tools are reported by the plugin's own check; they are optional like npm, so a missing one is not an error.
  function dependencyStatus(id) {
    if (!Object.hasOwn(testToolNames, id)) return host.setupState.dependencies.find(item => item.id === id);
    const tool = testTools.tools?.find(item => item.id === id);
    return tool && { id, required: false, ...(tool.available ? { version: tool.version || "" } : {}),
      ...(tool.configuredPath ? { configuredPath: tool.configuredPath } : {}), ...(tool.path ? { detectedPath: tool.path } : {}), error: tool.error,
      systemLibraries: tool.systemLibraries === true };
  }

  function dependencyState(item, id) {
    const state = document.createElement("span");
    state.className = "provider-dependency-state";
    state.dataset.dependency = id;
    const installed = typeof item?.version === "string" && item.version !== "";
    state.dataset.state = !item ? "unknown" : installed ? "installed" : item.required ? "missing" : "optional-missing";
    state.textContent = installed ? dependencyNames[id] + " " + item.version
      : item ? t("ui.providers.dependency.missing", dependencyNames[id])
        : Object.hasOwn(testToolNames, id) && testTools.busy ? t("ui.providers.testTools.checking", dependencyNames[id]) : dependencyNames[id];
    if (item?.error) state.title = item.error;
    return state;
  }

  // The install a missing row offers: the system installer for software, pip for PyYAML, the plugin's setup for test tools.
  function renderDependencyInstall(id, item) {
    if (Object.hasOwn(testToolNames, id)) {
      if (!item || item.version !== undefined) return undefined;
      // A downloaded Chromium that cannot start needs system libraries, installed in a visible terminal like other software.
      if (item.systemLibraries) return host.setupState.installable.includes("browser-libraries")
        ? renderSetupButton(["browser-libraries"], "dependency:" + id + ":install", "ui.providers.setup.one") : undefined;
      const install = document.createElement("button");
      install.type = "button";
      install.dataset.providerControl = "dependency:" + id + ":install";
      install.textContent = t("ui.providers.install");
      if (testTools.installing) showProgress(install, "ui.providers.installing");
      install.disabled = testTools.busy;
      install.addEventListener("click", function () {
        testTools = { ...testTools, busy: true, installing: true };
        vscode.postMessage({ type: "providers.testTools.setup" });
        renderProviderSettings();
      });
      return install;
    }
    // Python, Git, Node.js, npm and PyYAML are installed together into the recommended tools folder, without administrator rights.
    const missing = (item && !item.version) || (id === "python" && host.setupState.dependencies.some(entry => entry.id === "pyyaml" && !entry.version));
    if (!missing || !host.setupState.managed) return undefined;
    const install = document.createElement("button");
    install.type = "button";
    install.dataset.providerControl = "dependency:" + id + ":install";
    install.textContent = t("ui.providers.install");
    if (host.setupState.managed.state === "installing") showProgress(install, "ui.providers.installing");
    install.disabled = host.setupState.managed.state === "installing";
    install.addEventListener("click", function () { vscode.postMessage({ type: "providers.managed.install" }); });
    return install;
  }

  function renderDependencyPath(id) {
    const item = dependencyStatus(id);
    const row = document.createElement("div");
    row.className = "provider-dependency-row";
    const version = document.createElement("span");
    version.className = "provider-version-fixed provider-dependency-version";
    version.append(dependencyState(item, id));
    if (id === "python") {
      const library = host.setupState.dependencies.find(item => item.id === "pyyaml");
      if (library) version.append(dependencyState(library, "pyyaml"));
    }
    const edit = document.createElement("div");
    edit.className = "provider-path-edit";
    const input = document.createElement("input");
    input.dataset.providerControl = "dependency:" + id + ":input";
    input.type = "text";
    input.spellcheck = false;
    input.value = dependencyDrafts.get(id) ?? item?.configuredPath ?? item?.detectedPath ?? "";
    input.placeholder = t("ui.providers.path.placeholder");
    input.setAttribute("aria-label", t("ui.providers.path", dependencyNames[id]));
    input.disabled = dependenciesChecking;
    input.addEventListener("input", function () { dependencyDrafts.set(id, input.value); });
    const begin = action => {
      dependencyOperation = { id, action, previousPath: item?.configuredPath };
      dependenciesChecking = true;
      renderProviderSettings();
    };
    const save = () => {
      if (dependenciesChecking) return;
      begin("save");
      vscode.postMessage({ type: "providers.dependencies.configure", dependency: id, path: input.value.trim() });
    };
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); save(); }
    });
    const button = (action, key, callback) => {
      const control = document.createElement("button");
      control.type = "button";
      control.dataset.providerControl = "dependency:" + id + ":" + action;
      control.textContent = t(key);
      control.disabled = dependenciesChecking;
      control.addEventListener("click", callback);
      return control;
    };
    edit.append(input,
      button("pick", "ui.providers.pick", () => {
        begin("pick");
        vscode.postMessage({ type: "providers.dependencies.pick", dependency: id });
      }),
      button("save", "ui.providers.dependencies.save", save));
    if (item?.configuredPath) edit.append(button("clear", "ui.providers.clear", () => {
      begin("save");
      vscode.postMessage({ type: "providers.dependencies.configure", dependency: id, path: "" });
    }));
    const install = renderDependencyInstall(id, item);
    if (install) edit.append(install);
    row.append(version, edit);
    // Only what needs action is reported: a rejected path, missing required software or a Python without PyYAML.
    const missingLibrary = id === "python" && host.setupState.dependencies.some(item => item.id === "pyyaml" && !item.version);
    const validationError = host.setupState.dependencyErrors?.[id];
    if (typeof validationError === "string" || (item?.required && !item.version) || missingLibrary) {
      const error = document.createElement("p");
      error.className = "provider-error";
      error.dataset.dependencyError = id;
      error.textContent = typeof validationError === "string" ? validationError
        : t(missingLibrary && item?.version ? "ui.providers.dependencies.library.unavailable" : "ui.providers.dependencies.unavailable", dependencyNames[id]);
      row.append(error);
    }
    return row;
  }

  return { receiveDependencies, receiveTestTools, detectTestTools, renderFactoryCard, renderDependencyRefresh };
};
