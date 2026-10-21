/** Current session counts only; request text, Documents and execution history stay in their own panels. */
export interface HomeSummary {
  readonly running: number;
  readonly waiting: number;
  readonly failed: number;
}
/** Only chats currently open in this project participate in the home summary. */
export interface HomeChat {
  readonly chatId: string;
  readonly agentId?: string;
  readonly running: boolean;
}
export type ControlHomeMessage =
  | { readonly type: "control.home.request" }
  | { readonly type: "control.home.settings"; readonly section: "general" | "providers" };

export function parseControlHomeMessage(value: unknown): ControlHomeMessage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (v.type === "control.home.request") return { type: v.type };
  if (v.type === "control.home.settings" && (v.section === "general" || v.section === "providers")) return { type: v.type, section: v.section };
  return undefined;
}
