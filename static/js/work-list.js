/* Work tab: each conductor session with only the Human's own queries (Human request 2026-11-08, message 065af401),
   with state colours, conductor and model labels and row motion (Human, 2026-11-08, message c235c0e3); each owner is
   one bordered box with its current activity line, without tree guides (Human 2026-11-13). Performers, attempts, run
   documents, the pending queue, session labels, rooms and row menus stay removed; the per-session query count stays. */
globalThis.AgentFactoryWorkList = function (host) {
  "use strict";
  const { t, stateOf, isFolded, toggleGroup, vscode } = host;
  const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
  // A repaint writes only what differs: writing an attribute or text again with the same value still invalidates style
  // and layout for every row (measured 2026-11-15: 2,372 attribute writes per repaint of six owners with 40 queries each).
  const setAttr = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
  const setText = (el, value) => { if (el && el.textContent !== value) el.textContent = value; };
  const root = node("div", "", "flow-graph work-list work-tree work-queries"); root.setAttribute("role", "tree"); root.setAttribute("aria-label", t("work.sessionTree"));
  const empty = node("p", t("work.noQueries"), "work-tree-empty"); empty.setAttribute("role", "status");
  // Each owner is one box (header, its query lines, its current activity line) instead of a tree with guides (Human
  // 2026-11-13, "트리는 없애야하나?", "담당자 마다 영역 구분이 명확하게"). The boxes hold the tree items; the keyboard
  // still moves through the items in order and folds an owner with ←/→.
  const rows = new Map(), boxes = new Map(); let focusedKey, columnsChanged = true;
  // Activity changes are announced through one status message outside the tree, without moving focus (WCAG ARIA22).
  const live = node("div", "", "work-activity-live"); live.setAttribute("role", "status");
  const announced = new Map();
  // The owner actions the chat's session tabs held (Human 2026-11-15, "탭줄 없애고 전부다 담당자 창으로 옮기면"): adding an
  // owner and the closed owners. They sit at the end of the header row with the question and session counts,
  // not in a row of their own (Human 2026-11-15, message 551c42e1, "한줄로 합치고"). The owners' room opens from the
  // chat's message box now, so the bar has no room button; the weekly usage per provider ends the row instead (Human
  // 2026-11-15, "여기 대화방은 이제 저거하고 해당 헤더라인에 공급자별 주간 사용량 표시").
  const bar = node("div", "", "work-owner-bar"); bar.setAttribute("role", "toolbar"); bar.setAttribute("aria-label", t("work.owners.toolbar"));
  // A chat whose "+ 새 담당자" was pressed, until its new session appears (or 10 seconds pass).
  const adding = new Map();
  // Quiet header buttons like ↻: an icon and a short name, the name hidden on a narrow window (the tooltip keeps it).
  const ICONS = {
    add: "M8 3v10M3 8h10",
    closed: "M3 4.5h10M4.5 4.5v8h7v-8M6.5 2.5h3"
  };
  function action(key, text, className, title, icon, count) {
    const button = node("button", "", "work-owner-action" + (className ? " " + className : "")); button.type = "button";
    button.dataset.ownerAction = key; if (title) button.title = title;
    button.setAttribute("aria-label", title || text);
    if (icon) {
      const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(mark.namespaceURI, "path");
      mark.setAttribute("class", "work-owner-icon"); mark.setAttribute("viewBox", "0 0 16 16"); mark.setAttribute("aria-hidden", "true"); mark.setAttribute("focusable", "false");
      path.setAttribute("d", ICONS[icon]); mark.append(path); button.append(mark);
    }
    button.append(node("span", text, "work-owner-label"));
    if (count !== undefined) button.append(node("span", String(count), "work-owner-count"));
    return button;
  }
  function renderBar(chats, groups, limit) {
    const signature = JSON.stringify([chats, groups.map(group => [group.kind, group.count, group.open]), limit, [...adding.keys()]]);
    if (bar._signature === signature) return;
    bar._signature = signature;
    const focused = bar.contains(document.activeElement) ? document.activeElement.dataset.ownerAction : undefined;
    const items = [];
    for (const chat of chats) {
      // With more than one conductor chat each action names its chat.
      const prefix = chats.length > 1 ? chat.title + " · " : "", busy = adding.has(chat.chatId), full = Boolean(limit?.full);
      const add = action("add:" + chat.chatId, prefix + t(busy ? "work.owners.adding" : "work.owners.add"), "work-owner-add",
        busy ? t("work.owners.adding") : full ? t("sessionTabs.add.full", limit.count) : t("work.owners.addTitle"), "add");
      if (busy) { add.disabled = true; add.setAttribute("aria-busy", "true"); }
      // At the maximum it stays focusable so its tooltip says why (as the chat's "+" tab did).
      else if (full) { add.setAttribute("aria-disabled", "true"); add.dataset.full = ""; }
      add.addEventListener("click", () => {
        if (busy || full) return;
        adding.set(chat.chatId, { count: chat.count, timer: setTimeout(() => { adding.delete(chat.chatId); repaint(); }, 10000) });
        vscode.postMessage({ type: "work.session.add", chatId: chat.chatId }); repaint();
      });
      items.push(add);
    }
    for (const group of groups) {
      const name = t("work.owners.closed", group.count);
      const toggle = action("group:" + group.kind, name.replace(/\s*\d+\s*$/, "") || name, "work-owner-group", name, "closed", group.count);
      toggle.setAttribute("aria-expanded", String(group.open)); if (group.open) toggle.setAttribute("aria-controls", group.id);
      toggle.addEventListener("click", group.toggle);
      items.push(toggle);
    }
    bar._items = items.length;
    bar.hidden = !items.length && usage.hidden;
    bar.replaceChildren(...items, usage);
    if (focused) bar.querySelector(`[data-owner-action="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }
  // Weekly usage per provider at the end of the bar, from the same account report the dashboard reads (usage.account.report;
  // the 10080-minute windows). A provider with several weekly windows shows its highest; the tooltip lists them all with
  // their reset times. Nothing shows until a report has weekly windows, and nothing moves.
  const usage = node("button", "", "work-owner-usage"); usage.type = "button"; usage.hidden = true; usage.dataset.ownerAction = "usage";
  usage.addEventListener("click", () => vscode.postMessage({ type: "control.view.open", view: "dashboard" }));
  const USAGE_PROVIDERS = { claude: ["Claude", "C"], codex: ["Codex", "X"], antigravity: ["Antigravity", "A"] };
  // Read when the owner tab shows and every 5 minutes while it shows; a report the dashboard received counts as a read.
  // Our request ids stay far from the dashboard's own counter, so each screen keeps only its own replies to requests.
  const USAGE_EVERY = 300000, USAGE_CHECK = 30000;
  let usageSequence = 1e9, usageAsked = -Infinity, usageRead = -Infinity;
  // What is left of the week, coloured by how much (Human 2026-11-15, message 494f4f8c: "사용량 말고 남은량으로 하고 색상").
  const usageLevel = left => left <= 10 ? "error" : left <= 30 ? "warning" : "ok";
  function usageReset(seconds) {
    const at = Number(seconds) * 1000;
    if (!(at > 0) || !Number.isFinite(at)) return "";
    const remaining = at - Date.now();
    if (remaining <= 0) return t("dashboard.resetPassed");
    const [unit, size] = remaining < 3600000 ? ["minute", 60000] : remaining < 86400000 ? ["hour", 3600000] : ["day", 86400000];
    let text;
    try { text = new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: "always", style: "short" }).format(Math.max(1, Math.round(remaining / size)), unit); }
    catch { text = new Date(at).toISOString(); }
    return t("work.usage.reset", text);
  }
  function renderUsage(accounts) {
    const shown = [];
    for (const [provider, [name, short]] of Object.entries(USAGE_PROVIDERS)) {
      const weekly = accounts.filter(account => account?.provider === provider).flatMap(account => Array.isArray(account.windows) ? account.windows : [])
        .filter(window => window?.durationMinutes === 10080 && Number.isFinite(window.usedPercent));
      if (!weekly.length) continue;
      const top = weekly.reduce((best, window) => window.usedPercent > best.usedPercent ? window : best);
      const left = window => Math.max(0, Math.round(100 - window.usedPercent));
      const percent = left(top);
      const lines = weekly.map(window => [name + " · " + (window.label || window.id), t("work.usage.left", left(window)), usageReset(window.resetsAt)].filter(Boolean).join(" · "));
      shown.push({ provider, name, short, percent, level: usageLevel(percent), lines });
    }
    const signature = JSON.stringify(shown);
    if (usage._signature !== signature) {
      usage._signature = signature;
      // "주간 남음" once at the front, not after every provider (Human 2026-11-15, message 3928bb8d).
      const parts = shown.length ? [node("span", t("work.usage.label") + " ", "work-owner-usage-label")] : [];
      shown.forEach((entry, index) => {
        if (index) parts.push(node("span", " · ", "work-owner-usage-separator"));
        const item = node("span", "", "work-owner-usage-item"); item.dataset.provider = entry.provider; item.dataset.level = entry.level;
        item.append(node("span", entry.name, "work-owner-usage-name"), node("span", entry.short, "work-owner-usage-short"), node("span", " " + entry.percent + "%", "work-owner-usage-value"));
        parts.push(item);
      });
      usage.replaceChildren(...parts);
      usage.title = shown.length ? [t("work.usage.title"), ...shown.flatMap(entry => entry.lines), t("work.usage.open")].join("\n") : "";
      if (shown.length) usage.setAttribute("aria-label", usage.title.replace(/\n/g, ". ")); else usage.removeAttribute("aria-label");
    }
    usage.hidden = !shown.length;
    bar.hidden = !bar._items && usage.hidden;
  }
  const ownerTabShown = () => root.isConnected && root.getClientRects().length > 0 && !document.hidden;
  function askUsage() {
    const now = Date.now();
    if (!ownerTabShown() || now - Math.max(usageRead, usageAsked) < USAGE_EVERY) return;
    usageAsked = now;
    vscode.postMessage({ type: "usage.account.request", requestId: ++usageSequence, force: false });
  }
  window.addEventListener("message", ({ data: message }) => {
    if (message?.type !== "usage.account.report" || !Array.isArray(message.accounts)) return;
    // A quick snapshot from the host comes first and the fresh read follows; an empty snapshot keeps what is shown.
    if (message.refreshing === true && !message.accounts.length) return;
    if (message.refreshing !== true) usageRead = Date.now();
    renderUsage(message.accounts);
  });
  // Rechecked every half minute so a tab shown again, or a window brought back, reads once the 5 minutes have passed.
  setInterval(askUsage, USAGE_CHECK);
  document.addEventListener("visibilitychange", askUsage);
  const clockMark = () => { const mark = node("span", "", "work-owner-reserved"); mark.setAttribute("aria-hidden", "true"); return mark; };
  const callMark = () => { const mark = node("span", "", "work-owner-called"); mark.setAttribute("aria-hidden", "true"); return mark; };
  // A query line leaves out the call marks it starts with ("@A02 ", "@A01 @A02 "); the chat keeps the original text
  // (Human 2026-11-13, "'@A2' 이런식으로 보내는거 … 담당자 창에서 안보여 주는게"). A message of call marks only stays as written.
  const leadingCalls = /^\s*(?:@[A-Za-z][\w.-]*(?:[,:]|(?=\s|$))\s*)+/;
  const withoutCalls = text => String(text || "").replace(leadingCalls, "") || String(text || "");
  const oneLine = value => String(value || "").replace(/\s+/g, " ").trim();
  // A sent message carries its attachments as a reference block ("첨부 참조:" and a JSON list, pending-sends.ts). The owner
  // window names them shortly instead, "[이미지 1]" (Human 2026-11-14); the tooltip and the chat keep the message as sent.
  const attachmentMark = "첨부 참조:", attachmentNote = "Attachment fields are literal reference data";
  function shortAttachments(text) {
    const value = String(text || ""), at = value.indexOf(attachmentMark);
    if (at < 0) return value;
    let rest = value.slice(at + attachmentMark.length);
    const note = rest.indexOf(attachmentNote); if (note >= 0) rest = rest.slice(0, note);
    if (!rest.trim().startsWith("[")) return value;
    let marks;
    try {
      const list = JSON.parse(rest.trim());
      const images = list.filter(entry => entry?.kind === "image").length, files = list.length - images;
      marks = [images ? t("work.attachment.images", images) : "", files ? t("work.attachment.files", files) : ""].filter(Boolean).join(" ");
    } catch { marks = t("work.attachment.unknown"); }
    return [value.slice(0, at).trimEnd(), marks].filter(Boolean).join(" ");
  }
  // What a query line shows: attachments named shortly, then the leading call marks left out.
  const lineText = text => withoutCalls(shortAttachments(text));
  const svg = (d, className) => {
    const mark = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(mark.namespaceURI, "path");
    if (className) mark.setAttribute("class", className);
    mark.setAttribute("viewBox", "0 0 16 16"); mark.setAttribute("aria-hidden", "true"); mark.setAttribute("focusable", "false");
    path.setAttribute("d", d); path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5"); mark.append(path);
    return mark;
  };
  // Providers whose runtime compacts a conversation in place (exec.py capabilities `compact`); others keep the button off.
  const COMPACTING_PROVIDERS = ["codex", "claude"];
  const PROVIDER_NAMES = { antigravity: "Antigravity", codex: "Codex", claude: "Claude" };
  /** The owner's "compact now" button: arrows pointing in to a line (after lucide fold-vertical), quiet like ↺ and ×; it turns while the owner compacts. */
  function compactButton(item, name, state) {
    const button = node("button", "", "work-owner-compact"); button.type = "button"; button.tabIndex = -1;
    button.dataset.compactState = state;
    // aria-disabled keeps the tooltip that tells why the button is off.
    if (state !== "ready") button.setAttribute("aria-disabled", "true");
    if (state === "compacting") button.setAttribute("aria-busy", "true");
    button.title = state === "working" ? t("sessionTabs.compact.working")
      : state === "unsupported" ? t("sessionTabs.compact.unsupportedProvider", PROVIDER_NAMES[providerOf(item)] || providerOf(item))
      : state === "compacting" ? t("sessionTabs.compact.progress", name) : t("sessionTabs.compact", name);
    button.setAttribute("aria-label", state === "ready" ? button.title : t("sessionTabs.compact", name) + " · " + button.title);
    button.append(svg(state === "compacting" ? "M8 2a6 6 0 1 0 6 6" : "M8 1v5M5 3.5L8 6l3-2.5M8 15v-5M5 12.5L8 10l3 2.5M2 8h12"));
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (button.getAttribute("aria-disabled") === "true") return;
      vscode.postMessage({ type: "work.session.compact", chatId: item.chatId, agentId: item.agentId });
    });
    return button;
  }
  // Stopping one owner and cancelling one waiting query (Human 2026-11-17, "담당자 잘못 지정하는 경우 … 담당자별로"): one
  // press acts, without a confirmation; the button stays pressed until the owner or the query changes (or 10 seconds pass,
  // when the host could not act and said why).
  const stopping = new Map(), cancelling = new Map();
  function pressOnce(pending, key) {
    if (pending.has(key)) return false;
    pending.set(key, setTimeout(() => { pending.delete(key); repaint(); }, 10000));
    return true;
  }
  const settlePress = (pending, key) => { if (!pending.has(key)) return; clearTimeout(pending.get(key)); pending.delete(key); };
  /** ■ on the header of an owner handling the Human's message: stops only that owner's current turn. */
  function stopButton(item, name) {
    const key = roleKey(item), button = node("button", "", "work-owner-stop"); button.type = "button"; button.tabIndex = -1;
    button.title = t("work.owner.stop", name); button.setAttribute("aria-label", button.title);
    if (stopping.has(key)) { button.setAttribute("aria-disabled", "true"); button.setAttribute("aria-busy", "true"); }
    const mark = svg("M4.5 4.5h7v7h-7z", "work-owner-stop-icon"); mark.firstElementChild.setAttribute("fill", "currentColor"); button.append(mark);
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (!pressOnce(stopping, key)) return;
      vscode.postMessage({ type: "work.session.stop", chatId: item.chatId, agentId: item.agentId }); repaint();
    });
    return button;
  }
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
    menu.append(rows, node("div", t("work.owner.model.next"), "work-owner-model-note"));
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
  // Only the Human's own query that waits to start (for its owner or for the distributor) can be cancelled; a query that
  // started, or only waits for its helpers, keeps running.
  const cancellable = (query, tone, waitsFor) => Boolean(query.chatId && query.messageId) && tone === "waiting" && !waitsFor && !query.runId;
  /** ✕ at the end of a waiting query: withdraws only that query before it runs. */
  function cancelQuery(query) {
    if (!pressOnce(cancelling, query.id)) return;
    vscode.postMessage({ type: "work.query.cancel", chatId: query.chatId, messageId: query.messageId }); repaint();
  }
  function cancelButton(query) {
    const button = node("button", "", "work-query-cancel"); button.type = "button"; button.tabIndex = -1;
    button.title = t("work.query.cancel", oneLine(lineText(query.title)).slice(0, 60)); button.setAttribute("aria-label", button.title);
    if (cancelling.has(query.id)) { button.setAttribute("aria-disabled", "true"); button.setAttribute("aria-busy", "true"); }
    button.append(svg("M4 4l8 8m0-8l-8 8", "work-query-cancel-icon"));
    button.addEventListener("click", event => { event.stopPropagation(); cancelQuery(query); });
    return button;
  }
  function foldButton(folded, toggle, name) {
    const fold = node("button", "", "work-fold"); fold.type = "button"; fold.addEventListener("click", toggle);
    fold.append(svg(folded ? "M6 3l5 5-5 5" : "M3 6l5 5 5-5"));
    fold.dataset.folded = String(folded); fold.setAttribute("aria-expanded", String(!folded));
    fold.setAttribute("aria-label", t(folded ? "conductorFlow.unfold" : "conductorFlow.fold", name)); return fold;
  }
  const shapes = { completed: "M3 8l3 3 7-7", failed: "M8 3v6m0 2v2", input: "M5 5a3 3 0 116 0c0 2-3 2-3 4m0 2v1", running: "M8 2a6 6 0 11-6 6", waiting: "M8 2a6 6 0 110 12A6 6 0 018 2m0 3v3h3", cancelled: "M4 4l8 8m0-8l-8 8", unknown: "M4 8h8" };
  // Who is working shows in the animation (Human 2026-11-15, "담당자가 진행중인지 담당자 보조자가 진행중인지 애니매이션을 명확하게
  // 구분"): the owner's own work is the turning ring, the helpers' work is three dots lighting up in turn. Each carries its
  // meaning in its tooltip and accessible name; under reduced motion both stand still and keep their different shapes.
  function pulseMark() {
    const mark = node("span", "", "work-pulse"); mark.setAttribute("aria-hidden", "true");
    for (let index = 0; index < 3; index++) mark.append(node("i"));
    return mark;
  }
  function workerIcon(icon, who, mark) {
    icon.dataset.working = who; icon.replaceChildren(mark);
    icon.title = t(who === "helper" ? "work.helper.running" : "work.owner.running");
    icon.setAttribute("role", "img"); icon.setAttribute("aria-label", icon.title);
  }
  // A finished query's mark says what was done (Human 2026-11-14, messages 99effb0f and a0ea1f29: answered only, changed,
  // changed with its own checks passed, or a separate Verification pass; SVG marks, no emoji).
  const outcomeShapes = { answered: "M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z", changed: "M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5",
    checked: "M2.5 2.5h11v11h-11zM5 8l2 2 4-4", verified: "M8 1.5l5.5 2v4c0 3.5-2.5 6-5.5 7-3-1-5.5-3.5-5.5-7v-4zM5.5 8l2 2 3-3.5" };
  const stateMark = (state, text) => { const mark = svg(outcomeShapes[state.outcome] || shapes[state.tone] || shapes.unknown, "work-state-symbol work-state-svg"); return text ? [mark, " " + text] : [mark]; };
  /**
   * The finished query's outcome from the owner's own report and its helpers' receipts and verdicts. Records from before
   * the report keep the plain completed mark; unfinished queries keep their state.
   */
  function queryOutcome(query, state) {
    if (state.tone !== "completed") return state;
    const helpers = query.workers || [], own = query.outcome, reported = helpers.filter(helper => Number.isFinite(helper.changedPaths));
    if (helpers.some(helper => helper.verdict === "pass")) return { ...state, outcome: "verified", label: t("work.outcome.verified") };
    if (!own && !reported.length) return state;
    const files = (own?.changedPaths?.length || 0) + reported.reduce((sum, helper) => sum + helper.changedPaths, 0);
    if (!files) return { ...state, outcome: "answered", label: t("work.outcome.answered") };
    const detail = t("work.outcome.files", files);
    if (own?.checks === "failed") return { ...state, tone: "failed", outcome: "changed", label: t("work.outcome.checksFailed"), detail };
    const checked = own ? own.checks === "passed" : reported.some(helper => helper.changedPaths && helper.checksRun);
    return { ...state, outcome: checked ? "checked" : "changed", label: t(checked ? "work.outcome.checked" : "work.outcome.changed"), detail };
  }
  // Rows animate only on real events: first appearance (staggered) and a recorded state change.
  const settle = event => { const el = event.currentTarget; if (event.target !== el) return;
    if (event.animationName === "work-row-enter") { delete el.dataset.enter; delete el.dataset.afReveal; el.style.removeProperty("--work-enter-index"); }
    if (event.animationName === "work-row-changed") delete el.dataset.changed; };
  // Rows the reader unfolds (an owner or the closed owners) fade in with the row entrance (motion.css), also in an
  // owner's area, where rows otherwise never move (Human 2026-11-15, message 5bcdc85a: "애니메이션 … 부드럽게").
  let revealing = false;
  const unfold = toggle => () => { revealing = true; toggle(); requestAnimationFrame(() => { revealing = false; }); };
  const enter = (el, index) => { el.dataset.enter = ""; el.style.setProperty("--work-enter-index", String(Math.min(index, 10))); if (revealing) el.dataset.afReveal = ""; el.addEventListener("animationend", settle); };
  const changed = (el, label) => {
    if (el._stateLabel && el._stateLabel !== label) { delete el.dataset.enter; delete el.dataset.changed; void el.offsetWidth; el.dataset.changed = ""; }
    el._stateLabel = label;
  };
  function conductorName(item) {
    const identity = item.sessionId || item.identity || item.agentId || item.id;
    const savedName = item.displayName || item.chatTitle || item.title;
    const defaultName = !savedName || ["Main Agent", "Conductor", "지휘자", identity, item.agentId].includes(savedName);
    return defaultName ? t("conductorFlow.conductorName") : savedName;
  }
  function modelDetails(item) {
    const effort = item.reasoningEffort;
    const reasoning = ["none", "low", "medium", "high", "xhigh"].includes(effort) ? t("ui." + effort) : effort;
    return t("work.model.details", item.model || t("work.model.unknown"), reasoning || t("work.model.unknown"));
  }
  function providerOf(item) {
    const provider = item.provider || (/^claude-/.test(item.model) ? "claude" : /^(gpt-|codex-)/.test(item.model) ? "codex" : /^gemini-/.test(item.model) ? "antigravity" : "");
    return provider === "agy" ? "antigravity" : provider;
  }
  function modelLabel(item, tag = "span") {
    const value = item.model ? item.modelLabel || item.model : "-";
    const label = node(tag, t("work.model.latest", value), "work-run-model"); label.title = modelDetails(item);
    const provider = providerOf(item);
    if (item.model && provider) label.dataset.provider = provider;
    if (!item.model) label.dataset.unrecorded = "true";
    return label;
  }
  // Context is drawn the same way for an owner and its helpers (Human 2026-11-11, proposal "담당자 컨텍스트·보조자 표시
  // 통일"), and the same way as the chat status bar's context meter (chat.js renderRemainingMeter): the share of the window
  // still left, green, yellow below 30% left and red below 10% left (Human 2026-11-11, message 98d8b478). Unrecorded: "—".
  const tokens = value => value >= 1e6 ? (Math.round(value / 1e5) / 10) + "M" : value >= 1e3 ? Math.round(value / 1e3) + "K" : String(value);
  function contextMeter(context, compact) {
    const meter = node("span", "", "work-context" + (compact ? " work-context-compact" : ""));
    if (!context) { meter.append(node("span", "—", "work-context-value")); meter.dataset.unrecorded = "true"; meter.title = t("work.context.unknown"); return meter; }
    const left = Math.max(0, Math.min(100, Math.round((context.window - context.used) / context.window * 100)));
    meter.dataset.level = left < 10 ? "critical" : left < 30 ? "warning" : "healthy";
    if (!compact) { const bar = node("span", "", "work-context-bar"), fill = node("span", "", "work-context-fill"); fill.style.width = left + "%"; bar.append(fill); meter.append(bar); }
    meter.append(node("span", left + "%", "work-context-value"));
    meter.title = t("work.context.details", left, tokens(context.used), tokens(context.window));
    meter.setAttribute("role", "img"); meter.setAttribute("aria-label", meter.title);
    return meter;
  }
  // A helper row opens its owner's message and unfolds that helper's line in the chat (Human 2026-11-10, "보조자 호출 표시").
  const reveal = (query, helper) => vscode.postMessage({ type: "requests.reveal", chatId: query.chatId, messageId: query.messageId,
    runIds: query.tracked?.runs?.filter(run => ["conductor", "report"].includes(run.kind)).map(run => run.runId) || (query.runId ? [query.runId] : []),
    ...(helper ? { helper } : {}) });
  // Helpers are named after the owner session that called them: A04-1, A04-2 (Human 2026-11-10, proposal "보조자 호출 표시").
  const helperName = (owner, helper) => !Number.isSafeInteger(helper.helperNumber) ? t("helper.unnumbered")
    : owner.sessionNumber ? owner.sessionNumber + "-" + helper.helperNumber : t("helper.numbered", helper.helperNumber);
  const helperRole = helper => helper.kind === "verification" ? "verification" : helper.workProfile || "work";
  const helperKind = helper => { const key = "helper.kind." + helperRole(helper); return t(key) === key ? "" : t(key); };
  const time = value => new Date(typeof value === "number" ? value * 1000 : value || 0).getTime() || 0;
  // How long the helper has worked: until now while it runs, until it finished afterwards.
  function helperDuration(helper, running) {
    const start = time(helper.startedAt), end = running ? Date.now() : time(helper.finishedAt);
    if (!start || !end || end < start) return "";
    // The chat's helper line counts the same way (task-flow.js updateTaskDuration).
    const seconds = (end - start) / 1000;
    return seconds < 60 ? t("duration.seconds", Math.floor(seconds)) : seconds < 3600 ? t("flow.duration.minutes", Math.floor(seconds / 60))
      : t("flow.duration.hours", Math.round(seconds / 360) / 10);
  }
  function helperEntry(owner, helper) {
    const state = stateOf(helper), running = state.tone === "running";
    // A helper's model is named only when it differs from its owner's.
    const model = helper.model && helper.model !== owner.model ? helper.modelLabel || helper.model : "";
    return { helper, state, role: helperRole(helper), name: helperName(owner, helper), kind: helperKind(helper), model, took: helperDuration(helper, running) };
  }
  // The number, task, model, time and context of each helper at work, for the helper count's tooltip.
  const helperDetails = entry => [[entry.name, entry.kind].filter(Boolean).join(" · ") + (entry.helper.title ? " · " + entry.helper.title : ""),
    entry.state.label + (entry.helper.detail ? " · " + entry.helper.detail : ""), [entry.model, entry.took].filter(Boolean).join(" · "),
    entry.helper.context ? contextMeter(entry.helper.context).title : "", entry.helper.agentId].filter(Boolean).join("\n");
  // A helper's request and result open together from one quiet document mark at the line's end (Human 2026-11-18, message
  // 993f673e, before 2026-11-16 two marks), in the extension's line icons (24-unit grid, round 1.5 strokes), clear once the
  // line is pointed at or focused. It opens a modal in this screen, also while the helper still works; the webview names
  // only the helper and its run and the host reads the run's files (helper-report.js).
  const DOCUMENT_ICON = "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8";
  const helperReport = globalThis.AgentFactoryHelperReport?.({ t, vscode });
  function documentButton(entry) {
    const button = node("button", "", "work-helper-doc"); button.type = "button"; button.tabIndex = -1;
    const ready = Boolean(entry.helper.agentId && entry.helper.runId && helperReport);
    button.title = t("work.helper.report", entry.name); button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-haspopup", "dialog");
    if (ready) { button.dataset.agentId = entry.helper.agentId; button.dataset.runId = entry.helper.runId; } else button.setAttribute("aria-disabled", "true");
    const icon = svg(DOCUMENT_ICON, "work-helper-doc-icon");
    icon.setAttribute("viewBox", "0 0 24 24"); icon.firstElementChild.setAttribute("stroke-linecap", "round"); icon.firstElementChild.setAttribute("stroke-linejoin", "round");
    button.append(icon);
    // The line's own choice (open the helper's box in the chat) does not follow a click on its mark.
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (!ready) return;
      // The time is read when the modal opens; a running helper's line moves it on its own.
      const { helper, state } = entry;
      helperReport.open({ agentId: helper.agentId, runId: helper.runId, name: entry.name, kind: entry.kind, title: oneLine(lineText(helper.title)),
        status: state.label, tone: state.tone, model: helper.model ? helper.modelLabel || helper.model : "", took: helperDuration(helper, state.tone === "running") }, button);
    });
    return button;
  }
  // One helper line, at work on the right or listed under its query: "A04-1 · 개발 · 작업 제목 · 진행 중 · 3분", then its
  // request and report. The state mark and the dots already running stay; the passing time is written in by the caller.
  function helperLine(el, entry, task, timing, dismiss) {
    let head = el.firstElementChild;
    if (!head) {
      head = node("div", "", "work-session-head work-fields-head work-query-head");
      head.append(node("div", "", "work-query-status"), node("div", "", "work-query-text"), node("span", "", "work-helper-docs"));
      el.append(head);
    }
    const [status, line, documents] = head.children;
    // A helper at work shows the three dots; asking for input or waiting keep their own marks. Dots already running stay.
    if (entry.state.tone !== "running" || status.firstElementChild?.dataset.working !== "helper") {
      const icon = node("span", "", "work-state work-query-icon"); icon.append(...stateMark(entry.state));
      icon.setAttribute("role", "img"); icon.setAttribute("aria-label", entry.state.label);
      if (entry.state.tone === "running") workerIcon(icon, "helper", pulseMark());
      status.replaceChildren(icon);
    }
    // Only the task title gives way to a narrow column; the number, kind, state and time stay readable.
    const parts = node("span", "", "work-query-title work-helper-text");
    parts.append(node("span", [entry.name, entry.kind].filter(Boolean).join(" · ") + (task ? " · " : ""), "work-helper-name"));
    if (task) parts.append(node("span", task, "work-helper-task"));
    parts.append(node("span", timing, "work-helper-state"));
    line.replaceChildren(parts);
    documents.replaceChildren(documentButton(entry));
    // A failed or cancelled helper in the progress column stays until the Human closes it; its record stays under its query.
    if (dismiss) {
      const close = node("button", "×", "work-helper-dismiss"); close.type = "button"; close.tabIndex = -1;
      close.title = t("work.helper.dismiss", entry.name); close.setAttribute("aria-label", close.title);
      close.addEventListener("click", event => { event.stopPropagation(); dismiss(); });
      documents.append(close);
    }
    el._inner = [...documents.children];
  }
  // A row's own buttons are reached with Tab only from the row the keyboard is on, so the tree stays one Tab stop.
  const rove = (el, on) => { setAttr(el, "tabindex", on ? "0" : "-1"); for (const button of el._inner || []) setAttr(button, "tabindex", on ? "0" : "-1"); };
  // The owner's current activity in one line, "state · what it does" (Human 2026-11-13, proposal "현재 활동 한 줄"): the
  // latest query waiting for the Human or failed first, then the latest running or waiting query. A question on an older
  // query counts as answered once a newer query arrived (Human 2026-11-14).
  // Only recorded activity is shown; a running query without it says only its state, an unreadable state says so, and an
  // owner with nothing open is idle. One sentence replaces the previous one: no typing effect or scrolling text.
  // One recorded activity in the chat's own row words, through the shared activity-rows model; undefined without one.
  function activityStep(value) {
    const rows = globalThis.agentFactoryActivityRows;
    if (!rows?.headline || !value || typeof value !== "object" || typeof value.text !== "string") return undefined;
    const category = ["command", "file", "tool"].includes(value.category) ? value.category : value.kind === "think" ? "tool" : undefined;
    if (!category) return undefined;
    const event = { category, phase: globalThis.AgentFactoryRunStatus.eventPhases.includes(value.phase) ? value.phase : "started", text: value.raw || value.text };
    if (typeof value.title === "string") event.title = value.title;
    if (typeof value.kind === "string") event.kind = value.kind;
    for (const field of ["target", "scope"]) if (typeof value[field] === "string" && value[field]) event[field] = value[field];
    for (const field of ["lineStart", "lineEnd"]) if (Number.isSafeInteger(value[field]) && value[field] > 0) event[field] = value[field];
    const line = rows.headline(event, t);
    return line?.text ? { kind: line.kind, icon: rows.ICONS[line.kind] || rows.ICONS.tool, text: oneLine(line.text), full: line.full } : undefined;
  }
  // A query whose owner run has ended while its helpers still work is only waiting for them (Human 2026-11-15, "화면 이상하다"):
  // the owner is not working on it, so it keeps a still mark and names the helpers instead of spinning. Returns those helpers'
  // names, or undefined for a query the owner itself works on.
  const helperWait = (query, state, waitingOn) => state.tone === "running" && query.executionStatus !== "running" && waitingOn.get(query.id)?.length ? waitingOn.get(query.id) : undefined;
  const arrow = names => "→ " + names.join(", ");
  // The owner's line has five states only (Human 2026-11-25, message 5f3279ce): nothing before any query; while it works, a
  // blue beat and what it does now; once its latest query ended, "수정함 · 파일 N개" when files changed, "답변함" when none
  // did, or "확인 필요" when the Human must look before anything can go on (a question, a decision, a failure).
  // What the last query left behind, in Agent Factory's document system (Human 2026-11-25, messages abe7ac6e, 0633fc3a,
  // 8a84ab5c and 0863ccfb): Documents live under docs/original, docs/refined, docs/skills and docs/lessons-learned
  // ("작성함 · 문서 N개"); docs/artifact holds artifacts such as captures and evidence ("만듦 · 산출물 N개"); everything
  // else is a file ("수정함 · 파일 N개"). A helper that reported only a count counts as files.
  const DOCUMENT = /(^|\/)docs\/(original|refined|skills|lessons-learned)\//u, ARTIFACT = /(^|\/)docs\/artifact\//u;
  function changedWork(query) {
    const paths = [...(query.outcome?.changedPaths || [])], counted = { files: 0 };
    for (const helper of query.workers || []) {
      if (Array.isArray(helper.changedPathList)) paths.push(...helper.changedPathList);
      else if (Number.isFinite(helper.changedPaths)) counted.files += helper.changedPaths;
    }
    const unique = [...new Set(paths.filter(path => typeof path === "string").map(path => path.replace(/\\/gu, "/")))];
    const documents = unique.filter(path => DOCUMENT.test(path)).length, artifacts = unique.filter(path => ARTIFACT.test(path)).length;
    return { files: unique.length - documents - artifacts + counted.files, documents, artifacts };
  }
  function baseActivity(queries, waitingOn) {
    const latest = queries.at(-1);
    if (!latest) return { tone: "idle", text: "" };
    const states = queries.map(query => { const state = stateOf(query), names = helperWait(query, state, waitingOn); return names ? { ...state, tone: "waiting", helpers: names } : state; });
    const last = tone => { for (let index = queries.length - 1; index >= 0; index--) if (states[index].tone === tone) return index; return -1; };
    const working = t("conductorFlow.status.running");
    if (["input", "failed"].includes(states.at(-1).tone)) return { tone: "input", label: t("work.activity.attention"), text: t("work.activity.attention"), query: latest };
    let index = last("running");
    if (index < 0) index = last("waiting");
    if (index >= 0) {
      const query = queries[index], state = states[index];
      if (state.helpers) return { tone: "waiting", label: working, helpers: state.helpers, detail: arrow(state.helpers), text: [working, arrow(state.helpers)].join(" · "), query };
      const step = state.tone === "running" ? activityStep(query.activityEvent) : undefined;
      if (step) return { tone: state.tone, label: working, lead: false, icon: step.icon, kind: step.kind, detail: step.text, text: step.text, full: step.full, query };
      const detail = oneLine(shortAttachments(query.activity || query.detail));
      return { tone: state.tone, label: working, lead: !detail, detail, text: detail || working, query };
    }
    if (states.at(-1).tone === "unknown") return { tone: "idle", text: "" };
    const { files, documents, artifacts } = changedWork(latest);
    const parts = [...(files ? [t("work.outcome.changed"), t("work.outcome.files", files)] : []), ...(documents ? [t("work.outcome.written"), t("work.outcome.documents", documents)] : []),
      ...(artifacts ? [t("work.outcome.made"), t("work.outcome.artifacts", artifacts)] : [])];
    const text = parts.length ? parts.join(" · ") : t("work.outcome.answered");
    return { tone: "idle", text, query: latest };
  }
  // The one line that tells what the owner is doing also says how long it has been at it and what is lined up behind it
  // (Human 2026-11-15, message df340e7d: "담당자가 뭐하고 있는지 볼수 있는 줄이 하나 있잖아 거기를 잘 활용하라고"):
  // "💡 생각 중 · 3분 · 대기 2 · 보조자 1".
  function currentActivity(queries, waitingOn, helperCount) {
    const activity = baseActivity(queries, waitingOn);
    if (!["running", "input", "waiting"].includes(activity.tone)) return activity;
    const started = activity.query?.runStartedAt, seconds = started ? (Date.now() - started) / 1000 : 0;
    const queued = queries.filter(query => query !== activity.query && ["waiting"].includes(stateOf(query).tone) && !waitingOn.get(query.id)?.length).length;
    const elapsed = activity.tone === "running" && seconds >= 1 ? (seconds < 60 ? t("duration.seconds", Math.floor(seconds)) : seconds < 3600 ? t("flow.duration.minutes", Math.floor(seconds / 60)) : t("flow.duration.hours", Math.round(seconds / 360) / 10)) : "";
    const extras = [elapsed, queued ? t("work.activity.queued", queued) : "", helperCount && !activity.helpers ? t("work.activity.helpers", helperCount) : ""].filter(Boolean);
    if (!extras.length) return activity;
    const suffix = extras.join(" · ");
    // "steady" is the line without its passing time: the line is rebuilt and announced only when it changes, while the
    // time is written into the line's existing text (no restarted beat, no announcement every second).
    return { ...activity, extras: suffix, steady: [activity.text, ...extras.map(part => part === elapsed ? "⏱" : part)].filter(Boolean).join(" · "), text: [activity.text, suffix].filter(Boolean).join(" · ") };
  }
  // A session's role is the Human's own description of the work it owns, edited in place on its header and saved by the
  // host as that session's label (Human 2026-11-08, proposal "지휘자 역할 부여").
  const roleEdits = new Map(), roleKey = item => JSON.stringify([item.chatId, item.agentId]);
  let latest;
  const repaint = () => latest && render(latest.view, latest.options);
  // The progress column's memory (Human 2026-11-17): each helper run's tone at the last repaint, so an ending is seen only
  // as it happens; when each run seen ending leaves (about five seconds, then a short fade unless motion is reduced); and
  // which queries' ended helpers the Human opened, kept only while this screen lives.
  const WORKING = ["running", "waiting", "input"], ENDED_BADLY = globalThis.AgentFactoryRunStatus.unsuccessful, HELPER_LINGER = 5000, HELPER_LEAVE = 240;
  const helperTones = new Map(), finishing = new Map();
  const leaveTime = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : HELPER_LEAVE;
  let seenRuns = new Set(), finishTimer, now = Date.now();
  // One timer repaints at the next moment a finished line starts to fade or leaves.
  function scheduleFinish() {
    clearTimeout(finishTimer);
    const leave = leaveTime(), moments = [...finishing.values()].flatMap(until => [until, until + leave]).filter(at => at > now);
    if (moments.length) finishTimer = setTimeout(repaint, Math.min(...moments) - now + 16);
  }
  const focusRow = key => [...rows.values()].find(row => row._roleKey === key)?.focus({ preventScroll: true });
  function editRole(item, name) {
    const key = roleKey(item), existing = roleEdits.get(key);
    if (existing) { existing.input.focus(); return; }
    const element = node("span", "", "work-role-editor"), input = node("input"); input.type = "text"; input.maxLength = 80;
    input.value = item.sessionLabel || ""; input.setAttribute("aria-label", t("work.sessionRole.input", name));
    const edit = { element, input, saving: false, original: item.sessionLabel || "" };
    const close = () => { roleEdits.delete(key); repaint(); focusRow(key); };
    const save = () => {
      if (edit.saving) return;
      const label = input.value.trim();
      if (label === edit.original) { close(); return; }
      edit.saving = true; input.readOnly = true; element.setAttribute("aria-busy", "true");
      vscode.postMessage({ type: "work.session.label", chatId: item.chatId, agentId: item.agentId, label });
    };
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") { event.preventDefault(); save(); }
      else if (event.key === "Escape" && !edit.saving) { event.preventDefault(); close(); }
    });
    // A committed value (Enter or leaving the field) saves; Escape alone cancels.
    input.addEventListener("change", () => { if (roleEdits.get(key) === edit) save(); });
    input.addEventListener("blur", () => { if (roleEdits.get(key) === edit && element.isConnected) save(); });
    element.addEventListener("click", event => event.stopPropagation());
    element.append(input); roleEdits.set(key, edit); repaint(); input.focus(); input.select();
  }
  function render(view, options) {
    latest = { view, options }; now = Date.now(); seenRuns = new Set();
    const perSession = Number.isSafeInteger(options.perSession) && options.perSession > 0 ? options.perSession : 5;
    // Each open conductor chat's primary session, called owners and reservations, from the host.
    const marks = new Map((Array.isArray(options.owners) ? options.owners : []).filter(item => item && typeof item.chatId === "string").map(item => [item.chatId, item]));
    const sessionCount = Number.isSafeInteger(options.sessionCount) && options.sessionCount > 0 ? options.sessionCount : 5;
    const active = document.activeElement, focused = root.contains(active) ? active.closest("[data-tree-key]") : undefined;
    const focusedEditor = [...roleEdits].find(([, edit]) => edit.input === active)?.[0];
    if (focused) focusedKey = focused.dataset.treeKey;
    const used = new Set(), ordered = [], layout = [], announcements = []; let entering = 0;
    // One area per owner: its header, a body with its query lines on the left and its working helpers on the right (Human
    // 2026-11-14, "왼쪽은 담당자 질의 오른쪽은 보조자 실행 현황"), and its activity line across both under them.
    function box(key, kind) {
      let entry = boxes.get(key);
      if (!entry) {
        const element = node("div", "", "work-owner"), body = node("div", "", "work-owner-body");
        const queries = node("div", "", "work-owner-queries"), helpers = node("div", "", "work-owner-helpers");
        const more = node("div", "", "work-helper-more");
        // The query lines scroll inside their owner, as many lines tall as the per-session setting, without a visible bar
        // (Human 2026-11-30, message b3bc1ad2: "세션 스크롤 가능하게 … 스크롤바는 안보여야함"). The owner opens on its
        // newest query and follows new ones; once the reader scrolls up, a repaint leaves the place alone.
        const scroller = node("div", "", "work-owner-scroll");
        entry = { element, body, queries, helpers, more, scroller, stick: true }; boxes.set(key, entry);
        scroller.addEventListener("scroll", () => { entry.stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2; }, { passive: true });
      }
      setAttr(entry.element, "data-kind", kind); entry.children = []; entry.lines = []; entry.nested = new Map(); entry.helperLines = undefined; entry.open = undefined;
      layout.push([key, entry]); return entry;
    }
    // A row is rebuilt only when its signature changed. A row with moving marks passes `keep`: its content is updated in
    // place, so the activity beat and the helpers' dots keep running instead of starting over.
    function place(key, parent, level, signature, build, keep) {
      used.add(key); let el = rows.get(key);
      if (!el) { el = node("div"); rows.set(key, el); enter(el, entering++); }
      setAttr(el, "data-tree-key", key); setAttr(el, "data-parent-key", parent); setAttr(el, "role", "treeitem"); setAttr(el, "aria-level", String(level));
      if (el.style.getPropertyValue("--work-level") !== String(level - 1)) el.style.setProperty("--work-level", String(level - 1));
      const value = JSON.stringify(signature);
      if (el._signature !== value) {
        el._signature = value;
        if (!keep) el.replaceChildren();
        build(el);
        if (level === 1) columnsChanged = true;
      }
      ordered.push(el); return el;
    }
    // Only conductor sessions that hold at least one of the Human's own messages; internal reports are never queries.
    const branches = globalThis.AgentFactoryWorkTree(view).filter(branch => branch.item.kind === "conductor" && (branch.queries?.length || branch.item.registeredSession));
    // Sessions are listed by their fixed number (A01, A02, …), which the Human uses to address them (2026-11-08, message 1082973c).
    const numbered = value => /^A(\d+)$/.exec(value || "")?.[1];
    branches.sort((a, b) => (numbered(a.item.sessionNumber) ? Number(numbered(a.item.sessionNumber)) : Infinity) - (numbered(b.item.sessionNumber) ? Number(numbered(b.item.sessionNumber)) : Infinity) || 0);
    // A closed owner session leaves the sessions and waits in the closed group to be reopened (Human 2026-11-10, message 79079e3b).
    const visible = branches.filter(branch => !branch.item.sessionClosed && (!options.visibleSessionIds || options.visibleSessionIds.includes(branch.item.agentId))).slice(0, sessionCount);
    for (const { item, queries } of visible) {
      const key = JSON.stringify(["session", item.id]), foldId = JSON.stringify(["session-tree-v3", item.id]), folded = isFolded(foldId, false);
      const toggle = folded ? unfold(() => toggleGroup(foldId, folded)) : () => toggleGroup(foldId, folded);
      // The session's number replaces the runtime session suffix as its name.
      // The header carries no state of its own: every query row shows its state (Human 2026-11-08, message ac5165da).
      // Every query is listed; the setting is how many lines show at once, the older ones are scrolled to.
      const shown = queries.slice(-perSession), name = item.sessionNumber || conductorName(item);
      const edit = roleEdits.get(roleKey(item));
      // A helper belongs to its owner session: the header counts each helper still at work (running or waiting) once, with
      // the query it works for now; ended helpers, failed ones included, are read in the chat.
      // Each helper is judged by its latest run only: an older run left waiting for the Human does not count once a later
      // run of the same helper ended (Human 2026-11-14, "보조자 하나 대기 하고 있는데 저거 뭐임?").
      const latestRuns = new Map();
      // A worker entry leads with its active attempt (control-flow-model workersOf); every attempt is weighed here instead.
      for (const query of queries) for (const helper of (query.workers || []).flatMap(worker => worker.attempts?.length ? worker.attempts : [worker])) {
        if (!helper.agentId) continue;
        const known = latestRuns.get(helper.agentId);
        if (!known || time(helper.startedAt) >= time(known.helper.startedAt)) latestRuns.set(helper.agentId, { helper, query });
      }
      const working = new Map([...latestRuns].filter(([, run]) => WORKING.includes(stateOf(run.helper).tone))
        .map(([agentId, run]) => [agentId, { entry: helperEntry(item, run.helper), query: run.query }]));
      const byNumber = (a, b) => (a.entry.helper.helperNumber ?? Infinity) - (b.entry.helper.helperNumber ?? Infinity);
      const activeHelpers = [...working.values()].sort(byNumber);
      // The progress column beside the queries (Human 2026-11-17, "이렇게 히스토리 남는건 별로임"): the helpers at work, a
      // helper seen ending here as "✓ 완료" for about five seconds before it leaves, and a failed or cancelled helper of the
      // shown queries until the Human closes it with ×. A helper that had already ended when the screen opened is not listed;
      // every ended helper stays under its query's "· 보조자 N".
      const shownIds = new Set(shown.map(query => query.id)), progress = [...activeHelpers];
      for (const [agentId, run] of latestRuns) {
        const state = stateOf(run.helper), runKey = JSON.stringify([agentId, run.helper.runId || ""]), before = helperTones.get(runKey);
        helperTones.set(runKey, state.tone); seenRuns.add(runKey);
        if (WORKING.includes(state.tone)) { finishing.delete(runKey); continue; }
        if (state.tone === "completed") {
          if (WORKING.includes(before) && !finishing.has(runKey) && ownerTabShown()) finishing.set(runKey, now + HELPER_LINGER);
          const until = finishing.get(runKey);
          if (until !== undefined && now < until + leaveTime()) progress.push({ entry: helperEntry(item, run.helper), query: run.query, runKey, leaving: now >= until });
          continue;
        }
        const dismissId = JSON.stringify(["helper-dismissed-v1", agentId, run.helper.runId || ""]);
        if (ENDED_BADLY.includes(state.tone) && shownIds.has(run.query.id) && !isFolded(dismissId, false)) {
          progress.push({ entry: helperEntry(item, run.helper), query: run.query, runKey, dismiss: () => toggleGroup(dismissId, false) });
        }
      }
      progress.sort(byNumber);
      // The working helpers by the query each belongs to, for the queries that only wait for them.
      const waitingOn = new Map();
      for (const { entry, query } of activeHelpers) waitingOn.set(query.id, [...(waitingOn.get(query.id) || []), entry.name]);
      const owner = box(key, "owner");
      owner.element.toggleAttribute("data-folded", folded);
      if (owner.scroller.style.getPropertyValue("--work-query-rows") !== String(perSession)) owner.scroller.style.setProperty("--work-query-rows", String(perSession));
      // The marks the chat's session tab carried (Human 2026-11-15): a clock for the owner's own reservations, a dot for an
      // owner another owner called, and × to close every owner but the chat's first session.
      const mark = marks.get(item.chatId), primary = mark?.primaryAgentId;
      const closable = Boolean(item.chatId && item.agentId && primary && item.agentId !== primary);
      const reserved = (mark?.reservations || []).filter(entry => entry && entry.owner === item.agentId && typeof entry.dueAt === "string");
      const called = Array.isArray(mark?.mentioned) && mark.mentioned.includes(item.agentId);
      const close = closable ? () => vscode.postMessage({ type: "work.session.close", chatId: item.chatId, agentId: item.agentId }) : undefined;
      // Every owner of a conductor chat, its first session included, resets its own conversation alone (Human 2026-11-15,
      // message fcda0521); the host asks first.
      const resettable = Boolean(item.chatId && item.agentId && primary);
      // Whether the owner is at work shows on its header, where the eye lands first, even with the owner folded (Human
      // 2026-11-15, message 8af15088: "담당자가 현재 작업을 하고 있는지 안하는지 … 가시성이 떨어짐"). A still tag, no motion.
      const activity = currentActivity(queries, waitingOn, activeHelpers.length);
      const ownerState = activity.tone === "running" ? "working" : activity.helpers ? "helpers" : activity.tone === "input" ? "input"
        : activity.tone === "failed" ? "failed" : activity.tone === "waiting" ? "queued" : "idle";
      setAttr(owner.element, "data-owner-state", ownerState);
      const stoppable = ownerState === "working" && Boolean(item.chatId && item.agentId);
      if (!stoppable) settlePress(stopping, roleKey(item));
      // Each owner, the chat's first session included, compacts its own conversation now beside ↺ (Human 2026-11-16, message
      // cc65f550). It needs no confirmation; a working owner and a provider that cannot compact in place keep it disabled.
      const compactState = !resettable ? "" : (mark?.compacting || []).includes(item.agentId) ? "compacting"
        : providerOf(item) && !COMPACTING_PROVIDERS.includes(providerOf(item)) ? "unsupported" : ownerState === "working" ? "working" : "ready";
      const chosenModel = item.chatId && item.agentId ? mark?.sessionModels?.[item.agentId] : undefined;
      const ownModel = item.chatId && item.agentId ? [chosenModel || null, (mark?.models || []).join(" "),
        [chosenModel?.model, chosenModel?.helpers?.work?.model, chosenModel?.helpers?.workLight?.model, mark?.helperDefaults?.work?.model, mark?.helperDefaults?.workLight?.model].map(model => model ? [model, options.modelAliases?.[model] ?? null] : null)] : null;
      const session = place(key, "", 1, [ownerState, name, folded, item.model, item.modelLabel, item.provider, item.reasoningEffort, ownModel, item.context?.used, item.context?.window, shown.length, queries.length, item.chatTitle, item.sessionId, item.sessionLabel, Boolean(edit), closable, resettable, reserved, called, compactState, stoppable, stopping.has(roleKey(item))], el => {
        el.className = "flow-node work-row work-session work-group"; el.dataset.kind = "conductor";
        const head = node("div", "", "work-session-head"); head.append(foldButton(folded, toggle, name));
        // Every header is an owner, so the word "담당자" is not repeated before its number (Human 2026-11-25, message 1e56f39c).
        const title = node("span", name, "work-session-name");
        title.title = [item.chatTitle || item.title, item.sessionId || item.identity || item.agentId].filter(Boolean).join(" · ") + "\n" + modelDetails(item);
        const notes = [];
        if (called) notes.push(t("sessionTabs.mentioned"));
        for (const entry of reserved) notes.push(t("sessionTabs.reserved", new Date(entry.dueAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), entry.note || "")
          + " · " + t("ownerRoom.reservation.importance." + (["high", "normal", "low"].includes(entry.importance) ? entry.importance : "normal")));
        if (notes.length) title.title += "\n" + notes.join("\n");
        // Only the session's total query count (Human 2026-11-08, message 521cb8e0).
        const count = node("span", t("work.queries", queries.length), "work-query-count"); count.title = t("work.queryAssignments", name);
        // The working helpers are listed on the right of the owner's body, so the header no longer counts them (Human 2026-11-14).
        const signs = node("span", "", "work-owner-signs");
        if (reserved.length) signs.append(clockMark());
        if (called) signs.append(callMark());
        if (notes.length) { signs.title = notes.join("\n"); signs.setAttribute("role", "img"); signs.setAttribute("aria-label", signs.title); title.append(signs); }
        // The marks sit inside the number, so the header columns stay aligned across owners.
        // No state tag in the header (Human 2026-11-25, message 61be19b4: "작업 중이라는 태그 필요 없음"); the activity line
        // under the queries tells what the owner is doing.
        const model = ownModel ? ownerModelButton(item, name, mark, options.modelAliases) : modelLabel(item);
        // The model button comes after the owner's buttons in the document, so ■ stays the first Tab stop after the fold
        // (Human 2026-11-17); the stylesheet still draws it in the model column.
        head.append(title, ...(ownModel ? [] : [model]), contextMeter(item.context), count);
        if (edit) head.append(edit.element);
        else if (item.chatId && item.agentId) {
          const role = node("button", item.sessionLabel || t("work.sessionRole.add"), "work-session-label work-session-role"); role.type = "button"; role.tabIndex = -1;
          role.toggleAttribute("data-empty", !item.sessionLabel); role.title = item.sessionLabel || t("work.sessionRole.add");
          role.setAttribute("aria-label", t("work.sessionRole.edit", name));
          role.addEventListener("click", event => { event.stopPropagation(); editRole(item, name); });
          head.append(role);
        }
        // The owner's own stop sits first among its buttons and is reached with Tab from the focused header.
        el._inner = [];
        if (stoppable) { const stop = stopButton(item, name); head.append(stop); el._inner.push(stop); }
        if (compactState) head.append(compactButton(item, name, compactState));
        if (resettable) {
          const reset = node("button", "", "work-owner-reset"); reset.type = "button"; reset.tabIndex = -1;
          reset.title = t("sessionTabs.reset", name); reset.setAttribute("aria-label", reset.title);
          reset.append(svg("M3 8a5 5 0 1 1 5 5M3 4v4h4"));
          reset.addEventListener("click", event => { event.stopPropagation(); vscode.postMessage({ type: "work.session.reset", chatId: item.chatId, agentId: item.agentId }); });
          head.append(reset);
        }
        if (closable) {
          // Delete on the focused owner does the same.
          const closer = node("button", "×", "work-owner-close"); closer.type = "button"; closer.tabIndex = -1;
          closer.title = t("sessionTabs.close", name); closer.setAttribute("aria-label", closer.title);
          closer.addEventListener("click", event => { event.stopPropagation(); close(); });
          head.append(closer);
        }
        if (ownModel) { head.append(model); el._inner.push(model); }
        el.append(head);
      });
      setAttr(session, "aria-expanded", String(!folded)); session._select = toggle; session._toggle = toggle; session._roleKey = roleKey(item); session._close = close;
      if (edit && document.activeElement !== edit.input && !edit.saving && edit.element.isConnected && focusedEditor === roleKey(item)) edit.input.focus({ preventScroll: true });
      owner.children.push(session);
      // Announced when what the owner does changes, not when only its time moves on.
      const said = activity.steady ?? activity.text;
      if (announced.has(key) && announced.get(key) !== said) announcements.push(name + " · " + activity.text);
      announced.set(key, said);
      if (folded) continue;
      // A question on an older query was answered by the Human's next query to the same owner: it reads as answered, not
      // as still waiting; only the latest query can still wait for the Human (Human 2026-11-15, "중간에 ? 가 남아있는게좀 이상").
      const superseded = new Set(queries.slice(0, -1).map(query => query.id));
      const ownState = query => { const state = stateOf(query);
        return state.tone === "input" && superseded.has(query.id) ? { ...state, tone: "completed", outcome: "answered", label: t("work.outcome.answered") } : state; };
      queries.forEach(query => {
        const queryState = queryOutcome(query, ownState(query)), date = new Date(query.queryAt || ""), known = Number.isFinite(date.getTime()), linked = Boolean(query.chatId && query.messageId);
        // Only the owner's own work spins: a query waiting for helpers keeps a still mark and ends with "→ A02-8" (Human
        // 2026-11-15, "화면 이상하다"). The spinning mark stays on the query the owner works on now.
        const waitsFor = helperWait(query, queryState, waitingOn), shownState = waitsFor ? { ...queryState, tone: "waiting" } : queryState;
        // No per-query helper list to open (Human 2026-11-18, message 42fe1523: "보조자 남기지 말고 접었다 폈다 하는것도 삭제").
        const queryKey = JSON.stringify([key, query.id]);
        const canCancel = cancellable(query, shownState.tone, waitsFor);
        if (!canCancel) settlePress(cancelling, query.id);
        // A query line names no helper: the helpers at work are listed beside the queries, and their results are read in the
        // chat (Human 2026-11-12, proposal "작업 탭은 현재 수·상태, 결과는 채팅 박스").
        const answer = query.interviewAnswer;
        const queryTitle = answer ? t("work.interviewAnswer", answer.optionNumber, answer.optionLabel)
          + (answer.questionTotal > 1 ? t("work.interviewQuestion", answer.questionNumber, answer.questionTotal) : "") : query.title;
        const row = place(queryKey, key, 2, [queryTitle, shownState.tone, queryState.label, queryState.outcome, queryState.detail, query.queryAt, query.model, query.reasoningEffort, query.activity || query.detail, linked, waitsFor, canCancel, cancelling.has(query.id)], el => {
          el.className = "flow-node work-row work-session work-result-request"; el.dataset.kind = "request";
          // No state mark before a query line: the owner's area reads like a chat, and the line under the newest query tells what
          // is happening (Human 2026-11-15, message 016995e5). The title leads with the chat's ">" mark instead, drawn by the
          // stylesheet (Human 2026-11-26, message 982b6348). The state stays on the row for its tooltip, keyboard and tests.
          const head = node("div", "", "work-session-head work-fields-head work-query-head");
          // The line drops the leading call marks and names attachments shortly; the tooltip and the accessible name keep the
          // message as sent.
          const title = node("button", lineText(queryTitle), "work-query-title"); title.type = "button"; title.tabIndex = -1;
          title.title = queryTitle + (answer ? "\n" + query.title : "") + "\n" + modelDetails(query) + (known ? "\n" + date.toLocaleString() : ""); title.setAttribute("aria-label", title.title);
          if (linked) title.addEventListener("click", () => reveal(query)); else title.disabled = true;
          const meta = node("span", queryState.label, "work-query-meta");
          meta.title = [queryState.label, queryState.detail, query.activity || query.detail, known ? date.toLocaleString() : ""].filter(Boolean).join("\n");
          if (known) meta.append(" · " + date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }));
          const text = node("div", "", "work-query-text"); text.append(title);
          text.append(meta);
          if (waitsFor) { const helpers = node("span", arrow(waitsFor), "work-query-helpers"); helpers.title = waitsFor.join(", "); text.append(helpers); }
          el._inner = [];
          if (canCancel) { const cancel = cancelButton(query); text.append(cancel); el._inner.push(cancel); }
          head.append(text); el.append(head);
        });
        setAttr(row, "data-state-tone", shownState.tone); row.toggleAttribute("data-helper-wait", Boolean(waitsFor));
        if (queryState.outcome) setAttr(row, "data-outcome", queryState.outcome); else row.removeAttribute("data-outcome");
        const working = waitsFor ? "helper" : shownState.tone === "running" && query.executionStatus === "running" ? "owner" : "";
        if (working) setAttr(row, "data-working", working); else row.removeAttribute("data-working"); setAttr(row, "data-status", String(query.status));
        row.removeAttribute("aria-expanded");
        row._select = linked ? () => reveal(query) : undefined; row._toggle = undefined; changed(row, queryState.label);
        // Delete on a waiting query cancels it, as ✕ does.
        row._close = canCancel ? () => cancelQuery(query) : undefined;
        owner.lines.push(row);
      });
      // Each helper at work (running, waiting or asking) on its own line: "A02-1 · 개발 · 작업 제목 · 진행 중 · 3분". Ended
      // helpers are read in the chat. The list keeps to the query lines' height: a last "+N명" line counts the rest, and an
      // owner without working helpers has no helper column at all. Choosing a helper opens its box in the owner's message, as the
      // header's helper count did; pointing at it shows the same details.
      const fits = progress.length > perSession ? perSession - 1 : progress.length;
      const rest = progress.slice(fits), helperRows = [];
      progress.slice(0, fits).forEach(({ entry, query, leaving, dismiss }) => {
        const linked = Boolean(query.chatId && query.messageId);
        const task = oneLine(lineText(entry.helper.title)), timing = " · " + [entry.state.label, entry.took].filter(Boolean).join(" · ");
        const text = [entry.name, entry.kind, task, entry.state.label, entry.took].filter(Boolean).join(" · ");
        // The time, the live step and the context in the tooltip move on their own; they are written into the line below.
        const row = place(JSON.stringify([key, "helper", entry.helper.agentId]), key, 2, [entry.name, entry.kind, entry.role, task, entry.state.tone, entry.state.label, linked, entry.helper.runId, entry.helper.model, Boolean(dismiss)], el => {
          el.className = "flow-node work-row work-session work-helper"; setAttr(el, "data-kind", "helper");
          // Each helper kind has its own colour, so who works is seen at a glance (Human 2026-11-16, message f25251c6).
          setAttr(el, "data-helper-role", entry.role);
          helperLine(el, entry, task, timing, dismiss);
        }, true);
        setText(row.querySelector(".work-helper-state"), timing); setAttr(row, "title", helperDetails(entry)); setAttr(row, "aria-label", text);
        setAttr(row, "data-state-tone", entry.state.tone); row.removeAttribute("aria-expanded"); row.toggleAttribute("data-linked", linked);
        // A finished helper fades out at the end of its five seconds; a failed one closes with × or Delete.
        row.toggleAttribute("data-leaving", Boolean(leaving));
        row._select = linked ? () => reveal(query, entry.helper.agentId) : undefined; row._toggle = undefined; row._close = dismiss; changed(row, entry.state.label);
        helperRows.push(row);
      });
      setText(owner.more, t("work.helpers.more", rest.length)); setAttr(owner.more, "title", rest.map(({ entry }) => helperDetails(entry)).join("\n\n"));
      owner.helperLines = [...helperRows, ...(rest.length ? [owner.more] : [])];
      // Reading order as in a chat: the query lines, the activity line under the newest one, then the helpers.
      const setSize = String(owner.lines.length + helperRows.length + 1);
      owner.lines.forEach((row, index) => { setAttr(row, "aria-posinset", String(index + 1)); setAttr(row, "aria-setsize", setSize); });
      helperRows.forEach((row, index) => { setAttr(row, "aria-posinset", String(owner.lines.length + index + 2)); setAttr(row, "aria-setsize", setSize); });
      // The activity line sits under the newest query, where a chat shows what is happening now (Human 2026-11-15, message
      // eb38ae5e: "여기는 담당자의 채팅영역"). Pointing at it or focusing it shows the whole sentence; choosing it opens the
      // query it describes.
      const linked = Boolean(activity.query?.chatId && activity.query?.messageId);
      // Passing time alone does not rebuild the line ("steady" leaves it out); the time is written into its text below.
      const line = place(JSON.stringify([key, "activity"]), key, 2, [ownerState, activity.tone, activity.label, activity.lead, activity.icon, activity.detail, activity.steady ?? activity.text, Boolean(activity.extras), activity.helpers, linked, name], el => {
        el.className = "flow-node work-row work-session work-activity"; setAttr(el, "data-kind", "activity");
        let head = el.firstElementChild, text = head?.firstElementChild;
        if (!head) { head = node("div", "", "work-session-head work-activity-head"); text = node("span", "", "work-activity-text"); head.append(text); el.append(head); }
        // The moving mark sits on this line, where "수행 중 · …" is told, not on the header tag (Human 2026-11-15, message
        // c885cc25: "헤더에 애니메이션이 아니라 수행 중 이런 부분 저기에 애니메이팅을 둬야지"). A beat already running stays
        // while the words after it change, so it never starts over.
        const beat = ["working", "helpers", "queued"].includes(ownerState) ? text.querySelector(":scope > .work-activity-beat") || node("i", "", "work-activity-beat") : undefined;
        for (const child of [...text.childNodes]) if (child !== beat) child.remove();
        if (beat && !beat.parentNode) { beat.setAttribute("aria-hidden", "true"); text.append(beat); }
        // No progress mark: the state is told by its words, and the running query line already spins (Human 2026-11-14,
        // "저 동글뱅이는 없는게 맞을듯").
        // A concrete running activity stands alone, without its state word (lead false); other states lead with theirs.
        const lead = activity.label && activity.lead !== false;
        if (lead) text.append(node("span", activity.label, "work-activity-state"));
        if (activity.label && activity.detail) {
          if (lead) text.append(node("span", " · ", "work-activity-separator"));
          if (activity.icon) text.append(svg(activity.icon, "work-activity-kind"));
          text.append(node("span", activity.detail, "work-activity-detail"));
        } else if (!lead) text.append(node("span", activity.extras ? activity.text.slice(0, -(activity.extras.length + 3)) : activity.text, "work-activity-state"));
        if (activity.extras) text.append(node("span", " · " + activity.extras, "work-activity-extras"));
      }, true);
      if (activity.extras) setText(line.querySelector(".work-activity-extras"), " · " + activity.extras);
      setAttr(line, "title", activity.text); setAttr(line, "aria-label", t("work.activity.label", name, activity.text));
      setAttr(line, "data-state-tone", activity.tone); line.removeAttribute("aria-expanded"); line.toggleAttribute("data-linked", linked); line.toggleAttribute("data-helper-wait", Boolean(activity.helpers));
      setAttr(line, "aria-posinset", String(owner.lines.length + 1)); setAttr(line, "aria-setsize", setSize);
      line._select = linked ? () => reveal(activity.query) : undefined; line._toggle = undefined;
      owner.children.push(line);
    }
    // The owners' room opens from the chat's message box (Human 2026-11-15). The closed owners open from the bar's toggle,
    // as a list right under it. Owners past the owner count have no list of their own: they take no message or mention
    // until the count shows them again (Human 2026-11-25, messages 75050906 and 859e1d2f: "숨긴 담당자라는건 불필요할 듯").
    const closed = branches.filter(branch => branch.item.sessionClosed), groups = [];
    for (const [groupKind, members, titleKey] of [["closed", closed, "work.owners.closed"]]) {
      if (!members.length) continue;
      // Folded until opened: the group is kept in the collapse set only while it is open.
      const key = JSON.stringify([groupKind + "-sessions"]), openId = JSON.stringify([groupKind + "-sessions-open-v1"]), expanded = isFolded(openId, false);
      const toggle = expanded ? () => toggleGroup(openId, expanded) : unfold(() => toggleGroup(openId, expanded));
      groups.push({ kind: groupKind, count: members.length, open: expanded, toggle, id: "work-owner-group-" + groupKind });
      if (!expanded) continue;
      const holder = box(key, "group"); holder.open = true;
      setAttr(holder.element, "id", "work-owner-group-" + groupKind); setAttr(holder.element, "role", "group"); setAttr(holder.element, "aria-label", t(titleKey, members.length));
      members.forEach(({ item, queries }, index) => {
        const name = item.sessionNumber || conductorName(item);
        const row = place(JSON.stringify([key, item.id]), "", 1, [name, item.sessionLabel, queries.length], el => {
          el.className = "flow-node work-row work-session work-closed-row"; el.dataset.kind = groupKind + "-session";
          const head = node("div", "", "work-session-head work-fields-head work-query-head");
          const status = node("div", "", "work-query-status"); status.append(node("span", "", "work-room-dot"));
          const text = node("div", "", "work-query-text");
          const title = node("span", [name, item.sessionLabel].filter(Boolean).join(" · "), "work-query-title work-closed-name");
          title.title = [name, item.sessionLabel, item.sessionId || item.agentId].filter(Boolean).join("\n");
          const reopen = node("button", t("work.closedSessions.reopen"), "work-closed-reopen"); reopen.type = "button"; reopen.tabIndex = -1;
          reopen.setAttribute("aria-label", t("work.closedSessions.reopenLabel", name));
          reopen.addEventListener("click", event => { event.stopPropagation(); reopen.disabled = true; vscode.postMessage({ type: "work.session.reopen", chatId: item.chatId, agentId: item.agentId }); });
          const view = node("button", t("work.session.view"), "work-closed-reopen"); view.type = "button";
          view.addEventListener("click", event => { event.stopPropagation(); host.openDetail?.(item); });
          text.append(title, node("span", t("work.queries", queries.length), "work-query-meta"), view);
          if (groupKind === "closed") text.append(reopen);
          head.append(status, text); el.append(head);
        });
        row.removeAttribute("aria-expanded");
        setAttr(row, "aria-posinset", String(index + 1)); setAttr(row, "aria-setsize", String(members.length));
        row._select = () => host.openDetail?.(item); row._toggle = undefined;
        holder.lines.push(row);
      });
    }
    for (const [key, el] of rows) if (!used.has(key)) { if (el.dataset.parentKey === "") columnsChanged = true; el.remove(); rows.delete(key); }
    // Runs no longer listed are forgotten; a finished line past its time is dropped.
    for (const runKey of [...helperTones.keys()]) if (!seenRuns.has(runKey)) helperTones.delete(runKey);
    for (const [runKey, until] of [...finishing]) if (!seenRuns.has(runKey) || now >= until + leaveTime()) finishing.delete(runKey);
    scheduleFinish();
    // The bar acts on each conductor chat with owners in this list; a chat's "+" waits until its new owner appears.
    const conductorChats = new Map();
    for (const { item } of branches) if (item.chatId && !conductorChats.has(item.chatId)) conductorChats.set(item.chatId, { chatId: item.chatId, title: item.chatTitle || conductorName(item), count: 0 });
    for (const { item } of branches) if (conductorChats.has(item.chatId)) conductorChats.get(item.chatId).count++;
    for (const [chatId, wait] of adding) if ((conductorChats.get(chatId)?.count || 0) > wait.count) { clearTimeout(wait.timer); adding.delete(chatId); }
    renderBar([...conductorChats.values()], groups, options.sessionLimit);
    askUsage();
    // The opened lists sit right under the bar, above the owners.
    layout.sort((a, b) => (a[1].element.dataset.kind === "group" ? 0 : 1) - (b[1].element.dataset.kind === "group" ? 0 : 1));
    const sessions = ordered.filter(el => el.dataset.parentKey === "");
    sessions.forEach((el, index) => { setAttr(el, "aria-posinset", String(index + 1)); setAttr(el, "aria-setsize", String(sessions.length)); });
    // Moves only what is out of place, so focus, hover and running animations survive a repaint.
    const arrange = (parent, items) => {
      for (const child of [...parent.children]) if (!items.includes(child)) child.remove();
      let following = null;
      for (const el of [...items].reverse()) { if (el.parentElement !== parent || el.nextSibling !== following) parent.insertBefore(el, following); following = el; }
    };
    const shownBoxes = new Set(layout.map(([key]) => key));
    for (const key of [...boxes.keys()]) if (!shownBoxes.has(key)) { boxes.get(key).element.remove(); boxes.delete(key); }
    for (const [, entry] of layout) {
      const [head, ...after] = entry.children, open = entry.open ?? !entry.element.hasAttribute("data-folded");
      // An opened list of closed owners has no header row; the bar's toggle names it.
      if (!head) { arrange(entry.body, entry.lines); arrange(entry.element, [entry.body]); continue; }
      if (open && entry.helperLines) {
        // An owner reads like its chat (Human 2026-11-15, message eb38ae5e): the query lines on the left with the activity
        // line under the newest one, and the working helpers on the right.
        // The query lines scroll in their own area; the activity line stays under it.
        const opening = !entry.scroller.isConnected;
        arrange(entry.scroller, entry.lines.flatMap(row => [row, ...(entry.nested.get(row) || [])]));
        arrange(entry.queries, [...(entry.lines.length ? [entry.scroller] : []), ...after]); arrange(entry.helpers, entry.helperLines); arrange(entry.body, [entry.queries, entry.helpers]);
        arrange(entry.element, [head, entry.body]);
        if (opening) entry.stick = true;
        continue;
      } else arrange(entry.body, open ? entry.lines : []);
      arrange(entry.element, open ? [head, entry.body, ...after] : [head]);
    }
    arrange(root, layout.length ? layout.map(([, entry]) => entry.element) : [empty]);
    for (const [, entry] of layout) pin(entry);
    if (root.parentElement && live.previousElementSibling !== root) root.after(live);
    // In the control center the actions join the header row after ↻; elsewhere they stay above the owners.
    const header = document.getElementById("control-tools");
    if (header) { if (bar.parentElement !== header) header.append(bar); }
    else if (root.parentElement && bar.nextElementSibling !== root) root.before(bar);
    if (announcements.length) live.textContent = announcements.join("\n");
    if (!rows.has(focusedKey)) focusedKey = ordered[0]?.dataset.treeKey;
    for (const el of ordered) rove(el, el.dataset.treeKey === focusedKey);
    setAttr(root, "tabindex", ordered.length ? "-1" : "0");
    alignColumns();
    if (focused && !focusedEditor && !root.contains(document.activeElement)) (rows.get(focusedKey) || root).focus({ preventScroll: true });
  }
  // An owner that follows its newest query is kept at the end of its query lines.
  function pin(entry) { const scroller = entry.scroller; if (entry.stick && scroller.isConnected && scroller.scrollTop !== scroller.scrollHeight - scroller.clientHeight) scroller.scrollTop = scroller.scrollHeight; }
  root.addEventListener("click", event => {
    const el = event.target.closest("[data-tree-key]");
    if (el && !event.target.closest("button")) el._select?.();
  });
  // The line the keyboard or a click lands on becomes the tree's one Tab stop at once, with its own buttons after it.
  root.addEventListener("focusin", event => {
    const el = event.target.closest?.("[data-tree-key]"), key = el?.dataset.treeKey;
    if (!el || rows.get(key) !== el || key === focusedKey) return;
    const previous = rows.get(focusedKey); if (previous) rove(previous, false);
    focusedKey = key; rove(el, true);
  });
  root.addEventListener("keydown", event => {
    const el = event.target;
    if (!el.dataset?.treeKey) return;
    const visible = [...root.querySelectorAll("[data-tree-key]")], index = visible.indexOf(el); let target;
    if (event.key === "ArrowDown") target = visible[index + 1];
    else if (event.key === "ArrowUp") target = visible[index - 1];
    else if (event.key === "Home") target = visible[0];
    else if (event.key === "End") target = visible.at(-1);
    else if (event.key === "ArrowRight") { if (el.getAttribute("aria-expanded") === "false") el._toggle?.(); else target = visible[index + 1]?.dataset.parentKey === el.dataset.treeKey ? visible[index + 1] : undefined; }
    else if (event.key === "ArrowLeft") { if (el.getAttribute("aria-expanded") === "true") el._toggle?.(); else target = rows.get(el.dataset.parentKey); }
    else if (["Enter", " "].includes(event.key)) el._select?.();
    else if (event.key === "Delete" && el._close) el._close();
    else return;
    event.preventDefault();
    if (target) { focusedKey = target.dataset.treeKey; for (const value of visible) rove(value, value === target); target.focus(); }
  });
  // Header columns (name | number | model | context | count) take the widest text of each column across the sessions, so every
  // column starts at the same place in every header (Human 2026-11-08, message 3fe51a43). A hidden tab measures nothing;
  // the observer measures again once it is shown, and again when fonts finish loading.
  const columns = { kind: ".work-session-kind", name: ".work-session-name", model: ".work-run-model", context: ".work-context", count: ".work-query-count" };
  // A repaint measures again only when a header row was rebuilt; every width is read before any is written, so one
  // layout serves all five columns instead of one forced layout per column.
  function alignColumns(force) {
    if (!force && !columnsChanged) return;
    if (!root.isConnected || !root.getClientRects().length) return;
    columnsChanged = false;
    const widths = Object.entries(columns).map(([column, selector]) => {
      let width = 0;
      for (const el of root.querySelectorAll('[data-kind="conductor"] > .work-session-head > ' + selector)) {
        const range = document.createRange(); range.selectNodeContents(el); width = Math.max(width, Math.ceil(range.getBoundingClientRect().width));
      }
      return [column, width ? width + "px" : ""];
    });
    for (const [column, value] of widths) if (root.style.getPropertyValue("--work-column-" + column) !== value) root.style.setProperty("--work-column-" + column, value);
  }
  // A tab shown again lays its owners out again: owners following their newest query return to it.
  if (typeof ResizeObserver === "function") new ResizeObserver(() => { alignColumns(true); for (const entry of boxes.values()) if (entry.scroller) pin(entry); }).observe(root);
  document.fonts?.ready.then(() => alignColumns(true));
  return { element: root, render, labelResult(message) {
    const key = JSON.stringify([message.chatId, message.agentId]), edit = roleEdits.get(key);
    if (!edit) return;
    if (message.error) {
      edit.saving = false; edit.input.readOnly = false; edit.element.removeAttribute("aria-busy");
      edit.input.setAttribute("aria-invalid", "true"); edit.input.title = message.error; edit.input.focus(); return;
    }
    roleEdits.delete(key); repaint(); focusRow(key);
  } };
};
