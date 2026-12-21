globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Context and account-window labels and meters of the status bar (split from chat.js at unit 30).
globalThis.AgentFactoryChat.contextStatus = function (host) {
  "use strict";

  const {
    safeResetsAtOrUndefined, state, t, uiLocale
  } = host;

  function contextStatusLabel() {
    if (state.contextUsedTokens === undefined || !(state.contextWindowTokens > 0)) return t("ui.ctx.left");
    const remaining = Math.max(0, state.contextWindowTokens - state.contextUsedTokens);
    return t("ui.ctx.left.350cbf") + formatPercent(remaining / state.contextWindowTokens * 100);
  }

  function contextUsedStatusLabel() {
    return t("ui.ctx.used") + (state.contextUsedTokens === undefined
      ? "—" : state.contextUsedTokens.toLocaleString(uiLocale())) + t("ui.tokens");
  }

  function contextRemainingTokensLabel() {
    if (state.contextUsedTokens === undefined || !(state.contextWindowTokens > 0)) return t("ui.ctx.left.tokens");
    return t("ui.ctx.left.350cbf") + Math.max(0, state.contextWindowTokens - state.contextUsedTokens).toLocaleString(uiLocale()) + t("ui.tokens");
  }

  function contextUsedPercentLabel() {
    return t("ui.ctx.used") + (state.contextUsedTokens === undefined || !(state.contextWindowTokens > 0)
      ? "—" : formatPercent(state.contextUsedTokens / state.contextWindowTokens * 100));
  }

  function formatPercent(value) {
    return value.toLocaleString(uiLocale(), { maximumFractionDigits: 1 }) + "%";
  }

  // Provider-reported refill time (Unix seconds): time only when it falls today, otherwise date and time.
  function formatResetsAt(seconds) {
    if (safeResetsAtOrUndefined(seconds) === undefined) return "—";
    const date = new Date(seconds * 1000);
    if (date.getTime() <= Date.now()) return t("ui.reset.elapsed");
    const time = { hour: "2-digit", minute: "2-digit" };
    return date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString(uiLocale(), time)
      : date.toLocaleString(uiLocale(), { month: "numeric", day: "numeric", weekday: "short", ...time });
  }

  // A window's length, for a report that names no reset time (plugin runtime/execution/providers/policy.py WINDOW_MS).
  const WINDOW_MS = { fiveHour: 5 * 3600_000, weekly: 7 * 24 * 3600_000 };

  /**
   * The account windows of the provider this chat runs on. Every chat's runs report them to one shared record, so
   * it is the freshest source; the chat's own last report is the fallback before any record exists. Each window comes
   * whole from one source, and a window past its reset time has refilled, so its old used figure is unknown, not
   * shown (a Codex weekly figure reported 12 days earlier stayed on the status bar, 2026-12-21); its reset time stays
   * for the reset item's "passed" label. Without a reset time the report ages out after one window, as in the plugin's
   * provider switch.
   */
  function accountLimits(now = Date.now()) {
    const pool = accountPool(state.model || "");
    const account = host.accountUsage[pool] && typeof host.accountUsage[pool] === "object" ? host.accountUsage[pool] : {};
    const fallback = pool === "antigravity-gemini-argon" ? {} : state;
    const limits = {};
    for (const [window, length] of Object.entries(WINDOW_MS)) {
      const used = window + "UsedPercent", resets = window + "ResetsAt";
      const source = account[used] !== undefined ? account : fallback;
      limits[used] = refilled(source, resets, length, now) ? undefined : source[used];
      limits[resets] = source[resets];
    }
    return limits;
  }
  // The account pool whose windows the model draws on (plugin account usage keys).
  function accountPool(model) {
    const id = model.replace(/^antigravity\//, "");
    if (id.startsWith("gemini-")) return /(?:^|-)argon(?:-|$)/.test(id) ? "antigravity-gemini-argon" : "antigravity-gemini";
    if (model.startsWith("antigravity/")) return "antigravity-claude-gpt";
    return model.startsWith("claude-") ? "claude" : "codex";
  }
  // Whether the window of this report has refilled since: its reset time passed, or with none, one window went by.
  function refilled(source, resets, length, now) {
    const resetsAt = safeResetsAtOrUndefined(source[resets]);
    if (resetsAt !== undefined) return resetsAt * 1000 <= now;
    return typeof source.reportedAt === "number" && Number.isFinite(source.reportedAt) && source.reportedAt + length <= now;
  }

  function renderContextStatus(item) {
    const compactAt = state.contextWindowTokens;
    const remaining = Math.max(0, compactAt - state.contextUsedTokens);
    renderRemainingMeter(item, contextStatusLabel(), compactAt > 0 ? remaining / compactAt : 0, t("ui.content.remaining.percentage"));
  }

  function renderRemainingMeter(item, text, remainingRatio, name) {
    const label = document.createElement("span");
    label.className = "context-token-label";
    label.textContent = text;
    const meter = document.createElement("span");
    meter.className = "context-token-meter";
    meter.setAttribute("role", "progressbar");
    meter.setAttribute("aria-label", name);
    meter.setAttribute("aria-valuemin", "0");
    meter.setAttribute("aria-valuemax", "100");
    meter.setAttribute("aria-valuenow", String(remainingRatio * 100));
    const fill = document.createElement("span");
    fill.className = "context-token-meter-fill";
    fill.style.width = remainingRatio * 100 + "%";
    fill.dataset.level = remainingRatio < 0.1 ? "critical" : remainingRatio < 0.3 ? "warning" : "healthy";
    meter.append(fill);
    item.replaceChildren(label, meter);
  }


  return { accountLimits, contextRemainingTokensLabel, contextStatusLabel, contextUsedPercentLabel, contextUsedStatusLabel, formatPercent, formatResetsAt, renderContextStatus, renderRemainingMeter };
};
