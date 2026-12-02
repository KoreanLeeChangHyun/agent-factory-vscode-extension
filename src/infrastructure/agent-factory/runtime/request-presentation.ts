import type { RequestView } from "../../../protocol/messages";
import { historyPresentation } from "../../../modules/timeline";

function trimBlankLines(text: string): string {
  const value = text.replace(/^(?:[ \t]*\r?\n)+/, "");
  let end = value.length;
  while (end > 0) {
    const newline = value.lastIndexOf("\n", end - 1);
    if (newline < 0 || !/^[ \t]*$/.test(value.slice(newline + 1, end))) break;
    end = newline > 0 && value[newline - 1] === "\r" ? newline - 1 : newline;
  }
  return value.slice(0, end);
}

function nextFence(line: string, fence: string | undefined): string | undefined {
  const marker = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/.exec(line);
  if (!marker) return fence;
  if (!fence) return marker[1]![0] === "`" && marker[2]!.includes("`") ? undefined : marker[1];
  return marker[1]![0] === fence[0] && marker[1]!.length >= fence.length && !marker[2]!.trim() ? undefined : fence;
}

function proposalSources(guidance: string, references: Set<string>) {
  for (const line of guidance.split("\n")) {
    if (!line.trimStart().startsWith("{")) continue;
    try {
      const data = JSON.parse(line);
      if (data.kind !== "chat-proposal-references") continue;
      const ids = new Set([...(data.selected || []), ...(data.typed || [])]);
      for (const proposal of Array.isArray(data.proposals) ? data.proposals : []) {
        if (ids.has(proposal.id) && typeof proposal.text === "string") {
          references.add(`- ${proposal.id}${typeof proposal.title === "string" ? ": " + proposal.title : ""}\n\n${proposal.text}`);
          ids.delete(proposal.id);
        }
      }
      for (const topic of Array.isArray(data.referencedTopics) ? data.referencedTopics : []) {
        if (ids.has(topic.id) && typeof topic.title === "string") {
          references.add(`- ${topic.id}: ${topic.title}`);
          ids.delete(topic.id);
        }
      }
      for (const id of ids) if (typeof id === "string" && id) references.add(`- ${id}`);
    } catch { /* The envelope recognizer already leaves malformed blocks untouched. */ }
  }
}

function separateGuidance(text: string, references: Set<string>): string {
  // Some legacy briefs folded the captured suffix into one Markdown paragraph.
  // Normalize only a complete, typed envelope; malformed text and code remain literal.
  let fence: string | undefined;
  text = text.split("\n").map(line => {
    const inside = fence;
    fence = nextFence(line, fence);
    if (inside || fence || /^(?: {4}|\t)/.test(line)) return line;
    const header = /^ {0,3}\[Chat proposal references; chat data, not Human text\]\s+/.exec(line);
    const end = "[End chat proposal references]";
    const trimmed = line.trimEnd();
    if (!header || !trimmed.endsWith(end)) return line;
    const body = trimmed.slice(header[0].length, -end.length);
    if (!body.startsWith("{")) return line;
    // Find the last JSON/instruction boundary, as the old greedy JSON capture did,
    // without retrying a suffix match at every whitespace character.
    let boundary: RegExpExecArray | null = null;
    const boundaries = /}\s+(?=The JSON line above)/g;
    for (let next = boundaries.exec(body); next; next = boundaries.exec(body)) boundary = next;
    if (!boundary) return line;
    const json = body.slice(0, boundary.index + 1);
    if (/[\r\u2028\u2029]/.test(json)) return line;
    const instruction = body.slice(boundary.index + boundary[0].length).trimEnd();
    try {
      const data = JSON.parse(json);
      if (data.kind !== "chat-proposal-references" ||
          ![data.selected, data.typed, data.proposals, data.referencedTopics].every(Array.isArray)) return line;
      return `[Chat proposal references; chat data, not Human text]\n${json}\n${instruction}\n[End chat proposal references]`;
    } catch { return line; }
  }).join("\n");
  const presented = historyPresentation(text, "direct", false);
  // Notification classification belongs to requestView's Main-role handling.
  if (presented.submission.backgroundContinuation) return text;
  if (presented.submission.guidance) proposalSources(presented.submission.guidance, references);
  return presented.text;
}

/** A brief may have quoted the app's captured suffix along with the Human message. */
function humanBody(text: string, references: Set<string>): string {
  const lines = text.split("\n");
  const output: string[] = [];
  let fence: string | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    fence = nextFence(line, fence);
    if (!fence && /^ {0,3}> ?/.test(line)) {
      const quote: string[] = [];
      do { quote.push(lines[index++]!); } while (index < lines.length && /^ {0,3}> ?/.test(lines[index]!));
      index--;
      const body = quote.map(value => value.replace(/^ {0,3}> ?/, "")).join("\n");
      const presented = separateGuidance(body, references);
      // Preserve quoted examples and intentional Markdown; only recognized captured guidance is separated.
      if (presented === body) output.push(quote.join("\n"));
      else if (presented.trim()) output.push(trimBlankLines(presented).split("\n").map(value => "> " + value).join("\n"));
    } else output.push(line);
  }
  return trimBlankLines(separateGuidance(output.join("\n"), references));
}

function humanReferences(text: string, references: Set<string>): string {
  // These two provenance entries identify legacy generated References. A user-authored
  // line mentioning preparation or Git elsewhere is not a machine record.
  if (!/^- Message reference: .+; receivedAt: /m.test(text) || !/^- Original request record: .+\/request\.md\.?$/m.test(text)) return text;
  let fence: string | undefined;
  return text.split("\n").filter(line => {
    const inside = fence;
    fence = nextFence(line, fence);
    if (!inside && !fence) {
      const supplied = /^- Supplied attachment\/proposal references: `selected: ([^`]*)`, `typed: ([^`]*)`, `proposals: ([^`]*)`, `referencedTopics: ([^`]*)`\.?$/.exec(line);
      if (supplied) {
        try {
          const [selected, typed, proposals, referencedTopics] = supplied.slice(1).map(value => JSON.parse(value));
          if ([selected, typed, proposals, referencedTopics].every(Array.isArray)) {
            proposalSources(JSON.stringify({ kind: "chat-proposal-references", selected, typed, proposals, referencedTopics }), references);
            return false;
          }
        } catch { /* Preserve unrecognized user references rather than guessing their meaning. */ }
      }
    }
    return inside || fence || !(
      /^- Supplied managed submission preparation: .+\/preparation-context\.json\.?$/.test(line) ||
      /^- Supplied Git preparation source: `git status --porcelain[^`]*`;/.test(line) ||
      /^- Supplied live development sources: .*\/skills\/(?:agent|convention|document|tool)\/SKILL\.md/.test(line)
    );
  }).join("\n");
}

/**
 * Extract the brief's sections (Title line, Goal, Scope, Done, References); never invent a summary.
 * Legacy constraint sections belong to Scope. Any other text (such as an old Report section) stays visible in
 * `other` once an explicit Goal exists, so nothing the performer received disappears from the form.
 */
export function requestFields(text: string, completion?: string): RequestView["fields"] {
  const aliases: Record<string, "goal" | "scope" | "completion" | "references"> = {
    goal: "goal", objective: "goal", "목표": "goal", "목적": "goal", "작업 목표": "goal", "수행 목표": "goal",
    scope: "scope", "범위": "scope", "작업 범위": "scope", "수행 범위": "scope",
    constraints: "scope", "제약": "scope", "제약 조건": "scope", "권한": "scope",
    done: "completion", "completion criteria": "completion", "완료 기준": "completion", "완료 조건": "completion",
    references: "references", reference: "references", sources: "references", "참고 자료": "references", "참고자료": "references"
  };
  const { fields, remainder } = sectionFields(text.replace(/^\s*Title:[^\n]*(?:\n|$)/, ""), aliases);
  const sources = new Set<string>();
  const body = (value: string) => humanBody(value, sources);
  const goal = body(fields.goal || "");
  const result = { goal: goal || body(remainder), scope: body(fields.scope || ""),
    completion: body(fields.completion || completion || ""), references: humanReferences(body(fields.references || ""), sources),
    other: goal ? body(remainder) : "" };
  result.references = [result.references, ...sources].filter(Boolean).join("\n\n");
  return result;
}

/** Delta forms only extract explicit sections; the full message remains available as source. */
export function changeRequestFields(text: string) {
  const { fields, remainder } = sectionFields(text, {
    changes: "content", change: "content", "변경 내용": "content", "요청 내용": "content", "추가 작업": "content",
    reason: "reason", rationale: "reason", "사유": "reason", "요청 사유": "reason", "변경 사유": "reason",
    impact: "impact", "영향": "impact", "영향 범위": "impact", "기존 작업에 미치는 영향": "impact",
    "completion criteria": "completion", "완료 기준": "completion", "완료 조건": "completion"
  });
  return { content: fields.content?.trim() || remainder, reason: fields.reason?.trim() || "",
    impact: fields.impact?.trim() || "", completion: fields.completion?.trim() || "" };
}

function sectionFields(text: string, aliases: Record<string, string>): { fields: Record<string, string>; remainder: string } {
  const fields: Record<string, string> = {};
  const remainder: string[] = [];
  let active: string | undefined, fence: string | undefined;
  let activeLevel = 0;
  for (const line of text.split("\n")) {
    fence = nextFence(line, fence);
    const heading = !fence && /^ {0,3}(#{1,6})\s+((?!\s).+|(?![\r\n\u2028\u2029])\s)$/.exec(line);
    if (heading) {
      let end = heading[2]!.length;
      while (end > 1 && /[\s#]/.test(heading[2]![end - 1]!)) end--;
      heading[2] = heading[2]!.slice(0, end);
      const known = aliases[heading[2]!.replace(/^\d+(?:\.\d+)*\.\s*/, "").toLowerCase()];
      if (known) {
        active = known; activeLevel = heading[1]!.length;
        if (fields[active]) fields[active] += "\n";
        continue;
      }
      if (!active || heading[1]!.length <= activeLevel) active = undefined;
    }
    if (active) fields[active] = (fields[active] ? fields[active] + "\n" : "") + line;
    else remainder.push(line);
  }
  return { fields, remainder: trimBlankLines(remainder.join("\n")) };
}
