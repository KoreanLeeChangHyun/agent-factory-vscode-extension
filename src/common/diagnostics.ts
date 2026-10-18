/**
 * Structured diagnostics shared by every layer. Technology-neutral: the VS Code sink lives in
 * infrastructure. Events carry identifiers, counts, durations and error text so an AI (or a
 * person) can reconstruct what the extension did without reading chat content: message text,
 * attachments and credentials are never logged.
 */
export type DiagnosticLevel = "debug" | "info" | "warn" | "error";

export interface DiagnosticEvent {
  /** ISO timestamp of when the event was recorded. */
  readonly at: string;
  readonly level: DiagnosticLevel;
  /** Component that emitted the event, e.g. "host.chat", "controller", "runtime", "webview". */
  readonly scope: string;
  /** Dotted event name, e.g. "message.received", "run.accepted", "queue.changed". */
  readonly event: string;
  /** Structured fields; strings are truncated and secret-like keys are redacted by the sink. */
  readonly data?: Readonly<Record<string, unknown>>;
}

export interface Diagnostics {
  log(level: DiagnosticLevel, event: string, data?: Readonly<Record<string, unknown>>): void;
  debug(event: string, data?: Readonly<Record<string, unknown>>): void;
  info(event: string, data?: Readonly<Record<string, unknown>>): void;
  warn(event: string, data?: Readonly<Record<string, unknown>>): void;
  error(event: string, data?: Readonly<Record<string, unknown>>): void;
  /** The same sink under a nested scope ("host.chat" → "host.chat.attachments"). */
  child(scope: string): Diagnostics;
}

export type DiagnosticSink = (event: DiagnosticEvent) => void;

const MAX_STRING = 2_000;
const MAX_DEPTH = 4;
const REDACTED_KEY = /token|secret|password|authorization|cookie|api[-_]?key|credential/i;
/** Fields that would carry Human or model content; dropped so the log stays safe to share. */
const CONTENT_KEY = /^(text|message|prompt|request|draft|attachments|images|data|base64)$/i;

/** Makes a value safe to persist: bounded, JSON-serializable, with content and secrets removed. */
export function sanitizeDiagnosticValue(value: unknown, depth = 0, key = ""): unknown {
  if (key && REDACTED_KEY.test(key)) return "[redacted]";
  if (key && CONTENT_KEY.test(key)) return typeof value === "string" ? `[content ${value.length} chars]` : Array.isArray(value) ? `[content ${value.length} items]` : "[content]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…(${value.length})` : value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) {
    return { name: value.name, message: sanitizeDiagnosticValue(value.message), code: (value as { code?: unknown }).code,
      stack: typeof value.stack === "string" ? value.stack.split("\n").slice(0, 8).join("\n") : undefined };
  }
  if (depth >= MAX_DEPTH) return Array.isArray(value) ? `[array ${value.length}]` : "[object]";
  if (Array.isArray(value)) return value.slice(0, 50).map(item => sanitizeDiagnosticValue(item, depth + 1));
  if (value instanceof Map) return sanitizeDiagnosticValue(Object.fromEntries(value), depth, key);
  if (value instanceof Set) return sanitizeDiagnosticValue([...value], depth, key);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(value as Record<string, unknown>).slice(0, 60)) {
      if (item === undefined || typeof item === "function") continue;
      out[name] = sanitizeDiagnosticValue(item, depth + 1, name);
    }
    return out;
  }
  return String(value);
}

/** Short, safe description of an error for a log field. */
export function describeError(error: unknown): Readonly<Record<string, unknown>> {
  if (error instanceof Error) return sanitizeDiagnosticValue(error) as Record<string, unknown>;
  return { message: sanitizeDiagnosticValue(typeof error === "string" ? error : JSON.stringify(error) ?? String(error)) };
}

const listeners = new Set<DiagnosticSink>();

/** Also delivers every recorded event to a development listener (the chat test bridge); returns the removal. */
export function addDiagnosticsListener(listener: DiagnosticSink): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function createDiagnostics(sink: DiagnosticSink, scope = "extension", now: () => Date = () => new Date()): Diagnostics {
  const log = (level: DiagnosticLevel, event: string, data?: Readonly<Record<string, unknown>>): void => {
    try {
      const value: DiagnosticEvent = { at: now().toISOString(), level, scope, event, ...(data ? { data: sanitizeDiagnosticValue(data) as Record<string, unknown> } : {}) };
      sink(value);
      for (const listener of listeners) listener(value);
    } catch {
      // Diagnostics must never break the feature that reports them.
    }
  };
  return {
    log,
    debug: (event, data) => log("debug", event, data),
    info: (event, data) => log("info", event, data),
    warn: (event, data) => log("warn", event, data),
    error: (event, data) => log("error", event, data),
    child: (name) => createDiagnostics(sink, `${scope}.${name}`, now)
  };
}

export const nullDiagnostics: Diagnostics = createDiagnostics(() => undefined);

let current: Diagnostics = nullDiagnostics;

/** Installs the process-wide sink; modules without an injected logger use {@link diagnostics}. */
export function setDiagnostics(value: Diagnostics): void {
  current = value;
}

/** The process-wide diagnostics under a module scope; resolves the sink at call time, not at import time. */
export function diagnostics(scope: string): Diagnostics {
  return {
    log: (level, event, data) => current.child(scope).log(level, event, data),
    debug: (event, data) => current.child(scope).debug(event, data),
    info: (event, data) => current.child(scope).info(event, data),
    warn: (event, data) => current.child(scope).warn(event, data),
    error: (event, data) => current.child(scope).error(event, data),
    child: (name) => diagnostics(`${scope}.${name}`)
  };
}

/** Measures one operation; the returned function records its duration and outcome. */
export function startTimer(): () => number {
  const started = Date.now();
  return () => Date.now() - started;
}
