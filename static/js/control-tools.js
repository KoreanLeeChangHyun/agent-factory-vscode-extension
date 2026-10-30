/* Tools screen: the plugin's agent-facing tools from its generated catalog, grouped by area, read-only.
   A row opens to its arguments; the project and run options are bound by the runtime and never listed. */
(function () {
  "use strict";
  // Areas in the order the catalog lists them; a script outside these keeps its own name.
  const GROUPS = [["image", ["imagegen"]], ["messages", ["messages"]], ["memory", ["memory"]],
    ["documents", ["search_documents", "catalog_documents", "experience", "sync_documents", "export_documents"]],
    ["lessons", ["lessons"]], ["runs", ["exec", "operation_records"]], ["evidence", ["evidence"]], ["testing", ["testing"]],
    ["diagrams", ["archify"]], ["conductor", ["loop", "coordination", "commit"]], ["domains", ["domains"]]];
  const ROLES = ["main", "work", "explore", "verification"];
  globalThis.AgentFactoryControlTools = function ({ container, vscode, t }) {
    const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
    let tools, error = "", pending, requestId = 0, visible = false, query = "";
    const toolbar = node("div", "", "control-tools-toolbar");
    const search = node("input", "", "control-tools-search"); search.type = "search";
    search.placeholder = t("tools.search"); search.setAttribute("aria-label", t("tools.search"));
    const count = node("span", "", "control-tools-count"); count.setAttribute("aria-live", "polite");
    toolbar.append(search, count);
    const list = node("div", "", "control-tools-list");
    container.replaceChildren(toolbar, list);
    search.addEventListener("input", () => { query = search.value.trim().toLowerCase(); render(); });

    function request() {
      pending = ++requestId; error = "";
      vscode.postMessage({ type: "tools.request", requestId: pending });
      render();
    }
    const groupOf = tool => GROUPS.find(([, scripts]) => scripts.includes(tool.script))?.[0] ?? tool.script;
    const groupLabel = key => GROUPS.some(([name]) => name === key) ? t("tools.group." + key) : key;
    const roleText = roles => roles.length === ROLES.length ? t("tools.role.all") : roles.map(role => t("tools.role." + role)).join(" · ");
    const matches = tool => !query || [tool.name, tool.script, tool.command || "", tool.description, groupLabel(groupOf(tool))]
      .some(text => text.toLowerCase().includes(query));

    function row(tool) {
      const details = node("details", "", "control-tools-row");
      const summary = node("summary");
      const name = node("code", tool.name, "control-tools-name");
      const effect = node("span", t("tools.effect." + tool.effect), "control-tools-effect");
      effect.dataset.effect = tool.effect; effect.title = t("tools.effect." + tool.effect + ".title");
      const description = node("span", tool.description, "control-tools-description"); description.title = tool.description;
      summary.append(name, effect, node("span", roleText(tool.roles), "control-tools-roles"), description);
      const body = node("div", "", "control-tools-detail");
      body.append(node("p", tool.description, "control-tools-full"));
      const facts = node("dl", "", "control-tools-facts");
      facts.append(node("dt", t("tools.command")), node("dd", tool.script + ".py" + (tool.command ? " " + tool.command : "")),
        node("dt", t("tools.roles")), node("dd", tool.roles.map(role => t("tools.role." + role)).join(" · ")));
      body.append(facts);
      if (tool.arguments.length) {
        const args = node("ul", "", "control-tools-arguments");
        for (const arg of tool.arguments) {
          const item = node("li");
          item.append(node("code", arg.name), node("span", arg.kind, "control-tools-kind"));
          if (arg.required) item.append(node("span", t("tools.argument.required"), "control-tools-required"));
          if (arg.description) item.append(node("span", arg.description, "control-tools-argument-description"));
          args.append(item);
        }
        body.append(args);
      } else body.append(node("p", t("tools.noArguments"), "control-tools-note"));
      details.append(summary, body);
      return details;
    }

    function render() {
      if (!tools) {
        count.textContent = "";
        list.replaceChildren(node("p", error || t("tools.loading"), "control-tools-note"));
        if (error) { const retry = node("button", t("tools.retry"), "maestro-button"); retry.type = "button"; retry.addEventListener("click", request); list.append(retry); }
        return;
      }
      const shown = tools.filter(matches);
      count.textContent = t("tools.count", shown.length);
      if (!shown.length) { list.replaceChildren(node("p", t("tools.noMatch"), "control-tools-note")); return; }
      const groups = new Map();
      for (const tool of shown) { const key = groupOf(tool); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(tool); }
      list.replaceChildren(...[...groups].map(([key, members]) => {
        const section = node("section", "", "control-tools-group");
        const heading = node("h2", groupLabel(key)); heading.append(node("span", String(members.length), "control-tools-group-count"));
        section.append(heading, ...members.map(row));
        return section;
      }));
    }

    render();
    return {
      setVisible(next) {
        visible = next;
        if (visible && !tools && pending === undefined) request();
      },
      receive(message) {
        if (message.type !== "tools.catalog" || message.requestId !== pending) return false;
        pending = undefined;
        if (Array.isArray(message.tools)) tools = message.tools; else error = message.error || t("tools.unavailable");
        render();
        return true;
      }
    };
  };
})();
