/** The per-panel chat state the panel manager and its domain collaborators share. */
import type { AgentRuntimeClient } from "../../agent-factory/runtime/agent-client";
import { type BotContext, LunaBot } from "../../codex/luna-bot";
import type { ChatPanelState } from "../../../modules/chat-panels/index";
import { ChatSessionController } from "../../../modules/chat/session-controller";
import type { ClientMessage, HostMessage } from "../../../protocol/messages";
import type { DeployTarget } from "../../github/deploy-workflows";
import { RunningTitle } from "./running-title";
import * as vscode from "vscode";

export type RuntimeConnection =
  | { readonly available: true; readonly client: AgentRuntimeClient; readonly projectRoot?: string }
  | { readonly available: false; readonly diagnostic: string };

export function modelProvider(model: string | undefined): "codex" | "claude" | "antigravity" | undefined {
  if (!model) return undefined;
  if (model.startsWith("antigravity/") || model.startsWith("gemini-")) return "antigravity";
  return model.startsWith("claude-") ? "claude" : "codex";
}

export interface ManagedPanel {
  /** The session tab list last posted to this chat, so an unchanged list is not posted again. */
  sessionsSignature?: string;
  /** The owner numbers last recorded in this chat's owners' room, so an unchanged table is not written again. */
  ownerNumbersSignature?: string;
  /** Starts idle owners other owners name in the owners' room, within limits (owner-mentions.ts). */
  ownerWaker?: import("../../../modules/chat/owner-mentions").OwnerMentionWaker;
  /** Checks owners' reservations while the chat is open; the last list posted to it. */
  reservationTimer?: ReturnType<typeof setTimeout>;
  reservationWatch?: boolean;
  reservationsSignature?: string;
  /** Owners whose run ended since the last owners' room scan. */
  ownersFinished?: Set<string>;
  /** A pending owners' room scan, so finished runs close together read the room once. */
  ownerScan?: ReturnType<typeof setTimeout>;
  /** Owner sessions whose provider move is running; their model choice waits until it ends. */
  migratingSessions?: Set<string>;
  /** The provider switch last told to the Human in this chat (role → model), so each change is told once. */
  providerSwitchSignature?: string;
  composerReady?: boolean;
  requestReveal?: Extract<import("../../../protocol/request-tracking").RequestTrackingMessage, { type: "requests.reveal" }>;
  composerReferences?: string[];
  notificationKeys?: Set<string>;
  notificationRunId?: string;
  initialPrompt?: string;
  contractWorkflows?: readonly Record<string, unknown>[];
  readonly panel: vscode.WebviewPanel;
  state: ChatPanelState;
  readonly subscriptions: vscode.Disposable[];
  readonly imageAttachments: Map<string, number>;
  linkAttachments?: Map<string, import("./local-links").LinkAttachment>;
  imageMutation: Promise<void>;
  convertedImages?: Map<string, string>;
  imageConversions?: Map<string, { root: string; name: string; mediaType: string }>;
  chatSendPreparation: Promise<void>;
  pendingMessageIds?: Set<string>;
  outbox?: import("../../../modules/chat-queue/index").ChatOutbox;
  outboxKey?: string;
  queueReconciliation?: Promise<void>;
  startedMessages?: Extract<HostMessage, { type: "chat.started" }>[];
  controller?: ChatSessionController;
  semanticSessions?: import("../../codex/semantic-sessions").ChatSemanticSessions;
  semanticActiveRoles?: Set<string>;
  runtimeClient?: AgentRuntimeClient;
  controllerInitialization?: Promise<void>;
  queueResumeInFlight?: boolean;
  sessionTransition?: Promise<void>;
  worktree?: import("../../agent-factory/runtime/agent-client").ConversationWorktree;
  deployTarget?: { readonly root: string; readonly target: DeployTarget };
  deployPolling?: boolean;
  disposed?: boolean;
  /** The role the view last reported for the tab icon; unset until the view initializes. */
  tabRole?: "conductor" | "performer";
  executionModeExplicit?: boolean;
  executionMode?: import("../../agent-factory/runtime/agent-client").ExecutionMode;
  themeRevision?: number;
  themeSignature?: string;
  themeReady?: boolean;
  themeTimer?: NodeJS.Timeout;
  agentRefreshTimer?: NodeJS.Timeout;
  lastAgentRefreshAt?: number;
  agentRefreshInFlight?: boolean;
  activeChildRuns?: readonly { readonly status: string }[];
  backgroundContinuation?: boolean;
  branchRefreshTimer?: NodeJS.Timeout;
  branchRefreshStarted?: boolean;
  runningTitle?: RunningTitle;
  lunaBot?: LunaBot;
  botContext?: BotContext;
}

/** Sends one host message to a chat panel; disposed panels are ignored by the owner. */
export type PostMessage = (panel: vscode.WebviewPanel, message: HostMessage) => Promise<void>;

/** A chat view request narrowed to the given message types. */
export type ClientMessageOf<T extends ClientMessage["type"]> = Extract<ClientMessage, { type: T }>;
