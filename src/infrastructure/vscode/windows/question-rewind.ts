/**
 * Rewinding to a question's checkpoint from the chat (Human 2026-12-08 interview answer 5: "질문마다 체크포인트를 남기고,
 * 그 지점으로 파일과 대화를 되돌릴 수 있게 합니다. 되돌릴 때마다 확인을 묻습니다"). The view only asks; the host previews
 * what would change, asks the Human in a modal dialog every time, and only then rewinds. Each rewind offers its undo,
 * which is confirmed the same way. Snapshots and rewind records stay in the plugin's runtime storage (`rewind.py`).
 */
import * as vscode from "vscode";
import { localize } from "../../../common/localization";
import type { AgentRuntimeClient } from "../../agent-factory/runtime/client/agent-client";
import type { CheckpointRewind, RewindFile, RewindProblem, RewindScope, RewindUndo } from "../../agent-factory/runtime/client/conversations";
import type { ManagedPanel } from "../chat/panels/managed-panel";
import type { PanelHost } from "../chat/panels/panel-host";

export type RewindHost = Pick<PanelHost, "post" | "connectPanelRuntime" | "rememberAgent" | "restoreConversationHistory">;

/** Paths listed in a dialog; the rest are counted. */
const SHOWN = 12;
/** Plugin error codes the Human can act on, in the Human's language; others keep the plugin's text. */
const REASONS: Readonly<Record<string, string>> = {
  rewind_agent_busy: "chat.rewind.reason.busy",
  rewind_checkpoint_missing: "chat.rewind.reason.noCheckpoint",
  edit_target_stale: "chat.rewind.reason.stale",
  goal_active: "chat.rewind.reason.goal",
  rewind_already_undone: "chat.rewind.reason.undone",
  conversation_changed: "chat.rewind.reason.conversationChanged",
  sent_since: "chat.rewind.reason.sentSince",
  not_rewound: "chat.rewind.reason.notRewound"
};

export function rewindReason(problem: RewindProblem | { readonly code?: string; readonly message?: string }): string {
  const key = problem.code ? REASONS[problem.code] : undefined;
  return key ? localize(key) : problem.message || localize("chat.rewind.unavailable");
}

function describe(error: unknown): string {
  const code = (error as { code?: unknown } | undefined)?.code;
  if (typeof code === "string" && REASONS[code]) return rewindReason({ code });
  return error instanceof Error ? error.message : String(error);
}

/** The paths of a dialog, each with what happens to it (A, M or D, as the plugin reports it). */
function listed(files: readonly RewindFile[], labels: "rewind" | "undo"): string[] {
  const lines = files.slice(0, SHOWN).map(file => "  " + file.path + (file.change ? " — " + localize("chat." + labels + ".change." + file.change) : ""));
  return files.length > SHOWN ? [...lines, "  " + localize("chat.rewind.more", files.length - SHOWN)] : lines;
}

function fileLines(files: CheckpointRewind["files"]): string[] {
  if (!files) return [];
  if (files.error) return [localize("chat.rewind.files.unavailable", rewindReason(files.error))];
  const lines = [files.files.length ? localize("chat.rewind.files", files.files.length) : localize("chat.rewind.files.none"), ...listed(files.files, "rewind")];
  if (files.conflicts.length) lines.push("", localize("chat.rewind.conflicts", files.conflicts.length), ...listed(files.conflicts, "rewind"));
  if (files.limitation) lines.push(localize("chat.rewind.limitation"));
  return lines;
}

/** The modal text of a question's rewind and the choices it allows; no choice when nothing can be rewound. */
export function rewindDialog(preview: CheckpointRewind): { readonly detail: string; readonly choices: readonly (readonly [string, RewindScope])[] } {
  const files = preview.files, talk = preview.conversation, lines = fileLines(files);
  if (talk?.error) lines.push("", localize("chat.rewind.conversation.unavailable", rewindReason(talk.error)));
  else if (talk) lines.push("", localize("chat.rewind.conversation", talk.undoneRuns.length));
  const fileReady = Boolean(files && !files.error && files.files.length), talkReady = Boolean(talk && !talk.error);
  if (fileReady || talkReady) lines.push("", localize("chat.rewind.undoable"));
  const choices: (readonly [string, RewindScope])[] = [];
  if (fileReady && talkReady) choices.push([localize("chat.rewind.both"), "both"]);
  if (talkReady) choices.push([localize("chat.rewind.conversationOnly"), "conversation"]);
  if (fileReady) choices.push([localize("chat.rewind.filesOnly"), "files"]);
  return { detail: lines.join("\n"), choices };
}

/** The modal text of a rewind's undo; undefined when it has nothing to put back. */
export function undoDialog(preview: RewindUndo): string | undefined {
  const lines: string[] = [];
  if (preview.files.files.length) lines.push(localize("chat.undo.files", preview.files.files.length), ...listed(preview.files.files, "undo"));
  if (preview.files.conflicts.length) lines.push("", localize("chat.undo.conflicts", preview.files.conflicts.length), ...listed(preview.files.conflicts, "undo"));
  if (preview.conversation.restorable) lines.push("", localize("chat.undo.conversation"));
  else if (preview.conversation.reason && preview.conversation.reason !== "not_rewound") {
    lines.push("", localize("chat.rewind.conversation.unavailable", rewindReason({ code: preview.conversation.reason })));
  }
  return preview.files.files.length || preview.conversation.restorable ? lines.join("\n").trim() : undefined;
}

async function client(host: RewindHost, managed: ManagedPanel, agentId: string | undefined): Promise<{ client: AgentRuntimeClient; owner: string; target: string }> {
  const owner = managed.state.agentId, target = agentId ?? owner;
  if (!owner || !target || (managed.state.role ?? "main") !== "main") throw new Error(localize("chat.rewind.unavailable"));
  const connection = await host.connectPanelRuntime(managed);
  if (!connection.available) throw new Error(connection.diagnostic);
  if (!connection.client.rewindCheckpoint || !connection.client.undoRewind
    || !(await connection.client.chatSessionIds?.(owner) ?? [owner]).includes(target)) throw new Error(localize("chat.rewind.unavailable"));
  const blocked = managed.controller?.conversationChangeBlocked();
  if (blocked) throw new Error(blocked);
  return { client: connection.client, owner, target };
}

/** The chat's question rewind: preview, the Human's confirmation, the rewind and the offer to undo it. */
export async function rewindQuestion(host: RewindHost, managed: ManagedPanel, runId: string, agentId?: string): Promise<void> {
  try {
    const { client: runtime, owner, target } = await client(host, managed, agentId);
    const dialog = rewindDialog(await runtime.rewindCheckpoint!(target, runId, "both", false));
    if (!dialog.choices.length) {
      await vscode.window.showWarningMessage(localize("chat.rewind.nothing"), { modal: true, detail: dialog.detail });
      return;
    }
    const choice = await vscode.window.showWarningMessage(localize("chat.rewind.confirm"), { modal: true, detail: dialog.detail },
      ...dialog.choices.map(([label]) => label));
    const scope = dialog.choices.find(([label]) => label === choice)?.[1];
    if (!scope) return;
    const result = await runtime.rewindCheckpoint!(target, runId, scope, true);
    const conversationId = result.conversation?.conversationId;
    if (conversationId) {
      managed.controller?.conversationChanged();
      if (target === owner) {
        managed.state = { ...managed.state, conversationId };
        await host.rememberAgent(managed.state);
      }
      // The view puts the question back in the composer as its turns leave the timeline.
      await host.post(managed.panel, { type: "conversation.edited", agentId: target, conversationId, undoneRuns: result.conversation?.undoneRuns ?? [], questionRunId: runId });
    }
    if (result.rewindId) void offerUndo(host, managed, target, result.rewindId, result);
  } catch (error) {
    void vscode.window.showErrorMessage(localize("chat.rewind.failed", describe(error)));
  }
}

async function offerUndo(host: RewindHost, managed: ManagedPanel, target: string, rewindId: string, result: CheckpointRewind): Promise<void> {
  const done = localize("chat.rewind.done", result.files?.files.length ?? 0, result.conversation?.undoneRuns.length ?? 0);
  if (await vscode.window.showInformationMessage(done, localize("chat.undo.action")) === localize("chat.undo.action")) {
    await undoQuestionRewind(host, managed, target, rewindId);
  }
}

/** Puts back what one rewind changed, after the Human confirms it. */
export async function undoQuestionRewind(host: RewindHost, managed: ManagedPanel, target: string, rewindId: string): Promise<void> {
  try {
    const { client: runtime, owner } = await client(host, managed, target);
    const detail = undoDialog(await runtime.undoRewind!(target, rewindId, false));
    if (!detail) {
      await vscode.window.showWarningMessage(localize("chat.undo.nothing"), { modal: true });
      return;
    }
    const confirm = localize("chat.undo.confirm.action");
    if (await vscode.window.showWarningMessage(localize("chat.undo.confirm"), { modal: true, detail }, confirm) !== confirm) return;
    const result = await runtime.undoRewind!(target, rewindId, true);
    const conversationId = result.conversation.restored ? result.conversation.conversationId : undefined;
    if (conversationId) {
      managed.controller?.conversationChanged();
      if (target === owner) {
        managed.state = { ...managed.state, conversationId };
        await host.rememberAgent(managed.state);
        await host.post(managed.panel, { type: "conversation.rebound", agentId: owner, conversationId });
      }
      // The restored conversation's turns come back through the ordinary history page.
      await host.restoreConversationHistory(managed, runtime);
    }
    void vscode.window.showInformationMessage(localize("chat.undo.done", result.files.files.length, conversationId ? 1 : 0));
  } catch (error) {
    void vscode.window.showErrorMessage(localize("chat.undo.failed", describe(error)));
  }
}
