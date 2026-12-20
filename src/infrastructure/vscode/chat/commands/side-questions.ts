/**
 * `/btw` and `/recap` of the single chat (design-main-chat 31.3, 31.4): the plugin answers from the chat's conversation
 * without tools and without adding to it, also while a run is active, so nothing here waits for or touches the run.
 */
import { localize } from "../../../../common/localization";
import type { SideQuestionClientMessage } from "../../../../protocol/features/chat";
import type { ManagedPanel } from "../panels/managed-panel";
import type { PanelHost } from "../panels/panel-host";

type Host = Pick<PanelHost, "post" | "connectPanelRuntime">;
interface SideQuestionClient {
  sideQuestion?(agentId: string, question: string | undefined, recap: boolean): Promise<Record<string, unknown>>;
}
const MAX_ANSWER = 20_000;

/** `sideQuestion.ask`: the answer, or why there is none, as `sideQuestion.answer` with the same id. */
export async function askSideQuestion(host: Host, managed: ManagedPanel, message: SideQuestionClientMessage): Promise<void> {
  let reply: { readonly answer: string } | { readonly error: string };
  try {
    const agentId = managed.state.agentId;
    if (!agentId) throw new Error(localize("sideQuestion.empty"));
    const connection = await host.connectPanelRuntime(managed);
    if (!connection.available) throw new Error(connection.diagnostic);
    const runtime = connection.client as SideQuestionClient;
    if (!runtime.sideQuestion) throw new Error(localize("sideQuestion.unsupported"));
    const document = await runtime.sideQuestion(agentId, message.question, message.recap === true);
    if (document.status === "no-conversation") throw new Error(localize("sideQuestion.empty"));
    if (document.status !== "answered" || typeof document.answer !== "string" || !document.answer.trim()) throw new Error(localize("sideQuestion.invalid"));
    reply = { answer: document.answer.slice(0, MAX_ANSWER) };
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) };
  }
  await host.post(managed.panel, { type: "sideQuestion.answer", id: message.id, ...reply });
}
