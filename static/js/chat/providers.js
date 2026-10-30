globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.providers = function (host) {
  "use strict";

  const {
    appendNotice, t, vscode, canRepair, requestRepair, openProviderSettings
  } = host;

  const providerNames = { codex: "Codex", claude: "Claude Code", antigravity: "Antigravity" };
  let providerSnapshot = { providers: [], busy: false, errors: {}, pluginUpdateMode: "auto", versions: {} };
  // Until the first status arrives, an empty list means "not read yet", not "nothing installed".
  let providersReceived = false;
  const providerDrafts = new Map();
  let providerNoticeShown = false;
  let providerVersionsRequested = false;
  let providerCatalog = null;
  let missingProviderExpanded = false;
  let factoryInstallVersion = "";
  const providerInstallVersions = new Map();
  // The install or update button the person pressed; it keeps its progress until that run reports it finished.
  let installing;
  let authSnapshot = { auth: {}, checking: false, signingIn: [] };
  // Unknown until the host checks; nothing is offered for Python before then.
  let setupState = { python: true, running: false, installable: [], dependencies: [] };
  const dependencyNames = { python: "Python", git: "Git", node: "Node.js", npm: "npm", pyyaml: "PyYAML", playwright: "Playwright", chromium: "Chromium" };
  let dependenciesChecking = false;
  let dependencyOperation;
  const dependencyDrafts = new Map();
  const authStates = ["signed-in", "signed-out", "unknown", "missing"];
  // The plugin's test tools; unknown until the first check, which runs when the providers tab opens.
  const testToolNames = { playwright: "Playwright", chromium: "Chromium" };
  let testTools = { busy: false, tools: undefined, error: undefined, installing: false };

  // A pressed install button shows that its install is running instead of only turning grey.
  function showProgress(button, key) {
    const spinner = document.createElement("span");
    spinner.className = "provider-spinner";
    spinner.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = t(key);
    button.classList.add("provider-progress");
    button.setAttribute("aria-busy", "true");
    button.replaceChildren(spinner, label);
  }

  function startInstall(control, message) {
    installing = { control, started: false };
    vscode.postMessage(message);
    renderProviderSettings();
  }

  function isNewerVersion(latest, current) {
    if (typeof latest !== "string" || typeof current !== "string") return false;
    const next = latest.split("+")[0].split(".").map(Number);
    const installed = current.split("+")[0].split(".").map(Number);
    for (let index = 0; index < Math.max(next.length, installed.length); index++) {
      const difference = (next[index] || 0) - (installed[index] || 0);
      if (difference) return difference > 0;
    }
    return false;
  }

  // A newer release than the installed one is marked on its card; choosing the mark selects it for install.
  function renderNewVersion(control, latest, current, choose, installControl) {
    const mark = document.createElement("button");
    mark.type = "button";
    mark.className = "provider-new-version";
    mark.dataset.providerControl = control;
    mark.textContent = t("ui.providers.version.new", latest);
    mark.title = t("ui.providers.version.new.label", latest, current);
    mark.setAttribute("aria-label", mark.title);
    mark.disabled = providerSnapshot.busy;
    mark.addEventListener("click", function () {
      choose(latest);
      renderProviderSettings();
      document.querySelector('#provider-settings [data-provider-control="' + installControl + '"]')?.focus();
    });
    return mark;
  }

  function receiveAuth(message) {
    const auth = {};
    for (const id of Object.keys(providerNames)) {
      const value = message.auth?.[id];
      if (value && authStates.includes(value.state)) auth[id] = value;
    }
    authSnapshot = {
      auth,
      checking: message.checking === true,
      signingIn: Array.isArray(message.signingIn) ? message.signingIn.filter(id => Object.hasOwn(providerNames, id)) : []
    };
    renderProviderSettings();
  }

  // Detection says whether a CLI exists; only the CLI's own answer for this exact path says whether it is signed in.
  function authText(provider) {
    if (!provider.detected) return { state: "missing", text: t("ui.providers.auth.missing") };
    if (authSnapshot.signingIn.includes(provider.id)) return { state: "signing-in", text: t("ui.providers.auth.signing-in") };
    const value = authSnapshot.auth[provider.id];
    if (!value || value.path !== provider.path) return { state: "checking", text: authSnapshot.checking ? t("ui.providers.auth.checking") : "" };
    if (value.state === "signed-in") return { state: value.state, text: t(value.method === "api-key" ? "ui.providers.auth.signed-in.api-key" : "ui.providers.auth.signed-in") };
    if (value.state === "signed-out") return { state: value.state, text: t("ui.providers.auth.signed-out") };
    if (value.state === "missing") return { state: value.state, text: t("ui.providers.auth.missing") };
    const reason = ["unsupported", "timeout", "error"].includes(value.reason) ? value.reason : undefined;
    return { state: "unknown", text: t("ui.providers.auth.unknown"), detail: reason ? t("ui.providers.auth.unknown." + reason) : undefined };
  }

  // The sign-in state sits beside the name and the sign-in button beside the executable it runs,
  // so the fixed-height settings window keeps fitting every provider card.
  function renderAuthState(provider) {
    const group = document.createElement("span");
    group.className = "provider-auth";
    const { state, text, detail } = authText(provider);
    const label = document.createElement("span");
    label.className = "provider-auth-state";
    label.dataset.authState = state;
    label.textContent = text;
    if (detail) label.title = detail;
    group.append(label);
    if (!provider.detected) return group;
    const refresh = document.createElement("button");
    refresh.type = "button";
    refresh.className = "provider-auth-refresh";
    refresh.dataset.providerControl = provider.id + ":auth-refresh";
    refresh.textContent = "\u21bb";
    refresh.title = t("ui.providers.auth.refresh.label", providerNames[provider.id]);
    refresh.setAttribute("aria-label", refresh.title);
    refresh.disabled = providerSnapshot.busy || authSnapshot.checking;
    refresh.addEventListener("click", function () {
      authSnapshot = { ...authSnapshot, checking: true };
      renderProviderSettings();
      vscode.postMessage({ type: "providers.auth.request" });
    });
    group.append(refresh);
    return group;
  }

  function renderLogin(provider) {
    const login = document.createElement("button");
    login.type = "button";
    login.dataset.providerControl = provider.id + ":login";
    login.textContent = t("ui.providers.login");
    login.setAttribute("aria-label", t("ui.providers.login.label", providerNames[provider.id]));
    login.disabled = providerSnapshot.busy;
    login.addEventListener("click", function () { vscode.postMessage({ type: "providers.login", provider: provider.id }); });
    return login;
  }

  function receiveSetup(message) {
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
    setupState = {
      python: message.python !== false,
      running: message.running === true,
      dependencyErrors: message.dependencyErrors && typeof message.dependencyErrors === "object" ? message.dependencyErrors : {},
      managed: message.managed && typeof message.managed.root === "string" ? {
        root: message.managed.root, state: ["ready", "installing", "failed"].includes(message.managed.state) ? message.managed.state : "ready",
        step: typeof message.managed.step === "string" ? message.managed.step : undefined,
        error: typeof message.managed.error === "string" ? message.managed.error : undefined
      } : undefined,
      toolServer: ["present", "missing", "outdated"].includes(message.runtime?.toolServer) ? message.runtime.toolServer : undefined,
      runtime: typeof message.runtime?.path === "string" ? { path: message.runtime.path }
        : typeof message.runtime?.error === "string" ? { error: message.runtime.error } : undefined,
      pluginCopies: Array.isArray(message.runtime?.copies) ? message.runtime.copies.filter(copy => copy && Object.hasOwn(providerNames, copy.provider)
        && typeof copy.version === "string") : [],
      installable: Array.isArray(message.installable) ? message.installable.filter(id => id === "browser-libraries" || Object.hasOwn(providerNames, id)) : [],
      dependencies
    };
    renderProviderSettings();
  }

  function renderSetupButton(targets, control, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.providerControl = control;
    button.textContent = t(label);
    if (setupState.running) showProgress(button, "ui.providers.setup.running");
    button.disabled = providerSnapshot.busy || setupState.running;
    button.addEventListener("click", function () { vscode.postMessage({ type: "providers.setup", targets }); });
    return button;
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

  function renderGroupHead(group, text, action) {
    const head = document.createElement("div");
    head.className = "provider-group-head";
    head.dataset.group = group;
    const title = document.createElement("h3");
    title.className = "provider-group-title";
    title.textContent = text;
    head.append(title);
    if (action) head.append(action);
    return head;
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
    const managed = ids.includes("python") ? setupState.managed : undefined;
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
    if (!Object.hasOwn(testToolNames, id)) return setupState.dependencies.find(item => item.id === id);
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
      if (item.systemLibraries) return setupState.installable.includes("browser-libraries")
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
    const missing = (item && !item.version) || (id === "python" && setupState.dependencies.some(entry => entry.id === "pyyaml" && !entry.version));
    if (!missing || !setupState.managed) return undefined;
    const install = document.createElement("button");
    install.type = "button";
    install.dataset.providerControl = "dependency:" + id + ":install";
    install.textContent = t("ui.providers.install");
    if (setupState.managed.state === "installing") showProgress(install, "ui.providers.installing");
    install.disabled = setupState.managed.state === "installing";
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
      const library = setupState.dependencies.find(item => item.id === "pyyaml");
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
    const missingLibrary = id === "python" && setupState.dependencies.some(item => item.id === "pyyaml" && !item.version);
    const validationError = setupState.dependencyErrors?.[id];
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

  // Each provider keeps its own copy of the plugin where its CLI installed it; the copies are listed read-only.
  function renderPluginCopy(copy) {
    const row = document.createElement("div");
    row.className = "provider-dependency-row provider-plugin-copy";
    row.dataset.provider = copy.provider;
    const version = document.createElement("span");
    version.className = "provider-version-fixed provider-dependency-version";
    const state = document.createElement("span");
    state.className = "provider-dependency-state";
    // The copy belongs to Agent Factory; naming it after its provider alone would read like the provider's own CLI.
    state.textContent = t("ui.providers.factory.copy", providerNames[copy.provider], copy.version.split("+")[0]);
    state.title = copy.version;
    version.append(state);
    const column = document.createElement("div");
    column.className = "provider-path-edit";
    const path = document.createElement("span");
    path.className = "provider-version-fixed provider-runtime-path";
    path.dataset.providerControl = "plugin-copy:" + copy.provider;
    path.textContent = copy.path ?? t("ui.providers.factory.copy.missing");
    if (!copy.path) path.dataset.state = "missing";
    path.title = path.textContent;
    path.setAttribute("aria-label", t("ui.providers.path", providerNames[copy.provider] + " · Agent Factory"));
    column.append(path);
    row.append(version, column);
    return row;
  }

  // Agent Factory is installed once per provider; the copy chats actually run is shown read-only in the path column.
  function renderRuntimePath(runtime) {
    const column = document.createElement("div");
    column.className = "provider-path-edit";
    const path = document.createElement("span");
    path.className = "provider-version-fixed provider-runtime-path";
    path.dataset.providerControl = "factory-runtime-path";
    path.textContent = runtime.path ?? runtime.error;
    path.title = path.textContent;
    if (runtime.error) path.dataset.state = "missing";
    // Every run uses this copy's one tool server; its state is told here, not per provider copy.
    const toolServer = setupState.toolServer;
    if (toolServer) {
      path.classList.add("provider-runtime-with-state");
      const text = document.createElement("span");
      text.className = "provider-runtime-text";
      text.textContent = path.textContent;
      const server = document.createElement("span");
      server.className = "provider-dependency-state";
      server.dataset.dependency = "tool-server";
      server.dataset.state = toolServer === "present" ? "installed" : toolServer === "outdated" ? "missing" : "optional-missing";
      server.textContent = t("ui.providers.factory.toolServer." + toolServer);
      path.replaceChildren(text, server);
    }
    path.setAttribute("aria-label", t("ui.providers.path", "Agent Factory"));
    column.append(path);
    return column;
  }

  // The selected AI is asked to fix a setup error; it sees the same error, path and diagnostics the screen shows.
  function renderRepair(provider, problem) {
    const repair = document.createElement("button");
    repair.type = "button";
    repair.className = "provider-repair";
    repair.dataset.providerControl = provider.id + ":repair";
    repair.textContent = t("ui.providers.repair");
    repair.addEventListener("click", function () {
      requestRepair(t("ui.providers.repair.request", providerNames[provider.id], provider.path || provider.configuredPath || "-", problem));
    });
    return repair;
  }

  function receiveProviders(message) {
    providersReceived = true;
    const providers = Array.isArray(message.providers)
      ? message.providers.filter(item => item && Object.hasOwn(providerNames, item.id)) : [];
    providerSnapshot = {
      providers,
      busy: message.busy === true,
      errors: message.errors && typeof message.errors === "object" ? message.errors : {},
      pluginUpdateMode: message.pluginUpdateMode === "manual" ? "manual" : "auto",
      versions: message.versions && typeof message.versions === "object" ? message.versions : {}
    };
    if (!providerSnapshot.busy) providerDrafts.clear();
    if (installing) {
      if (providerSnapshot.busy) installing.started = true;
      else if (installing.started) installing = undefined;
    }
    // Without any CLI the chat stays open; point once to the place where a path can be set.
    if (!providerSnapshot.busy && providers.length && !providers.some(item => item.detected) && !providerNoticeShown) {
      providerNoticeShown = true;
      appendNotice("warning", t("ui.providers.none.chat"));
      // A fresh install has nothing to chat with yet; the place that installs a CLI opens by itself once.
      openProviderSettings();
    }
    if (providers.some(item => item.detected)) providerNoticeShown = false;
    renderProviderSettings();
  }

  // The installed version is the selected value; a placeholder stays only while nothing is installed.
  // `placeholder` names why no single installed version can be shown, instead of a bare "select".
  function populateVersionSelect(select, versions, selected, current, unavailable, placeholder) {
    const values = Array.isArray(versions) ? [...versions] : [];
    if (current && !values.includes(current)) values.push(current);
    values.sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
    const status = providerCatalog === null ? "ui.providers.version.loading"
      : unavailable ? "ui.providers.version.unavailable"
        : values.some(version => version !== current) ? "ui.providers.version.select" : "ui.providers.version.none";
    if (!current) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = t(placeholder && status === "ui.providers.version.select" ? placeholder : status);
      select.append(option);
    } else if (status !== "ui.providers.version.select") select.title = t(status);
    for (const version of values) {
      const option = document.createElement("option");
      option.value = version;
      option.textContent = version === current ? t("ui.providers.version.installed", version) : version;
      select.append(option);
    }
    select.value = values.includes(selected) ? selected : current ?? "";
    const choosable = values.some(version => version !== current);
    select.disabled = providerSnapshot.busy || !choosable;
    return choosable;
  }

  // A version that cannot be changed is read as text in the select's place instead of a dimmed control.
  function fixedVersion(select) {
    const field = document.createElement("span");
    field.className = "provider-version-fixed";
    field.dataset.providerControl = select.dataset.providerControl;
    field.textContent = select.selectedOptions[0]?.textContent ?? "";
    if (select.title) field.title = select.title;
    return field;
  }

  // One plugin version is current only when every detected provider has that same base version installed.
  function installedFactoryVersion() {
    const installed = providerSnapshot.providers.filter(provider => provider.detected)
      .map(provider => providerSnapshot.versions[provider.id]?.plugin)
      .map(version => typeof version === "string" ? version.split("+")[0] : undefined);
    return installed.length && installed.every(version => version && version === installed[0]) ? installed[0] : undefined;
  }

  // Without one shared version, say whether a version could not be read or the providers simply differ.
  function factoryVersionPlaceholder() {
    const detected = providerSnapshot.providers.filter(provider => provider.detected).map(provider => providerSnapshot.versions[provider.id]);
    if (detected.some(versions => typeof versions?.pluginError === "string")) return "ui.providers.version.unknown";
    return new Set(detected.map(versions => versions?.plugin).filter(Boolean).map(version => version.split("+")[0])).size > 1
      ? "ui.providers.version.mixed" : undefined;
  }

  function renderProviderSettings() {
    const root = document.getElementById("provider-settings");
    if (!root) return;
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.providerControl : undefined;
    const section = document.createElement("section");
    section.className = "provider-settings";
    const hasDetected = providerSnapshot.providers.some(provider => provider.detected);
    const updateButton = control => {
      const update = document.createElement("button");
      update.type = "button";
      update.dataset.providerControl = control;
      update.textContent = t(providerSnapshot.busy ? "ui.providers.update.updating" : "ui.providers.update.now");
      if (installing?.control === control) showProgress(update, "ui.providers.update.updating");
      update.disabled = providerSnapshot.busy || !hasDetected || installing !== undefined;
      update.addEventListener("click", function () { startInstall(control, { type: "providers.update" }); });
      return update;
    };
    // The update action sits in the card that needs it; the top row keeps it only while no card reports its state.
    // A version that could not be read is shown as an error in its card, not as a pending update.
    const updateUnknown = providerSnapshot.providers.some(provider => provider.detected
      && typeof providerSnapshot.versions[provider.id]?.pluginError !== "string" && typeof providerSnapshot.versions[provider.id]?.pluginCurrent !== "boolean");
    const factoryTitle = document.createElement("span");
    factoryTitle.className = "provider-factory-title";
    factoryTitle.textContent = t("ui.providers.factory.plugin");
    const factoryControls = document.createElement("div");
    factoryControls.className = "provider-version-controls";
    const factoryInput = document.createElement("select");
    factoryInput.setAttribute("aria-label", t("ui.providers.factory.version.label"));
    factoryInput.dataset.providerControl = "factory-install-version-select";
    const factoryCurrent = installedFactoryVersion();
    const factoryChoosable = populateVersionSelect(factoryInput, providerCatalog?.factory, factoryInstallVersion, factoryCurrent, providerCatalog?.errors?.factory,
      factoryCurrent ? undefined : factoryVersionPlaceholder());
    const factoryInstall = document.createElement("button");
    factoryInstall.type = "button";
    factoryInstall.dataset.providerControl = "factory-install-version";
    factoryInstall.textContent = t("ui.providers.install");
    const factoryInstalling = installing?.control === "factory-install-version";
    if (factoryInstalling) showProgress(factoryInstall, "ui.providers.installing");
    const updateFactoryButton = () => {
      factoryInstall.hidden = !factoryInstalling && (!factoryInput.value || factoryInput.value === factoryCurrent);
      factoryInstall.disabled = providerSnapshot.busy || !hasDetected || factoryInstall.hidden || installing !== undefined;
    };
    const submitFactoryVersion = () => {
      if (factoryInstall.disabled) return;
      startInstall("factory-install-version", { type: "providers.update", version: factoryInput.value });
    };
    factoryInput.addEventListener("change", function () { factoryInstallVersion = factoryInput.value; updateFactoryButton(); });
    factoryInstall.addEventListener("click", submitFactoryVersion);
    updateFactoryButton();
    factoryControls.append(factoryChoosable ? factoryInput : fixedVersion(factoryInput), factoryInstall);
    if (updateUnknown) factoryControls.append(updateButton("update-now"));
    const missing = providerSnapshot.providers.filter(provider => !provider.detected);
    // Without any CLI, or without the Python the plugin runs on, nothing works; one button installs what is missing.
    const required = [...(hasDetected ? [] : missing.map(provider => provider.id)), ...(setupState.python ? [] : ["python"])]
      .filter(id => setupState.installable.includes(id));
    if (required.length) {
      const setup = document.createElement("div");
      setup.className = "provider-setup";
      const text = document.createElement("span");
      text.className = "provider-setup-text";
      text.textContent = t("ui.providers.setup.missing", required.map(id => id === "python" ? "Python" : providerNames[id]).join(" · "));
      setup.append(text, renderSetupButton(required, "setup-all", "ui.providers.setup.all"));
      section.append(setup);
    }
    // Agent Factory comes first under its own group title, split like the providers' cards: the plugin (the copy chats
    // run and each provider's copy), the software it runs on, and its test tools. Detect again rechecks all three.
    section.append(renderGroupHead("factory", t("ui.providers.factory.title"), renderDependencyRefresh()));
    const factoryRow = document.createElement("div");
    factoryRow.className = "provider-row provider-factory-row provider-factory-card";
    const factoryHead = document.createElement("div");
    factoryHead.className = "provider-row-head";
    factoryHead.append(factoryTitle);
    const factoryLatest = providerCatalog?.factory?.[0];
    if (isNewerVersion(factoryLatest, factoryCurrent)) {
      factoryHead.append(renderNewVersion("factory-new-version", factoryLatest, factoryCurrent,
        version => { factoryInstallVersion = version; }, "factory-install-version"));
    }
    factoryRow.append(factoryHead, factoryControls);
    if (setupState.runtime) factoryRow.append(renderRuntimePath(setupState.runtime));
    if (setupState.pluginCopies?.length) {
      const copies = document.createElement("div");
      copies.className = "provider-dependency-editor provider-plugin-copies";
      for (const copy of setupState.pluginCopies) copies.append(renderPluginCopy(copy));
      factoryRow.append(copies);
    }
    section.append(factoryRow,
      renderFactoryCard("runtime", "ui.providers.factory.runtime", ["python", "git", "node", "npm"]),
      renderFactoryCard("testing", "ui.providers.factory.testing", ["playwright", "chromium"]));
    if (!providersReceived) section.append(globalThis.AgentFactoryLoading.skeleton(t("ui.providers.detecting"), 3, "provider-settings"));
    let missingList;
    let missingDetails;
    if (missing.length) {
      missingDetails = document.createElement("details");
      missingDetails.className = "provider-missing";
      missingDetails.open = !hasDetected || missingProviderExpanded;
      missingDetails.addEventListener("toggle", function () {
        if (hasDetected) missingProviderExpanded = missingDetails.open;
      });
      const summary = document.createElement("summary");
      summary.textContent = t("ui.providers.add.path");
      missingList = document.createElement("div");
      missingList.className = "provider-missing-list";
      missingDetails.append(summary, missingList);
    }
    for (const provider of providerSnapshot.providers) {
      const row = document.createElement("div");
      row.className = "provider-row";
      const head = document.createElement("div");
      head.className = "provider-row-head";
      const name = document.createElement("span");
      name.className = "provider-name";
      name.textContent = providerNames[provider.id];
      const status = document.createElement("span");
      status.className = "provider-state";
      status.textContent = t("ui.providers.path.manual");
      head.append(name, renderAuthState(provider));
      // A filled path already says the CLI was found; only a manual override is worth a mark.
      if (provider.detected && provider.source === "configured") head.append(status);
      row.append(head);
      const versions = providerSnapshot.versions[provider.id];
      const versionRow = document.createElement("div");
      versionRow.className = "provider-version-row";
      // Installed versions sit in the version selects; the card speaks only when its plugin needs an update.
      if (provider.detected && versions && versions.pluginCurrent === false) {
        const updateState = document.createElement("span");
        updateState.className = "provider-update-state";
        updateState.dataset.current = "false";
        updateState.textContent = t("ui.providers.update.available");
        if (typeof versions.plugin === "string") updateState.title = t("ui.providers.version.plugin", versions.plugin);
        versionRow.append(updateState, updateButton(provider.id + ":update"));
      }
      if (versionRow.childElementCount) row.append(versionRow);
      // Every detected CLI shows the same version row; a CLI whose versions cannot be chosen shows only the installed one, locked.
      if (provider.detected) {
        const selectable = provider.id !== "antigravity";
        const versionControls = document.createElement("div");
        versionControls.className = "provider-version-controls";
        const versionInput = document.createElement("select");
        versionInput.setAttribute("aria-label", t("ui.providers.cli.version.label", providerNames[provider.id]));
        versionInput.dataset.providerControl = provider.id + ":install-version-select";
        const cliCurrent = typeof versions?.cli === "string" ? versions.cli : undefined;
        const choosable = populateVersionSelect(versionInput, selectable ? providerCatalog?.cli?.[provider.id] : [], selectable ? providerInstallVersions.get(provider.id) ?? "" : "",
          cliCurrent, selectable && providerCatalog?.errors?.[provider.id]);
        if (!selectable) versionInput.title = t("ui.providers.version.fixed");
        const installVersion = document.createElement("button");
        installVersion.type = "button";
        installVersion.dataset.providerControl = provider.id + ":install-version";
        installVersion.textContent = t("ui.providers.install");
        const cliInstalling = installing?.control === installVersion.dataset.providerControl;
        if (cliInstalling) showProgress(installVersion, "ui.providers.installing");
        const updateVersionButton = () => {
          installVersion.hidden = !cliInstalling && (!versionInput.value || versionInput.value === cliCurrent);
          installVersion.disabled = providerSnapshot.busy || installVersion.hidden || installing !== undefined;
        };
        const submitVersion = () => {
          const version = versionInput.value;
          if (installVersion.disabled) return;
          startInstall(installVersion.dataset.providerControl, { type: "providers.cli.install", provider: provider.id, version });
        };
        versionInput.addEventListener("change", function () {
          providerInstallVersions.set(provider.id, versionInput.value);
          updateVersionButton();
        });
        installVersion.addEventListener("click", submitVersion);
        updateVersionButton();
        versionControls.append(choosable ? versionInput : fixedVersion(versionInput), installVersion);
        row.append(versionControls);
        const cliLatest = selectable ? providerCatalog?.cli?.[provider.id]?.[0] : undefined;
        if (isNewerVersion(cliLatest, cliCurrent)) {
          head.append(renderNewVersion(provider.id + ":new-version", cliLatest, cliCurrent,
            version => providerInstallVersions.set(provider.id, version), installVersion.dataset.providerControl));
        }
      }
      const problems = [];
      if (!provider.detected && provider.configuredInvalid && typeof provider.configuredPath === "string") problems.push(t("ui.providers.configured.invalid"));
      if (typeof providerSnapshot.errors[provider.id] === "string") problems.push(t("ui.providers.plugin.failed", providerSnapshot.errors[provider.id]));
      if (provider.detected && typeof versions?.pluginError === "string") problems.push(t("ui.providers.plugin.version.failed", versions.pluginError));
      for (const text of problems) {
        const problem = document.createElement("p");
        problem.className = "provider-error";
        const message = document.createElement("span");
        message.textContent = text;
        problem.append(message);
        if (canRepair()) problem.append(renderRepair(provider, text));
        row.append(problem);
      }
      const edit = document.createElement("div");
      edit.className = "provider-path-edit";
      const input = document.createElement("input");
      input.type = "text";
      input.spellcheck = false;
      input.dataset.providerControl = provider.id + ":input";
      // A failed manual override can fall back to a working auto-detected executable.
      // Show the executable actually used for this provider, not the stale override.
      const displayedPath = provider.detected && typeof provider.path === "string"
        ? provider.path : provider.configuredPath ?? "";
      input.value = providerDrafts.get(provider.id) ?? displayedPath;
      input.placeholder = t("ui.providers.path.placeholder");
      input.setAttribute("aria-label", t("ui.providers.path", providerNames[provider.id]));
      input.disabled = providerSnapshot.busy;
      let lastSubmittedPath = displayedPath;
      const submit = () => {
        const path = input.value.trim();
        if (providerSnapshot.busy || !path || path === lastSubmittedPath) return;
        lastSubmittedPath = path;
        vscode.postMessage({ type: "providers.configure", provider: provider.id, path });
      };
      input.addEventListener("input", function () { providerDrafts.set(provider.id, input.value); });
      input.addEventListener("blur", function (event) {
        if (!edit.contains(event.relatedTarget)) submit();
      });
      input.addEventListener("keydown", function (event) {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        submit();
      });
      const pick = document.createElement("button");
      pick.type = "button";
      pick.dataset.providerControl = provider.id + ":pick";
      pick.textContent = t("ui.providers.pick");
      pick.disabled = providerSnapshot.busy;
      pick.addEventListener("click", function () { vscode.postMessage({ type: "providers.pick", provider: provider.id }); });
      const clear = document.createElement("button");
      clear.type = "button";
      clear.dataset.providerControl = provider.id + ":clear";
      clear.textContent = t("ui.providers.clear");
      clear.disabled = providerSnapshot.busy;
      clear.addEventListener("click", function () {
        providerDrafts.delete(provider.id);
        vscode.postMessage({ type: "providers.configure", provider: provider.id, path: "" });
      });
      edit.append(input, pick);
      if (!provider.detected && setupState.installable.includes(provider.id)) edit.append(renderSetupButton([provider.id], provider.id + ":setup", "ui.providers.setup.one"));
      // "Auto" returns a manual path to detection; with detection already in use it has nothing to do.
      if (provider.detected ? provider.source === "configured" : provider.configuredPath) edit.append(clear);
      // Sign-in stays available even when signed in, so another account can be used.
      if (provider.detected) edit.append(renderLogin(provider));
      row.append(edit);
      if (provider.detected) {
        // The CLIs are external providers; one group title separates them from Agent Factory's own card.
        if (!section.querySelector('[data-group="external"]')) section.append(renderGroupHead("external", t("ui.providers.group.external")));
        section.append(row);
      } else missingList?.append(row);
    }
    if (missingDetails) section.append(missingDetails);
    root.replaceChildren(section);
    if (focused) {
      const target = root.querySelector('[data-provider-control="' + focused + '"]');
      if (target && !target.disabled) target.focus();
      else if (providerSnapshot.busy) root.querySelector('[data-provider-control$=":input"]')?.focus();
    }
  }

  return {
    receiveProviders,
    receiveAuth,
    receiveSetup,
    receiveTestTools,
    detectTestTools,
    get providerCatalog() { return providerCatalog; },
    set providerCatalog(value) { providerCatalog = value; },
    get providerVersionsRequested() { return providerVersionsRequested; },
    set providerVersionsRequested(value) { providerVersionsRequested = value; },
    renderProviderSettings
  };
};
