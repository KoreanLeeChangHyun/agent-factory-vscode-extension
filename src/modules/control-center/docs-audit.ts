import type { DocsAuditAction, DocsAuditRecord, DocsAuditSchedule, DocsAuditView } from "../../common/types/docs-audit";
import { forgetProjectEntries, type OldKeyStore } from "../../common/stored-names";

/** The plugin calls the documents check needs, from the project's runtime client. */
export interface DocsAuditClient {
  docsAudit?(action: DocsAuditAction, payload: Record<string, unknown>): Promise<DocsAuditView>;
  messageAcceptances?(ids: readonly string[], mainAgentId?: string): Promise<Record<string, { readonly agentId: string; readonly runId: string }>>;
  status(agentId: string, runId: string): Promise<{ readonly status: string }>;
}

export interface DocsAuditPorts {
  client(root: string): Promise<DocsAuditClient | undefined>;
  /** Workspace state, holding the schedule and records the extension stored before unit E10 until the plugin has them. */
  kept(): OldKeyStore | undefined;
  /** The projects this workspace's chats belong to; the old schedule was one for all of them. */
  projects(): readonly string[];
  documentsChanged(root: string): void;
}

/** A Main chat that may receive a due check. */
export interface DocsAuditCandidate { readonly panelId: string; readonly root: string }

const OFF: DocsAuditSchedule = { interval: "off" };
/** The extension's stored schedule (one per workspace) and records (per project) before unit E10. */
const KEPT_SCHEDULE_KEY = "agentFactory.mainChat.docsAudit", KEPT_RECORDS_KEY = "agentFactory.mainChat.docsAudit.records";
const LANGUAGES = ["en", "ko"] as const;

/**
 * The periodic documents check (refactoring unit E10, K26). The plugin keeps the schedule, decides whether a check is
 * due, words the request and records the checks (`experience.py docs-audit*`, unit P16). The extension keeps only the
 * timer that asks, the offer to one idle Main chat, and the display of the records.
 */
export class DocsAudit {
  private readonly views = new Map<string, DocsAuditView>();
  private readonly imported = new Set<string>();
  /** Projects whose import the plugin answered: it holds their record, taken now or before. */
  private readonly confirmed = new Set<string>();
  /** The chat a due check was offered to; only its send is recorded as the check. */
  private offeredTo?: string;
  private offeredAt = 0;

  public constructor(private readonly ports: DocsAuditPorts) {}

  /** The last schedule read for the project; off until the plugin answered once. */
  public schedule(root: string | undefined): DocsAuditSchedule & { readonly lastRunAt?: number } {
    const view = root ? this.views.get(root) : undefined;
    return view ? { ...view.schedule, ...(typeof view.lastRunAt === "number" ? { lastRunAt: view.lastRunAt } : {}) } : OFF;
  }

  /** The plugin's current view, after the extension's earlier records were handed over once per project. */
  public async view(root: string, language?: string): Promise<DocsAuditView | undefined> {
    const client = await this.ports.client(root).catch(() => undefined);
    if (!client?.docsAudit) return undefined;
    if (!this.imported.has(root)) {
      const kept = this.ports.kept(), schedule = kept?.get<unknown>(KEPT_SCHEDULE_KEY);
      const records = kept?.get<Record<string, readonly DocsAuditRecord[]>>(KEPT_RECORDS_KEY)?.[root] ?? [];
      if (schedule || records.length) {
        const answer = await client.docsAudit("docs-audit-import", { ...(schedule ? { schedule } : {}), records });
        // `imported` true or false: the plugin holds the project's record, so the old entries go (사용자님 2026-12-03,
        // message 8a5f46ba). A failed removal leaves them for the next start.
        if (typeof answer.imported === "boolean") {
          this.confirmed.add(root);
          await this.forgetKept(kept, root).catch(() => undefined);
        }
      }
      this.imported.add(root);
    }
    return this.remember(root, await client.docsAudit("docs-audit", language ? { language } : {}));
  }

  public async set(root: string, schedule: DocsAuditSchedule): Promise<DocsAuditSchedule> {
    const client = await this.ports.client(root);
    if (!client?.docsAudit) throw new Error("The documents check is unavailable in this runtime");
    this.offeredTo = undefined;
    this.offeredAt = 0;
    return this.remember(root, await client.docsAudit("docs-audit-set", { ...schedule })).schedule;
  }

  /**
   * The chat to offer a due check to, with the request text in both languages (the chat sends it in its own), at
   * most once per the plugin's check interval. The chat that was offered one keeps it until it sends it.
   */
  public async offer(candidates: readonly DocsAuditCandidate[], activePanelId: string | undefined, now: number)
    : Promise<{ readonly panelId: string; readonly requests: Readonly<Record<string, string>> } | undefined> {
    const target = candidates.find(item => item.panelId === this.offeredTo) ?? candidates.find(item => item.panelId === activePanelId) ?? candidates[0];
    if (!target) return undefined;
    const view = await this.view(target.root);
    if (!view?.due || now - this.offeredAt < view.checkIntervalMs) return undefined;
    const requests: Record<string, string> = { [LANGUAGES[0]]: view.request };
    const client = await this.ports.client(target.root);
    const other = await client?.docsAudit?.("docs-audit", { language: LANGUAGES[1] }).catch(() => undefined);
    if (other) requests[LANGUAGES[1]] = other.request;
    this.offeredTo = target.panelId;
    this.offeredAt = now;
    return { panelId: target.panelId, requests };
  }

  /** Records a sent check; the plugin refuses one that is not due, so a check is never recorded twice or early. */
  public async record(root: string, panelId: string, agentId: string, messageId: string): Promise<boolean> {
    if (this.views.get(root)?.records.some(record => record.messageId === messageId)) return true;
    if (this.offeredTo !== panelId) return false;
    const client = await this.ports.client(root);
    if (!client?.docsAudit) return false;
    const view = this.remember(root, await client.docsAudit("docs-audit-record", { messageId, agentId }));
    if (view.accepted) this.offeredTo = undefined;
    this.ports.documentsChanged(root);
    return view.accepted === true;
  }

  public async fail(root: string, messageId: string): Promise<void> {
    const client = await this.ports.client(root).catch(() => undefined);
    if (!client?.docsAudit) return;
    this.remember(root, await client.docsAudit("docs-audit-fail", { messageId }));
    this.ports.documentsChanged(root);
  }

  /** The records with each check's run status, resolving message references through the runtime once. */
  public async records(root: string): Promise<readonly DocsAuditRecord[]> {
    const client = await this.ports.client(root).catch(() => undefined);
    // Offline, the records last read stay visible with an unavailable status.
    const view = await this.view(root).catch(() => undefined) ?? this.views.get(root);
    const records = view?.records ?? [];
    if (!client || !records.length) return records.map(record => ({ ...record, status: !record.runId && record.submissionFailed ? "failed" : "unavailable" }));
    const resolved = new Map<string, { agentId: string; runId: string }>();
    const failed = new Set<string>();
    for (const agentId of new Set(records.filter(record => !record.runId).map(record => record.agentId))) {
      try {
        if (!client.messageAcceptances) throw new Error("Message references are unavailable in this runtime");
        const found = await client.messageAcceptances(records.filter(record => !record.runId && record.agentId === agentId).map(record => record.messageId), agentId);
        for (const [id, run] of Object.entries(found)) resolved.set(id, { agentId: run.agentId, runId: run.runId });
      } catch { failed.add(agentId); }
    }
    // Only durable acceptance identities are kept, in the plugin's record; never a status or report text.
    for (const [messageId, run] of resolved) await client.docsAudit?.("docs-audit-accept", { messageId, ...run }).catch(() => undefined);
    return Promise.all(records.map(async record => {
      const accepted = { ...record, ...resolved.get(record.messageId) };
      const status = accepted.runId ? await client.status(accepted.agentId, accepted.runId).then(run => run.status, () => "unavailable")
        : record.submissionFailed ? "failed" : failed.has(record.agentId) ? "unavailable" : "pending";
      return { ...accepted, status };
    }));
  }

  /** The project's old records go; the workspace's old schedule goes once every project it knows has its record. */
  private async forgetKept(kept: OldKeyStore | undefined, root: string): Promise<void> {
    await forgetProjectEntries(kept, [KEPT_RECORDS_KEY], root);
    const known = new Set([...this.ports.projects(), ...Object.keys(kept?.get<Record<string, unknown>>(KEPT_RECORDS_KEY) ?? {})]);
    if (kept?.get(KEPT_SCHEDULE_KEY) !== undefined && [...known].every(project => this.confirmed.has(project))) await kept.update(KEPT_SCHEDULE_KEY, undefined);
  }

  private remember(root: string, view: DocsAuditView): DocsAuditView {
    this.views.set(root, view);
    return view;
  }
}
