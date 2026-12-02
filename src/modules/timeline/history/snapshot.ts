/**
 * The plugin's `history` snapshot as the timeline shows it (refactoring unit E4). The plugin selects a conversation's
 * finished runs and reads their request, result, interview questions and generated images; this only turns a page
 * into timeline messages, oldest first, with the same message identities the runtime client gave them before.
 */
import { TASK_MODES, type SavedConversation, type TaskMode } from "../../../common/types/agent-runtime";
import { parseInterviewQuestion } from "../../../common/types/business-mode";
import type { HistorySnapshot } from "../../../common/types/screen-snapshot";
import type { ConversationHistory, HistoryMessage } from "../ports";
import { historyPresentation } from "./presentation";

/** One page of messages: each run's request, its interview questions, then its answer with generated images. */
export function historyMessages(snapshot: HistorySnapshot): ConversationHistory["messages"] {
  const messages: HistoryMessage[] = [];
  for (const entry of [...snapshot.entries].reverse()) {
    const runId = entry.runId;
    const taskMode = TASK_MODES.includes(entry.taskMode as TaskMode) ? entry.taskMode as TaskMode : "direct";
    messages.push({ type: "user", id: `history-user-${runId}`, runId,
      ...historyPresentation(entry.request ?? "", taskMode, entry.goalMode === true) });
    for (const { line, question: raw } of entry.interviewQuestions ?? []) {
      const question = parseInterviewQuestion(raw);
      if (question) messages.push({ type: "interview", id: `history-interview-${runId}-${line}`, runId, text: question.text, question });
    }
    // The snapshot's JSON keys are sorted; images keep the field order the runtime client always gave them.
    const response = entry.result ?? "", images = (entry.images ?? []).map(({ id, phase, src, digest }) =>
      ({ id, phase, ...(src !== undefined ? { src } : {}), ...(digest !== undefined ? { digest } : {}) }));
    if (response || images.length) messages.push({ type: "assistant", id: `history-assistant-${runId}`, runId, text: response, phase: "final", ...(images.length ? { images } : {}) });
  }
  return messages;
}

/** The page as conversation history: the selected conversation, its messages and the `before` of the next page. */
export function historyPage(snapshot: HistorySnapshot): ConversationHistory {
  const conversationId = snapshot.conversation?.id ?? undefined;
  const nextBefore = snapshot.page.next ?? undefined;
  return { conversationId, messages: historyMessages(snapshot), ...(nextBefore ? { nextBefore } : {}) };
}

/** Whether a page is the last one of the agent's current conversation (where a fork's source conversation goes). */
export function endsCurrentConversation(snapshot: HistorySnapshot): boolean {
  return !snapshot.page.next && snapshot.conversation?.id === snapshot.conversation?.current;
}

/** The agent's earlier conversations, newest first. */
export function savedConversations(snapshot: Pick<HistorySnapshot, "conversations">): readonly SavedConversation[] {
  return [...snapshot.conversations ?? []].map(({ conversationId, startedAt, runCount }) => ({ conversationId, startedAt, runCount }))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
