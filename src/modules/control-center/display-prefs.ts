/**
 * The control center's display preferences on the host (refactoring unit 30 lane 5, moved from the control center
 * window): each project's worker order and hidden workers, tab order, work-tab folding, document tree state and every
 * screen's editor column. They live in VS Code storage, never in the project's records; writes run one after another
 * so a later drop never loses to an earlier write.
 */

/** Where the control center keeps each project's worker display order (VS Code storage, never the project's records). */
export const HIDDEN_WORKERS_KEY = "agentFactory.controlCenter.hiddenWorkers";
export const WORKER_ORDER_KEY = "agentFactory.controlCenter.workerOrder";
export const TAB_ORDER_KEY = "agentFactory.controlCenter.tabOrder";
export const FLOW_COLLAPSED_KEY = "agentFactory.controlCenter.flowCollapsed";
export const DOCS_TREE_KEY = "agentFactory.controlCenter.docsTree";
export const EDITOR_POSITIONS_KEY = "agentFactory.controlCenter.editorPositions";

/** VS Code storage (global state). */
export interface PrefsStorage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** A screen that receives a saved order back. */
export interface PrefsScreen {
  readonly closed: boolean;
  readonly panel: { readonly webview: { postMessage(message: unknown): PromiseLike<boolean> } };
}

export interface DisplayPrefsPort {
  storage(): PrefsStorage | undefined;
  /** The project's open and loaded screens, which all show the tab order. */
  screens(root: string): readonly PrefsScreen[];
  warn(event: string, fields: Record<string, unknown>): void;
}

const errorMessage = (error: unknown) => error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string" ? (error as { message: string }).message : String(error);
const record = (all: unknown) => all && typeof all === "object" && !Array.isArray(all) ? all : {};

export class DisplayPrefs {
  /** Order saves are applied one after another so a later drop never loses to an earlier write. */
  public orderWrite: Promise<void> = Promise.resolve();
  private readonly editorPositions = new Map<string, number>();

  public constructor(private readonly port: DisplayPrefsPort) {}

  public displayOrder(root: string, key: string): string[] {
    const saved = this.port.storage()?.get<Record<string, unknown>>(key)?.[root];
    return Array.isArray(saved) ? saved.filter((id, index): id is string => typeof id === "string" && saved.indexOf(id) === index) : [];
  }

  /** Saved display order of one project's workers; anything malformed reads as no saved order. */
  public workerOrder(root: string): string[] { return this.displayOrder(root, WORKER_ORDER_KEY); }

  public hiddenWorkers(root: string): string[] {
    const saved = this.port.storage()?.get<Record<string, unknown>>(HIDDEN_WORKERS_KEY)?.[root];
    return Array.isArray(saved) ? saved.filter((id, index): id is string => typeof id === "string" && saved.indexOf(id) === index) : [];
  }

  /** The editor column a screen (`key`: project and screen) last had. */
  public editorPosition(key: string): number | undefined {
    const saved = this.editorPositions.get(key) ?? this.port.storage()?.get<Record<string, unknown>>(EDITOR_POSITIONS_KEY)?.[key];
    return typeof saved === "number" && Number.isInteger(saved) && saved > 0 ? saved : undefined;
  }

  /** Save before disposal, when panel properties are still readable, including moves between editor groups. */
  public rememberEditorPosition(key: string, column: number | undefined, context: Record<string, unknown>): void {
    if (column === undefined || !Number.isInteger(column) || column <= 0 || this.editorPosition(key) === column) return;
    this.editorPositions.set(key, column);
    const storage = this.port.storage();
    if (!storage) return;
    const write = this.orderWrite.then(async () => {
      await storage.update(EDITOR_POSITIONS_KEY, { ...record(storage.get<Record<string, unknown>>(EDITOR_POSITIONS_KEY)), [key]: column });
    });
    this.orderWrite = write.catch(error => this.port.warn("tabs.position.save.failed", { ...context, error }));
  }

  /** Keep folding after closing the tab; serialize saves with the other project display preferences. */
  public saveFlowCollapsed(root: string, ids: readonly string[]): Promise<void> {
    const write = this.orderWrite.then(async () => {
      const storage = this.port.storage();
      if (!storage) throw new Error("Conductor folding storage is unavailable in this runtime");
      await storage.update(FLOW_COLLAPSED_KEY, { ...record(storage.get<Record<string, unknown>>(FLOW_COLLAPSED_KEY)), [root]: [...ids] });
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }

  /** Persist explorer preferences across tab closure and host restart, separately for each project. */
  public saveDocumentTree(root: string, tree: { readonly expanded: readonly string[]; readonly collapsed: readonly string[]; readonly scope?: unknown }): Promise<void> {
    const write = this.orderWrite.then(async () => {
      const storage = this.port.storage();
      if (!storage) throw new Error("Document folding storage is unavailable in this runtime");
      await storage.update(DOCS_TREE_KEY, { ...record(storage.get<Record<string, unknown>>(DOCS_TREE_KEY)),
        [root]: { expanded: [...tree.expanded], collapsed: [...tree.collapsed], scope: tree.scope } });
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }

  /** Serialized with display-order writes; each operation changes only one worker in the bound project. */
  public saveWorkerVisibility(root: string, center: PrefsScreen, agentId: string, hidden: boolean): Promise<void> {
    const write = this.orderWrite.then(async () => {
      let error: string | undefined;
      try {
        const storage = this.port.storage();
        if (!storage) throw new Error("Worker visibility storage is unavailable in this runtime");
        const all = storage.get<Record<string, unknown>>(HIDDEN_WORKERS_KEY);
        const ids = this.hiddenWorkers(root).filter(id => id !== agentId);
        if (hidden) ids.push(agentId);
        await storage.update(HIDDEN_WORKERS_KEY, { ...record(all), [root]: ids });
      } catch (cause) { error = errorMessage(cause); }
      if (!center.closed) await Promise.resolve(center.panel.webview.postMessage({ type: "worker.visibility.result", hiddenWorkers: this.hiddenWorkers(root), ...(error ? { error } : {}) })).catch(() => false);
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }

  /** Stores the order the tab sent (already validated) and returns what is now saved, or the kept order with the error. */
  public saveDisplayOrder(root: string, center: PrefsScreen, order: readonly string[], kind: "worker" | "tab"): Promise<void> {
    const key = kind === "tab" ? TAB_ORDER_KEY : WORKER_ORDER_KEY;
    const type = kind === "tab" ? "control.tabs.order.result" : "worker.order.result";
    const write = this.orderWrite.then(async () => {
      let reply: Record<string, unknown>;
      try {
        const storage = this.port.storage();
        if (!storage) throw new Error(`${kind === "tab" ? "Tab" : "Worker"} order storage is unavailable in this runtime`);
        await storage.update(key, { ...record(storage.get<Record<string, unknown>>(key)), [root]: [...order] });
        reply = { type, order: this.displayOrder(root, key) };
      } catch (error) {
        reply = { type, order: this.displayOrder(root, key), error: errorMessage(error) };
      }
      const targets = kind === "tab" ? this.port.screens(root) : center.closed ? [] : [center];
      await Promise.all(targets.map(target => Promise.resolve(target.panel.webview.postMessage(reply)).catch(() => false)));
    });
    this.orderWrite = write.catch(() => undefined);
    return write;
  }
}
