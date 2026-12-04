/**
 * The notes screen on the host (refactoring unit 30 lane 5, moved from the control center window): listing, saving and
 * foldering notes, inserting a note into the chat input, accepting a chat's draft, and the attachments' import, preview,
 * open and download. The notes live in VS Code storage (the window's note store); the window hands this part the stores,
 * the file dialogs and the editor (`NotesPort`).
 */
import { join } from "node:path";
import { localize } from "../../common/localization";
import { describeError } from "../../common/diagnostics";
import type { ClientMessage } from "../../protocol/messages";
import type { Note, NoteAttachment, NoteDraft, NoteScope } from "../../protocol/features/notes";

/** The note store the window keeps (infrastructure/vscode/settings/note-store.ts). */
export interface NotesStore {
  list(scope: NoteScope): Promise<Note[]>;
  folders(scope: NoteScope): Promise<string[]>;
  createFolder(scope: NoteScope, folder: string, unique?: boolean): Promise<string>;
  renameEmptyFolder(scope: NoteScope, folder: string, name: string): Promise<string>;
  moveFolder(scope: NoteScope, folder: string, parent: string): Promise<string>;
  save(scope: NoteScope, input: Omit<Note, "updatedAt">): Promise<Note>;
  stage(scope: NoteScope, attachments: readonly NoteAttachment[]): Promise<void>;
  attachment(scope: NoteScope, attachmentId: string): Promise<NoteAttachment | undefined>;
}

/** The attachment files the window keeps (infrastructure/vscode/attachments/note-attachment-store.ts). */
export interface NotesAttachments {
  importFile(source: string): Promise<NoteAttachment>;
  importBytes(name: string, content: Buffer): Promise<NoteAttachment>;
  file(item: NoteAttachment): Promise<string>;
  preview(item: NoteAttachment): Promise<string | undefined>;
  export(item: NoteAttachment, destination: string): Promise<void>;
  discard(item: NoteAttachment): Promise<void>;
}

/** A chat's draft shown in the notes screen, and the chat a note is inserted into. */
export type NotesSelection = { sourceChatId: string; chatTitle: string; draft?: NoteDraft };

/** The notes screen as this part posts to it. */
export interface NotesScreen {
  readonly closed: boolean;
  notesSelection?: NotesSelection;
  notesSource?: string;
  readonly panel: { readonly webview: { postMessage(message: unknown): PromiseLike<boolean> } };
}

export interface NotesPort {
  /** The stores and the chat side; undefined when notes are unavailable. */
  notes(): { readonly store: NotesStore; readonly attachments: NotesAttachments; draftAccepted(sourceChatId: string, draft: NoteDraft): Promise<void> } | undefined;
  /** Appends the text and stages the files in the chat input without sending. */
  insert(root: string, text: string, sourceChatId: string | undefined, files: readonly { readonly path: string; readonly name: string }[]): Promise<void>;
  /** The files the Human picks, as URIs; undefined when cancelled. */
  pickFiles(title: string): Promise<readonly string[] | undefined>;
  /** Whether the host runs on another machine than the UI. */
  remote(): boolean;
  /** The local path of a file URI. */
  uriPath(uri: string): string;
  openFile(path: string): Promise<void>;
  /** A save location the Human picks, starting at `path`; undefined when cancelled. */
  saveAs(path: string): Promise<string | undefined>;
  notice(screen: NotesScreen, error: unknown): Promise<void>;
}

/** The notes requests this part answers. */
export type NotesRequest = Extract<ClientMessage, { type: "notes.list" | "notes.save" | "notes.folder.create" | "notes.folder.rename" | "notes.folder.move" | "notes.insert" | "notes.draft.accepted" }>;
export type NoteAttachmentRequest = Extract<ClientMessage, { type: `notes.attachment.${string}` }>;
const NOTES: ReadonlySet<string> = new Set(["notes.list", "notes.save", "notes.folder.create", "notes.folder.rename", "notes.folder.move", "notes.insert", "notes.draft.accepted"]);
const ATTACHMENTS: ReadonlySet<string> = new Set(["notes.attachment.add", "notes.attachment.import", "notes.attachment.preview", "notes.attachment.open", "notes.attachment.download"]);

export class NotesHost {
  public constructor(private readonly port: NotesPort) {}

  public handles(message: { readonly type: string }): message is NotesRequest | NoteAttachmentRequest {
    return NOTES.has(message.type) || ATTACHMENTS.has(message.type);
  }

  public handle(root: string, center: NotesScreen, message: NotesRequest | NoteAttachmentRequest): Promise<void> {
    return ATTACHMENTS.has(message.type) ? this.noteAttachmentMessage(root, center, message as NoteAttachmentRequest) : this.noteMessage(root, center, message as NotesRequest);
  }

  /** Shows the pending chat draft; a plain selection is delivered once. */
  public async deliverNotesSelection(center: NotesScreen): Promise<void> {
    const selection = center.notesSelection;
    if (!selection || center.closed) return;
    const delivered = await center.panel.webview.postMessage({ type: "control.notes.open", draft: selection.draft, chatTitle: selection.chatTitle });
    if (delivered && !selection.draft && center.notesSelection === selection) center.notesSelection = undefined;
  }

  public async noteMessage(root: string, center: NotesScreen, message: NotesRequest): Promise<void> {
    try {
      const notes = this.port.notes();
      if (!notes) throw new Error("Notes are unavailable");
      const store = notes.store;
      if (message.type === "notes.draft.accepted") {
        const selection = center.notesSelection;
        if (selection?.draft?.id === message.id && selection.draft.scope === message.scope) {
          await notes.draftAccepted(selection.sourceChatId, selection.draft);
          if (center.notesSelection === selection) center.notesSelection = undefined;
        }
      } else if (message.type === "notes.insert") {
        const files: { path: string; name: string }[] = [];
        for (const id of message.attachmentIds ?? []) {
          const attachment = message.scope && await store.attachment(message.scope, id);
          const path = attachment && await notes.attachments.file(attachment).catch(() => undefined);
          if (!attachment || !path) throw new Error(localize("notes.attachment.missing"));
          files.push({ path, name: attachment.name });
        }
        await this.port.insert(root, message.text, center.notesSource, files);
        await center.panel.webview.postMessage({ type: "notes.insert.result", requestId: message.requestId });
      } else if (message.type === "notes.save") {
        const note = await store.save(message.scope, message.note);
        await center.panel.webview.postMessage({ type: "notes.save.result", requestId: message.requestId, scope: message.scope, id: note.id, note });
      } else {
        const folder = message.type === "notes.folder.create" ? await store.createFolder(message.scope, [message.parent, message.name].filter(Boolean).join("/"), true)
          : message.type === "notes.folder.rename" ? await store.renameEmptyFolder(message.scope, message.folder, message.name)
          : message.type === "notes.folder.move" ? await store.moveFolder(message.scope, message.folder, message.parent) : undefined;
        await center.panel.webview.postMessage({ type: "notes.list.result", scope: message.scope, notes: await store.list(message.scope), folders: await store.folders(message.scope),
          ...(message.type === "notes.list" ? { requestId: message.requestId } : { requestId: message.requestId, folder }) });
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (message.type === "notes.insert") await center.panel.webview.postMessage({ type: "notes.insert.result", requestId: message.requestId, error: detail });
      else if (message.type === "notes.save") await center.panel.webview.postMessage({ type: "notes.save.result", requestId: message.requestId, scope: message.scope, id: message.note.id, error: detail });
      else if (message.type !== "notes.draft.accepted") await center.panel.webview.postMessage({ type: "notes.list.result", scope: message.scope, notes: [], error: detail,
        requestId: message.requestId });
      else await this.port.notice(center, error);
    }
  }

  public async noteAttachmentMessage(root: string, center: NotesScreen, message: NoteAttachmentRequest): Promise<void> {
    const result = { type: "notes.attachment.result", requestId: message.requestId, scope: message.scope, id: message.id };
    try {
      const notes = this.port.notes();
      if (!notes) throw new Error("Notes are unavailable");
      const { store, attachments } = notes;
      if (message.type === "notes.attachment.add") {
        // Picked files join the same per-file copy flow as pasted and dropped files.
        const files = await this.port.pickFiles(localize("notes.attach"));
        await center.panel.webview.postMessage({ ...result, ...(files?.length ? { uris: [...files] } : {}) });
        return;
      }
      if (message.type === "notes.attachment.import") {
        let attachment: NoteAttachment;
        if ("uri" in message) {
          // A copied file's URI names a file on the UI machine; a remote Host would read another machine.
          if (message.clipboard && this.port.remote()) throw new Error(localize("notes.attachment.clipboard.remote"));
          attachment = await attachments.importFile(this.port.uriPath(message.uri)).catch((error: unknown) => {
            throw (error as Error | undefined)?.message === "Choose a regular file" ? new Error(localize("notes.attachment.folder")) : error;
          });
        } else attachment = await attachments.importBytes(message.name, Buffer.from(message.data, "base64"));
        try { await store.stage(message.scope, [attachment]); }
        catch (error) { await attachments.discard(attachment).catch(() => undefined); throw error; }
        await center.panel.webview.postMessage({ ...result, attachment });
        return;
      }
      // Staged copies are reachable before the draft that holds them finishes saving.
      const attachment = await store.attachment(message.scope, message.attachmentId);
      if (!attachment) throw new Error("Attachment is unavailable");
      if (message.type === "notes.attachment.preview") {
        await center.panel.webview.postMessage({ ...result, preview: await attachments.preview(attachment) });
        return;
      }
      if (message.type === "notes.attachment.open") await this.port.openFile(await attachments.file(attachment));
      else {
        const destination = await this.port.saveAs(join(root, attachment.name));
        if (destination) await attachments.export(attachment, destination);
      }
      await center.panel.webview.postMessage(result);
    } catch (error) {
      await center.panel.webview.postMessage({ ...result, error: describeError(error) });
    }
  }
}
