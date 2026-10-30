/** One run of a current project session, read from runtime metadata only. */
export interface HomeRun {
  readonly agentId: string;
  readonly runId: string;
  readonly sessionId: string;
  readonly role: "main" | "work" | "verification";
  readonly status: string;
  readonly at: string;
  readonly latest: boolean;
  readonly active: boolean;
  readonly workflowId?: string;
  readonly taskId?: string;
}
export type ControlHomeMessage = { readonly type: "control.home.settings"; readonly section: "general" | "providers" };

export function parseControlHomeMessage(value: unknown): ControlHomeMessage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (v.type === "control.home.settings" && (v.section === "general" || v.section === "providers")) return { type: v.type, section: v.section };
  return undefined;
}
