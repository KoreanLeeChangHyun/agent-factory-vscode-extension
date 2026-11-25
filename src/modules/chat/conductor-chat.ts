/**
 * One conductor chat per project, always titled "지휘자" (Human request 2026-10-20, message
 * 03274d73-bfa8-4f58-8456-4101df5ca1db). Other Main chats, conversation sessions and their records stay as they are.
 */
export const CONDUCTOR_CHAT_TITLE = "지휘자";

interface ConductorCandidate {
  readonly panelId: string;
  readonly title: string;
  readonly role?: string;
  readonly projectRoot?: string;
}

/**
 * Reuse a saved chat explicitly named as conductor. Soloist chats are never promoted implicitly.
 */
export function chooseConductorChat<T extends ConductorCandidate>(saved: readonly T[], projectRoot: string): T | undefined {
  const main = saved.filter(entry => (entry.role ?? "main") === "main" && entry.projectRoot === projectRoot);
  return main.find(entry => entry.title === CONDUCTOR_CHAT_TITLE);
}

/** Why a new name is refused: the conductor's name is fixed, and another chat cannot take it. */
export function conductorRenameRefusal(conductor: boolean, title: string): "fixed" | "reserved" | undefined {
  if (conductor) return "fixed";
  return title.trim() === CONDUCTOR_CHAT_TITLE ? "reserved" : undefined;
}

/**
 * The name a chat keeps after it stops being its project's conductor: the conductor's name stays reserved
 * (Human 2026-11-25, message 14073c41: "새로 생긴 대화(A07)를 정리").
 */
export const DEMOTED_CONDUCTOR_TITLE = "지휘자 (정리됨)";

/** The parts of a saved flow record (the owner window's `agentFactory.controlCenter.messageFlows`) this rule reads. */
interface ConductorFlow {
  readonly chatId: string;
  readonly sessionRole?: string;
  readonly sessionNumbers?: Readonly<Record<string, string>>;
  readonly routes?: readonly { readonly agentId?: string; readonly observedAt?: string }[];
  readonly outputs?: readonly { readonly runs?: readonly { readonly agentId?: string }[] }[];
}

export interface RecordedConductor {
  readonly chatId: string;
  /** The chat's primary Main session; its owner sessions are this ID with a `-cN` suffix. */
  readonly agentId: string;
}

/** The chat's primary Main session: owner sessions `<primary>-cN` share it; the lowest-numbered session decides. */
function primarySession(flow: ConductorFlow): string | undefined {
  const order = (agentId: string): number => Number(/^A(\d+)$/.exec(flow.sessionNumbers?.[agentId] ?? "")?.[1] ?? Infinity);
  const sessions = [...new Set([...Object.keys(flow.sessionNumbers ?? {}), ...(flow.routes ?? []).map(route => route.agentId),
    ...(flow.outputs ?? []).flatMap(output => (output.runs ?? []).map(run => run.agentId))])]
    .filter((agentId): agentId is string => typeof agentId === "string" && agentId.startsWith("main-"));
  return sessions.sort((a, b) => order(a) - order(b))[0]?.replace(/-c\d+$/, "");
}

/** How early the chat became a conductor: its lowest owner number (A01 first), then its first recorded message. */
function conductorAge(flow: ConductorFlow): readonly [number, number] {
  const numbers = Object.values(flow.sessionNumbers ?? {}).map(value => Number(/^A(\d+)$/.exec(value)?.[1] ?? Infinity));
  const times = (flow.routes ?? []).map(route => Date.parse(route.observedAt ?? "")).filter(Number.isFinite);
  return [Math.min(Infinity, ...numbers), Math.min(Infinity, ...times)];
}

/**
 * The project's conductor chats in its durable flow record whose primary session still exists, earliest first
 * (Human 2026-11-25, message 776deeaa: "지휘자는 1개여야함"). The first one is the project's single conductor: a chat
 * list that lost its designation, as when VS Code opened the folder under a new workspace identity on 2026-11-21,
 * reopens it instead of creating another, and any later conductor chat is demoted with its records kept.
 */
export function recordedConductors(flows: readonly ConductorFlow[], exists: (agentId: string) => boolean): RecordedConductor[] {
  return flows.map((flow, index) => ({ flow, index, agentId: flow.sessionRole === "conductor" ? primarySession(flow) : undefined }))
    .filter((item): item is { flow: ConductorFlow; index: number; agentId: string } => Boolean(item.agentId && exists(item.agentId)))
    .sort((a, b) => {
      const [numberA, timeA] = conductorAge(a.flow), [numberB, timeB] = conductorAge(b.flow);
      return (numberA === numberB ? 0 : numberA < numberB ? -1 : 1) || (timeA === timeB ? 0 : timeA < timeB ? -1 : 1) || a.index - b.index;
    })
    .map(item => ({ chatId: item.flow.chatId, agentId: item.agentId }));
}
