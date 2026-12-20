globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The general settings rows of a Conductor chat: the periodic documents check, followed by
// the model and provider settings (split from agent-settings.js at unit 30).
globalThis.AgentFactoryChat.generalPermissions = function (host) {
  "use strict";

  const {
    state, t, vscode, renderModelSettings
  } = host;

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
      // The former execution permission select is the composer's permission mode now (design-main-chat 26).
      menu.append(createDocsAuditSetting());
    }
    if (state.role === "main") renderModelSettings(document.getElementById("global-agent-settings"), true, true);
    host.chatProviders.renderProviderSettings();
  }

  return { renderGeneralSettings };
};
