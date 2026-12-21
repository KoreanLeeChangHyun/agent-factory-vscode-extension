/**
 * Artifacts on the host (design-main-chat 33): runs the plugin's `artifact.py` for the chat panel and the project list,
 * watches the project's artifact records so the chat whose conversation made or revised one opens it at once, and does
 * the editor-side actions (save dialog, open, browser). The plugin owns the files and records; this module imports
 * neither vscode nor the chat manager: the manager hands it its chats and editor operations (`ArtifactPorts`).
 */
import { watch, type FSWatcher } from "node:fs";
import { mkdtemp, readFile, rm, writeFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describeError, diagnostics } from "../../common/diagnostics";
import type { ClientMessage, HostMessage } from "../../protocol/messages";
import type { ArtifactCallArguments, ArtifactOperation } from "../../protocol/features/artifacts";

const hostLog = diagnostics("host.artifacts");
// Images reach the webview as data URLs; larger files are opened in the editor instead.
const MAX_IMAGE_BYTES = 24 * 1024 * 1024;
const IMAGE_TYPES: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };
const WATCH_DEBOUNCE_MS = 150;
// When the system refuses another file watcher (ENOSPC: inotify limit, observed 2026-12-21 in the AI sandbox) the records
// are listed on this interval instead, so a new version still opens in its owner chat.
const POLL_INTERVAL_MS = 3000;

/** The project's `artifact.py` (run as the user) and its runtime storage directory. */
export interface ArtifactClient {
  command(arguments_: readonly string[]): Promise<Record<string, unknown>>;
  runtimeRoot(): Promise<string>;
}

export interface ArtifactPorts<P> {
  panels(): Iterable<P>;
  agentOf(panel: P): string | undefined;
  projectOf(panel: P): string | undefined;
  disposed(panel: P): boolean;
  post(panel: P, message: HostMessage): Promise<unknown>;
  connect(panel: P): Promise<{ readonly client: ArtifactClient; readonly projectRoot: string } | undefined>;
  /** Archify JSON as SVG and its styles; throws when the renderer is unavailable. */
  diagram(text: string): Promise<{ readonly svg: string; readonly styles: string }>;
  saveDialog(defaultName: string, extension: string): Promise<string | undefined>;
  open(path: string): Promise<unknown>;
  browser(path: string): Promise<unknown>;
  reveal(panel: P): void;
}

interface ProjectWatch { watcher?: FSWatcher; poll?: ReturnType<typeof setInterval>; timers: Map<string, ReturnType<typeof setTimeout>>; versions: Map<string, number>; client: ArtifactClient }

type CallMessage = Extract<ClientMessage, { type: "artifact.call" }>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** The owner chat (and the agent that wrote) of an artifact record. */
export function artifactOwners(artifact: Record<string, unknown>): readonly string[] {
  const source = record(artifact.source);
  return [source.ownerAgentId, source.agentId].filter((item): item is string => typeof item === "string" && Boolean(item));
}

/** The `list` arguments for a call. */
export function listArguments(args: ArtifactCallArguments): string[] {
  return ["list", ...(args.query?.trim() ? ["--query", args.query.trim()] : []), ...(args.kind ? ["--type", args.kind] : []),
    ...(args.domain ? ["--domain", args.domain] : [])];
}

export class ArtifactsHost<P> {
  private readonly watches = new Map<string, ProjectWatch>();
  /** Reveals asked for a chat that was not open yet, keyed by project and owner; its first watch call takes it. */
  private readonly pending = new Map<string, { id: string; version?: number }>();

  public constructor(private readonly ports: ArtifactPorts<P>) {}

  public handles(message: ClientMessage): message is CallMessage { return message.type === "artifact.call"; }

  public async handle(panel: P, message: CallMessage): Promise<void> {
    switch (message.type) {
      case "artifact.call":
        return this.call(panel, message);
    }
  }

  private async call(panel: P, message: CallMessage): Promise<void> {
    const { requestId, op, args } = message;
    try {
      const connection = await this.ports.connect(panel);
      if (!connection) throw new Error("Agent Factory runtime is not available for this chat.");
      const data = await this.run(panel, connection, op, args);
      await this.ports.post(panel, { type: "artifact.reply", requestId, op, ok: true, ...(data ? { data } : {}) });
    } catch (error) {
      hostLog.warn("artifact.call.failed", { op, error: describeError(error) });
      await this.ports.post(panel, { type: "artifact.reply", requestId, op, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Opens an artifact in the chat of its owner conversation, else in the first chat of the project (list windows). */
  public async reveal(projectRoot: string, id: string, ownerAgentId?: string, version?: number): Promise<boolean> {
    const panels = [...this.ports.panels()].filter(panel => !this.ports.disposed(panel) && this.ports.projectOf(panel) === projectRoot);
    const owner = ownerAgentId ? panels.find(panel => this.ports.agentOf(panel) === ownerAgentId) : undefined;
    // The owner's chat is opened by the caller; it shows the artifact once its panel asks to watch.
    if (ownerAgentId && !owner) { this.pending.set(projectRoot + "\0" + ownerAgentId, { id, ...(version ? { version } : {}) }); return false; }
    const target = owner ?? panels[0];
    if (!target) return false;
    this.ports.reveal(target);
    await this.ports.post(target, { type: "artifact.reveal", id, ...(version ? { version } : {}) });
    return true;
  }

  public dispose(): void {
    for (const item of this.watches.values()) { item.watcher?.close(); clearInterval(item.poll); for (const timer of item.timers.values()) clearTimeout(timer); }
    this.watches.clear();
  }

  private async run(panel: P, connection: { client: ArtifactClient; projectRoot: string }, op: ArtifactOperation,
    args: ArtifactCallArguments): Promise<Record<string, unknown> | undefined> {
    const { client, projectRoot } = connection;
    const command = (items: readonly string[]) => client.command(items);
    switch (op) {
      case "watch":
        await this.watch(projectRoot, client);
        await this.deliverPending(panel, projectRoot);
        return undefined;
      case "list":
        return command(listArguments(args));
      case "show":
        return this.show(client, args.id as string, args.version);
      case "save":
        return this.save(client, args.id as string, args.content as string);
      case "comment":
        return command(["comment", "--id", args.id as string, ...(args.version ? ["--version", String(args.version)] : []), "--text", args.text as string,
          ...(args.excerpt?.trim() ? ["--excerpt", args.excerpt] : []), ...(args.selector ? ["--selector", args.selector] : []), "--actor", "human"]);
      case "resolve":
        return command(["resolve", "--id", args.id as string, "--comment", args.commentId as string, ...(args.reopen ? ["--reopen"] : []), "--actor", "human"]);
      case "export":
        return this.export(client, args);
      case "action":
        return this.action(client, args);
      case "forward":
        return { delivered: await this.forward(panel, projectRoot, args.ownerAgentId as string, args.text as string) };
      case "reveal":
        return { delivered: await this.reveal(projectRoot, args.id as string, args.ownerAgentId, args.version) };
    }
    return undefined;
  }

  /** A reveal waiting for this chat (its owner chat was opened for it) is shown once the chat watches. */
  private async deliverPending(panel: P, projectRoot: string): Promise<void> {
    const key = projectRoot + "\0" + (this.ports.agentOf(panel) ?? ""), waiting = this.pending.get(key);
    if (!waiting) return;
    this.pending.delete(key);
    await this.ports.post(panel, { type: "artifact.reveal", ...waiting });
  }

  /** The Human's edit becomes a new version; the text goes through a private temporary file, never the command line. */
  private async save(client: ArtifactClient, id: string, content: string): Promise<Record<string, unknown>> {
    const folder = await mkdtemp(join(tmpdir(), "af-artifact-edit-"));
    try {
      const file = join(folder, "content");
      await writeFile(file, content, "utf8");
      return await client.command(["update", "--id", id, "--content-file", file, "--note", "edited by the user", "--actor", "human"]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  private async action(client: ArtifactClient, args: ArtifactCallArguments): Promise<Record<string, unknown>> {
    const shown = await client.command(["show", "--id", args.id as string, ...(args.version ? ["--version", String(args.version)] : [])]);
    const path = String(shown.absolutePath ?? "");
    if (!path) throw new Error("The artifact file was not found.");
    await (args.action === "browser" ? this.ports.browser(path) : this.ports.open(path));
    return { path };
  }

  private async show(client: ArtifactClient, id: string, version?: number): Promise<Record<string, unknown>> {
    const shown = await client.command(["show", "--id", id, ...(version ? ["--version", String(version)] : []), "--content"]);
    const artifact = record(shown.artifact), path = String(shown.absolutePath ?? ""), type = String(artifact.type ?? "");
    const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
    if ((type === "image" || type === "svg") && IMAGE_TYPES[extension]) {
      const bytes = await readFile(path);
      if (bytes.length <= MAX_IMAGE_BYTES) return { ...shown, dataUrl: `data:${IMAGE_TYPES[extension]};base64,${bytes.toString("base64")}` };
      return { ...shown, tooLarge: true };
    }
    if (type === "diagram" && typeof shown.content === "string") {
      try {
        const diagram = await this.ports.diagram(shown.content);
        return { ...shown, diagram: { svg: diagram.svg, styles: diagram.styles } };
      } catch (error) {
        return { ...shown, diagramError: error instanceof Error ? error.message : String(error) };
      }
    }
    return shown;
  }

  private async export(client: ArtifactClient, args: ArtifactCallArguments): Promise<Record<string, unknown>> {
    const shown = await client.command(["show", "--id", args.id as string, ...(args.version ? ["--version", String(args.version)] : [])]);
    const path = String(shown.absolutePath ?? "");
    if (!path) throw new Error("The artifact file was not found.");
    const name = basename(path), stem = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
    if (args.format === "png") {
      const target = await this.ports.saveDialog(`${stem}.png`, "png");
      if (!target) return { cancelled: true };
      await writeFile(target, Buffer.from((args.dataUrl as string).slice("data:image/png;base64,".length), "base64"));
      return { output: target };
    }
    const target = await this.ports.saveDialog(name, name.slice(name.lastIndexOf(".") + 1));
    if (!target) return { cancelled: true };
    if (target !== path) await copyFile(path, target);
    return { output: target };
  }

  /** Sends a comment request to the open chat of the owner conversation; false when that chat is not open. */
  private async forward(from: P, projectRoot: string, ownerAgentId: string, text: string): Promise<boolean> {
    const target = [...this.ports.panels()].find(panel => panel !== from && !this.ports.disposed(panel)
      && this.ports.projectOf(panel) === projectRoot && this.ports.agentOf(panel) === ownerAgentId);
    if (!target) return false;
    this.ports.reveal(target);
    await this.ports.post(target, { type: "artifact.request", text });
    return true;
  }

  /** Starts watching a project's artifact records once; the folder is watched from its parent until it exists. */
  private async watch(projectRoot: string, client: ArtifactClient): Promise<void> {
    if (this.watches.has(projectRoot)) return;
    const runtimeRoot = await client.runtimeRoot();
    const entry: ProjectWatch = { timers: new Map(), versions: new Map(), client };
    this.watches.set(projectRoot, entry);
    try {
      const listed = await client.command(["list", "--records-only"]);
      for (const item of Array.isArray(listed.artifacts) ? listed.artifacts : []) {
        const value = record(item);
        if (typeof value.id === "string") entry.versions.set(value.id, Number(record(value.latest).version) || 0);
      }
    } catch (error) {
      hostLog.warn("artifact.watch.seed.failed", { error: describeError(error) });
    }
    const folder = join(runtimeRoot, "artifacts");
    const poll = (error: unknown) => {
      hostLog.warn("artifact.watch.failed", { error: describeError(error), fallback: "poll" });
      entry.watcher?.close();
      entry.watcher = undefined;
      entry.poll ??= setInterval(() => this.rescan(projectRoot, entry), POLL_INTERVAL_MS);
    };
    const attach = () => {
      try {
        entry.watcher?.close();
        entry.watcher = watch(folder, (_event, name) => { if (typeof name === "string" && /^art-[^/]+\.json$/.test(name)) this.schedule(projectRoot, entry, name.slice(0, -5)); });
        return true;
      } catch (error) {
        // A folder that does not exist yet is watched from its parent; any other refusal falls back to polling.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") poll(error);
        return false;
      }
    };
    if (!attach() && !entry.poll) {
      try {
        entry.watcher = watch(runtimeRoot, (_event, name) => { if (name === "artifacts" && attach()) this.rescan(projectRoot, entry); });
      } catch (error) {
        poll(error);
      }
    }
  }

  private rescan(projectRoot: string, entry: ProjectWatch): void {
    void entry.client.command(["list", "--records-only"]).then(listed => {
      for (const item of Array.isArray(listed.artifacts) ? listed.artifacts : []) {
        const value = record(item);
        // A new record, or (when polling) a known one that gained a version.
        if (typeof value.id === "string" && entry.versions.get(value.id) !== (Number(record(value.latest).version) || 0)) this.schedule(projectRoot, entry, value.id);
      }
    }, () => undefined);
  }

  private schedule(projectRoot: string, entry: ProjectWatch, id: string): void {
    clearTimeout(entry.timers.get(id));
    entry.timers.set(id, setTimeout(() => { entry.timers.delete(id); void this.changed(projectRoot, entry, id); }, WATCH_DEBOUNCE_MS));
  }

  /** A record changed: when it gained a version, its owner chat opens it and the other chats of the project refresh. */
  private async changed(projectRoot: string, entry: ProjectWatch, id: string): Promise<void> {
    let shown: Record<string, unknown>;
    try { shown = await entry.client.command(["show", "--id", id]); } catch { return; }
    const artifact = record(shown.artifact), versions = Array.isArray(artifact.versions) ? artifact.versions : [];
    const latest = record(versions[versions.length - 1]), version = Number(latest.version) || 0;
    const previous = entry.versions.get(id);
    entry.versions.set(id, version);
    const added = previous === undefined || version > previous;
    const owners = artifactOwners(artifact), userEdit = record(latest.author).kind === "user";
    for (const panel of this.ports.panels()) {
      if (this.ports.disposed(panel) || this.ports.projectOf(panel) !== projectRoot) continue;
      const agent = this.ports.agentOf(panel);
      const open = added && !userEdit && Boolean(agent) && owners.includes(agent as string);
      await this.ports.post(panel, { type: "artifact.changed", id, version, title: String(artifact.title ?? id), open });
    }
  }
}
