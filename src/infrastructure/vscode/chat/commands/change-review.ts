/**
 * Keeping or taking back what one run changed, per file and per hunk (design-main-chat 29.6), and the Human's merge or
 * discard of an owner's helper worktree (29.7).
 *
 * As in the Codex app's review pane (revert a file or a single hunk), Cursor's Keep/Undo and Claude Code's diff review,
 * the answer's change line offers accept and revert per file, and the run's read-only diff editor shows accept and
 * revert above every hunk (CodeLens on the diff's "after" side). The plugin (`exec.py changes --review`) takes back only
 * that run's change; when a later edit overlaps it nothing is written and the merged text with its conflict markers opens
 * beside the current file instead. Every decision is recorded with the run.
 */
import { basename } from "node:path";
import * as vscode from "vscode";
import { localize } from "../../../../common/localization";
import type { RunReviewClientMessage } from "../../../../protocol/features/run-review";
import { CHANGE_SCHEME, changesClient, changeUri, type ChangesClient } from "../helper-changes";
import type { ManagedPanel } from "../panels/managed-panel";
import type { PanelHost } from "../panels/panel-host";

type Host = Pick<PanelHost, "post" | "connectPanelRuntime">;
type Review = Extract<RunReviewClientMessage, { type: "changes.review" }>;
type WorkspaceReview = Extract<RunReviewClientMessage, { type: "helper.workspace" }>;
type Refresh = () => Promise<void>;
interface Hunk { readonly index: number; readonly afterStart: number; readonly decision?: string }
interface FileHunks { readonly hunks: readonly Hunk[]; readonly decision?: string; readonly completed: boolean; readonly binary: boolean }
interface Opened { readonly host: Host; readonly managed: ManagedPanel; readonly agentId: string; readonly runId: string; readonly path: string; readonly refresh: Refresh }

const CONFLICT_SCHEME = "agent-factory-conflict";
const REVIEW_COMMAND = "agentFactory.changes.reviewFromDiff";
/** Diffs whose hunks can be reviewed, by their "after" document; the oldest are dropped first. */
const KEPT_DIFFS = 64;
const opened = new Map<string, Opened>();
const hunkReadings = new Map<string, Promise<FileHunks | undefined>>();
const conflicts = new Map<string, string>();
// Created with the providers on first use, so loading this module needs no VS Code API.
let lensesChanged: vscode.EventEmitter<void> | undefined;

function reasonOf(error: unknown): string {
  const text = (error as { message?: unknown } | undefined)?.message;
  return typeof text === "string" ? text : String(error);
}

async function reviewer(host: Host, managed: ManagedPanel, agentId: string, runId: string): Promise<Required<Pick<ChangesClient, "runChangeReview">>> {
  const runtime = await changesClient(host, managed, agentId, runId);
  if (!runtime.runChangeReview) throw new Error(localize("changes.review.unsupported"));
  return runtime as Required<Pick<ChangesClient, "runChangeReview">>;
}

function register(): void {
  if (lensesChanged) return;
  lensesChanged = new vscode.EventEmitter<void>();
  vscode.workspace.registerTextDocumentContentProvider(CONFLICT_SCHEME, { provideTextDocumentContent: uri => conflicts.get(uri.toString()) ?? "" });
  vscode.languages.registerCodeLensProvider({ scheme: CHANGE_SCHEME }, { onDidChangeCodeLenses: lensesChanged.event, provideCodeLenses: lenses });
  vscode.commands.registerCommand(REVIEW_COMMAND, async (uri: string, decision: "accept" | "revert", hunk?: number) => {
    const diff = opened.get(uri);
    if (diff) await reviewRunChange(diff.host, diff.managed, { type: "changes.review", agentId: diff.agentId, runId: diff.runId, path: diff.path,
      decision, ...(hunk === undefined ? {} : { hunk }) }, diff.refresh);
  });
}

/** A diff the chat opened (`changes.open`): its "after" side gets the accept and revert lenses. */
export function rememberRunDiff(host: Host, managed: ManagedPanel, message: { readonly agentId: string; readonly runId: string; readonly path: string }, refresh: Refresh): void {
  register();
  const key = changeUri(message.agentId, message.runId, message.path, "after").toString();
  opened.delete(key);
  opened.set(key, { host, managed, agentId: message.agentId, runId: message.runId, path: message.path, refresh });
  while (opened.size > KEPT_DIFFS) opened.delete(opened.keys().next().value!);
  hunkReadings.delete(key);
  lensesChanged?.fire();
}

function readHunks(diff: Opened, key: string): Promise<FileHunks | undefined> {
  let reading = hunkReadings.get(key);
  if (!reading) {
    reading = reviewer(diff.host, diff.managed, diff.agentId, diff.runId)
      .then(runtime => runtime.runChangeReview(diff.agentId, diff.runId, diff.path))
      .then(value => value.available === true ? {
        hunks: Array.isArray(value.hunks) ? value.hunks.filter((item): item is Hunk => Boolean(item) && Number.isSafeInteger(item.index) && Number.isSafeInteger(item.afterStart)) : [],
        ...(typeof value.decision === "string" ? { decision: value.decision } : {}),
        completed: value.completed === true, binary: value.binary === true } : undefined, () => undefined);
    hunkReadings.set(key, reading);
  }
  return reading;
}

function lens(line: number, title: string, tooltip: string, args?: readonly unknown[]): vscode.CodeLens {
  const range = new vscode.Range(line, 0, line, 0);
  return new vscode.CodeLens(range, args ? { title, tooltip, command: REVIEW_COMMAND, arguments: [...args] } : { title, tooltip, command: "" });
}

function decided(decision: string | undefined): string | undefined {
  return decision === "accepted" || decision === "reverted" ? localize("changes.review." + decision) : undefined;
}

async function lenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
  const key = document.uri.toString(), diff = opened.get(key);
  if (!diff) return [];
  const found = await readHunks(diff, key);
  if (!found) return [];
  if (!found.completed) return [lens(0, localize("changes.review.running"), localize("changes.review.running.tip"))];
  const result: vscode.CodeLens[] = [];
  const whole = decided(found.decision);
  if (whole) result.push(lens(0, whole, localize("changes.review.decided.tip")));
  else {
    result.push(lens(0, localize("changes.review.file.accept"), localize("changes.review.accept.tip"), [key, "accept"]),
      lens(0, localize("changes.review.file.revert"), localize("changes.review.revert.tip"), [key, "revert"]));
  }
  if (whole || found.binary) return result;
  const last = Math.max(0, document.lineCount - 1);
  for (const hunk of found.hunks) {
    const line = Math.min(hunk.afterStart, last), done = decided(hunk.decision);
    if (done) { result.push(lens(line, done, localize("changes.review.decided.tip"))); continue; }
    result.push(lens(line, localize("changes.review.hunk.accept"), localize("changes.review.accept.tip"), [key, "accept", hunk.index]),
      lens(line, localize("changes.review.hunk.revert"), localize("changes.review.revert.tip"), [key, "revert", hunk.index]));
  }
  return result;
}

/** Shows a revert that overlapped a later edit: the current file beside the merge with its conflict markers. */
async function showConflict(message: Review, value: Record<string, unknown>): Promise<void> {
  register();
  const at = Date.now().toString(36);
  const side = (name: string) => vscode.Uri.from({ scheme: CONFLICT_SCHEME, path: "/" + message.path, query: new URLSearchParams({ side: name, at }).toString() });
  conflicts.set(side("current").toString(), typeof value.current === "string" ? value.current : "");
  conflicts.set(side("merged").toString(), typeof value.merged === "string" ? value.merged : "");
  while (conflicts.size > KEPT_DIFFS) conflicts.delete(conflicts.keys().next().value!);
  await vscode.commands.executeCommand("vscode.diff", side("current"), side("merged"), localize("changes.review.conflict.title", basename(message.path)), { preview: true });
}

/** `changes.review`: keep or take back the run's change to a file or one hunk; the chat's list is read again after it. */
export async function reviewRunChange(host: Host, managed: ManagedPanel, message: Review, refresh: Refresh): Promise<void> {
  const { agentId, runId, path } = message;
  const answer = (status: string, reason?: string) => host.post(managed.panel, { type: "changes.reviewed", agentId, runId, path,
    ...(message.hunk === undefined ? {} : { hunk: message.hunk }), status, ...(reason ? { reason } : {}) });
  try {
    const runtime = await reviewer(host, managed, agentId, runId);
    const value = await runtime.runChangeReview(agentId, runId, path, { decision: message.decision, ...(message.hunk === undefined ? {} : { hunk: message.hunk }) });
    if (value.available !== true) throw new Error(typeof value.reason === "string" ? value.reason : localize("changes.unavailable"));
    const status = typeof value.status === "string" ? value.status : "failed";
    if (status === "conflict") {
      await showConflict(message, value);
      await host.post(managed.panel, { type: "host.notice", level: "warning", text: localize("changes.review.conflict", path) });
    }
    await answer(status);
  } catch (error) {
    await answer("failed", reasonOf(error));
    await host.post(managed.panel, { type: "host.notice", level: "error", text: localize("changes.review.failed", path, reasonOf(error)) });
  }
  hunkReadings.delete(changeUri(agentId, runId, path, "after").toString());
  lensesChanged?.fire();
  await refresh();
}

type WorkspaceClient = { reviewHelperWorkspace?(mainAgentId: string, workAgentId: string, loopId: string, action: "merge" | "discard"): Promise<Record<string, unknown>> };

/** `helper.workspace`: the Human's merge or discard of an owner's helper worktree; the helper list is read again after it. */
export async function reviewHelperWorkspace(host: Host & Pick<PanelHost, "scheduleAgentList">, managed: ManagedPanel, message: WorkspaceReview): Promise<void> {
  const { workAgentId, loopId, action } = message;
  const answer = (status: string, extra: { readonly message?: string; readonly files?: readonly string[] } = {}) =>
    host.post(managed.panel, { type: "helper.workspace.result", workAgentId, loopId, action, status, ...extra });
  try {
    // Discard deletes the helper's branch and uncommitted work, like removing a Claude Code worktree: ask once.
    if (action === "discard") {
      const confirm = localize("helper.workspace.discard");
      if (await vscode.window.showWarningMessage(localize("helper.workspace.discard.confirm"), { modal: true }, confirm) !== confirm) {
        await answer("cancelled");
        return;
      }
    }
    const owner = managed.state.agentId;
    const connection = await host.connectPanelRuntime(managed);
    if (!connection.available) throw new Error(connection.diagnostic);
    const runtime = connection.client as WorkspaceClient;
    if (!owner || !runtime.reviewHelperWorkspace) throw new Error(localize("helper.workspace.unsupported"));
    const snapshot = await runtime.reviewHelperWorkspace(owner, workAgentId, loopId, action);
    const outcome = snapshot.workspaceReview && typeof snapshot.workspaceReview === "object" ? snapshot.workspaceReview as Record<string, unknown> : {};
    const status = typeof outcome.status === "string" ? outcome.status : "failed";
    const files = Array.isArray(outcome.files) ? outcome.files.filter((file): file is string => typeof file === "string").slice(0, 200) : undefined;
    await answer(status, { ...(typeof outcome.message === "string" ? { message: outcome.message.slice(0, 1000) } : {}), ...(files ? { files } : {}) });
  } catch (error) {
    await answer("failed", { message: reasonOf(error).slice(0, 1000) });
  }
  host.scheduleAgentList(managed, true);
}
