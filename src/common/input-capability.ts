/**
 * The composer input a provider takes (design-main-chat 27.6): its Skills and custom commands for the "/" menu, "@" file
 * references and its image limits. The plugin's capability `input` is the only source; the extension never guesses by
 * provider name.
 */

export interface InputCommand {
  readonly name: string;
  readonly kind: "skill" | "command";
  readonly description: string;
  readonly argumentHint?: string;
  readonly path: string;
  readonly scope: string;
}

export interface ImageInputRules {
  readonly supported: boolean;
  readonly delivery?: "inline" | "file";
  readonly mediaTypes?: readonly string[];
  readonly maxBytes?: number;
  readonly maxTotalBytes?: number;
  readonly maxCount?: number;
  readonly maxDimension?: number;
  readonly reasons?: Readonly<Record<string, string>>;
  readonly reason?: string;
}

export interface InputCapability {
  readonly commands: readonly InputCommand[];
  readonly fileReferences: boolean;
  readonly images: ImageInputRules;
}

const positive = (value: unknown): number | undefined => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
const text = (value: unknown, limit: number): string | undefined => typeof value === "string" && value.length <= limit ? value : undefined;

function readCommand(value: unknown): InputCommand | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const name = text(record.name, 200), path = text(record.path, 4096), scope = text(record.scope, 40);
  if (!name || !/^[A-Za-z0-9][A-Za-z0-9:_.-]*$/.test(name) || !path || !scope || (record.kind !== "skill" && record.kind !== "command")) return undefined;
  const hint = text(record.argumentHint, 200);
  return { name, kind: record.kind, description: text(record.description, 2000) ?? "", ...(hint ? { argumentHint: hint } : {}), path, scope };
}

function readImages(value: unknown): ImageInputRules {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { supported: false };
  const record = value as Record<string, unknown>;
  const reasons = record.reasons && typeof record.reasons === "object" && !Array.isArray(record.reasons)
    ? Object.fromEntries(Object.entries(record.reasons as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    : undefined;
  const optional = (key: string, read: (item: unknown) => unknown) => { const item = read(record[key]); return item === undefined ? {} : { [key]: item }; };
  return {
    supported: record.supported === true,
    ...optional("delivery", item => item === "inline" || item === "file" ? item : undefined),
    ...optional("mediaTypes", item => Array.isArray(item) ? item.filter((type): type is string => typeof type === "string" && /^image\/[a-z0-9.+-]+$/.test(type)) : undefined),
    ...optional("maxBytes", positive), ...optional("maxTotalBytes", positive), ...optional("maxCount", positive), ...optional("maxDimension", positive),
    ...(reasons ? { reasons } : {}),
    ...optional("reason", item => text(item, 2000))
  };
}

/** The `input` capability, or undefined from an older runtime (the composer then offers no Skills or "@" files). */
export function readInputCapability(value: unknown): InputCapability | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.commands)) return undefined;
  return {
    commands: record.commands.map(readCommand).filter((command): command is InputCommand => command !== undefined),
    fileReferences: record.fileReferences === true,
    images: readImages(record.images)
  };
}

/** The first provider limit a message's images break (design-main-chat 27.5), as a localization key and its values. */
export function imageRuleViolation(images: readonly { readonly mediaType: string; readonly size: number }[], rules: ImageInputRules | undefined): { key: string; values: (string | number)[] } | undefined {
  if (!rules || images.length === 0) return undefined;
  if (!rules.supported) return { key: "ui.provider.does.not.support.image.input", values: [] };
  const mib = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MiB`;
  for (const image of images) {
    if (rules.mediaTypes && !rules.mediaTypes.includes(image.mediaType)) {
      return { key: "composer.image.type", values: [image.mediaType.replace("image/", "").toUpperCase(), rules.mediaTypes.map(type => type.replace("image/", "").toUpperCase()).join(", ")] };
    }
    if (rules.maxBytes && image.size > rules.maxBytes) return { key: "composer.image.size", values: [mib(rules.maxBytes)] };
  }
  if (rules.maxCount && images.length > rules.maxCount) return { key: "composer.image.count", values: [rules.maxCount] };
  const total = images.reduce((sum, image) => sum + image.size, 0);
  if (rules.maxTotalBytes && total > rules.maxTotalBytes) return { key: "composer.image.total", values: [mib(rules.maxTotalBytes)] };
  return undefined;
}

// Output styles, recaps and side questions a provider offers (design-main-chat 31.7): the plugin's capabilities
// `outputStyles`, `sessionRecap` and `sideQuestions` are the only source.

export interface OutputStyle {
  readonly name: string;
  readonly description?: string;
  readonly source: "builtin" | "project" | "user";
  readonly keepCodingInstructions: boolean;
}

export interface SessionCommandsCapability {
  readonly outputStyles?: { readonly items: readonly OutputStyle[]; readonly default: string; readonly application: "native" | "prompt"; readonly reason?: string };
  readonly sessionRecap?: { readonly supported: boolean; readonly auto: boolean };
  readonly sideQuestions?: { readonly supported: boolean; readonly mode: "fork" | "transcript"; readonly reason?: string };
}

const objectOf = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const STYLE_NAME = /^[A-Za-z0-9][\w .:-]{0,63}$/;
const STYLE_SOURCES = new Set(["builtin", "project", "user"]);

function readStyle(value: unknown): OutputStyle | undefined {
  const item = objectOf(value), name = text(item?.name, 64), source = item?.source;
  if (!item || !name || !STYLE_NAME.test(name) || typeof source !== "string" || !STYLE_SOURCES.has(source)) return undefined;
  const description = text(item.description, 300);
  return { name, source: source as OutputStyle["source"], keepCodingInstructions: item.keepCodingInstructions === true, ...(description ? { description } : {}) };
}

function readOutputStyles(value: unknown): SessionCommandsCapability["outputStyles"] {
  const styles = objectOf(value);
  const items = Array.isArray(styles?.items) ? styles.items.slice(0, 200).map(readStyle).filter((item): item is OutputStyle => Boolean(item)) : [];
  if (!styles || !items.length) return undefined;
  const fallback = text(styles.default, 64), reason = text(styles.reason, 500);
  return { items, default: fallback && STYLE_NAME.test(fallback) ? fallback : "default",
    application: styles.application === "native" ? "native" : "prompt", ...(reason ? { reason } : {}) };
}

function readSideQuestions(value: unknown): SessionCommandsCapability["sideQuestions"] {
  const side = objectOf(value);
  if (!side || typeof side.supported !== "boolean") return undefined;
  const reason = text(side.reason, 500);
  return { supported: side.supported, mode: side.mode === "fork" ? "fork" : "transcript", ...(reason ? { reason } : {}) };
}

/** The three capabilities of one `exec.py capabilities` document; each is absent on older runtimes. */
export function readSessionCommandsCapability(document: Record<string, unknown>): SessionCommandsCapability {
  const outputStyles = readOutputStyles(document.outputStyles), sideQuestions = readSideQuestions(document.sideQuestions);
  const recap = objectOf(document.sessionRecap);
  return { ...(outputStyles ? { outputStyles } : {}), ...(sideQuestions ? { sideQuestions } : {}),
    ...(recap && typeof recap.supported === "boolean" ? { sessionRecap: { supported: recap.supported, auto: recap.auto !== false } } : {}) };
}
