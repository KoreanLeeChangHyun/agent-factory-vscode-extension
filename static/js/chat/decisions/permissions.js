globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Claude Code permission modes, per-tool approval cards and plan review of the single–helper chat (design-main-chat 26,
// docs/skills/design-main-chat/references/permission-modes.md). The plugin's capability `permissions` decides what the
// provider supports; anything it does not is shown disabled with its reason in a ? tip, never hidden or guessed here.
globalThis.AgentFactoryChat.permissions = function (host) {
  "use strict";

  const { state, t, vscode, prompt } = host;
  const components = globalThis.AgentFactoryComponents;
  // Claude Code's Shift+Tab order: default → acceptEdits → plan, then bypassPermissions and auto.
  const CYCLE = ["default", "acceptEdits", "plan", "bypassPermissions", "auto"];
  const LEGACY = { "cli-default": "default", "read-only": "default", "workspace-write": "acceptEdits", "danger-full-access": "bypassPermissions", bypass: "bypassPermissions" };
  const control = document.getElementById("permission-mode-control");
  const button = document.getElementById("permission-mode-button");
  const label = document.getElementById("permission-mode-label");
  const menu = document.getElementById("permission-mode-menu");
  const answered = new Map();
  // A provider's questions go to the interview box (provider-questions.js, design 29.1); a run's task list is one
  // `todos` entry of the conversation, redrawn in place (todo-list.js, design 29.2).
  const questions = globalThis.AgentFactoryChat.providerQuestions({ state, t, vscode, changed: () => changed(), helperName: request => helperName(request) });

  function capability() {
    const value = state.capabilities?.permissions;
    return value && Array.isArray(value.modes) ? value : undefined;
  }
  function available() {
    return state.role === "main" && state.readOnly !== true && Boolean(capability());
  }
  function supported(mode) {
    return Boolean(capability()?.modes.includes(mode));
  }
  /** The chat's mode; a former execution value moves to its nearest mode, an unsupported one to the first supported. */
  function current() {
    const chosen = CYCLE.includes(state.permissionMode) ? state.permissionMode : LEGACY[state.permissionMode] || "default";
    return supported(chosen) ? chosen : CYCLE.find(supported) || chosen;
  }
  function modeName(mode) {
    return t("permission.mode." + mode);
  }
  /** Why the provider cannot do something: the localized reason of a known key, else the plugin's own words. */
  function reason(key, fallback) {
    const localized = t("permission.reason." + key);
    return localized !== "permission.reason." + key ? localized : fallback || capability()?.reasons?.[key] || t("permission.reason.unsupported");
  }

  function select(mode) {
    if (!available() || !supported(mode)) return;
    state.permissionMode = mode;
    vscode.postMessage({ type: "permission.mode.select", mode });
    render();
  }
  function cycle() {
    const modes = CYCLE.filter(supported);
    if (!modes.length) return;
    select(modes[(modes.indexOf(current()) + 1) % modes.length]);
  }
  /** What a submitted message carries: only where the runtime takes a mode. */
  function executionField() {
    return available() ? { permissionMode: current() } : {};
  }

  function closeMenu() {
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  }
  function renderMenu() {
    menu.replaceChildren();
    for (const mode of CYCLE) {
      const row = document.createElement("div");
      row.className = "permission-mode-option";
      const item = document.createElement("button");
      item.type = "button";
      item.className = "setting-option";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(mode === current()));
      item.dataset.mode = mode;
      item.textContent = modeName(mode);
      item.disabled = !supported(mode);
      item.addEventListener("click", () => { select(mode); closeMenu(); button.focus(); });
      const tip = components.helpTip(supported(mode) ? t("permission.mode." + mode + ".tip") : reason(mode), { label: t("helpTip.label") });
      row.append(item, tip);
      menu.append(row);
    }
  }
  function render() {
    if (!control) return;
    control.hidden = !available();
    if (control.hidden) { closeMenu(); return; }
    const mode = current();
    control.dataset.mode = mode;
    label.textContent = modeName(mode);
    button.title = t("permission.mode.button", modeName(mode));
    button.setAttribute("aria-label", button.title);
    if (!menu.hidden) renderMenu();
  }
  if (button && menu) {
    button.addEventListener("click", () => {
      if (!menu.hidden) { closeMenu(); return; }
      renderMenu();
      menu.hidden = false;
      button.setAttribute("aria-expanded", "true");
      menu.querySelector("[aria-checked='true']:not(:disabled)")?.focus();
    });
    menu.addEventListener("keydown", event => { if (event.key === "Escape") { closeMenu(); button.focus(); } });
    document.addEventListener("pointerdown", event => { if (!control.contains(event.target)) closeMenu(); });
  }
  prompt?.addEventListener("keydown", event => {
    if (event.key !== "Tab" || !event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented || event.isComposing) return;
    if (!available()) return;
    event.preventDefault();
    cycle();
  });

  // Approval and plan cards stay in the conversation as `permission` entries; a decided card shows its decision. A
  // helper's open approvals and plans are drawn in its detail in the helper dock instead (design-main-chat 26.6), kept here
  // by request id with the dock helper they belong to (`owner`, the helper itself or the one that started it).
  const helperEntries = new Map();
  function entryOf(id) {
    return helperEntries.get(id) || state.timeline.find(entry => entry.type === "permission" && entry.request?.id === id);
  }
  function upsert(request) {
    const existing = entryOf(request.id);
    if (existing) { existing.request = request; return existing; }
    const entry = { type: "permission", id: "permission-" + request.id, runId: request.runId, request, at: new Date().toISOString() };
    state.timeline.push(entry);
    return entry;
  }
  function resolve(id, decision, source, message) {
    const entry = entryOf(id);
    if (!entry || entry.decision) return false;
    Object.assign(entry, { decision, source }, message ? { feedback: message } : {});
    answered.delete(id);
    return true;
  }
  function changed() {
    host.scheduleTimelineRender();
    host.persist(false);
  }
  /**
   * A helper's open requests come with its run in the agent list, its nested helpers' included, and with its loop's work
   * run (design 26.6); one that is gone was decided. Each is kept with the helper whose dock row shows it.
   */
  function helperRequests() {
    const open = new Map();
    const add = (owner, requests) => {
      for (const request of Array.isArray(requests) ? requests : []) {
        if (request && typeof request.id === "string" && typeof request.agentId === "string" && !open.has(request.id)) open.set(request.id, { ...request, owner });
      }
    };
    for (const agent of state.childAgents || []) add(agent.agentId, agent.pendingPermissions);
    for (const flow of state.workflows || []) for (const task of flow.workflow?.tasks || []) add(flow.workAgentId, task?.workRun?.pendingPermissions);
    return open;
  }
  function stillWaiting(request) {
    const agent = (state.childAgents || []).find(candidate => candidate.agentId === request.agentId);
    return Boolean(agent && agent.runId === request.runId && agent.status === "running" && !answered.has(request.id));
  }
  function syncHelpers() {
    const open = helperRequests();
    let update = false;
    for (const request of open.values()) {
      if (request.kind === "question") {
        if (!questions.has(request.id)) questions.upsert({ ...request, helper: true });
        continue;
      }
      if (helperEntries.has(request.id)) continue;
      // The dock names the helper; the card names a nested helper that asked on its behalf.
      helperEntries.set(request.id, { type: "permission", id: "permission-" + request.id, runId: request.runId,
        request: { ...request, helper: request.agentId !== request.owner }, owner: request.owner });
      update = true;
    }
    for (const id of questions.open(request => request.helper && !open.has(request.id) && !stillWaiting(request))) questions.close(id, "helper");
    for (const [id, entry] of helperEntries) {
      if (open.has(id) || stillWaiting(entry.request)) continue;
      helperEntries.delete(id);
      answered.delete(id);
      update = true;
    }
    if (update) { changed(); host.helpersChanged?.(); }
  }
  /** The open requests of one dock helper, oldest first: its approval and plan cards and its questions (design 26.6). */
  function helperCards(owner) {
    const cards = [...helperEntries.values()].filter(entry => entry.owner === owner);
    const asked = questions.open(request => request.helper && request.owner === owner).map(id => ({ question: questions.request(id) }));
    return [...cards, ...asked];
  }
  /** What a dock helper's requests show now, so its detail is drawn again only when it changed. */
  function helperKey(owner) {
    return JSON.stringify(helperCards(owner).map(card => card.question ? [card.question.id] : [card.request.id, card.decision, card.pending, card.feedback]));
  }

  function closeOwnRequests() {
    const open = state.timeline.filter(entry => entry.type === "permission" && entry.request && !entry.request.helper && !entry.decision);
    for (const entry of open) resolve(entry.request.id, answered.get(entry.request.id) || "closed", "run");
    for (const id of questions.open(request => !request.helper)) questions.close(id, "run");
    if (open.length) changed();
  }

  function respond(entry, decision, message) {
    if (entry.decision || answered.has(entry.request.id)) return;
    answered.set(entry.request.id, decision);
    entry.pending = decision;
    vscode.postMessage({ type: "permission.respond", agentId: entry.request.agentId, runId: entry.request.runId, requestId: entry.request.id,
      decision, ...(message ? { message } : {}) });
    changed();
    if (entry.owner) host.helpersChanged?.();
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function helperName(request) {
    if (!request.helper) return undefined;
    const named = host.helperName?.(request.agentId);
    if (named) return named;
    const agent = (state.childAgents || []).find(candidate => candidate.agentId === request.agentId);
    return agent?.title || agent?.card?.title || request.agentId;
  }
  const REQUEST_TITLES = new Set(["edit", "command", "network"]);
  const REASON_KEYS = { always: "alwaysAllow", default: "planDefault" };
  function renderHeading(content, request) {
    const heading = element("p", "permission-card-title");
    const helper = helperName(request);
    if (helper) heading.append(element("span", "permission-card-agent", helper));
    const category = REQUEST_TITLES.has(request.category) ? request.category : "tool";
    heading.append(element("strong", "", request.kind === "plan" ? t("permission.plan.title") : t("permission.request." + category)));
    if (request.kind !== "plan" && request.tool) heading.append(element("span", "permission-card-tool", request.tool));
    content.append(heading);
  }
  function renderBody(content, request, markdown) {
    if (request.kind === "plan") {
      const body = element("div", "permission-card-plan");
      markdown(body, request.plan || "");
      content.append(body);
      return;
    }
    const target = request.command || request.path || request.title;
    if (target) content.append(element("code", "permission-card-target", target));
    if (request.diff) content.append(element("pre", "permission-card-diff", request.diff));
  }
  function renderDecision(content, entry) {
    const line = element("p", "permission-card-decision");
    const decision = entry.source === "rule" ? "rule" : entry.decision;
    line.append(element("strong", "", t("permission.decision.label")), " ", t("permission.resolved." + decision));
    if (entry.feedback) line.append(" — ", entry.feedback);
    content.append(line);
  }
  function renderChoices(content, entry) {
    const request = entry.request;
    let feedback;
    if (request.kind === "plan" && request.choices.includes("keepPlanning")) {
      feedback = element("textarea", "permission-card-feedback");
      feedback.rows = 2;
      feedback.placeholder = t("permission.plan.feedback");
      feedback.setAttribute("aria-label", feedback.placeholder);
      feedback.disabled = Boolean(entry.pending);
      content.append(feedback);
    }
    const actions = element("div", "permission-card-actions");
    request.choices.forEach((choice, index) => {
      const disabledReason = request.disabled?.[choice];
      actions.append(components.button({
        label: t("permission.decision." + choice), variant: index === 0 ? "primary" : undefined, size: "small",
        disabled: Boolean(disabledReason || entry.pending), dataset: { decision: choice },
        onClick: () => {
          // The card locks at once; the timeline's next render keeps it locked until the decision arrives.
          for (const control of content.querySelectorAll(".permission-card-actions button, .permission-card-feedback")) control.disabled = true;
          respond(entry, choice, choice === "keepPlanning" ? feedback?.value.trim() : undefined);
        }
      }));
      if (disabledReason) actions.append(components.helpTip(reason(REASON_KEYS[choice] || choice, disabledReason), { label: t("helpTip.label") }));
    });
    content.append(actions);
  }
  /** Draws one card in the timeline (timeline.js `permission` entries); `markdown(node, text)` draws the plan. */
  function renderEntry(content, entry, markdown) {
    if (entry.type === "todos") { globalThis.AgentFactoryTodoList.render(content, entry.items, t); return; }
    const request = entry.request;
    if (!request) return;
    content.classList.add("permission-card");
    content.dataset.kind = request.kind;
    renderHeading(content, request);
    renderBody(content, request, markdown);
    if (entry.decision) renderDecision(content, entry);
    else renderChoices(content, entry);
  }
  function key(entry) {
    if (entry.type === "todos") return globalThis.AgentFactoryTodoList.key(entry.items);
    return entry.type === "permission" ? JSON.stringify([entry.decision, entry.pending, entry.feedback, helperName(entry.request || {})]) : null;
  }
  /** The run's task list: one entry per run, updated where it first appeared. */
  function todos(message) {
    if (typeof message.runId !== "string" || !Array.isArray(message.items)) return;
    const id = "todos-" + message.runId;
    const existing = state.timeline.find(entry => entry.type === "todos" && entry.id === id);
    if (existing) existing.items = message.items;
    else state.timeline.push({ type: "todos", id, runId: message.runId, items: message.items, at: new Date().toISOString() });
    changed();
  }

  /** The host could not hand an answer to the runtime: a question opens again, a card closes with the error. */
  function failed(message) {
    if (!questions.failed(message.requestId)) {
      const entry = entryOf(message.requestId);
      answered.delete(message.requestId);
      // A helper's card opens again for another answer; the conversation's own card closes with the error.
      if (entry?.owner) { delete entry.pending; changed(); host.helpersChanged?.(); }
      else if (entry) { delete entry.pending; resolve(message.requestId, "closed", "error"); changed(); }
    }
    host.appendNotice?.(t("permission.respond.failed", message.text), "error");
    return true;
  }
  function receive(message) {
    queueMicrotask(syncHelpers);
    if (message.type === "permission.updated") {
      state.permissionMode = message.mode;
      render();
      return true;
    }
    // Every message that brings capabilities redraws the control: a reopened chat gets its mode before host.initialize.
    if (["host.initialize", "runtime.updated", "capabilities.updated"].includes(message.type)) queueMicrotask(render);
    // A run that ended (or was cancelled) while asking leaves its own open cards closed; a helper's follow its run.
    if (message.type === "run.state" && message.running === false) queueMicrotask(closeOwnRequests);
    if (message.type === "run.todos") { todos(message); return true; }
    if (message.type === "permission.failed") return failed(message);
    if (message.type !== "permission.event" || !message.event) return false;
    const event = message.event;
    if (event.kind === "request" && event.request?.kind === "question") questions.upsert(event.request);
    else if (event.kind === "request" && event.request) upsert(event.request);
    else if (event.kind === "resolved" && questions.has(event.id)) questions.resolve(event.id, event.decision, event.answers);
    else if (event.kind === "resolved") resolve(event.id, event.decision, event.source, event.message);
    else if (event.kind === "mode") { state.permissionMode = event.mode; render(); }
    changed();
    return true;
  }

  return { current, cycle, executionField, key, receive, render, renderEntry, select, supports: mode => available() && supported(mode), reason, questions,
    helperCards, helperKey };
};
