(function (root) {
  "use strict";
  const fields = ["inputTokens", "cachedInputTokens", "outputTokens", "reasoningOutputTokens"];
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  const unique = runs => [...new Map(runs.map(run => [run.agentId + "/" + run.runId, run])).values()];
  function summary(runs) {
    runs = unique(runs);
    const result = { runs: runs.length, completed: 0, failed: 0, cancelled: 0, checks: 0, checksKnown: 0, passed: 0, verificationKnown: 0, retries: 0, retriesKnown: 0, tokens: {} };
    for (const key of fields) result.tokens[key] = { value: null, observed: 0, complete: 0 };
    for (const run of runs) {
      const value = run.measurement || {};
      if (run.status === "completed") result.completed++;
      if (globalThis.AgentFactoryRunStatus.failure.includes(run.status)) result.failed++;
      if (run.status === "cancelled") result.cancelled++;
      if (typeof value.checksRun === "boolean") { result.checksKnown++; if (value.checksRun) result.checks++; }
      if (["pass", "fail"].includes(value.verification)) { result.verificationKnown++; if (value.verification === "pass") result.passed++; }
      if (valid(value.retries)) { result.retriesKnown++; result.retries += value.retries; }
      for (const key of fields) {
        const metric = result.tokens[key], count = value.tokens?.[key];
        if (valid(count)) { metric.value = (metric.value || 0) + count; metric.observed++; if (value.partial?.[key] === false) metric.complete++; }
      }
    }
    for (const metric of Object.values(result.tokens)) if (metric.value !== null && !Number.isSafeInteger(metric.value)) metric.value = null;
    return result;
  }
  root.AgentFactoryUsageSummary = summary;
  const DAY = 86400000, UNKNOWN = "__unknown__";
  function time(run) {
    const at = Date.parse(run.at);
    return Number.isFinite(at) ? at : null;
  }
  const match = (filter, value) => !filter || (filter === UNKNOWN ? !value : filter === value);
  function bounds(filters, now = Date.now()) {
    const today = Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00Z");
    if (filters.period === "all") return {};
    if (filters.period === "custom") {
      const from = Date.parse(filters.from + "T00:00:00Z"), last = Date.parse(filters.to + "T00:00:00Z");
      if (!Number.isFinite(from) || !Number.isFinite(last) || from > last) return { invalid: true };
      const to = Math.min(last + DAY, now + 1), shift = last + DAY - from;
      return { from, to, previousFrom: from - shift, previousTo: to - shift };
    }
    const days = filters.period === "today" ? 1 : filters.period === "week" ? 7 : 30;
    const from = today - (days - 1) * DAY, to = now + 1;
    return { from, to, previousFrom: from - days * DAY, previousTo: to - days * DAY };
  }
  function select(runs, filters, now = Date.now()) {
    const range = bounds(filters, now), all = unique(runs).filter(run => (Array.isArray(filters.providers)
      ? matchesProviders(filters.providers, run.measurement?.provider) : match(filters.provider, run.measurement?.provider)) && match(filters.model, run.measurement?.model));
    if (range.invalid) return { bounds: range, runs: [], previous: [] };
    if (range.from === undefined) return { bounds: range, runs: all, previous: [] };
    const current = [], previous = [];
    for (const run of all) {
      const at = time(run);
      if (at === null) continue;
      if (at >= range.from && at < range.to) current.push(run);
      if (at >= range.previousFrom && at < range.previousTo) previous.push(run);
    }
    return { bounds: range, runs: current, previous };
  }
  function groups(runs) {
    const groups = new Map();
    for (const run of unique(runs)) {
      const provider = run.measurement?.provider || "", model = run.measurement?.model || "", key = JSON.stringify([provider, model]);
      if (!groups.has(key)) groups.set(key, { provider, model, runs: [] });
      groups.get(key).runs.push(run);
    }
    return [...groups.values()].map(group => ({ ...group, summary: summary(group.runs) }))
      .sort((a, b) => (b.summary.tokens.inputTokens.value || 0) - (a.summary.tokens.inputTokens.value || 0) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  }
  function floor(at, unit) {
    const date = new Date(at);
    if (unit === "month") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    return Math.floor(at / (unit === "hour" ? 3600000 : DAY)) * (unit === "hour" ? 3600000 : DAY);
  }
  function next(at, unit) {
    if (unit !== "month") return at + (unit === "hour" ? 3600000 : DAY);
    const date = new Date(at); return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  }
  // Bucket start -> runs, with the first and last bucket start of the axis.
  function bucketRuns(runs, unit, range) {
    const groups = new Map();
    for (const run of unique(runs)) {
      const at = time(run);
      if (at === null) continue;
      const start = floor(at, unit);
      if (!groups.has(start)) groups.set(start, []);
      groups.get(start).push(run);
    }
    if (!groups.size) return null;
    const starts = [...groups.keys()];
    const from = floor(range.from ?? starts.reduce((a, b) => Math.min(a, b), Infinity), unit), last = floor(range.to === undefined ? starts.reduce((a, b) => Math.max(a, b), -Infinity) : range.to - 1, unit);
    return { groups, from, last };
  }
  const clip = (at, unit, range) => ({ from: Math.max(at, range.from ?? at), to: Math.min(next(at, unit), range.to ?? next(at, unit)) });
  function series(runs, unit, range = {}) {
    const axis = bucketRuns(runs, unit, range);
    if (!axis) return [];
    const { groups, from, last } = axis, result = [];
    for (let at = from; at <= last; at = next(at, unit)) {
      const values = groups.get(at) || [];
      result.push({ ...clip(at, unit, range), at, runs: values, summary: summary(values) });
    }
    return result;
  }
  // The start of the bucket `count` units after the aligned start `at`.
  function advance(at, unit, count) {
    if (unit !== "month") return at + count * (unit === "hour" ? 3600000 : DAY);
    const date = new Date(at); return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1);
  }
  function slotsBetween(from, to, unit) {
    if (unit !== "month") return Math.round((to - from) / (unit === "hour" ? 3600000 : DAY));
    const a = new Date(from), b = new Date(to);
    return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  }
  // The same time axis as series(), but each run of consecutive empty buckets is one
  // gap entry instead of one entry per unit, so a long sparse range costs only its records.
  // Every entry carries its axis position: `index` (first slot) and `slots` (bucket count).
  // Occupied entries equal the series() bucket at the same start; a gap also names its
  // last bucket start (`lastAt`) and covers from its first bucket to the next entry.
  function compactSeries(runs, unit, range = {}) {
    const axis = bucketRuns(runs, unit, range);
    if (!axis) return [];
    const { groups, from, last } = axis, result = [], empty = summary([]);
    let cursor = from, index = 0;
    const gap = until => {
      const slots = slotsBetween(cursor, until, unit);
      if (slots <= 0) return;
      result.push({ from: clip(cursor, unit, range).from, to: Math.min(until, range.to ?? until), at: cursor, lastAt: advance(cursor, unit, slots - 1),
        index, slots, gap: true, runs: [], summary: empty });
      index += slots;
    };
    for (const at of [...groups.keys()].filter(at => at >= from && at <= last).sort((a, b) => a - b)) {
      gap(at);
      const values = groups.get(at);
      result.push({ ...clip(at, unit, range), at, index, slots: 1, runs: values, summary: summary(values) });
      index++; cursor = next(at, unit);
    }
    gap(next(last, unit));
    return result;
  }
  const providerKey = value => ({ openai: "codex", anthropic: "claude", google: "antigravity", gemini: "antigravity" }[value] || value || "unknown");
  const matchesProviders = (selected, value) => selected.some(provider => provider === UNKNOWN ? !value : providerKey(provider) === providerKey(value));
  const providerOrder = value => ({ codex: 0, claude: 1, antigravity: 2 }[providerKey(value)] ?? 3);
  function providerGroups(runs) {
    const groups = new Map();
    for (const run of unique(runs)) {
      const provider = run.measurement?.provider || "";
      if (!groups.has(provider)) groups.set(provider, []);
      groups.get(provider).push(run);
    }
    return [...groups].map(([provider, runs]) => ({ provider, runs, summary: summary(runs) }))
      .sort((a, b) => providerOrder(a.provider) - providerOrder(b.provider) || a.provider.localeCompare(b.provider));
  }
  function accountHistory(accounts, filters, now = Date.now()) {
    const range = bounds({ period: filters.accountPeriod }, now), days = new Map(), providers = [];
    for (const account of new Map(accounts.map(account => [account.provider, account])).values()) {
      if (Array.isArray(filters.accountProviders) ? !matchesProviders(filters.accountProviders, account.provider)
        : filters.accountProvider && filters.accountProvider !== account.provider) continue;
      const points = new Map();
      for (const item of account.history?.daily || []) {
        const at = Date.parse(item.date + "T00:00:00Z");
        if (!valid(item.tokens) || !Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== item.date
          || range.from !== undefined && (at < range.from || at >= range.to)) continue;
        points.set(at, item.tokens);
      }
      let total = points.size ? 0 : null;
      for (const [at, tokens] of points) {
        if (!days.has(at)) days.set(at, new Map());
        days.get(at).set(account.provider, tokens);
        total += tokens;
      }
      providers.push({ provider: account.provider, tokens: valid(total) ? total : null, scope: account.history?.scope || "account",
        partial: account.history?.partial === true, issue: account.history?.issue });
    }
    providers.sort((a, b) => providerOrder(a.provider) - providerOrder(b.provider));
    const points = [...days].sort(([a], [b]) => a - b).map(([at, values]) => {
      const tokens = [...values.values()].reduce((sum, value) => sum + value, 0);
      return { at, tokens: valid(tokens) ? tokens : null, values: [...values].map(([provider, tokens]) => ({ provider, tokens }))
        .sort((a, b) => providerOrder(a.provider) - providerOrder(b.provider)) };
    });
    const sum = points.filter(point => point.tokens !== null).reduce((sum, point) => sum + point.tokens, 0);
    return { providers, points, total: points.length && points.every(point => point.tokens !== null) && valid(sum) ? sum : null };
  }
  function composition(runs) {
    const parts = { uncached: 0, cached: 0, unknownCache: 0, output: 0 };
    let measured = 0;
    for (const run of unique(runs)) {
      const tokens = run.measurement?.tokens || {};
      if (!valid(tokens.inputTokens) || !valid(tokens.outputTokens)) continue;
      measured++; parts.output += tokens.outputTokens;
      if (valid(tokens.cachedInputTokens) && tokens.cachedInputTokens <= tokens.inputTokens) {
        parts.cached += tokens.cachedInputTokens; parts.uncached += tokens.inputTokens - tokens.cachedInputTokens;
      } else parts.unknownCache += tokens.inputTokens;
    }
    const total = Object.values(parts).reduce((sum, value) => sum + value, 0);
    return { parts, total: valid(total) ? total : null, measured };
  }
  const runKey = run => run.agentId + "/" + run.runId;
  const observationIndex = analysis => new Map(analysis.map(value => [runKey(value), value]));
  // Skill and document references of the selected runs; question fields are not read.
  function resourceActivity(selected, analysis, observations = observationIndex(analysis)) {
    const resources = new Map(), trackedRuns = [], referenced = new Map();
    let partial = 0;
    for (const run of unique(selected)) {
      const observation = observations.get(runKey(run));
      if (!["observed", "partial"].includes(observation?.resourceState)) continue;
      trackedRuns.push(run); if (observation.resourceState === "partial") partial++;
      for (const resource of observation.resources || []) {
        if (!["skill", "document"].includes(resource.kind) || !["read", "invoke"].includes(resource.action) || !valid(resource.count) || !resource.count) continue;
        const id = JSON.stringify([resource.kind, resource.name]);
        const group = resources.get(id) || { key: id, name: resource.name, kind: resource.kind, read: 0, invoke: 0, runs: new Map() };
        group[resource.action] += resource.count; group.runs.set(runKey(run), run);
        resources.set(id, group); referenced.set(runKey(run), run);
      }
    }
    return {
      resources: [...resources.values()].map(group => ({ ...group, runs: [...group.runs.values()] }))
        .sort((a, b) => b.runs.length - a.runs.length || b.read + b.invoke - a.read - a.invoke || a.name.localeCompare(b.name)),
      trackedRuns, referenced: [...referenced.values()], partial
    };
  }
  // Attribute a repeated user message to its first recorded run, including across
  // comparison windows. A retry must not become a second question next week.
  // The result lists each message's first run in time order and serves every window.
  function questionAttribution(allRuns, observations) {
    const candidates = [];
    for (const run of unique(allRuns)) {
      if (run.role !== "main" || run.parentRunId) continue;
      const key = runKey(run), observation = observations.get(key);
      if (observation?.questionState === "observed" && observation.question) {
        candidates.push({ question: observation.question, run, key, at: time(run) ?? Infinity });
      }
    }
    candidates.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
    const messages = new Map();
    for (const { question, run, key } of candidates) {
      if (!messages.has(question.id)) messages.set(question.id, { category: question.category, run, key });
    }
    return [...messages.values()];
  }
  // Question counts of the selected runs from a shared attribution; resources are not read.
  function questionActivity(selected, attribution, observations) {
    const byRun = new Map(unique(selected).map(run => [runKey(run), run]));
    let eligible = 0, questionObserved = 0;
    for (const [key, run] of byRun) {
      if (run.role === "main" && !run.parentRunId) {
        eligible++; if (observations.get(key)?.questionState === "observed") questionObserved++;
      }
    }
    const questions = new Map();
    for (const { category, run, key } of attribution) if (byRun.has(key)) {
      const group = questions.get(category) || { key: category, runs: [] };
      group.runs.push(run); questions.set(category, group);
    }
    const questionGroups = [...questions.values()].sort((a, b) => b.runs.length - a.runs.length || a.key.localeCompare(b.key));
    return { eligible, questionObserved, questions: questionGroups, questionCount: questionGroups.reduce((sum, group) => sum + group.runs.length, 0) };
  }
  // Current and previous question counts over one index and one first-run attribution.
  function questionComparison(current, previous, analysis, allRuns) {
    const observations = observationIndex(analysis), attribution = questionAttribution(allRuns, observations);
    return { current: questionActivity(current, attribution, observations), previous: questionActivity(previous, attribution, observations) };
  }
  function activity(selected, analysis, allRuns = selected) {
    const observations = observationIndex(analysis);
    return { ...resourceActivity(selected, analysis, observations), ...questionActivity(selected, questionAttribution(allRuns, observations), observations) };
  }
  root.AgentFactoryUsageData = { fields, valid, unique, summary, time, bounds, select, groups, series, compactSeries, advance, providerKey, matchesProviders, providerGroups, accountHistory, composition, activity, resourceActivity, questionComparison, UNKNOWN };
})(globalThis);
