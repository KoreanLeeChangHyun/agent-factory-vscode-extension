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
interface Storage {
  keys(): readonly string[];
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}
export function validNoteFolder(folder: unknown): folder is string {
  return typeof folder === "string" && (folder === "" || folder.split("/").every(part => Boolean(part.trim()) && part !== "." && part !== ".." && !/[\\\x00-\x1f]/.test(part)));
}
const PREFIX = "agentFactory.notes.v1.";
const FOLDERS = "agentFactory.noteFolders.v1";
const FOLDER_MOVE = "agentFactory.noteFolderMove.v1";
const ATTACHMENT_HISTORY = "agentFactory.noteAttachmentHistory.v1";
interface FolderMoveBackup { readonly notes: Note[]; readonly folders: string[] }
/** Notes are user UI data, independent of Agent sessions and conversation resets. */
export class NoteStore {
  private pending: Promise<unknown> = Promise.resolve();
  public constructor(private readonly global: Storage, private readonly workspace: Storage) {}
  public list(scope: NoteScope): Promise<Note[]> {
    return this.enqueue(scope, async storage => storage.keys().filter(key => key.startsWith(PREFIX))
      .map(key => storage.get<Note>(key)).filter((note): note is Note => Boolean(note))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }
  public folders(scope: NoteScope): Promise<string[]> {
    return this.enqueue(scope, async storage => storage.get<string[]>(FOLDERS) ?? []);
  }
  public async sharedNotes(scope: NoteScope, query = ""): Promise<Note[]> {
    const needle = query.toLocaleLowerCase();
    return (await this.list(scope)).filter(note => note.shared === true &&
      (!needle || [note.title, note.body, note.folder ?? ""].some(text => text.toLocaleLowerCase().includes(needle))));
  }
  public async sharedNote(scope: NoteScope, id: string): Promise<Note | undefined> {
    return (await this.sharedNotes(scope)).find(note => note.id === id);
  }
  public createFolder(scope: NoteScope, folder: string, unique = false): Promise<string> {
    return this.enqueue(scope, async storage => {
      if (!folder || !validNoteFolder(folder)) throw new Error("Invalid folder name");
      const folders = [...(storage.get<string[]>(FOLDERS) ?? [])];
      if (unique) {
        const parent = folder.split("/").slice(0, -1).join("/");
        if (parent && !folders.includes(parent)) throw new Error("Parent folder does not exist");
        const base = folder;
        for (let suffix = 2; folders.includes(folder); suffix++) folder = `${base} (${suffix})`;
      }
      if (folders.includes(folder)) throw new Error("Folder already exists");
      const parts = folder.split("/");
      for (let i = 1; i <= parts.length; i++) if (!folders.includes(parts.slice(0, i).join("/"))) folders.push(parts.slice(0, i).join("/"));
      await storage.update(FOLDERS, folders);
      return folder;
    });
  }
  public renameEmptyFolder(scope: NoteScope, folder: string, name: string): Promise<string> {
    return this.enqueue(scope, async storage => {
      if (!folder || !validNoteFolder(folder) || !name || !validNoteFolder(name) || name.includes("/") || name !== name.trim()) throw new Error("Invalid folder name");
      const folders = storage.get<string[]>(FOLDERS) ?? [];
      if (!folders.includes(folder)) throw new Error("Folder does not exist");
      const renamed = [...folder.split("/").slice(0, -1), name].join("/");
      if (renamed === folder) return folder;
      if (folders.includes(renamed)) throw new Error("Folder already exists");
      // The creation editor only renames the newly created, still-empty folder.
      // If another chat has populated it, preserve every note and reject the rename.
      const hasNotes = storage.keys().filter(key => key.startsWith(PREFIX)).some(key => {
        const path = storage.get<Note>(key)?.folder;
        return path === folder || path?.startsWith(folder + "/");
      });
      if (hasNotes || folders.some(path => path.startsWith(folder + "/"))) throw new Error("Folder is no longer empty");
      await storage.update(FOLDERS, folders.map(path => path === folder ? renamed : path));
      return renamed;
    });
  }
  public moveFolder(scope: NoteScope, folder: string, parent: string): Promise<string> {
    return this.enqueue(scope, async storage => {
      if (!folder || !validNoteFolder(folder) || !validNoteFolder(parent)) throw new Error("Invalid folder name");
      const contains = (path: string) => path === folder || path.startsWith(folder + "/");
      const folders = storage.get<string[]>(FOLDERS) ?? [];
      if (!folders.includes(folder)) throw new Error("Folder does not exist");
      if (contains(parent)) throw new Error("Cannot move a folder into itself or its descendants");
      if (parent && !folders.includes(parent)) throw new Error("Parent folder does not exist");
      const moved = [parent, folder.split("/").at(-1)].filter(Boolean).join("/");
      if (moved === folder) return folder;
      if (folders.some(path => path === moved || path.startsWith(moved + "/"))) throw new Error("Folder already exists");
      const notes = storage.keys().filter(key => key.startsWith(PREFIX)).map(key => storage.get<Note>(key))
        .filter((note): note is Note => Boolean(note && contains(note.folder ?? "")));
      const backup: FolderMoveBackup = { folders, notes };
      const relocate = (path: string) => moved + path.slice(folder.length);
      // Memento has no multi-key transaction. Keep a durable before-image until all
      // writes succeed; failed/interrupted moves roll back before any later access.
      try {
        await storage.update(FOLDER_MOVE, backup);
        for (const note of notes) await storage.update(PREFIX + note.id, { ...note, folder: relocate(note.folder!), revision: note.revision + 1 });
        await storage.update(FOLDERS, folders.map(path => contains(path) ? relocate(path) : path));
        await storage.update(FOLDER_MOVE, undefined);
      } catch (error) {
        // An update may change the Memento cache before its persistence rejects,
        // including the final journal deletion. Restore the recovery record first.
        await storage.update(FOLDER_MOVE, backup);
        await this.recoverFolderMove(storage);
        throw error;
      }
      return moved;
    });
  }
  public save(scope: NoteScope, input: Omit<Note, "updatedAt">): Promise<Note> {
    return this.enqueue(scope, storage => this.saveInStorage(storage, input));
  }
  /**
   * Only the host introduces attachment identities: after copying a picked, pasted or dropped
   * file into managed storage it stages the copy, so the next save of any draft in this scope
   * can reference it without changing a note revision while the user keeps typing.
   */
  public stage(scope: NoteScope, attachments: readonly NoteAttachment[]): Promise<void> {
    return this.enqueue(scope, async storage => {
      if (!attachments.every(validNoteAttachment)) throw new Error("Invalid note attachment");
      const history = storage.get<NoteAttachment[]>(ATTACHMENT_HISTORY) ?? [];
      await storage.update(ATTACHMENT_HISTORY, [...new Map([...history, ...attachments].map(item => [item.id, item])).values()]);
    });
  }
  /** Canonical metadata of an attachment saved in, detached from or staged for a note of this scope. */
  public attachment(scope: NoteScope, attachmentId: string): Promise<NoteAttachment | undefined> {
    return this.enqueue(scope, async storage => [...storage.keys().filter(key => key.startsWith(PREFIX))
      .flatMap(key => storage.get<Note>(key)?.attachments ?? []), ...(storage.get<NoteAttachment[]>(ATTACHMENT_HISTORY) ?? [])]
      .find(item => item.id === attachmentId));
  }
  /** Attaches already imported copies directly to a saved note revision. */
  public attach(scope: NoteScope, id: string, revision: number, attachments: readonly NoteAttachment[]): Promise<Note> {
    return this.enqueue(scope, async storage => {
      const previous = storage.get<Note>(PREFIX + id);
      if (!previous || previous.revision !== revision) throw new Error("This note changed in another chat. Reopen it before attaching files.");
      if (!attachments.every(validNoteAttachment)) throw new Error("Invalid note attachment");
      return this.saveInStorage(storage, { ...previous, attachments: [...(previous.attachments ?? []), ...attachments] }, true);
    });
  }
  private async saveInStorage(storage: Storage, input: Omit<Note, "updatedAt">, trustedAttachments = false): Promise<Note> {
    if (input.shared !== undefined && typeof input.shared !== "boolean") throw new Error("Invalid note sharing state");
    if (!validNoteFolder(input.folder ?? "")) throw new Error("Invalid folder name");
    if (input.folder && !(storage.get<string[]>(FOLDERS) ?? []).includes(input.folder)) throw new Error("Folder does not exist");
    const previous = storage.get<Note>(PREFIX + input.id);
    if ((previous?.revision ?? 0) !== input.revision) throw new Error("This note changed in another chat. Save a copy to keep your edits.");
    let attachments = input.attachments ?? previous?.attachments;
    const history = storage.get<NoteAttachment[]>(ATTACHMENT_HISTORY) ?? [];
    if (attachments && !trustedAttachments) {
      // Save-copy may share immutable files from another note in the same scope.
      // Never accept a client-supplied path, filename or identity as file authority.
      const known = new Map([...history, ...storage.keys().filter(key => key.startsWith(PREFIX))
        .flatMap(key => storage.get<Note>(key)?.attachments ?? [])].map(item => [item.id, item]));
      attachments = attachments.map(item => {
        const stored = known.get(item.id);
        if (!stored) throw new Error("Unknown note attachment");
        return stored;
      });
    }
    // Another editor may still need Save a copy after an attachment was detached.
    // Retain its trusted identity before removing the note's reference.
    const removed = previous?.attachments?.filter(item => !attachments?.some(current => current.id === item.id)) ?? [];
    if (removed.length) await storage.update(ATTACHMENT_HISTORY, [...new Map([...history, ...removed].map(item => [item.id, item])).values()]);
    const note: Note = { ...input, shared: input.shared ?? previous?.shared ?? false,
      ...(attachments ? { attachments } : {}), revision: input.revision + 1, updatedAt: new Date().toISOString() };
    await storage.update(PREFIX + note.id, note);
    return note;
  }
  private async recoverFolderMove(storage: Storage): Promise<void> {
    const backup = storage.get<FolderMoveBackup>(FOLDER_MOVE);
    if (!backup) return;
    for (const note of backup.notes) await storage.update(PREFIX + note.id, note);
    await storage.update(FOLDERS, backup.folders);
    await storage.update(FOLDER_MOVE, undefined);
  }
  private enqueue<T>(scope: NoteScope, action: (storage: Storage) => Promise<T>): Promise<T> {
    const operation = this.pending.then(async () => {
      const storage = this.storage(scope);
      await this.recoverFolderMove(storage);
      return action(storage);
    });
    this.pending = operation.catch(() => undefined);
    return operation;
  }
  private storage(scope: NoteScope): Storage { return scope === "global" ? this.global : this.workspace; }
}
