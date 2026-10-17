globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.agentSettings = function (host) {
  "use strict";

  const {
    state, t, fastModeButton, currentCapabilities, settingOptions, reasoningDisplayLabel, createId,
    uiLocale, normalizeAgentFastModes, persist, saveComposerSettings, updateModeControls, vscode,
    modelMenu, createModeIcon, fastModeSetting, closeSettingMenu, executionModeName,
    executionModeExplanation, renderStatusBar
  } = host;

  function agentSettingRole(role) {
    return role === "main" ? state.role || "main" : role;
  }
  // Optional Work profiles start from another role's settings until they have their own.
  const ROLE_FALLBACK = { workLight: "work", explore: "workLight", scribe: "workLight" };
  const DELEGATED_ROLES = ["work", "workLight", "verification", "explore", "scribe"];
  const SEMANTIC_ROLES = ["router", "editor"];
  function semanticModelSettings(values) {
    return Object.fromEntries(SEMANTIC_ROLES.map(role => {
      const own = values?.[role] || {};
      const copied = own.model ? {...own} : {...values?.main, ...own};
      const mainFast = !own.model ? values?.fastByRoleModel?.main?.[copied.model] : undefined;
      return [role, {...copied, fast: values?.fastByRoleModel?.[role]?.[copied.model] ?? own.fast ?? mainFast ?? copied.fast ?? false}];
    }));
  }
  function currentSemanticModels() {
    return semanticModelSettings({main: {model: state.model, reasoningEffort: state.reasoning, fast: state.fastMode},
      ...state.agentModels, fastByRoleModel: state.agentFastModes});
  }
  function effectiveChatModels() {
    const models = currentSemanticModels();
    for (const role of SEMANTIC_ROLES) {
      if (models[role].model && modelRoute(models[role].model) !== "codex") delete models[role].fast;
      // Empty controls mean unset; they are not model or reasoning identifiers.
      if (!models[role].model) delete models[role].model;
      if (!models[role].reasoningEffort) delete models[role].reasoningEffort;
    }
    return {...effectiveDelegatedModels(), ...models};
  }
  // Same values as RESOLVER_DEFAULTS in core/config/agent-settings.ts: used only while no explicit Resolver model exists.
  const RESOLVER_DEFAULTS = { codex: { model: "gpt-6-astra", reasoningEffort: "high" }, claude: { model: "claude-fable-5-1", reasoningEffort: "high" } };
  function resolverDefault(expertModel) {
    return expertModel ? RESOLVER_DEFAULTS[modelRoute(expertModel)] : undefined;
  }
  function inheritedAgentValue(role, field) {
    for (let current = ROLE_FALLBACK[role]; current; current = ROLE_FALLBACK[current]) {
      const value = state.agentModels?.[current]?.[field];
      if (value) return value;
    }
    return "";
  }
  function effectiveAgentValue(role, field) {
    if (SEMANTIC_ROLES.includes(role)) return currentSemanticModels()[role][field] ?? "";
    const own = role === "main" ? (field === "model" ? state.model : field === "reasoningEffort" ? state.reasoning : state.fastMode) : state.agentModels?.[role]?.[field];
    if (role === "resolver" && field !== "fast" && !own) {
      const fallback = state.agentModels?.resolver?.model ? undefined : resolverDefault(state.agentModels?.work?.model || state.model);
      return fallback?.[field] || "";
    }
    if (field !== "fast") return own || "";
    const model = role === "main" ? state.model : state.agentModels?.[role]?.model || inheritedAgentValue(role, "model");
    return agentFastMode(role, model, own);
  }
  function effectiveDelegatedModels() {
    return Object.fromEntries(DELEGATED_ROLES.map(role => {
      // Explorer and Scribe send the Worker's settings until they have their own.
      const inherit = role === "explore" || role === "scribe";
      const model = effectiveAgentValue(role, "model") || (inherit ? inheritedAgentValue(role, "model") : "");
      return [role, {
        model: model || undefined,
        reasoningEffort: effectiveAgentValue(role, "reasoningEffort") || (inherit ? inheritedAgentValue(role, "reasoningEffort") : "") || undefined,
        ...(model && modelRoute(model) === "codex" ? { fast: effectiveAgentValue(role, "fast") } : {})
      }];
    }));
  }
  function createAgentSettingControl(role, label, field, current, onChange, lockRoute = true) {
    const wrapper = document.createElement(field === "fast" ? "div" : "label");
    const fieldLabel = field === "model" ? t("ui.model") : field === "reasoningEffort" ? t("ui.reasoning") : t("ui.fast");
    const caption = document.createElement("span");
    caption.className = "agent-model-caption";
    caption.textContent = fieldLabel;
    wrapper.append(caption);
    if (field === "fast") {
      wrapper.classList.add("agent-fast-control");
      const control = fastModeButton.cloneNode(true);
      control.removeAttribute("id");
      control.removeAttribute("hidden");
      control.dataset.role = role;
      control.dataset.field = field;
      const value = control.querySelector("span");
      value?.removeAttribute("id");
      const update = () => {
        control.setAttribute("aria-pressed", String(current === true));
        control.setAttribute("aria-label", label + " " + (current === true ? t("ui.fast.mode.on") : t("ui.fast.mode.off")));
        control.title = t("ui.fast") + " · " + t(current === true ? "ui.on" : "ui.off");
        if (value) value.textContent = t(current === true ? "ui.on" : "ui.off");
      };
      control.disabled = lockRoute && role === "main" && currentCapabilities().fast !== true;
      control.addEventListener("click", function (event) {
        event.stopPropagation();
        if (control.disabled) return;
        current = current !== true;
        update();
        onChange(current);
      });
      update();
      wrapper.append(control);
      return wrapper;
    }
    const explicitValues = field === "model" ? [...new Set([...settingOptions.model, current].filter(value => typeof value === "string" && value.length > 0 &&
      (!SEMANTIC_ROLES.includes(role) || value === current || modelRoute(value) !== "antigravity")))] : settingOptions.reasoning.filter(Boolean);
    const values = explicitValues;
    const isReasoning = field === "reasoningEffort";
    const control = document.createElement(isReasoning ? "input" : "button");
    control.dataset.role = role;
    control.dataset.field = field;
    control.setAttribute("aria-label", label + " " + fieldLabel);
    const output = document.createElement("span");
    let slider;
    let progress;
    if (isReasoning) {
      wrapper.classList.add("agent-reasoning-control");
      output.className = "agent-reasoning-value";
      control.type = "range";
      control.min = "0";
      control.max = String(values.length - 1);
      control.step = "1";
      control.value = String(Math.max(0, values.indexOf(current || "")));
      wrapper.append(output);
      slider = document.createElement("span");
      slider.className = "agent-reasoning-slider";
      progress = document.createElement("progress");
      progress.max = values.length - 1;
      progress.setAttribute("aria-hidden", "true");
      const ticks = document.createElement("span");
      ticks.className = "agent-reasoning-ticks";
      ticks.setAttribute("aria-hidden", "true");
      for (const value of values) {
        const tick = document.createElement("span");
        tick.title = reasoningDisplayLabel(value);
        ticks.append(tick);
      }
      slider.append(progress, ticks);
    } else {
      control.type = "button";
      control.id = "agent-model-" + role + "-" + createId();
      renderModelPicker(wrapper, control, values, current || "", role === "main" && lockRoute);
    }
    const selectedValue = () => isReasoning ? values[Number(control.value)] : control.value;
    const showEffort = () => {
      if (!isReasoning) return;
      const value = selectedValue();
      const ultra = value === "max";
      wrapper.classList.toggle("is-ultra", ultra);
      output.textContent = ultra ? "ULTRA" : value && uiLocale() === "en" ? value.toUpperCase() : reasoningDisplayLabel(value);
      output.title = ultra ? t("ui.ultra.max.reasoning.effort") : reasoningDisplayLabel(value);
      control.setAttribute("aria-valuetext", reasoningDisplayLabel(value));
      progress.value = Number(control.value);
    };
    showEffort();
    control.disabled = lockRoute && currentCapabilities()[isReasoning ? "reasoning" : "model"] !== true;
    if (isReasoning) {
      control.addEventListener("input", function () {
        if (control.disabled) return;
        showEffort();
      });
      control.addEventListener("change", function () {
        if (control.disabled) return;
        showEffort();
        onChange(selectedValue());
      });
    } else control.addEventListener("change", function () {
      if (control.disabled) return;
      onChange(selectedValue());
    });
    if (slider) {
      slider.append(control);
      wrapper.append(slider);
    } else if (!control.classList.contains("model-picker-button")) wrapper.append(control);
    return wrapper;
  }

  // Vendor tabs group a long catalog. A route is the CLI that runs the model: Codex, Claude Code
  // or Antigravity (gemini-* and antigravity/<id>, which may be another vendor's model).
  const MODEL_VENDORS = [["openai", "OpenAI"], ["anthropic", "Anthropic"], ["google", "Google"]];
  function agentFastMode(role, model, fallback = false) {
    return model && typeof state.agentFastModes?.[agentSettingRole(role)]?.[model] === "boolean" ? state.agentFastModes[agentSettingRole(role)][model] : fallback === true;
  }
  function setAgentFastMode(role, model, enabled) {
    if (!model) return;
    const storedRole = agentSettingRole(role);
    state.agentFastModes = {...state.agentFastModes, [storedRole]: {...state.agentFastModes?.[storedRole], [model]: enabled === true}};
    if (role === "main" && state.model === model) state.fastMode = enabled === true;
    else if (state.agentModels?.[role]?.model === model) state.agentModels = {...state.agentModels, [role]: {...state.agentModels[role], fast: enabled === true}};
  }
  function modelRoute(model) {
    return model.startsWith("antigravity/") || model.startsWith("gemini-") ? "antigravity" : model.startsWith("claude-") ? "claude" : "codex";
  }
  function modelVendor(model) {
    const id = model.replace(/^antigravity\//, "");
    return id.startsWith("claude-") ? "anthropic" : id.startsWith("gemini-") ? "google" : "openai";
  }
  function modelOptionLabel(model) {
    return model.startsWith("antigravity/") ? model.slice("antigravity/".length) + " · Antigravity" : model;
  }

  function hasStartedModelConversation() {
    return Boolean(state.running || state.pendingRequests?.some(item => !item.rejected) ||
      state.startedMessageIds?.length || state.timeline?.some(item => item.type === "user" || item.type === "assistant"));
  }

  function renderModelPicker(wrapper, control, values, current, lockRoute) {
    const models = values.filter(Boolean);
    wrapper.classList.add("agent-model-picker");
    const locked = lockRoute ? currentCapabilities().sessionProvider : undefined;
    const popup = document.createElement("div");
    popup.className = "model-picker-popup";
    popup.hidden = true;
    const tabs = document.createElement("div");
    tabs.className = "model-vendor-tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", t("ui.model.vendor"));
    let active = current ? modelVendor(current) : (MODEL_VENDORS.find(([vendor]) => models.some(m => modelVendor(m) === vendor)) || MODEL_VENDORS[0])[0];
    let selectedModel = current || "";
    const list = document.createElement("div");
    list.className = "model-picker-list";
    list.id = control.id + "-list";
    list.setAttribute("role", "listbox");
    control.className = "model-picker-button";
    control.value = selectedModel;
    control.setAttribute("role", "combobox");
    control.setAttribute("aria-haspopup", "dialog");
    control.setAttribute("aria-controls", list.id);
    control.setAttribute("aria-expanded", "false");
    const close = (focus = false) => {
      popup.hidden = true;
      control.setAttribute("aria-expanded", "false");
      if (focus) control.focus();
    };
    const open = () => {
      if (control.disabled) return;
      popup.hidden = false;
      control.setAttribute("aria-expanded", "true");
      show();
      const box = control.getBoundingClientRect();
      const width = Math.min(Math.max(box.width, 250), window.innerWidth - 16);
      popup.style.left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + "px";
      popup.style.width = width + "px";
      popup.style.bottom = Math.max(8, window.innerHeight - box.top + 4) + "px";
      popup.style.maxHeight = Math.max(72, box.top - 12) + "px";
      list.style.maxHeight = Math.max(32, box.top - 60) + "px";
      (list.querySelector('[aria-selected="true"]') || list.querySelector("button:not(:disabled)"))?.focus();
    };
    const show = () => {
      for (const tab of tabs.children) {
        const selected = tab.dataset.vendor === active;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
      }
      list.replaceChildren();
      for (const model of models.filter(item => modelVendor(item) === active)) {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "model-picker-option";
        option.dataset.value = model;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(model === selectedModel));
        option.textContent = modelOptionLabel(model);
        option.disabled = Boolean(locked && modelRoute(model) !== locked && model !== current);
        option.addEventListener("click", event => {
          event.stopPropagation();
          if (option.disabled) return;
          selectedModel = model;
          control.value = model;
          control.textContent = modelOptionLabel(model);
          control.title = modelOptionLabel(model);
          active = modelVendor(model);
          control.dispatchEvent(new Event("change"));
          close(true);
        });
        list.append(option);
      }
    };
    for (const [vendor, name] of MODEL_VENDORS) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "model-vendor-tab";
      tab.dataset.vendor = vendor;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", list.id);
      tab.textContent = name;
      tab.disabled = !models.some(model => modelVendor(model) === vendor && (!locked || modelRoute(model) === locked || model === current));
      tab.addEventListener("click", event => {
        event.stopPropagation();
        if (tab.disabled || control.disabled) return;
        active = vendor;
        show();
        list.querySelector("button:not(:disabled)")?.focus();
      });
      tab.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const enabled = [...tabs.children].filter(item => !item.disabled);
        const index = enabled.indexOf(tab);
        const next = event.key === "Home" ? enabled[0] : event.key === "End" ? enabled.at(-1)
          : enabled[(index + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length];
        next?.click();
        next?.focus();
      });
      tabs.append(tab);
    }
    control.textContent = selectedModel ? modelOptionLabel(selectedModel) : t("preset.unconfigured");
    control.title = selectedModel ? modelOptionLabel(selectedModel) : "";
    control.addEventListener("click", () => popup.hidden ? open() : close(false));
    popup.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); return; }
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) || !event.target.classList.contains("model-picker-option")) return;
      event.preventDefault();
      const enabled = [...list.querySelectorAll("button:not(:disabled)")];
      const index = enabled.indexOf(event.target);
      const next = event.key === "Home" ? enabled[0] : event.key === "End" ? enabled.at(-1)
        : enabled[(index + (event.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length];
      next?.focus();
    });
    wrapper.addEventListener("focusout", event => {
      if (!wrapper.contains(event.relatedTarget)) close(false);
    });
    show();
    popup.append(tabs, list);
    wrapper.append(control, popup);
  }

  function agentSettingsApplyError(values) {
    const nextOwn = values?.[state.role === "main" ? "main" : state.role] || {};
    const nextModel = nextOwn.model || state.model || "";
    const nextReasoning = nextOwn.reasoningEffort || state.reasoning || "medium";
    const capabilities = currentCapabilities();
    const started = hasStartedModelConversation();
    const locked = capabilities.sessionProvider;
    if (locked && modelRoute(nextModel) !== locked) return t("ui.model.provider.fixed");
    if (started && capabilities.model !== true && nextModel !== state.model) return t("ui.model.change.unavailable.active.chat");
    if (started && capabilities.reasoning !== true && nextReasoning !== (state.reasoning || "medium")) return t("ui.reasoning.change.unavailable.active.chat");
    return "";
  }

  function applyAgentSettingsToChat(values, scope, name) {
    const error = agentSettingsApplyError(values);
    const status = document.getElementById("agent-preset-status");
    if (error) { status.hidden = false; status.textContent = error; return false; }
    const nextOwn = values?.[state.role === "main" ? "main" : state.role] || {};
    state.model = nextOwn.model || state.model || settingOptions.model.find(Boolean);
    state.reasoning = nextOwn.reasoningEffort || state.reasoning || "medium";
    state.agentFastModes = normalizeAgentFastModes(values?.fastByRoleModel, values?.fastByModel);
    if (nextOwn.model) state.fastMode = agentFastMode("main", nextOwn.model, nextOwn.fast);
    if (state.role === "main") state.agentModels = {
      ...state.agentModels,
      ...semanticModelSettings(values),
      ...(values.work ? {work: {...values.work, fast: agentFastMode("work", values.work.model, values.work.fast)}} : {}),
      ...(values.workLight || values.work ? {workLight: {...(values.work || {}), ...(values.workLight || {}), fast: agentFastMode("workLight", values.workLight?.model || values.work?.model, values.workLight?.fast ?? values.work?.fast)}} : {}),
      ...(values.verification ? {verification: {...values.verification, fast: agentFastMode("verification", values.verification.model, values.verification.fast)}} : {}),
      ...Object.fromEntries(["explore", "scribe"].filter(role => values[role] || values.workLight || values.work).map(role => {
        const merged = {...(values.work || {}), ...(values.workLight || {}), ...(values[role] || {})};
        return [role, {...merged, fast: agentFastMode(role, merged.model, merged.fast)}];
      })),
      // The set's explicit Resolver, or the provider default when the set has none.
      ...(() => {
        const own = values.resolver || {};
        const merged = own.model ? own : { ...(resolverDefault((values.work || values.main)?.model) || {}), ...own };
        return merged.model ? { resolver: { ...merged, fast: agentFastMode("resolver", merged.model, merged.fast) } } : {};
      })()
    };
    state.agentSettingsScope = scope;
    state.agentSettingsSet = name;
    status.textContent = "";
    status.hidden = true;
    persist();
    saveComposerSettings();
    updateModeControls();
    return true;
  }

  function renderAgentDefaults() {
    const container = document.getElementById("agent-default-fields");
    const scopeControl = document.getElementById("agent-default-scope");
    if (!container || !scopeControl) return;
    const settings = state.agentDefaults || {};
    if (!settings.projectAvailable && scopeControl.value === "project") scopeControl.value = "chat";
    const projectOption = scopeControl.querySelector('option[value="project"]');
    if (projectOption) projectOption.disabled = !settings.projectAvailable;
    const scope = scopeControl.value;
    if (scope === "chat") return; // Chat overrides are the model menu's own rows.
    container.replaceChildren();
    container.classList.add("aligned-settings");
    renderAgentPresets();
    const selected = (settings.presets || []).find(preset => preset.scope === scope && preset.name === document.getElementById("agent-preset-select").value);
    const values = selected?.settings || {};
    const columns = document.createElement("div");
    columns.className = "agent-settings-columns";
    columns.setAttribute("aria-hidden", "true");
    for (const key of ["ui.agent", "ui.model", "ui.reasoning", "ui.fast"]) {
      const column = document.createElement("span"); column.textContent = t(key); columns.append(column);
    }
    container.append(columns);
    for (const role of ["main", "router", "editor", "resolver", "work", "workLight", "explore", "scribe", "verification"]) {
      const row = document.createElement("div"); row.className = "agent-model-row";
      row.dataset.agentRole = role;
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", t("ui.role." + role));
      const heading = document.createElement("strong"); heading.textContent = t("ui.role." + role); heading.className = "agent-model-name"; heading.prepend(createAgentRoleIcon(role)); row.append(heading);
      for (const field of ["model", "reasoningEffort", "fast"]) {
        // Unset optional profiles show the value they inherit (Worker from Expert, Explorer/Scribe from Worker).
        const inherited = name => {
          if (SEMANTIC_ROLES.includes(role)) return semanticModelSettings(values)[role][name] ?? "";
          for (let r = role; r; r = ROLE_FALLBACK[r]) if (values?.[r]?.[name]) return values[r][name];
          // An unset Resolver shows the provider default it will use (explicit fields above always win).
          if (role === "resolver" && !values?.resolver?.model) return resolverDefault((values?.work || values?.main)?.model)?.[name] || "";
          return "";
        };
        const selectedModel = inherited("model");
        const current = field === "fast" ? modelFastModeFromSettings(values, role, selectedModel, SEMANTIC_ROLES.includes(role) ? inherited(field) : values?.[role]?.fast) : inherited(field);
        if (field === "fast" && (!selectedModel || modelRoute(selectedModel) !== "codex")) { row.append(createFastPlaceholder()); continue; }
        row.append(createAgentSettingControl(role, t("ui.role." + role), field, current, value => {
          const nextSettings = field === "fast"
            ? {...(values || {}), fastByRoleModel: {...values?.fastByRoleModel, [role]: {...values?.fastByRoleModel?.[role], [selectedModel]: value === true}}}
            : {...(values || {}), [role]: {...(SEMANTIC_ROLES.includes(role) ? semanticModelSettings(values)[role] : values?.[role] || {}), [field]: value}};
          if (selected) {
            selected.settings = nextSettings;
            if (field === "fast") autoSavePresetFast(role, selectedModel, value === true);
            else autoSavePresetField(role, field, value);
          }
          renderAgentDefaults();
        }, false));
      }
      container.append(row);
    }
    if (agentPresetBusy || !selected || selected.builtIn) for (const control of container.querySelectorAll("input, select, button")) control.disabled = true;
  }

  function autoSavePresetField(role, field, value) {
    if (!settingsEditor) return;
    const name = document.getElementById("agent-preset-select").value;
    if (!name) return;
    vscode.postMessage({type: "agent.preset.field", scope: document.getElementById("agent-default-scope").value, name, role, field, value});
  }
  function autoSavePresetFast(role, model, value) {
    if (!settingsEditor) return;
    const name = document.getElementById("agent-preset-select").value;
    if (!name || !model) return;
    vscode.postMessage({type: "agent.preset.fast", scope: document.getElementById("agent-default-scope").value, name, role: agentSettingRole(role), model, value});
  }
  function modelFastModeFromSettings(settings, role, model, fallback = false) {
    return model && typeof settings?.fastByRoleModel?.[role]?.[model] === "boolean" ? settings.fastByRoleModel[role][model] : fallback === true;
  }
  function createFastPlaceholder() {
    const placeholder = document.createElement("div");
    placeholder.className = "agent-fast-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    return placeholder;
  }
  let agentPresetBusy = false;
  let settingsEditor = false;
  let pendingPresetName = "";
  let pendingPresetAction = "";
  function renderAgentPresets() {
    const select = document.getElementById("agent-preset-select");
    const scope = "global"; // Single set library; scope is retained only for wire compatibility.
    const presets = (state.agentDefaults?.presets || []).filter(preset => preset.scope === scope);
    const desired = pendingPresetName || (!settingsEditor ? (state.agentSettingsScope === "global" ? state.agentSettingsSet : "") : select.value);
    const selected = presets.some(preset => preset.name === desired) ? desired : settingsEditor ? (presets.some(preset => preset.name === select.value) ? select.value : presets.find(preset => preset.isDefault)?.name || presets[0]?.name || "") : "";
    select.replaceChildren();
    const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = t(settingsEditor ? "preset.choose" : "preset.chat"); select.append(placeholder);
    for (const preset of presets) {
      const option = document.createElement("option"); option.value = preset.name; option.textContent = preset.name + (preset.isDefault ? " · " + t("preset.project.default") : "");
      const error = !settingsEditor ? (currentCapabilities().sessionProvider ? t("preset.selection.bound") : agentSettingsApplyError(preset.settings || {})) : "";
      option.disabled = Boolean(error);
      if (error) option.title = error;
      select.append(option);
    }
    select.value = Array.from(select.options).some(option => option.value === selected) ? selected : "";
    if (select.value === pendingPresetName) pendingPresetName = "";
    select.disabled = agentPresetBusy;
    const selectedPreset = presets.find(preset => preset.name === select.value);
    document.getElementById("agent-preset-delete").disabled = agentPresetBusy || !select.value || selectedPreset?.builtIn === true;
    const defaultButton = document.getElementById("agent-preset-default");
    defaultButton.disabled = agentPresetBusy || !select.value || !state.agentDefaults?.projectAvailable || selectedPreset?.isDefault === true;
    defaultButton.setAttribute("aria-pressed", String(selectedPreset?.isDefault === true));
    const rename = document.getElementById("agent-preset-rename");
    rename.querySelector("summary").setAttribute("aria-disabled", String(agentPresetBusy || !select.value || selectedPreset?.builtIn === true));
    document.getElementById("agent-preset-rename-name").disabled = agentPresetBusy || !select.value || selectedPreset?.builtIn === true;
    document.getElementById("agent-preset-rename-save").disabled = agentPresetBusy || !select.value || selectedPreset?.builtIn === true || !document.getElementById("agent-preset-rename-name").value.trim();
    document.getElementById("agent-preset-save").disabled = agentPresetBusy || !select.value || !document.getElementById("agent-preset-name").value.trim();
    document.getElementById("agent-preset-name").disabled = agentPresetBusy;
    document.getElementById("agent-default-scope").disabled = agentPresetBusy;
  }
  function performPresetAction(action) {
    if (agentPresetBusy) return;
    if (!settingsEditor && action !== "apply") return;
    const name = document.getElementById(action === "save" ? "agent-preset-name" : "agent-preset-select").value.trim();
    if (!name && !settingsEditor && action === "apply") {
      state.agentSettingsScope = "chat";
      state.agentSettingsSet = "Chat";
      persist(); saveComposerSettings(); updateModeControls();
      renderModelSettings(modelMenu, true);
      return;
    }
    if (!name) return;
    const sourceName = document.getElementById("agent-preset-select").value;
    const selectedPreset = state.agentDefaults?.presets?.find(item => item.name === sourceName);
    if (settingsEditor && ["rename", "delete", "update"].includes(action) && selectedPreset?.builtIn) return;
    const scope = "global"; // Single set library; scope is retained only for wire compatibility.
    if (settingsEditor && action === "apply") { renderAgentDefaults(); return; }
    if (action === "apply") {
      const preset = state.agentDefaults?.presets?.find(item => item.scope === scope && item.name === name);
      if (!preset) return;
      const error = !settingsEditor ? (currentCapabilities().sessionProvider ? t("preset.selection.bound") : agentSettingsApplyError(preset.settings || {})) : "";
      if (error) {
        const status = document.getElementById("agent-preset-status"); status.hidden = false; status.textContent = error;
        return;
      }
    }
    const newName = action === "rename" ? document.getElementById("agent-preset-rename-name").value.trim() : "";
    if (action === "rename" && !newName) return;
    if (action === "save" || action === "update" || action === "apply" || action === "rename") pendingPresetName = newName || name;
    pendingPresetAction = action;
    agentPresetBusy = true;
    const status = document.getElementById("agent-preset-status"); status.hidden = false; status.textContent = t("preset.busy");
    renderAgentDefaults();
    renderAgentPresets();
    if (!settingsEditor) saveComposerSettings();
    vscode.postMessage({type: "agent.preset", action: settingsEditor ? action : "copy", scope, name, ...(newName ? {newName} : {}), ...(action === "save" ? {sourceName} : {})});
  }
  for (const action of ["save", "delete", "default"]) document.getElementById("agent-preset-" + action).addEventListener("click", () => performPresetAction(action));
  document.getElementById("agent-preset-name").addEventListener("input", renderAgentPresets);
  document.getElementById("agent-preset-rename-name").addEventListener("input", renderAgentPresets);
  document.getElementById("agent-preset-rename").addEventListener("toggle", event => {
    if (!event.currentTarget.open) return;
    const select = document.getElementById("agent-preset-select");
    const preset = (state.agentDefaults?.presets || []).find(item => item.scope === document.getElementById("agent-default-scope").value && item.name === select.value);
    if (!preset || preset.builtIn || agentPresetBusy) { event.currentTarget.open = false; return; }
    if (!document.getElementById("agent-preset-rename-name").value.trim()) document.getElementById("agent-preset-rename-name").value = preset.name;
    renderAgentPresets();
  });
  document.getElementById("agent-preset-rename-save").addEventListener("click", () => performPresetAction("rename"));
  document.getElementById("agent-preset-select").addEventListener("change", () => performPresetAction("apply"));

  document.getElementById("agent-default-scope")?.addEventListener("change", event => {
    document.getElementById("agent-preset-select").value = "";
    if (host.openSettingId !== "model") { renderAgentDefaults(); return; }
    renderModelSettings(modelMenu, true);
    event.currentTarget.focus(); // Re-rendering moves the select; keep keyboard focus on it.
  });

  function createAgentRoleIcon(role) {
    const paths = {
      main: "M4 5h16v11H9l-5 4V5Zm4 4h8m-8 3h5",
      router: "M12 3v7M5 21v-7h14v7M12 10v4M2 18l3 3 3-3m8 0 3 3 3-3",
      editor: "m4 16 12-12 4 4L8 20H4v-4Zm10-10 4 4M12 20h8",
      work: "M9 7V4h6v3M3 7h18v13H3V7Zm0 5h18m-11 0v3h4v-3",
      workLight: "M9 7V4h6v3M3 7h18v13H3V7Zm5 7h8",
      explore: "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm4.7 11.2L20 20",
      scribe: "M6 3h9l4 4v14H6V3Zm9 0v4h4M9 12h7m-7 4h5",
      verification: "M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4Zm-4 9 3 3 5-6",
      resolver: "M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.1-.6-.6-2.1 2.5-2.5Z"
    };
    return createModeIcon(paths[role] || paths.main, "agent-role-icon");
  }

  // eslint-disable-next-line no-unused-vars -- tests/unit/structure.test.mjs asserts this source text.
  function appendFastSetting(menu) {
    menu.append(fastModeSetting);
  }

  function renderModelSettings(menu, _preserveScope = false, globalEditor = false) {
    if (state.role === "main") state.agentModels = {...state.agentModels, ...currentSemanticModels()};
    const changedEditor = settingsEditor !== globalEditor;
    settingsEditor = globalEditor;
    if (changedEditor) document.getElementById("agent-preset-select").value = "";
    // Scope and default controls are persistent nodes; park them so they stay in the document.
    document.getElementById("agent-scope-parts").append(document.getElementById("agent-scope-row"), document.getElementById("agent-defaults-content"));
    document.getElementById("agent-defaults-content").append(document.getElementById("agent-preset-content"));
    document.getElementById("agent-scope-parts").append(document.getElementById("agent-preset-picker"), document.getElementById("agent-preset-create"), document.getElementById("agent-preset-rename"), document.getElementById("agent-preset-delete"), document.getElementById("agent-preset-default"));
    menu.replaceChildren();
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", t("ui.models.and.reasoning"));
    const header = document.createElement("div");
    header.className = "agent-settings-heading";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "agent-settings-close";
    close.setAttribute("aria-label", t("ui.close.agent.settings"));
    close.append(createModeIcon("m6 6 12 12M18 6 6 18", "agent-settings-close-icon"));
    close.addEventListener("click", function () { closeSettingMenu(true); });
    const scopeControl = document.getElementById("agent-default-scope");
    scopeControl.replaceChildren();
    const option = document.createElement("option"); option.value = globalEditor ? "global" : "chat";
    scopeControl.append(option);
    scopeControl.value = option.value;
    document.getElementById("agent-scope-row").hidden = true;
    close.hidden = globalEditor;
    header.append(document.getElementById("agent-preset-picker"));
    if (globalEditor) header.append(document.getElementById("agent-preset-create"), document.getElementById("agent-preset-rename"), document.getElementById("agent-preset-delete"), document.getElementById("agent-preset-default"));
    header.append(close);
    menu.classList.add("aligned-settings");
    menu.append(header);
    if (state.role !== "main" && state.capturedRun) {
      const captured = document.createElement("div");
      captured.className = "agent-captured-run";
      captured.textContent = t("ui.captured.run.model") + " · " + state.capturedRun.runId + " · " + (state.capturedRun.model || t("flow.model.unavailable"));
      menu.append(captured);
    }
    renderAgentPresets();
    if (scopeControl.value !== "chat") {
      menu.append(document.getElementById("agent-defaults-content"));
      renderAgentDefaults();
      return;
    }
    const columns = document.createElement("div");
    columns.className = "agent-settings-columns";
    columns.setAttribute("aria-hidden", "true");
    for (const text of [t("ui.agent"), t("ui.model"), t("ui.reasoning"), t("ui.fast")]) {
      const column = document.createElement("span");
      column.textContent = text;
      columns.append(column);
    }
    menu.append(columns);
    const roles = state.role === "main" ? [["main", t("ui.role.main")], ["router", t("ui.role.router")], ["editor", t("ui.role.editor")], ["resolver", t("ui.role.resolver")], ["work", t("ui.role.work")], ["workLight", t("ui.role.workLight")], ["explore", t("ui.role.explore")], ["scribe", t("ui.role.scribe")], ["verification", t("ui.role.verification")]] : [["main", state.role === "work" ? t("ui.work") : t("ui.verification.role")]];
    for (const [role, originalLabel] of roles) {
      const label = host.conductorUI?.roleLabel?.(role) || originalLabel;
      const row = document.createElement("div");
      row.className = "agent-model-row";
      row.dataset.agentRole = role;
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", label);
      const legend = document.createElement("strong");
      legend.className = "agent-model-name";
      legend.textContent = state.role !== "main" && state.capturedRun ? t("ui.next.message.model") : label;
      legend.prepend(createAgentRoleIcon(state.role === "main" ? role : state.role));
      row.append(legend);
      for (const field of ["model", "reasoningEffort", "fast"]) {
        const own = role === "main" ? (field === "model" ? state.model : field === "reasoningEffort" ? state.reasoning : state.fastMode) : state.agentModels?.[role]?.[field];
        // Optional Work profiles start from their fallback role (Worker from Expert, Explorer/Scribe from Worker), never from Main's model.
        const current = field === "fast" ? effectiveAgentValue(role, field) : own || effectiveAgentValue(role, field) || inheritedAgentValue(role, field);
        const selectedModel = field === "model" ? current : effectiveAgentValue(role, "model") || inheritedAgentValue(role, "model");
        if (field === "fast" && (!selectedModel || modelRoute(selectedModel) !== "codex")) { row.append(createFastPlaceholder()); continue; }
        row.append(createAgentSettingControl(role, label, field, current, value => {
          state.agentSettingsScope = "chat";
          state.agentSettingsSet = "Chat";
          if (field === "fast") setAgentFastMode(role, selectedModel, value === true);
          else if (role === "main") {
            state[field === "reasoningEffort" ? "reasoning" : "model"] = value;
            if (field === "model") state.fastMode = agentFastMode(role, value);
          } else {
            state.agentModels = { ...state.agentModels, [role]: { ...state.agentModels?.[role], [field]: value || undefined } };
            if (field === "model") state.agentModels[role].fast = agentFastMode(role, value);
          }
          updateModeControls();
          persist();
          saveComposerSettings();
          if ((field === "model" || field === "fast") && host.openSettingId === "model") renderModelSettings(modelMenu, true);
        }, !SEMANTIC_ROLES.includes(role)));
      }
      if (state.agentSettingsScope === "global" && state.agentSettingsSet) {
        for (const control of row.querySelectorAll("input, button, select")) control.disabled = true;
      }
      menu.append(row);
    }
    menu.append(document.getElementById("agent-preset-content"));
  }

  // The Human's per-project periodic documents check; each check is a read-only Explorer report.
  function createDocsAuditSetting() {
    const row = document.createElement("div");
    row.className = "agent-permissions-row";
    const legend = document.createElement("div");
    legend.className = "agent-permissions-heading";
    const name = document.createElement("strong");
    name.textContent = t("ui.docs.audit");
    legend.append(name);
    const select = document.createElement("select");
    select.dataset.setting = "docs-audit";
    select.setAttribute("aria-label", t("ui.docs.audit"));
    for (const value of ["off", "daily", "weekly"]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = t("ui.docs.audit." + value);
      option.selected = value === (state.docsAuditInterval || "off");
      select.append(option);
    }
    const help = document.createElement("p");
    help.id = "docs-audit-description";
    help.textContent = t("ui.docs.audit.description");
    select.setAttribute("aria-describedby", help.id);
    select.addEventListener("change", function () {
      state.docsAuditInterval = select.value;
      vscode.postMessage({ type: "docsAudit.set", interval: select.value });
    });
    row.append(legend, select, help);
    return row;
  }

  function renderGeneralSettings() {
    const menu = document.getElementById("general-permissions");
    menu.replaceChildren();
    if (state.role === "main") {
      const row = document.createElement("div");
      row.className = "agent-permissions-row";
      const legend = document.createElement("div");
      legend.className = "agent-permissions-heading";
      const name = document.createElement("strong");
      name.textContent = t("ui.permissions");
      legend.append(name);
      const select = document.createElement("select");
      select.dataset.setting = "permissions";
      select.setAttribute("aria-label", t("ui.execution.permissions"));
      for (const value of settingOptions.execution) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = executionModeName(value);
        option.selected = value === (state.executionMode ?? "cli-default");
        select.append(option);
      }
      const help = document.createElement("p");
      help.id = "agent-permissions-description";
      select.setAttribute("aria-describedby", help.id);
      const explain = () => { help.textContent = executionModeExplanation(select.value); help.hidden = !help.textContent; };
      explain();
      select.disabled = state.running;
      select.addEventListener("change", function () {
        if (state.running) return;
        state.executionMode = select.value;
        vscode.postMessage({ type: "execution.select", mode: select.value });
        explain(); renderStatusBar(); persist(); saveComposerSettings();
      });
      row.append(legend, select, help);
      menu.append(row);
      menu.append(createDocsAuditSetting());
    }
    if (state.role === "main") renderModelSettings(document.getElementById("global-agent-settings"), true, true);
    host.chatProviders.renderProviderSettings();
  }

  return {
    get agentPresetBusy() { return agentPresetBusy; },
    set agentPresetBusy(value) { agentPresetBusy = value; },
    get pendingPresetName() { return pendingPresetName; },
    set pendingPresetName(value) { pendingPresetName = value; },
    get pendingPresetAction() { return pendingPresetAction; },
    set pendingPresetAction(value) { pendingPresetAction = value; },
    applyAgentSettingsToChat, renderAgentDefaults, renderAgentPresets, renderModelSettings,
    effectiveDelegatedModels, effectiveChatModels, effectiveAgentValue, renderGeneralSettings, modelOptionLabel
  };
};
