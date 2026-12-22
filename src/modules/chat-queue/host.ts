/**
 * The chat queue's host side: accepting `chat.send`, the durable composer outbox, recovering inputs after a reload or
 * reconnect (`chat.status`), withdrawing a waiting input (`queue.remove`, the owner window's query cancel) and resuming
 * the queue (`queue.resume`). It uses its ports only; the panel adapter supplies them.
 */
import { localize } from "../../common/localization";
import { diagnostics, describeError } from "../../common/diagnostics";
import type { AttachmentReference } from "../../common/types/attachment";
import type { ExecutionOptions } from "../../common/types/agent-runtime";
import type { ChatRejectionReason, ClientMessage, HostMessage, MessageSubmission } from "../../protocol/messages";
import { ChatOutbox, unclassifiedFailure, type ComposerRequest, type OutboxFailure } from "./outbox";
import type { ChatQueuePorts, LedgerListed, QueuePanel, QueueRuntimeConnection } from "./ports";

type QueueClient = Extract<QueueRuntimeConnection, { available: true }>["client"];

// The queue's host records keep the panel manager's diagnostics scope.
const hostLog = diagnostics("host.chat");

export const dispatchFailure = (error: unknown): OutboxFailure => ({ kind: "dispatch", at: new Date().toISOString(),
  message: error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : String(error) });

type QueueMessage = Extract<ClientMessage, { type: "chat.status" | "queue.remove" | "queue.resume" | "queue.sendNow" }>;
const HANDLED = new Set<string>(["chat.status", "queue.remove", "queue.resume", "queue.sendNow"]);

export class ChatQueueHost<TPanel extends QueuePanel> {
  public constructor(private readonly ports: ChatQueuePorts<TPanel>) {}

  public handles(message: ClientMessage): message is QueueMessage { return HANDLED.has(message.type); }

  public async handle(managed: TPanel, message: QueueMessage): Promise<void> {
    switch (message.type) {
      case "chat.status":
        try { await this.reconcile(managed, message.ids, message.retry, message.pendingRequests); }
        catch (error) {
          hostLog.warn("queue.status.failed", { panelId: managed.state?.panelId, error: describeError(error) });
          await this.ports.post(managed, { type: "chat.status.failed" });
        }
        return;
      case "queue.remove":
        await this.withdraw(managed, message);
        return;
      case "queue.sendNow":
        await this.sendNow(managed, message.id);
        return;
      case "queue.resume":
        if (managed.queueResumeInFlight) return;
        managed.queueResumeInFlight = true;
        try {
          if (!managed.controller) throw new Error("Chat controller is unavailable");
          await managed.controller.reconnect();
        } catch (error) {
          console.error("[Agent Factory] Queue resume failed", error);
          hostLog.error("queue.resume.failed", { panelId: managed.state.panelId, error: describeError(error) });
          await this.ports.post(managed, { type: "host.notice", level: "error", text: localize("ui.queue.resume.failed") });
        } finally {
          managed.queueResumeInFlight = false;
        }
        return;
    }
  }

  /** The panel's durable composer outbox, kept per project and panel; none without workspace storage or a project. */
  public outbox(managed: TPanel): ChatOutbox | undefined {
    const storage = this.ports.storage();
    if (!storage || !managed.state.projectRoot || !managed.state.panelId) return undefined;
    // Panel identity survives initial agent binding and Webview reload. Projects stay isolated.
    const key = `agentFactory.composerOutbox.${JSON.stringify([managed.state.projectRoot, managed.state.panelId])}`;
    if (managed.outboxKey !== key) {
      managed.outbox = new ChatOutbox(storage, key);
      managed.outboxKey = key;
    }
    return managed.outbox as ChatOutbox;
  }

  /**
   * A failed routing is final for that input: record it in the outbox at once, so a reload or reconnect offers an
   * explicit retry instead of resending it (observed 2026-11-08: messages whose routing failed on 11-05 and 11-07 ran
   * again on reconnect, because the failure was written only when the send settled).
   */
  public async recordRoutingFailure(managed: TPanel, route: { readonly messageId: string; readonly status: string; readonly explanation?: string }): Promise<void> {
    if (route.status !== "failed") return;
    await this.outbox(managed)?.fail(route.messageId, dispatchFailure(new Error(route.explanation || "Routing failed"))).catch(() => undefined);
  }

  /** A `chat.send` that no other feature took: reserve its identity, record it durably and send it in arrival order. */
  public async accept(managed: TPanel, message: ComposerRequest): Promise<void> {
    // Reserve identity before any asynchronous preparation or status snapshot.
    const previous = managed.startedMessages?.find(item => item.id === message.id);
    if (previous) { await this.ports.post(managed, previous); return; }
    if (managed.pendingMessageIds?.has(message.id)) {
      await this.ports.post(managed, { type: "chat.pending", id: message.id });
      return;
    }
    const saved = this.outbox(managed)?.get(message.id);
    if (saved && !["failed", "removed"].includes(saved.phase)) {
      await this.reconcile(managed, [message.id]);
      return;
    }
    (managed.pendingMessageIds ??= new Set()).add(message.id);
    const executionMode = managed.executionMode ?? this.ports.defaultExecutionMode();
    const executionModeExplicit = managed.executionModeExplicit || !managed.state.agentId;
    // Serialize the whole preparation, preserving arrival order even when probes differ in latency.
    const sendPreparation = (managed.chatSendPreparation ?? Promise.resolve()).then(async () => {
      await this.ports.refreshWorktree(managed);
      await this.outbox(managed)?.enqueue({ ...message, execution: { ...message.execution,
        workIsolation: message.execution.workIsolation ?? this.ports.workIsolation() } }, executionMode, Boolean(executionModeExplicit),
      { agentId: managed.state.agentId, conversationId: managed.state.conversationId });
      if (this.ports.archived(managed)) {
        throw new Error(localize("unit.archived"));
      }
      await this.ports.warnDirectBranch(managed);
      await this.ports.ensureSudoBroker(managed);
      await this.ports.sendChat(managed, message.text, message.attachments, this.outbox(managed)?.get(message.id)?.request.execution ?? message.execution, message.id, executionMode, executionModeExplicit);
    });
    managed.chatSendPreparation = sendPreparation.then(() => undefined, () => undefined);
    try {
      await sendPreparation;
    } catch (error) {
      managed.pendingMessageIds?.delete(message.id);
      if (message.execution.docsAudit && managed.state.projectRoot) await this.ports.failDocsAudit(managed.state.projectRoot, message.id);
      await this.outbox(managed)?.fail(message.id).catch(() => undefined);
      await this.ports.post(managed, { type: "chat.rejected", id: message.id, retryable: true });
      await this.ports.post(managed, { type: "host.notice", level: "error", text: error instanceof Error ? error.message : String(error) });
      await this.ports.post(managed, { type: "run.state", running: managed.controller?.running === true });
      await this.ports.post(managed, { type: "queue.updated", count: managed.controller?.queueLength ?? 0 });
    }
  }

  /** Shows an input the plugin queued for this chat (another owner's mention) as the message its run answers. */
  public async received(managed: TPanel, id: string, text: string, attachments: readonly AttachmentReference[], submission: MessageSubmission): Promise<void> {
    if (managed.startedMessages?.some(event => event.id === id)) return;
    const event: Extract<HostMessage, { type: "chat.started" }> = { type: "chat.started", id, text, attachments, submission };
    managed.startedMessages ??= [];
    managed.startedMessages.push(event);
    await this.ports.post(managed, event);
  }

  /**
   * Hands one prepared input to the panel's session. Its acceptance is recorded in the outbox before the view hears of
   * it; an input that never started is recorded as failed, so a reload asks for an explicit retry instead of resending.
   */
  public dispatch(managed: TPanel, input: {
    readonly id: string;
    readonly text: string;
    /** The view's references, as sent. */
    readonly attachments: readonly AttachmentReference[];
    /** The references the runtime reads (image files resolved). */
    readonly prepared: readonly AttachmentReference[];
    readonly execution: ExecutionOptions;
    readonly docsAudit?: boolean;
  }): void {
    const { id, text, attachments } = input;
    let started = false;
    let failure: OutboxFailure | undefined;
    void managed.controller!.send(text, input.prepared, input.execution, (submission: MessageSubmission) => {
      started = true;
      managed.pendingMessageIds?.delete(id);
      const event: Extract<HostMessage, { type: "chat.started" }> = { type: "chat.started", id, text, attachments, submission };
      (managed.startedMessages ??= []).push(event);
      // Retain accepted identities for this panel/conversation so delayed confirmations
      // and explicit recovery cannot turn an already accepted request into a new run.
      void (async () => {
        await this.outbox(managed)?.started(event);
        await this.ports.post(managed, event);
      })().catch(error => hostLog.error("queue.ack.persist.failed", { error: describeError(error) }));
    }).catch(error => {
      failure = dispatchFailure(error);
      if (this.outbox(managed)?.get(id)?.phase === "removed") return;
      void this.ports.post(managed, { type: "host.notice", level: "error", text: String(error) });
    }).finally(() => {
      if (managed.disposed) return;
      if (!started) {
        managed.pendingMessageIds?.delete(id);
        void (async () => {
          if (input.docsAudit && managed.state.projectRoot) await this.ports.failDocsAudit(managed.state.projectRoot, id);
          const outbox = this.outbox(managed);
          // Record why dispatch stopped so a later reload asks for an explicit retry instead of resending.
          await outbox?.fail(id, failure ?? dispatchFailure(new Error("The host did not dispatch this input")));
          if (outbox?.get(id)?.phase === "removed") return;
          await this.ports.post(managed, { type: "chat.rejected", id, retryable: outbox?.get(id)?.phase === "failed" });
        })().catch(error => hostLog.error("queue.failure.persist.failed", { error: describeError(error) }));
        return;
      }
      this.ports.attachmentsSent(managed, attachments);
    });
  }

  /**
   * Withdraws one message still waiting in the host queue; a dispatched one keeps running. `cancelled` marks a withdrawal
   * the Human made from the owner window (Human 2026-11-17): the chat keeps the message, marked cancelled.
   */
  public async withdraw(managed: TPanel, message: { readonly id: string; readonly restore?: boolean; readonly dismiss?: boolean },
    cancelled = false): Promise<boolean> {
    const outbox = this.outbox(managed);
    await outbox?.remove(message.id);
    let removed = (await managed.controller?.removeQueued(message.id)) === true || outbox?.get(message.id)?.phase === "removed";
    // An unconfirmed send is cleared only when this host is not sending it now and has not seen it start.
    if (!removed && message.dismiss && !managed.pendingMessageIds?.has(message.id) && !managed.startedMessages?.some(event => event.id === message.id)) {
      removed = outbox ? await outbox.dismiss(message.id) : true;
      if (removed) hostLog.info("queue.unconfirmed.dismissed", { panelId: managed.state.panelId, id: message.id, restore: message.restore === true });
    }
    if (removed) {
      managed.pendingMessageIds?.delete(message.id);
      await this.ports.dismissPendingQuery(managed, message.id);
    }
    await this.ports.post(managed, { type: "chat.removed", id: message.id, removed, ...(message.restore ? { restore: true } : {}), ...(removed && cancelled ? { cancelled: true } : {}) });
    await this.ports.post(managed, { type: "queue.updated", count: managed.controller?.queueLength ?? 0 });
    return removed;
  }

  /**
   * The Human's "send now" on a waiting message (2026-12-08 interview answer 3, no confirmation): it moves to the front
   * of the queue and the current run stops; the queue then sends it as soon as the run ended. The stopped run keeps its
   * records and results, as any stop does. `sent` is false when it no longer waits (a batch already took it).
   */
  public async sendNow(managed: TPanel, messageId: string): Promise<void> {
    const controller = managed.controller;
    const sent = (await controller?.promoteQueued(messageId)) === true;
    hostLog.info("queue.send-now", { panelId: managed.state.panelId, id: messageId, sent, running: controller?.running === true });
    await this.ports.post(managed, { type: "chat.sendNow", id: messageId, sent });
    if (!sent || !controller) return;
    if (controller.running) await controller.cancel();
    else await controller.reconnect();
  }

  /** Withdraws one of the Human's queries that has not started, from the owner window; it never runs (Human 2026-11-17). */
  public async cancelQuery(managed: TPanel, messageId: string): Promise<void> {
    if ((managed.state.role ?? "main") !== "main" || managed.state.capturedRun) throw new Error(localize("work.query.cancel.unavailable"));
    hostLog.info("query.cancel.requested", { panelId: managed.state.panelId, messageId });
    if (!await this.withdraw(managed, { id: messageId }, true)) throw new Error(localize("work.query.cancel.unavailable"));
  }

  /** The inputs among `ids` the queue ledger lists for the panel's session; none when it cannot be read. */
  private async listed(managed: TPanel, runtime: () => Promise<QueueClient>, ids: readonly string[]): Promise<Map<string, LedgerListed>> {
    const agentId = managed.state.agentId;
    if (!agentId || !ids.length) return new Map();
    try {
      const items = await (await runtime()).queueView?.(agentId) ?? [];
      return new Map(items.filter(item => item.messageId && ids.includes(item.messageId)).map(item => [item.messageId!, item]));
    } catch (error) {
      hostLog.warn("queue.ledger.view.failed", { panelId: managed.state.panelId, error: describeError(error) });
      return new Map();
    }
  }

  public async reconcile(managed: TPanel, ids: readonly string[], retry = false, snapshots: readonly ComposerRequest[] = []): Promise<void> {
    // Serialize recovery without waiting on chatSendPreparation: client.ready already owns it.
    if (managed.queueReconciliation) { await managed.queueReconciliation; return; }
    const recovery = Promise.resolve().then(async () => {
      const outbox = this.outbox(managed);
      let connection: Awaited<ReturnType<ChatQueuePorts<TPanel>["connectRuntime"]>> | undefined;
      const runtime = async () => {
        connection ??= await this.ports.connectRuntime(managed);
        if (!connection.available) throw new Error(connection.diagnostic);
        return connection.client;
      };
      const known = (id: string) => managed.pendingMessageIds?.has(id) === true || managed.startedMessages?.some(event => event.id === id) === true;
      // Input only an earlier Webview kept, plus input an earlier host marked failed without ever
      // dispatching it: both need the acceptance record checked before anything else happens.
      const missing = snapshots.filter(item => ids.includes(item.id) && !outbox?.get(item.id) && !known(item.id));
      const unclassified = outbox ? [...new Set(ids)].filter(id => unclassifiedFailure(outbox.get(id)) && !known(id)) : [];
      // The queue ledger's record answers for an input it lists (unit E11, agent snapshot `queue`): it waits there, or its
      // start failed. Only an input the ledger does not list needs a search through the runs.
      const listed = await this.listed(managed, runtime, [...missing.map(item => item.id), ...unclassified]);
      for (const [id, item] of listed) if (item.status === "failed" && outbox) {
        const stored = outbox.get(id), request = stored?.request ?? missing.find(entry => entry.id === id)!;
        await outbox.enqueue(request, stored?.executionMode ?? "cli-default", stored?.executionModeExplicit ?? false, stored?.scope);
        await outbox.fail(id, { kind: "dispatch", at: new Date().toISOString(), message: item.error?.message || item.error?.code || "start failed" });
      }
      const candidates = [...missing.map(item => item.id), ...unclassified.filter(id => !missing.some(item => item.id === id))]
        .filter(id => listed.get(id)?.status !== "failed");
      const unverified = new Set<string>();
      if (candidates.length && outbox) {
        try {
          const client = await runtime();
          if (!client.messageAcceptances) throw new Error("Runtime cannot reconcile legacy message identities");
          // Routing may have placed the input on another Main session of this project: search every Main session.
          const searched = candidates.filter(id => !listed.has(id));
          const accepted = searched.length ? await client.messageAcceptances(searched) : {};
          const linked: string[] = [], requeued: string[] = [];
          for (const id of candidates) {
            const stored = outbox.get(id);
            const request = stored?.request ?? missing.find(item => item.id === id)!;
            // Legacy inputs have no trustworthy host permission snapshot. Inherit the session
            // unless the input itself captured a permission choice; never grant today's default.
            const executionMode = stored?.executionMode ?? request.execution.agentPermissions?.main ?? "cli-default";
            const executionModeExplicit = stored ? stored.executionModeExplicit : Boolean(request.execution.agentPermissions?.main);
            // A confirmed-unsent input returns to the queue under its original identity, order and
            // settings; the loop below dispatches it like any other queued input.
            await outbox.enqueue(request, executionMode, executionModeExplicit,
              stored?.scope ?? { agentId: managed.state.agentId, conversationId: managed.state.conversationId });
            const prior = accepted[id];
            if (prior) {
              // A run took it: it leaves the outbox, and this host remembers the acceptance for the view.
              const event: Extract<HostMessage, { type: "chat.started" }> = { type: "chat.started", id, text: request.text, attachments: request.attachments,
                submission: { taskMode: request.execution.taskMode ?? "direct", businessMode: request.execution.businessMode ?? "normal", goal: request.execution.goal, runId: prior.runId } };
              await outbox.started(event);
              (managed.startedMessages ??= []).push(event);
              if (!managed.state.agentId) await this.ports.bindAgent(managed, prior.agentId);
              linked.push(id);
            } else requeued.push(id);
          }
          hostLog.info("queue.recovery.reconciled", { panelId: managed.state.panelId, linked, requeued });
        } catch (error) {
          // An unavailable/incomplete runtime is unknown, not proof that input was never sent.
          for (const id of candidates) unverified.add(id);
          hostLog.warn("queue.legacy.reconcile.failed", { panelId: managed.state.panelId, ids: candidates, error: describeError(error) });
        }
      }
      // An answer read from this host's own records does not wait for the view to receive the one before it: a status
      // check of several inputs costs one round trip to the view, not one per input (performance L, 2026-12-09: a chat
      // with two waiting inputs answered its 2 s checks in 2–10 s while the channel to the view was busy). Every input
      // still gets the same answer, sent in the same order; the check ends when all of them were delivered.
      const replies: Promise<void>[] = [];
      const reply = (message: HostMessage) => { replies.push(this.ports.post(managed, message)); };
      let failed = false, failure: unknown;
      try {
        for (const id of new Set(ids)) {
          if (managed.disposed) break;
          if (unverified.has(id)) { reply({ type: "chat.rejected", id, reason: "lookup-failed" }); continue; }
          const scope = outbox?.get(id)?.scope;
          if ((scope?.agentId && scope.agentId !== managed.state.agentId) ||
              (scope?.conversationId && scope.conversationId !== managed.state.conversationId)) {
            reply({ type: "chat.rejected", id, reason: "other-session" });
            continue;
          }
          const started = managed.startedMessages?.find(item => item.id === id);
          if (started) {
            reply(started);
            continue;
          }
          if (managed.pendingMessageIds?.has(id)) { reply({ type: "chat.pending", id }); continue; }
          const entry = outbox?.get(id);
          let reason: ChatRejectionReason = entry ? "not-found" : "no-record";
          try {
            if (entry?.phase === "dispatching") {
              const event = await outbox!.recover(id, await runtime(), true);
              if (event) {
                (managed.startedMessages ??= []).push(event);
                if (!managed.state.agentId && entry.dispatch) await this.ports.bindAgent(managed, entry.dispatch.args[0]);
                await this.ports.post(managed, event);
                await this.ports.reconnectController(managed);
                continue;
              }
            } else if (entry?.phase === "queued" && !retry && this.ports.routingFailed(managed, id)) {
              // Its routing already failed (recorded before a reload or crash left it queued): it waits for the Human's
              // explicit retry instead of running again on reconnect (observed 2026-11-08 with inputs from 11-05 and 11-07).
              const route = this.ports.routingFailed(managed, id)!;
              await outbox!.fail(id, dispatchFailure(new Error(route.explanation || "Routing failed")));
              hostLog.info("queue.routing.failed.kept", { panelId: managed.state.panelId, id });
            } else if (entry?.phase === "queued" || (entry?.phase === "failed" && retry)) {
              const request = entry.request;
              (managed.pendingMessageIds ??= new Set()).add(id);
              if (entry.phase === "failed") await outbox!.enqueue(request, entry.executionMode, entry.executionModeExplicit);
              await this.ports.refreshWorktree(managed);
              if (this.ports.archived(managed)) throw new Error(localize("unit.archived"));
              await this.ports.ensureSudoBroker(managed);
              await this.ports.ensureController(managed);
              await managed.controller?.reconnect();
              await this.ports.sendChat(managed, request.text, request.attachments, request.execution, id, entry.executionMode, entry.executionModeExplicit);
              await this.ports.post(managed, { type: "chat.pending", id });
              continue;
            }
          } catch (error) {
            hostLog.warn("queue.reconcile.failed", { id, error: describeError(error) });
            managed.pendingMessageIds?.delete(id);
            reason = "lookup-failed";
            await outbox?.fail(id, dispatchFailure(error)).catch(() => undefined);
          }
          reply({ type: "chat.rejected", id, ...(outbox?.get(id)?.phase === "failed" ? { retryable: true } : { reason }) });
        }
      } catch (error) { failed = true; failure = error; }
      const undelivered = (await Promise.allSettled(replies)).find((settled): settled is PromiseRejectedResult => settled.status === "rejected");
      if (failed) throw failure;
      if (undelivered) throw undelivered.reason;
    });
    managed.queueReconciliation = recovery;
    try { await recovery; }
    finally { if (managed.queueReconciliation === recovery) managed.queueReconciliation = undefined; }
  }
}
