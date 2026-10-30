import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AccountQuotaWindow, ProviderAccountUsage } from "../../../protocol/messages";
import { diagnostics, startTimer, type Diagnostics } from "../../../common/diagnostics";
import { codexExecutable, claudeExecutable, antigravityExecutable, runtimeEnvironment } from "./process-environment";
import { readAntigravityQuotaWindows } from "./antigravity-usage";
import { cliInvocation, runAuthProbe } from "./provider-authentication";
import { readLocalTokenHistory } from "./provider-token-history";

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const percent = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
const reset = (value: unknown): number | undefined => typeof value === "number" && value > 0 && Number.isFinite(new Date(value * 1000).getTime()) ? value : undefined;
const label = (value: unknown): string | undefined => typeof value === "string" && value.length > 0 && value.length <= 256 ? value : undefined;
type Provider = ProviderAccountUsage["provider"];
type Issue = NonNullable<ProviderAccountUsage["issue"]>;
const sources = { codex: "codex-app-server", claude: "claude-oauth", antigravity: "agy" } as const;
const SNAPSHOT_KEY = "agentFactory.accountUsage.snapshot.v1";
interface SnapshotStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}
export interface AccountUsageReader {
  (force?: boolean): Promise<readonly ProviderAccountUsage[]>;
  snapshot?(): Promise<readonly ProviderAccountUsage[]>;
  setSnapshotStore?(store: SnapshotStore): void;
}

/** Persist only validated quota observations. Credentials, raw responses and token histories are excluded. */
function quotaSnapshot(provider: Provider, value: unknown): ProviderAccountUsage | undefined {
  const raw = record(value);
  if (raw.provider !== provider || raw.status !== "ok" || typeof raw.checkedAt !== "string" || !Number.isFinite(Date.parse(raw.checkedAt)) || !Array.isArray(raw.windows) || !raw.windows.length) return undefined;
  const windows: AccountQuotaWindow[] = [];
  for (const value of raw.windows) {
    const window = record(value), id = label(window.id), name = label(window.label);
    if (!id || !name || !percent(window.usedPercent) || window.durationMinutes !== undefined && (!count(window.durationMinutes) || window.durationMinutes === 0)
      || window.resetsAt !== undefined && reset(window.resetsAt) === undefined) return undefined;
    windows.push({ id, label: name, usedPercent: window.usedPercent,
      ...(window.durationMinutes === undefined ? {} : { durationMinutes: Number(window.durationMinutes) }),
      ...(window.resetsAt === undefined ? {} : { resetsAt: Number(window.resetsAt) }) });
  }
  return { provider, source: sources[provider], status: "ok", checkedAt: raw.checkedAt, succeededAt: raw.checkedAt, windows,
    ...(label(raw.plan) ? { plan: label(raw.plan) } : {}) };
}
/** `stage` and `httpStatus` say where a read failed; they are logged, never shown, and carry no response content. */
class UsageFailure extends Error {
  constructor(readonly issue: Issue, readonly stage?: string, readonly httpStatus?: number, readonly retryAfterSeconds?: number) { super(issue); }
}
function snapshot(provider: Provider, data: Partial<ProviderAccountUsage> = {}): ProviderAccountUsage {
  return { provider, source: sources[provider], status: "ok", checkedAt: new Date().toISOString(), windows: [], ...data };
}

/** Account windows are identified by the server's bucket and duration, never by primary/secondary position. */
export function codexWindows(value: unknown): AccountQuotaWindow[] {
  const response = record(value), multi = record(response.rateLimitsByLimitId);
  const buckets = Object.keys(multi).length ? Object.entries(multi) : [["codex", response.rateLimits]] as const;
  const result = new Map<string, AccountQuotaWindow>();
  for (const [key, raw] of buckets) {
    const bucket = record(raw);
    for (const name of ["primary", "secondary"]) {
      const window = record(bucket[name]), duration = window.windowDurationMins;
      if (!percent(window.usedPercent) || !count(duration) || duration === 0) continue;
      const id = String(bucket.limitId || key) + "/" + duration;
      result.set(id, { id, label: label(bucket.limitName) || String(bucket.limitId || key), durationMinutes: duration,
        usedPercent: window.usedPercent, resetsAt: reset(window.resetsAt) });
    }
  }
  return [...result.values()];
}
export function codexHistory(value: unknown): ProviderAccountUsage["history"] {
  const response = record(value), daily = new Map<string, number>();
  for (const raw of Array.isArray(response.dailyUsageBuckets) ? response.dailyUsageBuckets : []) {
    const bucket = record(raw), date = bucket.startDate;
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date && count(bucket.tokens)) daily.set(date, bucket.tokens);
  }
  const lifetime = record(response.summary).lifetimeTokens;
  return daily.size || count(lifetime) ? { ...(count(lifetime) ? { lifetimeTokens: lifetime } : {}), daily: [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([date, tokens]) => ({ date, tokens })) } : undefined;
}
export function claudeWindows(value: unknown): AccountQuotaWindow[] {
  return Object.entries(record(value)).flatMap(([id, raw]) => {
    const window = record(raw);
    if (!percent(window.utilization) || !/^(five_hour|seven_day)(_|$)/.test(id)) return [];
    const at = typeof window.resets_at === "string" ? Date.parse(window.resets_at) / 1000 : undefined;
    return [{ id, label: id === "five_hour" || id === "seven_day" ? "Claude" : id.replace(/^seven_day_/, ""), durationMinutes: id.startsWith("five_hour") ? 300 : 10080,
      usedPercent: window.utilization, resetsAt: reset(at) }];
  });
}

/** A dedicated read-only RPC connection: no threads, turns, sign-in, refresh, or raw messages leave this process. */
export async function readCodexAccount(): Promise<ProviderAccountUsage> {
  const invocation = cliInvocation(codexExecutable(), ["app-server", "--stdio"]);
  if (!invocation) throw new UsageFailure("unsupported", "invocation");
  const child = spawn(invocation.file, typeof invocation.args === "string" ? [invocation.args] : [...invocation.args], {
    cwd: homedir(), env: runtimeEnvironment(), windowsHide: true, windowsVerbatimArguments: typeof invocation.args === "string" });
  let sequence = 0, buffer = "", received = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const fail = (error: Error) => { for (const item of pending.values()) item.reject(error); pending.clear(); };
  const timer = setTimeout(() => { fail(new UsageFailure("fetch-failed", "timeout")); child.kill(); }, 20000);
  child.stderr.resume();
  child.stdin.on("error", () => fail(new UsageFailure("fetch-failed", "stdin")));
  child.on("error", error => fail(new UsageFailure((error as NodeJS.ErrnoException).code === "ENOENT" ? "missing-cli" : "fetch-failed", "spawn")));
  child.on("close", () => fail(new UsageFailure("fetch-failed", "closed")));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    received += Buffer.byteLength(chunk);
    if (received > 2 * 1024 * 1024) { fail(new UsageFailure("fetch-failed", "output-limit")); child.kill(); return; }
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      let message: Record<string, unknown>;
      try { message = record(JSON.parse(line)); } catch { continue; }
      const item = pending.get(Number(message.id));
      if (!item) continue;
      pending.delete(Number(message.id));
      if (message.error) item.reject(new UsageFailure(record(message.error).code === -32601 ? "unsupported" : "fetch-failed", "rpc"));
      else item.resolve(message.result);
    }
  });
  const call = (method: string, params?: unknown) => new Promise<unknown>((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, method, ...(params ? { params } : {}) }) + "\n", error => { if (error) { pending.delete(id); reject(new UsageFailure("fetch-failed", "stdin")); } });
  });
  try {
    await call("initialize", { clientInfo: { name: "agent_factory_usage", version: "1.0" }, capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
    const auth = record(record(await call("account/read", { refreshToken: false })).account);
    if (!auth.type) throw new UsageFailure("not-signed-in", "account");
    if (!["chatgpt", "chatgptAuthTokens", "agentIdentity", "personalAccessToken"].includes(String(auth.type))) throw new UsageFailure("unsupported", "account");
    const [limits, activity] = await Promise.allSettled([call("account/rateLimits/read"), call("account/usage/read")]);
    const windows = limits.status === "fulfilled" ? codexWindows(limits.value) : [];
    const history = activity.status === "fulfilled" ? codexHistory(activity.value) : undefined;
    if (!windows.length && !history) throw limits.status === "rejected" && limits.reason instanceof UsageFailure ? limits.reason : new UsageFailure("no-data", "limits");
    return snapshot("codex", { windows, history, plan: label(auth.planType) });
  } finally { clearTimeout(timer); fail(new UsageFailure("fetch-failed", "closed")); child.stdin.end(); child.kill(); }
}

/** Claude's CLI OAuth surface is separate from the organization billing API. No token refresh is attempted. */
export async function readClaudeAccount(): Promise<ProviderAccountUsage> {
  const probe = await runAuthProbe(claudeExecutable(), ["auth", "status", "--json"]);
  let auth: Record<string, unknown>;
  try { auth = record(JSON.parse(probe.stdout)); }
  catch { throw new UsageFailure("fetch-failed", probe.timedOut ? "auth-status-timeout" : "auth-status"); }
  if (auth.loggedIn === false) throw new UsageFailure("not-signed-in", "auth-status");
  if (probe.exitCode !== 0 || auth.loggedIn !== true) throw new UsageFailure("fetch-failed", "auth-status");
  if (auth.authMethod !== "claude.ai" || auth.apiProvider !== "firstParty") throw new UsageFailure("unsupported", "auth-status");
  let oauth: Record<string, unknown>;
  try { oauth = record(record(JSON.parse(await readFile(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), ".credentials.json"), "utf8"))).claudeAiOauth); }
  catch { throw new UsageFailure("unsupported", "credentials"); }
  if (typeof oauth.accessToken !== "string" || !oauth.accessToken) throw new UsageFailure("not-signed-in", "credentials");
  if (typeof oauth.expiresAt === "number" && oauth.expiresAt < Date.now()) throw new UsageFailure("not-signed-in", "credentials-expired");
  let response: Response;
  try {
    response = await fetch("https://api.anthropic.com/api/oauth/usage", { method: "GET", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { Authorization: "Bearer " + oauth.accessToken, "anthropic-beta": "oauth-2025-04-20", Accept: "application/json" } });
  } catch (error) { throw Object.assign(new UsageFailure("fetch-failed", (error as Error)?.name === "TimeoutError" ? "request-timeout" : "request"), { cause: error }); }
  if (!response.ok) {
    await response.body?.cancel();
    const retryAfter = Number(response.headers.get("retry-after"));
    throw new UsageFailure(response.status === 401 ? "not-signed-in" : response.status === 403 ? "unsupported" : "fetch-failed", "http", response.status,
      Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : undefined);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new UsageFailure("no-data", "response");
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 1024 * 1024) throw new UsageFailure("fetch-failed", "response-limit"); chunks.push(value); }
  } catch (error) { throw error instanceof UsageFailure ? error : Object.assign(new UsageFailure("fetch-failed", "response"), { cause: error }); }
  finally { await reader.cancel(); }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new UsageFailure("fetch-failed", "response-format"); }
  const windows = claudeWindows(body);
  if (!windows.length) throw new UsageFailure("no-data", "response-format");
  return snapshot("claude", { windows, plan: label(auth.subscriptionType) });
}
export async function readAntigravityAccount(): Promise<ProviderAccountUsage> {
  const windows = await readAntigravityQuotaWindows(antigravityExecutable());
  if (!windows.length) throw new UsageFailure("no-data", "usage-command");
  return snapshot("antigravity", { windows });
}

/**
 * Which local sign-in a read belongs to, as a one-way fingerprint kept only in host memory/local storage. Only account
 * identifiers are read; tokens in the same files are ignored. Unknown when the CLI keeps no such record.
 */
export async function readAccountIdentity(provider: Provider): Promise<string | undefined> {
  const home = homedir();
  const [file, pick]: [string, (value: Record<string, unknown>) => unknown[]] = provider === "claude"
    ? [process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, ".claude.json") : join(home, ".claude.json"),
      value => [record(value.oauthAccount).accountUuid, record(value.oauthAccount).organizationUuid]]
    : provider === "codex" ? [join(process.env.CODEX_HOME || join(home, ".codex"), "auth.json"), value => [record(value.tokens).account_id]]
    : [join(home, ".gemini", "google_accounts.json"), value => [value.active]];
  try {
    const parts = pick(record(JSON.parse(await readFile(file, "utf8"))));
    if (typeof parts[0] !== "string" || !parts[0]) return undefined;
    return createHash("sha256").update([provider, ...parts.map(part => typeof part === "string" ? part : "")].join("\0")).digest("hex").slice(0, 16);
  } catch { return undefined; }
}

/** Error class and code only: messages of parse and network errors can quote the content they failed on. */
function errorKind(error: unknown): { errorName?: string; errorCode?: string } {
  const value = error as { name?: unknown; code?: unknown; cause?: { name?: unknown; code?: unknown } } | undefined;
  const cause = value?.cause, code = cause?.code ?? value?.code;
  return { ...(typeof (cause?.name ?? value?.name) === "string" ? { errorName: String(cause?.name ?? value?.name) } : {}),
    ...(typeof code === "string" || typeof code === "number" ? { errorCode: String(code) } : {}) };
}

/**
 * One minute cache and shared in-flight reads across project tabs; only sanitized observations are retained.
 * Each provider keeps its last successful windows, shown with that read's time when a later read of the same
 * account fails. A different or unconfirmable account never inherits them.
 */
export function createAccountUsageReader(loaders: Record<Provider, () => Promise<ProviderAccountUsage>> = { codex: readCodexAccount, claude: readClaudeAccount, antigravity: readAntigravityAccount }, now = Date.now,
  historyReader: (provider: "claude" | "antigravity") => Promise<NonNullable<ProviderAccountUsage["history"]>> = readLocalTokenHistory,
  identify: (provider: Provider) => Promise<string | undefined> = readAccountIdentity, log: Diagnostics = diagnostics("providers.accountUsage")): AccountUsageReader {
  let cached: readonly ProviderAccountUsage[] | undefined, checkedAt = -Infinity, pending: Promise<readonly ProviderAccountUsage[]> | undefined;
  let snapshotStore: SnapshotStore | undefined, snapshotWrite = Promise.resolve();
  const succeeded = new Map<Provider, { readonly usage: ProviderAccountUsage; readonly account?: string }>();
  const failing = new Map<Provider, { readonly since: string; readonly attempts: number }>();
  const persist = () => {
    const store = snapshotStore;
    if (!store) return;
    const entries = [...succeeded].flatMap(([provider, entry]) => {
      const usage = quotaSnapshot(provider, entry.usage);
      return entry.account && usage ? [{ account: entry.account, usage }] : [];
    });
    snapshotWrite = snapshotWrite.then(() => store.update(SNAPSHOT_KEY, { version: 1, entries })).catch(error => {
      log.warn("account.usage.snapshot-save-failed", errorKind(error));
    });
  };
  const read: AccountUsageReader = (force = false): Promise<readonly ProviderAccountUsage[]> => {
    if (pending) return pending;
    if (!force && cached && now() - checkedAt < 60000) return Promise.resolve(cached);
    pending = Promise.all((Object.keys(loaders) as Provider[]).map(async provider => {
      // Local history remains readable when a quota endpoint or sign-in probe fails.
      const history = provider === "codex" ? undefined : Promise.resolve().then(() => historyReader(provider))
        .catch(() => ({ scope: "local" as const, partial: true, issue: "fetch-failed" as const, daily: [] }));
      const identity = Promise.resolve().then(() => identify(provider)).catch(() => undefined), elapsed = startTimer();
      let account: ProviderAccountUsage;
      try {
        const usage = await loaders[provider]();
        account = { ...usage, succeededAt: usage.checkedAt };
        succeeded.set(provider, { usage: account, account: await identity });
        persist();
        const failed = failing.get(provider);
        failing.delete(provider);
        if (failed) log.info("account.usage.recovered", { provider, durationMs: elapsed(), windows: account.windows.length, failedSince: failed.since, failedAttempts: failed.attempts, force });
        else log.debug("account.usage.read", { provider, durationMs: elapsed(), windows: account.windows.length, force });
      } catch (error) {
        const issue: Issue = error instanceof UsageFailure ? error.issue : (error as NodeJS.ErrnoException)?.code === "ENOENT" ? "missing-cli" : "fetch-failed";
        const failure = snapshot(provider, { status: issue === "fetch-failed" ? "error" : "unavailable", issue });
        const previous = succeeded.get(provider), current = await identity, sameAccount = previous?.account !== undefined && previous.account === current;
        if (previous && !sameAccount) { succeeded.delete(provider); persist(); }
        account = sameAccount ? { ...failure, windows: previous.usage.windows, succeededAt: previous.usage.succeededAt,
          ...(previous.usage.plan ? { plan: previous.usage.plan } : {}), ...(previous.usage.history ? { history: previous.usage.history } : {}) } : failure;
        const streak = { since: failing.get(provider)?.since ?? failure.checkedAt, attempts: (failing.get(provider)?.attempts ?? 0) + 1 };
        failing.set(provider, streak);
        log.warn("account.usage.failed", { provider, issue, durationMs: elapsed(), force,
          ...(error instanceof UsageFailure ? { stage: error.stage, httpStatus: error.httpStatus, retryAfterSeconds: error.retryAfterSeconds } : { stage: "loader" }),
          ...errorKind(error instanceof UsageFailure ? error.cause : error),
          failedSince: streak.since, failedAttempts: streak.attempts, keptLastSuccess: sameAccount,
          ...(sameAccount ? { lastSucceededAt: previous.usage.succeededAt } : {}), ...(previous && !sameAccount ? { accountChanged: true } : {}) });
      }
      const result = history ? { ...account, history: await history } : account;
      const saved = succeeded.get(provider);
      if (account.status === "ok" && saved?.usage === account) succeeded.set(provider, { ...saved, usage: result });
      return result;
    })).then(result => { cached = result; checkedAt = now(); return result; }).finally(() => { pending = undefined; });
    return pending;
  };
  read.setSnapshotStore = store => {
    if (snapshotStore === store) return;
    snapshotStore = store;
    try {
      const saved = record(store.get<unknown>(SNAPSHOT_KEY));
      if (saved.version !== 1 || !Array.isArray(saved.entries)) return;
      for (const value of saved.entries) {
        const entry = record(value), provider = record(entry.usage).provider;
        if (typeof provider !== "string" || !Object.hasOwn(loaders, provider) || typeof entry.account !== "string" || !/^[a-f0-9]{16}$/.test(entry.account)) continue;
        const usage = quotaSnapshot(provider as Provider, entry.usage);
        if (usage && !succeeded.has(usage.provider)) succeeded.set(usage.provider, { account: entry.account, usage });
      }
    } catch (error) { log.warn("account.usage.snapshot-load-failed", errorKind(error)); }
  };
  read.snapshot = async () => {
    const elapsed = startTimer();
    const observations = await Promise.all((Object.keys(loaders) as Provider[]).map(async provider => {
      if (!succeeded.has(provider)) return [];
      const current = await identify(provider).catch(() => undefined);
      const previous = succeeded.get(provider);
      if (!previous) return [];
      if (!previous.account || previous.account !== current) {
        succeeded.delete(provider); cached = undefined; checkedAt = -Infinity; persist(); return [];
      }
      const quota = quotaSnapshot(provider, previous.usage);
      return quota ? [{ ...quota, ...(previous.usage.history ? { history: previous.usage.history } : {}) }] : [];
    }));
    const result = observations.flat();
    log.debug("account.usage.snapshot", { durationMs: elapsed(), providers: result.map(value => value.provider) });
    return result;
  };
  return read;
}
export const readProviderAccountUsage = createAccountUsageReader();
