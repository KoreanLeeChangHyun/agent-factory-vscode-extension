import type { Memento } from "vscode";
import { homeResourceKey, type HomeResource } from "../../../protocol/control-home";

export const HOME_RESOURCES_KEY = "agentFactory.controlCenter.homeResources";
interface SavedResources { readonly pinned: readonly HomeResource[]; readonly recent: readonly HomeResource[] }
/** Project-scoped UI preferences, separate from execution records. Writes serialize across projects. */
export class ControlHomeResources {
  private pending: Promise<void> = Promise.resolve();
  public constructor(private readonly store?: Pick<Memento, "get" | "update">) {}
  public async snapshot(root: string, catalog: readonly HomeResource[] = []): Promise<SavedResources> {
    await this.pending;
    const saved = this.read(root);
    const latest = new Map(catalog.map(item => [homeResourceKey(item), item]));
    const merge = (items: readonly HomeResource[]) => [...new Map(items.map(item => [homeResourceKey(item), latest.get(homeResourceKey(item)) ?? item])).values()];
    return { pinned: merge(saved.pinned), recent: merge(saved.recent) };
  }
  public pin(root: string, resource: HomeResource, pinned: boolean): Promise<void> {
    return this.write(root, saved => ({ ...saved, pinned: [...saved.pinned.filter(item => homeResourceKey(item) !== homeResourceKey(resource)), ...(pinned ? [resource] : [])] }));
  }
  public visit(root: string, resource: HomeResource): Promise<void> {
    return this.write(root, saved => ({ ...saved, recent: [resource, ...saved.recent.filter(item => homeResourceKey(item) !== homeResourceKey(resource))] }));
  }
  private read(root: string): SavedResources {
    const saved = this.store?.get<Record<string, SavedResources>>(HOME_RESOURCES_KEY)?.[root];
    return { pinned: Array.isArray(saved?.pinned) ? saved.pinned : [], recent: Array.isArray(saved?.recent) ? saved.recent : [] };
  }
  private write(root: string, update: (saved: SavedResources) => SavedResources): Promise<void> {
    const operation = this.pending.then(async () => {
      if (!this.store) throw new Error("Home preferences storage unavailable");
      const all = this.store.get<Record<string, SavedResources>>(HOME_RESOURCES_KEY) ?? {};
      await this.store.update(HOME_RESOURCES_KEY, { ...all, [root]: update(this.read(root)) });
    });
    this.pending = operation.catch(() => undefined);
    return operation;
  }
}
