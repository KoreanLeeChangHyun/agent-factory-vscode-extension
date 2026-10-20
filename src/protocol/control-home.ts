import type { DocumentSource } from "../infrastructure/vscode/windows/document-library";
import type { NoteScope } from "../infrastructure/vscode/settings/note-store";

/** Navigation metadata only. Note bodies and document contents never enter the home catalog. */
export type HomeResource = { readonly title: string; readonly detail: string } & (
  | { readonly kind: "document"; readonly source: DocumentSource; readonly path: string }
  | { readonly kind: "note"; readonly scope: NoteScope; readonly id: string }
  | { readonly kind: "folder"; readonly path: string });

export const homeResourceKey = (resource: HomeResource): string => resource.kind === "document"
  ? JSON.stringify([resource.kind, resource.source, resource.path]) : resource.kind === "note"
    ? JSON.stringify([resource.kind, resource.scope, resource.id]) : JSON.stringify([resource.kind, resource.path]);

export type ControlHomeMessage =
  | { readonly type: "control.home.request" }
  | { readonly type: "control.home.folder" }
  | { readonly type: "control.home.open"; readonly key: string }
  | { readonly type: "control.home.pin"; readonly key: string; readonly pinned: boolean }
  | { readonly type: "control.home.settings"; readonly section: "general" | "providers" }
  | { readonly type: "control.home.visit"; readonly scope: NoteScope; readonly id: string };

export function parseControlHomeMessage(value: unknown): ControlHomeMessage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  const text = (item: unknown, max: number): item is string => typeof item === "string" && item.length > 0 && item.length <= max && !item.includes("\0");
  if (v.type === "control.home.request" || v.type === "control.home.folder") return { type: v.type };
  if (v.type === "control.home.open" && text(v.key, 8192)) return { type: v.type, key: v.key };
  if (v.type === "control.home.pin" && text(v.key, 8192) && typeof v.pinned === "boolean") return { type: v.type, key: v.key, pinned: v.pinned };
  if (v.type === "control.home.settings" && (v.section === "general" || v.section === "providers")) return { type: v.type, section: v.section };
  if (v.type === "control.home.visit" && (v.scope === "global" || v.scope === "workspace") && text(v.id, 256)) return { type: v.type, scope: v.scope, id: v.id };
  return undefined;
}
