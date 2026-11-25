import type { PendingSend } from "./pending-sends";

export interface RoutedSend {
  item: PendingSend;
  target?: string;
  flexible?: boolean;
  abort: AbortController;
}

function takePending(queue: PendingSend[], messageId: string): PendingSend | undefined {
  const index = queue.findIndex(item => item.execution.messageId === messageId);
  return index < 0 ? undefined : queue.splice(index, 1)[0];
}

/** Remove the first waiting copy, in dispatch order, before its callbacks run. */
export function takeQueuedSend(messageId: string, routed: RoutedSend[], assigned: RoutedSend[],
  pending: PendingSend[], lanes: readonly { readonly followUps: PendingSend[] }[]): RoutedSend | { item: PendingSend } | undefined {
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
