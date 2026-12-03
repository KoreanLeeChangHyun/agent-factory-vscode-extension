import { runProcess, type ProcessRunner } from "../../plugin/plugin-dependency";
import type { AccountLimits } from "../../runtime/client/agent-client";
import type { AccountQuotaWindow } from "../../../../protocol/messages";

const USAGE_TIMEOUT_MS = 20_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

/**
 * agy groups its models under separate quota pools. Each pool is reported as its own account so
 * the legacy status panel keeps independent pools. The dashboard preserves future pools too.
 */
export const ANTIGRAVITY_USAGE_ACCOUNTS = {
  gemini: "antigravity-gemini",
  argon: "antigravity-gemini-argon",
  thirdParty: "antigravity-claude-gpt"
} as const;

/**
 * Read the signed-in Antigravity account's quota through `agy -p=/usage`, which the CLI answers
 * locally without a model turn. Returns nothing when agy is missing, signed out or changes format.
 */
export async function readAntigravityUsage(agy = "agy", runner: ProcessRunner = runProcess): Promise<readonly AccountLimits[]> {
  let windows: readonly AccountQuotaWindow[];
  try {
    windows = await readAntigravityQuotaWindows(agy, runner);
  } catch {
    return [];
  }
  const accounts = new Map<string, AccountLimits>();
  for (const window of windows) {
    // Bucket identities, rather than the word "Gemini" in a display name, own the quota pool.
    const provider = /^gemini-argon-/.test(window.id) ? ANTIGRAVITY_USAGE_ACCOUNTS.argon
      : /^gemini-(weekly|5h)$/.test(window.id) ? ANTIGRAVITY_USAGE_ACCOUNTS.gemini
      : /^3p-(weekly|5h)$/.test(window.id) ? ANTIGRAVITY_USAGE_ACCOUNTS.thirdParty : undefined;
    const key = window.durationMinutes === 10080 ? "weekly" : window.durationMinutes === 300 ? "fiveHour" : undefined;
    if (!provider || !key) continue;
    accounts.set(provider, { ...accounts.get(provider), provider, [`${key}UsedPercent`]: window.usedPercent,
      ...(window.resetsAt ? { [`${key}ResetsAt`]: window.resetsAt } : {}) });
  }
  return [...accounts.values()];
}

/** Preserve every named CLI pool for the dashboard, including future pools with unfamiliar windows. */
export async function readAntigravityQuotaWindows(agy = "agy", runner: ProcessRunner = runProcess): Promise<readonly AccountQuotaWindow[]> {
  const { stdout } = await runner(agy, ["--output-format", "json", "-p=/usage"], { timeout: USAGE_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES });
  const document = record(JSON.parse(stdout));
  if (document?.status !== undefined && document.status !== "SUCCESS") return [];
  const command = record(document?.command);
  if (command?.name !== "usage") return [];
  const groups = record(command.data)?.groups;
  if (!Array.isArray(groups)) return [];
  const result = new Map<string, AccountQuotaWindow>();
  for (const raw of groups) {
    const group = record(raw);
    for (const rawBucket of Array.isArray(group?.buckets) ? group.buckets : []) {
      const bucket = record(rawBucket), remaining = bucket?.remaining_fraction;
      if (typeof bucket?.id !== "string" || !bucket.id || typeof remaining !== "number" || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) continue;
      const at = typeof bucket.reset_time === "string" ? Date.parse(bucket.reset_time) / 1000 : NaN;
      result.set(bucket.id, { id: bucket.id, label: typeof group?.name === "string" ? group.name : bucket.id,
        durationMinutes: bucket.window === "weekly" ? 10080 : bucket.window === "5h" ? 300 : undefined,
        usedPercent: Math.round((1 - remaining) * 1000) / 10, ...(Number.isFinite(at) && at > 0 ? { resetsAt: at } : {}) });
    }
  }
  return [...result.values()];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
