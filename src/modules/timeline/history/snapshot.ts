/**
 * The plugin's `history` snapshot as the timeline shows it (refactoring unit E4). The plugin selects a conversation's
 * finished runs and reads their request, result, interview questions and generated images; this only turns a page
 * into timeline messages, oldest first, with the same message identities the runtime client gave them before.
 */
import { TASK_MODES, type SavedConversation, type TaskMode } from "../../../common/types/agent-runtime";
import { parseInterviewQuestion } from "../../../common/types/business-mode";
import type { ConversationRequest, HistoryEntry, HistorySnapshot } from "../../../common/types/screen-snapshot";
import type { ConversationHistory, HistoryMessage } from "../ports";
import { historyPresentation } from "./presentation";

/**
 * An image the chat staged keeps the identity of its staged file (`chat-images/<panel>/<xx>/<id>.<ext>`), so the chat
 * that staged it can show its preview again; any other attachment is named after its run and place.
 */
function attachmentId(uri: string | undefined, runId: string, index: number): string {
  const staged = /\/chat-images\/[^/]+\/[^/]{2}\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\.(?:png|jpe?g|gif|webp)$/i.exec(uri ?? "");
  return staged?.[1] ?? `${runId}-attachment-${index + 1}`;
}

/** One page of messages: each run's request, its interview questions, then its answer with generated images. */
export function historyMessages(entries: readonly HistoryEntry[]): ConversationHistory["messages"] {
  const messages: HistoryMessage[] = [];
  for (const entry of [...entries].reverse()) {
    const runId = entry.runId;
    const taskMode = TASK_MODES.includes(entry.taskMode as TaskMode) ? entry.taskMode as TaskMode : "direct";
    const { attachments, ...presentation } = historyPresentation(entry.request ?? "", taskMode, entry.goalMode === true);
    messages.push({ type: "user", id: `history-user-${runId}`, runId, ...presentation,
      ...(attachments?.length ? { attachments: attachments.map((attachment, index) => ({ ...attachment, id: attachmentId(attachment.uri, runId, index) })) } : {}) });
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
  return { conversationId, messages: historyMessages(snapshot.entries), ...(nextBefore ? { nextBefore } : {}) };
}

/** Whether a page is the last one of the agent's current conversation (where a fork's source conversation goes). */
export function endsCurrentConversation(snapshot: HistorySnapshot): boolean {
  return !snapshot.page.next && snapshot.conversation?.id === snapshot.conversation?.current;
}

/** The agent's earlier conversations, newest first; with the plugin's requests (`screen.py conversations`), each also
 * carries the Human's messages that title and search it in the chat's list (single-uiux H). */
export function savedConversations(snapshot: Pick<HistorySnapshot, "conversations">): readonly SavedConversation[] {
  return [...snapshot.conversations ?? []].map(({ conversationId, startedAt, runCount, requests }) =>
    ({ conversationId, startedAt, runCount, ...(requests ? { questions: conversationQuestions(requests) } : {}) }))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** Matches the numbered envelope lines the chat's queued sends are restored with (`historyPresentation`). */
const QUEUED_ENVELOPE_LINE = /^--- 대기 메시지 \d+ (?:시작|끝) ---$/m;

/**
 * The Human's messages of a conversation, oldest first, as a restored timeline shows them: each request without its
 * recorded guidance; a background notification is no message; queued sends sent together count one by one; a message
 * of attachments only is named by its attachments.
 */
export function conversationQuestions(requests: readonly ConversationRequest[]): readonly string[] {
  const questions: string[] = [];
  for (const entry of requests) {
    if (typeof entry.request !== "string") continue;
    const taskMode = TASK_MODES.includes(entry.taskMode as TaskMode) ? entry.taskMode as TaskMode : "direct";
    const { text, submission, attachments } = historyPresentation(entry.request, taskMode, entry.goalMode === true);
    if (submission.backgroundContinuation) continue;
    const parts = text.split(QUEUED_ENVELOPE_LINE).map(part => part.trim()).filter(Boolean);
    if (parts.length) questions.push(...parts);
    else if (attachments?.length) questions.push(attachments.map(attachment => attachment.name).join(", "));
  }
  return questions;
}
