/** Notes (refactoring unit E10, protocol split): the notes window's messages, the note shapes and their field checks. */
import { isRuntimeId } from "../../common/field-checks";
import type * as PromptShortcutStoreTypes from "./composer-settings";

export interface NoteAttachment {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly mediaType: string;
}

export function validNoteAttachment(value: unknown): value is NoteAttachment {
  if (!value || typeof value !== "object") return false;
  const item = value as NoteAttachment;
  return typeof item.id === "string" && /^[a-f0-9-]{36}$/.test(item.id)
    && typeof item.name === "string" && Boolean(item.name) && !/[\/\\\x00-\x1f]/.test(item.name) && item.name !== "." && item.name !== ".."
    && Number.isSafeInteger(item.size) && item.size >= 0 && typeof item.mediaType === "string";
}

export interface Note {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** Only explicit opt-in makes a note available to AI. Missing legacy values are private. */
  readonly shared?: boolean;
  readonly attachments?: readonly NoteAttachment[];
  readonly folder?: string;
  readonly revision: number;
  readonly updatedAt: string;
}

export type NoteScope = "global" | "workspace";

export type NoteDraft = Omit<Note, "updatedAt"> & { readonly scope: NoteScope };

export function validNoteFolder(folder: unknown): folder is string {
  return typeof folder === "string" && (folder === "" || folder.split("/").every(part => Boolean(part.trim()) && part !== "." && part !== ".." && !/[\\\x00-\x1f]/.test(part)));
}

/** The notes messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type NotesClientMessage =
  | { readonly type: "notes.folder.create"; readonly scope: NoteScope; readonly parent: string; readonly name: string; readonly requestId: string }
  | { readonly type: "notes.folder.rename"; readonly scope: NoteScope; readonly folder: string; readonly name: string; readonly requestId: string }
  | { readonly type: "notes.folder.move"; readonly scope: NoteScope; readonly folder: string; readonly parent: string; readonly requestId: string }
  | { readonly type: "notes.list"; readonly requestId?: string; readonly scope: NoteScope }
  | { readonly type: "notes.attachment.add"; readonly scope: NoteScope; readonly id: string; readonly revision: number; readonly requestId: string }
  | ({ readonly type: "notes.attachment.import"; readonly scope: NoteScope; readonly id: string; readonly requestId: string }
    & ({ readonly uri: string; readonly clipboard?: true } | { readonly name: string; readonly size: number; readonly data: string }))
  | { readonly type: "notes.attachment.preview" | "notes.attachment.open" | "notes.attachment.download"; readonly scope: NoteScope; readonly id: string; readonly attachmentId: string; readonly requestId: string }
  | { readonly type: "notes.insert"; readonly text: string; readonly requestId: string; readonly scope?: NoteScope; readonly attachmentIds?: readonly string[] }
  | { readonly type: "notes.draft.accepted"; readonly id: string; readonly scope: NoteScope }
  | { readonly type: "promptShortcuts.list" }
  | { readonly type: "promptShortcuts.save"; readonly shortcut: { readonly id: string; readonly name: string; readonly description?: string; readonly body: string; readonly revision: number } }
  | { readonly type: "promptShortcuts.delete"; readonly id: string; readonly revision: number }
  | { readonly type: "notes.save"; readonly requestId?: string; readonly scope: NoteScope; readonly note: Omit<Note, "updatedAt"> };

/** The notes messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type NotesHostMessage =
  | { readonly type: "promptShortcuts.result"; readonly shortcuts: readonly PromptShortcutStoreTypes.PromptShortcut[];
      readonly action?: "save" | "delete"; readonly id?: string; readonly error?: string; readonly code?: string }
  | { readonly type: "notes.list.result"; readonly folders?: readonly string[]; readonly scope: NoteScope; readonly notes: readonly Note[]; readonly error?: string; readonly requestId?: string; readonly folder?: string }
  | { readonly type: "notes.save.result"; readonly requestId?: string; readonly scope: NoteScope; readonly id: string; readonly note?: Note; readonly error?: string }
  | { readonly type: "notes.attachment.result"; readonly requestId: string; readonly scope: NoteScope; readonly id: string; readonly attachment?: NoteAttachment; readonly uris?: readonly string[]; readonly preview?: string; readonly error?: string }
  | { readonly type: "notes.insert.result"; readonly requestId: string; readonly error?: string }
  | { readonly type: "notes.draft.accepted"; readonly id: string; readonly scope: NoteScope };

/** Validates one notes message (`parseClientMessage` has already checked its type name). */
export function parseNotesMessage(value: Record<string, unknown>): NotesClientMessage | undefined {
  switch (value.type) {
  case "notes.folder.move":
    return (value.scope === "global" || value.scope === "workspace") && isRuntimeId(value.requestId)
      && validNoteFolder(value.folder) && value.folder && validNoteFolder(value.parent)
      ? { type: value.type, scope: value.scope, folder: value.folder, parent: value.parent, requestId: value.requestId } : undefined;
  case "notes.folder.create":
  case "notes.folder.rename": {
    if ((value.scope !== "global" && value.scope !== "workspace") || !isRuntimeId(value.requestId)
      || !validNoteFolder(value.name) || !value.name || value.name.includes("/") || value.name !== value.name.trim()) return undefined;
    if (value.type === "notes.folder.create") {
      return validNoteFolder(value.parent) ? { type: value.type, scope: value.scope, parent: value.parent, name: value.name, requestId: value.requestId } : undefined;
    }
    return validNoteFolder(value.folder) && value.folder ? { type: value.type, scope: value.scope, folder: value.folder, name: value.name, requestId: value.requestId } : undefined;
  }
  case "notes.insert": {
    if (typeof value.text !== "string" || !isRuntimeId(value.requestId)) return undefined;
    if (value.attachmentIds === undefined) return { type: value.type, text: value.text, requestId: value.requestId };
    // Attachment identities only: the Host resolves each one to its managed copy in that scope.
    if ((value.scope !== "global" && value.scope !== "workspace") || !Array.isArray(value.attachmentIds) || !value.attachmentIds.length
      || !value.attachmentIds.every(id => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id))
      || new Set(value.attachmentIds).size !== value.attachmentIds.length) return undefined;
    return { type: value.type, text: value.text, requestId: value.requestId, scope: value.scope, attachmentIds: value.attachmentIds as string[] };
  }
  case "notes.draft.accepted":
    return isRuntimeId(value.id) && (value.scope === "global" || value.scope === "workspace") ? { type: value.type, id: value.id, scope: value.scope } : undefined;
  case "notes.list":
    if ((value.scope !== "global" && value.scope !== "workspace") || (value.requestId !== undefined && !isRuntimeId(value.requestId))) return undefined;
    return { type: value.type, scope: value.scope, ...(value.requestId === undefined ? {} : { requestId: value.requestId as string }) };
  case "notes.attachment.add":
    return (value.scope === "global" || value.scope === "workspace") && isRuntimeId(value.id) && isRuntimeId(value.requestId)
      && Number.isSafeInteger(value.revision) && Number(value.revision) >= 0
      ? { type: value.type, scope: value.scope, id: value.id, revision: Number(value.revision), requestId: value.requestId } : undefined;
  case "notes.attachment.import": {
    if ((value.scope !== "global" && value.scope !== "workspace") || !isRuntimeId(value.id) || !isRuntimeId(value.requestId)) return undefined;
    const reference = { type: value.type, scope: value.scope as "global" | "workspace", id: value.id, requestId: value.requestId };
    if (value.uri !== undefined) {
      // Picked and dropped resources are opened by the Host; clipboard URIs are UI-machine paths.
      if (typeof value.uri !== "string" || value.uri.length > 4096 || /[\u0000-\u001f]/.test(value.uri) || !/^(file|vscode-remote):/i.test(value.uri)
        || (value.clipboard !== undefined && value.clipboard !== true) || value.data !== undefined) return undefined;
      return { ...reference, uri: value.uri, ...(value.clipboard ? { clipboard: true as const } : {}) };
    }
    if (typeof value.name !== "string" || !value.name || value.name.length > 255 || /[\\/\x00-\x1f]/.test(value.name) || [".", ".."].includes(value.name)
      || !Number.isSafeInteger(value.size) || (value.size as number) < 0 || typeof value.data !== "string") return undefined;
    const content = Buffer.from(value.data, "base64");
    if (content.byteLength !== value.size || content.toString("base64") !== value.data) return undefined;
    return { ...reference, name: value.name, size: value.size as number, data: value.data };
  }
  case "notes.save": {
    if ((value.scope !== "global" && value.scope !== "workspace") || (value.requestId !== undefined && !isRuntimeId(value.requestId))) return undefined;
    const note = value.note as Record<string, unknown> | undefined;
    if (!note || typeof note.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(note.id) || typeof note.title !== "string" || typeof note.body !== "string" || !Number.isSafeInteger(note.revision) || Number(note.revision) < 0) return undefined;
    if (!validNoteFolder(note.folder ?? "")) return undefined;
    if (note.shared !== undefined && typeof note.shared !== "boolean") return undefined;
    if (note.attachments !== undefined && (!Array.isArray(note.attachments) || !note.attachments.every(validNoteAttachment)
      || new Set(note.attachments.map(item => item.id)).size !== note.attachments.length)) return undefined;
    return { type: value.type, scope: value.scope, ...(value.requestId === undefined ? {} : { requestId: value.requestId as string }), note: { folder: (note.folder as string) || "", id: note.id, title: note.title, body: note.body, revision: Number(note.revision),
      ...(note.shared === undefined ? {} : { shared: note.shared }),
      ...(note.attachments === undefined ? {} : { attachments: (note.attachments as NoteAttachment[]).map(({ id, name, size, mediaType }) => ({ id, name, size, mediaType })) }) } };
  }
  case "promptShortcuts.list":
    return { type: value.type };
  case "promptShortcuts.save": {
    // Saved text is passed through whole. Description is optional for older shortcuts.
    const shortcut = value.shortcut as Record<string, unknown> | undefined;
    if (!shortcut || typeof shortcut.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(shortcut.id) || typeof shortcut.name !== "string" || typeof shortcut.body !== "string" || !Number.isSafeInteger(shortcut.revision) || Number(shortcut.revision) < 0) return undefined;
    if (shortcut.description !== undefined && typeof shortcut.description !== "string") return undefined;
    return { type: value.type, shortcut: { id: shortcut.id, name: shortcut.name, ...(shortcut.description !== undefined ? { description: shortcut.description } : {}), body: shortcut.body, revision: Number(shortcut.revision) } };
  }
  case "promptShortcuts.delete":
    if (typeof value.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.id) || !Number.isSafeInteger(value.revision)) return undefined;
    return { type: value.type, id: value.id, revision: Number(value.revision) };
  }
  return undefined;
}
