/** The per-panel chat state the panel manager and its domain collaborators share. */
import { modelProvider as providerOfModel } from "../../../../modules/composer-settings/index";
import type { AgentRuntimeClient } from "../../../agent-factory/runtime/client/agent-client";
import { type BotContext, LunaBot } from "../../../codex/luna-bot";
import type { ChatPanelState } from "../../../../modules/chat-panels/index";
import { ChatSessionController } from "../../../../modules/chat";
import type { ClientMessage, HostMessage } from "../../../../protocol/messages";
import type { DeployTarget } from "../../../github/deploy-workflows";
import { RunningTitle } from "./running-title";
import * as vscode from "vscode";

export type RuntimeConnection =
  | { readonly available: true; readonly client: AgentRuntimeClient; readonly projectRoot?: string }
  | { readonly available: false; readonly diagnostic: string };

export function modelProvider(model: string | undefined): "codex" | "claude" | "antigravity" | undefined {
  return model ? providerOfModel(model) : undefined;
}

export interface ManagedPanel {
  /** The provider switch last told to the Human in this chat (role → model), so each change is told once. */
  providerSwitchSignature?: string;
  composerReady?: boolean;
  requestReveal?: Extract<import("../../../../protocol/features/control-center").RequestTrackingMessage, { type: "requests.reveal" }>;
  composerReferences?: string[];
  notificationKeys?: Set<string>;
  helperNotificationKeys?: Set<string>;
  notificationRunId?: string;
  initialPrompt?: string;
  contractWorkflows?: readonly Record<string, unknown>[];
  readonly panel: vscode.WebviewPanel;
  state: ChatPanelState;
  readonly subscriptions: vscode.Disposable[];
  readonly imageAttachments: Map<string, number>;
  linkAttachments?: Map<string, import("../../../../modules/control-center").LinkAttachment>;
  imageMutation: Promise<void>;
  convertedImages?: Map<string, string>;
  imageConversions?: Map<string, { root: string; name: string; mediaType: string }>;
  chatSendPreparation: Promise<void>;
  pendingMessageIds?: Set<string>;
  outbox?: import("../../../../modules/chat-queue/index").ChatOutbox;
  outboxKey?: string;
  queueReconciliation?: Promise<void>;
  startedMessages?: Extract<HostMessage, { type: "chat.started" }>[];
  controller?: ChatSessionController;
  runtimeClient?: AgentRuntimeClient;
  controllerInitialization?: Promise<void>;
  queueResumeInFlight?: boolean;
  sessionTransition?: Promise<void>;
  worktree?: import("../../../agent-factory/runtime/client/agent-client").ConversationWorktree;
  deployTarget?: { readonly root: string; readonly target: DeployTarget };
  deployPolling?: boolean;
  disposed?: boolean;
  /** The role the view last reported for the tab icon; unset until the view initializes. */
  /** The chat waits for the Human's answer (the view reports it); the tab shows the asking dot. */
  tabAsking?: boolean;
  /** A run ended while the tab was not active; cleared when the tab becomes active. */
  tabUnseen?: boolean;
  /** Whether the tab showed loading at the last refresh, to see a run end. */
  tabWasLoading?: boolean;
  executionModeExplicit?: boolean;
  /** The chat's Claude Code permission mode (design-main-chat 26); its sandbox ceiling is `executionMode`. */
  permissionMode?: import("../../../../common/permission-modes").PermissionMode;
  executionMode?: import("../../../agent-factory/runtime/client/agent-client").ExecutionMode;
  themeRevision?: number;
  themeSignature?: string;
  themeReady?: boolean;
  themeTimer?: NodeJS.Timeout;
  agentRefreshTimer?: NodeJS.Timeout;
  lastAgentRefreshAt?: number;
  agentRefreshInFlight?: boolean;
  activeChildRuns?: readonly { readonly status: string }[];
  /** A report or continuation is being taken from a session ledger now (unit E7). */
  backgroundContinuation?: boolean;
  /** The chat's sessions whose ledger received reports the plugin queued and this chat has not taken yet. */
  reportsWaiting?: Set<string>;
  /** Whether this binding looked for deliveries its sessions' ledgers still list. */
  reportsSeeded?: boolean;
  branchRefreshTimer?: NodeJS.Timeout;
  branchRefreshStarted?: boolean;
  runningTitle?: RunningTitle;
  /** The session whose number the tab title shows already. */
  numberedAgent?: string;
  lunaBot?: LunaBot;
  botContext?: BotContext;
}

/** Sends one host message to a chat panel; disposed panels are ignored by the owner. */
export type PostMessage = (panel: vscode.WebviewPanel, message: HostMessage) => Promise<void>;

/** A chat view request narrowed to the given message types. */
export type ClientMessageOf<T extends ClientMessage["type"]> = Extract<ClientMessage, { type: T }>;
