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
  // Optional Work profiles start from another role's settings until they have their own: the plugin's table (unit E5).
  let ROLE_FALLBACK = {};
  // The Designer makes images, so it has no fallback and takes only OpenAI or Google models (Human request 2026-10-21,
  // message c1c85ffb): Anthropic models have no image generator.
  const DELEGATED_ROLES = ["work", "workLight", "verification", "explore", "scribe", "designer"];
  const IMAGE_ROLES = ["designer"];
  // The Output (editor) role was removed on 2026-11-09 (Human, message c43ad6b4); the Router is the only inference row.
  const SEMANTIC_ROLES = ["router"];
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
      if (models[role].model && !fastCapable(models[role].model)) delete models[role].fast;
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
    if (performer && state.role === "main") return field !== "fast" || fastCapable(sessionAgentValue("model", true));
    return currentCapabilities()[field] === true;
  }
  /** The composer's Fast switch edits the settings of the mode the next message runs with, never the other mode's. */
  function setSessionFast(performer, enabled) {
    if (performer && state.role === "main") {
      setDirectRow();
      setAgentFastMode("direct", effectiveAgentValue("direct", "model"), enabled === true);
    } else state.fastMode = enabled === true;
  }
  /**
   * "/model opus", "/effort high", "/fast on" (design-main-chat 31.6): the same change the chat's model menu makes on the
   * row the next message runs with (a single's direct row, a work chat's own row), saved and migrated the same way.
   */
  function setChatSetting(field, value) {
    const role = state.role === "main" ? "direct" : "main";
    state.agentSettingsScope = "chat";
    state.agentSettingsSet = "Chat";
    const selectedModel = field === "model" ? value : effectiveAgentValue(role, "model") || inheritedAgentValue(role, "model");
    if (field === "fast") {
      if (role === "direct") setDirectRow();
      setAgentFastMode(role, selectedModel, value === true);
    } else if (role === "main") {
      state[field === "reasoningEffort" ? "reasoning" : "model"] = value;
      if (field === "model") state.fastMode = agentFastMode(role, value);
    } else {
      setDirectRow();
      state.agentModels = { ...state.agentModels, [role]: { ...state.agentModels?.[role], [field]: value || undefined } };
      if (field === "model") state.agentModels[role].fast = agentFastMode(role, value);
    }
    updateModeControls();
    persist();
    saveComposerSettings();
    if (field === "model") requestMigration(role, value);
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
        ...(model && fastCapable(model) ? { fast: effectiveAgentValue(role, "fast") } : {}),
        // Registered candidates go with the role; Main chooses among them when the selection says so.
        ...(candidates.length > 1 ? { candidates: candidates.map(item => ({ model: item.model,
          ...(item.reasoningEffort ? { reasoningEffort: item.reasoningEffort } : {}),
          ...(fastCapable(item.model) ? { fast: item.fast === true } : {}) })),
        selection: state.agentModels?.[role]?.selection === "fixed" ? "fixed" : "conductor" } : {})
      }];
    }));
  }

  /*
   * A delegated role keeps its own model as its first (default) candidate and may register more, each with its own
   * effort and Fast (Human request 2026-10-19, message a21da853). Without more candidates the role is exactly as before.
   */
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
  // Providers whose account can run Fast now, from the host's model list; unknown until it arrives.
  let fastProviders;
  function setFastProviders(value) { fastProviders = Array.isArray(value) ? value : undefined; }
  // Fast is Codex's service tier, or Claude Code's fast mode, which only Opus 5.5, Opus 5 and Opus 4.8 support
  // (code.claude.com/docs/en/fast-mode, checked 2026-11-10); other Claude models and Antigravity have none.
  // Claude's fast mode is billed to usage credits only, so its switch appears only for an account that turned them
  // on (Human decision 2026-11-10).
  function fastCapable(model) {
    if (!model) return false;
    const route = modelRoute(model);
    if (route === "codex") return !fastProviders || fastProviders.includes("codex");
    return route === "claude" && fastProviders?.includes("claude") === true && fastModel(model);
  }
  const fastModel = model => /^claude-opus(?:-(?:5-5|5|4-8))?(?:$|\[|-\d{8})/.test(model);
  // Why a row has no Fast switch, by the same rules as fastCapable; shown in the row's ? tip (live audit #20).
  function fastUnavailableReason(model) {
    if (!model) return "";
    const route = modelRoute(model);
    if (route === "codex") return t("ui.fast.unavailable.codex");
    if (route === "antigravity") return t("ui.fast.unavailable.antigravity");
    return t(fastModel(model) ? "ui.fast.unavailable.claude.credits" : "ui.fast.unavailable.claude.model");
  }
  // A runtime that can move a conversation to another provider leaves every provider selectable (Human 2026-11-10).
  function lockedProvider() {
    const capabilities = currentCapabilities();
    return capabilities.providerMigration === true ? undefined : capabilities.sessionProvider;
  }
  /** Choosing a model on another provider for the row this chat's next message uses moves the conversation at once. */
  function requestMigration(role, model) {
    const capabilities = currentCapabilities();
    const used = host.singleSettings?.() ? "direct" : "main";
    if (role !== used || !model || capabilities.providerMigration !== true || !capabilities.sessionProvider || modelRoute(model) === capabilities.sessionProvider) return;
    const reasoningEffort = sessionAgentValue("reasoningEffort", used === "direct");
    vscode.postMessage({ type: "session.migrate", model, ...(reasoningEffort ? { reasoningEffort } : {}) });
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

  function agentSettingsApplyError(values) {
    const nextOwn = values?.[state.role === "main" ? "main" : state.role] || {};
    const nextModel = nextOwn.model || state.model || "";
    const nextReasoning = nextOwn.reasoningEffort || state.reasoning || "medium";
    const capabilities = currentCapabilities();
    const started = hasStartedModelConversation();
    const locked = lockedProvider();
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
  function setFallbackModels(models, roleFallback) { fallbackModels = models; if (roleFallback && typeof roleFallback === "object") ROLE_FALLBACK = { ...roleFallback }; }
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
    const section = container;
    for (const role of ROLE_GROUPS.flatMap(([, , members]) => members)) {
      const row = document.createElement("div"); row.className = "agent-model-row";
      row.dataset.agentRole = role;
      row.setAttribute("role", "group");
      row.setAttribute("aria-label", t("ui.role." + role));
      const heading = document.createElement("strong"); heading.textContent = rowName(role); heading.className = "agent-model-name"; heading.prepend(createAgentRoleIcon(role)); row.append(heading);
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
        if (field === "fast" && !fastCapable(selectedModel)) { row.append(createFastPlaceholder(selectedModel)); continue; }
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
  // A row whose model has no Fast keeps the column and says why in a ? tip instead of an unexplained gap.
  function createFastPlaceholder(model) {
    const placeholder = document.createElement("div");
    placeholder.className = "agent-fast-placeholder";
    const reason = fastUnavailableReason(model);
    if (reason) placeholder.append(globalThis.AgentFactoryComponents.helpTip(reason, { label: t("ui.fast.unavailable") }));
    else placeholder.setAttribute("aria-hidden", "true");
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

  /** Role rows and groups use the shared icon set (static/js/icon-set.js), as the tabs and settings tiles do. */
  function createAgentRoleIcon(role) {
    const icons = globalThis.AgentFactoryIcons;
    return createModeIcon(icons.paths[icons.roles[role] || "owner"], "agent-role-icon");
  }

  // Global presets contain every role. A chat shows only the roles used by its Conductor or Soloist identity.
  // Sessions: the conductor distributes, owners (main) and singles (direct) work; experts are their helpers
  // (Human decision 2026-11-10, messages 117a5866 and eabc2758).
  // The roles are listed in this order without group headings (Human 2026-11-09, message c84f435c: "구분자를 없애자").
  const ROLE_GROUPS = [["conductor", "conductorGroup", ["router", "main", "direct"]],
    // The Resolver row is hidden for now (Human, 2026-11-10: "해결사는 일단 필요없고"); its saved setting and default stay.
    // Helpers in working order (Human 2026-11-10, messages b85a1870, f8809aaa): explore, fix, build, docs, image, verify.
    ["performer", "performerGroup", ["explore", "workLight", "work", "scribe", "designer", "verification"]]];
  // The rows have no group headings (message c84f435c), so a helper row keeps its full name, "보조자 · 탐색".
  const rowName = role => t("ui.role." + role);

  const statusLines = ["agent-progress", "input-feedback"].map(id => document.getElementById(id)).filter(Boolean);
  function positionModelMenu() {
    if (modelMenu.hidden) return;
    const frame = document.querySelector(".composer").getBoundingClientRect();
    // The menu opens above the run status line ("실행 실패", "입력 대기 중"…) and the input notice when they show,
    // so the state stays readable while models are chosen (live audit #16).
    const top = Math.min(host.modelButton.closest(".composer-actions").getBoundingClientRect().top,
      ...statusLines.filter(line => !line.hidden && line.getClientRects().length).map(line => line.getBoundingClientRect().top));
    const margin = 12, gap = 8;
    modelMenu.style.width = frame.width + "px";
    modelMenu.style.maxWidth = frame.width + "px";
    modelMenu.style.left = frame.left + "px";
    modelMenu.style.bottom = (window.innerHeight - top + gap) + "px";
    modelMenu.style.maxHeight = Math.max(0, top - gap - margin) + "px";
  }
  window.addEventListener("resize", positionModelMenu);
  const modelPositionObserver = new ResizeObserver(positionModelMenu);
  modelPositionObserver.observe(host.modelButton);
  modelPositionObserver.observe(document.querySelector(".composer-region"));
  modelPositionObserver.observe(document.getElementById("status-bar"));
  for (const line of statusLines) modelPositionObserver.observe(line);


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
    // A chat's own menu has no set picker: its rows are edited directly (Human 2026-11-09, message 8a51785c).
    if (globalEditor) header.append(presetNode("agent-preset-picker"));
    if (globalEditor) header.append(presetNode("agent-preset-create"), presetNode("agent-preset-rename"), presetNode("agent-preset-delete"), presetNode("agent-preset-default"));
    if (globalEditor && host.settingsHome) {
      const duplicate = header.querySelector("#agent-preset-create > summary");
      let caption = duplicate.querySelector(".agent-preset-caption");
      if (!caption) { caption = document.createElement("span"); caption.className = "agent-preset-caption"; duplicate.append(caption); }
      caption.textContent = t("preset.new");
    }
    menu.classList.add("aligned-settings");
    if (globalEditor) menu.append(header);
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
    const section = menu;
    menu.dataset.chatRole = state.role === "main" ? (conductor ? "conductor" : "direct") : state.role;
    // A conductor chat's composer chooses the Conductor only (Human 2026-11-30: "지휘자만 선택하게 바꾸고 세션의 모델은 다르게
    // 설정이 되야"): each owner keeps its own model, set in the owner window's model menu, and helpers follow the settings.
    // A chat the host has not marked (no conductorChat flag) keeps the former conductor-mode rows.
    const chatRoles = state.conductorChat === true ? ["router"]
      : conductor ? ROLE_GROUPS.flatMap(([, , members]) => members).filter(role => role !== "direct") : ["direct"];
    const roles = state.role === "main" ? chatRoles.map(role => [role, rowName(role)]) : [["main", state.role === "work" ? t("ui.work") : t("ui.verification.role")]];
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
      // Owners keep their own models (Human 2026-11-30): a ? tip on the Conductor row says it sets the Conductor only.
      if (state.role === "main" && state.conductorChat === true && role === "router") legend.append(globalThis.AgentFactoryComponents.helpTip(t("ui.conductor.ownerModels"), { label: t("helpTip.label") }));
      row.append(legend);
      for (const field of ["model", "reasoningEffort", "fast"]) {
        const own = role === "main" ? (field === "model" ? state.model : field === "reasoningEffort" ? state.reasoning : state.fastMode) : state.agentModels?.[role]?.[field];
        // Optional Work profiles start from their fallback role (Worker from Expert, Explorer/Scribe from Worker), never from Main's model.
        const current = field === "fast" ? effectiveAgentValue(role, field) : own || effectiveAgentValue(role, field) || inheritedAgentValue(role, field);
        const selectedModel = field === "model" ? current : effectiveAgentValue(role, "model") || inheritedAgentValue(role, "model");
        if (field === "fast" && !fastCapable(selectedModel)) { row.append(createFastPlaceholder(selectedModel)); continue; }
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
          if (field === "model" && (role === "main" || role === "direct")) requestMigration(role, value);
          if ((field === "model" || field === "fast") && host.openSettingId === "model") renderModelSettings(modelMenu, true);
        }, role !== "direct" && !SEMANTIC_ROLES.includes(role)));
      }
      // With no set picker in the chat menu a chat that once applied a named set is never locked: editing a row makes
      // the settings the chat's own (Human 2026-11-09, message 8a51785c).
      const locked = false;
      if (locked) {
        for (const control of row.querySelectorAll("input, button, select")) control.disabled = true;
      }
      section.append(row);

    }
    menu.append(presetNode("agent-preset-content"));
    restoreFocus();
  }

  // The row controls and the model picker live in model-picker.js (unit 30).
  const { createAgentSettingControl } = globalThis.AgentFactoryChat.modelPicker({
    t, fastModeButton, currentCapabilities, settingOptions, reasoningDisplayLabel, createId, uiLocale,
    semanticRoles: SEMANTIC_ROLES, imageRoles: IMAGE_ROLES, modelRoute, modelVendor, modelOptionLabel, lockedProvider
  });

  // Execution permissions and the documents check rows live in general-permissions.js (unit 30).
  const { renderGeneralSettings } = globalThis.AgentFactoryChat.generalPermissions({
    state, t, vscode, settingOptions, executionModeName, executionModeExplanation, renderStatusBar, persist, saveComposerSettings,
    renderModelSettings, get chatProviders() { return host.chatProviders; }
  });

  return {
    get agentPresetBusy() { return agentPresetBusy; },
    set agentPresetBusy(value) { agentPresetBusy = value; },
    get pendingPresetName() { return pendingPresetName; },
    set pendingPresetName(value) { pendingPresetName = value; },
    get pendingPresetAction() { return pendingPresetAction; },
    set pendingPresetAction(value) { pendingPresetAction = value; },
    applyAgentSettingsToChat, renderAgentDefaults, renderAgentPresets, renderModelSettings, positionModelMenu, setFallbackModels,
    effectiveDelegatedModels, effectiveChatModels, effectiveAgentValue, renderGeneralSettings, modelOptionLabel,
    sessionAgentValue, sessionSupports, setSessionFast, setFastProviders, presetNode, setChatSetting,
    modelChoices: () => settingOptions.model.filter(Boolean), effortChoices: () => settingOptions.reasoning.filter(Boolean)
  };
};
