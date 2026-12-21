// Tokens and cost of a single chat's answers, helpers and conversation (design-main-chat 32.4; Claude Code `/cost`, whose
// per-model line reads "input, output, cache read, cache write" and a cost). The plugin sums the run records
// (`exec.py conversation-usage`) and the host sends them as `usage.conversation`; a helper's loop status carries its own
// (`runUsage`). Input shown is the fresh part, as Claude Code shows it: reported input minus cache reads and writes.
// Cost is the provider's list-price estimate; a provider that reports none shows tokens only, and a ? tip says why.
(function (root) {
  "use strict";

  const PROVIDERS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
  const count = value => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

  /** 950, 12.3k, 4.5M: the compact counts Claude Code's `/cost` uses. */
  function compact(value) {
    const number = count(value);
    if (number === undefined) return "—";
    if (number < 1000) return String(number);
    if (number < 1_000_000) return (number / 1000).toFixed(number < 10_000 ? 1 : 0).replace(/\.0$/, "") + "k";
    return (number / 1_000_000).toFixed(number < 10_000_000 ? 1 : 0).replace(/\.0$/, "") + "M";
  }

  /** $1.23, $0.042, $0.0008: enough digits to see a small answer's cost. */
  function money(value) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
    let digits = 4;
    if (value >= 1) digits = 2;
    else if (value >= 0.01) digits = 3;
    return "$" + value.toFixed(digits);
  }

  function freshInput(usage) {
    const input = count(usage.inputTokens);
    if (input === undefined) return undefined;
    const rest = input - (count(usage.cachedInputTokens) ?? 0) - (count(usage.cacheWriteInputTokens) ?? 0);
    return rest >= 0 ? rest : input;
  }

  /** The shown parts, in Claude Code's order: input, output, cache read, cache write, cost. */
  function parts(usage, t) {
    if (!usage) return [];
    const shown = [];
    const input = freshInput(usage);
    if (input !== undefined) shown.push(t("usage.run.input", compact(input)));
    if (count(usage.outputTokens) !== undefined) shown.push(t("usage.run.output", compact(usage.outputTokens)));
    if (count(usage.cachedInputTokens)) shown.push(t("usage.run.cacheRead", compact(usage.cachedInputTokens)));
    if (count(usage.cacheWriteInputTokens)) shown.push(t("usage.run.cacheWrite", compact(usage.cacheWriteInputTokens)));
    const cost = money(usage.costUsd);
    if (cost) shown.push(cost);
    return shown;
  }

  /** Why the cost reads as it does (the ? tip); totals also name the runs left out. */
  function reason(usage, t) {
    if (!usage) return "";
    const notes = [];
    const costed = Boolean(money(usage.costUsd));
    if (costed) notes.push(t("usage.run.cost.estimate"));
    else if (usage.costReported) notes.push(t("usage.run.cost.unseparated"));
    // A helper's or the conversation's sum names no one provider.
    else if (count(usage.runs) !== undefined) notes.push(t("usage.run.cost.noneAll"));
    else notes.push(t("usage.run.cost.none", PROVIDERS[usage.provider] || t("usage.run.provider")));
    if (costed && count(usage.costUnknownRuns)) notes.push(t("usage.run.cost.partial", usage.costUnknownRuns));
    if (count(usage.unreportedRuns)) notes.push(t("usage.run.unreported", usage.unreportedRuns));
    return notes.join(" ");
  }

  const text = (usage, t) => parts(usage, t).join(" · ");
  const key = usage => usage ? JSON.stringify([usage.inputTokens, usage.cachedInputTokens, usage.cacheWriteInputTokens, usage.outputTokens,
    usage.costUsd, usage.costReported, usage.costUnknownRuns, usage.unreportedRuns, usage.provider]) : "";

  /** One muted usage line with its ? tip (shared help-tip component); undefined when nothing was reported. */
  function line(usage, t, className) {
    const shown = text(usage, t);
    if (!shown) return undefined;
    const node = document.createElement("div");
    node.className = "run-usage" + (className ? " " + className : "");
    const label = document.createElement("span");
    label.className = "run-usage-text";
    label.textContent = shown;
    node.append(label);
    const why = reason(usage, t);
    if (why && root.AgentFactoryComponents?.helpTip) node.append(root.AgentFactoryComponents.helpTip(why, { label: t("usage.run.why") }));
    return node;
  }

  // The chat's record: the host's last `usage.conversation` of this chat's agent and conversation.
  function record(state) {
    const usage = state?.conversationUsage;
    if (!usage || usage.agentId !== state.agentId) return undefined;
    if (typeof state.conversationId === "string" && typeof usage.conversationId === "string" && usage.conversationId !== state.conversationId) return undefined;
    return usage;
  }
  const answer = (state, runId) => runId ? record(state)?.answers?.[runId] : undefined;
  // A helper's loop status is newer than the conversation record while it runs.
  const helper = (state, flow) => flow?.runUsage && (count(flow.runUsage.inputTokens) !== undefined || flow.runUsage.costUsd != null)
    ? flow.runUsage : record(state)?.helpers?.[flow?.workAgentId + "/" + flow?.loopId];
  const total = state => {
    const usage = record(state)?.total;
    return usage && (count(usage.inputTokens) !== undefined || money(usage.costUsd)) ? usage : undefined;
  };

  /** The status bar item: the cost when known, else the tokens; its title is the whole line and the reason. */
  function totalLabel(usage, t) {
    if (!usage) return t("usage.status.none");
    const cost = money(usage.costUsd);
    const tokens = (count(usage.inputTokens) ?? 0) + (count(usage.outputTokens) ?? 0);
    return cost ? t("usage.status.cost", cost) : t("usage.status.tokens", compact(tokens));
  }
  const totalTitle = (usage, t) => usage ? [t("usage.total.line", text(usage, t)), reason(usage, t)].filter(Boolean).join(" · ") : t("usage.status.none");

  root.AgentFactoryRunUsage = { compact, money, parts, reason, text, key, line, answer, helper, total, totalLabel, totalTitle };
})(globalThis);
