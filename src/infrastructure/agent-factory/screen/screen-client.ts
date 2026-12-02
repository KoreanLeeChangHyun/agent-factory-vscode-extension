/**
 * Reads the plugin's screen snapshots (docs/skills/design-plugin-extension-boundary, "화면 스냅숏 계약"). The plugin
 * writes them under the project's runtime `screen/` directory; this is the only extension code that reads them.
 * Unit E4 reads conversation pages and the agent snapshot's history fields, unit E2 its open decision; unit E3 adds the
 * agent and events kinds.
 *
 * A read takes the files as they are when the agent snapshot is current: present, of a version this extension draws,
 * within its `freshUntil`, and with no pending change mark (`.changes/agent.<id>`, left by every state write until the
 * plugin publishes it). A conversation page is kept under the agent snapshot's `historyBasis`, so a page found there is
 * current. Otherwise the plugin writes it (`screen.py history`), which also brings the agent snapshot up to date.
 */
import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { SCREEN_SCHEMA_VERSIONS, type AgentDecisionFields, type AgentHistoryFields, type HistoryConversation, type HistorySnapshot } from "../../../common/types/screen-snapshot";
import type { DecisionVerdict } from "../../../common/types/decision";
import { isMissingFile, readManagedBytes } from "../runtime/managed-files";

/** What the client needs from its owner: run `screen.py` with the project binding, and the project's screen directory. */
export interface ScreenPorts {
  run(args: readonly string[]): Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }>;
  root(): Promise<string>;
}

/** One history page: a conversation (`current`, `none` or an ID), the run it ends before, and its size (none: all). */
export interface HistoryPageRequest {
  readonly conversation: string;
  readonly before?: string;
  readonly limit?: number;
}

/** The agent snapshot fields this client reads. */
type AgentSnapshot = AgentHistoryFields & AgentDecisionFields;
type Compatibility = "current" | "previous" | "unsupported";
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
/** Rereads when another window replaced the page between its write and this read. */
const ATTEMPTS = 3;
/** The plugin's history basis and page key (contracts/screen.py PAGE_TOKEN). */
const PAGE_TOKEN = /^[0-9a-f]{16,64}$/;

/** Whether this extension draws a snapshot: its kind's current or previous schema version. */
export function compatibility(document: Record<string, unknown>): Compatibility {
  const current = SCREEN_SCHEMA_VERSIONS[document.kind as keyof typeof SCREEN_SCHEMA_VERSIONS];
  const version = document.schemaVersion;
  if (current === undefined || typeof version !== "number" || !Number.isSafeInteger(version)) return "unsupported";
  if (version === current) return "current";
  return version === current - 1 && version >= 1 ? "previous" : "unsupported";
}

/** The file name of one conversation page request (the plugin's `contracts.screen.page_key`). */
export function pageKey(request: HistoryPageRequest): string {
  const text = `${request.conversation}\n${request.before ?? ""}\n${request.limit === undefined ? "all" : request.limit}`;
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 24);
}

function historySnapshot(value: unknown, agentId: string): HistorySnapshot {
  const document = record(value);
  if (!document || document.kind !== "history" || document.agentId !== agentId) throw new Error("Invalid conversation history snapshot.");
  if (compatibility(document) === "unsupported") {
    throw new Error("The conversation history snapshot has a schema version this extension cannot show. Update Agent Factory.");
  }
  const page = record(document.page);
  if (!Number.isSafeInteger(document.revision) || !Array.isArray(document.entries) || !page
      || !document.entries.every(entry => typeof record(entry)?.runId === "string")) {
    throw new Error("Invalid conversation history snapshot.");
  }
  return document as unknown as HistorySnapshot;
}

/** The page the snapshot holds is the one requested (another window may have written another page meanwhile). */
function matches(snapshot: HistorySnapshot, request: HistoryPageRequest): boolean {
  const selected = snapshot.conversation;
  if (!selected) return false;
  const conversation = request.conversation === "current" ? selected.current : request.conversation === "none" ? null : request.conversation;
  return selected.id === conversation && snapshot.page.before === (request.before ?? null)
    && snapshot.page.limit === (request.limit ?? null);
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse((await readManagedBytes(path, Infinity)).toString("utf8"));
}

export class ScreenClient {
  /** History pages the plugin writes for one agent: this window asks for them one at a time. */
  private readonly pending = new Map<string, Promise<unknown>>();

  public constructor(private readonly ports: ScreenPorts, private readonly now: () => number = Date.now) {}

  /** One page of an agent's conversation: read as it is when current, else written by `screen.py history` first. */
  public async history(agentId: string, request: HistoryPageRequest): Promise<HistorySnapshot> {
    const shown = await this.currentAgent(agentId);
    if (shown && typeof shown.historyBasis === "string" && PAGE_TOKEN.test(shown.historyBasis)) {
      const page = await this.storedPage(agentId, shown.historyBasis, request);
      if (page) return page;
    }
    return this.queued(agentId, () => this.writtenPage(agentId, request));
  }

  /** The agent's earlier conversations, newest first, from the agent snapshot (brought up to date by `screen.py refresh`
   * when it is not current). */
  public async conversations(agentId: string): Promise<readonly HistoryConversation[]> {
    const shown = await this.refreshedAgent(agentId, document => Array.isArray(document.conversations));
    if (!shown || !Array.isArray(shown.conversations)) throw new Error("The agent's conversation list is not available. Try again.");
    return shown.conversations;
  }

  /**
   * The agent's open decision as the plugin judges it (unit E2): the run whose decision the agent's next message answers
   * (`openDecision.actions.canAnswer` allowed `via: send`) and whether one click may approve it (`canApprove`). Undefined
   * when no decision is open, or when the open one is answered elsewhere (a task loop, `via: loop`).
   */
  public async decision(agentId: string): Promise<DecisionVerdict | undefined> {
    const shown = await this.refreshedAgent(agentId, document => "openDecision" in document);
    if (!shown || !("openDecision" in shown)) throw new Error("The agent's open decision is not available. Try again.");
    const open = record(shown.openDecision);
    const actions = record(open?.actions);
    const answer = record(actions?.canAnswer), approve = record(actions?.canApprove);
    if (!open || typeof open.runId !== "string" || answer?.allowed !== true || answer.via !== "send") return undefined;
    return { runId: open.runId, canApprove: approve?.allowed === true };
  }

  /** The current agent snapshot when it has the fields asked for; otherwise `screen.py refresh` writes it first. */
  private async refreshedAgent(agentId: string, has: (document: AgentSnapshot) => boolean): Promise<AgentSnapshot | undefined> {
    const shown = await this.currentAgent(agentId);
    if (shown && has(shown)) return shown;
    const output = await this.queued(agentId, () => this.ports.run(["refresh", "--agent", agentId, "--force"]));
    let result: Record<string, unknown> | undefined;
    try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
    if (output.exitCode !== 0 || result?.kind !== "screen-refresh") {
      const error = record(result?.error);
      throw new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid screen refresh response.");
    }
    return this.currentAgent(agentId);
  }

  /** The agent snapshot when it is current; undefined when it is missing, behind, past its freshUntil or of another version. */
  private async currentAgent(agentId: string): Promise<AgentSnapshot | undefined> {
    const root = await this.ports.root();
    try {
      await lstat(join(root, ".changes", `agent.${agentId}`));
      return undefined; // A state write the plugin has not published yet.
    } catch (error) { if (!isMissingFile(error)) return undefined; }
    let document: Record<string, unknown> | undefined;
    try { document = record(await readJson(join(root, "agents", `${agentId}.json`))); } catch { return undefined; }
    if (!document || document.kind !== "agent" || document.agentId !== agentId || compatibility(document) === "unsupported") return undefined;
    const fresh = typeof document.freshUntil === "string" ? Date.parse(document.freshUntil) : undefined;
    if (fresh !== undefined && !(fresh >= this.now())) return undefined;
    return document as unknown as AgentSnapshot;
  }

  /** A page already kept under the agent's current history basis, or undefined. */
  private async storedPage(agentId: string, basis: string, request: HistoryPageRequest): Promise<HistorySnapshot | undefined> {
    const path = join(await this.ports.root(), "history", agentId, basis, `${pageKey(request)}.json`);
    try {
      const page = historySnapshot(await readJson(path), agentId);
      return page.basis === basis && matches(page, request) ? page : undefined;
    } catch { return undefined; }
  }

  private queued<T>(agentId: string, read: () => Promise<T>): Promise<T> {
    const next = (this.pending.get(agentId) ?? Promise.resolve()).catch(() => undefined).then(read);
    this.pending.set(agentId, next);
    void next.catch(() => undefined).finally(() => { if (this.pending.get(agentId) === next) this.pending.delete(agentId); });
    return next;
  }

  private async writtenPage(agentId: string, request: HistoryPageRequest): Promise<HistorySnapshot> {
    const args = ["history", "--agent", agentId, "--conversation", request.conversation, ...(request.before ? ["--before", request.before] : []),
      ...(request.limit === undefined ? ["--all"] : ["--limit", String(request.limit)])];
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const output = await this.ports.run(args);
      let result: Record<string, unknown> | undefined;
      try { result = record(JSON.parse(output.stdout)); } catch { result = undefined; }
      if (output.exitCode !== 0 || result?.kind !== "screen-history") {
        const error = record(result?.error);
        throw new Error(typeof error?.message === "string" ? error.message : output.stderr.trim() || "Invalid conversation history response.");
      }
      const folder = join(await this.ports.root(), "history", agentId) + sep;
      if (typeof result.path !== "string" || !resolve(result.path).startsWith(folder) || !Number.isSafeInteger(result.revision)) {
        throw new Error("Invalid conversation history response.");
      }
      let snapshot: HistorySnapshot;
      try { snapshot = historySnapshot(await readJson(resolve(result.path)), agentId); }
      catch (error) { if (isMissingFile(error)) continue; throw error; } // A newer basis removed it meanwhile.
      if (snapshot.revision >= (result.revision as number) && matches(snapshot, request)) return snapshot;
    }
    throw new Error("The conversation history page changed while it was read. Try again.");
  }
}
