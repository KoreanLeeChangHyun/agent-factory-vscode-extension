globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// The composer's input as Claude Code has it (design-main-chat 27, docs/skills/design-main-chat/references/input-commands.md):
// "/" lists the app commands of the common registry and the provider's Skills and custom commands above the saved prompts,
// "@" lists the working folder's files and folders, and images follow the provider's limits. What a provider cannot do is
// shown disabled with its reason; nothing here branches on the provider's name except through the plugin's capability.
globalThis.AgentFactoryChat.composerInput = function (host) {
  "use strict";

  const { state, t, vscode, prompt, persist, resizePrompt, updateComposerControls, isComposing, appendNotice, modelButton } = host;
  const components = globalThis.AgentFactoryComponents;
  const changed = () => { state.draft = prompt.value; resizePrompt(); updateComposerControls(); persist(); };
  // Output styles, /btw, /recap, /usage and command arguments (design-main-chat 31) live in session-commands.js.
  const session = globalThis.AgentFactoryChat.sessionCommands({ ...host, changed, components, menu: document.getElementById("output-style-menu"),
    openModelMenu: () => openModelMenu() });
  // The common registry (27.2): each command calls a feature the chat already has.
  const REGISTRY = [
    { name: "clear", aliases: ["new", "reset"] },
    { name: "compact", argumentHint: "[instructions]" },
    { name: "context" },
    { name: "rewind", aliases: ["checkpoint", "undo"] },
    { name: "model" },
    { name: "effort" },
    { name: "fast" },
    { name: "plan", argumentHint: "[description]" },
    { name: "branch" },
    { name: "mcp" },
    { name: "hooks" },
    { name: "skills" },
    ...session.registry
  ];
  const single = () => state.role === "main" && state.conductorChat !== true;
  const input = () => state.capabilities?.input;
  const modelOf = () => host.agentSettings()?.sessionAgentValue?.("model", true) || state.model || "";
  const FAST_REASON = { antigravity: "ui.fast.unavailable.antigravity", codex: "ui.fast.unavailable.codex", claude: "ui.fast.unavailable.claude.model" };
  const route = model => {
    if (/^(antigravity\/|gemini-)/.test(model)) return "antigravity";
    return model.startsWith("claude-") ? "claude" : "codex";
  };
  const questions = () => (state.timeline || []).filter(item => item.type === "user" && (item.runId || item.submission?.runId));
  const running = () => Boolean(state.running || state.queueCount);

  // Why each command cannot run now; "" when it can.
  const BLOCKERS = {
    compact: () => {
      if (state.capabilities?.compact !== true) return t("composer.command.reason.compact");
      return state.agentId ? "" : t("sessionTabs.compact.empty");
    },
    rewind: () => questions().length ? "" : t("composer.command.reason.rewind"),
    branch: () => lastAnswer() ? "" : t("composer.command.reason.branch"),
    fast: () => host.agentSettings()?.sessionSupports?.("fast", true) === true ? "" : t(FAST_REASON[route(modelOf())]),
    plan: () => host.permissions()?.supports?.("plan") ? "" : host.permissions()?.reason?.("plan") || t("permission.reason.unsupported"),
    // design-main-chat 30: a plugin without `exec.py extensions` cannot list them.
    ...Object.fromEntries(["mcp", "hooks", "skills"].map(name => [name, () => state.capabilities?.extensions?.[name] === true ? "" : t("extensions.unsupported")])),
    ...session.blockers
  };
  /** Why the command cannot run now, or "" when it can. */
  function reason(name) { return BLOCKERS[name]?.() || ""; }
  // The plugin names what a provider cannot do in English; the chat shows the known reasons in its own language.
  const REASONS = {
    "Codex compaction (thread/compact/start) takes no summary instructions": "compaction.reason.instructions.codex",
    "Codex keeps the compaction summary encrypted": "compaction.reason.summary.codex",
    "Antigravity reports no context window": "compaction.reason.window.antigravity",
    "Antigravity reports no context window, so the point near the limit is unknown": "compaction.reason.auto.antigravity"
  };
  const said = text => (REASONS[text] ? t(REASONS[text]) : text);
  const compaction = () => {
    const value = state.capabilities?.compaction;
    if (!value) return value;
    return { ...value, ...Object.fromEntries(["instructionsReason", "summaryReason", "autoReason", "windowReason"]
      .filter(key => value[key]).map(key => [key, said(value[key])])) };
  };
  // Why the command cannot take these arguments (28.3): a provider without summary instructions keeps the draft.
  function argumentReason(name, args) {
    if (name !== "compact" || !args || compaction()?.instructions !== false) return "";
    return t("composer.command.compact.instructions.unsupported", compaction().instructionsReason || t("composer.command.reason.compact"));
  }
  function lastAnswer() {
    return (state.timeline || []).findLast(item => item.type === "assistant" && item.runId && item.phase === "final" && !item.streaming);
  }
  /** Every row the "/" menu offers for the query: app commands first, then the provider's Skills and custom commands. */
  function commands(query, midPrompt) {
    if (!single()) return [];
    const wanted = String(query || "").toLocaleLowerCase();
    const words = name => name.toLocaleLowerCase().split(/[:_-]/);
    const nameMatch = (name, aliases = []) => [name, ...aliases].some(value => value.toLocaleLowerCase().startsWith(wanted)
      || (!midPrompt && words(value).some(word => word.startsWith(wanted)))
      || value.toLocaleLowerCase().replace(/[:_-]/g, "").startsWith(wanted.replace(/[:_-]/g, "")));
    const app = REGISTRY.map(entry => ({ ...entry, command: "app", description: t("composer.command." + entry.name), reason: reason(entry.name) }));
    const provider = (input()?.commands || []).map(entry => ({ ...entry, command: entry.kind, aliases: [], reason: "" }));
    const rows = [...app, ...provider.sort((a, b) => a.name.localeCompare(b.name))];
    const rank = item => {
      if (item.name.toLocaleLowerCase() === wanted || item.aliases?.includes(wanted)) return 0;
      return nameMatch(item.name, item.aliases) ? 1 : 2;
    };
    const appFirst = item => item.command === "app" ? 0 : 1;
    return rows.filter(item => !wanted || nameMatch(item.name, item.aliases) || (!midPrompt && item.description.toLocaleLowerCase().includes(wanted)))
      .map((item, index) => ({ item, index })).sort((a, b) => appFirst(a.item) - appFirst(b.item) || rank(a.item) - rank(b.item) || a.index - b.index)
      .map(entry => entry.item);
  }

  /** The app command a sent message starts with ("/clear", "/new"), with its arguments. */
  function parse(text) {
    const value = String(text || "").trim();
    if (!value.startsWith("/") || !single()) return undefined;
    const space = value.search(/\s/);
    const name = space < 0 ? value.slice(1) : value.slice(1, space);
    const entry = REGISTRY.find(item => item.name === name || item.aliases?.includes(name));
    return entry ? { entry, arguments: space < 0 ? "" : value.slice(space).trim() } : undefined;
  }
  /** Sending "/name args": an app command runs here instead of reaching the provider (Claude Code runs it itself). */
  function intercept(text) {
    const found = parse(text);
    if (!found || state.attachments?.length) return false;
    run(found.entry.name, found.arguments);
    return true;
  }
  function clearDraft() { prompt.value = ""; changed(); }
  function openModelMenu() { if (modelButton.getAttribute("aria-expanded") !== "true") modelButton.click(); }
  // What each app command does: the chat's existing feature (27.2).
  const ACTIONS = {
    clear: () => document.getElementById("conversation-clear-button")?.click(),
    compact: args => {
      if (running()) { appendNotice("warning", t("sessionTabs.compact.working")); return; }
      appendNotice("info", t("composer.command.compact.started"));
      vscode.postMessage({ type: "conversation.compact", ...(args ? { instructions: args.slice(0, 2000) } : {}) });
    },
    context: () => appendNotice("info", contextLine()),
    rewind: () => shortcuts.openRewind?.(),
    model: openModelMenu, effort: openModelMenu, fast: openModelMenu,
    plan: args => {
      host.permissions().select?.("plan");
      if (args) { prompt.value = args; changed(); host.submit(); }
    },
    branch: () => {
      const answer = lastAnswer();
      vscode.postMessage({ type: "chat.fork", runId: answer.runId, ...(answer.agentId ? { agentId: answer.agentId } : {}) });
    },
    mcp: () => extensions.show("mcp"), hooks: () => extensions.show("hooks"), skills: () => extensions.show("skills"),
    // "/model opus", "/effort high", "/fast on" choose directly (31.6); without an argument they open the menu as before.
    ...session.actions
  };
  function run(name, args = "") {
    const why = reason(name) || argumentReason(name, args);
    if (why) { appendNotice("warning", t("composer.command.unavailable", "/" + name, why)); return; }
    clearDraft();
    ACTIONS[name](args);
  }
  /** The "/" menu's choice (27.1): Enter at the message start runs, Tab or a mid-prompt choice inserts "/name ". */
  function choose(item, key, span) {
    if (item.reason) return item.reason;
    const atStart = !prompt.value.slice(0, span.start).trim();
    const replace = text => {
      prompt.focus();
      prompt.setSelectionRange(span.start, span.end);
      if (!document.execCommand("insertText", false, text)) prompt.setRangeText(text, span.start, span.end, "end");
      changed();
    };
    if (key === "Tab" || !atStart) { replace("/" + item.name + " "); return ""; }
    if (item.command === "app") {
      replace("");
      run(item.name, prompt.value.trim());
      return "";
    }
    replace("/" + item.name);
    host.submit();
    return "";
  }
  /** The questions "/rewind" lists, newest first: their text and the run each started. */
  function rewindPoints() {
    return questions().slice().reverse().map(item => ({ runId: item.runId || item.submission.runId, agentId: item.agentId || item.submission?.agentId,
      text: String(item.text || "").replace(/\s+/g, " ").trim() || t("composer.command.rewind.untitled") }));
  }
  function rewindTo(point) {
    vscode.postMessage({ type: "chat.rewind", runId: point.runId, ...(point.agentId ? { agentId: point.agentId } : {}) });
  }

  const shortcuts = host.promptShortcuts({ t, vscode, prompt, menu: document.getElementById("prompt-shortcut-menu"),
    isComposing, onDraftChanged: function () { resizePrompt(); updateComposerControls(); persist(); },
    commands, chooseCommand: choose, rewindPoints, rewindTo, components });
  const files = globalThis.AgentFactoryChat.fileReferences({ t, vscode, prompt, menu: document.getElementById("file-reference-menu"), isComposing,
    enabled: () => single() && input()?.fileReferences === true, onDraftChanged: changed });
  const extensions = globalThis.AgentFactoryChat.extensionsMenu({ t, vscode, prompt, menu: document.getElementById("extensions-menu"), components, isComposing,
    insertCommand: text => { prompt.value = text; prompt.focus(); prompt.setSelectionRange(text.length, text.length); changed(); } });

  /** Why an image cannot go to the provider (27.5): its type, size, count or dimensions; "" when it can. */
  function imageRejection(image, staged) {
    const rules = input()?.images;
    if (!rules) return "";
    if (rules.supported === false) return rules.reason || t("ui.provider.does.not.support.image.input");
    if (Array.isArray(rules.mediaTypes) && image.mediaType && !rules.mediaTypes.includes(image.mediaType)) {
      return t("composer.image.type", image.mediaType.replace("image/", "").toUpperCase(), rules.mediaTypes.map(type => type.replace("image/", "").toUpperCase()).join(", "));
    }
    const mib = bytes => (bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "") + " MiB";
    if (rules.maxBytes && image.size > rules.maxBytes) return t("composer.image.size", mib(rules.maxBytes));
    const images = (staged || []).filter(item => item.kind === "image" && item.id !== image.id);
    if (rules.maxCount && images.length >= rules.maxCount) return t("composer.image.count", rules.maxCount);
    const total = images.reduce((sum, item) => sum + (item.size || 0), 0) + (image.size || 0);
    if (rules.maxTotalBytes && total > rules.maxTotalBytes) return t("composer.image.total", mib(rules.maxTotalBytes));
    if (rules.maxDimension && Math.max(image.width || 0, image.height || 0) > rules.maxDimension) return t("composer.image.dimension", rules.maxDimension);
    return "";
  }

  window.addEventListener("message", event => {
    const message = event.data;
    if (message?.type === "fileReferences.result") files.receive(message);
    if (message?.type === "extensions.result") extensions.receive(message);
    if (message?.type === "conversation.compacted") compacted(message);
    if (message?.type === "context.usage") warnNearLimit(message);
  });
  // The compaction row's details (28.3): the summary instructions and the provider's summary below the row, or a ? tip
  // naming why the provider shows none. The timeline renders the row itself and calls this through its host.
  function renderCompactionRecord(content, event, renderMarkdown) {
    if (!event.summary && event.summaryReason && components?.helpTip) content.append(components.helpTip(event.summaryReason, { label: t("helpTip.label") }));
    const details = document.createElement("div");
    details.className = "compaction-details";
    if (event.instructions) {
      const instructions = document.createElement("div");
      instructions.className = "compaction-instructions";
      instructions.textContent = t("compaction.instructions", event.instructions);
      details.append(instructions);
    }
    if (event.summary) {
      const summary = document.createElement("div");
      summary.className = "compaction-summary";
      renderMarkdown(summary, event.summary);
      details.append(summary);
    }
    if (details.childElementCount) content.append(details);
  }

  const COMPACT_FAILURES = { busy: "sessionTabs.compact.working", unsupported: "sessionTabs.compact.unsupported", "no-conversation": "sessionTabs.compact.empty" };
  // A compaction stays in the chat as the compaction row (28.3): its tokens, its instructions and the provider's summary.
  function compacted(message) {
    const label = state.title || t("composer.command.compact.this");
    if (message.status !== "compacted") {
      const failure = COMPACT_FAILURES[message.status];
      appendNotice("error", t("sessionTabs.compact.failed", label, failure ? t(failure) : message.reason || message.status));
      return;
    }
    state.contextWarned = false;
    let text = t("compaction.done");
    if (message.before !== undefined) text = message.after !== undefined
      ? t("compaction.done.tokens", tokens(message.before), tokens(message.after)) : t("compaction.done.before", tokens(message.before));
    const summary = typeof message.summary === "string" && message.summary.trim() ? message.summary.slice(0, 16000) : undefined;
    host.appendEntry({ type: "activity", id: "compaction-" + host.createId(), category: "tool", phase: "completed", at: Date.now(),
      title: t("ui.context.compaction"), text, compactionRecord: true,
      ...(typeof message.instructions === "string" && message.instructions ? { instructions: message.instructions } : {}),
      ...(summary ? { summary } : { summaryReason: compaction()?.summaryReason || t("compaction.summary.none") }),
      ...(message.mode === "continue" ? { continued: true } : {}) });
  }

  /** The `/context` line (28.2): used of the window, what is left and how the provider compacts automatically. */
  function contextLine() {
    const used = state.contextUsedTokens, window = state.contextWindowTokens;
    const capability = compaction();
    const auto = capability?.auto === false ? t("context.auto.off", capability.autoReason || t("context.window.unknown"))
      : t("context.auto.on");
    if (used === undefined) return t("context.none");
    const count = value => value.toLocaleString(host.uiLocale?.());
    const windowed = typeof window === "number" && window > 0;
    if (!windowed) return t("context.used.only", count(used), capability?.windowReason || t("context.window.unknown"), auto);
    const percent = used / window * 100;
    const format = value => value.toLocaleString(host.uiLocale?.(), { maximumFractionDigits: 1 }) + "%";
    return t("context.used", count(used), count(window), format(percent), format(Math.max(0, 100 - percent)), auto);
  }
  // Near the window (28.2): one warning when the conversation first reaches 80%; it re-arms below that (compaction, /clear).
  const WARN_PERCENT = 80;
  function warnNearLimit(message) {
    const windowed = typeof message.contextWindowTokens === "number" && message.contextWindowTokens > 0;
    if (!single() || !windowed || !Number.isSafeInteger(message.usedTokens)) return;
    const percent = message.usedTokens / message.contextWindowTokens * 100;
    if (percent < WARN_PERCENT) { state.contextWarned = false; return; }
    if (state.contextWarned) return;
    state.contextWarned = true;
    const format = value => value.toLocaleString(host.uiLocale?.(), { maximumFractionDigits: 0 }) + "%";
    appendNotice("warning", t("context.near.limit", format(percent), format(Math.max(0, 100 - percent))));
  }

  // Esc twice on an empty composer opens the rewind list (28.4), as in Claude Code; Esc first closes an open menu.
  const DOUBLE_ESCAPE_MS = 600;
  let lastEscape = 0;
  prompt.addEventListener("keydown", event => {
    if (event.key !== "Escape" || isComposing(event) || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) { lastEscape = 0; return; }
    if (shortcuts.open || files.open || prompt.value.trim() || !single()) { lastEscape = 0; return; }
    const now = Date.now();
    if (now - lastEscape > DOUBLE_ESCAPE_MS) { lastEscape = now; return; }
    lastEscape = 0;
    event.preventDefault();
    run("rewind");
  }, true);
  function tokens(value) {
    if (value < 1000) return String(value);
    return value < 10000 ? (value / 1000).toFixed(1).replace(/\.0$/, "") + "k" : Math.round(value / 1000) + "k";
  }

  return {
    intercept, commands, imageRejection, reason, renderCompactionRecord, executionField: session.executionField, renderSideQuestion: session.renderEntry,
    promptShortcuts: { receive: message => shortcuts.receive(message), close: () => { shortcuts.close(); files.close(); extensions.close(); session.close(); },
      get open() { return shortcuts.open || files.open || extensions.open || session.open; } }
  };
};
