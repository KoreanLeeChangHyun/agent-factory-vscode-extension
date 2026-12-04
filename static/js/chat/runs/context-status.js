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

  /**
   * The account windows of the provider this chat runs on. Every chat's runs report them to one shared record, so
   * it is the freshest source; the chat's own last report is the fallback before any record exists.
   */
  function accountLimits() {
    const model = state.model || "";
    const id = model.replace(/^antigravity\//, "");
    const pool = id.startsWith("gemini-") && /(?:^|-)argon(?:-|$)/.test(id) ? "antigravity-gemini-argon"
      : id.startsWith("gemini-") ? "antigravity-gemini" : model.startsWith("antigravity/") ? "antigravity-claude-gpt"
      : model.startsWith("claude-") ? "claude" : "codex";
    const account = host.accountUsage[pool] && typeof host.accountUsage[pool] === "object" ? host.accountUsage[pool] : {};
    const fallback = pool === "antigravity-gemini-argon" ? {} : state;
    return Object.fromEntries(["fiveHourUsedPercent", "weeklyUsedPercent", "fiveHourResetsAt", "weeklyResetsAt"]
      .map(key => [key, account[key] ?? fallback[key]]));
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
