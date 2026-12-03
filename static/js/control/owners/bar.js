/* The owner window's bar (unit E9 split of control/owners/work-list.js): "+ 새 담당자" for each conductor chat, the closed
   owners' toggle and the weekly usage per provider. The plugin decides whether another owner may be added (the snapshot's
   `sessionLimit.full`); the bar only shows it and sends the press. `shown()` says whether the owner tab is on screen. */
globalThis.AgentFactoryOwnerBar = function (options) {
  "use strict";
  const { t, vscode, node, shown: ownerTabShown, repaint } = options;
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
    // A chat's "+" waits until its new owner appears in the list.
    for (const chat of chats) { const wait = adding.get(chat.chatId); if (wait && chat.count > wait.count) { clearTimeout(wait.timer); adding.delete(chat.chatId); } }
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
  return { element: bar, render: renderBar, ask: askUsage };
};
