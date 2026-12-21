import type { QueuedMessage } from "./ports";

function takePending<TItem extends QueuedMessage>(queue: TItem[], messageId: string): TItem | undefined {
  const index = queue.findIndex(item => item.execution.messageId === messageId);
  return index < 0 ? undefined : queue.splice(index, 1)[0];
}

/** Remove the first waiting copy, in dispatch order, before its callbacks run. */
export function takeQueuedSend<TItem extends QueuedMessage>(messageId: string, pending: TItem[], lanes: readonly { readonly followUps: TItem[] }[]): TItem | undefined {
  const item = takePending(pending, messageId);
  if (item) return item;
  for (const lane of lanes) {
    const followUp = takePending(lane.followUps, messageId);
    if (followUp) return followUp;
  }
  return undefined;
}
