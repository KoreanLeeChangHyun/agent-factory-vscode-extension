import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import type { NoteStore, NoteScope } from "../settings/note-store";
import type { NoteAttachmentStore } from "../attachments/note-attachment-store";

let handoff: Readonly<Record<string, string>> = {};
export function noteHandoffEnvironment(): Readonly<Record<string, string>> { return handoff; }

/** Read-only access to opted-in notes in this Extension Host's global/workspace stores. */
export class NoteBroker {
  private server?: Server;
  private starting?: Promise<void>;
  private token = randomBytes(32).toString("hex");
  private environment: Readonly<Record<string, string>> = {};
  public constructor(private readonly store: () => NoteStore, private readonly attachments: () => NoteAttachmentStore) {}

  public async start(helperPath: string): Promise<void> {
    if (this.server) return;
    if (this.starting) return this.starting;
    this.starting = this.listen(helperPath);
    try { await this.starting; } finally { this.starting = undefined; }
  }

  private async listen(helperPath: string): Promise<void> {
    const server = createServer((request, response) => { void this.handle(request, response); });
    server.requestTimeout = 30_000;
    server.headersTimeout = 10_000;
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => { server.off("error", reject); resolve(); });
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Shared note service did not start");
      this.server = server;
      this.environment = { AGENT_FACTORY_NOTES_URL: `http://127.0.0.1:${address.port}`,
        AGENT_FACTORY_NOTES_TOKEN: this.token, AGENT_FACTORY_NOTES_HELPER: helperPath };
      handoff = this.environment;
    } catch (error) { server.close(); throw error; }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(value));
    };
    const supplied = request.headers.authorization?.replace(/^Bearer /, "") ?? "";
    if (request.method !== "GET" || request.headers.origin || !/^[a-f0-9]{64}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(this.token))) {
      json(403, { error: "Note access is not authorized" }); return;
    }
    try {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const scope = url.searchParams.get("scope");
      if (scope !== "global" && scope !== "workspace") { json(400, { error: "Invalid note scope" }); return; }
      if (url.pathname === "/list") {
        const notes = await this.store().sharedNotes(scope, url.searchParams.get("query") ?? "");
        // No private identifiers, folder catalog or attachment history is exposed.
        json(200, { kind: "reference", notes: notes.map(({ id, title, folder, revision, updatedAt }) =>
          ({ scope, id, title, folder, revision, updatedAt })) });
        return;
      }
      if (url.pathname !== "/read" && url.pathname !== "/attachment") { json(404, { error: "Not found" }); return; }
      const note = await this.store().sharedNote(scope as NoteScope, url.searchParams.get("id") ?? "");
      // Identical results for private, revoked and nonexistent notes, even with a known ID.
      if (!note) { json(404, { error: "Shared note not found" }); return; }
      if (url.pathname === "/read") { json(200, { kind: "reference", scope, note }); return; }
      const attachment = note.attachments?.find(item => item.id === url.searchParams.get("attachmentId"));
      if (!attachment) { json(404, { error: "Shared note attachment not found" }); return; }
      const bytes = await readFile(await this.attachments().file(attachment));
      // Sharing can change while a file is loading; recheck before returning its bytes.
      const current = await this.store().sharedNote(scope, note.id);
      if (!current?.attachments?.some(item => item.id === attachment.id)) {
        json(404, { error: "Shared note attachment not found" }); return;
      }
      response.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
      response.end(bytes);
    } catch {
      json(500, { error: "Shared note could not be read" });
    }
  }

  public dispose(): void {
    this.server?.closeAllConnections();
    this.server?.close();
    this.server = undefined;
    if (handoff === this.environment) handoff = {};
    this.token = randomBytes(32).toString("hex");
  }
}
