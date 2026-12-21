import { parseAgentPermissions } from "../../../common/types/agent-permissions";
import type { AgentPermissions } from "../../../common/types/agent-permissions";
import { parseAgentFastModes, parseAgentModels, parseModelFastModes, parseWorkProfile } from "../../../common/types/agent-models";
import type { AgentFastModes, AgentModels, ModelFastModes, WorkProfile } from "../../../common/types/agent-models";
import type { BusinessMode } from "../../../common/types/business-mode";
import type { TaskMode } from "../../../common/types/agent-runtime";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";

/** A new owner chat's title (사용자님 2026-12-20: only 담당자 and 보조자 are shown). */
export const PERFORMER_CHAT_TITLE = "담당자";
/** Default titles earlier versions gave an owner chat; a restored chat still titled so takes the current one. */
export const LEGACY_CHAT_TITLES: readonly string[] = ["Main Agent", "수행자", "단독자"];

export interface CapturedAgentRun {
  readonly parentAgentId: string;
  readonly agentId: string;
  readonly runId: string;
  readonly model?: string;
  readonly reasoningEffort?: string;
  readonly workProfile?: WorkProfile;
  /** The run's recorded status and the plugin's judgement when the window opened it; the helper window's header and
   *  status item read them until the window observes the run itself (helper screens L7). */
  readonly status?: string;
  readonly judgement?: { readonly active: boolean; readonly ended: boolean; readonly decisionOpen: boolean };
}

export interface ChatPanelState {
  /** Display snapshot of the selected task run; never a next-send setting. */
  readonly capturedRun?: CapturedAgentRun;
  /** Complete, independent model settings snapshot. */
  readonly agentSettingsVersion?: 1;
  readonly panelId: string;
  readonly title: string;
  readonly agentId?: string;
  readonly conversationId?: string;
  /**
   * Earlier conversations of each session of a conductor chat that the Human reset alone (Human 2026-11-15, message
   * fcda0521), oldest first. The chat's timeline keeps showing them; a whole-chat reset ends them.
   */
  readonly sessionConversations?: Readonly<Record<string, readonly string[]>>;
  /** Original runtime project; a worktree changes the working directory, not this binding. */
  readonly projectRoot?: string;
  readonly role?: "main" | "work" | "verification";
  readonly verifiedWorkRunId?: string;
  readonly model?: string;
  readonly agentModels?: AgentModels;
  readonly modelFastModes?: ModelFastModes;
  readonly agentFastModes?: AgentFastModes;
  readonly agentPermissions?: AgentPermissions;
  readonly reasoning?: "none" | "low" | "medium" | "high" | "xhigh" | "max";
  readonly agentSettingsScope?: "global" | "project" | "chat";
  readonly agentSettingsSet?: string;
  readonly fastMode?: boolean;
  /**
   * The model each owner session of a conductor chat runs on, by session agent ID (Human request 2026-11-09, message
   * 9cc70399). A session without an entry follows the composer's model.
   */
  readonly sessionModels?: Readonly<Record<string, SessionModel>>;
  readonly goalMode?: boolean;
  readonly workLoopMode?: boolean;
  readonly taskMode?: TaskMode;
  readonly businessMode?: BusinessMode;
  readonly maestroMode?: boolean;
  readonly contextUsedTokens?: number;
  readonly contextWindowTokens?: number;
  readonly fiveHourUsedPercent?: number;
  readonly weeklyUsedPercent?: number;
  /** Unix seconds when each account window next refills. */
  readonly fiveHourResetsAt?: number;
  readonly weeklyResetsAt?: number;
}

/** One chosen model with its optional reasoning effort; without an effort the default effort applies. */
export interface ChosenModel {
  readonly model: string;
  readonly reasoningEffort?: ChatPanelState["reasoning"];
}

/** The helper profiles an owner may set apart (Human 2026-11-18, message 85bae0d8); the other helper roles keep the default. */
export const OWNER_HELPER_ROLES = ["work", "workLight"] as const;
export type OwnerHelperRole = typeof OWNER_HELPER_ROLES[number];

/**
 * One owner's own models: its own model (absent: the one it last ran with, or the composer's before its first run) and
 * the models of the helpers it starts (absent: the chat's delegated settings). Human 2026-11-18, messages fa92db87,
 * f5f79959 and 85bae0d8; 2026-11-30 (the composer chooses the Conductor only).
 */
export interface SessionModel {
  readonly model?: string;
  readonly reasoningEffort?: ChatPanelState["reasoning"];
  readonly helpers?: Readonly<Partial<Record<OwnerHelperRole, ChosenModel>>>;
}

function readChosenModel(value: unknown): ChosenModel | undefined {
  if (!isRecord(value)) return undefined;
  const model = readNonEmptyString(value.model);
  if (!model) return undefined;
  const reasoningEffort = readReasoning(value.reasoningEffort);
  return { model, ...(reasoningEffort ? { reasoningEffort } : {}) };
}

/** Stored per-session models: only well-formed entries for valid session identities survive. */
export function readSessionModels(value: unknown): Record<string, SessionModel> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value).flatMap(([agentId, entry]) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(agentId) || !isRecord(entry)) return [];
    const own = readChosenModel(entry);
    const helpers = isRecord(entry.helpers) ? Object.fromEntries(OWNER_HELPER_ROLES.flatMap(role => {
      const chosen = readChosenModel((entry.helpers as Record<string, unknown>)[role]);
      return chosen ? [[role, chosen] as const] : [];
    })) : {};
    if (!own && !Object.keys(helpers).length) return [];
    return [[agentId, { ...own, ...(Object.keys(helpers).length ? { helpers } : {}) }] as const];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export type ComposerPreferences = Pick<
  ChatPanelState,
  "agentPermissions" | "agentModels" | "modelFastModes" | "agentFastModes" | "model" | "reasoning" | "agentSettingsScope" | "agentSettingsSet" | "fastMode" | "goalMode" | "workLoopMode" | "taskMode" | "businessMode" | "maestroMode"
>;

export function createDraftChatState(preferences: ComposerPreferences = {}): ChatPanelState {
  return withDirectSettings({
    panelId: randomUUID(),
    title: PERFORMER_CHAT_TITLE,
    agentSettingsVersion: 1,
    ...JSON.parse(JSON.stringify(preferences)),
    businessMode: "normal",
    maestroMode: false,
    goalMode: false,
    taskMode: "direct",
    workLoopMode: false
  });
}

export function restoreChatState(
  value: unknown,
  preferences: ComposerPreferences = {}
): ChatPanelState {
  if (!isRecord(value)) {
    return createDraftChatState(preferences);
  }

  // A migrated snapshot never reads its parent again, including intentionally empty maps.
  if (value.agentSettingsVersion === 1) preferences = {agentPermissions: preferences.agentPermissions};
  const storedModels = parseAgentModels(value.agentModels);
  const storedTitle = readNonEmptyString(value.title);
  const agentModels = value.agentSettingsVersion === 1 ? storedModels : {
    ...preferences.agentModels,
    ...Object.fromEntries(Object.entries(storedModels ?? {}).map(([role, fields]) =>
      [role, {...preferences.agentModels?.[role as keyof AgentModels], ...fields}]))
  };
  return withDirectSettings({
    ...(value.agentSettingsVersion === 1 ? {agentSettingsVersion: 1 as const} : {}),
    panelId: readNonEmptyString(value.panelId) ?? randomUUID(),
    title: storedTitle !== undefined && LEGACY_CHAT_TITLES.includes(storedTitle) && (value.role ?? "main") === "main"
      ? PERFORMER_CHAT_TITLE : storedTitle ?? PERFORMER_CHAT_TITLE,
    ...(typeof value.projectRoot === "string" && isAbsolute(value.projectRoot) && !value.projectRoot.includes("\0")
      ? { projectRoot: value.projectRoot } : {}),
    ...(readCapturedRun(value.capturedRun, value.agentId) ? { capturedRun: readCapturedRun(value.capturedRun, value.agentId) } : {}),
    ...(readRole(value.role) ? { role: readRole(value.role) } : {}),
    ...(readManagedId(value.verifiedWorkRunId) ? { verifiedWorkRunId: readManagedId(value.verifiedWorkRunId) } : {}),
    ...(readNonEmptyString(value.model)
      ? { model: readNonEmptyString(value.model) }
      : preferences.model ? { model: preferences.model } : {}),
    ...(readReasoning(value.reasoning)
      ? { reasoning: readReasoning(value.reasoning) }
      : preferences.reasoning ? { reasoning: preferences.reasoning } : {}),
    ...((value.agentSettingsScope === "global" || value.agentSettingsScope === "project" || value.agentSettingsScope === "chat")
      ? { agentSettingsScope: value.agentSettingsScope }
      : preferences.agentSettingsScope ? { agentSettingsScope: preferences.agentSettingsScope } : {}),
    ...(readNonEmptyString(value.agentSettingsSet)
      ? { agentSettingsSet: readNonEmptyString(value.agentSettingsSet) }
      : preferences.agentSettingsSet ? { agentSettingsSet: preferences.agentSettingsSet } : {}),
    ...(agentModels && Object.keys(agentModels).length ? {agentModels} : {}),
    ...((parseModelFastModes(value.modelFastModes) ?? preferences.modelFastModes) ? { modelFastModes: parseModelFastModes(value.modelFastModes) ?? preferences.modelFastModes } : {}),
    ...((parseAgentFastModes(value.agentFastModes) ?? preferences.agentFastModes) ? { agentFastModes: parseAgentFastModes(value.agentFastModes) ?? preferences.agentFastModes } : {}),
    ...((parseAgentPermissions(value.agentPermissions) ?? preferences.agentPermissions) ? { agentPermissions: parseAgentPermissions(value.agentPermissions) ?? preferences.agentPermissions } : {}),
    fastMode: typeof value.fastMode === "boolean" ? value.fastMode : preferences.fastMode === true,
    ...(readSessionModels(value.sessionModels) ? { sessionModels: readSessionModels(value.sessionModels) } : {}),
    goalMode: false,
    maestroMode: value.maestroMode === true,
    businessMode: "normal",
    taskMode: "direct",
    workLoopMode: false,
    ...(readCount(value.contextUsedTokens) !== undefined
      ? { contextUsedTokens: readCount(value.contextUsedTokens) }
      : {}),
    ...(readCount(value.contextWindowTokens) !== undefined
      ? { contextWindowTokens: readCount(value.contextWindowTokens) }
      : {}),
    ...(readPercent(value.fiveHourUsedPercent) !== undefined
      ? { fiveHourUsedPercent: readPercent(value.fiveHourUsedPercent) }
      : {}),
    ...(readPercent(value.weeklyUsedPercent) !== undefined
      ? { weeklyUsedPercent: readPercent(value.weeklyUsedPercent) }
      : {}),
    ...(readResetsAt(value.fiveHourResetsAt) !== undefined
      ? { fiveHourResetsAt: readResetsAt(value.fiveHourResetsAt) }
      : {}),
    ...(readResetsAt(value.weeklyResetsAt) !== undefined
      ? { weeklyResetsAt: readResetsAt(value.weeklyResetsAt) }
      : {}),
    ...(readNonEmptyString(value.agentId)
      ? { agentId: readNonEmptyString(value.agentId) }
      : {}),
    ...(readManagedId(value.conversationId)
      ? { conversationId: readManagedId(value.conversationId) }
      : {}),
    ...(readSessionConversations(value.sessionConversations) ? { sessionConversations: readSessionConversations(value.sessionConversations) } : {})
  });
}

/** Stored earlier session conversations: only valid session and conversation identities survive. */
function readSessionConversations(value: unknown): Record<string, readonly string[]> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value).flatMap(([agentId, ids]) => {
    const kept = readManagedId(agentId) && Array.isArray(ids) ? [...new Set(ids.flatMap(id => readManagedId(id) ? [id as string] : []))] : [];
    return kept.length ? [[agentId, kept] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/**
 * A Main chat saved before the direct (performer mode) settings existed starts them from a copy of its own
 * Conductor settings. The copy is part of the restored state, so it is saved with the next change and never
 * re-derived from later Conductor edits (Human request 2026-10-19, message 82b9a0a9).
 */
function withDirectSettings(state: ChatPanelState): ChatPanelState {
  if ((state.role ?? "main") !== "main" || state.agentModels?.direct || !state.model) return state;
  const direct = {
    ...(state.model ? { model: state.model } : {}),
    ...(state.reasoning ? { reasoningEffort: state.reasoning } : {}),
    ...(typeof state.fastMode === "boolean" ? { fast: state.fastMode } : {})
  };
  return { ...state, agentModels: { ...state.agentModels, direct } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function readManagedId(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)
    ? value
    : undefined;
}

export function readReasoning(value: unknown): ChatPanelState["reasoning"] {
  return typeof value === "string" && ["none", "low", "medium", "high", "xhigh", "max"].includes(value)
    ? value as ChatPanelState["reasoning"]
    : undefined;
}

function readRole(value: unknown): ChatPanelState["role"] {
  return typeof value === "string" && ["main", "work", "verification"].includes(value)
    ? value as ChatPanelState["role"]
    : undefined;
}

function readCount(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : undefined;
}

function readResetsAt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function readPercent(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : undefined;
}

export function readCapturedRun(value: unknown, agentId: unknown): CapturedAgentRun | undefined {
  if (!isRecord(value) || value.agentId !== agentId || !readManagedId(value.agentId) || !readManagedId(value.parentAgentId) || !readManagedId(value.runId)) return undefined;
  return { parentAgentId: value.parentAgentId as string, agentId: value.agentId as string, runId: value.runId as string,
    ...(readNonEmptyString(value.model) ? { model: readNonEmptyString(value.model) } : {}),
    ...(readNonEmptyString(value.reasoningEffort) ? { reasoningEffort: readNonEmptyString(value.reasoningEffort) } : {}),
    ...(parseWorkProfile(value.workProfile) ? { workProfile: parseWorkProfile(value.workProfile) } : {}),
    ...(readNonEmptyString(value.status) ? { status: readNonEmptyString(value.status) } : {}),
    ...(readJudgement(value.judgement) ? { judgement: readJudgement(value.judgement) } : {}) };
}

function readJudgement(value: unknown): CapturedAgentRun["judgement"] {
  if (!isRecord(value) || !["active", "ended", "decisionOpen"].every(name => typeof value[name] === "boolean")) return undefined;
  return { active: value.active as boolean, ended: value.ended as boolean, decisionOpen: value.decisionOpen as boolean };
}
