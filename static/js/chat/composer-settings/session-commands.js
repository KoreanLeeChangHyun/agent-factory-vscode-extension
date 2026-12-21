globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Claude Code's output styles, side questions, recaps, usage limits and command arguments in a single's composer
// (design-main-chat 31, docs/skills/design-main-chat/references/styles-side-questions-usage.md), the same for every provider.
// composer-input.js adds these commands to its common registry; what a provider cannot do is disabled with its reason.
globalThis.AgentFactoryChat.sessionCommands = function (host) {
  "use strict";

  const { state, t, vscode, prompt, menu, components, isComposing, appendNotice, appendEntry, createId, persist, uiLocale, openModelMenu } = host;
  const single = () => state.role === "main" && state.readOnly !== true;
  const settings = () => host.agentSettings();
  const styles = () => state.capabilities?.outputStyles;
  const side = () => state.capabilities?.sideQuestions;
  const BUILTIN = ["default", "Proactive", "Concise", "Explanatory", "Learning"];
  const PLUGIN_REASONS = { "has no output styles": "outputStyle.reason.prompt" };

  const REGISTRY = [
    { name: "output-style", argumentHint: "[style]" },
    { name: "btw", argumentHint: "<question>" },
    { name: "recap" },
    { name: "usage", aliases: ["cost", "stats"] }
  ];
  const sideReason = () => {
    if (side()?.supported !== true) return side()?.reason || t("sideQuestion.unsupported");
    return state.agentId ? "" : t("sideQuestion.empty");
  };
  const BLOCKERS = {
    "output-style": () => styles()?.items?.length ? "" : t("outputStyle.unsupported"),
    btw: sideReason,
    recap: sideReason
  };

  // Output styles (31.2) ------------------------------------------------------------------------------------------------
  const styleLabel = name => name === "default" ? "Default" : name;
  const currentStyle = () => state.outputStyle || styles()?.default || "default";
  function styleDescription(style) {
    return BUILTIN.includes(style.name) ? t("outputStyle.description." + style.name.toLowerCase()) : style.description || "";
  }
  function selectStyle(style) {
    state.outputStyle = style.name;
    persist();
    appendNotice("info", t("outputStyle.selected", styleLabel(style.name)));
  }
  function outputStyle(args) {
    if (!args) { openStyles(); return; }
    const style = styles().items.find(item => item.name.toLowerCase() === args.toLowerCase());
    if (!style) { appendNotice("warning", t("outputStyle.unknown", args)); prompt.value = "/output-style " + args; host.changed(); return; }
    selectStyle(style);
  }
  /** What a submitted message carries: the chat's own choice; without one the plugin uses Claude's outputStyle setting. */
  function executionField() {
    return single() && styles() && state.outputStyle ? { outputStyle: state.outputStyle } : {};
  }

  let open = false, active = 0, rows = [];
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function openStyles() {
    open = true;
    active = Math.max(0, styles().items.findIndex(item => item.name.toLowerCase() === currentStyle().toLowerCase()));
    render();
  }
  function close() {
    if (!open) return;
    open = false;
    menu.hidden = true;
    menu.replaceChildren();
    prompt.removeAttribute("aria-activedescendant");
    prompt.setAttribute("aria-expanded", "false");
  }
  function render() {
    menu.replaceChildren();
    menu.hidden = false;
    prompt.setAttribute("aria-expanded", "true");
    const head = el("div", undefined, "prompt-shortcut-heading");
    head.append(el("strong", t("outputStyle.title")));
    const reason = styles()?.reason;
    if (reason && components?.helpTip) {
      const known = Object.entries(PLUGIN_REASONS).find(([text]) => reason.includes(text));
      head.append(components.helpTip(known ? t(known[1]) : reason, { label: t("helpTip.label") }));
    }
    const list = el("ul", undefined, "prompt-shortcut-list");
    list.id = "output-style-list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", t("outputStyle.title"));
    prompt.setAttribute("aria-controls", list.id);
    rows = styles().items;
    rows.forEach((style, index) => {
      const row = el("li", undefined, "prompt-shortcut-option");
      row.id = "output-style-option-" + index;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", styleLabel(style.name)), el("span", t("outputStyle.source." + style.source), "prompt-shortcut-source"));
      if (style.name.toLowerCase() === currentStyle().toLowerCase()) title.append(el("span", "✓", "output-style-current"));
      choose.append(title, el("span", styleDescription(style), "prompt-shortcut-preview"));
      row.append(choose);
      row.addEventListener("mousedown", event => event.preventDefault());
      row.addEventListener("click", () => { close(); selectStyle(style); });
      list.append(row);
    });
    menu.append(head, list);
    prompt.setAttribute("aria-activedescendant", "output-style-option-" + active);
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  prompt.addEventListener("keydown", event => {
    if (!open || isComposing(event)) return;
    let handled = true;
    if (event.key === "Escape") close();
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") { active = (active + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length; render(); }
    else if (event.key === "Enter" && !event.shiftKey) { const style = rows[active]; close(); if (style) selectStyle(style); }
    else handled = false;
    if (handled) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  prompt.addEventListener("input", () => { if (open && prompt.value.trim()) close(); });
  document.addEventListener("pointerdown", event => { if (open && event.target !== prompt && !menu.contains(event.target)) close(); });

  // Side questions and recaps (31.3, 31.4) --------------------------------------------------------------------------------
  function ask(question, recap) {
    const id = "side-" + createId();
    appendEntry({ type: "side", id, kind: recap ? "recap" : "btw", ...(recap ? {} : { question }), pending: true, at: Date.now() });
    vscode.postMessage({ type: "sideQuestion.ask", id, ...(recap ? { recap: true } : { question }) });
  }
  function btw(args) {
    if (args) { ask(args.slice(0, 2000), false); return; }
    const last = (state.timeline || []).findLast(item => item.type === "side" && item.kind === "btw");
    const node = last && document.querySelector('[data-side-id="' + CSS.escape(last.id) + '"]');
    if (node) node.scrollIntoView({ block: "nearest" });
    else appendNotice("info", t("sideQuestion.none"));
  }
  function answered(message) {
    const entry = (state.timeline || []).find(item => item.type === "side" && item.id === message.id);
    if (!entry) return;
    delete entry.pending;
    if (typeof message.answer === "string") entry.answer = message.answer;
    else entry.error = typeof message.error === "string" && message.error ? message.error : t("sideQuestion.invalid");
    persist();
    const content = document.querySelector('[data-side-id="' + CSS.escape(entry.id) + '"]');
    if (content) view(content, entry, renderMarkdown);
  }
  let renderMarkdown = (node, text) => { node.textContent = text; };
  /** A side question's or recap's row: apart from the conversation, with its own close button (no fold). */
  function view(content, entry, markdown) {
    renderMarkdown = markdown || renderMarkdown;
    content.replaceChildren();
    content.classList.add("side-question");
    content.dataset.sideId = entry.id;
    const head = el("div", undefined, "side-question-head");
    head.append(el("span", t(entry.kind === "recap" ? "recap.label" : "sideQuestion.label"), "side-question-label"));
    if (entry.question) head.append(el("span", entry.question, "side-question-text"));
    head.append(components.iconButton({ icon: "×", ariaLabel: t("sideQuestion.dismiss"), className: "side-question-close", onClick: () => dismiss(entry, content) }));
    const body = el("div", undefined, "side-question-body");
    if (entry.pending) body.append(components.spinner?.() || "", el("span", t(entry.kind === "recap" ? "recap.waiting" : "sideQuestion.waiting"), "side-question-waiting"));
    else if (entry.error) body.append(el("span", entry.error, "side-question-error"));
    else renderMarkdown(body, entry.answer || "");
    content.append(head, body);
  }
  function dismiss(entry, content) {
    const index = state.timeline.indexOf(entry);
    if (index >= 0) state.timeline.splice(index, 1);
    content.closest(".message")?.remove();
    persist();
  }

  // Automatic recap when the Human comes back (31.4): Claude Code's conditions, once, never twice in a row.
  const AWAY_MS = 3 * 60 * 1000;
  let blurredAt = 0;
  const timeOf = value => typeof value === "number" ? value : Date.parse(value || "") || 0;
  function recapOnReturn() {
    const away = blurredAt;
    blurredAt = 0;
    if (!away || !single() || state.running || state.queueCount || sideReason() || state.capabilities?.sessionRecap?.auto === false) return;
    const timeline = state.timeline || [];
    const lastAnswer = timeline.findLast(item => item.type === "assistant" && item.phase === "final" && !item.streaming);
    if (!lastAnswer || Date.now() - timeOf(lastAnswer.at) < AWAY_MS || timeOf(lastAnswer.at) > away) return;
    if (timeline.filter(item => item.type === "user").length < 3 || timeline.at(-1)?.kind === "recap") return;
    ask(undefined, true);
  }
  window.addEventListener("blur", () => { blurredAt = blurredAt || Date.now(); });
  window.addEventListener("focus", recapOnReturn);

  // Usage limits (31.5) -------------------------------------------------------------------------------------------------
  let accounts = {};
  const WARN_PERCENT = 85;
  const WINDOWS = [["fiveHour", "usage.window.fiveHour"], ["weekly", "usage.window.weekly"]];
  const modelNow = () => settings()?.sessionAgentValue?.("model", true) || state.model || "";
  function pool() {
    const model = modelNow(), id = model.replace(/^antigravity\//, "");
    if (id.startsWith("gemini-")) return /(?:^|-)argon(?:-|$)/.test(id) ? "antigravity-gemini-argon" : "antigravity-gemini";
    if (model.startsWith("antigravity/")) return "antigravity-claude-gpt";
    return model.startsWith("claude-") ? "claude" : "codex";
  }
  function windows() {
    const account = accounts[pool()] && typeof accounts[pool()] === "object" ? accounts[pool()] : {};
    return WINDOWS.map(([key, label]) => ({ key, label: t(label), used: account[key + "UsedPercent"] ?? state[key + "UsedPercent"],
      resets: account[key + "ResetsAt"] ?? state[key + "ResetsAt"] })).filter(item => typeof item.used === "number");
  }
  function resetText(seconds) {
    if (typeof seconds !== "number" || seconds <= 0) return "—";
    const date = new Date(seconds * 1000), time = { hour: "2-digit", minute: "2-digit" };
    return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString(uiLocale(), time)
      : date.toLocaleString(uiLocale(), { month: "numeric", day: "numeric", weekday: "short", ...time });
  }
  const percent = value => value.toLocaleString(uiLocale(), { maximumFractionDigits: 0 }) + "%";
  function usage() {
    // `/cost` (Claude Code): this conversation's tokens and cost first (design-main-chat 32.4), then the account limits.
    const spent = globalThis.AgentFactoryRunUsage?.total(state);
    if (spent) appendNotice("info", t("usage.total.line", globalThis.AgentFactoryRunUsage.text(spent, t)));
    const found = windows();
    if (!found.length) { appendNotice("info", t("usage.none")); return; }
    // A window whose refill time has passed has no current reading; it is named so, not shown with an old percentage.
    const now = Date.now() / 1000;
    appendNotice("info", t("usage.line", found.map(item => item.resets && item.resets <= now ? t("usage.window.stale", item.label)
      : t("usage.window", item.label, percent(item.used), resetText(item.resets))).join(" · ")));
  }
  /** Near, at and past each window's limit: one line each, per window and refill time. */
  function watchUsage() {
    if (!single()) return;
    const alerts = state.usageAlerts && typeof state.usageAlerts === "object" ? state.usageAlerts : {};
    const now = Date.now() / 1000;
    let changed = false;
    for (const item of windows()) {
      const key = pool() + ":" + item.key + ":" + (item.resets || 0);
      const seen = alerts[key];
      if (seen === "reached" && item.resets && item.resets <= now) { appendNotice("info", t("usage.reset", item.label)); alerts[key] = "reset"; changed = true; }
      else if (item.used >= 100 && seen !== "reached" && seen !== "reset" && !(item.resets && item.resets <= now)) {
        appendNotice("warning", t("usage.reached", item.label, resetText(item.resets))); alerts[key] = "reached"; changed = true;
      } else if (item.used >= WARN_PERCENT && item.used < 100 && !seen) {
        appendNotice("warning", t("usage.near", percent(item.used), item.label, resetText(item.resets))); alerts[key] = "warned"; changed = true;
      }
    }
    if (changed) { state.usageAlerts = Object.fromEntries(Object.entries(alerts).slice(-40)); persist(); }
  }
  setInterval(watchUsage, 60 * 1000);

  // Command arguments (31.6) --------------------------------------------------------------------------------------------
  const ALIASES = ["opus", "sonnet", "haiku", "fable"];
  function resolveModel(name) {
    const models = settings()?.modelChoices?.() || [], wanted = name.toLowerCase();
    return models.find(model => model === name) || models.find(model => model.toLowerCase() === wanted)
      || (ALIASES.includes(wanted) ? models.find(model => model.startsWith("claude-") && model.includes(wanted)) : undefined)
      || models.find(model => model.toLowerCase().includes(wanted));
  }
  function keepDraft(command, args) { prompt.value = "/" + command + " " + args; host.changed(); }
  function model(args) {
    if (!args) { openModelMenu(); return; }
    const found = resolveModel(args);
    if (!found) { appendNotice("warning", t("command.model.unknown", args)); keepDraft("model", args); return; }
    settings().setChatSetting("model", found);
    appendNotice("info", t("command.model.selected", settings().modelOptionLabel?.(found) || found));
  }
  function effort(args) {
    if (!args) { openModelMenu(); return; }
    const level = args.toLowerCase();
    const current = () => settings().sessionAgentValue("reasoningEffort", true) || t("command.effort.default");
    if (level === "status") { appendNotice("info", t("command.effort.current", current())); return; }
    if (level !== "auto" && !(settings()?.effortChoices?.() || []).includes(level)) { appendNotice("warning", t("command.effort.unknown", args)); keepDraft("effort", args); return; }
    settings().setChatSetting("reasoningEffort", level === "auto" ? "" : level);
    appendNotice("info", t("command.effort.selected", level === "auto" ? t("command.effort.default") : level));
  }
  function fast(args) {
    const value = args.toLowerCase();
    if (!value) { openModelMenu(); return; }
    if (value !== "on" && value !== "off") { appendNotice("warning", t("command.fast.unknown", args)); keepDraft("fast", args); return; }
    settings().setChatSetting("fast", value === "on");
    appendNotice("info", t(value === "on" ? "command.fast.on" : "command.fast.off"));
  }

  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type === "sideQuestion.answer") answered(message);
    if (message?.type === "usage.accounts" && message.accounts && typeof message.accounts === "object") { accounts = message.accounts; watchUsage(); }
  });

  return {
    registry: REGISTRY, blockers: BLOCKERS,
    actions: { "output-style": outputStyle, btw, recap: () => ask(undefined, true), usage, model, effort, fast },
    executionField, renderEntry: view, close, get open() { return open; }
  };
};
