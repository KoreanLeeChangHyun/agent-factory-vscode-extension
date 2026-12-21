globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The model, reasoning and Fast controls of one role row, and the vendor-tabbed model picker they open (split from
// agent-settings.js at unit 30). The role rules and model routes stay with the agent settings, which pass them here.
globalThis.AgentFactoryChat.modelPicker = function (host) {
  "use strict";

  const {
    t, fastModeButton, currentCapabilities, settingOptions, reasoningDisplayLabel, createId, uiLocale,
    semanticRoles: SEMANTIC_ROLES, imageRoles: IMAGE_ROLES, modelRoute, modelVendor, modelOptionLabel, lockedProvider
  } = host;

  // Vendor tabs group a long catalog. A route is the CLI that runs the model: Codex, Claude Code
  // or Antigravity (gemini-* and antigravity/<id>, which may be another vendor's model).
  const MODEL_VENDORS = [["openai", "OpenAI"], ["anthropic", "Anthropic"], ["google", "Google"]];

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
      renderModelPicker(wrapper, control, values, current || "", lockRoute && (role === "main" || role === "direct") ? lockedProvider() : undefined);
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
      for (const model of models.filter(item => modelVendor(item) === active).sort(globalThis.AgentFactoryModelOrder)) {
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

  return { createAgentSettingControl };
};
