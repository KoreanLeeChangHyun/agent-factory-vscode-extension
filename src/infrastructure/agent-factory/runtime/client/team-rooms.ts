/** Team rooms, messages and owner reservations through the plugin's `messages.py` (moved from `agent-client.ts`, unit 30). */
import { lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type * as OwnerMentionsTypes from "../../../../modules/owners";
import type { TeamMemberProfile, TeamRoomEntry, TeamRoomEntryKind, TeamRoomSummary, TeamStatusRow } from "../../../../protocol/messages";
import { isMissingFile } from "../managed-files";
import { MANAGED_ID, readRecordOrUndefined } from "../records/records";
import type { ClientCore } from "./client-core";

const ROOM_ENTRY_KINDS = ["room-post", "room-direct", "claim", "release", "change", "conflict"] as const;

/** A session's one-to-one conversations (messages.py dms): the other session, the entry count and the newest entry. */
export interface TeamDirects {
  readonly conversations: readonly { readonly room: string; readonly with: string; readonly entries: number; readonly lastAt?: string; readonly lastFrom?: string; readonly lastText?: string }[];
  readonly profiles: Readonly<Record<string, TeamMemberProfile>>;
}

/** A room as messages.py room returns it; the project room adds its status board. */
export interface TeamRoomContent {
  readonly members: readonly string[]; readonly entries: readonly TeamRoomEntry[]; readonly profiles: Readonly<Record<string, TeamMemberProfile>>;
  readonly unreadable?: number; readonly status?: readonly TeamStatusRow[];
}

function statusRow(item: unknown): TeamStatusRow[] {
  const row = readRecordOrUndefined(item);
  if (!row || typeof row.conductor !== "string") return [];
  const strings = (value: unknown) => Array.isArray(value) ? value.filter((name): name is string => typeof name === "string") : [];
  const claims = (Array.isArray(row.claims) ? row.claims : []).flatMap(claim => {
    const value = readRecordOrUndefined(claim);
    return value && typeof value.id === "string" && typeof value.text === "string"
      ? [{ id: value.id, text: value.text, paths: strings(value.paths), ...(typeof value.createdAt === "string" ? { createdAt: value.createdAt } : {}) }] : [];
  });
  return [{ conductor: row.conductor, active: row.active === true,
    performers: Number.isSafeInteger(row.performers) ? row.performers as number : 0, working: strings(row.working), claims,
    ...(typeof row.lastActivity === "string" ? { lastActivity: row.lastActivity } : {}) }];
}

export async function teamRooms(client: ClientCore): Promise<readonly TeamRoomSummary[]> {
  const script = join(dirname(client.execPath), "messages.py");
  try { await lstat(script); } catch (error) { if (isMissingFile(error)) return []; throw error; }
  const rooms = (await client.pluginCommand("messages.py", ["rooms"])).rooms;
  return (Array.isArray(rooms) ? rooms : []).flatMap(item => {
    const value = readRecordOrUndefined(item);
    const text = (key: "lastAt" | "lastFrom" | "lastKind" | "lastText") => value && typeof value[key] === "string" ? { [key]: value[key] as string } : {};
    const kind = value && ["project", "session"].includes(value.kind as string) ? { kind: value.kind as "project" | "session" } : {};
    return value && typeof value.room === "string" && typeof value.entries === "number"
      ? [{ room: value.room, entries: value.entries, ...kind, ...text("lastAt"), ...text("lastFrom"), ...text("lastKind"), ...text("lastText") }] : [];
  });
}

export async function teamReservations(client: ClientCore, room: string): Promise<readonly OwnerMentionsTypes.OwnerReservation[]> {
  const value = await client.pluginCommand("messages.py", ["reservations", "--room", room]);
  return (Array.isArray(value.reservations) ? value.reservations : []).flatMap(item => {
    const entry = readRecordOrUndefined(item);
    return entry && typeof entry.id === "string" && typeof entry.owner === "string" && typeof entry.dueAt === "string" && typeof entry.note === "string"
      ? [{ id: entry.id, owner: entry.owner, dueAt: entry.dueAt, note: entry.note,
        ...(entry.importance === "high" || entry.importance === "normal" || entry.importance === "low" ? { importance: entry.importance } : {}) }] : [];
  });
}

export async function teamRoom(client: ClientCore, room: string): Promise<TeamRoomContent> {
  return roomContent(await client.pluginCommand("messages.py", ["room", "--room", room, "--limit", "0"]));
}

/** One session's one-to-one conversations with Main sessions of other chats (messages.py dms, Human 2026-12-05). */
export async function teamDirects(client: ClientCore, agentId: string): Promise<TeamDirects> {
  const value = await client.pluginCommand("messages.py", ["dms", "--agent", agentId]);
  const conversations = (Array.isArray(value.conversations) ? value.conversations : []).flatMap(item => {
    const entry = readRecordOrUndefined(item);
    const text = (key: "lastAt" | "lastFrom" | "lastText") => entry && typeof entry[key] === "string" ? { [key]: entry[key] as string } : {};
    return entry && typeof entry.room === "string" && typeof entry.with === "string" && MANAGED_ID.test(entry.with) && typeof entry.entries === "number"
      ? [{ room: entry.room, with: entry.with, entries: entry.entries, ...text("lastAt"), ...text("lastFrom"), ...text("lastText") }] : [];
  });
  return { conversations, profiles: profilesOf(value.profiles) };
}

/** One session's conversation with another, as both sides see it (messages.py dm); empty while neither has written. */
export async function teamDirect(client: ClientCore, agentId: string, other: string): Promise<TeamRoomContent> {
  return roomContent(await client.pluginCommand("messages.py", ["dm", "--agent", agentId, "--with", other, "--limit", "0"]));
}

function profilesOf(value: unknown): Record<string, TeamMemberProfile> {
  const profiles: Record<string, TeamMemberProfile> = {};
  for (const [agentId, item] of Object.entries(readRecordOrUndefined(value) ?? {})) {
    const profile = readRecordOrUndefined(item);
    if (!profile || !MANAGED_ID.test(agentId)) continue;
    const field = (key: keyof TeamMemberProfile) => typeof profile[key] === "string" ? { [key]: profile[key] as string } : {};
    profiles[agentId] = { ...field("role"), ...field("workProfile"), ...field("provider"), ...field("model") };
  }
  return profiles;
}

function roomContent(value: Record<string, unknown>): TeamRoomContent {
  const members = Array.isArray(value.members) ? value.members.filter((item): item is string => typeof item === "string") : [];
  const entries = (Array.isArray(value.entries) ? value.entries : []).flatMap((item): TeamRoomEntry[] => {
    const entry = readRecordOrUndefined(item), from = readRecordOrUndefined(entry?.from);
    if (!entry || typeof entry.id !== "string" || typeof entry.text !== "string" || !from) return [];
    const text = (key: string, source: Record<string, unknown>) => typeof source[key] === "string" ? { [key]: source[key] as string } : {};
    const list = (key: "mentions" | "paths" | "claimIds" | "sessions") =>
      Array.isArray(entry[key]) ? { [key]: (entry[key] as unknown[]).filter((name): name is string => typeof name === "string") } : {};
    const kind = (ROOM_ENTRY_KINDS as readonly string[]).includes(entry.kind as string) ? entry.kind as TeamRoomEntryKind : "room-post";
    return [{ id: entry.id, kind, text: entry.text,
      from: { ...text("agentId", from), ...text("role", from), ...text("provider", from), ...text("actor", from) },
      ...text("createdAt", entry), ...text("to", entry), ...text("replyTo", entry),
      ...list("mentions"), ...list("paths"), ...list("claimIds"), ...list("sessions") }];
  });
  const profiles = profilesOf(value.profiles);
  // Files the plugin could not read are counted, never silently dropped.
  const unreadable = Number.isSafeInteger(value.unreadable) && Number(value.unreadable) > 0 ? { unreadable: value.unreadable as number } : {};
  const status = Array.isArray(value.status) ? { status: value.status.flatMap(statusRow) } : {};
  return { members, entries, profiles, ...unreadable, ...status };
}
