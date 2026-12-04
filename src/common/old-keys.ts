/**
 * Storage keys this extension kept before refactoring units moved their values into the plugin (unit 30; 사용자님
 * 2026-12-03, message 8a5f46ba, "2": delete them now). Each one-time import removes its project's entry only after the
 * plugin confirmed it holds the value; a key whose map is left empty is removed. Removing what is already gone changes
 * nothing, so it may run again.
 */
export interface OldKeyStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

/** Removes `root` from the per-project map under each key; true when something was removed. */
export async function forgetProjectEntries(store: OldKeyStore | undefined, keys: readonly string[], root: string): Promise<boolean> {
  let changed = false;
  for (const key of keys) {
    const map = store?.get<unknown>(key);
    if (!store || !map || typeof map !== "object" || Array.isArray(map) || !Object.hasOwn(map, root)) continue;
    const rest = Object.fromEntries(Object.entries(map).filter(([project]) => project !== root));
    await store.update(key, Object.keys(rest).length ? rest : undefined);
    changed = true;
  }
  return changed;
}
