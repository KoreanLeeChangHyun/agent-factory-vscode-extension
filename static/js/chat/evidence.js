(function () {
  "use strict";
  globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
  globalThis.AgentFactoryChat.evidence = function (host) {
    const { state, container, t, persist } = host;
    state.evidenceSelections = (Array.isArray(state.evidenceSelections) ? state.evidenceSelections : [])
      .filter(item => item && typeof item.title === "string" && item.documentContext && typeof item.documentContext === "object");
    function render() {
      container.replaceChildren();
      const entries = state.evidenceSelections || [];
      container.hidden = entries.length === 0;
      for (const [index, item] of entries.entries()) {
        const row = document.createElement("div"); row.className = "composer-evidence-entry";
        const title = document.createElement("span"); title.textContent = item.title;
        const remove = document.createElement("button"); remove.type = "button";
        remove.textContent = t("experience.remove"); remove.setAttribute("aria-label", t("experience.remove") + ": " + item.title);
        remove.addEventListener("click", () => { state.evidenceSelections.splice(index, 1); render(); persist(); });
        row.append(title, remove); container.append(row);
      }
    }
    function receive(message) {
      const context = message.documentContext;
      if (!context || typeof context !== "object") return;
      const entries = state.evidenceSelections ||= [];
      const key = JSON.stringify(context);
      if (!entries.some(item => JSON.stringify(item.documentContext) === key)) entries.push({ title: message.title, documentContext: context });
      render(); persist();
    }
    function context() {
      const result = {};
      for (const item of state.evidenceSelections || []) {
        for (const key of ["selections", "required", "evidenceSelections"]) {
          for (const selected of item.documentContext[key] || []) {
            const values = result[key] ||= [];
            if (!values.some(value => JSON.stringify(value) === JSON.stringify(selected))) values.push(selected);
          }
        }
      }
      return Object.keys(result).length ? result : undefined;
    }
    function clear() { state.evidenceSelections = []; render(); }
    function restore(documentContext) {
      clear();
      for (const key of ["selections", "required", "evidenceSelections"]) {
        for (const source of documentContext?.[key] || []) {
          state.evidenceSelections.push({ title: source.path || source.id || source.runId || t("experience.selected"),
            documentContext: { [key]: [source] } });
        }
      }
      render();
    }
    render();
    return { render, receive, context, clear, restore };
  };
})();
