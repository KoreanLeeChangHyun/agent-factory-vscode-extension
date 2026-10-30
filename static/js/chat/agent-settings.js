globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.agentSettings = function (host) {
  "use strict";

  const {
    state, t, fastModeButton, currentCapabilities, settingOptions, reasoningDisplayLabel, createId,
    uiLocale, normalizeAgentFastModes, persist, saveComposerSettings, updateModeControls, vscode,
    modelMenu, createModeIcon, executionModeName,
    executionModeExplanation, renderStatusBar
  } = host;

  // Preset and scope controls are persistent nodes that move between menus. Keep a reference to each, so one detached
  // by another re-render is re-attached on the next render instead of becoming null (observed: renderAgentPresets
  // failed on a null #agent-preset-select). The first fallback is logged so the detaching path can be found.
  const PERSISTENT_IDS = ["agent-scope-parts", "agent-scope-row", "agent-defaults-content", "agent-preset-content", "agent-preset-picker", "agent-preset-select", "agent-preset-create", "agent-preset-rename", "agent-preset-delete", "agent-preset-default", "agent-default-scope", "agent-default-fields", "agent-preset-status", "agent-preset-name", "agent-preset-rename-name"];
  const persistentNodes = new Map();
  let detachedLogged = false;
  function presetNode(id) {
    const attached = document.getElementById(id);
    if (attached) { persistentNodes.set(id, attached); return attached; }
    const kept = persistentNodes.get(id) || null;
    if (kept && !detachedLogged) {
      detachedLogged = true;
      try { vscode.postMessage({ type: "client.log", level: "warn", event: "settings.node.detached", detail: id }); } catch {}
    }
    return kept;
  }
  for (const id of PERSISTENT_IDS) presetNode(id);

  function agentSettingRole(role) {
    return role === "main" ? state.role || "main" : role;
  }
  // Optional Work profiles start from another role's settings until they have their own.
  const ROLE_FALLBACK = { workLight: "work", explore: "workLight", scribe: "workLight" };
  // The Designer makes images, so it has no fallback and takes only OpenAI or Google models (Human request 2026-10-21,
  // message c1c85ffb): Anthropic models have no image generator.
  const DELEGATED_ROLES = ["work", "workLight", "verification", "explore", "scribe", "designer"];
  const IMAGE_ROLES = ["designer"];
  const SEMANTIC_ROLES = ["router", "editor"];
  // Same rule as semanticDefaultModel in src/core/config/agent-settings.ts: an unset Router/Editor uses the
  // provider's fast, affordable model, not the main model; GPT-6 Luna takes its Fast tier by default.
  function semanticDefaultModel(main) {
    const model = main?.model || "";
    if (/^(gpt-|codex-)/.test(model)) return {model: "gpt-6-luna", reasoningEffort: "low", fast: true};
    if (model.startsWith("claude-")) return {model: "claude-haiku-5-5", fast: false};
    return {...main};
  }
  function semanticModelSettings(values) {
    return Object.fromEntries(SEMANTIC_ROLES.map(role => {
      const own = values?.[role] || {};
      const copied = own.model ? {...own} : {...semanticDefaultModel(values?.main), ...own};
      const mainFast = !own.model && copied.model === values?.main?.model ? values?.fastByRoleModel?.main?.[copied.model] : undefined;
      return [role, {...copied, fast: values?.fastByRoleModel?.[role]?.[copied.model] ?? own.fast ?? mainFast ?? copied.fast ?? false}];
    }));
  }
  // Same rule as directProfileModel in src/core/config/agent-settings.ts: performer (direct) mode has its own row,
  // and a set without one starts from a copy of the Conductor's (Human request 2026-10-19, message 82b9a0a9).
  function directModelSettings(values) {
    const own = values?.direct || {};
    const copied = own.model ? {...own} : {...values?.main, ...own};
    const model = copied.model;
    const fast = (model ? values?.fastByRoleModel?.direct?.[model] ?? (own.model ? undefined : values?.fastByRoleModel?.main?.[model]) : undefined) ?? copied.fast;
    return {...(model ? {model} : {}), ...(copied.reasoningEffort ? {reasoningEffort: copied.reasoningEffort} : {}), ...(typeof fast === "boolean" ? {fast} : {})};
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
    // The host copies the Conductor's settings into a chat's direct row once; this covers only a chat not yet copied.
    if (role === "direct" && !state.agentModels?.direct) return field === "fast" ? effectiveAgentValue("main", "fast") : effectiveAgentValue("main", field);
    const own = role === "main" ? (field === "model" ? state.model : field === "reasoningEffort" ? state.reasoning : state.fastMode) : state.agentModels?.[role]?.[field];
    if (role === "resolver" && field !== "fast" && !own) {
      const fallback = state.agentModels?.resolver?.model ? undefined : resolverDefault(state.agentModels?.work?.model || state.model);
      return fallback?.[field] || "";
    }
    if (field !== "fast") return own || "";
    const model = role === "main" ? state.model : state.agentModels?.[role]?.model || inheritedAgentValue(role, "model");
    return agentFastMode(role, model, own);
  }
  /**
   * The Conductor and performer (direct) mode keep separate settings, independent of every delegated profile
   * (Human requests 2026-10-19, messages d161092a and 82b9a0a9). Direct settings can select any offered provider;
   * the host continues the conversation on that provider when the existing session uses another one.
   */
  function sessionAgentValue(field, performer) {
    if (performer && state.role === "main") return effectiveAgentValue("direct", field);
    return field === "fast" ? state.fastMode : effectiveAgentValue("main", field);
  }
  // Capabilities of the bound Conductor session must not strip another provider's direct settings.
  function sessionSupports(field, performer) {
    if (performer && state.role === "main") return field !== "fast" || modelRoute(sessionAgentValue("model", true)) === "codex";
    return currentCapabilities()[field] === true;
  }
  /** The composer's Fast switch edits the settings of the mode the next message runs with, never the other mode's. */
  function setSessionFast(performer, enabled) {
    if (performer && state.role === "main") {
      setDirectRow();
      setAgentFastMode("direct", effectiveAgentValue("direct", "model"), enabled === true);
    } else state.fastMode = enabled === true;
  }
  // Materialize the copied direct row before its first own edit, so the Conductor's later edits never change it.
  function setDirectRow() {
    if (state.role !== "main" || state.agentModels?.direct) return;
    state.agentModels = {...state.agentModels, direct: {
      ...(state.model ? {model: state.model} : {}), ...(state.reasoning ? {reasoningEffort: state.reasoning} : {}), fast: state.fastMode === true}};
  }
  function effectiveDelegatedModels() {
    return Object.fromEntries(DELEGATED_ROLES.map(role => {
      // Explorer and Scribe send the Worker's settings until they have their own.
      const inherit = role === "explore" || role === "scribe";
      const model = effectiveAgentValue(role, "model") || (inherit ? inheritedAgentValue(role, "model") : "");
      const candidates = registeredCandidates(role);
      return [role, {
        model: model || undefined,
        reasoningEffort: effectiveAgentValue(role, "reasoningEffort") || (inherit ? inheritedAgentValue(role, "reasoningEffort") : "") || undefined,
        ...(model && modelRoute(model) === "codex" ? { fast: effectiveAgentValue(role, "fast") } : {}),
        // Registered candidates go with the role; Main chooses among them when the selection says so.
        ...(candidates.length > 1 ? { candidates: candidates.map(item => ({ model: item.model,
          ...(item.reasoningEffort ? { reasoningEffort: item.reasoningEffort } : {}),
          ...(modelRoute(item.model) === "codex" ? { fast: item.fast === true } : {}) })),
        selection: state.agentModels?.[role]?.selection === "fixed" ? "fixed" : "conductor" } : {})
      }];
    }));
  }

  /*
   * A delegated role keeps its own model as its first (default) candidate and may register more, each with its own
   * effort and Fast (Human request 2026-10-19, message a21da853). Without more candidates the role is exactly as before.
   */
  const candidateDrafts = {};
  function registeredCandidates(role) {
    const own = state.agentModels?.[role];
    const extra = (own?.candidates || []).slice(1).filter(item => item?.model);
    if (!extra.length) return [];
    const model = effectiveAgentValue(role, "model") || inheritedAgentValue(role, "model");
    const primary = { model, reasoningEffort: effectiveAgentValue(role, "reasoningEffort") || inheritedAgentValue(role, "reasoningEffort") || undefined, fast: effectiveAgentValue(role, "fast") === true };
    return model ? [primary, ...extra] : extra;
  }
  function saveCandidates(role, extra, selection) {
    const own = { ...state.agentModels?.[role] };
    const kept = extra.filter(item => item?.model);
    if (!kept.length) { delete own.candidates; delete own.selection; }
    else {
      const model = own.model || effectiveAgentValue(role, "model") || inheritedAgentValue(role, "model");
      // The role row is the first candidate; an inherited model becomes the role's own once candidates are added.
      if (model && !own.model) Object.assign(own, { model, reasoningEffort: own.reasoningEffort || inheritedAgentValue(role, "reasoningEffort") || undefined });
      own.candidates = [{ model, reasoningEffort: own.reasoningEffort, fast: effectiveAgentValue(role, "fast") === true }, ...kept];
      own.selection = selection || own.selection || "conductor";
    }
    state.agentModels = { ...state.agentModels, [role]: own };
    state.agentSettingsScope = "chat";
    state.agentSettingsSet = "Chat";
    persist();
    saveComposerSettings();
  }
  function syncPrimaryCandidate(role) {
    const extra = (state.agentModels?.[role]?.candidates || []).slice(1);
    if (extra.length) saveCandidates(role, extra.filter(item => item.model !== state.agentModels[role].model));
  }
  function candidateIcon(path, className) {
    return createModeIcon(path, className);
  }
  function createCandidateAdd(role, label, locked) {
    const add = document.createElement("button");
    add.type = "button";
    add.className = "agent-candidate-add";
    add.dataset.agentRole = role;
    add.append(candidateIcon("M12 5v14M5 12h14", "agent-candidate-icon"));
    add.setAttribute("aria-label", label + " " + t("ui.model.candidate.add"));
    add.title = t("ui.model.candidate.add");
    add.disabled = locked || (candidateDrafts[role] || 0) > 0;
    add.addEventListener("click", event => {
      // Re-rendering removes the clicked button, so the click must not reach the outside-click handler.
      event.stopPropagation();
      candidateDrafts[role] = (candidateDrafts[role] || 0) + 1;
      if (host.openSettingId === "model") renderModelSettings(modelMenu, true);
      [...modelMenu.querySelectorAll(`.agent-model-candidate[data-agent-role="${role}"]`)].at(-1)?.querySelector('button[data-field="model"]')?.focus();
    });
    return add;
  }
  function renderCandidateRows(section, role, label, locked) {
    const own = state.agentModels?.[role] || {};
    const extra = (own.candidates || []).slice(1);
    const drafts = candidateDrafts[role] || 0;
    const rows = [...extra, ...Array.from({ length: drafts }, () => ({}))];
    const rerender = () => { if (host.openSettingId === "model") renderModelSettings(modelMenu, true); };
    const available = new Set(settingOptions.model.filter(Boolean));
    rows.forEach((candidate, index) => {
      const draft = index >= extra.length;
      const name = t("ui.model.candidate.label", String(index + 2));
      const row = document.createElement("div");
      row.className = "agent-model-row agent-model-candidate";
      row.dataset.agentRole = role;
      row.dataset.candidate = String(index + 1);
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", label + " " + name);
      const unavailable = Boolean(candidate.model) && !available.has(candidate.model);
      row.dataset.unavailable = String(unavailable);
      const legend = document.createElement("span");
      legend.className = "agent-model-name agent-candidate-name";
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "agent-candidate-remove";
      remove.setAttribute("aria-label", label + " " + name + " " + t("ui.model.candidate.remove"));
      remove.title = t("ui.model.candidate.remove");
      remove.append(candidateIcon("m6 6 12 12M18 6 6 18", "agent-candidate-icon"));
      // Re-rendering removes the clicked button, so the click must not reach the outside-click handler.
      remove.addEventListener("click", event => {
        event.stopPropagation();
        if (draft) candidateDrafts[role] = Math.max(0, drafts - 1);
        else saveCandidates(role, extra.filter((_item, position) => position !== index));
        updateModeControls();
        rerender();
      });
      const text = document.createElement("span");
      text.textContent = name;
      legend.append(remove, text);
      if (unavailable) {
        const note = document.createElement("span");
        note.className = "agent-candidate-unavailable";
        note.textContent = t("ui.model.candidate.unavailable");
        legend.append(note);
        row.title = t("ui.model.candidate.unavailable.hint");
      }
      row.append(legend);
      const update = (field, value) => {
        if (draft) {
          if (field !== "model" || !value) return;
          candidateDrafts[role] = Math.max(0, drafts - 1);
          const used = [state.agentModels?.[role]?.model || effectiveAgentValue(role, "model") || inheritedAgentValue(role, "model"), ...extra.map(item => item.model)];
          // A new candidate starts with the role's effort; its own effort and Fast are then edited apart.
          const effort = state.agentModels?.[role]?.reasoningEffort || effectiveAgentValue(role, "reasoningEffort") || inheritedAgentValue(role, "reasoningEffort") || "medium";
          if (!used.includes(value)) saveCandidates(role, [...extra, { model: value, reasoningEffort: effort, fast: false }]);
        } else {
          const next = extra.map((item, position) => position !== index ? item
            : field === "model" ? { ...item, model: value } : { ...item, [field]: field === "fast" ? value === true : value || undefined });
          // A model already registered for this role is not added twice.
          if (field === "model" && (next.filter(item => item.model === value).length > 1 || value === state.agentModels?.[role]?.model)) { rerender(); return; }
          saveCandidates(role, next);
        }
        updateModeControls();
        if (field !== "reasoningEffort") rerender();
      };
      for (const field of ["model", "reasoningEffort", "fast"]) {
        if (field === "fast" && (!candidate.model || modelRoute(candidate.model) !== "codex")) { row.append(createFastPlaceholder()); continue; }
        if (field === "reasoningEffort" && draft) { row.append(createFastPlaceholder()); continue; }
        const current = field === "fast" ? candidate.fast === true : candidate[field] || "";
        row.append(createAgentSettingControl(role, label + " " + name, field, current, value => update(field, value), false));
      }
      for (const control of row.querySelectorAll("[data-field]")) control.dataset.candidate = String(index + 1);
      if (locked) for (const control of row.querySelectorAll("input, button, select")) control.disabled = true;
      section.append(row);
    });
    if (extra.length) {
      const footer = document.createElement("div");
      footer.className = "agent-candidate-footer";
      footer.dataset.agentRole = role;
      // The options name the choice; the select's accessible name carries the role and "choice".
      const select = document.createElement("select");
      select.className = "agent-candidate-selection";
      select.dataset.role = role;
      select.dataset.field = "selection";
      select.setAttribute("aria-label", label + " " + t("ui.model.candidate.selection"));
      for (const value of ["conductor", "fixed"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = t("ui.model.candidate.selection." + value);
        select.append(option);
      }
      select.value = own.selection === "fixed" ? "fixed" : "conductor";
      select.disabled = locked;
      select.addEventListener("change", () => { saveCandidates(role, extra, select.value === "fixed" ? "fixed" : "conductor"); updateModeControls(); });
      footer.append(select);
      section.append(footer);
    }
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
        // With no column headings the switch names itself; its position and the tooltip carry on/off (2026-10-18).
        if (value) value.textContent = t("ui.fast");
      };
      control.disabled = lockRoute && (role === "main" || role === "direct") && currentCapabilities().fast !== true;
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
      (!SEMANTIC_ROLES.includes(role) || value === current || modelRoute(value) !== "antigravity") &&
      (!IMAGE_ROLES.includes(role) || modelVendor(value) !== "anthropic")))] : settingOptions.reasoning.filter(Boolean);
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
      renderModelPicker(wrapper, control, values, current || "", lockRoute && role === "main" ? currentCapabilities().sessionProvider : undefined);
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

  // Only the bound Conductor row is provider-locked; the direct row selects its provider independently.
  function renderModelPicker(wrapper, control, values, current, locked) {
    const models = values.filter(Boolean);
    wrapper.classList.add("agent-model-picker");
    const popup = document.createElement("div");
    popup.className = "model-picker-popup";
    popup.hidden = true;
    const tabs = document.createElement("div");
    tabs.className = "model-vendor-tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", t("ui.model.vendor"));
    // A current model of a vendor the row does not offer (a Designer row cannot use Anthropic) opens on the first offered vendor.
    let active = current && models.some(m => modelVendor(m) === modelVendor(current)) ? modelVendor(current) : (MODEL_VENDORS.find(([vendor]) => models.some(m => modelVendor(m) === vendor)) || MODEL_VENDORS[0])[0];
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
          close(true);
          control.dispatchEvent(new Event("change"));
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

  // A provider-bound chat takes any set that keeps its model's provider; Maestro is adapted to that provider
  // by the host (maestroForProvider), so only its other limits can reject it here.
  function presetApplyError(preset) {
    const values = preset.settings || {};
    if (preset.id !== "factory-maestro" || !currentCapabilities().sessionProvider) return agentSettingsApplyError(values);
    const {[state.role === "main" ? "main" : state.role]: _own, ...others} = values;
    return agentSettingsApplyError(others);
  }

  function applyAgentSettingsToChat(values, scope, name) {
    const error = agentSettingsApplyError(values);
    const status = presetNode("agent-preset-status");
    if (error) { status.hidden = false; status.textContent = error; return false; }
    const nextOwn = values?.[state.role === "main" ? "main" : state.role] || {};
    state.model = nextOwn.model || state.model || settingOptions.model.find(Boolean);
    state.reasoning = nextOwn.reasoningEffort || state.reasoning || "medium";
    state.agentFastModes = normalizeAgentFastModes(values?.fastByRoleModel, values?.fastByModel);
    if (nextOwn.model) state.fastMode = agentFastMode("main", nextOwn.model, nextOwn.fast);
    if (state.role === "main") state.agentModels = {
      ...state.agentModels,
      direct: directModelSettings(values),
      ...semanticModelSettings(values),
      ...(values.work ? {work: {...values.work, fast: agentFastMode("work", values.work.model, values.work.fast)}} : {}),
      ...(values.workLight || values.work ? {workLight: {...(values.work || {}), ...(values.workLight || {}), fast: agentFastMode("workLight", values.workLight?.model || values.work?.model, values.workLight?.fast ?? values.work?.fast)}} : {}),
      ...(values.verification ? {verification: {...values.verification, fast: agentFastMode("verification", values.verification.model, values.verification.fast)}} : {}),
      ...Object.fromEntries(["explore", "scribe"].filter(role => values[role] || values.workLight || values.work).map(role => {
        const merged = {...(values.work || {}), ...(values.workLight || {}), ...(values[role] || {})};
        return [role, {...merged, fast: agentFastMode(role, merged.model, merged.fast)}];
      })),
      // The Designer keeps only its own row; it never inherits another role's (possibly Anthropic) model.
      ...(values.designer?.model ? {designer: {...values.designer, fast: agentFastMode("designer", values.designer.model, values.designer.fast)}} : {}),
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

  let fallbackModels;
  function setFallbackModels(models) { fallbackModels = models; }
  function createFallbackModel(role, primary) {
    const cell = document.createElement("span");
    cell.className = "agent-fallback-model"; cell.dataset.agentRole = role;
    cell.setAttribute("aria-label", t("ui.role." + role) + " " + t("ui.model.fallback"));
    const setting = fallbackModels?.[role]?.[modelRoute(primary)];
    const caption = document.createElement("span"); caption.className = "agent-fallback-caption"; caption.textContent = t("ui.model.fallback");
    const value = document.createElement("span"); value.className = "agent-fallback-value";
    value.textContent = setting?.model || (fallbackModels && primary ? t("ui.model.fallback.none") : "—");
    cell.append(caption, value);
    cell.title = setting?.model
      ? t("ui.model.fallback.hint") + " · " + setting.model + (setting.reasoningEffort ? " · " + reasoningDisplayLabel(setting.reasoningEffort) : "") + (setting.fast ? " · " + t("ui.fast") : "")
      : t("ui.model.fallback.hint");
    return cell;
  }

  function renderAgentDefaults() {
    const container = presetNode("agent-default-fields");
    const scopeControl = presetNode("agent-default-scope");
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
    const selected = (settings.presets || []).find(preset => preset.scope === scope && preset.name === presetNode("agent-preset-select").value);
    const values = selected?.settings || {};
    if (host.settingsHome) {
      const columns = document.createElement("div");
      columns.className = "agent-settings-columns";
      columns.setAttribute("aria-hidden", "true");
      for (const key of ["ui.agent", "ui.model", "ui.model.fallback", "ui.reasoning", "ui.fast"]) {
        const column = document.createElement("span"); column.textContent = t(key); columns.append(column);
      }
      container.append(columns);
    }
    let section = container;
    for (const role of ROLE_GROUPS.flatMap(([, , members]) => members)) {
      const group = ROLE_GROUPS.find(([, , members]) => members[0] === role);
      if (group) container.append(section = createRoleSection(group[0], group[1]));
      const row = document.createElement("div"); row.className = "agent-model-row";
      row.dataset.agentRole = role;
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", t("ui.role." + role));
      const heading = document.createElement("strong"); heading.textContent = t("ui.role." + role); heading.className = "agent-model-name"; heading.prepend(createAgentRoleIcon(role)); row.append(heading);
      for (const field of ["model", "reasoningEffort", "fast"]) {
        // Unset optional profiles show the value they inherit (Worker from Expert, Explorer/Scribe from Worker).
        const inherited = name => {
          if (SEMANTIC_ROLES.includes(role)) return semanticModelSettings(values)[role][name] ?? "";
          if (role === "direct") return directModelSettings(values)[name] ?? "";
          for (let r = role; r; r = ROLE_FALLBACK[r]) if (values?.[r]?.[name]) return values[r][name];
          // An unset Resolver shows the provider default it will use (explicit fields above always win).
          if (role === "resolver" && !values?.resolver?.model) return resolverDefault((values?.work || values?.main)?.model)?.[name] || "";
          return "";
        };
        const selectedModel = inherited("model");
        const current = field === "fast" ? modelFastModeFromSettings(values, role, selectedModel, SEMANTIC_ROLES.includes(role) || role === "direct" ? inherited(field) : values?.[role]?.fast) : inherited(field);
        if (field === "fast" && (!selectedModel || modelRoute(selectedModel) !== "codex")) { row.append(createFastPlaceholder()); continue; }
        row.append(createAgentSettingControl(role, t("ui.role." + role), field, current, value => {
          const nextSettings = field === "fast"
            ? {...(values || {}), fastByRoleModel: {...values?.fastByRoleModel, [role]: {...values?.fastByRoleModel?.[role], [selectedModel]: value === true}}}
            : {...(values || {}), [role]: {...(SEMANTIC_ROLES.includes(role) ? semanticModelSettings(values)[role] : role === "direct" ? directModelSettings(values) : values?.[role] || {}), [field]: value}};
          if (selected) {
            selected.settings = nextSettings;
            if (field === "fast") autoSavePresetFast(role, selectedModel, value === true);
            else autoSavePresetField(role, field, value);
          }
          renderAgentDefaults();
        }, false));
        if (host.settingsHome && field === "model") row.append(createFallbackModel(role, selectedModel));
      }
      section.append(row);
    }
    if (agentPresetBusy || !selected || selected.builtIn) for (const control of container.querySelectorAll("input, select, button")) control.disabled = true;
  }

  function autoSavePresetField(role, field, value) {
    if (!settingsEditor) return;
    const name = presetNode("agent-preset-select").value;
    if (!name) return;
    vscode.postMessage({type: "agent.preset.field", scope: presetNode("agent-default-scope").value, name, role, field, value});
  }
  function autoSavePresetFast(role, model, value) {
    if (!settingsEditor) return;
    const name = presetNode("agent-preset-select").value;
    if (!name || !model) return;
    vscode.postMessage({type: "agent.preset.fast", scope: presetNode("agent-default-scope").value, name, role: agentSettingRole(role), model, value});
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
    const select = presetNode("agent-preset-select");
    const scope = "global"; // Single set library; scope is retained only for wire compatibility.
    const presets = (state.agentDefaults?.presets || []).filter(preset => preset.scope === scope);
    const desired = pendingPresetName || (!settingsEditor ? (state.agentSettingsScope === "global" ? state.agentSettingsSet : "") : select.value);
    const selected = presets.some(preset => preset.name === desired) ? desired : settingsEditor ? (presets.some(preset => preset.name === select.value) ? select.value : presets.find(preset => preset.isDefault)?.name || presets[0]?.name || "") : "";
    select.replaceChildren();
    const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = t(settingsEditor ? "preset.choose" : "preset.chat"); select.append(placeholder);
    for (const preset of presets) {
      const option = document.createElement("option"); option.value = preset.name; option.textContent = preset.name + (preset.isDefault ? " · " + t("preset.project.default") : "");
      const error = !settingsEditor ? presetApplyError(preset) : "";
      option.disabled = Boolean(error);
      if (error) option.title = error;
      select.append(option);
    }
    select.value = Array.from(select.options).some(option => option.value === selected) ? selected : "";
    if (select.value === pendingPresetName) pendingPresetName = "";
    select.disabled = agentPresetBusy;
    const selectedPreset = presets.find(preset => preset.name === select.value);
    presetNode("agent-preset-delete").disabled = agentPresetBusy || !select.value || selectedPreset?.builtIn === true;
    const defaultButton = presetNode("agent-preset-default");
    defaultButton.disabled = agentPresetBusy || !select.value || !state.agentDefaults?.projectAvailable || selectedPreset?.isDefault === true;
    defaultButton.setAttribute("aria-pressed", String(selectedPreset?.isDefault === true));
    const rename = presetNode("agent-preset-rename");
    rename.querySelector("summary").setAttribute("aria-disabled", String(agentPresetBusy || !select.value || selectedPreset?.builtIn === true));
    presetNode("agent-preset-rename-name").disabled = agentPresetBusy || !select.value || selectedPreset?.builtIn === true;
    document.getElementById("agent-preset-rename-save").disabled = agentPresetBusy || !select.value || selectedPreset?.builtIn === true || !presetNode("agent-preset-rename-name").value.trim();
    document.getElementById("agent-preset-save").disabled = agentPresetBusy || !select.value || !presetNode("agent-preset-name").value.trim();
    presetNode("agent-preset-name").disabled = agentPresetBusy;
    presetNode("agent-default-scope").disabled = agentPresetBusy;
  }
  function performPresetAction(action) {
    if (agentPresetBusy) return;
    if (!settingsEditor && action !== "apply") return;
    const name = presetNode(action === "save" ? "agent-preset-name" : "agent-preset-select").value.trim();
    if (!name && !settingsEditor && action === "apply") {
      state.agentSettingsScope = "chat";
      state.agentSettingsSet = "Chat";
      persist(); saveComposerSettings(); updateModeControls();
      renderModelSettings(modelMenu, true);
      return;
    }
    if (!name) return;
    const sourceName = presetNode("agent-preset-select").value;
    const selectedPreset = state.agentDefaults?.presets?.find(item => item.name === sourceName);
    if (settingsEditor && ["rename", "delete", "update"].includes(action) && selectedPreset?.builtIn) return;
    const scope = "global"; // Single set library; scope is retained only for wire compatibility.
    if (settingsEditor && action === "apply") { renderAgentDefaults(); return; }
    if (action === "apply") {
      const preset = state.agentDefaults?.presets?.find(item => item.scope === scope && item.name === name);
      if (!preset) return;
      const error = !settingsEditor ? presetApplyError(preset) : "";
      if (error) {
        const status = presetNode("agent-preset-status"); status.hidden = false; status.textContent = error;
        return;
      }
    }
    const newName = action === "rename" ? presetNode("agent-preset-rename-name").value.trim() : "";
    if (action === "rename" && !newName) return;
    if (action === "save" || action === "update" || action === "apply" || action === "rename") pendingPresetName = newName || name;
    pendingPresetAction = action;
    agentPresetBusy = true;
    const status = presetNode("agent-preset-status"); status.hidden = true; status.textContent = "";
    renderAgentDefaults();
    renderAgentPresets();
    if (!settingsEditor) saveComposerSettings();
    vscode.postMessage({type: "agent.preset", action: settingsEditor ? action : "copy", scope, name, ...(newName ? {newName} : {}), ...(action === "save" ? {sourceName} : {})});
  }
  for (const action of ["save", "delete", "default"]) document.getElementById("agent-preset-" + action).addEventListener("click", () => performPresetAction(action));
  presetNode("agent-preset-name").addEventListener("input", renderAgentPresets);
  presetNode("agent-preset-rename-name").addEventListener("input", renderAgentPresets);
  presetNode("agent-preset-rename").addEventListener("toggle", event => {
    if (!event.currentTarget.open) return;
    const select = presetNode("agent-preset-select");
    const preset = (state.agentDefaults?.presets || []).find(item => item.scope === presetNode("agent-default-scope").value && item.name === select.value);
    if (!preset || preset.builtIn || agentPresetBusy) { event.currentTarget.open = false; return; }
    if (!presetNode("agent-preset-rename-name").value.trim()) presetNode("agent-preset-rename-name").value = preset.name;
    renderAgentPresets();
  });
  document.getElementById("agent-preset-rename-save").addEventListener("click", () => performPresetAction("rename"));
  presetNode("agent-preset-select").addEventListener("change", () => performPresetAction("apply"));

  presetNode("agent-default-scope")?.addEventListener("change", event => {
    presetNode("agent-preset-select").value = "";
    if (host.openSettingId !== "model") { renderAgentDefaults(); return; }
    renderModelSettings(modelMenu, true);
    event.currentTarget.focus(); // Re-rendering moves the select; keep keyboard focus on it.
  });

  function createAgentRoleIcon(role) {
    const paths = {
      // Group headings: the conductor (figure raising a baton) and the performers (people).
      conductorGroup: "M7 5.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M4 21v-5a5.5 5.5 0 0 1 9-4.2M13 11.8 20 4M2.5 21h12",
      performerGroup: "M6 8a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 20v-1a6 6 0 0 1 12 0v1M15.5 5.2a3 3 0 0 1 0 5.6M18 14.2a6 6 0 0 1 3 5.2v.6",
      main: "M4 20 13.5 10.5M3.5 17.5l3 3M19 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 0V4l3 1.5",
      direct: "M7 4.5v15L19 12 7 4.5Z",
      router: "M4 12h5l6-6h5m-5 12h5M9 12l6 6M17.5 3.5 20 6l-2.5 2.5m0 7L20 18l-2.5 2.5",
      editor: "M14 4H4v16h10M9 12h12m-4-4 4 4-4 4",
      work: "M9 7V4h6v3M3 7h18v13H3V7Zm0 5h18m-11 0v3h4v-3",
      workLight: "M9 7V4h6v3M3 7h18v13H3V7Zm5 7h8",
      explore: "M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm4.7 11.2L20 20",
      scribe: "M6 3h9l4 4v14H6V3Zm9 0v4h4M9 12h7m-7 4h5",
      // A framed picture: the Designer makes images.
      designer: "M3 5h18v14H3V5Zm0 11 5-5 4 4 3-3 6 6M14.5 9a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
      verification: "M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7l-9-4Zm-4 9 3 3 5-6",
      resolver: "M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.1-.6-.6-2.1 2.5-2.5Z"
    };
    return createModeIcon(paths[role] || paths.main, "agent-role-icon");
  }

  // Global presets contain every role. A chat shows only the roles used by its Conductor or Soloist identity.
  const ROLE_GROUPS = [["conductor", "conductorGroup", ["main", "direct", "router", "editor"]],
    ["performer", "performerGroup", ["work", "workLight", "explore", "scribe", "designer", "verification", "resolver"]]];

  function positionModelMenu() {
    if (modelMenu.hidden) return;
    const anchor = host.modelButton.closest(".composer-actions").getBoundingClientRect();
    const frame = document.querySelector(".composer").getBoundingClientRect();
    const margin = 12, gap = 8;
    modelMenu.style.width = frame.width + "px";
    modelMenu.style.left = frame.left + "px";
    modelMenu.style.bottom = (window.innerHeight - anchor.top + gap) + "px";
    modelMenu.style.maxHeight = Math.max(0, anchor.top - gap - margin) + "px";
  }
  window.addEventListener("resize", positionModelMenu);
  const modelPositionObserver = new ResizeObserver(positionModelMenu);
  modelPositionObserver.observe(host.modelButton);
  modelPositionObserver.observe(document.querySelector(".composer-region"));
  modelPositionObserver.observe(document.getElementById("status-bar"));

  function createRoleSection(group, icon) {
    const section = document.createElement("section");
    section.className = "agent-role-section";
    section.dataset.group = group;
    const heading = document.createElement("div");
    heading.className = "agent-role-group";
    heading.dataset.group = group;
    heading.id = "agent-role-group-" + group + "-" + (++roleSectionCount);
    heading.setAttribute("role", "heading");
    heading.setAttribute("aria-level", "3");
    const name = document.createElement("span");
    name.textContent = t("ui.mode." + group);
    const note = document.createElement("span");
    note.className = "agent-role-group-note";
    note.textContent = t("ui.mode." + group + ".note");
    heading.append(createAgentRoleIcon(icon), name, note);
    section.setAttribute("aria-labelledby", heading.id);
    section.append(heading);
    return section;
  }
  let roleSectionCount = 0;

  function renderModelSettings(menu, _preserveScope = false, globalEditor = false) {
    const active = menu.contains(document.activeElement) ? document.activeElement : undefined;
    const popup = active?.closest(".model-picker-popup");
    const picker = popup?.closest(".agent-model-picker");
    const focused = picker?.querySelector(".model-picker-button") || active;
    const vendor = picker?.querySelector('.model-vendor-tab[aria-selected="true"]')?.dataset.vendor;
    const pickerScroll = popup?.querySelector(".model-picker-list")?.scrollTop;
    const candidate = focused?.closest("[data-candidate]")?.dataset.candidate;
    const restoreFocus = () => {
      if (!focused) return;
      const target = menu.contains(focused) ? focused : focused.dataset.role && focused.dataset.field
        ? [...menu.querySelectorAll("[data-role][data-field]")].find(control => control.dataset.role === focused.dataset.role &&
          control.dataset.field === focused.dataset.field && control.closest("[data-candidate]")?.dataset.candidate === candidate)
        : undefined;
      if (!target || target.disabled) return;
      target.focus({ preventScroll: true });
      if (popup) {
        // Restore an already-open choice list as well as its trigger's focus.
        target.click();
        const nextPicker = target.closest(".agent-model-picker");
        const tab = [...nextPicker.querySelectorAll(".model-vendor-tab")].find(item => item.dataset.vendor === vendor);
        if (tab && !tab.disabled && tab.getAttribute("aria-selected") !== "true") tab.click();
        const option = [...nextPicker.querySelectorAll(".model-picker-option")].find(item => item.dataset.value === active.dataset.value);
        (active.dataset.vendor ? tab : option)?.focus({ preventScroll: true });
        nextPicker.querySelector(".model-picker-list").scrollTop = pickerScroll;
      }
    };
    if (state.role === "main") state.agentModels = {...state.agentModels, ...currentSemanticModels()};
    const changedEditor = settingsEditor !== globalEditor;
    settingsEditor = globalEditor;
    const conductor = state.conductorChat ?? state.orchestrateMode;
    const soloist = state.role === "main" && !conductor;
    if (changedEditor) presetNode("agent-preset-select").value = "";
    // Scope and default controls are persistent nodes; park them so they stay in the document.
    presetNode("agent-scope-parts").append(presetNode("agent-scope-row"), presetNode("agent-defaults-content"));
    presetNode("agent-defaults-content").append(presetNode("agent-preset-content"));
    presetNode("agent-scope-parts").append(presetNode("agent-preset-picker"), presetNode("agent-preset-create"), presetNode("agent-preset-rename"), presetNode("agent-preset-delete"), presetNode("agent-preset-default"));
    menu.replaceChildren();
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", t("ui.models.and.reasoning"));
    const header = document.createElement("div");
    header.className = "agent-settings-heading";
    const scopeControl = presetNode("agent-default-scope");
    scopeControl.replaceChildren();
    const option = document.createElement("option"); option.value = globalEditor ? "global" : "chat";
    scopeControl.append(option);
    scopeControl.value = option.value;
    presetNode("agent-scope-row").hidden = true;
    if (globalEditor || !soloist) header.append(presetNode("agent-preset-picker"));
    if (globalEditor) header.append(presetNode("agent-preset-create"), presetNode("agent-preset-rename"), presetNode("agent-preset-delete"), presetNode("agent-preset-default"));
    if (globalEditor && host.settingsHome) {
      const duplicate = header.querySelector("#agent-preset-create > summary");
      let caption = duplicate.querySelector(".agent-preset-caption");
      if (!caption) { caption = document.createElement("span"); caption.className = "agent-preset-caption"; duplicate.append(caption); }
      caption.textContent = t("preset.new");
    }
    menu.classList.add("aligned-settings");
    if (globalEditor || !soloist) menu.append(header);
    if (state.role !== "main" && state.capturedRun) {
      const captured = document.createElement("div");
      captured.className = "agent-captured-run";
      captured.textContent = t("ui.captured.run.model") + " · " + state.capturedRun.runId + " · " + (state.capturedRun.model || t("flow.model.unavailable"));
      menu.append(captured);
    }
    renderAgentPresets();
    if (scopeControl.value !== "chat") {
      menu.append(presetNode("agent-defaults-content"));
      renderAgentDefaults();
      restoreFocus();
      return;
    }
    let section = menu;
    menu.dataset.chatRole = state.role === "main" ? (conductor ? "conductor" : "direct") : state.role;
    const chatRoles = conductor ? ROLE_GROUPS.flatMap(([, , members]) => members).filter(role => role !== "direct") : ["direct"];
    const roles = state.role === "main" ? chatRoles.map(role => [role, t("ui.role." + role)]) : [["main", state.role === "work" ? t("ui.work") : t("ui.verification.role")]];
    for (const [role, originalLabel] of roles) {
      const group = state.role === "main" ? ROLE_GROUPS.find(([, , members]) => members[0] === role) : undefined;
      if (group) menu.append(section = createRoleSection(group[0], group[1]));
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
          if (field === "fast") { if (role === "direct") setDirectRow(); setAgentFastMode(role, selectedModel, value === true); }
          else if (role === "main") {
            state[field === "reasoningEffort" ? "reasoning" : "model"] = value;
            if (field === "model") state.fastMode = agentFastMode(role, value);
          } else {
            if (role === "direct") setDirectRow();
            state.agentModels = { ...state.agentModels, [role]: { ...state.agentModels?.[role], [field]: value || undefined } };
            if (field === "model") state.agentModels[role].fast = agentFastMode(role, value);
            // The role row is the first candidate: keep the registered list in step with it.
            if (DELEGATED_ROLES.includes(role)) syncPrimaryCandidate(role);
          }
          updateModeControls();
          persist();
          saveComposerSettings();
          if ((field === "model" || field === "fast") && host.openSettingId === "model") renderModelSettings(modelMenu, true);
        }, role !== "direct" && !SEMANTIC_ROLES.includes(role)));
      }
      const locked = !soloist && state.agentSettingsScope === "global" && Boolean(state.agentSettingsSet);
      if (locked) {
        for (const control of row.querySelectorAll("input, button, select")) control.disabled = true;
      }
      section.append(row);
      if (state.role === "main" && DELEGATED_ROLES.includes(role)) {
        row.dataset.candidates = String(1 + (state.agentModels?.[role]?.candidates || []).slice(1).length);
        legend.append(createCandidateAdd(role, label, locked));
        renderCandidateRows(section, role, label, locked);
      }
    }
    menu.append(presetNode("agent-preset-content"));
    restoreFocus();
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
    for (const value of ["off", "daily", "weekly", "custom"]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = t("ui.docs.audit." + value);
      option.selected = value === (state.docsAuditInterval || "off");
      select.append(option);
    }
    const controls = document.createElement("div");
    controls.className = "docs-audit-controls";
    const save = () => {
      if ([...controls.querySelectorAll("input")].some(input => !input.reportValidity())) return;
      const interval = select.value;
      const time = controls.querySelector('[data-setting="docs-audit-time"]')?.value;
      const weekday = controls.querySelector('[data-setting="docs-audit-weekday"]')?.value;
      const hours = controls.querySelector('[data-setting="docs-audit-hours"]')?.value;
      state.docsAuditInterval = interval;
      state.docsAuditPending = false;
      state.docsAuditSchedule = { interval, ...(time ? { time } : {}), ...(weekday !== undefined ? { weekday: Number(weekday) } : {}), ...(hours !== undefined ? { hours: Number(hours) } : {}) };
      vscode.postMessage({ ...state.docsAuditSchedule, type: "docsAudit.set" });
    };
    const field = (key, input) => {
      const label = document.createElement("label");
      const caption = document.createElement("span");
      caption.textContent = t("ui.docs.audit." + key);
      input.dataset.setting = "docs-audit-" + key;
      input.setAttribute("aria-label", caption.textContent);
      input.addEventListener("change", save);
      label.append(caption, input); controls.append(label);
    };
    const renderControls = () => {
      controls.replaceChildren();
      controls.hidden = select.value === "off";
      const schedule = state.docsAuditSchedule || {};
      if (select.value === "daily" || select.value === "weekly") {
        const time = document.createElement("input");
        // A legacy elapsed schedule has no clock time until the user chooses one.
        time.type = "time"; time.required = true; time.value = schedule.time || (schedule.interval === select.value ? "" : "09:00");
        field("time", time);
        if (select.value === "weekly") {
          const weekday = document.createElement("select");
          for (let day = 0; day < 7; day++) {
            const option = document.createElement("option");
            option.value = String(day); option.textContent = t("ui.docs.audit.weekday." + day);
            option.selected = day === (schedule.weekday ?? 1); weekday.append(option);
          }
          field("weekday", weekday);
        }
      } else if (select.value === "custom") {
        const hours = document.createElement("input");
        hours.type = "number"; hours.min = "1"; hours.step = "1"; hours.required = true; hours.value = String(schedule.hours || 3);
        field("hours", hours);
      }
    };
    select.addEventListener("change", () => { renderControls(); save(); });
    renderControls();
    row.append(legend, select, controls);
    return row;
  }

  function renderGeneralSettings() {
    const menu = document.getElementById("general-permissions");
    menu.replaceChildren();
    if (state.role === "main") {
      const title = document.createElement("strong");
      title.className = "general-section-title";
      title.textContent = t("general.execution");
      menu.append(title);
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
    applyAgentSettingsToChat, renderAgentDefaults, renderAgentPresets, renderModelSettings, positionModelMenu, setFallbackModels,
    effectiveDelegatedModels, effectiveChatModels, effectiveAgentValue, renderGeneralSettings, modelOptionLabel,
    sessionAgentValue, sessionSupports, setSessionFast, presetNode
  };
};
