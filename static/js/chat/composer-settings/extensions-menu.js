globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// "/mcp", "/hooks" and "/skills" in a single's composer (design-main-chat 30.1), as Claude Code has them, for every provider.
// The plugin reads each provider's own configuration (`exec.py extensions`); this menu shows it in the same list component
// as the "/" and "@" menus. An MCP server's tools replace the list as its next page (no fold); "←" or Esc goes back.
// What a provider cannot do stays visible, disabled, with its reason in a ? tip.
globalThis.AgentFactoryChat.extensionsMenu = function (host) {
  "use strict";

  const { t, vscode, prompt, menu, components, isComposing, insertCommand } = host;
  const PROVIDERS = { claude: "Claude", codex: "Codex", antigravity: "Gemini" };
  const STATUS_TONES = { connected: "success", managed: "success", failed: "error", "needs-auth": "attention", pending: "attention" };
  // The plugin names reasons in English; the chat shows the known ones in its own language.
  const REASONS = {
    "Agent Factory needs this server; it is attached to every run and cannot be switched off": "extensions.reason.protected",
    "This provider does not read the folder this Skill is in": "extensions.reason.skill.folder",
    "This Skill sets user-invocable: false; only the model can use it": "extensions.reason.skill.model",
    "Agent Factory runs this hook for its own work (team messages, role rules); it cannot be switched off here": "extensions.reason.hook.internal",
    "agy reports no hook runs; only a PreToolUse hook that blocks a tool is shown, from the tool's error": "extensions.reason.hook.runs.antigravity",
    "agy --print has no channel that returns approval requests, so MCP tools run without approval cards": "extensions.reason.approval.antigravity",
    "agy has no MCP sign-in command; add the server's credentials as headers or environment variables": "extensions.reason.login.antigravity",
    "Codex provides this server itself (ChatGPT apps); switch it in Codex settings": "extensions.reason.builtin.codex",
    "Claude reconnects every server when a run starts; this checks the connection now": "extensions.reason.reconnect.claude",
    "Codex starts the servers again for the next run; this checks the connection now": "extensions.reason.reconnect.codex",
    "agy connects the servers when a run starts; this checks the connection now": "extensions.reason.reconnect.antigravity"
  };
  let open = false, view = "", server = "", documentValue = null, error = "", waiting = false, active = 0;
  const busy = new Set();
  // A known value in the chat's language; an unknown one (a newer provider's source or status) as the provider wrote it.
  const named = (prefix, value) => { const text = t(prefix + value); return text === prefix + value ? String(value || "") : text; };
  const said = text => (REASONS[text] ? t(REASONS[text]) : text) || "";
  const pluginReason = text => text && text.startsWith("Plugin servers are switched with their plugin") ? t("extensions.reason.plugin", text.split(": ").pop()) : said(text);

  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function tip(text) { return components?.helpTip ? components.helpTip(text, { label: t("helpTip.label") }) : el("span"); }
  function chip(text) { return el("span", text, "prompt-shortcut-source"); }
  function request(check) {
    waiting = true;
    if (check) vscode.postMessage({ type: "extensions.request", check: true });
    else vscode.postMessage({ type: "extensions.request" });
  }
  /** Opens one view; MCP servers are checked (connected, tools) each time the list opens, as Claude Code's /mcp does. */
  function show(kind) {
    view = kind; server = ""; open = true; active = 0; error = "";
    request(kind === "mcp");
    render();
  }
  function close() {
    if (!open) return;
    open = false; view = ""; server = "";
    menu.hidden = true; menu.replaceChildren();
    prompt.removeAttribute("aria-activedescendant");
    prompt.setAttribute("aria-expanded", "false");
  }
  function receive(message) {
    waiting = false;
    if (message.document && typeof message.document === "object") documentValue = message.document;
    error = typeof message.error === "string" ? message.error : "";
    if (typeof message.server === "string") busy.delete(message.server);
    else busy.clear();
    if (open) render();
  }

  // Rows ---------------------------------------------------------------------------------------------------------------
  function statusText(entry) {
    const parts = [named("extensions.status.", entry.status)];
    if (Number.isInteger(entry.toolCount) && entry.status !== "disabled") parts.push(t("extensions.tools.count", entry.toolCount));
    if (entry.detail && entry.status === "failed") parts.push(entry.detail);
    return parts.join(" · ");
  }
  function serverRows() {
    const mcp = documentValue?.mcp;
    return (mcp?.servers || []).map(entry => {
      const reason = entry.protected || entry.toggle === false ? pluginReason(entry.reason) : "";
      const row = el("li", undefined, "prompt-shortcut-option extensions-option");
      row.dataset.server = entry.name;
      const dot = components?.statusDot ? components.statusDot({ tone: STATUS_TONES[entry.status] || "neutral", pulse: busy.has(entry.name), label: named("extensions.status.", entry.status) }) : el("span");
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", entry.name), chip(named("extensions.scope.", entry.scope)), chip(entry.transport));
      choose.append(title, el("span", busy.has(entry.name) ? t("extensions.status.checking") : statusText(entry), "prompt-shortcut-preview"));
      row.append(dot, choose);
      if (entry.status === "pending") row.append(tip(t("extensions.pending")));
      if (entry.status === "needs-auth") row.append(tip(entry.login ? t("extensions.login", entry.login) : said(mcp.reasons?.login) || t("extensions.status.needs-auth")));
      const reconnect = components.button({ label: t("extensions.reconnect"), size: "small", variant: "ghost", disabled: Boolean(entry.protected || busy.has(entry.name) || entry.status === "disabled"),
        className: "extensions-reconnect", onClick: event => { event.stopPropagation(); busy.add(entry.name); waiting = true; vscode.postMessage({ type: "extensions.mcp.reconnect", server: entry.name }); render(); } });
      const toggle = el("input", undefined, "general-switch extensions-switch");
      toggle.type = "checkbox";
      toggle.setAttribute("role", "switch");
      toggle.checked = entry.enabled !== false;
      toggle.disabled = Boolean(reason) || busy.has(entry.name);
      toggle.setAttribute("aria-label", t(toggle.checked ? "extensions.disable" : "extensions.enable", entry.name));
      toggle.addEventListener("click", event => event.stopPropagation());
      toggle.addEventListener("change", () => { busy.add(entry.name); waiting = true; vscode.postMessage({ type: "extensions.mcp.toggle", server: entry.name, enabled: toggle.checked }); render(); });
      row.append(reconnect, toggle);
      if (reason) row.append(tip(reason));
      return { row, choose: () => { if (entry.tools?.length) { server = entry.name; active = 0; render(); } } };
    });
  }
  function toolRows() {
    const entry = (documentValue?.mcp?.servers || []).find(item => item.name === server);
    return (entry?.tools || []).map(tool => {
      const row = el("li", undefined, "prompt-shortcut-option extensions-option");
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", tool.name));
      choose.append(title, el("span", tool.description || "", "prompt-shortcut-preview"));
      row.append(choose);
      return { row, choose: () => {} };
    });
  }
  function hookRows() {
    const items = documentValue?.hooks?.items || [];
    const rows = [];
    let event = "";
    for (const item of items) {
      if (item.event !== event) { event = item.event; rows.push({ section: event }); }
      const row = el("li", undefined, "prompt-shortcut-option extensions-option");
      if (!item.enabled) row.setAttribute("aria-disabled", "true");
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", item.matcher || t("extensions.hooks.allTools")), chip(named("extensions.source.", item.source)));
      if (item.trust && item.trust !== "trusted" && item.trust !== "managed") title.append(chip(named("extensions.trust.", item.trust)));
      if (!item.enabled) title.append(chip(t("extensions.status.disabled")));
      if (item.when === "role") title.append(chip(t("extensions.hooks.role")));
      choose.append(title, el("code", item.command, "prompt-shortcut-preview extensions-command"));
      row.append(choose);
      if (item.reason) row.append(tip(said(item.reason)));
      rows.push({ row, choose: () => {} });
    }
    return rows;
  }
  function skillRows() {
    return (documentValue?.skills?.items || []).map(item => {
      const row = el("li", undefined, "prompt-shortcut-option extensions-option");
      if (!item.available) row.setAttribute("aria-disabled", "true");
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", "/" + item.name), chip(named("extensions.source.", item.source)),
        chip(t(item.modelInvocation ? "extensions.skills.model" : "extensions.skills.manual")));
      const providers = el("span", undefined, "extensions-providers");
      for (const [key, label] of Object.entries(PROVIDERS)) {
        const mark = el("span", label, "extensions-provider");
        if (!(item.providers || []).includes(key)) mark.dataset.absent = "true";
        providers.append(mark);
      }
      title.append(providers);
      choose.append(title, el("span", item.description || "", "prompt-shortcut-preview"));
      row.append(choose);
      if (item.reason) row.append(tip(said(item.reason)));
      return { row, choose: () => { if (item.available) { close(); insertCommand("/" + item.name + " "); } } };
    });
  }

  // Menu ---------------------------------------------------------------------------------------------------------------
  let current = [];
  function heading() {
    const head = el("div", undefined, "prompt-shortcut-heading");
    if (server) {
      head.append(components.button({ label: "←", size: "small", variant: "ghost", ariaLabel: t("extensions.back"), className: "extensions-back",
        onClick: () => { server = ""; active = 0; render(); } }), el("strong", t("extensions.tools.title", server)));
      return head;
    }
    head.append(el("strong", t("extensions.title." + view)));
    const part = view === "skills" ? null : documentValue?.[view];
    const files = part?.configFiles || [];
    const notes = Object.values(part?.reasons || {}).map(said).filter(Boolean);
    if (files.length || notes.length) head.append(tip([files.length ? t("extensions.configFiles", files.join("\n")) : "", ...notes].filter(Boolean).join("\n")));
    if (view === "mcp") head.append(components.button({ label: t("extensions.checkAgain"), size: "small", variant: "ghost", disabled: waiting, className: "extensions-check",
      onClick: () => { request(true); render(); } }));
    return head;
  }
  const ROWS = { mcp: serverRows, hooks: hookRows, skills: skillRows };
  /** The loading or empty line, when there are no rows to show. */
  function placeholder() {
    if (!documentValue || (waiting && !current.length)) {
      const pending = el("li", undefined, "prompt-shortcut-empty");
      if (globalThis.AgentFactoryLoading?.mark) globalThis.AgentFactoryLoading.mark(pending, t("extensions.loading"));
      else pending.append(t("extensions.loading"));
      return pending;
    }
    if (current.length) return null;
    return el("li", t("extensions.empty." + (server ? "tools" : view)), "prompt-shortcut-empty");
  }
  function option(entry, position) {
    const row = entry.row;
    row.id = "extensions-option-" + position;
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(position === active));
    const own = event => !event.target.closest("button, input");
    row.addEventListener("mousedown", event => { if (own(event)) event.preventDefault(); });
    row.addEventListener("click", event => { if (own(event)) { active = position; entry.choose(); } });
    return row;
  }
  function render() {
    if (!open) return;
    menu.replaceChildren();
    menu.hidden = false;
    prompt.setAttribute("aria-expanded", "true");
    const listbox = el("ul", undefined, "prompt-shortcut-list extensions-list");
    listbox.id = "extensions-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("extensions.title." + view));
    prompt.setAttribute("aria-controls", listbox.id);
    const built = (server ? toolRows : ROWS[view])();
    current = built.filter(entry => entry.row);
    active = Math.min(active, Math.max(0, current.length - 1));
    const empty = placeholder();
    if (empty) listbox.append(empty);
    built.forEach(entry => listbox.append(entry.section ? el("li", entry.section, "prompt-shortcut-section") : option(entry, current.indexOf(entry))));
    if (error) menu.append(el("p", error, "prompt-shortcut-status"));
    menu.prepend(heading());
    menu.append(listbox);
    if (current[active]) prompt.setAttribute("aria-activedescendant", "extensions-option-" + active);
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  function keydown(event) {
    if (!open || isComposing(event)) return false;
    if (event.key === "Escape" || (event.key === "ArrowLeft" && server && !prompt.value)) {
      if (server) { server = ""; active = 0; render(); } else close();
      return true;
    }
    if (!current.length) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { active = (active + (event.key === "ArrowDown" ? 1 : current.length - 1)) % current.length; render(); return true; }
    if (event.key === "Enter" && !event.shiftKey) { current[active]?.choose(); return true; }
    return false;
  }
  document.addEventListener("pointerdown", event => { if (open && event.target !== prompt && !menu.contains(event.target)) close(); });
  prompt.addEventListener("keydown", function (event) {
    if (keydown(event)) { event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation(); }
  }, true);
  prompt.addEventListener("input", function () { if (open && prompt.value.trim()) close(); });
  return { show, receive, close, get open() { return open; } };
};
