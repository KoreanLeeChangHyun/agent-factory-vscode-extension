/* The owner window's bar (unit E9 split of control/owners/work-list.js): the weekly usage per provider at the end of the
   header row. `shown()` says whether the owner tab is on screen. */
globalThis.AgentFactoryOwnerBar = function (options) {
  "use strict";
  const { t, vscode, node, shown: ownerTabShown } = options;
  // The weekly usage per provider ends the header row (Human 2026-11-15, "해당 헤더라인에 공급자별 주간 사용량 표시").
  const bar = node("div", "", "work-owner-bar"); bar.setAttribute("role", "toolbar"); bar.setAttribute("aria-label", t("work.owners.toolbar"));
  bar.hidden = true;
  // Weekly usage per provider at the end of the bar, from the same account report the dashboard reads (usage.account.report;
  // the 10080-minute windows). A provider with several weekly windows shows its highest; the tooltip lists them all with
  // their reset times. Nothing shows until a report has weekly windows, and nothing moves.
  const usage = node("button", "", "work-owner-usage"); usage.type = "button"; usage.hidden = true; usage.dataset.ownerAction = "usage";
  usage.addEventListener("click", () => vscode.postMessage({ type: "control.view.open", view: "dashboard" }));
  bar.append(usage);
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
    bar.hidden = usage.hidden;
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
  return { element: bar, ask: askUsage };
};
