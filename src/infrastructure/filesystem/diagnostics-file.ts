/**
 * File sink for diagnostics: daily JSON-lines files, one event per line {"at","level","scope","event","data"},
 * rotated by day and pruned after RETAIN_DAYS. A log channel (the VS Code output channel in production)
 * mirrors every kept event for people. No VS Code import: unit tests exercise it directly.
 */
import { appendFile, mkdir, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createDiagnostics, type DiagnosticEvent, type Diagnostics } from "../../common/diagnostics";

export interface DiagnosticsChannel {
  debug(text: string): void; info(text: string): void; warn(text: string): void; error(text: string): void;
  show(preserveFocus?: boolean): void; dispose(): void;
}

export const DIAGNOSTICS_DIRECTORY = "diagnostics";
const RETAIN_DAYS = 7;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const FILE_PREFIX = "agent-factory-";

export interface DiagnosticsLog {
  dispose(): void;
  readonly diagnostics: Diagnostics;
  /** Directory holding the JSON-lines files. */
  readonly directory: string;
  /** Today's JSON-lines file. */
  currentFile(): string;
  /** Reveal the channel and open today's file through the host. */
  open(): Promise<void>;
  /** Wait for queued writes; tests and disposal use it. */
  flush(): Promise<void>;
}

export interface DiagnosticsLogOptions {
  readonly directory: string;
  readonly channel?: DiagnosticsChannel;
  readonly now?: () => Date;
  readonly minimumLevel?: DiagnosticEvent["level"];
  /** Opens the file in an editor; absent in tests. */
  readonly openFile?: (path: string) => Promise<void>;
}

const LEVEL_ORDER: Record<DiagnosticEvent["level"], number> = { debug: 0, info: 1, warn: 2, error: 3 };

export function createDiagnosticsLog(options: DiagnosticsLogOptions): DiagnosticsLog {
  const now = options.now ?? (() => new Date());
  const minimum = LEVEL_ORDER[options.minimumLevel ?? "debug"];
  let writes: Promise<void> = Promise.resolve();
  let prunedFor = "";
  let fileSize = 0;
  let sizedFile = "";
  const fileFor = (date: Date) => join(options.directory, `${FILE_PREFIX}${date.toISOString().slice(0, 10)}.jsonl`);
  const prune = async (today: string) => {
    if (prunedFor === today) return;
    prunedFor = today;
    let names: string[];
    try { names = await readdir(options.directory); } catch { return; }
    const cutoff = new Date(`${today}T00:00:00Z`).getTime() - RETAIN_DAYS * 86_400_000;
    for (const name of names) {
      const match = /^agent-factory-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
      if (!match || new Date(`${match[1]}T00:00:00Z`).getTime() >= cutoff) continue;
      await unlink(join(options.directory, name)).catch(() => undefined);
    }
  };
  const sink = (event: DiagnosticEvent) => {
    if (LEVEL_ORDER[event.level] < minimum) return;
    const line = JSON.stringify(event);
    const channel = options.channel;
    if (channel) {
      const text = `[${event.scope}] ${event.event}${event.data ? " " + JSON.stringify(event.data) : ""}`;
      try { channel[event.level](text); } catch { /* the channel may already be disposed */ }
    }
    const date = now();
    const path = fileFor(date);
    writes = writes.then(async () => {
      await mkdir(options.directory, { recursive: true });
      if (sizedFile !== path) {
        sizedFile = path;
        fileSize = await stat(path).then(info => info.size, () => 0);
      }
      // A runaway day stops growing instead of filling the disk; the channel keeps showing new events.
      if (fileSize > MAX_FILE_BYTES) return;
      await appendFile(path, line + "\n", { mode: 0o600 });
      fileSize += line.length + 1;
      await prune(date.toISOString().slice(0, 10));
    }).catch(() => undefined);
  };
  const diagnostics = createDiagnostics(sink, "extension", now);
  return {
    diagnostics,
    directory: options.directory,
    currentFile: () => fileFor(now()),
    flush: () => writes,
    async open() {
      options.channel?.show(true);
      await writes;
      await options.openFile?.(fileFor(now()));
    },
    dispose() { options.channel?.dispose(); }
  };
}
