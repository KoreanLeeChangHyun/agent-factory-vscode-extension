import { stripMarkdownLinks } from "../../../../common/plain-text";
import type { LogKind, LogTokens } from "../../../../protocol/messages";
import type { RecordKind } from "./log-records";

/** What one stored record means as a step: category, one-line summary, measured duration/tokens and whether it is a low-level record. */
export interface LogStep { kind: LogKind; summary?: string; durationMs?: number; tokens?: LogTokens; raw?: boolean }

const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string | undefined => typeof value === "string" && value.trim() ? value : undefined;
const count = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? value : undefined;
// Older runs quote the wrapped command with double quotes, newer ones with single quotes.
const shellPrefix = /^\S*\/(?:ba|z)?sh -l?c (?:'([\s\S]*)'|"([\s\S]*)")$/;
/** Single line for list display; the full original stays in the row body. */
export function oneLine(value: unknown, size = 200): string | undefined {
  const source = typeof value === "string" ? value : value === undefined || value === null ? "" : JSON.stringify(value);
  const line = source.replace(/\s+/g, " ").trim();
  return line ? (line.length > size ? line.slice(0, size - 1) + "…" : line) : undefined;
}
/**
 * Written text (requests, reasoning, replies, results) is Markdown; a list row shows its first readable line as plain text:
 * no emphasis/code markers, headings, list bullets, links or table rows, and no leading "Title:" label.
 */
export function prose(value: unknown, size = 200): string | undefined {
  if (typeof value !== "string") return oneLine(value, size);
  const lines = value.split("\n").map(line => line.trim());
  const first = lines.find(line => line && !/^(```|~~~|\|?\s*:?-{3,}|<\/?[a-z-]+>|\[[^\]]*\]$)/i.test(line) && !/^\|.*\|$/.test(line)) ?? lines.find(Boolean) ?? "";
  // A reply that is only a table reads as its header cells.
  const row = /^\|.*\|$/.test(first) ? first.split("|").map(cell => cell.trim()).filter(Boolean).join(" · ") : first;
  const plain = stripMarkdownLinks(row
    .replace(/^#{1,6}\s+/, "").replace(/^>\s?/, "").replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/^(?:title|작업\s*제목|제목)\s*[:：]\s*/i, "")
    , true)
    .replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, "$1$2").replace(/`([^`]+)`/g, "$1")
    .replace(/(?<!\s)\s+\|\s.*$/, "");
  return oneLine(plain, size);
}
function tokens(value: unknown): LogTokens | undefined {
  const usage = object(value);
  const result: LogTokens = {
    input: count(usage.inputTokens) ?? count(usage.input_tokens), output: count(usage.outputTokens) ?? count(usage.output_tokens),
    cached: count(usage.cachedInputTokens) ?? count(usage.cached_input_tokens)
  };
  for (const key of Object.keys(result) as (keyof LogTokens)[]) if (result[key] === undefined) delete result[key];
  return Object.keys(result).length ? result : undefined;
}
function join(...parts: unknown[]): string | undefined { return oneLine(parts.filter(part => part !== undefined && part !== null && part !== "").join(" · ")); }

/** Request files wrap the person's words in runtime instructions; show those words first. */
export function requestSummary(body: string): string | undefined {
  const inner = /<agent-factory-request>([\s\S]*?)<\/agent-factory-request>/.exec(body)?.[1] ?? body;
  const lines = inner.split("\n").map(line => line.trim()).filter(Boolean);
  // A runtime notification ("[Engine workflow result — …]" followed by JSON) reads as its label and outcome, not raw JSON.
  const label = /^\[([^\]]+)\]$/.exec(lines[0] ?? "")?.[1];
  // Runtime notifications are not the person's words: name them in the reader's terms.
  if (label && lines.length > 1) return oneLine(/^Engine workflow result/i.test(label) ? "엔진 작업 결과 알림" : label);
  if (label) {
    try {
      const data = object(JSON.parse(lines.slice(1).join("\n")));
      const completion = object(data.completion);
      return oneLine(join(label, text(completion.work) || text(data.status), text(object(data.controlCenter).deliveryKind)));
    } catch { /* not a structured notification */ }
  }
  return prose(lines.find(line => !line.startsWith("[") && !line.startsWith("{")) ?? lines[0] ?? inner);
}
/** A whole run file as a step, by what it records (the plugin names it: `log-records.ts` `RecordKind`). */
export function fileStep(record: RecordKind, body: string, value: unknown): LogStep {
  const item = object(value);
  if (record === "request") return { kind: "request", summary: requestSummary(body) };
  // The result repeats the final reply already shown as the response step.
  if (record === "result") return { kind: "result", summary: prose(body), raw: true };
  if (record === "state") return { kind: "record", summary: join(text(item.status), text(item.role), text(item.provider), text(item.model)), raw: true };
  if (record === "receipt") {
    const changed = Array.isArray(item.changedPaths) ? item.changedPaths.length : undefined;
    return { kind: "result", summary: join(text(item.outcome) || text(item.status), changed !== undefined ? `changed ${changed}` : undefined, text(object(item.tests).status), text(item.error)) };
  }
  if (record === "trace-error") return { kind: "error", summary: oneLine(item.error ?? body) };
  return { kind: "record", summary: join(text(item.stage) || text(item.event)), raw: true };
}

/** Runtime trace: lifecycle milestones stay visible; mirrored provider events are shown from events.jsonl instead. */
export function traceStep(event: string, value: unknown): LogStep {
  const item = object(value), data = object(item.data);
  const status = text(data.status) || text(data.reportedStatus);
  const error = oneLine(data.error);
  if (event === "provider.event") return { kind: "lifecycle", summary: join(text(data.eventType), text(data.itemType), text(data.toolName)), raw: true };
  // One row per step: request/acknowledge pairs, the usage mirror and repeated "completed" bookkeeping are raw records.
  const repeated = ["provider.delivery.requested", "usage.observed", "process.launching", "prompt.transport_written",
    "result.reported", "result.validated", "run.final_state", "run.terminal"].includes(event);
  if (repeated) return { kind: event === "usage.observed" ? "usage" : event.startsWith("result.") || event.startsWith("run.") ? "result" : "lifecycle",
    summary: join(status, text(data.method)), ...(event === "usage.observed" ? { tokens: tokens(data.usage) } : {}), raw: true };
  if (event === "process.exited") return { kind: data.returnCode === 0 ? "lifecycle" : "error", summary: join("exit " + String(data.returnCode ?? "?")), ...(data.returnCode === 0 ? { raw: true } : {}) };
  if (event === "preflight.checked") return { kind: data.passed === false ? "error" : "lifecycle", summary: join(data.passed === true ? "passed" : data.passed === false ? "failed" : undefined, text(object(data.details).backend)), ...(data.passed === false ? {} : { raw: true }) };
  if (event.startsWith("provider.delivery.")) return { kind: "lifecycle", summary: join(text(data.method)), raw: true };
  if (event.startsWith("result.") || event === "run.terminal" || event === "run.final_state") return { kind: error ? "error" : "result", summary: join(status, error) };
  // The step view shows what the performer did; runtime bookkeeping stays in the opened/raw view, except failures and the
  // finished attempt, which carries the run's duration.
  const duration = count(data.durationMs);
  return { kind: error ? "error" : "lifecycle", summary: join(status, error, text(data.method)), ...(duration !== undefined ? { durationMs: duration } : {}),
    ...(!error && event !== "attempt.finished" ? { raw: true } : {}) };
}

/** Provider stream: tool calls, messages and usage are steps; stream fragments and started/completed duplicates are raw. */
export function providerStep(value: unknown, completed: ReadonlySet<string>): LogStep {
  const event = object(value), type = text(event.type) || "";
  const item = object(event.item), itemType = text(item.type) || "";
  if (type === "native.delta" || type === "provider.context") return { kind: type === "native.delta" ? "message" : "usage", summary: oneLine(event.text ?? event.usedTokens), raw: true };
  // Goal snapshots repeat the request objective on every update.
  if (type === "goal.updated") return { kind: "lifecycle", summary: oneLine(object(event.goal).status ?? event.goal), raw: true };
  if (type === "native.commentary") return { kind: "message", summary: prose(event.text), raw: !text(event.text) };
  if (type === "provider.model") return { kind: "lifecycle", summary: join(text(event.provider), text(event.model)) };
  if (type === "provider.rate_limits") return { kind: "usage", summary: join(count(event.fiveHourUsedPercent) !== undefined ? `5h ${event.fiveHourUsedPercent}%` : undefined, count(event.weeklyUsedPercent) !== undefined ? `7d ${event.weeklyUsedPercent}%` : undefined) };
  if (type === "token.usage") {
    const usage = object(event.tokenUsage), last = tokens(object(usage.last)) ?? {};
    const context = count(object(usage.last).totalTokens), window = count(usage.modelContextWindow);
    return { kind: "usage", tokens: { ...last, ...(context !== undefined ? { context } : {}), ...(window !== undefined ? { window } : {}) } };
  }
  // Usage is shown by token.usage; turn.completed is a usage row only in streams that have no token.usage.
  if (type === "turn.completed") return { kind: "usage", tokens: tokens(event.usage), raw: !tokens(event.usage) };
  // Thread/turn identifiers stay in the opened record; the row names the step only.
  if (type !== "item.started" && type !== "item.completed") return { kind: "lifecycle", raw: true };
  const id = text(item.id);
  const raw = type === "item.started" && id !== undefined && completed.has(id);
  const durationMs = count(item.durationMs);
  const failed = ["failed", "error"].includes(String(item.status)) || (typeof item.exit_code === "number" && item.exit_code !== 0);
  const result = (kind: LogKind, summary: unknown, extra: Partial<LogStep> = {}): LogStep => ({ kind: failed ? "error" : kind, summary: oneLine(summary), ...(durationMs !== undefined ? { durationMs } : {}), ...(raw ? { raw } : {}), ...extra });
  // Every tool step reads "Tool · main argument"; the full arguments stay in the opened record.
  const keyArgument = (value: unknown): string | undefined => {
    let args: unknown = value;
    if (typeof value === "string") { try { args = JSON.parse(value); } catch { return value; } }
    const fields = object(args);
    for (const key of ["command", "file_path", "pattern", "query", "url", "notebook_path", "path", "description", "prompt"]) if (text(fields[key])) return text(fields[key]);
    return Object.values(fields).map(text).find(Boolean);
  };
  const home = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.HOME;
  const short = (value: string | undefined) => value && home ? value.split(home + "/").join("~/") : value;
  switch (itemType) {
    case "command_execution": {
      const command = text(item.command) || "";
      return result("tool", join("Bash", short((([, single, double]) => single ?? double)(shellPrefix.exec(command) ?? []) ?? command), typeof item.exit_code === "number" && item.exit_code !== 0 ? "exit " + item.exit_code : undefined));
    }
    case "file_change": return result("file", (Array.isArray(item.changes) ? item.changes : []).map(change => String(object(change).path || "").split("/").pop()).filter(Boolean).join(", "));
    case "web_search": case "webSearch": {
      const action = object(item.action), queries = Array.isArray(action.queries) ? action.queries.filter(query => typeof query === "string") : [];
      return result("tool", join("WebSearch", text(item.query) || text(action.query) || queries[0], queries.length > 1 ? `+${queries.length - 1}` : undefined));
    }
    case "mcp_tool_call": {
      // Native provider tools arrive as server "claude"/"codex"; only real MCP servers keep their server name.
      const server = text(item.server), tool = text(item.tool);
      const name = server && !["claude", "codex", "antigravity"].includes(server) ? `${server}/${tool ?? ""}` : tool;
      return result("tool", join(name, short(keyArgument(item.arguments))));
    }
    case "reasoning": {
      const summary = [item.summary, item.content].flatMap(part => Array.isArray(part) ? part : []).map(part => typeof part === "string" ? part : text(object(part).text)).find(Boolean);
      return result("reasoning", undefined, summary ? { summary: prose(summary) } : { raw: true });
    }
    case "agent_message": {
      const message = text(item.text) || "";
      let summary: unknown = message;
      try { summary = object(JSON.parse(message)).resultText ?? message; } catch { /* plain message text */ }
      return result("message", undefined, { summary: prose(summary) });
    }
    case "userMessage": case "user_message": {
      const content = (Array.isArray(item.content) ? item.content : []).map(part => text(object(part).text)).find(Boolean) || text(item.text) || "";
      // The run request already shows the request; the provider echo of it is a raw record.
      return result("request", requestSummary(content), { raw: true });
    }
    default: return result("tool", join(itemType, text(item.name) || text(item.tool), text(item.status)));
  }
}

/** The provider wire transcript; it remains searchable and visible on request. */
export function wireStep(value: unknown): LogStep {
  const data = object(object(value).data), body = object(data.body);
  return { kind: "wire", summary: join(text(data.direction), text(body.method) || (body.result !== undefined ? "result" : body.error !== undefined ? "error" : undefined), body.id !== undefined ? "#" + String(body.id) : undefined), raw: true };
}
