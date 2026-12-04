/* An owner's own model menu in the owner window (unit E9 split of control/owners/work-list.js). `roleKey(item)` names an
   owner; `modelLabel`/`modelDetails` draw the header's model label as the list does. Returns `button(item, name, mark,
   aliases)` for the owner's header and `close(refocus)`. */
globalThis.AgentFactoryOwnerModelMenu = function (options) {
  "use strict";
  const { t, vscode, node, root, roleKey, modelLabel, modelDetails } = options;
  // Each owner's own model (Human 2026-11-18, messages fa92db87 and f5f79959; first decided 2026-11-09, message 9cc70399):
  // the header's model label opens a small menu in two parts. "담당자": "기본값(세션 모델 유지)" first, then the models
  // from all detected providers and the reasoning efforts. "보조자" (message 85bae0d8): the Development (work) and Fix
  // (workLight) helpers this owner starts, each with "기본값(전역 설정 따름)" first, then any detected model and the
  // reasoning efforts; the other helper kinds keep the chat's settings. Every choice belongs to that owner only and applies
  // from its next query. The header shows the owner's model only.
  const REASONING_EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"];
  const HELPER_ROLES = ["work", "workLight"];
  const modelRoute = model => /^antigravity\//.test(model) || /^gemini-/.test(model) ? "antigravity" : /^claude-/.test(model) ? "claude" : "codex";
  const modelOptionLabel = model => model.startsWith("antigravity/") ? model.slice("antigravity/".length) + " · Antigravity" : model;
  const aliasOf = (model, aliases) => aliases && Object.hasOwn(aliases, model) ? aliases[model] : modelOptionLabel(model);
  let modelMenu;
  const offeredModels = mark => [...new Set((Array.isArray(mark?.models) ? mark.models : []).filter(model => typeof model === "string" && model))];
  function ownerModelButton(item, name, mark, aliases) {
    const chosen = mark?.sessionModels?.[item.agentId], key = roleKey(item);
    const shown = chosen?.model ? { ...item, model: chosen.model, provider: modelRoute(chosen.model), modelLabel: aliasOf(chosen.model, aliases),
      reasoningEffort: chosen.reasoningEffort || t("work.owner.model.reasoningDefault") } : item;
    const button = modelLabel(shown, "button");
    // The header names the reasoning effort next to the model (Human 2026-11-25, message fddd88f2: "모델과 함께 에폭도").
    const effort = chosen?.model ? chosen.reasoningEffort : item.reasoningEffort;
    if (shown.model && effort) button.append(node("span", " · " + (REASONING_EFFORTS.includes(effort) ? t("ui." + effort) : effort), "work-owner-effort"));
    button.type = "button"; button.tabIndex = -1; button.classList.add("work-owner-model");
    button.dataset.ownerModel = key;
    if (chosen?.model) button.dataset.own = "true";
    const helpers = HELPER_ROLES.filter(role => chosen?.helpers?.[role]?.model);
    if (helpers.length) button.dataset.helpers = helpers.join(" ");
    // The header names only the owner's model; the Fix and Development helper models are read in its tooltip and menu
    // (Human 2026-11-25, message 1e56f39c: "수정, 개발 모델을 표기할 필요가 있나?"; replaces 35750b1b of 2026-11-19).
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", String(modelMenu?.key === key));
    const helperLines = ["workLight", "work"].flatMap(role => { const helper = chosen?.helpers?.[role]?.model ? chosen.helpers[role] : mark?.helperDefaults?.[role];
      return helper?.model ? [t("work.owner.model.helperDetails", t("work.owner.helper." + role), helper.model + (helper.reasoningEffort ? " · " + t("ui." + helper.reasoningEffort) : ""))] : []; });
    button.title = [modelDetails(shown), chosen?.model ? t("work.owner.model.own", name) : "", ...helperLines, t("work.owner.model.change", name)].filter(Boolean).join("\n");
    button.setAttribute("aria-label", t("work.owner.model.change", name) + ", " + button.textContent);
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (modelMenu?.key === key) closeModelMenu(true); else openModelMenu(button, item, name, mark);
    });
    button.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown") return;
      event.preventDefault(); event.stopPropagation();
      if (modelMenu?.key !== key) openModelMenu(button, item, name, mark);
    });
    if (modelMenu?.key === key) { modelMenu.button = button; requestAnimationFrame(placeModelMenu); }
    return button;
  }
  // The menu has the composer's model rows (agent-settings.js renderModelSettings; Human 2026-11-18: "기존 선택기와 포멧이
  // 다른데"): one row each for the owner, the Fix helper and the Development helper, in the composer's order, each with the
  // role's icon and name, a model picker whose list has the vendor tabs, and the reasoning slider. Every row has the same
  // height and starts its controls at the same columns. "기본값" is the first entry of each list.
  const MODEL_VENDORS = [["openai", "OpenAI"], ["anthropic", "Anthropic"], ["google", "Google"]];
  const modelVendor = model => { const id = model.replace(/^antigravity\//, ""); return id.startsWith("claude-") ? "anthropic" : id.startsWith("gemini-") ? "google" : "openai"; };
  const effortLabel = value => {
    const text = value ? t("ui." + value) : t("work.owner.model.reasoningDefault");
    return value === "max" ? "ULTRA" : value && /^[\x20-\x7e]+$/.test(text) ? text.toUpperCase() : text;
  };
  function roleIcon(role) {
    const icons = globalThis.AgentFactoryIcons;
    return icons?.svg(icons.roles[role === "owner" ? "main" : role] || "owner", "agent-role-icon");
  }
  /** The composer's model picker (renderModelPicker): a dropdown button and a list under vendor tabs, the default first. */
  function modelPicker(role, label, defaultLabel, current, models, base, choose) {
    const wrapper = node("label", "", "agent-model-picker");
    const control = node("button", "", "model-picker-button"), popup = node("div", "", "model-picker-popup");
    const tabs = node("div", "", "model-vendor-tabs"), list = node("div", "", "model-picker-list");
    const selected = current?.model || "", text = selected ? modelOptionLabel(selected) : defaultLabel;
    control.type = "button"; control.textContent = text; control.title = text;
    control.dataset.role = role; control.dataset.field = "model";
    control.setAttribute("role", "combobox"); control.setAttribute("aria-haspopup", "dialog"); control.setAttribute("aria-expanded", "false");
    control.setAttribute("aria-label", label + " " + t("ui.model"));
    list.id = "work-owner-model-" + role + "-list"; list.setAttribute("role", "listbox");
    control.setAttribute("aria-controls", list.id);
    tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", t("ui.model.vendor"));
    popup.hidden = true;
    const initial = selected || base;
    let active = initial && models.includes(initial) ? modelVendor(initial) : (MODEL_VENDORS.find(([vendor]) => models.some(model => modelVendor(model) === vendor)) || MODEL_VENDORS[0])[0];
    const close = focus => { popup.hidden = true; control.setAttribute("aria-expanded", "false"); if (focus) control.focus(); };
    const option = (value, caption) => {
      const el = node("button", caption, "model-picker-option"); el.type = "button"; el.dataset.value = value;
      el.setAttribute("role", "option"); el.setAttribute("aria-selected", String(value === selected));
      el.addEventListener("click", event => { event.stopPropagation(); close(true); if (value !== selected) choose(value); });
      return el;
    };
    const show = () => {
      for (const tab of tabs.children) { const on = tab.dataset.vendor === active; tab.setAttribute("aria-selected", String(on)); tab.tabIndex = on ? 0 : -1; }
      const shown = models.filter(model => modelVendor(model) === active).sort(globalThis.AgentFactoryModelOrder);
      list.replaceChildren(option("", defaultLabel), ...shown.map(model => option(model, modelOptionLabel(model))));
      if (!models.length) list.append(node("div", t("work.owner.model.none"), "work-owner-model-empty"));
    };
    const open = () => {
      popup.hidden = false; control.setAttribute("aria-expanded", "true"); show();
      // Under the button when the list fits there (the work tab's owners sit near the top), else above it as in the composer.
      const box = control.getBoundingClientRect(), width = Math.min(Math.max(box.width, 250), innerWidth - 16);
      const below = innerHeight - box.bottom - 12, above = box.top - 12, down = below >= Math.min(popup.scrollHeight, above);
      Object.assign(popup.style, { left: Math.max(8, Math.min(box.left, innerWidth - width - 8)) + "px", width: width + "px",
        top: down ? box.bottom + 4 + "px" : "", bottom: down ? "" : innerHeight - box.top + 4 + "px", maxHeight: Math.max(72, down ? below : above) + "px" });
      list.style.maxHeight = Math.max(32, (down ? below : above) - 48) + "px";
      (list.querySelector('[aria-selected="true"]') || list.querySelector("button"))?.focus();
    };
    for (const [vendor, name] of MODEL_VENDORS) {
      const tab = node("button", name, "model-vendor-tab"); tab.type = "button"; tab.dataset.vendor = vendor;
      tab.setAttribute("role", "tab"); tab.setAttribute("aria-controls", list.id);
      tab.disabled = !models.some(model => modelVendor(model) === vendor);
      tab.addEventListener("click", event => { event.stopPropagation(); if (tab.disabled) return; active = vendor; show(); list.querySelector("button")?.focus(); });
      tab.addEventListener("keydown", event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault(); event.stopPropagation();
        const enabled = [...tabs.children].filter(item => !item.disabled), index = enabled.indexOf(tab);
        const next = event.key === "Home" ? enabled[0] : event.key === "End" ? enabled.at(-1) : enabled[(index + (event.key === "ArrowRight" ? 1 : -1) + enabled.length) % enabled.length];
        next?.click(); next?.focus();
      });
      tabs.append(tab);
    }
    control.addEventListener("click", event => { event.stopPropagation(); if (popup.hidden) open(); else close(false); });
    control.addEventListener("keydown", event => { if (event.key === "ArrowDown" && popup.hidden) { event.preventDefault(); event.stopPropagation(); open(); } });
    popup.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); return; }
      if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key) || !event.target.classList.contains("model-picker-option")) return;
      event.preventDefault(); event.stopPropagation();
      const items = [...list.querySelectorAll("button")], index = items.indexOf(event.target);
      const next = event.key === "Home" ? items[0] : event.key === "End" ? items.at(-1) : items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
      next?.focus();
    });
    wrapper.addEventListener("focusout", event => { if (!wrapper.contains(event.relatedTarget)) close(false); });
    popup.append(tabs, list);
    wrapper.append(node("span", t("ui.model"), "agent-model-caption"), control, popup);
    return wrapper;
  }
  /** The composer's reasoning slider, with "기본" (no own effort) first; it needs a model to keep. */
  function effortSlider(role, label, current, base, choose) {
    const values = ["", ...REASONING_EFFORTS], wrapper = node("label", "", "agent-reasoning-control");
    const output = node("span", "", "agent-reasoning-value"), slider = node("span", "", "agent-reasoning-slider");
    const progress = document.createElement("progress"), ticks = node("span", "", "agent-reasoning-ticks"), control = document.createElement("input");
    progress.max = values.length - 1; progress.setAttribute("aria-hidden", "true"); ticks.setAttribute("aria-hidden", "true");
    for (const value of values) { const tick = node("span"); tick.title = effortLabel(value); ticks.append(tick); }
    Object.assign(control, { type: "range", min: "0", max: String(values.length - 1), step: "1", value: String(Math.max(0, values.indexOf(current?.reasoningEffort || ""))), disabled: !base });
    control.dataset.role = role; control.dataset.field = "reasoningEffort";
    control.setAttribute("aria-label", label + " " + t("ui.reasoning"));
    if (!base) wrapper.title = t("work.owner.model.reasoningNeedsModel");
    const showEffort = () => {
      const value = values[Number(control.value)];
      wrapper.classList.toggle("is-ultra", value === "max");
      output.textContent = effortLabel(value); output.title = value ? t("ui." + value) : t("work.owner.model.reasoningDefault");
      control.setAttribute("aria-valuetext", output.title); progress.value = Number(control.value);
    };
    control.addEventListener("input", showEffort);
    control.addEventListener("change", () => { showEffort(); if (base) choose(base, values[Number(control.value)]); });
    showEffort();
    slider.append(progress, ticks, control);
    wrapper.append(node("span", t("ui.reasoning"), "agent-model-caption"), output, slider);
    return wrapper;
  }
  /** One row: the role's name, its model and its effort. `base` is the model an effort keeps. */
  function modelRow(role, label, defaultLabel, current, models, base, choose) {
    const row = node("div", "", "agent-model-row"); row.dataset.agentRole = role;
    row.setAttribute("role", "group"); row.setAttribute("aria-label", label);
    const name = node("strong", label, "agent-model-name"), icon = roleIcon(role); if (icon) name.prepend(icon);
    // When a choice applies is a ? tip on the first row (Human 2026-12-03, message d9579d68), not a line under the rows.
    if (role === "owner") name.append(globalThis.AgentFactoryComponents.helpTip(t("work.owner.model.next"), { label: t("helpTip.label") }));
    row.append(name, modelPicker(role, label, defaultLabel, current, models, base, model => choose(model, model ? current?.reasoningEffort : undefined)),
      effortSlider(role, label, current, base, choose));
    return row;
  }
  function openModelMenu(button, item, name, mark) {
    closeModelMenu(false);
    const key = roleKey(item);
    // The menu shows what this window sent until the host's next owners update replaces the header.
    const chosen = structuredClone(mark?.sessionModels?.[item.agentId] || {});
    const menu = node("div", "", "aligned-settings work-owner-model-menu"); menu.setAttribute("role", "dialog"); menu.setAttribute("aria-label", t("work.owner.model.menu", name));
    const rows = node("div", "", "work-owner-model-rows");
    const send = (role, model, reasoningEffort) => {
      vscode.postMessage({ type: "work.session.model", chatId: item.chatId, agentId: item.agentId, ...(role === "owner" ? {} : { role }),
        ...(model ? { model, ...(reasoningEffort ? { reasoningEffort } : {}) } : {}) });
      const value = model ? { model, ...(reasoningEffort ? { reasoningEffort } : {}) } : undefined;
      if (role === "owner") { delete chosen.model; delete chosen.reasoningEffort; Object.assign(chosen, value); }
      else { chosen.helpers = { ...chosen.helpers }; if (value) chosen.helpers[role] = value; else delete chosen.helpers[role]; }
      render([role, document.activeElement?.dataset.field]);
    };
    const render = focus => {
      // An effort chosen while the owner follows the default keeps its current model with that effort.
      const models = offeredModels(mark);
      const ownerBase = chosen.model || (item.model && models.includes(item.model) ? item.model : "");
      rows.replaceChildren(modelRow("owner", t("work.owner.model.owner"), t("work.owner.model.default"), chosen.model ? chosen : undefined, models, ownerBase,
        (model, effort) => send("owner", model, effort)));
      for (const role of ["workLight", "work"]) {
        const current = chosen.helpers?.[role];
        rows.append(modelRow(role, t("ui.role." + role), t("work.owner.model.helperDefault"), current, offeredModels(mark), current?.model || "",
          (model, effort) => send(role, model, effort)));
      }
      if (focus) rows.querySelector(`[data-role="${focus[0]}"][data-field="${focus[1] || "model"}"]`)?.focus({ preventScroll: true });
    };
    menu.append(rows);
    menu.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeModelMenu(true); }
    });
    menu.addEventListener("focusout", event => { if (event.relatedTarget && !menu.contains(event.relatedTarget)) closeModelMenu(false); });
    menu.addEventListener("click", event => event.stopPropagation());
    document.body.append(menu);
    modelMenu = { key, menu, button };
    render();
    button.setAttribute("aria-expanded", "true");
    placeModelMenu();
    rows.querySelector(".model-picker-button")?.focus();
  }
  function placeModelMenu() {
    if (!modelMenu) return;
    const button = modelMenu.button?.isConnected ? modelMenu.button : root.querySelector('[data-owner-model="' + CSS.escape(modelMenu.key) + '"]');
    if (!button) { closeModelMenu(false); return; }
    modelMenu.button = button;
    const anchor = button.getBoundingClientRect(), menu = modelMenu.menu, width = menu.offsetWidth, height = menu.offsetHeight;
    const below = anchor.bottom + 4 + height <= innerHeight || anchor.top - 4 - height < 0;
    menu.style.left = Math.max(4, Math.min(anchor.left, innerWidth - width - 4)) + "px";
    menu.style.top = Math.max(4, below ? anchor.bottom + 4 : anchor.top - 4 - height) + "px";
  }
  function closeModelMenu(refocus) {
    if (!modelMenu) return;
    const { menu, button } = modelMenu; modelMenu = undefined;
    menu.remove();
    if (button?.isConnected) { button.setAttribute("aria-expanded", "false"); if (refocus) button.focus({ preventScroll: true }); }
  }
  // A click outside the menu, or the window moving under it, closes it.
  document.addEventListener("pointerdown", event => {
    if (modelMenu && !modelMenu.menu.contains(event.target) && !modelMenu.button?.contains(event.target)) closeModelMenu(false);
  }, true);
  addEventListener("resize", () => closeModelMenu(false));
  document.addEventListener("scroll", event => { if (modelMenu && !modelMenu.menu.contains(event.target)) closeModelMenu(false); }, { capture: true, passive: true });
  return { button: ownerModelButton, close: closeModelMenu };
};
