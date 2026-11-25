/**
 * The distributor's decision record (Human 2026-11-15, message 10a88815: "분배자 제대로 하는지 로그로 기록하고 사후 분석").
 * The controller reports each step of one message's assignment; the host appends it to a durable JSONL file that people
 * and AI read afterwards with `scripts/routing-report.mjs`. A record never changes or delays the assignment itself.
 */

/** How the destination was chosen. A router or "+" message that got no existing session names where it was placed. */
export type RoutingDecisionMethod = "pinned" | "addressed" | "newSessionTab" | "router" | "fallback-stalled" | "fallback-unavailable"
  | "sessionsFull" | "primary-idle" | "new" | "provider-switch";

/** One session the distributor could choose, as it was when the decision was made. */
export interface RoutingCandidate {
  readonly agentId: string;
  readonly number?: string;
  readonly role?: string;
  /** In a turn now. */
  readonly busy: boolean;
  /** Messages already assigned to it and still waiting. */
  readonly waiting: number;
  /** The first line of its latest user message. */
  readonly topic?: string;
  readonly closed: boolean;
  /** Hidden in the owner window at the decision, so it could not take the message. */
  readonly hidden?: true;
}

export type RoutingRecordEvent =
  | { readonly event: "received"; readonly messageId: string; readonly text: string; readonly attachments: number;
    readonly routed: boolean; readonly skipped?: string; readonly sessionTarget?: string; readonly newSession?: boolean;
    readonly mentions?: readonly string[]; readonly addressedNumber?: string }
  | { readonly event: "decided"; readonly messageId: string; readonly method: RoutingDecisionMethod;
    /** The method that was asked before the placement for a message no existing session took. */
    readonly requested?: RoutingDecisionMethod;
    readonly candidates: readonly RoutingCandidate[]; readonly routerModel?: string;
    readonly router?: { readonly agentId: string | null; readonly continuation?: boolean; readonly newSession?: boolean;
      readonly reason?: string; readonly unmatchedTarget?: string };
    readonly reason?: string; readonly agentId: string; readonly number?: string; readonly durationMs?: number;
    readonly addressedNumber?: string; readonly closedTarget?: string; readonly hiddenTarget?: string; readonly flexible?: boolean }
  | { readonly event: "redistributed"; readonly messageId: string; readonly from: string; readonly to: string;
    readonly number?: string; readonly reason: "free" | "provider-mismatch" | "closed" | "hidden" }
  | { readonly event: "started"; readonly messageId: string; readonly agentId: string; readonly number?: string;
    readonly runId?: string; readonly waitMs?: number }
  | { readonly event: "failed" | "cancelled"; readonly messageId: string; readonly reason: string; readonly agentId?: string };

/** A record line: the event with its time; the host adds the chat and replaces the message text with its excerpt. */
export type RoutingRecord = RoutingRecordEvent & { readonly at: string };

export const ROUTING_EXCERPT_CHARS = 300;
export const ROUTING_HIDDEN_TEXT = "[hidden]";

/** The stored message excerpt: at most 300 characters, or `[hidden]` for a secure-input message. */
export function routingExcerpt(text: string, hidden: boolean): string {
  if (hidden) return ROUTING_HIDDEN_TEXT;
  const chars = Array.from(text);
  return chars.length > ROUTING_EXCERPT_CHARS ? chars.slice(0, ROUTING_EXCERPT_CHARS).join("") : text;
}

/** A session's topic line for a candidate: the first nonempty line of its latest user message, at most 100 characters. */
export function routingTopic(messages: readonly { readonly role: string; readonly text: string }[] | undefined): string | undefined {
  const latest = [...messages ?? []].reverse().find(message => message.role === "user")?.text;
  const line = latest?.split("\n").map(value => value.trim()).find(Boolean);
  return line ? Array.from(line).slice(0, 100).join("") : undefined;
}
