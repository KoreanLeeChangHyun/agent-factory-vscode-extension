/** Safe reads of runtime-managed files: link checks, bounded bytes and atomic replacement. */
import { constants as fsConstants } from "node:fs";
import { join, resolve, sep } from "node:path";
import { localize } from "../../../common/localization";
import { lstat, open as openFile, realpath } from "node:fs/promises";

export function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT";
}

export async function realProjectRoot(path: string): Promise<string> {
  return realpath(path);
}

export async function checkManagedComponents(path: string): Promise<void> {
  const absolute = resolve(path);
  // realpath validates the full existing chain in one native operation. Do not
  // retain the result across calls: ancestor replacements must remain visible.
  try {
    if (await realpath(absolute) !== absolute) {
      throw new Error(localize("ui.unsafe.link.or.file.type.in.an.agent.factory.managed.path"));
    }
    return;
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }
  // Missing/dangling paths still require checking every existing component.
  const parts = absolute.split(sep).filter(Boolean);
  let cursor: string = sep;
  for (const part of parts) {
    cursor = join(cursor, part);
    try {
      const info = await lstat(cursor);
      if (info.isSymbolicLink() || (cursor !== absolute && !info.isDirectory())) {
        throw new Error(localize("ui.unsafe.link.or.file.type.in.an.agent.factory.managed.path"));
      }
    } catch (error) {
      if (isMissingFile(error)) return;
      throw error;
    }
  }
}

export class ManagedFileReplacedError extends Error {}

export async function readManagedBytes(path: string, limit: number, start = 0, identity?: string): Promise<Buffer> {
  // Runtime JSON snapshots are published by atomic rename. Reopen and validate
  // a replacement instead of breaking polling on this ordinary writer race.
  // Incremental event reads must retain their original inode/offset binding.
  for (let attempt = 0; ; attempt++) {
    try { return await readManagedBytesOnce(path, limit, start, identity); }
    catch (error) {
      if (!(error instanceof ManagedFileReplacedError) || identity !== undefined || start !== 0 || attempt >= 2) throw error;
    }
  }
}

export async function readManagedBytesOnce(path: string, limit: number, start = 0, identity?: string): Promise<Buffer> {
  await checkManagedComponents(path);
  const file = await openFile(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > limit || start > before.size
        || (identity !== undefined && identity !== `${before.dev}:${before.ino}`) || await realpath(path) !== resolve(path)) {
      throw new Error(localize("ui.unsafe.agent.factory.file.path.or.size"));
    }
    // Grow only when a concurrent append requires it, retaining the limit sentinel.
    let bytes = Buffer.alloc(Math.min(limit - start + 1, before.size - start + 1));
    let offset = 0;
    while (offset < limit - start + 1) {
      if (offset === bytes.length) {
        const grown = Buffer.alloc(Math.min(limit - start + 1, Math.max(bytes.length * 2, 4096)));
        bytes.copy(grown);
        bytes = grown;
      }
      const part = await file.read(bytes, offset, bytes.length - offset, start + offset);
      if (part.bytesRead === 0) break;
      offset += part.bytesRead;
    }
    const after = await lstat(path);
    if (start + offset > limit || after.size > limit || !after.isFile() || after.isSymbolicLink()
        || await realpath(path) !== resolve(path)) {
      throw new Error(localize("ui.the.agent.factory.file.was.replaced.while.being.read"));
    }
    if (before.dev !== after.dev || before.ino !== after.ino) {
      throw new ManagedFileReplacedError(localize("ui.the.agent.factory.file.was.replaced.while.being.read"));
    }
    return bytes.subarray(0, offset);
  } finally {
    await file.close();
  }
}
