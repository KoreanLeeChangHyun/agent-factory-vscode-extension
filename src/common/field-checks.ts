// Field checks the webview message validators share (protocol/validator.ts and protocol/features/*, refactoring unit E10).
import type { AttachmentKind, AttachmentReference } from "./types/attachment";

export const attachmentKinds = new Set<AttachmentKind>(["file", "folder", "image"]);
export const reasoningEfforts = new Set(["none", "low", "medium", "high", "xhigh", "max"]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isRuntimeId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}

export function parseAttachment(value: unknown): AttachmentReference | undefined {
  if (
    !isRecord(value) ||
    !isRuntimeId(value.id) ||
    typeof value.name !== "string" ||
    !value.name || value.name.length > 255 ||
    typeof value.kind !== "string" ||
    !attachmentKinds.has(value.kind as AttachmentKind)
  ) {
    return undefined;
  }

  if (
    (value.uri !== undefined && (typeof value.uri !== "string" || value.uri.length > 8192 || /[\u0000-\u001f]/.test(value.uri))) ||
    (value.previewUri !== undefined && (typeof value.previewUri !== "string" || value.previewUri.length > 8192)) ||
    (value.mediaType !== undefined && (typeof value.mediaType !== "string" || value.mediaType.length > 100)) ||
    (value.size !== undefined && (typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size < 0))
  ) {
    return undefined;
  }

  return {
    id: value.id,
    name: value.name,
    kind: value.kind as AttachmentKind,
    ...(typeof value.uri === "string" ? { uri: value.uri } : {}),
    ...(typeof value.previewUri === "string" ? { previewUri: value.previewUri } : {}),
    ...(typeof value.mediaType === "string" ? { mediaType: value.mediaType } : {}),
    ...(typeof value.size === "number" ? { size: value.size } : {})
  };
}
