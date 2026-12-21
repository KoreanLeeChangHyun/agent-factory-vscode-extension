/**
 * Artifacts beside the chat (design-main-chat 33): the panel and the project list ask the host through one call message,
 * and the host answers with one reply; it also tells a chat when its conversation made or revised an artifact.
 * The plugin CLI `artifact.py` owns the files and records; the host only runs it and does the editor-side actions.
 */

export const ARTIFACT_OPERATIONS = ["watch", "list", "show", "save", "comment", "resolve", "export", "action", "forward", "reveal"] as const;
export type ArtifactOperation = typeof ARTIFACT_OPERATIONS[number];
export const ARTIFACT_TYPES = ["html", "markdown", "svg", "image", "diagram", "data", "code", "text", "file"] as const;
export const ARTIFACT_DOMAINS = ["output", "media", "diagram", "data", "model", "software", "interactive", "evidence", "release", "other"] as const;
export const ARTIFACT_ACTIONS = ["open", "browser"] as const;

export interface ArtifactCallArguments {
  readonly id?: string;
  readonly version?: number;
  readonly query?: string;
  readonly kind?: typeof ARTIFACT_TYPES[number];
  readonly domain?: typeof ARTIFACT_DOMAINS[number];
  readonly content?: string;
  readonly text?: string;
  readonly excerpt?: string;
  readonly selector?: string;
  readonly commentId?: string;
  readonly reopen?: boolean;
  readonly format?: "native" | "png";
  readonly dataUrl?: string;
  readonly action?: typeof ARTIFACT_ACTIONS[number];
  readonly ownerAgentId?: string;
}

/** The webview messages of this feature; one part of `ClientMessage` (protocol/messages.ts). */
export type ArtifactsClientMessage =
  | { readonly type: "artifact.call"; readonly requestId: string; readonly op: ArtifactOperation; readonly args: ArtifactCallArguments };

/** The host messages of this feature; one part of `HostMessage` (protocol/messages.ts). */
export type ArtifactsHostMessage =
  | { readonly type: "artifact.reply"; readonly requestId: string; readonly op: ArtifactOperation; readonly ok: boolean;
      readonly data?: Readonly<Record<string, unknown>>; readonly error?: string }
  /** A version was added (`open`: this chat's conversation made it, so the panel opens). */
  | { readonly type: "artifact.changed"; readonly id: string; readonly version: number; readonly title: string; readonly open: boolean }
  /** A comment on an artifact this chat's conversation made, to send here as the Human's request. */
  | { readonly type: "artifact.request"; readonly text: string }
  /** Open this artifact in the panel (from the project artifact list of another window). */
  | { readonly type: "artifact.reveal"; readonly id: string; readonly version?: number };

const ID = /^(?:art-\d{8}T\d{12}Z-[a-f\d]{8}|file:[a-z]{1,16}\/[^/\\\0]{1,255})$/;
const COMMENT = /^cmt-\d{8}T\d{12}Z-[a-f\d]{8}$/;
const AGENT = /^[A-Za-z\d][\w.:-]{0,127}$/;
const REQUEST = /^[\w.:-]{1,64}$/;
const PNG = /^data:image\/png;base64,[A-Za-z\d+/=]+$/;
const MAX_CONTENT = 8 * 1024 * 1024;
const MAX_IMAGE = 32 * 1024 * 1024;

const pattern = (expression: RegExp) => (value: unknown) => typeof value === "string" && expression.test(value);
const oneOf = (values: readonly unknown[]) => (value: unknown) => values.includes(value);
const textUpTo = (max: number) => (value: unknown) => typeof value === "string" && value.length <= max && !value.includes("\0");

/** Each argument's check; an argument not named here never reaches the host. */
const ARGUMENTS: Readonly<Record<keyof ArtifactCallArguments, (value: unknown) => boolean>> = {
  id: pattern(ID),
  version: value => Number.isSafeInteger(value) && (value as number) >= 1,
  kind: oneOf(ARTIFACT_TYPES),
  domain: oneOf(ARTIFACT_DOMAINS),
  commentId: pattern(COMMENT),
  ownerAgentId: pattern(AGENT),
  reopen: value => typeof value === "boolean",
  format: oneOf(["native", "png"]),
  action: oneOf(ARTIFACT_ACTIONS),
  query: textUpTo(200),
  content: textUpTo(MAX_CONTENT),
  text: textUpTo(8000),
  excerpt: textUpTo(4000),
  selector: textUpTo(500),
  dataUrl: value => typeof value === "string" && value.length <= MAX_IMAGE && PNG.test(value)
};

/** The known arguments when every one present is valid; undefined otherwise. */
function callArguments(args: unknown): Record<string, unknown> | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const raw = args as Record<string, unknown>, parsed: Record<string, unknown> = {};
  for (const [key, valid] of Object.entries(ARGUMENTS)) {
    if (raw[key] === undefined) continue;
    if (!valid(raw[key])) return undefined;
    parsed[key] = raw[key];
  }
  return parsed;
}

/** Validates one message of this feature (`parseClientMessage` has already checked its type name). */
export function parseArtifactsMessage(value: Record<string, unknown>): ArtifactsClientMessage | undefined {
  const { requestId, op } = value;
  if (typeof requestId !== "string" || !REQUEST.test(requestId) || !(ARTIFACT_OPERATIONS as readonly unknown[]).includes(op)) return undefined;
  const parsed = callArguments(value.args === undefined ? {} : value.args);
  if (!parsed) return undefined;
  const needs: Partial<Record<ArtifactOperation, readonly string[]>> = {
    show: ["id"], save: ["id", "content"], comment: ["id", "text"], resolve: ["id", "commentId"], export: ["id"],
    action: ["id", "action"], forward: ["ownerAgentId", "text"]
  };
  if ((needs[op as ArtifactOperation] ?? []).some(key => parsed[key] === undefined)) return undefined;
  if (op === "export" && parsed.format === "png" && parsed.dataUrl === undefined) return undefined;
  return { type: "artifact.call", requestId, op: op as ArtifactOperation, args: parsed as ArtifactCallArguments };
}
