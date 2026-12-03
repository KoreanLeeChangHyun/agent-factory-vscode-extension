// What a Work Unit shows on the host: conversation text carried into a unit chat and the plugin's branch evidence.
import type { DefaultBranchEvidence, WorktreeRepository } from "../../common/types/agent-runtime";

/** Strip runtime envelopes before carrying conversation text into a new chat. */
export function workUnitContextText(source: string): string {
  let text = source;
  try {
    const result = JSON.parse(text);
    if (typeof result.resultText === "string") text = result.resultText;
  } catch { /* Ordinary conversation text. */ }
  const request = text.match(/<agent-factory-request>([\s\S]*?)<\/agent-factory-request>/);
  if (request) text = request[1]!;
  else if (text.startsWith("These are the current Agent Factory fixed instructions.")) return "";
  text = text.split("[Agent Factory administrator command handoff]")[0]!.split("[Agent Factory secure values]")[0]!;
  return text.replace(/<agent-factory-(?:role-prompt|communication-contract)>[\s\S]*?<\/agent-factory-(?:role-prompt|communication-contract)>/g, "").trim();
}

/** The plugin's default-branch evidence for the checkout at `root`: its repository, else the repository holding it. */
export function defaultBranchEvidence(repositories: readonly WorktreeRepository[], root: string): DefaultBranchEvidence | undefined {
  const trimmed = root.replace(/[\\/]+$/, "");
  const inside = (path: string) => trimmed === path || trimmed.startsWith(path + "/") || trimmed.startsWith(path + "\\");
  const repository = repositories.find(item => item.path === trimmed)
    ?? [...repositories].filter(item => inside(item.path)).sort((a, b) => b.path.length - a.path.length)[0];
  return repository?.defaultBranchEvidence ?? undefined;
}
