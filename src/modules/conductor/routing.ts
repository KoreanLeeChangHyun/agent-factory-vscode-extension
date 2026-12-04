/**
 * Routing of a conductor chat's messages as this extension asks for it (refactoring unit E8; plugin unit P14,
 * `runtime/conductor/routing/`, `scripts/conductor_queue.py route|reroute`). The plugin decides which owner session takes
 * a message (session tab, number, "+" tab, its router model, hidden and closed owners, the owner limit), writes the
 * routing log and queues the message in that owner's ledger. The extension sends the message with the state only it
 * holds (each owner's turn and dialogue as this window sees them, the recent conversation) and shows the decision.
 */
import type { AttachmentReference } from "../../common/types/attachment";
import type { ExecutionOptions } from "../../common/types/agent-runtime";
import type { LedgerCommand } from "../chat-queue/index";

/** One owner session of the chat as this window sees it now; the plugin adds what its own records hold. */
export interface RoutingOwner {
  readonly agentId: string;
  readonly number?: string;
  readonly label?: string;
  readonly role?: string;
  readonly closed?: boolean;
  readonly hidden?: boolean;
  /** In a turn, holding an uncertain start, or being reset. */
  readonly busy?: boolean;
  /** Messages this window assigned to it that still wait. */
  readonly waiting?: number;
  /** Its recent dialogue, oldest first. */
  readonly messages?: readonly { readonly role: string; readonly text: string }[];
}

/** The state the caller holds (`--state-json`). */
export interface RoutingState {
  readonly owners: readonly RoutingOwner[];
  /** Whether a new owner session may be added now (below the owner count). */
  readonly canAdd: boolean;
  readonly recent: readonly { readonly role: string; readonly text: string }[];
  readonly outputs: readonly { readonly id: string; readonly requests: readonly { readonly runId: string; readonly request: string; readonly status: string }[] }[];
}

/** The message to route (`--input-json`): its text, identities and the settings captured when it was sent. */
export interface RoutingMessage {
  readonly text: string;
  readonly messageId?: string;
  readonly dispatchId: string;
  readonly attachments: readonly AttachmentReference[];
  readonly sessionTarget?: string;
  readonly newSession?: boolean;
  readonly interviewTarget?: boolean;
  readonly ownerWork?: boolean;
  readonly goalMode?: boolean;
  readonly documentContext?: ExecutionOptions["documentContext"];
  readonly mentions?: readonly string[];
  readonly secure?: boolean;
  readonly execution: ExecutionOptions;
}

/** How the plugin placed the message (`decided` routing-log fields). */
export type RoutingMethod = "pinned" | "addressed" | "target" | "newSessionTab" | "router" | "fallback-unavailable" | "fallback-stalled"
  | "primary-idle" | "sessionsFull" | "new" | "ownWork" | "primary";

/** Why the destination was chosen, for the chat to word (`reasonCode`); the router's own words are `reason`. */
export type RoutingReasonCode = "sessionTab" | "interview" | "addressed" | "target" | "newSessionTab" | "fallback-unavailable" | "fallback-stalled";

export interface RoutingDecision {
  readonly agentId: string;
  readonly number?: string | null;
  readonly method: RoutingMethod;
  readonly requested?: RoutingMethod;
  /** An independent message: any free session may take it while its owner is busy. */
  readonly flexible: boolean;
  /** The destination is a new owner session. */
  readonly created?: boolean;
  readonly continuation?: boolean;
  readonly newSession?: boolean;
  readonly reason?: string;
  readonly reasonCode?: RoutingReasonCode;
  readonly addressedNumber?: string;
  /** The chat's held `#N` target that took the message. */
  readonly heldTarget?: string;
  readonly routerModel?: string;
  readonly durationMs?: number;
  /** What the receiving session is told: a named session that was hidden, closed or not found. */
  readonly routing: { readonly agentId: string; readonly hiddenTarget?: string; readonly closedTarget?: string; readonly unmatchedTarget?: string };
}

export interface RoutingResult {
  readonly decision: RoutingDecision;
  /** The ledger input the plugin queued for the destination (`--enqueue`); absent when it was not queued. */
  readonly enqueued?: { readonly id: string; readonly agentId: string; readonly deduplicated?: boolean };
}

/** A queued message the plugin moved to another owner (`reroute`). */
export interface RoutingMove {
  readonly id: string;
  readonly messageId?: string | null;
  readonly from: string;
  readonly to: string;
  readonly number?: string | null;
  readonly reason: "free" | "hidden" | "closed";
}

/** A refusal of the plugin's routing, by its code (`owners_all_hidden`, `owner_primary_hidden`, `owner_closed`, …). */
export class RoutingRefusal extends Error {
  public constructor(public readonly code: string, message: string) { super(message); }
}

/**
 * What the Human asked of the chat's held target (사용자님 2026-12-05, messages 4d4c56fe and a37eb250): a message whose
 * leading `#N` the plugin reads (`text`), or `#number` itself (the composer's target chip returns to `#0`).
 */
export type TargetRequest = { readonly text: string; readonly messageId?: string } | { readonly number: number };

/** The plugin's answer (`conductor_queue.py target`): the held target now and the rest of the message to send. */
export interface TargetResult {
  /** The text started with `#N`; false leaves the target and the message as they were. */
  readonly directive: boolean;
  /** The held owner, or undefined for automatic assignment (`#0`). */
  readonly target?: { readonly agentId: string; readonly number: string };
  /** The message after its `#N`, to send to the target; empty when the message only set the target. */
  readonly body: string;
}

/** The plugin's routing of one conductor chat, named by its first session. */
export interface ConductorRouter {
  route(primary: string, chatId: string, message: RoutingMessage, state: RoutingState): Promise<RoutingResult>;
  reroute(primary: string, chatId: string, state: RoutingState): Promise<readonly RoutingMove[]>;
  /** Holds the chat's target from `#N` (refusals: `target_unknown`, `target_closed`, `target_hidden`). */
  target(primary: string, chatId: string, request: TargetRequest): Promise<TargetResult>;
  /**
   * Moves a session between single and owner (`owner-detach|owner-join`, 사용자님 2026-12-05): the same session leaves the
   * chat as a single or joins it with the next number. Refusals: `owner_busy`, `owner_unknown`, `owner_member`,
   * `owner_has_owners`, `owner_not_single`, `owner_primary`, `owner_limit_reached`.
   */
  move?(transition: SessionMove, primary: string, session: string): Promise<SessionMoveResult>;
}

export type SessionMove = "detach" | "join";

/** The plugin's answer to a move: the number the session had (detach) or got (join); whether the held target went to `#0`. */
export interface SessionMoveResult { readonly number?: string; readonly targetCleared?: boolean }

/** The plugin router over its CLI (`conductor_queue.py`). */
export function pluginRouter(command: LedgerCommand): ConductorRouter {
  const call = async (args: readonly string[]): Promise<Record<string, unknown>> => {
    const { exitCode, stdout, stderr } = await command(args);
    let document: Record<string, unknown> | undefined;
    try { document = JSON.parse(stdout.trim()) as Record<string, unknown>; } catch { document = undefined; }
    const error = document?.kind === "error" ? document.error as { code?: unknown; message?: unknown } | undefined : undefined;
    if (error) throw new RoutingRefusal(String(error.code ?? "routing_error"), String(error.message ?? error.code ?? "routing refused"));
    if (exitCode !== 0 || !document) throw new Error(`conductor_queue.py ${args[0]} failed: ${(stderr || stdout).trim().slice(0, 400)}`);
    return document;
  };
  const common = (primary: string, chatId: string, state: RoutingState) =>
    ["--agent", primary, "--chat-id", chatId, "--state-json", JSON.stringify(state)];
  return {
    route: async (primary, chatId, message, state) => {
      const document = await call(["route", ...common(primary, chatId, state), "--input-json", JSON.stringify(message), "--enqueue"]);
      return { decision: document.decision as RoutingDecision,
        ...(document.enqueued ? { enqueued: document.enqueued as RoutingResult["enqueued"] } : {}) };
    },
    reroute: async (primary, chatId, state) => {
      const document = await call(["reroute", ...common(primary, chatId, state)]);
      return Array.isArray(document.moved) ? document.moved as RoutingMove[] : [];
    },
    target: async (primary, chatId, request) => {
      const given = "text" in request ? ["--text", request.text, ...(request.messageId ? ["--message-id", request.messageId] : [])]
        : ["--number", String(request.number)];
      const document = await call(["target", "--agent", primary, "--chat-id", chatId, ...given]);
      const held = document.target as { agentId?: unknown; number?: unknown } | null | undefined;
      return { directive: document.directive === true, body: typeof document.body === "string" ? document.body : "",
        ...(held && typeof held.agentId === "string" && typeof held.number === "string" ? { target: { agentId: held.agentId, number: held.number } } : {}) };
    },
    move: async (transition, primary, session) => {
      const document = await call([transition === "detach" ? "owner-detach" : "owner-join", "--agent", primary, "--session", session, "--actor", "human"]);
      return { ...(typeof document.number === "string" ? { number: document.number } : {}), ...(document.targetCleared === true ? { targetCleared: true } : {}) };
    }
  };
}

/** The routing input of one message; the execution carries the router model (`agentModels.router`) it was sent with. */
export function routingMessage(text: string, attachments: readonly AttachmentReference[], execution: ExecutionOptions,
  dispatchId: string, secure = false): RoutingMessage {
  return { text, dispatchId, attachments, execution,
    ...(execution.messageId ? { messageId: execution.messageId } : {}),
    ...(execution.sessionTarget ? { sessionTarget: execution.sessionTarget } : {}),
    ...(execution.newSession ? { newSession: true } : {}),
    ...(execution.interviewTarget ? { interviewTarget: execution.interviewTarget } : {}),
    ...(execution.ownerWork ? { ownerWork: true } : {}),
    ...(execution.goalMode === true ? { goalMode: true } : {}),
    ...(execution.documentContext ? { documentContext: execution.documentContext } : {}),
    ...(execution.mentionGroup?.length ? { mentions: execution.mentionGroup } : {}),
    ...(secure ? { secure: true } : {}) };
}

/** Whether the plugin chose an existing session (its router, a tab, a number) or placed the message on a free or new one. */
export function routingSelection(decision: RoutingDecision): "existing" | "new" {
  return decision.method === "primary-idle" || decision.method === "sessionsFull" || decision.method === "new" ? "new" : "existing";
}

/** The fallback a decision took when its router could not answer. */
export function routingFallback(decision: RoutingDecision): "router-stalled" | "router-unavailable" | undefined {
  const method = decision.requested ?? decision.method;
  return method === "fallback-stalled" ? "router-stalled" : method === "fallback-unavailable" ? "router-unavailable" : undefined;
}

/** The model a message's routing asks, for the chat's "routing with <model>" line. */
export function routerModel(execution: ExecutionOptions): string | undefined {
  return execution.agentModels?.router?.model ?? execution.model;
}
