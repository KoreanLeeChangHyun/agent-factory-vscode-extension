import { lstat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { LogIssue, LogRun, UsageRunAnalysis, UsageResource } from "../../../protocol/messages";
import { checkManagedComponents, isMissingFile, readManagedBytes } from "./managed-files";
import { historyPresentation } from "../../../modules/timeline";
import { summarizeCommand, summarizeReadActivity } from "./runs/run-events";

const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string | undefined => typeof value === "string" ? value : undefined;
const eventCache = new Map<string, { stamp: string; resources: UsageResource[]; partial: boolean }>();
const questionCache = new Map<string, { stamp: string; question?: UsageRunAnalysis["question"] }>();

/** These are observable read requests, not proof that a document's instructions were applied. */
function documentOperands(command: string): string[] {
  command = summarizeCommand(command) || command;
  if (command.includes("<<")) return [];
  const paths: string[] = [];
  let reading = false;
  for (const token of command.matchAll(/"([^"\n]*)"|'([^'\n]*)'|([^\s;|&]+)|([;|&\n]+)/g)) {
    if (token[4]) { reading = false; continue; }
    const value = token[1] ?? token[2] ?? token[3] ?? "";
    if (/^(?:.*\/)?(?:cat|head|tail|sed|awk)$/.test(value)) { reading = true; continue; }
    if (reading && !value.startsWith("-") && !/[<>$`]/.test(value) && /\.(?:md|mdx|txt|rst|adoc|pdf|docx)$/i.test(value)) paths.push(value);
  }
  return [...new Set(paths)];
}

function argumentsOf(value: unknown): Record<string, unknown> {
  if (typeof value === "string") { try { return object(JSON.parse(value)); } catch { return {}; } }
  return object(value);
}

function resourceEvents(content: string): { resources: UsageResource[]; partial: boolean } {
  const resources = new Map<string, UsageResource>(), seen = new Set<string>();
  let partial = false;
  const add = (name: string, kind: UsageResource["kind"], action: UsageResource["action"]) => {
    const key = JSON.stringify([kind, action, name]);
    const entry = resources.get(key) ?? { name, kind, action, count: 0 };
    entry.count++; resources.set(key, entry);
  };
  const read = (path: string) => {
    if (basename(path) === "SKILL.md") {
      const summary = summarizeReadActivity("cat " + path);
      add(summary?.replace(/^Read Skill · /, "") || basename(dirname(path)), "skill", "read");
    } else if (/\.(?:md|mdx|txt|rst|adoc|pdf|docx)$/i.test(path)) add(path, "document", "read");
  };
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let event: Record<string, unknown>;
    try { event = object(JSON.parse(line)); } catch { partial = true; continue; }
    const item = object(event.item);
    if (event.type !== "item.completed" || ["failed", "error"].includes(String(item.status)) || object(item.result).isError === true || typeof item.exit_code === "number" && item.exit_code !== 0) continue;
    const id = text(item.id);
    const identity = id && JSON.stringify([id, item.type, item.command, item.tool, item.arguments]);
    if (identity && seen.has(identity)) continue;
    if (identity) seen.add(identity);
    if (item.type === "command_execution") {
      for (const path of documentOperands(text(item.command) || "")) read(path);
    } else if (item.type === "mcp_tool_call") {
      const tool = (text(item.tool) || "").split(/[./]/).at(-1)?.toLowerCase();
      const args = argumentsOf(item.arguments);
      if (tool === "skill" && text(args.skill)) add(String(args.skill), "skill", "invoke");
      else if (["read", "read_file"].includes(tool || "")) {
        const path = text(args.file_path) || text(args.path); if (path) read(path);
      } else if (["bash", "exec_command", "run_command"].includes(tool || "")) {
        for (const path of documentOperands(text(args.command) || text(args.cmd) || "")) read(path);
      }
    }
  }
  return { resources: [...resources.values()], partial };
}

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

async function stamp(path: string): Promise<string> {
  await checkManagedComponents(path);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("Unsafe analysis source");
  return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(":");
}

/** Called only on an explicit analysis request; unchanged sources reuse compact derived observations. */
export async function readUsageAnalysis(agentsRoot: string, runs: readonly LogRun[]): Promise<{ runs: UsageRunAnalysis[]; issues: LogIssue[] }> {
  const result: UsageRunAnalysis[] = [], issues: LogIssue[] = [];
  for (const run of runs) {
    const directory = join(agentsRoot, run.agentId, "runs", run.runId);
    const analysis: UsageRunAnalysis = { agentId: run.agentId, runId: run.runId, resources: [], resourceState: "missing" };
    const events = join(directory, "events.jsonl");
    try {
      const identity = await stamp(events);
      let cached = eventCache.get(events);
      if (cached?.stamp !== identity) {
        cached = { stamp: identity, ...resourceEvents((await readManagedBytes(events, Infinity)).toString("utf8")) };
        eventCache.set(events, cached);
      }
      analysis.resources = cached.resources;
      analysis.resourceState = cached.partial ? "partial" : "observed";
    } catch (error) {
      issues.push({ agentId: run.agentId, runId: run.runId, source: "events.jsonl", status: isMissingFile(error) ? "missing" : "error" });
    }
    if (run.role === "main" && !run.parentRunId) {
      const path = join(directory, "request.md");
      try {
        const identity = await stamp(path);
        let cached = questionCache.get(path);
        if (cached?.stamp !== identity) {
          const raw = (await readManagedBytes(path, Infinity)).toString("utf8");
          const presented = historyPresentation(raw, "direct", false);
          const source = presented.text.trim();
          const messageId = /\n\[Message reference: ([^\s;\]]+); receivedAt: [^\]\n]+\]/.exec(raw)?.[1];
          cached = { stamp: identity, ...(!presented.submission.backgroundContinuation && source ? {
            question: { id: messageId || run.agentId + "/" + run.runId, category: questionCategory(source) }
          } : {}) };
          questionCache.set(path, cached);
        }
        analysis.question = cached.question;
        analysis.questionState = "observed";
      } catch (error) {
        analysis.questionState = "missing";
        issues.push({ agentId: run.agentId, runId: run.runId, source: "request.md", status: isMissingFile(error) ? "missing" : "error" });
      }
    }
    result.push(analysis);
  }
  return { runs: result, issues };
}
