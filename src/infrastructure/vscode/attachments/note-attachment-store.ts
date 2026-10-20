import { constants } from "node:fs";
import { copyFile, lstat, open, readFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, extname, join } from "node:path";
import { validNoteAttachment, type NoteAttachment } from "../settings/note-store";

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".bmp": "image/bmp", ".avif": "image/avif"
};

/** Immutable file copies in the extension's existing storage, never session records. */
export class NoteAttachmentStore {
  public constructor(private readonly root: string) {}
  public path(item: NoteAttachment): string {
    if (!validNoteAttachment(item)) throw new Error("Invalid note attachment");
    const extension = extname(item.name).toLowerCase();
    return join(this.root, `note-attachment-${item.id}${/^\.[a-z0-9]{1,20}$/.test(extension) ? extension : ""}`);
  }
  public async importFile(source: string): Promise<NoteAttachment> {
    const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let item: NoteAttachment | undefined;
    let target: Awaited<ReturnType<typeof open>> | undefined;
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw new Error("Choose a regular file");
      const name = basename(source);
      item = { id: randomUUID(), name, size: stat.size, mediaType: IMAGE_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream" };
      target = await open(this.path(item), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      // Stream from the opened descriptor, so large general files stay off the Webview and Memento.
      for await (const chunk of file.createReadStream({ autoClose: false })) await target.writeFile(chunk);
      const copied = await target.stat();
      return { ...item, size: copied.size };
    } catch (error) {
      if (target && item) {
        await target.close().catch(() => undefined);
        target = undefined;
        await unlink(this.path(item)).catch(() => undefined);
      }
      throw error;
    } finally {
      await target?.close();
      await file.close();
    }
  }
  /** Pasted or dropped browser files arrive as bytes; the copy is written once and never replaced. */
  public async importBytes(name: string, content: Buffer): Promise<NoteAttachment> {
    const item: NoteAttachment = { id: randomUUID(), name, size: content.byteLength, mediaType: IMAGE_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream" };
    const target = await open(this.path(item), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await target.writeFile(content); }
    catch (error) {
      await target.close().catch(() => undefined);
      await unlink(this.path(item)).catch(() => undefined);
      throw error;
    }
    await target.close();
    return item;
  }
  public async file(item: NoteAttachment): Promise<string> {
    const path = this.path(item);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Attachment is unavailable");
    return path;
  }
  public async preview(item: NoteAttachment): Promise<string | undefined> {
    const mediaType = IMAGE_TYPES[extname(item.name).toLowerCase()];
    if (!mediaType) return undefined;
    const file = await open(await this.file(item), constants.O_RDONLY | constants.O_NOFOLLOW);
    try { return `data:${mediaType};base64,${(await readFile(file)).toString("base64")}`; }
    finally { await file.close(); }
  }
  public async export(item: NoteAttachment, destination: string): Promise<void> {
    await copyFile(await this.file(item), destination);
  }
  /** Only uncommitted imports are removed; saved copies may be shared by notes. */
  public async discard(item: NoteAttachment): Promise<void> { await unlink(this.path(item)); }
}
