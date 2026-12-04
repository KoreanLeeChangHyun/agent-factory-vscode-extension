import type { LogIssue, LogRun, UsageRunAnalysis } from "../../../../protocol/messages";
import { historyPresentation } from "../../../../modules/timeline";
import type { CatalogRun } from "./log-records";

/**
 * The usage screen's analysis of the runs in the plugin's catalog (`screen.py log-catalog --analysis`): the skills and
 * documents each run's completed tool calls read, which the plugin derives from the run's provider events (plugin
 * runtime/screen/run_logs.py `resource_events`; observable read requests, not proof that a document's instructions were
 * applied), and the intent of each top-level Main request, derived here from its request text.
 */
const questionCache = new Map<string, { stamp: string; question?: UsageRunAnalysis["question"] }>();

/** One primary intent per recorded user message; unmatched requests remain unclassified. */
function questionCategory(value: string): string {
  const rules: [string, RegExp][] = [
    ["debugging", /오류|버그|고쳐|고치|안\s*(?:돼|되|됨)|실패|디버깅|\b(?:bug|debug|broken|error|fix)\b/i],
    ["research", /자료\s*조사|조사해|조사하|조사를|찾아|리서치|\b(?:research|investigate|look up|find out)\b/i],
    ["review", /리뷰|검토|검증|테스트|\b(?:review|verify|test|audit)\b/i],
    ["design", /설계|디자인|기획|방향|어떻게|\b(?:design|plan|architecture)\b/i],
    ["documentation", /문서화|문서\s*(?:작성|정리)|요약|번역|\b(?:document|summarize|translate)\b/i],
    ["operations", /배포|릴리스|커밋|설치|업데이트|\b(?:deploy|release|commit|install|upgrade)\b/i],
    ["implementation", /구현|추가|만들|개발|변경|수정|적용|\b(?:implement|build|create|add|change)\b/i]
  ];
  return rules.find(([, pattern]) => pattern.test(value))?.[0] || "unclassified";
}

/** Called only on an explicit analysis request; an unchanged request (same plugin stamp) reuses its derived intent. */
export function readUsageAnalysis(catalog: readonly CatalogRun[], runs: readonly LogRun[]): { runs: UsageRunAnalysis[]; issues: LogIssue[] } {
  const result: UsageRunAnalysis[] = [], issues: LogIssue[] = [];
  const entries = new Map(catalog.map(entry => [entry.agentId + "/" + entry.runId, entry]));
  for (const run of runs) {
    const entry = entries.get(run.agentId + "/" + run.runId);
    const analysis: UsageRunAnalysis = { agentId: run.agentId, runId: run.runId, resources: [], resourceState: "missing" };
    const events = entry?.analysis;
    if (events?.status === "recorded") {
      analysis.resources = events.resources;
      analysis.resourceState = events.partial ? "partial" : "observed";
    } else if (events) {
      issues.push({ agentId: run.agentId, runId: run.runId, source: events.source, status: events.status });
    }
    if (run.role === "main" && !run.parentRunId && entry) {
      const request = entry.request;
      if (request.status === "recorded") {
        const key = run.agentId + "/" + run.runId;
        let cached = questionCache.get(key);
        if (cached?.stamp !== request.stamp) {
          const raw = request.text;
          const presented = historyPresentation(raw, "direct", false);
          const source = presented.text.trim();
          const messageId = /\n\[Message reference: ([^\s;\]]+); receivedAt: [^\]\n]+\]/.exec(raw)?.[1];
          cached = { stamp: request.stamp, ...(!presented.submission.backgroundContinuation && source ? {
            question: { id: messageId || run.agentId + "/" + run.runId, category: questionCategory(source) }
          } : {}) };
          questionCache.set(key, cached);
        }
        analysis.question = cached.question;
        analysis.questionState = "observed";
      } else {
        analysis.questionState = "missing";
        issues.push({ agentId: run.agentId, runId: run.runId, source: request.source, status: request.status });
      }
    }
    result.push(analysis);
  }
  return { runs: result, issues };
}
