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
export interface ConductorFlow {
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

/** A chat the plugin demoted: it keeps its records and its name becomes DEMOTED_CONDUCTOR_TITLE. */
export interface DemotedConductor {
  readonly chatId: string;
  readonly agentId: string | null;
}

/**
 * The project's conductor as the plugin records it (unit P14 `conductor.json`, K15; unit E8 shows it): ON or OFF, its
 * chat and first session, and the chats demoted. The extension keeps no designation of its own.
 */
export interface ConductorDesignation {
  readonly enabled: boolean;
  readonly chatId: string | null;
  readonly agentId: string | null;
  readonly demoted: readonly DemotedConductor[];
}

/** One designation command's result: the record after it, whether ON designated the requesting chat, the chats it demoted. */
export interface DesignationChange {
  readonly conductor: ConductorDesignation | null;
  readonly created: boolean;
  readonly demoted: readonly DemotedConductor[];
}

/** The plugin's designation commands (`conductor_queue.py designation|conductor-on|conductor-off|conductor-recover`). */
export interface DesignationPort {
  read(): Promise<ConductorDesignation | null>;
  /**
   * ON: keeps the recorded conductor, else the earliest conductor chat of `flows`, else `chatId`; demotes later ones.
   * `deleted` are chats the Human deleted from the chat list: none of them is kept or chosen.
   */
  on(chatId: string, agentId: string | undefined, flows: readonly unknown[], deleted?: readonly string[]): Promise<DesignationChange>;
  off(): Promise<DesignationChange>;
  /** Startup repair: one conductor among the flow records' conductor chats; ON or OFF is unchanged. */
  recover(flows: readonly unknown[], deleted?: readonly string[]): Promise<DesignationChange>;
}

type DesignationCommand = (args: readonly string[]) => Promise<{ readonly exitCode: number | null; readonly stdout: string; readonly stderr: string }>;
/** Writes the flow records to a private file for one command and removes it afterwards. */
type FlowsFile = <T>(flows: readonly unknown[], use: (path: string) => Promise<T>) => Promise<T>;

const text = (value: unknown): string | null => typeof value === "string" && value ? value : null;

function demotedList(value: unknown): DemotedConductor[] {
  return (Array.isArray(value) ? value : []).flatMap(item => {
    const chatId = text((item as { chatId?: unknown } | null)?.chatId);
    return chatId ? [{ chatId, agentId: text((item as { agentId?: unknown }).agentId) }] : [];
  });
}

function designationOf(value: unknown): ConductorDesignation | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const chatId = text(record.chatId);
  return { enabled: record.enabled === true && Boolean(chatId), chatId, agentId: text(record.agentId), demoted: demotedList(record.demoted) };
}

/** The designation port over the plugin's `conductor_queue.py` (unit E8). A refused or failed command is an error. */
export function pluginDesignation(command: DesignationCommand, flowsFile: FlowsFile): DesignationPort {
  const run = async (args: readonly string[]): Promise<Record<string, unknown>> => {
    const output = await command(args);
    let document: Record<string, unknown> | undefined;
    try { document = JSON.parse(output.stdout) as Record<string, unknown>; } catch { document = undefined; }
    if (output.exitCode === 0 && document?.kind === "conductor-designation") return document;
    const error = (document?.error ?? {}) as { code?: unknown; message?: unknown };
    throw Object.assign(new Error(`conductor_queue.py ${args[0]} failed: ${typeof error.message === "string" ? error.message : output.stderr.trim() || `exit code ${output.exitCode}`}`),
      typeof error.code === "string" ? { code: error.code } : {});
  };
  const change = (document: Record<string, unknown>): DesignationChange =>
    ({ conductor: designationOf(document.conductor), created: document.created === true, demoted: demotedList(document.demoted) });
  return {
    read: async () => designationOf((await run(["designation"])).conductor),
    on: (chatId, agentId, flows, deleted = []) => flowsFile(flows, async path => change(await run(["conductor-on", "--chat-id", chatId,
      ...(agentId ? ["--agent", agentId] : []), "--flows-file", path, ...deleted.flatMap(id => ["--deleted-chat", id])]))),
    off: async () => change(await run(["conductor-off"])),
    recover: (flows, deleted = []) => flowsFile(flows, async path =>
      change(await run(["conductor-recover", "--flows-file", path, ...deleted.flatMap(id => ["--deleted-chat", id])])))
  };
}
