/** Settings commands are deliberately narrower than the agent-facing test tool catalog. */
export const TEST_ENVIRONMENT_ACTIONS = ["load", "detect", "setup", "save", "start", "status", "reset", "review", "resume", "finish", "check"] as const;
export type TestEnvironmentAction = typeof TEST_ENVIRONMENT_ACTIONS[number];
export type TestEnvironmentRequest = {
  readonly type: "testing.request";
  readonly requestId: string;
  readonly action: TestEnvironmentAction;
  readonly profile?: string;
  readonly session?: string;
  readonly manifest?: Record<string, unknown>;
  readonly scenario?: string;
  readonly check?: string;
};

export function parseTestEnvironmentRequest(value: Record<string, unknown>): TestEnvironmentRequest | undefined {
  const safe = (text: unknown): text is string => typeof text === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(text);
  if (!safe(value.requestId) || !TEST_ENVIRONMENT_ACTIONS.includes(value.action as TestEnvironmentAction)) return undefined;
  const action = value.action as TestEnvironmentAction;
  if (["save", "start"].includes(action) && !safe(value.profile)) return undefined;
  if (["status", "reset", "review", "resume", "finish", "check"].includes(action)
      && (typeof value.session !== "string" || !/^test-[a-f0-9]{32}$/.test(value.session))) return undefined;
  if (action === "save" && (!value.manifest || typeof value.manifest !== "object" || Array.isArray(value.manifest))) return undefined;
  if (action === "check" && (!safe(value.scenario) || !safe(value.check))) return undefined;
  return { type: "testing.request", requestId: value.requestId, action,
    ...(action === "save" || action === "start" ? { profile: value.profile as string } : {}),
    ...(action === "save" ? { manifest: value.manifest as Record<string, unknown> } : {}),
    ...(["status", "reset", "review", "resume", "finish", "check"].includes(action) ? { session: value.session as string } : {}),
    ...(action === "check" ? { scenario: value.scenario as string, check: value.check as string } : {}) };
}

export type TestEnvironmentResponse = {
  readonly type: "testing.state";
  readonly requestId: string;
  readonly busy: boolean;
  readonly error?: string;
  readonly dependencies?: Record<string, unknown>;
  readonly settings?: Record<string, unknown>;
  readonly catalog?: Record<string, unknown>;
  readonly session?: Record<string, unknown>;
};
