import type { RequestView } from "../../../protocol/messages";

/** Extract explicit brief sections; preserve unknown text in the original, never invent a summary. */
export function requestFields(text: string, completion?: string): RequestView["fields"] {
  const aliases: Record<string, "goal" | "scope" | "completion" | "constraints"> = {
    goal: "goal", objective: "goal", "목표": "goal", "목적": "goal",
    scope: "scope", "범위": "scope", "작업 범위": "scope",
    done: "completion", "completion criteria": "completion", "완료 기준": "completion", "완료 조건": "completion",
    constraints: "constraints", "제약": "constraints", "제약 조건": "constraints", "권한": "constraints"
  };
  const { fields, remainder } = sectionFields(text, aliases);
  return { goal: fields.goal?.trim() || remainder, scope: fields.scope?.trim() || "",
    completion: fields.completion?.trim() || completion || "", constraints: fields.constraints?.trim() || "" };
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
