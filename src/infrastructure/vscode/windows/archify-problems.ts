import type { ArchifyDiagnostic } from "../../agent-factory/projects/archify-client";

/** Zero-based line/character span in the JSON source, as VS Code ranges count them. */
export interface ArchifySpan {
  readonly line: number;
  readonly character: number;
  readonly endLine: number;
  readonly endCharacter: number;
}

export interface ArchifyProblem {
  readonly message: string;
  readonly span?: ArchifySpan;
}

/** What one failed render tells the author: a summary, each finding, and whether the JSON itself is at fault. */
export interface ArchifyProblemReport {
  readonly summary: string;
  readonly problems: readonly ArchifyProblem[];
  /** False for host conditions (trust, file name) that the Problems panel must not attribute to the JSON. */
  readonly content: boolean;
}

/** A host condition (workspace trust, file name) that keeps the diagram closed without being a fault in the JSON. */
export class ArchifyHostCondition extends Error {}

/** Offset and length of the JSON value a pointer such as `/components/0/type` names, or undefined. */
export function jsonPointerOffset(text: string, pointer: string): { offset: number; length: number } | undefined {
  const segments = pointer.split("/").slice(1).map(part => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  let position = 0;
  const space = () => { while (position < text.length && /\s/.test(text.charAt(position))) position++; };
  const string = () => {
    const start = position++;
    while (position < text.length && text.charAt(position) !== '"') position += text.charAt(position) === "\\" ? 2 : 1;
    position++;
    return text.slice(start, position);
  };
  const skip = (): void => {
    space();
    const open = text.charAt(position);
    if (open === '"') { string(); return; }
    if (open !== "{" && open !== "[") { while (position < text.length && !/[\s,\]}]/.test(text.charAt(position))) position++; return; }
    position++; space();
    if (text.charAt(position) === (open === "{" ? "}" : "]")) { position++; return; }
    while (position < text.length) {
      if (open === "{") { space(); string(); space(); position++; }
      skip(); space();
      if (text.charAt(position++) !== ",") return;
    }
  };
  try {
    for (const segment of segments) {
      space();
      if (text.charAt(position) === "{") {
        position++;
        for (;;) {
          space();
          if (text.charAt(position) !== '"') return undefined;
          const key = JSON.parse(string()) as string;
          space(); position++;
          if (key === segment) break;
          skip(); space();
          if (text.charAt(position++) !== ",") return undefined;
        }
      } else if (text.charAt(position) === "[" && /^\d+$/.test(segment)) {
        position++;
        for (let index = 0; index < Number(segment); index++) {
          skip(); space();
          if (text.charAt(position++) !== ",") return undefined;
        }
        space();
        if (text.charAt(position) === "]") return undefined;
      } else return undefined;
    }
    space();
    const start = position;
    skip();
    if (start >= text.length) return undefined;
    // An object or array is marked by its first line, not its whole body.
    const newline = text.indexOf("\n", start);
    const end = /[[{]/.test(text.charAt(start)) && newline >= 0 && newline < position ? newline : position;
    return { offset: start, length: Math.max(1, end - start) };
  } catch {
    return undefined;
  }
}

/** Offset of the first JSON syntax error, which V8's messages do not always state; undefined when the text is valid. */
export function jsonSyntaxOffset(text: string): number | undefined {
  let position = 0;
  const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const fail = (): never => { throw new RangeError(String(position)); };
  const space = () => { while (" \t\n\r".includes(text.charAt(position)) && position < text.length) position++; };
  const string = () => {
    if (text.charAt(position) !== '"') fail();
    position++;
    while (position < text.length) {
      const character = text.charAt(position);
      if (character === '"') { position++; return; }
      if (character < " ") fail();
      if (character === "\\") {
        const escaped = text.charAt(position + 1);
        if ('"\\/bfnrt'.includes(escaped) && escaped) position += 2;
        else if (escaped === "u" && /^[\da-fA-F]{4}$/.test(text.slice(position + 2, position + 6))) position += 6;
        else { position++; fail(); }
      } else position++;
    }
    fail();
  };
  const value = (): void => {
    space();
    const character = text.charAt(position);
    if (character === "{" || character === "[") {
      const close = character === "{" ? "}" : "]";
      position++; space();
      if (text.charAt(position) === close) { position++; return; }
      for (;;) {
        if (close === "}") { space(); string(); space(); if (text.charAt(position) !== ":") fail(); position++; }
        value(); space();
        if (text.charAt(position) === ",") { position++; continue; }
        if (text.charAt(position) === close) { position++; return; }
        fail();
      }
    }
    if (character === '"') { string(); return; }
    for (const literal of ["true", "false", "null"]) if (text.startsWith(literal, position)) { position += literal.length; return; }
    number.lastIndex = position;
    if (!number.test(text)) fail();
    position = number.lastIndex;
  };
  try {
    value(); space();
    if (position < text.length) fail();
    return undefined;
  } catch (error) {
    if (error instanceof RangeError && /^\d+$/.test(error.message)) return Math.min(Number(error.message), text.length);
    throw error;
  }
}

function span(text: string, offset: number, length: number): ArchifySpan {
  const at = (index: number) => {
    const before = text.slice(0, Math.min(index, text.length)).split("\n");
    return { line: before.length - 1, character: before.at(-1)!.length };
  };
  const start = at(offset), end = at(offset + length);
  return { line: start.line, character: start.character, endLine: end.line, endCharacter: end.character };
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A dotted path in a message, such as `relationships[0].to`, as the JSON value it names. */
function mentionedPath(text: string, message: string): ArchifySpan | undefined {
  for (const [path = ""] of message.matchAll(/\b[A-Za-z_]\w*(?:\[\d+\]|\.[A-Za-z_]\w*)*\[\d+\](?:\[\d+\]|\.[A-Za-z_]\w*)*/g)) {
    const found = jsonPointerOffset(text, "/" + path.replace(/\[(\d+)\]/g, ".$1").split(".").join("/"));
    if (found) return span(text, found.offset, found.length);
  }
  return undefined;
}

/** Where a finding points: its JSON path, its collection entry, or a quoted name it mentions (an id, endpoint or label). */
function locate(text: string, diagnostic: ArchifyDiagnostic): ArchifySpan | undefined {
  const subject = diagnostic.subject ?? {};
  const pointer = typeof subject.path === "string" && subject.path.startsWith("/") ? subject.path
    : typeof subject.collection === "string" && Number.isInteger(subject.index) ? `/${subject.collection}/${subject.index}` : undefined;
  const found = pointer ? jsonPointerOffset(text, pointer) : undefined;
  if (found) return span(text, found.offset, found.length);
  for (const [, name = ""] of diagnostic.message.matchAll(/"([^"\n]{1,200})"/g)) {
    if (!name) continue;
    const match = new RegExp(`"(?:id|from|to|label)"\\s*:\\s*("${escape(JSON.stringify(name).slice(1, -1))}")`).exec(text);
    if (match?.[1]) return span(text, match.index + match[0].length - match[1].length, match[1].length);
  }
  return mentionedPath(text, diagnostic.message);
}

/** Turns a failed render into the findings the editor, its viewer banner and the Problems panel show. */
export function archifyProblems(error: unknown, text: string): ArchifyProblemReport {
  // The editor's JSON.parse may run in another realm, so the error is recognised by name rather than by class.
  if ((error as Error | undefined)?.name === "SyntaxError") {
    const offset = jsonSyntaxOffset(text);
    const at = offset === undefined ? undefined : span(text, offset, 1);
    const message = at ? `${at.line + 1}행 ${at.character + 1}열에서 JSON 문법이 올바르지 않습니다.` : String((error as Error).message).slice(0, 300);
    return { summary: "JSON 문법 오류가 있어 도표를 그리지 못했습니다.", content: true, problems: [{ message, span: at }] };
  }
  const diagnostics = (error as { diagnostics?: readonly ArchifyDiagnostic[] } | undefined)?.diagnostics;
  if (Array.isArray(diagnostics) && diagnostics.length) {
    return { summary: "도표 검사에서 문제가 발견되었습니다.", content: true,
      problems: diagnostics.map(item => ({ message: item.message, span: locate(text, item) })) };
  }
  // Errors may cross realms (the renderer client and the editor), so their message is read without instanceof Error.
  const message = typeof (error as Error | undefined)?.message === "string" ? (error as Error).message : String(error);
  if (error instanceof ArchifyHostCondition) return { summary: "도표를 열 수 없습니다.", content: false, problems: [{ message }] };
  return { summary: "도표를 그리지 못했습니다.", content: true, problems: [{ message, span: text ? mentionedPath(text, message) : undefined }] };
}
