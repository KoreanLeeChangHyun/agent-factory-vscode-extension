import type { RequestView } from "../../../protocol/messages";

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
  const goal = fields.goal?.trim();
  return { goal: goal || remainder, scope: fields.scope?.trim() || "",
    completion: fields.completion?.trim() || completion || "", references: fields.references?.trim() || "",
    other: goal ? remainder : "" };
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
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1]![0] === fence[0] && marker[1]!.length >= fence.length) fence = undefined;
    }
    const heading = !fence && /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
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
  return { fields, remainder: remainder.join("\n").trim() };
}
