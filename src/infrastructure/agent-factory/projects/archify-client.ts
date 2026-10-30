import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface ArchifyPreview {
  readonly title: string;
  readonly type: "architecture" | "sequence" | "erd";
  readonly svg: string;
  readonly styles: string;
  /** The pinned official interactive viewer, returned only when requested. */
  readonly html?: string;
}

/** One official renderer finding: what is wrong and, when the renderer knows it, where in the JSON. */
export interface ArchifyDiagnostic {
  readonly code?: string;
  readonly message: string;
  readonly subject?: { readonly path?: string; readonly collection?: string; readonly index?: number; readonly id?: string };
  readonly supportedFixes?: readonly string[];
}

/** A failed preview that keeps the renderer's structured findings for the editor and Problems panel. */
export class ArchifyRenderError extends Error {
  constructor(message: string, readonly diagnostics: readonly ArchifyDiagnostic[]) { super(message); }
}

export interface ArchifyOptions {
  readonly script: string;
  readonly python: string;
  readonly environment: NodeJS.ProcessEnv;
}

/** Shares one pinned installation per host; all dependency/snapshot material stays in system temp. */
export class ArchifyClient {
  private installation?: Promise<string>;
  private readonly roots = new Set<string>();
  private readonly abort = new AbortController();

  constructor(private readonly options: () => Promise<ArchifyOptions>) {}

  async preview(text: string, viewer = false): Promise<ArchifyPreview> {
    const options = await this.options();
    // ERD is a bundled renderer; it needs neither a download nor Node on the runtime host.
    let erd = false;
    try { erd = (JSON.parse(text) as { diagram_type?: unknown })?.diagram_type === "erd"; } catch { /* Runtime returns the JSON diagnostic. */ }
    if (!erd && !this.installation) {
      this.installation = this.install(options).catch(error => {
        this.installation = undefined;
        throw error;
      });
    }
    const tool = erd ? undefined : await this.installation;
    const report = await this.run(options, ["preview", ...tool ? ["--tool-dir", tool] : [], ...viewer ? ["--viewer"] : []], text);
    if (typeof report.title !== "string" || typeof report.svg !== "string" || typeof report.styles !== "string"
      || !["architecture", "sequence", "erd"].includes(String(report.type)) || (viewer && report.type !== "erd" && typeof report.html !== "string")) {
      throw new Error("Archify returned an invalid preview.");
    }
    return report as unknown as ArchifyPreview;
  }

  private async install(options: ArchifyOptions): Promise<string> {
    const root = await mkdtemp(join(tmpdir(), "agent-factory-archify-editor-"));
    this.roots.add(root);
    const tool = join(root, "renderer");
    try { await this.run(options, ["install", "--tool-dir", tool]); }
    catch (error) { await rm(root, { recursive: true, force: true }); this.roots.delete(root); throw error; }
    return tool;
  }

  private run(options: ArchifyOptions, args: readonly string[], input = ""): Promise<Record<string, unknown>> {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      if (this.abort.signal.aborted) { reject(new Error("Archify editor was closed.")); return; }
      const child = spawn(options.python, [options.script, ...args], {
        shell: false, env: options.environment, signal: this.abort.signal, stdio: ["pipe", "pipe", "pipe"]
      });
      const out: Buffer[] = [], err: Buffer[] = [];
      child.stdout.on("data", data => out.push(Buffer.from(data)));
      child.stderr.on("data", data => err.push(Buffer.from(data)));
      child.stdin.on("error", () => {}); // Missing executables/early validation exits are reported below.
      child.once("error", reject);
      child.once("close", code => {
        const output = Buffer.concat(out).toString("utf8");
        let report: Record<string, unknown>;
        try { report = JSON.parse(output) as Record<string, unknown>; }
        catch { reject(new Error(Buffer.concat(err).toString("utf8").trim() || "Archify tool is unavailable. Use a matching plugin with scripts/archify.py.")); return; }
        if (code !== 0 || report?.ok !== true) {
          const diagnostics = Array.isArray(report?.diagnostics)
            ? (report.diagnostics as ArchifyDiagnostic[]).filter(item => typeof item?.message === "string") : [];
          reject(new ArchifyRenderError(String(report?.error ?? "Archify could not render this JSON."), diagnostics));
          return;
        }
        resolve(report);
      });
      child.stdin.end(input, "utf8");
    });
  }

  /** Removal is synchronous: the host may exit right after disposal, which would strand an asynchronous cleanup. */
  dispose(): void {
    this.abort.abort();
    for (const root of this.roots) {
      try { rmSync(root, { recursive: true, force: true }); }
      catch (error) { console.warn("[Archify] Temporary renderer cleanup failed", error); }
    }
    this.roots.clear();
  }
}
