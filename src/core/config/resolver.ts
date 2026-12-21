import { DEFAULT_PERFORMER_STATUS_ITEMS, DEFAULT_STATUS_ITEMS } from "./defaults";
import { STATUS_ITEM_IDS, type StatusItemId } from "./types";

const knownStatusItems = new Set<string>(STATUS_ITEM_IDS);

export function resolveStatusItems(
  configured: readonly unknown[] | undefined
): readonly StatusItemId[] {
  if (!Array.isArray(configured)) {
    return DEFAULT_STATUS_ITEMS;
  }

  const resolved: StatusItemId[] = [];
  for (const value of configured) {
    if (
      typeof value === "string" &&
      knownStatusItems.has(value) &&
      !resolved.includes(value as StatusItemId)
    ) {
      resolved.push(value as StatusItemId);
    }
  }

  return configured.length === 0 || resolved.length > 0 ? resolved : DEFAULT_STATUS_ITEMS;
}

/**
 * The owner and helper status bar (performerStatusItems, kept apart from the former conductor's list: Human request
 * 2026-10-18, message 97810a9c) has its own defaults until it is changed.
 */
export function resolvePerformerStatusItems(configured: readonly unknown[] | undefined): readonly StatusItemId[] {
  if (!Array.isArray(configured)) return DEFAULT_PERFORMER_STATUS_ITEMS;
  if (configured.length > 0 && !configured.some(value => typeof value === "string" && knownStatusItems.has(value))) return DEFAULT_PERFORMER_STATUS_ITEMS;
  return resolveStatusItems(configured);
}
