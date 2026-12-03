/**
 * The control center's documents tab on the host (refactoring unit E10, the control center window's "문서" part): the
 * document list with the documents check records, one document's text pinned to the canonical revision, one linked
 * diagram, the sync and reconcile request, and evidence selection (`experience.py`). The window hands this part the
 * plugin's Documents calls, the read-only library and the documents check records (`DocumentsPort`).
 */
import { localize, localizeIn } from "../../common/localization";
import type { DocsAuditRecord } from "../../common/types/docs-audit";
import { parseDocumentContext, type DocumentContext, type ExperienceAction, type ExperienceInput } from "../../common/types/document-context";
import type { ClientMessage, HostMessage } from "../../protocol/messages";
import type { ArchifyPreview, DocumentGroup, DocumentSource, DocumentText } from "../../protocol/features/control-center";

/** The documents requests this part answers. */
export type DocumentsRequest = Extract<ClientMessage, { type: "docs.sync.request" | "experience.request" | "docs.list.request" | "docs.read.request" | "docs.diagram.request" }>;
const REQUESTS: ReadonlySet<string> = new Set(["docs.sync.request", "experience.request", "docs.list.request", "docs.read.request", "docs.diagram.request"]);

/** The read-only Documents library (the window's document-library.ts). */
export interface DocumentsLibrary {
  list(root: string): Promise<readonly DocumentGroup[]>;
  read(root: string, source: DocumentSource, path: string): Promise<DocumentText>;
  diagram(root: string, source: DocumentSource, path: string): Promise<string>;
}

export interface DocumentsPort {
  /** The plugin's Documents calls; undefined when the viewer is unavailable. */
  documents(): {
    readonly library: DocumentsLibrary;
    experience?(root: string, action: ExperienceAction, input: ExperienceInput): Promise<Record<string, unknown>>;
    sync?(root: string, planId: string, options?: { reconcile?: boolean }): Promise<Record<string, unknown>>;
    stageEvidence?(root: string, title: string, context: DocumentContext): Promise<boolean>;
    diagram(text: string): Promise<ArchifyPreview>;
  } | undefined;
  /** Reads the documents check records; undefined when this host keeps none. */
  audits(): ((root: string) => Promise<readonly DocsAuditRecord[]>) | undefined;
  runResult?(root: string, agentId: string, runId: string): Promise<string>;
}

/** A documents check record's path in the list (the window opens its run result for it). */
export function docsAuditPath(record: DocsAuditRecord): string {
  return `@docs-audit/${encodeURIComponent(record.messageId)}.md`;
}

function auditStatus(record: DocsAuditRecord, language?: string): string {
  const status = record.status ?? "pending";
  if (status === "needs-human-decision") return localizeIn(language, "flow.display.needs-human-decision");
  if (status === "created") return localizeIn(language, "conductorQueue.status.accepted");
  return status === "pending" || status === "unavailable" ? localizeIn(language, `docs.audit.${status}`)
    : localizeIn(language, `conductorQueue.status.${status}`);
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export class DocumentsHost {
  private readonly syncs = new Map<string, Promise<{ data?: Record<string, unknown>; error?: string }>>();

  public constructor(private readonly port: DocumentsPort) {}

  public handles(message: { readonly type: string }): message is DocumentsRequest {
    return REQUESTS.has(message.type);
  }

  /** Answers one request; every reply carries its request ID and goes through `reply` (nothing once the tab closed). */
  public handle(root: string, message: DocumentsRequest, reply: (message: HostMessage) => PromiseLike<unknown>): Promise<void> {
    if (message.type === "experience.request") return this.experience(root, message, reply);
    if (message.type === "docs.sync.request") return this.sync(root, message, reply);
    return this.document(root, message, reply);
  }

  /** The documents check record behind a listed path. */
  public async auditRecord(root: string, path: string): Promise<DocsAuditRecord> {
    const record = (await this.port.audits()?.(root))?.find(item => docsAuditPath(item) === path);
    if (!record) throw new Error("Document check record unavailable");
    return record;
  }

  private async auditText(root: string, path: string, language?: string): Promise<{ text: string }> {
    const record = await this.auditRecord(root, path);
    const text = record.runId ? await this.port.runResult?.(root, record.agentId, record.runId) : undefined;
    return { text: `# ${localizeIn(language, "docs.audit.history")}\n\n${new Date(record.requestedAt).toLocaleString(language)} · ${auditStatus(record, language)}\n\n${text || localizeIn(language, "docs.audit.noResult")}` };
  }

  private async sync(root: string, message: Extract<DocumentsRequest, { type: "docs.sync.request" }>, reply: (message: HostMessage) => PromiseLike<unknown>): Promise<void> {
    // A reconcile writes backups, so it never shares a plain sync that is already running for the project.
    const key = message.reconcile ? root + "\0reconcile" : root;
    let operation = this.syncs.get(key);
    if (!operation) {
      operation = (async () => {
        const documents = this.port.documents();
        try {
          if (!documents?.sync) throw new Error(localize("experience.unavailable"));
          return { data: await documents.sync(root, message.planId, message.reconcile ? { reconcile: true } : undefined) };
        } catch (error) {
          const data = await documents?.experience?.(root, "sync-status", {}).catch(() => undefined);
          return { data, error: errorText(error) };
        }
      })();
      this.syncs.set(key, operation);
    }
    try {
      await reply({ type: "docs.sync.result", requestId: message.requestId, ...await operation });
    } finally {
      if (this.syncs.get(key) === operation) this.syncs.delete(key);
    }
  }

  private async experience(root: string, message: Extract<DocumentsRequest, { type: "experience.request" }>, reply: (message: HostMessage) => PromiseLike<unknown>): Promise<void> {
    try {
      const documents = this.port.documents();
      if (!documents?.experience) throw new Error(localize("experience.unavailable"));
      let data = await documents.experience(root, message.action === "use" ? "select" : message.action, message.input);
      if (message.action === "use") {
        const context = parseDocumentContext(data.documentContext);
        if (!context || typeof data.title !== "string" || !documents.stageEvidence) throw new Error("Invalid evidence selection");
        data = { staged: await documents.stageEvidence(root, data.title, context) };
      }
      await reply({ type: "experience.result", requestId: message.requestId, action: message.action, data });
    } catch (error) {
      await reply({ type: "experience.result", requestId: message.requestId, action: message.action, error: errorText(error) });
    }
  }

  /** Document list, one document's text, or one linked diagram. */
  private async document(root: string, message: Extract<DocumentsRequest, { type: "docs.list.request" | "docs.read.request" | "docs.diagram.request" }>,
    reply: (message: HostMessage) => PromiseLike<unknown>): Promise<void> {
    const type = message.type === "docs.list.request" ? "docs.list" : message.type === "docs.read.request" ? "docs.read" : "docs.diagram";
    const identity = message.type === "docs.list.request" ? {} : { source: message.source, path: message.path };
    try {
      const documents = this.port.documents();
      if (!documents) throw new Error("Document viewer unavailable");
      const library = documents.library;
      const records = message.type === "docs.list.request" ? await this.port.audits()?.(root) ?? [] : [];
      let result = message.type === "docs.list.request" ? { groups: [...await library.list(root), ...(this.port.audits() ? [{ id: "docs-audit", scope: "project", source: "project", base: "@docs-audit",
        entries: records.map(record => ({ source: "project", path: docsAuditPath(record), title: auditStatus(record, message.language),
          files: [], record: true, modified: record.requestedAt })) }] : [])] }
        : message.type === "docs.read.request" ? message.source === "project" && message.path.startsWith("@docs-audit/")
          ? await this.auditText(root, message.path, message.language) : await library.read(root, message.source, message.path)
        : { diagram: await documents.diagram(await library.diagram(root, message.source, message.path)) };
      if (message.type === "docs.read.request" && message.source === "project" &&
          /^docs\/(original|refined|skills|progress|processed|lessons-learned)\//.test(message.path) && documents.experience) {
        // Pin the bytes actually displayed, rather than silently selecting a newer version on click.
        try {
          const evidence = await documents.experience(root, "read", { source: { kind: "document", path: message.path } });
          if (typeof evidence.text !== "string" || typeof evidence.revision !== "string") throw new Error("Invalid canonical document response");
          result = Object.assign({}, result, { text: evidence.text, revision: evidence.revision });
        } catch (error) {
          // Older plugins and non-canonical documents remain readable, but cannot be silently pinned.
          result = Object.assign({}, result, { evidenceError: errorText(error) });
        }
      }
      await reply({ type, requestId: message.requestId, ...identity, ...result } as HostMessage);
    } catch (error) {
      await reply({ type, requestId: message.requestId, ...identity, error: errorText(error) } as HostMessage);
    }
  }
}
