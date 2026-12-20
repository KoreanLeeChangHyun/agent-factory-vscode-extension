/**
 * Translation of a run's display events into chat run updates, activity details and usage. The live display reads the
 * plugin's normalized `events` snapshot (`screenEventUpdates`, unit E3); helper sessions' activity rows still translate
 * their run's own event lines (`progressUpdates`, until unit E7).
 */
import type { AccountLimits, NativeGoal } from "../../../../common/types/agent-runtime";
import type { ActivityDetails, ContextUsage, RunUpdate } from "../records/types";
import type { ActivityKind } from "../../../../protocol/messages";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { localize } from "../../../../common/localization";
import { open as openFile, readdir, realpath, stat } from "node:fs/promises";
import { parseInterviewQuestion } from "../../../../common/types/business-mode";
import { readPermissionEvent } from "../../../../common/permission-modes";
import { readTodoItems } from "../../../../protocol/features/run-review";
import { readRecord, readRecordOrUndefined } from "../records/records";
import { runBoundedProcess } from "../records/process";
import type { ScreenEvent } from "../../../../common/types/screen-snapshot";
import type { GeneratedImage } from "../../../../common/types/generated-image";

/** Updates of one provider event line of a run's own log (helper sessions' activity rows). Generated images are
 * shown from the `events` snapshot only, so an image item gives none here. */
export async function progressUpdates(line: string, projectRoot: string, ownResultPath: string, withDiff = true): Promise<readonly RunUpdate[]> {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return [];
  }
  const event = readRecordOrUndefined(value);
  if (!event || generationItem(event)) return [];
  return eventUpdates(event, projectRoot, ownResultPath, withDiff);
}

/** Whether a provider event is an image-generation item (provider-owned generation, never user text or a read-image
 * tool); the plugin turns those into `image` events (screen/images.py). */
function generationItem(event: Record<string, unknown>): boolean {
  if (event.type !== "item.started" && event.type !== "item.completed") return false;
  const item = readRecordOrUndefined(event.item);
  if (!item) return false;
  if (["imageGeneration", "image_generation", "image_generation_call"].includes(String(item.type))) return true;
  const tool = [item.server, item.tool].filter(value => typeof value === "string").join("/");
  return item.type === "mcp_tool_call" && /(?:^|[\/_])(?:imagegen|image_gen|generate_image|image_generation)(?:$|[\/_])/.test(tool);
}

/** Activity fields the plugin renames when it normalizes an item (screen/events.py ITEM_FIELDS). */
const ITEM_NAMES: Readonly<Record<string, string>> = { exitCode: "exit_code", output: "aggregatedOutput" };

/**
 * Updates of one normalized display event of a run's `events` snapshot (unit E3). Each event is the fact of the
 * provider event it was normalized from, so it is worded by the same rules as before: the run's working directory and
 * own result path decide which commands and file changes are the run's bookkeeping.
 */
export async function screenEventUpdates(event: ScreenEvent, projectRoot: string, ownResultPath: string): Promise<readonly RunUpdate[]> {
  if (event.type === "image") {
    const image = imageOf(event);
    return image ? [{ kind: "generatedImage", image }] : [];
  }
  const permission = readPermissionEvent(event);
  if (permission) return [{ kind: "permission", event: permission }];
  if (event.type === "plan") {
    // The provider's task list (design-main-chat 29.2); a count-only event of an older plugin shows no list.
    const items = readTodoItems(event.items);
    return items && Number.isSafeInteger(event.completed) && Number.isSafeInteger(event.total)
      ? [{ kind: "todos", items, completed: event.completed as number, total: event.total as number }] : [];
  }
  const provider = providerEvent(event);
  return provider ? eventUpdates(provider, projectRoot, ownResultPath, true) : [];
}

/** A generated image of an `image` event; a malformed one shows as failed. */
export function imageOf(event: ScreenEvent): GeneratedImage | undefined {
  if (typeof event.id !== "string" || !event.id) return undefined;
  if (event.phase === "ready" && typeof event.src === "string" && /^data:image\/(?:png|jpeg|gif|webp);base64,/.test(event.src)
      && typeof event.digest === "string" && /^[a-f0-9]{64}$/.test(event.digest)) return { id: event.id, phase: "ready", src: event.src, digest: event.digest };
  return { id: event.id, phase: event.phase === "generating" ? "generating" : "failed" };
}

export function providerEvent(event: ScreenEvent): Record<string, unknown> | undefined {
  switch (event.type) {
    case "connected": return { type: "thread.started" };
    case "turn": return event.phase === "started" || event.phase === "completed" ? { type: `turn.${event.phase}` } : undefined;
    case "delta": return { type: "native.delta", stream: event.stream, id: event.id, text: event.text };
    case "commentary": return { type: "native.commentary", text: event.text };
    case "goal": return "error" in event ? { type: "goal.error", message: event.error } : { type: "goal.updated", goal: event.goal };
    case "goalContinuing": return { type: "goal.continuing" };
    case "interviewQuestion": return { type: "interview.question", question: event.question };
    case "context": return { type: "provider.context", usedTokens: event.usedTokens, contextWindowTokens: event.contextWindowTokens,
      observedAt: event.observedAt, estimated: event.estimated, source: event.source, session_id: event.sessionId,
      turn_id: event.turnId, providerVersion: event.providerVersion };
    case "activity": {
      const item: Record<string, unknown> = { id: event.id, type: event.itemType };
      for (const [key, value] of Object.entries(event)) {
        if (!["seq", "type", "id", "itemType", "phase"].includes(key)) item[ITEM_NAMES[key] ?? key] = value;
      }
      return { type: event.phase === "started" ? "item.started" : "item.completed", item };
    }
    default: return undefined;
  }
}

async function eventUpdates(event: Record<string, unknown>, projectRoot: string, ownResultPath: string, withDiff: boolean): Promise<readonly RunUpdate[]> {
  if (event.type === "provider.context") {
    return [{ kind: "contextObservation", observation: {
      usedTokens: readTokenCount(event.usedTokens) ?? null,
      contextWindowTokens: readTokenCount(event.contextWindowTokens) ?? null,
      observedAt: typeof event.observedAt === "string" ? event.observedAt : null,
      sessionId: typeof event.session_id === "string" ? event.session_id : null,
      turnId: typeof event.turn_id === "string" ? event.turn_id : null,
      source: typeof event.source === "string" ? event.source : null,
      estimated: event.estimated !== false,
      providerVersion: typeof event.providerVersion === "string" ? event.providerVersion : null
    } }];
  }
  if (event.type === "interview.question") {
    const question = parseInterviewQuestion(event.question);
    return question ? [{ kind: "interviewQuestion", question }] : [];
  }
  if (event.type === "goal.updated") return [{ kind: "goal", goal: readNativeGoal(event.goal) }];
  if (event.type === "goal.error") return [{ kind: "goal", goal: null, error: typeof event.message === "string" ? event.message : localize("ui.goal.status.needs.attention") }];
  if (event.type === "goal.continuing") return [statusUpdate(localize("ui.the.goal.is.active.codex.will.continue.with.the.next.turn"))];
  if (event.type === "native.delta") {
    return (event.stream === "commentary" || event.stream === "final") && typeof event.id === "string"
      && typeof event.text === "string" && event.text
      ? [{ kind: "delta", stream: event.stream, id: event.id, text: event.text }]
      : [];
  }
  if (event.type === "native.commentary") {
    return typeof event.text === "string" && event.text.trim()
      ? [{ kind: "commentary", text: event.text }, statusUpdate(localize("ui.working"))]
      : [];
  }
  if (event.type === "thread.started") return [statusUpdate(localize("ui.main.agent.connected"))];
  if (event.type === "turn.started") return [statusUpdate(localize("ui.main.agent.is.analyzing.the.request"))];
  if (event.type === "turn.completed") {
    return [statusUpdate(localize("ui.finalizing.response"))];
  }
  const item = readRecordOrUndefined(event.item);
  if (!item || (event.type !== "item.started" && event.type !== "item.completed")) return [];
  const completed = event.type === "item.completed";
  const itemId = typeof item.id === "string" && item.id ? item.id : undefined;
  if (item.type === "contextCompaction") {
    const text = localize(completed ? "ui.context.compaction.completed" : "ui.context.compaction.started");
    return compactUpdates(
      itemId ? activityUpdate(itemId, "tool", completed ? "completed" : "started", text, undefined, localize("ui.context.compaction")) : undefined,
      statusUpdate(text)
    );
  }
  // A hook the provider ran (design-main-chat 30.1): its event, whether it let the step go on, and what it printed.
  if (item.type === "hook_run" && itemId) {
    const outcome = ["blocked", "failed", "stopped"].includes(String(item.outcome)) ? String(item.outcome) : "success";
    const name = typeof item.name === "string" && item.name ? " · " + item.name : "";
    const exitCode = typeof item.exitCode === "number" && Number.isInteger(item.exitCode) && item.exitCode !== 0 ? { exitCode: item.exitCode } : {};
    return [activityUpdate(itemId, "tool", outcome === "blocked" || outcome === "failed" ? "failed" : "completed", localize("ui.hook.run." + outcome) + name,
      undefined, "Hook · " + (typeof item.event === "string" && item.event ? item.event : "?"), typeof item.output === "string" ? truncate(item.output, 32768) : undefined,
      { ...durationDetails(item.durationMs), ...exitCode })];
  }
  if (item.type === "command_execution") {
    if (typeof item.command === "string" && (!completed || item.exit_code === 0)) {
      const commands = shellCommandWords(item.command);
      const ownResultRead = commands.length > 0 && commands.every(words =>
        /^(?:.*\/)?(?:cat|head|tail|sed)$/.test(words[0] ?? "") &&
        words.includes(ownResultPath) && words.slice(1).every(word =>
          word === ownResultPath || /^(?:-n|-q|--|-?\d+|\d+(?:,\d+)?p)$/.test(word)));
      if (ownResultRead) return [statusUpdate(localize("ui.finalizing.response"))];
    }
    const detail = summarizeCommand(item.command) ?? localize("ui.no.command.details");
    const title = summarizeReadActivity(item.command);
    const output = typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : item.aggregated_output;
    const exitCode = typeof item.exit_code === "number" && Number.isInteger(item.exit_code) ? item.exit_code : undefined;
    // Claude reports a failed Bash call by status without always knowing its exit code.
    const failed = completed && ((exitCode !== undefined && exitCode !== 0) || item.status === "failed" || item.status === "declined");
    if (title === "Read run request") {
      return [statusUpdate(localize("ui.main.agent.is.analyzing.the.request"))];
    }
    const details: ActivityDetails = {
      ...(title ? {} : commandActionDetails(item.commandActions, projectRoot)),
      ...durationDetails(item.durationMs),
      ...(completed && exitCode ? { exitCode } : {}),
      ...(failed ? errorDetails(item.error) : {})
    };
    return compactUpdates(
      itemId ? activityUpdate(itemId, "command", failed ? "failed" : completed ? "completed" : "started", detail, undefined, title, typeof output === "string" ? truncate(output, 32768) : undefined, details) : undefined,
      statusUpdate(failed ? localize("ui.checking.command.failure") : completed ? localize("ui.analyzing.results") : localize("ui.running.command"))
    );
  }
  if (item.type === "file_change") {
    if (changesOnlyManagedRunFiles(item.changes, projectRoot)) {
      return [statusUpdate(completed ? localize("ui.checking.response.record") : localize("ui.recording.response"))];
    }
    const detail = summarizeChanges(item.changes, projectRoot) ?? localize("ui.no.changed.file.details");
    const diff = completed && withDiff ? await readGitDiff(item.changes, projectRoot) : undefined;
    const failed = completed && (item.status === "failed" || item.status === "declined");
    return compactUpdates(
      itemId ? activityUpdate(itemId, "file", failed ? "failed" : completed ? "completed" : "started", detail, diff, undefined, undefined, failed ? errorDetails(item.error) : undefined) : undefined,
      statusUpdate(completed ? localize("ui.checking.git.changes") : localize("ui.applying.git.changes"))
    );
  }
  if (item.type === "webSearch" || item.type === "web_search") {
    const action = readRecordOrUndefined(item.action);
    const queries = Array.isArray(action?.queries) ? action.queries.filter((query): query is string => typeof query === "string") : [];
    const opensPage = action?.type === "openPage" || action?.type === "open_page" ||
      (action?.type == null && typeof action?.url === "string" && !queries.length && typeof action?.query !== "string" && typeof item.query !== "string");
    const title = localize(opensPage ? "ui.web.page.open" : "ui.web.search");
    const detail = queries.length ? queries.join("\n")
      : typeof action?.query === "string" ? action.query
      : typeof item.query === "string" ? item.query
      : typeof action?.url === "string" ? action.url
      : title;
    const failed = item.status === "failed" || (completed && item.error != null);
    const target = queries.length ? queries.join(" · ") : typeof action?.query === "string" ? action.query
      : typeof item.query === "string" ? item.query : typeof action?.url === "string" ? action.url : undefined;
    const details: ActivityDetails = {
      activityKind: opensPage ? "page" : "web",
      ...(target ? { target: truncate(target, 500) } : {}),
      ...(action?.type === "findInPage" && typeof action.pattern === "string" ? { scope: truncate(action.pattern, 200) } : {}),
      ...(failed ? errorDetails(item.error) : {})
    };
    return compactUpdates(
      itemId ? activityUpdate(itemId, "tool", failed ? "failed" : completed ? "completed" : "started", truncate(detail, 32768), undefined, title, undefined, details) : undefined,
      statusUpdate(failed ? localize(opensPage ? "ui.web.page.open.failed" : "ui.web.search.failed") : completed ? localize("ui.analyzing.results") : localize(opensPage ? "ui.web.page.opening" : "ui.searching.the.web"))
    );
  }
  if (item.type === "mcp_tool_call") {
    const detail = [item.server, item.tool].filter((value) => typeof value === "string").join("/") || localize("ui.no.tool.details");
    const failed = completed && ((item.error !== null && item.error !== undefined) || item.status === "failed");
    const output = completed ? toolResultText(item.result) : undefined;
    const details: ActivityDetails = {
      ...toolActivityDetails(item.tool, item.arguments, projectRoot),
      ...durationDetails(item.durationMs),
      ...(failed ? errorDetails(item.error) : {})
    };
    return compactUpdates(
      itemId ? activityUpdate(itemId, "tool", failed ? "failed" : completed ? "completed" : "started", detail, undefined, undefined, output ? truncate(output, 32768) : undefined, details) : undefined,
      statusUpdate(failed ? localize("ui.checking.connected.tool.failure") : completed ? localize("ui.analyzing.results") : localize("ui.running.connected.tool"))
    );
  }
  if (item.type === "reasoning") {
    // Only the provider's user-facing summary is shown; raw reasoning content stays private.
    const summary = Array.isArray(item.summary)
      ? item.summary.filter((part): part is string => typeof part === "string" && part.trim() !== "").join("\n\n").trim() : "";
    return compactUpdates(
      itemId ? activityUpdate(itemId, "tool", completed ? "completed" : "started", localize("ui.reasoning"), undefined, undefined, undefined,
        { activityKind: "think", ...(summary ? { summary: truncate(summary, 16384) } : {}) }) : undefined,
      statusUpdate(localize("ui.reasoning"))
    );
  }
  if (item.type === "agent_message") return [statusUpdate(localize("ui.finalizing.response"))];
  return [];
}

export function readNativeGoal(value: unknown): NativeGoal | null {
  if (value === null || value === undefined) return null;
  const goal = readRecord(value, "native goal");
  if (typeof goal.threadId !== "string" || typeof goal.objective !== "string" ||
      !["active", "paused", "blocked", "usageLimited", "budgetLimited", "complete"].includes(String(goal.status)) ||
      readTokenCount(goal.tokensUsed) === undefined || readTokenCount(goal.timeUsedSeconds) === undefined) {
    throw new Error(localize("ui.invalid.native.goal.state"));
  }
  return { threadId: goal.threadId, objective: goal.objective, status: goal.status as NativeGoal["status"],
    tokensUsed: Number(goal.tokensUsed), timeUsedSeconds: Number(goal.timeUsedSeconds),
    ...(goal.tokenBudget === null || readTokenCount(goal.tokenBudget) !== undefined ? { tokenBudget: goal.tokenBudget as number | null } : {}) };
}

export function statusUpdate(text: string): RunUpdate {
  return { kind: "status", text };
}

export function readTokenCount(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined;
}

export async function findSessionRollout(sessionsRoot: string, sessionId: string): Promise<string | undefined> {
  const stack: Array<{ readonly path: string; readonly depth: number }> = [{ path: sessionsRoot, depth: 0 }];
  let visited = 0;
  while (stack.length > 0 && visited < 5_000) {
    const current = stack.pop();
    if (!current) break;
    let entries;
    try {
      entries = await readdir(current.path, { withFileTypes: true });
    } catch {
      continue;
    }
    visited += entries.length;
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(`-${sessionId}.jsonl`)) return join(current.path, entry.name);
      if (entry.isDirectory() && current.depth < 3) {
        stack.push({ path: join(current.path, entry.name), depth: current.depth + 1 });
      }
    }
  }
  return undefined;
}

export async function readLatestTokenCount(
  rolloutPath: string
): Promise<ContextUsage | undefined> {
  const handle = await openFile(rolloutPath, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile()) return undefined;
    // The latest token_count is normally in the last few KB. Read a growing tail up to the same 2 MiB window
    // instead of decoding the whole window on every poll; the widest pass is identical to a single full read.
    const limit = Math.min(info.size, 2 * 1024 * 1024);
    for (let length = Math.min(limit, 64 * 1024); ; length = Math.min(limit, length * 4)) {
      const bytes = Buffer.alloc(length);
      await handle.read(bytes, 0, length, info.size - length);
      const lines = bytes.toString("utf8").split("\n");
      // A narrower tail can start inside a line; only the widest pass keeps that fragment, as before.
      if (length < limit) lines.shift();
      const usage = latestTokenCount(lines);
      if (usage || length >= limit) return usage;
    }
  } finally {
    await handle.close();
  }
}

function latestTokenCount(lines: readonly string[]): ContextUsage | undefined {
  for (const line of [...lines].reverse()) {
    let record: Record<string, unknown> | undefined;
    try {
      record = readRecordOrUndefined(JSON.parse(line));
    } catch {
      continue;
    }
    const payload = readRecordOrUndefined(record?.payload);
    const infoRecord = readRecordOrUndefined(payload?.info);
    const lastUsage = readRecordOrUndefined(infoRecord?.last_token_usage);
    const usedTokens = readTokenCount(lastUsage?.input_tokens);
    const contextWindowTokens = readTokenCount(infoRecord?.model_context_window);
    if (payload?.type === "token_count" && usedTokens !== undefined && contextWindowTokens !== undefined) {
      const weekly = readRateLimitWindow(payload.rate_limits, 7 * 24 * 60);
      const fiveHour = readRateLimitWindow(payload.rate_limits, 5 * 60);
      return {
        usedTokens,
        contextWindowTokens,
        ...usageWindow("weekly", weekly?.usedPercent, weekly?.resetsAt),
        ...usageWindow("fiveHour", fiveHour?.usedPercent, fiveHour?.resetsAt)
      };
    }
  }
  return undefined;
}

export function readRateLimitWindow(
  value: unknown,
  windowMinutes: number
): { readonly usedPercent: number; readonly resetsAt?: number } | undefined {
  const rateLimits = readRecordOrUndefined(value);
  for (const key of ["primary", "secondary"] as const) {
    const window = readRecordOrUndefined(rateLimits?.[key]);
    if (window?.window_minutes !== windowMinutes) continue;
    const usedPercent = readUsedPercent(window.used_percent);
    if (usedPercent !== undefined) return { usedPercent, resetsAt: readResetsAt(window.resets_at) };
  }
  return undefined;
}

export function usageWindow(
  name: "weekly" | "fiveHour",
  usedPercent: number | undefined,
  resetsAt: number | undefined
): Partial<ContextUsage> {
  return {
    ...(usedPercent !== undefined ? { [`${name}UsedPercent`]: usedPercent } : {}),
    ...(resetsAt !== undefined ? { [`${name}ResetsAt`]: resetsAt } : {})
  };
}

export function accountLimits(provider: string, usage: Partial<ContextUsage>): AccountLimits | undefined {
  const limits = {
    provider,
    ...usageWindow("weekly", usage.weeklyUsedPercent, usage.weeklyResetsAt),
    ...usageWindow("fiveHour", usage.fiveHourUsedPercent, usage.fiveHourResetsAt)
  };
  return Object.keys(limits).length > 1 ? limits : undefined;
}

export function readResetsAt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

export function readUsedPercent(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : undefined;
}

export function activityUpdate(
  id: string,
  category: "command" | "file" | "tool",
  phase: "started" | "completed" | "failed",
  text: string,
  diff?: string,
  title?: string,
  output?: string,
  details?: ActivityDetails
): RunUpdate {
  return {
    kind: "activity",
    id,
    category,
    phase,
    text,
    ...(title ? { title } : {}),
    ...(diff ? { diff } : {}),
    ...(output !== undefined ? { output } : {}),
    ...details
  };
}

// Provider tool names whose action is a read, search or listing; other tools stay generic.
export const TOOL_ACTIVITY_KINDS: Readonly<Record<string, ActivityKind>> = {
  Read: "read", view_file: "read",
  Grep: "search", grep_search: "search",
  Glob: "list", LS: "list", list_dir: "list", find_by_name: "list"
};
// The agy names are those agy 1.2.16 stream-json reports; it omits line windows and include filters.
export const TOOL_ARGUMENT_NAMES: Readonly<Record<string, string>> = {
  file_path: "file_path", absolutepath: "file_path", notebook_path: "file_path",
  path: "path", directorypath: "path", searchpath: "path", searchdirectory: "path",
  pattern: "pattern", query: "query", glob: "glob", url: "url",
  offset: "offset", limit: "limit"
};

/** Bounded copy of the arguments naming a tool's target, keyed by normalized name. */
export function summarizeToolArguments(value: unknown): Readonly<Record<string, string | number>> {
  const record = readRecordOrUndefined(value);
  const summary: Record<string, string | number> = {};
  if (!record) return summary;
  for (const [key, argument] of Object.entries(record)) {
    const name = TOOL_ARGUMENT_NAMES[key.toLowerCase()];
    if (!name || name in summary) continue;
    if (name === "offset" || name === "limit") {
      if (typeof argument === "number" && Number.isInteger(argument) && argument >= 0) summary[name] = argument;
    } else if (typeof argument === "string" && argument.trim()) {
      summary[name] = truncate(argument, 200);
    }
  }
  return summary;
}

/** What a provider tool call acted on; nothing is invented when its arguments do not say. */
export function toolActivityDetails(tool: unknown, value: unknown, projectRoot: string): ActivityDetails {
  const name = typeof tool === "string" ? tool : "";
  const kind = Object.hasOwn(TOOL_ACTIVITY_KINDS, name) ? TOOL_ACTIVITY_KINDS[name] : undefined;
  const args = summarizeToolArguments(value);
  const text = (key: string): string | undefined => typeof args[key] === "string" ? args[key] as string : undefined;
  const count = (key: string): number | undefined => typeof args[key] === "number" ? args[key] as number : undefined;
  const path = (key: string): string | undefined => { const raw = text(key); return raw ? projectPath(raw, projectRoot) : undefined; };
  if (kind === "read") {
    const target = path("file_path") ?? path("path");
    const offset = count("offset"), limit = count("limit");
    const start = offset ?? (limit !== undefined ? 1 : undefined);
    const end = (limit !== undefined && limit > 0 && start !== undefined ? start + limit - 1 : undefined);
    return { activityKind: kind, ...(target ? { target } : {}), ...(start !== undefined && start > 0 ? { lineStart: start } : {}),
      ...(end !== undefined && start !== undefined && end >= start ? { lineEnd: end } : {}) };
  }
  if (kind === "search") {
    const target = text("pattern") ?? text("query");
    const scope = [path("path"), text("glob")].filter(Boolean).join(" · ");
    return { activityKind: kind, ...(target ? { target } : {}), ...(scope ? { scope } : {}) };
  }
  if (kind === "list") {
    const pattern = text("pattern") ?? text("glob");
    const directory = path("path");
    const target = pattern ?? directory;
    return { activityKind: kind, ...(target ? { target } : {}), ...(pattern && directory ? { scope: directory } : {}) };
  }
  // A generic tool shows one key argument: a known target field, else its first short text argument.
  const key = path("file_path") ?? path("path") ?? text("query") ?? text("url") ?? text("pattern") ?? text("glob") ??
    Object.values(readRecordOrUndefined(value) ?? {}).find((argument): argument is string => typeof argument === "string" && argument.trim() !== "" && argument.length <= 200);
  return key ? { activityKind: "tool", scope: truncate(key, 200) } : {};
}

/** Codex's parsed command actions when they name one read, search or listing. */
export function commandActionDetails(value: unknown, projectRoot: string): ActivityDetails {
  if (!Array.isArray(value) || value.length === 0) return {};
  const actions = value.map(readRecordOrUndefined);
  if (actions.some((action) => !action)) return {};
  const records = actions as Record<string, unknown>[];
  const type = records[0]!.type;
  if (!records.every((action) => action.type === type)) return {};
  const paths = (key: string) => records.map((action) => typeof action[key] === "string" && action[key] ? projectPath(action[key] as string, projectRoot) : undefined);
  if (type === "read") {
    const targets = paths("path");
    return targets.every(Boolean) ? { activityKind: "read", target: truncate([...new Set(targets)].join(", "), 500) } : {};
  }
  if (type === "search" && records.length === 1) {
    const query = typeof records[0]!.query === "string" && records[0]!.query ? truncate(records[0]!.query as string, 200) : undefined;
    const scope = paths("path")[0];
    return { activityKind: "search", ...(query ? { target: query } : {}), ...(scope ? { scope } : {}) };
  }
  if (type === "listFiles" && records.length === 1) {
    const target = paths("path")[0];
    return { activityKind: "list", ...(target ? { target } : {}) };
  }
  return {};
}

export function projectPath(path: string, projectRoot: string): string {
  if (!isAbsolute(path)) return truncate(path, 500);
  const inside = relative(projectRoot, path);
  return truncate(inside && !inside.startsWith("..") && !isAbsolute(inside) ? inside.split(sep).join("/") : path, 500);
}

export function durationDetails(value: unknown): ActivityDetails {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? { durationMs: Math.round(value) } : {};
}

export function errorDetails(value: unknown): ActivityDetails {
  const message = typeof value === "string" ? value : typeof readRecordOrUndefined(value)?.message === "string" ? readRecordOrUndefined(value)!.message as string : "";
  return message.trim() ? { error: truncate(message.trim(), 2000) } : {};
}

/** Plain text of a tool result: a string, or the text parts of an MCP content list. */
export function toolResultText(value: unknown): string | undefined {
  if (typeof value === "string") return value || undefined;
  const content = readRecordOrUndefined(value)?.content;
  if (!Array.isArray(content)) return undefined;
  const text = content.flatMap((part) => {
    const record = readRecordOrUndefined(part);
    return record?.type === "text" && typeof record.text === "string" ? [record.text] : [];
  }).join("\n");
  return text || undefined;
}

export function compactUpdates(...updates: readonly (RunUpdate | undefined)[]): readonly RunUpdate[] {
  return updates.filter((update): update is RunUpdate => Boolean(update));
}

export function summarizeCommand(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const shellPrefix = /^(?:\/[^\s]+\/)?(?:zsh|bash|sh)\s+-lc\s+/;
  let summary = value.replace(/^\/usr\/bin\/env\s+/, "").replace(shellPrefix, "").trim();
  if ((summary.startsWith("\"") && summary.endsWith("\"")) || (summary.startsWith("'") && summary.endsWith("'"))) {
    summary = summary.slice(1, -1);
  }
  return summary.trim() || undefined;
}

export function summarizeReadActivity(value: unknown): string | undefined {
  if (typeof value !== "string" || !/\b(?:cat|head|tail|sed|awk)\b/.test(value)) return undefined;
  const skills = new Set<string>();
  const cached = /plugins\/cache\/[^/\s'\"]+\/([^/\s'\"]+)\/[^/\s'\"]+\/skills\/([^/\s'\"]+)\/SKILL\.md/g;
  for (const match of value.matchAll(cached)) {
    const plugin = match[1];
    const skill = match[2];
    if (plugin && skill) skills.add(`${plugin}:${skill}`);
  }
  const system = /skills\/\.system\/([^/\s'\"]+)\/SKILL\.md/g;
  for (const match of value.matchAll(system)) {
    const skill = match[1];
    if (skill) skills.add(skill);
  }
  const generic = /skills\/([^/.\s'\"]+)\/SKILL\.md/g;
  for (const match of value.matchAll(generic)) {
    const name = match[1];
    if (name && ![...skills].some((skill) => skill === name || skill.endsWith(`:${name}`))) {
      skills.add(name);
    }
  }
  if (skills.size > 0) return `Read Skill · ${[...skills].join(", ")}`;
  const runDocument = value.match(/(?:\.agent-factory\/agent|projects\/project-[a-f0-9]{32}\/agents)\/[^/\s'\"]+\/runs\/[^/\s'\"]+\/(request|result)\.md\b/);
  if (runDocument?.[1] === "request") return "Read run request";
  if (runDocument?.[1] === "result") return "Read run result";
  return undefined;
}

export function summarizeChanges(value: unknown, projectRoot: string): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const paths = value.flatMap((change) => {
    const record = readRecordOrUndefined(change);
    if (!record || typeof record.path !== "string") return [];
    const path = relative(projectRoot, record.path);
    return [path && !path.startsWith("..") ? path : record.path];
  });
  if (paths.length === 0) return undefined;
  const visible = paths.slice(0, 2).join(", ");
  return truncate(paths.length > 2 ? `${visible} and ${paths.length - 2} more` : visible, 140);
}

export function changesOnlyManagedRunFiles(value: unknown, projectRoot: string): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every((change) => {
    const record = readRecordOrUndefined(change);
    if (!record || typeof record.path !== "string") return false;
    const path = relative(projectRoot, record.path).split(sep).join("/");
    return (path.startsWith(".agent-factory/agent/") || /(?:^|\/)projects\/project-[a-f0-9]{32}\/agents\//.test(path)) && path.includes("/runs/");
  });
}

export async function readGitDiff(value: unknown, projectRoot: string): Promise<string | undefined> {
  const paths = safeProjectChangePaths(value, projectRoot);
  if (paths.length === 0) return undefined;
  try {
    const parts: string[] = [];
    for (const repository of await pathsByRepository(paths, projectRoot)) parts.push(...await repositoryDiff(repository));
    const diff = parts.join("\n").slice(0, 256 * 1024);
    return diff || undefined;
  } catch {
    return undefined;
  }
}

/** Changed paths of one Git repository: `cwd` runs Git there, `paths` are relative to it and `prefix` puts the project's
 * path of that repository before each path in the diff headers. */
interface RepositoryPaths { readonly cwd: string; readonly prefix: string; readonly paths: string[] }

/**
 * The changed paths grouped by the Git repository that holds them. A file in a submodule or another repository inside
 * the project is diffed in that repository: the outer one records only the submodule's commit and shows none of its lines
 * (observed 2026-12-08: no +/− on any edit row of extension/ or docs/ files). Its headers keep the project's path
 * (`a/extension/src/a.ts`), as a file of the outer repository has.
 */
async function pathsByRepository(paths: readonly string[], projectRoot: string): Promise<RepositoryPaths[]> {
  const root = await realpath(resolve(projectRoot));
  const outer = await gitTopLevel(root);
  const tops = new Map<string, string | undefined>([[root, outer]]);
  const groups = new Map<string, RepositoryPaths>();
  for (const path of paths) {
    const target = resolve(root, path);
    const directory = await existingDirectory(dirname(target), root);
    if (!tops.has(directory)) tops.set(directory, await gitTopLevel(directory));
    const top = tops.get(directory);
    const nested = top && top !== outer && top.startsWith(`${root}${sep}`) ? top : undefined;
    const key = nested ?? "";
    const group = groups.get(key) ?? { cwd: nested ?? root, prefix: nested ? `${relative(outer ?? root, nested).split(sep).join("/")}/` : "", paths: [] };
    group.paths.push(nested ? relative(nested, target) : path);
    groups.set(key, group);
  }
  return [...groups.values()];
}

async function gitTopLevel(directory: string): Promise<string | undefined> {
  const output = await runBoundedProcess("git", ["-C", directory, "rev-parse", "--show-toplevel"], 5_000, 16 * 1024);
  return output.exitCode === 0 && output.stdout.trim() ? await realpath(output.stdout.trim()) : undefined;
}

/** The nearest directory at or above `directory` that exists (a deleted file's folder may be gone), not above `root`. */
async function existingDirectory(directory: string, root: string): Promise<string> {
  for (let current = directory; current.startsWith(`${root}${sep}`); current = dirname(current)) {
    if (await stat(current).then(entry => entry.isDirectory(), () => false)) return current;
  }
  return root;
}

async function repositoryDiff({ cwd, prefix, paths }: RepositoryPaths): Promise<string[]> {
  const prefixes = prefix ? [`--src-prefix=a/${prefix}`, `--dst-prefix=b/${prefix}`] : [];
  let output = await runBoundedProcess(
    "git",
    ["-C", cwd, "diff", "--no-ext-diff", "--no-color", "--unified=3", ...prefixes, "HEAD", "--", ...paths],
    5_000,
    256 * 1024
  );
  if (output.exitCode !== 0) {
    output = await runBoundedProcess(
      "git",
      ["-C", cwd, "diff", "--no-ext-diff", "--no-color", "--unified=3", ...prefixes, "--", ...paths],
      5_000,
      256 * 1024
    );
  }
  const parts = [output.exitCode === 0 ? output.stdout.trimEnd() : ""].filter(Boolean);
  const untracked = await runBoundedProcess(
    "git",
    ["-C", cwd, "ls-files", "--others", "--exclude-standard", "--", ...paths],
    5_000,
    64 * 1024
  );
  if (untracked.exitCode === 0) {
    for (const path of untracked.stdout.split("\n").filter(Boolean).slice(0, 20)) {
      const addition = await runBoundedProcess(
        "git",
        ["-C", cwd, "diff", "--no-index", "--no-color", "--unified=3", ...prefixes, "--", "/dev/null", path],
        5_000,
        64 * 1024
      );
      if ((addition.exitCode === 0 || addition.exitCode === 1) && addition.stdout) {
        parts.push(addition.stdout.trimEnd());
      }
    }
  }
  return parts;
}

export function safeProjectChangePaths(value: unknown, projectRoot: string): string[] {
  if (!Array.isArray(value) || value.length > 100) return [];
  const root = resolve(projectRoot);
  const paths: string[] = [];
  for (const change of value) {
    const record = readRecordOrUndefined(change);
    if (!record || typeof record.path !== "string") return [];
    const target = resolve(root, record.path);
    if (!target.startsWith(`${root}${sep}`)) return [];
    const path = relative(root, target);
    if (!path || path.startsWith("..") || paths.includes(path)) continue;
    paths.push(path);
  }
  return paths;
}

export function truncate(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

// The run reading its own result file is shown as finalizing, not as a command (display only; children are never found
// from commands, unit E7).
// Read shell words without evaluating them. Quoted message text is one argument,
// while shell -c payloads and unquoted command substitutions contain commands.
function shellCommandWords(command: string, depth = 0): readonly (readonly string[])[] {
  if (depth > 4) return [];
  const commands: string[][] = [];
  let words: string[] = [];
  let word = "";
  let started = false;
  let quote = "";
  const finishWord = (): void => {
    if (started) words.push(word);
    word = "";
    started = false;
  };
  const finishCommand = (): void => {
    finishWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!;
    if (char === "\\" && quote !== "'" && index + 1 < command.length) {
      const next = command[index + 1]!;
      if (!quote || /[\\"$`\n]/.test(next)) {
        if (next !== "\n") { word += next; started = true; }
        index++;
        continue;
      }
    }
    if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === "'" || char === '\"') {
      quote = char;
      started = true;
    } else if (/[;|&()\n]/.test(char)) {
      finishCommand();
    } else if (/\s/.test(char)) {
      finishWord();
    } else if (char === "#" && !started) {
      while (index + 1 < command.length && command[index + 1] !== "\n") index++;
    } else {
      word += char;
      started = true;
    }
  }
  if (!quote) finishCommand();
  return commands.flatMap((arguments_) => {
    if (/^(?:do|then|else)$/.test(arguments_[0] ?? "")) arguments_ = arguments_.slice(1);
    if (/(?:^|\/)(?:ba|z|da)?sh$/.test(arguments_[0] ?? "") && /^-[a-z]+$/.test(arguments_[1] ?? "") && arguments_[1]!.includes("c")) {
      return shellCommandWords(arguments_[2] ?? "", depth + 1);
    }
    return [arguments_];
  });
}
