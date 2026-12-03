/**
 * A helper's request and report for the owner window's modal (Human 2026-11-18, message 993f673e), read whole as recorded
 * (refactoring unit E7; the window is static/js/viewers/helper-report/). The report is absent while the helper still works;
 * a run without its request, or a file outside the run, answers an error. The adapter resolves and checks each path.
 */
import { readFile } from "node:fs/promises";
import { describeError, diagnostics } from "../../common/diagnostics";

const log = diagnostics("host.control");

export interface HelperReport {
  readonly request?: string;
  readonly result?: string;
  readonly error?: string;
}

/**
 * `documentPath` gives the run's own request or report file, undefined when the run has none; `missing` is the error a
 * run without its request answers (the adapter names the run's files).
 */
export async function readHelperReport(agentId: string, runId: string,
  documentPath: (document: "request" | "result") => Promise<string | undefined>, missing: () => string): Promise<HelperReport> {
  try {
    const requestPath = await documentPath("request");
    if (!requestPath) {
      log.warn("helper.report.missing", { agentId, runId });
      return { error: missing() };
    }
    const resultPath = await documentPath("result");
    const [request, result] = await Promise.all([readFile(requestPath, "utf8"), resultPath ? readFile(resultPath, "utf8") : undefined]);
    log.info("helper.report.read", { agentId, runId, requestBytes: Buffer.byteLength(request), ...(result === undefined ? { result: "absent" } : { resultBytes: Buffer.byteLength(result) }) });
    return { request, ...(result === undefined ? {} : { result }) };
  } catch (error) {
    log.warn("helper.report.failed", { agentId, runId, error: describeError(error) });
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
