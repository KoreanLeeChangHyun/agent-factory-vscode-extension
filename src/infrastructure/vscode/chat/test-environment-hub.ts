import * as vscode from "vscode";
import type { TestEnvironmentRequest, TestEnvironmentResponse } from "../../../protocol/features/test-environment";
import type { ManagedPanel, PostMessage, RuntimeConnection } from "./panels/managed-panel";

/** The plugin owns settings/storage/processes; this adapter owns the settings screen and opening review. */
export class TestEnvironmentHub {
  private readonly pending = new WeakSet<ManagedPanel>();
  public constructor(private readonly host: {
    post: PostMessage;
    runtime: (panel: ManagedPanel) => Promise<RuntimeConnection>;
  }) {}

  public async handleMessage(panel: ManagedPanel, message: TestEnvironmentRequest): Promise<void> {
    if (this.pending.has(panel)) return;
    this.pending.add(panel);
    const send = (data: Omit<TestEnvironmentResponse, "type" | "requestId">) => this.host.post(panel.panel,
      { type: "testing.state", requestId: message.requestId, ...data });
    await send({ busy: true });
    try {
      const connection = await this.host.runtime(panel);
      if (!connection.available) throw new Error(connection.diagnostic);
      const client = connection.client;
      if (!client.testing) throw new Error("The connected Agent Factory runtime does not support test environments");
      const call = client.testing.bind(client);
      let dependencies: Record<string, unknown> | undefined;
      let session: Record<string, unknown> | undefined;
      // "load" only reads the saved environments and runs below.
      if (message.action === "load") { /* nothing to run first */ }
      else if (message.action === "detect" || message.action === "setup") dependencies = await call(message.action === "detect" ? "doctor" : "setup");
      else if (message.action === "save") await call("configure", { profile: message.profile, input: message.manifest });
      else if (message.action === "start") {
        const settings = await call("environments");
        const profiles = settings.profiles as { id: string; manifest: { environment: { kind: string } } }[];
        const profile = profiles.find(item => item.id === message.profile);
        if (!profile) throw new Error("Saved test environment was not found");
        // `testing.py start` runs the setup a browser environment needs by itself and reports it (unit P15, K35).
        session = await call("start", { profile: message.profile });
        const setup = session.dependencies;
        if (setup && typeof setup === "object" && !Array.isArray(setup)) dependencies = setup as Record<string, unknown>;
      } else {
        session = await call(message.action === "resume" ? "review" : message.action, {
          session: message.session,
          ...(message.action === "resume" || message.action === "review" ? { input: { action: message.action === "resume" ? "resume" : "open" } } : {}),
          ...(message.action === "check" ? { input: { scenario: message.scenario, check: message.check } } : {})
        });
        if (message.action === "review") {
          const url = session.reviewUrl;
          // Only the local capability URL returned by the runtime may be opened.
          if (typeof url !== "string" || !/^http:\/\/127\.0\.0\.1:\d+\/review\/[A-Za-z0-9_-]+\/$/.test(url)) throw new Error("Runtime returned an invalid local review URL");
          if (!await vscode.env.openExternal(vscode.Uri.parse(url))) throw new Error("Unable to open the test review browser");
        }
        // Mutation replies can contain an operation result; use status for the durable session state.
        session = await call("status", { session: message.session });
      }
      const [settings, catalog] = await Promise.all([call("environments"), call("catalog")]);
      await send({ busy: false, settings, catalog, ...(dependencies ? { dependencies } : {}), ...(session ? { session } : {}),
        ...(typeof session?.error === "string" ? { error: session.error } : {}) });
    } catch (error) {
      await send({ busy: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      this.pending.delete(panel);
    }
  }
}
