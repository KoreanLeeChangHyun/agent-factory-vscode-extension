import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AccountQuotaWindow, ProviderAccountUsage } from "../../../protocol/messages";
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
class UsageFailure extends Error { constructor(readonly issue: Issue) { super(issue); } }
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
  if (!invocation) throw new UsageFailure("unsupported");
  const child = spawn(invocation.file, typeof invocation.args === "string" ? [invocation.args] : [...invocation.args], {
    cwd: homedir(), env: runtimeEnvironment(), windowsHide: true, windowsVerbatimArguments: typeof invocation.args === "string" });
  let sequence = 0, buffer = "", received = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  const fail = (error: Error) => { for (const item of pending.values()) item.reject(error); pending.clear(); };
  const timer = setTimeout(() => { fail(new UsageFailure("fetch-failed")); child.kill(); }, 20000);
  child.stderr.resume();
  child.stdin.on("error", () => fail(new UsageFailure("fetch-failed")));
  child.on("error", error => fail(new UsageFailure((error as NodeJS.ErrnoException).code === "ENOENT" ? "missing-cli" : "fetch-failed")));
  child.on("close", () => fail(new UsageFailure("fetch-failed")));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    received += Buffer.byteLength(chunk);
    if (received > 2 * 1024 * 1024) { fail(new UsageFailure("fetch-failed")); child.kill(); return; }
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      let message: Record<string, unknown>;
      try { message = record(JSON.parse(line)); } catch { continue; }
      const item = pending.get(Number(message.id));
      if (!item) continue;
      pending.delete(Number(message.id));
      if (message.error) item.reject(new UsageFailure(record(message.error).code === -32601 ? "unsupported" : "fetch-failed"));
      else item.resolve(message.result);
    }
  });
  const call = (method: string, params?: unknown) => new Promise<unknown>((resolve, reject) => {
    const id = ++sequence; pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, method, ...(params ? { params } : {}) }) + "\n", error => { if (error) { pending.delete(id); reject(new UsageFailure("fetch-failed")); } });
  });
  try {
    await call("initialize", { clientInfo: { name: "agent_factory_usage", version: "1.0" }, capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ method: "initialized" }) + "\n");
    const auth = record(record(await call("account/read", { refreshToken: false })).account);
    if (!auth.type) throw new UsageFailure("not-signed-in");
    if (!["chatgpt", "chatgptAuthTokens", "agentIdentity", "personalAccessToken"].includes(String(auth.type))) throw new UsageFailure("unsupported");
    const [limits, activity] = await Promise.allSettled([call("account/rateLimits/read"), call("account/usage/read")]);
    const windows = limits.status === "fulfilled" ? codexWindows(limits.value) : [];
    const history = activity.status === "fulfilled" ? codexHistory(activity.value) : undefined;
    if (!windows.length && !history) throw new UsageFailure(limits.status === "rejected" && limits.reason instanceof UsageFailure ? limits.reason.issue : "no-data");
    return snapshot("codex", { windows, history, plan: label(auth.planType) });
  } finally { clearTimeout(timer); fail(new UsageFailure("fetch-failed")); child.stdin.end(); child.kill(); }
}

/** Claude's CLI OAuth surface is separate from the organization billing API. No token refresh is attempted. */
export async function readClaudeAccount(): Promise<ProviderAccountUsage> {
  const probe = await runAuthProbe(claudeExecutable(), ["auth", "status", "--json"]);
  const auth = record(JSON.parse(probe.stdout));
  if (auth.loggedIn === false) throw new UsageFailure("not-signed-in");
  if (probe.exitCode !== 0 || auth.loggedIn !== true) throw new UsageFailure("fetch-failed");
  if (auth.authMethod !== "claude.ai" || auth.apiProvider !== "firstParty") throw new UsageFailure("unsupported");
  let oauth: Record<string, unknown>;
  try { oauth = record(record(JSON.parse(await readFile(join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), ".credentials.json"), "utf8"))).claudeAiOauth); }
  catch { throw new UsageFailure("unsupported"); }
  if (typeof oauth.accessToken !== "string" || !oauth.accessToken || (typeof oauth.expiresAt === "number" && oauth.expiresAt < Date.now())) throw new UsageFailure("not-signed-in");
  const response = await fetch("https://api.anthropic.com/api/oauth/usage", { method: "GET", redirect: "error", signal: AbortSignal.timeout(20000),
    headers: { Authorization: "Bearer " + oauth.accessToken, "anthropic-beta": "oauth-2025-04-20", Accept: "application/json" } });
  if (!response.ok) { await response.body?.cancel(); throw new UsageFailure(response.status === 401 ? "not-signed-in" : response.status === 403 ? "unsupported" : "fetch-failed"); }
  const reader = response.body?.getReader();
  if (!reader) throw new UsageFailure("no-data");
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 1024 * 1024) throw new UsageFailure("fetch-failed"); chunks.push(value); }
  } finally { await reader.cancel(); }
  const windows = claudeWindows(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  if (!windows.length) throw new UsageFailure("no-data");
  return snapshot("claude", { windows, plan: label(auth.subscriptionType) });
}
export async function readAntigravityAccount(): Promise<ProviderAccountUsage> {
  const windows = await readAntigravityQuotaWindows(antigravityExecutable());
  if (!windows.length) throw new UsageFailure("no-data");
  return snapshot("antigravity", { windows });
}

/** One minute cache and shared in-flight reads across project tabs; only sanitized observations are retained. */
export function createAccountUsageReader(loaders: Record<Provider, () => Promise<ProviderAccountUsage>> = { codex: readCodexAccount, claude: readClaudeAccount, antigravity: readAntigravityAccount }, now = Date.now,
  historyReader: (provider: "claude" | "antigravity") => Promise<NonNullable<ProviderAccountUsage["history"]>> = readLocalTokenHistory) {
  let cached: readonly ProviderAccountUsage[] | undefined, checkedAt = -Infinity, pending: Promise<readonly ProviderAccountUsage[]> | undefined;
  return (force = false): Promise<readonly ProviderAccountUsage[]> => {
    if (pending) return pending;
    if (!force && cached && now() - checkedAt < 60000) return Promise.resolve(cached);
    pending = Promise.all((Object.keys(loaders) as Provider[]).map(async provider => {
      // Local history remains readable when a quota endpoint or sign-in probe fails.
      const history = provider === "codex" ? undefined : Promise.resolve().then(() => historyReader(provider))
        .catch(() => ({ scope: "local" as const, partial: true, issue: "fetch-failed" as const, daily: [] }));
      let account: ProviderAccountUsage;
      try { account = await loaders[provider](); }
      catch (error) {
        const issue: Issue = error instanceof UsageFailure ? error.issue : (error as NodeJS.ErrnoException)?.code === "ENOENT" ? "missing-cli" : "fetch-failed";
        account = snapshot(provider, { status: issue === "fetch-failed" ? "error" : "unavailable", issue });
      }
      return history ? { ...account, history: await history } : account;
    })).then(result => { cached = result; checkedAt = now(); return result; }).finally(() => { pending = undefined; });
    return pending;
  };
}
export const readProviderAccountUsage = createAccountUsageReader();
