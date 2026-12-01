import type { QueuedMessage } from "./ports";

export interface RoutedSend<TItem extends QueuedMessage = QueuedMessage> {
  item: TItem;
  target?: string;
  flexible?: boolean;
  abort: AbortController;
}

function takePending<TItem extends QueuedMessage>(queue: TItem[], messageId: string): TItem | undefined {
  const index = queue.findIndex(item => item.execution.messageId === messageId);
  return index < 0 ? undefined : queue.splice(index, 1)[0];
}

/** Remove the first waiting copy, in dispatch order, before its callbacks run. */
export function takeQueuedSend<TItem extends QueuedMessage>(messageId: string, routed: RoutedSend<TItem>[], assigned: RoutedSend<TItem>[],
  pending: TItem[], lanes: readonly { readonly followUps: TItem[] }[]): RoutedSend<TItem> | { item: TItem } | undefined {
  for (const queue of [routed, assigned]) {
    const index = queue.findIndex(entry => entry.item.execution.messageId === messageId);
    if (index >= 0) return queue.splice(index, 1)[0];
  }
  const item = takePending(pending, messageId);
  if (item) return { item };
  for (const lane of lanes) {
    const followUp = takePending(lane.followUps, messageId);
    if (followUp) return { item: followUp };
  }
  return undefined;
}
