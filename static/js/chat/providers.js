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
  let authSnapshot = { auth: {}, checking: false, signingIn: [] };
  // Unknown until the host checks; nothing is offered for Python before then.
  let setupState = { python: true, running: false, installable: [], dependencies: [] };
  const dependencyNames = { python: "Python", git: "Git", node: "Node.js", npm: "npm", pyyaml: "PyYAML" };
  let dependencyEditor = "python";
  let dependenciesChecking = false;
  let dependencyOperation;
  const dependencyDrafts = new Map();
  const authStates = ["signed-in", "signed-out", "unknown", "missing"];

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
      installable: Array.isArray(message.installable) ? message.installable.filter(id => id === "python" || Object.hasOwn(providerNames, id)) : [],
      dependencies
    };
    renderProviderSettings();
  }

  function renderSetupButton(targets, control, label) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.providerControl = control;
    button.textContent = t(setupState.running ? "ui.providers.setup.running" : label);
    button.disabled = providerSnapshot.busy || setupState.running;
    button.addEventListener("click", function () { vscode.postMessage({ type: "providers.setup", targets }); });
    return button;
  }

  // The plugin runtime's own software and Python libraries, each with its installed version or its absence.
  function renderDependencies() {
    const block = document.createElement("div");
    block.className = "provider-dependencies";
    for (const kind of ["software", "library"]) {
      const items = setupState.dependencies.filter(item => item.kind === kind);
      if (!items.length) continue;
      const title = document.createElement("span");
      title.className = "provider-dependencies-title";
      title.textContent = t("ui.providers.dependencies." + kind);
      const list = document.createElement("span");
      list.className = "provider-dependency-list";
      for (const item of items) {
        const entry = document.createElement("button");
        entry.type = "button";
        entry.className = "provider-dependency";
        const installed = typeof item.version === "string" && item.version !== "";
        entry.dataset.dependency = item.id;
        entry.dataset.state = installed ? "installed" : item.required ? "missing" : "optional-missing";
        entry.textContent = installed ? dependencyNames[item.id] + " " + item.version : t("ui.providers.dependency.missing", dependencyNames[item.id]);
        entry.title = t("ui.providers.path", dependencyNames[item.id === "pyyaml" ? "python" : item.id]);
        entry.disabled = dependenciesChecking;
        entry.addEventListener("click", function () {
          dependencyEditor = item.id === "pyyaml" ? "python" : item.id;
          renderProviderSettings();
        });
        list.append(entry);
      }
      if (kind === "library") {
        const manual = document.createElement("button");
        manual.type = "button";
        manual.className = "provider-dependency-action";
        manual.dataset.providerControl = "dependencies:library";
        manual.textContent = t("ui.providers.dependencies.environment");
        manual.disabled = dependenciesChecking;
        manual.addEventListener("click", function () { dependencyEditor = "python"; renderProviderSettings(); });
        list.append(manual);
      }
      block.append(title, list);
    }
    block.append(renderDependencyEditor());
    return block;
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
      renderProviderSettings();
    });
    return refresh;
  }

  function renderDependencyEditor() {
    const editor = document.createElement("div");
    editor.className = "provider-dependency-editor";
    const select = document.createElement("select");
    select.dataset.providerControl = "dependency:select";
    select.setAttribute("aria-label", t("ui.providers.dependencies.software"));
    for (const id of ["python", "git", "node", "npm"]) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = dependencyNames[id];
      select.append(option);
    }
    select.value = dependencyEditor;
    select.disabled = dependenciesChecking;
    select.addEventListener("change", function () { dependencyEditor = select.value; renderProviderSettings(); });
    const item = setupState.dependencies.find(item => item.id === dependencyEditor);
    const edit = document.createElement("div");
    edit.className = "provider-path-edit";
    const input = document.createElement("input");
    input.dataset.providerControl = "dependency:input";
    input.type = "text";
    input.value = dependencyDrafts.get(dependencyEditor) ?? item?.configuredPath ?? item?.detectedPath ?? "";
    input.placeholder = t("ui.providers.path.placeholder");
    input.setAttribute("aria-label", t("ui.providers.path", dependencyNames[dependencyEditor]));
    input.disabled = dependenciesChecking;
    const id = dependencyEditor;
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
      control.dataset.providerControl = "dependency:" + action;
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
    editor.append(select, edit);
    const missingLibrary = id === "python" && setupState.dependencies.some(item => item.id === "pyyaml" && !item.version);
    const validationError = setupState.dependencyErrors?.[id];
    if (typeof validationError === "string" || (item && !item.version) || missingLibrary) {
      const error = document.createElement("p");
      error.className = "provider-error";
      error.textContent = typeof validationError === "string" ? validationError
        : t(missingLibrary && item?.version ? "ui.providers.dependencies.library.unavailable" : "ui.providers.dependencies.unavailable", dependencyNames[id]);
      editor.append(error);
    }
    return editor;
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
    select.disabled = providerSnapshot.busy || !values.some(version => version !== current);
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
      update.disabled = providerSnapshot.busy || !hasDetected;
      update.addEventListener("click", function () { vscode.postMessage({ type: "providers.update" }); });
      return update;
    };
    // The update action sits in the card that needs it; the top row keeps it only while no card reports its state.
    // A version that could not be read is shown as an error in its card, not as a pending update.
    const updateUnknown = providerSnapshot.providers.some(provider => provider.detected
      && typeof providerSnapshot.versions[provider.id]?.pluginError !== "string" && typeof providerSnapshot.versions[provider.id]?.pluginCurrent !== "boolean");
    const factoryTitle = document.createElement("span");
    factoryTitle.className = "provider-factory-title";
    factoryTitle.textContent = t("ui.providers.factory.title");
    const factoryControls = document.createElement("div");
    factoryControls.className = "provider-version-controls";
    const factoryInput = document.createElement("select");
    factoryInput.setAttribute("aria-label", t("ui.providers.factory.version.label"));
    factoryInput.dataset.providerControl = "factory-install-version-select";
    const factoryCurrent = installedFactoryVersion();
    populateVersionSelect(factoryInput, providerCatalog?.factory, factoryInstallVersion, factoryCurrent, providerCatalog?.errors?.factory,
      factoryCurrent ? undefined : factoryVersionPlaceholder());
    const factoryInstall = document.createElement("button");
    factoryInstall.type = "button";
    factoryInstall.dataset.providerControl = "factory-install-version";
    factoryInstall.textContent = t("ui.providers.install");
    const updateFactoryButton = () => {
      factoryInstall.hidden = !factoryInput.value || factoryInput.value === factoryCurrent;
      factoryInstall.disabled = providerSnapshot.busy || !hasDetected || factoryInstall.hidden;
    };
    const submitFactoryVersion = () => {
      if (factoryInstall.disabled) return;
      vscode.postMessage({ type: "providers.update", version: factoryInput.value });
    };
    factoryInput.addEventListener("change", function () { factoryInstallVersion = factoryInput.value; updateFactoryButton(); });
    factoryInstall.addEventListener("click", submitFactoryVersion);
    updateFactoryButton();
    factoryControls.append(factoryInput, factoryInstall);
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
    // Agent Factory is shown as one more card in the providers' format: its name, its version line, then its own dependencies.
    const factoryRow = document.createElement("div");
    factoryRow.className = "provider-row provider-factory-row";
    const factoryHead = document.createElement("div");
    factoryHead.className = "provider-row-head";
    factoryHead.append(factoryTitle);
    factoryRow.append(factoryHead, factoryControls);
    const dependencies = renderDependencies();
    if (dependencies) {
      factoryHead.append(renderDependencyRefresh());
      factoryRow.append(dependencies);
    }
    section.append(factoryRow);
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
        populateVersionSelect(versionInput, selectable ? providerCatalog?.cli?.[provider.id] : [], selectable ? providerInstallVersions.get(provider.id) ?? "" : "",
          cliCurrent, selectable && providerCatalog?.errors?.[provider.id]);
        if (!selectable) {
          versionInput.disabled = true;
          versionInput.title = t("ui.providers.version.fixed");
        }
        const installVersion = document.createElement("button");
        installVersion.type = "button";
        installVersion.dataset.providerControl = provider.id + ":install-version";
        installVersion.textContent = t("ui.providers.install");
        const updateVersionButton = () => {
          installVersion.hidden = !versionInput.value || versionInput.value === cliCurrent;
          installVersion.disabled = providerSnapshot.busy || installVersion.hidden;
        };
        const submitVersion = () => {
          const version = versionInput.value;
          if (installVersion.disabled) return;
          vscode.postMessage({ type: "providers.cli.install", provider: provider.id, version });
        };
        versionInput.addEventListener("change", function () {
          providerInstallVersions.set(provider.id, versionInput.value);
          updateVersionButton();
        });
        installVersion.addEventListener("click", submitVersion);
        updateVersionButton();
        versionControls.append(versionInput, installVersion);
        row.append(versionControls);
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
      if (provider.detected) section.append(row);
      else missingList?.append(row);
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
    get providerCatalog() { return providerCatalog; },
    set providerCatalog(value) { providerCatalog = value; },
    get providerVersionsRequested() { return providerVersionsRequested; },
    set providerVersionsRequested(value) { providerVersionsRequested = value; },
    renderProviderSettings
  };
};
