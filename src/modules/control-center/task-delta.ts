import type { ProjectTaskEntry } from "../../protocol/messages";

/**
 * The work and performer screens' task list refresh (every 5 s, `control-center-window.ts`): the screen keeps the list it
 * was sent and receives only the briefs whose content changed since, with the order when it changed. The live
 * snapshot changes a few of several hundred briefs per refresh (measured 2026-12-08: 3–5 of 443, mostly a run's
 * `updatedAt`), so the whole list (6 MB) is no longer serialized, posted and parsed on each refresh.
 *
 * Every brief still reaches the screen in full: the first post after a (re)load, a manual refresh, an error or a
 * failed post is the whole list, and a delta names the version it applies to so a screen that does not hold it asks
 * for the whole list again (`project.tasks.request`).
 */
export type TaskFields = Readonly<Record<string, unknown>>;

export type ProjectTasksPost =
  | ({ readonly type: "project.tasks"; readonly version: number; readonly entries: readonly ProjectTaskEntry[] } & TaskFields)
  | { readonly type: "project.tasks.delta"; readonly base: number; readonly version: number; readonly changed: readonly ProjectTaskEntry[];
    /** Every brief ID in display order, when the set or the order changed; otherwise the screen keeps its order. */
    readonly order?: readonly string[];
    /** Fields beside the list (team, helper numbers, owner context, aliases, worker order) whose value changed. */
    readonly set?: TaskFields;
    /** Fields the full message no longer carries. */
    readonly cleared?: readonly string[] }
  | { readonly type: "project.tasks.unchanged" };

interface Posted {
  readonly version: number;
  readonly texts: ReadonlyMap<string, string>;
  readonly order: readonly string[];
  readonly fields: ReadonlyMap<string, string>;
}

interface Read {
  readonly entries: readonly ProjectTaskEntry[];
  readonly texts: ReadonlyMap<string, string> | undefined;
  readonly order: readonly string[];
  readonly changed: readonly ProjectTaskEntry[];
  readonly orderChanged: boolean;
}

export class ProjectTaskTracker {
  private version = 0;
  private posted: Posted | undefined;
  private read: Read | undefined;
  /** Serialized briefs by object: a reader that keeps an unchanged brief's object makes its comparison free. */
  private readonly serialized = new WeakMap<object, string>();
  /** Changes whenever the list content changes; the team roster rereads on a new basis. */
  private basisCount = 0;
  private basisTexts: ReadonlyMap<string, string> | undefined;
  private basisOrder: readonly string[] = [];

  /** True once a list reached the screen since the last reset. */
  public get hasPosted(): boolean { return this.posted !== undefined; }

  /** The next post is the whole list (a reloaded screen, a resync request, an error or a failed post). */
  public reset(): void { this.posted = undefined; }

  /**
   * Compares a read with the list last posted, brief by brief. Returns the basis: a token that changes exactly when
   * any brief's content or the order changed since the previous read.
   */
  public observe(entries: readonly ProjectTaskEntry[]): string {
    const ids = entries.map(entry => entry.id);
    // Duplicate or missing IDs cannot be keyed; such a list is always posted whole.
    const keyed = ids.every(id => typeof id === "string") && new Set(ids).size === ids.length;
    const texts = keyed ? new Map<string, string>() : undefined;
    if (texts) for (const entry of entries) texts.set(entry.id, this.text(entry));
    const sameAsBasis = texts !== undefined && this.basisTexts !== undefined && sameOrder(ids, this.basisOrder)
      && [...texts].every(([id, text]) => this.basisTexts!.get(id) === text);
    if (!sameAsBasis) { this.basisCount++; this.basisTexts = texts; this.basisOrder = ids; }
    const posted = this.posted;
    const changed = texts && posted ? entries.filter(entry => posted.texts.get(entry.id) !== texts.get(entry.id)) : entries;
    this.read = { entries, texts, order: ids, changed, orderChanged: !posted || !sameOrder(ids, posted.order) };
    return "tasks:" + this.basisCount;
  }

  /**
   * The message for the last observed read and the other fields: the whole list when the screen holds none, the
   * changed briefs and fields otherwise, and the unchanged notice when nothing changed. The caller resets the tracker
   * when the post fails.
   */
  public message(fields: TaskFields): ProjectTasksPost {
    const read = this.read;
    if (!read) throw new Error("observe() must run before message()");
    const fieldTexts = new Map<string, string>();
    for (const [key, value] of Object.entries(fields)) if (value !== undefined) fieldTexts.set(key, JSON.stringify(value));
    const posted = this.posted;
    if (!posted || !read.texts) {
      const version = ++this.version;
      this.posted = read.texts ? { version, texts: read.texts, order: read.order, fields: fieldTexts } : undefined;
      return { type: "project.tasks", version, entries: read.entries, ...definedFields(fields) };
    }
    const set: Record<string, unknown> = {};
    for (const [key, text] of fieldTexts) if (posted.fields.get(key) !== text) set[key] = fields[key];
    const cleared = [...posted.fields.keys()].filter(key => !fieldTexts.has(key));
    if (!read.changed.length && !read.orderChanged && !Object.keys(set).length && !cleared.length) return { type: "project.tasks.unchanged" };
    const version = ++this.version;
    this.posted = { version, texts: read.texts, order: read.order, fields: fieldTexts };
    return { type: "project.tasks.delta", base: posted.version, version, changed: read.changed,
      ...(read.orderChanged ? { order: read.order } : {}), ...(Object.keys(set).length ? { set } : {}), ...(cleared.length ? { cleared } : {}) };
  }

  /** `observe` and `message` in one step. */
  public next(entries: readonly ProjectTaskEntry[], fields: TaskFields): ProjectTasksPost {
    this.observe(entries);
    return this.message(fields);
  }

  private text(entry: ProjectTaskEntry): string {
    const known = this.serialized.get(entry);
    if (known !== undefined) return known;
    const text = JSON.stringify(entry);
    this.serialized.set(entry, text);
    return text;
  }
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function definedFields(fields: TaskFields): TaskFields {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}
