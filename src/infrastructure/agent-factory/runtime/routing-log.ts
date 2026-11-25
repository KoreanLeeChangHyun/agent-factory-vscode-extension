import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { diagnostics, describeError } from "../../../common/diagnostics";
import { routingExcerpt, type RoutingRecord } from "../../../modules/chat/routing-record";

const log = diagnostics("routing");

export interface RoutingLogOptions {
  /** The directory that holds this project's `YYYY-MM-DD.jsonl` files; resolved once, at the first record. */
  readonly directory: () => Promise<string>;
  /** The conductor chat (panel) the records belong to. */
  readonly chatId: string;
  /** Whether a message was sent as secure input; its text is never stored. */
  readonly hidden?: (messageId: string) => boolean;
  /** Test seams. */
  readonly append?: (path: string, text: string) => Promise<void>;
  readonly makeDirectory?: (path: string) => Promise<unknown>;
  readonly warn?: (event: string, detail: Record<string, unknown>) => void;
}

export interface RoutingLog {
  /** Queue one record; never throws and never waits for the file. */
  readonly record: (record: RoutingRecord) => void;
  /** Settles when every queued record was written or given up. */
  readonly flushed: () => Promise<void>;
}

/**
 * Append-only distributor records, one JSON object per line, one file per UTC day. Nothing is rotated or deleted. A
 * write failure costs only its record: the assignment and the chat go on, and the output log gets one warning line until
 * a later write succeeds again.
 */
export function createRoutingLog(options: RoutingLogOptions): RoutingLog {
  const append = options.append ?? ((path: string, text: string) => appendFile(path, text, "utf8"));
  const makeDirectory = options.makeDirectory ?? ((path: string) => mkdir(path, { recursive: true }));
  const warn = options.warn ?? ((event: string, detail: Record<string, unknown>) => log.warn(event, detail));
  let directory: Promise<string> | undefined;
  let tail: Promise<void> = Promise.resolve();
  let warned = false;
  const write = async (record: RoutingRecord): Promise<void> => {
    directory ??= (async () => { const path = await options.directory(); await makeDirectory(path); return path; })()
      .catch((error: unknown) => { directory = undefined; throw error; });
    const path = join(await directory, `${record.at.slice(0, 10)}.jsonl`);
    const { at, event, messageId, ...rest } = record;
    const fields: Record<string, unknown> = { ...rest };
    if ("text" in fields) {
      delete fields.text;
      fields.excerpt = routingExcerpt(record.event === "received" ? record.text : "", options.hidden?.(messageId) === true);
    }
    await append(path, JSON.stringify({ at, chatId: options.chatId, messageId, event, ...fields }) + "\n");
  };
  return {
    record: record => {
      tail = tail.then(() => write(record)).then(() => { warned = false; }, (error: unknown) => {
        if (warned) return;
        warned = true;
        try { warn("routing.record.failed", { chatId: options.chatId, messageId: record.messageId, event: record.event, error: describeError(error) }); }
        catch { /* A warning never interrupts the chat. */ }
      });
    },
    flushed: () => tail
  };
}
