/** A personal saved prompt inserted into the composer by typing "/" and its name. */
export interface PromptShortcut {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly body: string;
  readonly revision: number;
  readonly updatedAt: string;
}
interface Storage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}
const KEY = "agentFactory.promptShortcuts.v1";
const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

export class PromptShortcutError extends Error {
  public constructor(public readonly code: "name_required" | "body_required" | "name_taken" | "changed" | "missing", message: string) {
    super(message);
  }
}

/**
 * User-level storage shared by every chat. Names and bodies are stored exactly as entered: there is no length limit
 * and nothing is trimmed or cut. Writes are serialized and revision-checked, so an edit from another chat is never
 * silently overwritten and a name is never silently reused.
 */
export class PromptShortcutStore {
  private pending: Promise<unknown> = Promise.resolve();
  public constructor(private readonly storage: Storage) {}

  public async list(): Promise<PromptShortcut[]> {
    await this.pending;
    return [...this.read()].sort((a, b) => a.name.localeCompare(b.name));
  }

  public save(input: Omit<PromptShortcut, "updatedAt">): Promise<PromptShortcut> {
    return this.serialize(async () => {
      if (!input.name.trim()) throw new PromptShortcutError("name_required", "Enter a name for the shortcut");
      if (!input.body.trim()) throw new PromptShortcutError("body_required", "Enter the prompt text");
      const all = this.read();
      const previous = all.find(item => item.id === input.id);
      if ((previous?.revision ?? 0) !== input.revision) throw new PromptShortcutError("changed", "This shortcut changed in another chat; reopen it before saving");
      if (all.some(item => item.id !== input.id && sameName(item.name, input.name))) throw new PromptShortcutError("name_taken", "A shortcut with this name already exists");
      const saved = { id: input.id, name: input.name, ...(input.description !== undefined ? { description: input.description } : {}), body: input.body, revision: input.revision + 1, updatedAt: new Date().toISOString() };
      await this.storage.update(KEY, [...all.filter(item => item.id !== input.id), saved]);
      return saved;
    });
  }

  public delete(id: string, revision: number): Promise<void> {
    return this.serialize(async () => {
      const all = this.read();
      const previous = all.find(item => item.id === id);
      if (!previous) throw new PromptShortcutError("missing", "This shortcut no longer exists");
      if (previous.revision !== revision) throw new PromptShortcutError("changed", "This shortcut changed in another chat; reopen it before deleting");
      await this.storage.update(KEY, all.filter(item => item.id !== id));
    });
  }

  private read(): PromptShortcut[] {
    const value = this.storage.get<unknown>(KEY);
    return Array.isArray(value) ? value.filter((item): item is PromptShortcut => typeof item?.id === "string" && typeof item.name === "string" && (item.description === undefined || typeof item.description === "string") && typeof item.body === "string" && Number.isSafeInteger(item.revision)) : [];
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const operation = this.pending.then(work);
    this.pending = operation.catch(() => undefined);
    return operation;
  }
}
