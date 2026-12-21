/**
 * The chat's Claude Code permission mode and the Human's answers to approval and plan cards (design-main-chat 26).
 * The mode is the chat's own (kept on the panel and in the runtime session); the VS Code setting is the default for new
 * chats. The former `agentFactory.mainChat.executionMode` setting moves once to its nearest mode (design 26.2).
 */
import * as vscode from "vscode";
import { localize } from "../../../../common/localization";
import { executionModeForPermission, isPermissionMode, permissionModeOf, type PermissionMode } from "../../../../common/permission-modes";
import type { PermissionsClientMessage } from "../../../../protocol/features/permissions";
import type { ManagedPanel } from "../panels/managed-panel";
import type { PanelHost } from "../panels/panel-host";

const SECTION = "agentFactory.mainChat";

/** The default mode of a new chat: the saved setting, else a saved former execution permission, else `default`. */
export function defaultPermissionMode(): PermissionMode {
  const configuration = vscode.workspace.getConfiguration?.(SECTION);
  const saved = configuration?.get<string>("permissionMode");
  if (configuration?.inspect?.("permissionMode")?.globalValue !== undefined && isPermissionMode(saved)) return saved;
  const legacy = permissionModeOf(configuration?.inspect?.("executionMode")?.globalValue);
  if (legacy) {
    void Promise.resolve(configuration?.update("permissionMode", legacy, vscode.ConfigurationTarget.Global)).catch(() => undefined);
    return legacy;
  }
  return isPermissionMode(saved) ? saved : "default";
}

/** The mode the chat shows: its own choice, the runtime session's last mode, or the default. */
export function panelPermissionMode(managed: ManagedPanel, sessionMode?: PermissionMode): PermissionMode {
  return managed.permissionMode ?? sessionMode ?? defaultPermissionMode();
}

export async function selectPermissionMode(host: Pick<PanelHost, "post">, managed: ManagedPanel, mode: PermissionMode): Promise<void> {
  if ((managed.state.role ?? "main") !== "main") return;
  // The next message runs in the new mode; a running or queued one keeps the mode it was sent with.
  managed.permissionMode = mode;
  managed.executionMode = executionModeForPermission(mode);
  managed.executionModeExplicit = true;
  await vscode.workspace.getConfiguration(SECTION).update("permissionMode", mode, vscode.ConfigurationTarget.Global);
  await host.post(managed.panel, { type: "permission.updated", mode });
}

type RunAncestry = { latestRunInfo?(agentId: string, runId?: string): Promise<{ readonly parentAgentId?: string; readonly parentRunId?: string }>;
  chatSessionIds?(primaryAgentId: string): Promise<readonly string[]> };

/**
 * Whether a run was started by this chat: by one of its sessions (its primary or an internal `-cN` one), directly or
 * through the helpers in between (a nested helper's request, design-main-chat 26.6). Each step is the run's recorded
 * parent; a loop in the records ends the walk.
 */
export async function startedByChat(client: RunAncestry, owner: string, agentId: string, runId: string): Promise<boolean> {
  if (!client.latestRunInfo) return false;
  const sessions = new Set(await client.chatSessionIds?.(owner).catch(() => undefined) ?? [owner]);
  sessions.add(owner);
  const seen = new Set<string>();
  let current: { agentId: string; runId?: string } = { agentId, runId };
  while (!seen.has(current.agentId)) {
    seen.add(current.agentId);
    const run = await client.latestRunInfo(current.agentId, current.runId);
    if (!run.parentAgentId) return false;
    if (sessions.has(run.parentAgentId)) return true;
    current = { agentId: run.parentAgentId, ...(run.parentRunId ? { runId: run.parentRunId } : {}) };
  }
  return false;
}

/** Sends one decision to its run; only this chat's own runs and the runs its helpers (and theirs) started are answered here. */
export async function respondPermission(host: Pick<PanelHost, "post" | "connectPanelRuntime">, managed: ManagedPanel,
  message: Extract<PermissionsClientMessage, { type: "permission.respond" }>): Promise<void> {
  const fail = (text: string) => host.post(managed.panel, { type: "permission.failed", requestId: message.requestId, text });
  const connection = await host.connectPanelRuntime(managed);
  if (!connection.available) { await fail(connection.diagnostic); return; }
  const owner = managed.state.agentId;
  try {
    if (message.agentId !== owner && (!owner || !await startedByChat(connection.client, owner, message.agentId, message.runId))) {
      await fail(localize("permission.respond.foreign")); return;
    }
    if (!connection.client.respondPermission) { await fail(localize("permission.mode.unsupported")); return; }
    await connection.client.respondPermission(message.agentId, message.runId, message.requestId, message.decision, message.message, message.answers);
  } catch (error) {
    const text = (error as { message?: unknown } | undefined)?.message;
    await fail(typeof text === "string" ? text : String(error));
  }
}
