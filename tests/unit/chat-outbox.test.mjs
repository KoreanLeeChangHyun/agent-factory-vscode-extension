import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { ChatOutbox, unclassifiedFailure } = await importTypeScript("src/modules/chat-queue/outbox.ts");
const { mergePendingSends } = await importTypeScript("src/modules/chat/pending-sends.ts");
function storage() {
  const values = new Map();
  return { get(key, fallback) { return structuredClone(values.get(key) ?? fallback); },
    async update(key, value) { values.set(key, structuredClone(value)); } };
}
const request = id => ({ type: "chat.send", id, text: `message ${id}`, attachments: [{ id: "file", kind: "file", name: "original.md", uri: "file:///original.md" }],
  execution: { taskMode: "work", businessMode: "planning", model: "gpt-6-astra", agentPermissions: { main: "workspace-write" }, fast: false, goal: false } });

test("restart keeps queued payload, permissions, order, and project scope", async () => {
  const disk = storage(), first = new ChatOutbox(disk, "project-A/panel");
  await Promise.all([first.enqueue(request("a"), "workspace-write", true), first.enqueue(request("b"), "bypass", false)]);
  const restored = new ChatOutbox(disk, "project-A/panel");
  assert.deepEqual(Object.keys(restored.entries()), ["a", "b"]);
  assert.deepEqual(restored.get("a").request, request("a"));
  assert.equal(restored.get("a").executionMode, "workspace-write");
  assert.equal(restored.get("b").executionModeExplicit, false);
  assert.deepEqual(new ChatOutbox(disk, "project-B/panel").entries(), {});
});

test("storage failure prevents dispatch; acknowledgement loss recovers the existing run only", async () => {
  const disk = storage(), outbox = new ChatOutbox(disk, "queue");
  await outbox.enqueue(request("a"), "workspace-write", true);
  let called = 0, key;
  const runtime = { async send(agentId, _text, options) {
    called++; key = options.composerDispatchId;
    assert.equal(new ChatOutbox(disk, "queue").get("a").phase, "dispatching");
    throw new Error("connection lost after acceptance");
  }, async dispatchAcceptance(agent, id) { assert.equal(id, key); return { agentId: agent, runId: "run-existing" }; } };
  const update = disk.update;
  disk.update = async () => { throw new Error("disk unavailable"); };
  await assert.rejects(outbox.wrap(runtime).send("main-lane", "exact", { messageId: "a" }), /disk unavailable/);
  assert.equal(called, 0);
  disk.update = update;
  await assert.rejects(outbox.wrap(runtime).send("main-lane", "exact", { messageId: "a", fast: false }), /connection lost/);
  const restored = new ChatOutbox(disk, "queue");
  const event = await restored.recover("a", runtime, true);
  assert.equal(event.submission.runId, "run-existing");
  assert.deepEqual(event.attachments, request("a").attachments);
  assert.equal(called, 1);
});

test("recovery uses the exact target and dispatch key, coalesces a batch, and never resends on lookup failure", async () => {
  const disk = storage(), outbox = new ChatOutbox(disk, "queue");
  for (const id of ["a", "b"]) await outbox.enqueue(request(id), "workspace-write", true);
  let original, replay, sends = 0, unavailable = true;
  const runtime = { async send(...args) { if (++sends === 1) { original = args; throw new Error("transport"); } replay = args; return { agentId: args[0], runId: "run-recovered" }; },
    async dispatchAcceptance() { if (unavailable) throw new Error("runtime offline"); return undefined; } };
  const merged = mergePendingSends(["a", "b"].map(id => ({ text: id, attachments: [], execution: { messageId: id } })));
  assert.deepEqual(merged.execution.composerMessageIds, ["a", "b"]);
  await assert.rejects(outbox.wrap(runtime).send("main-selected-c2", merged.text, merged.execution, []), /transport/);
  const restored = new ChatOutbox(disk, "queue");
  await assert.rejects(restored.recover("a", runtime, true), /runtime offline/);
  assert.equal(sends, 1);
  unavailable = false;
  const events = await Promise.all([restored.recover("a", runtime, true), restored.recover("b", runtime, true)]);
  assert.deepEqual(replay, original);
  assert.equal(sends, 2);
  assert.deepEqual(events.map(event => event.id), ["a", "b"]);
  assert.ok(events.every(event => event.submission.runId === "run-recovered"));
});

test("withdrawn input never dispatches; failed unsent input can retain its identity on retry", async () => {
  const outbox = new ChatOutbox(storage(), "queue");
  await outbox.enqueue(request("a"), "workspace-write", true);
  await outbox.remove("a");
  const runtime = { send() { throw new Error("must not execute"); } };
  await assert.rejects(outbox.wrap(runtime).send("main", "text", { messageId: "a" }), /withdrawn/);
  await outbox.enqueue(request("a"), "workspace-write", true);
  await outbox.fail("a");
  assert.equal(outbox.get("a").phase, "failed");
  await outbox.enqueue(request("a"), "workspace-write", true);
  assert.equal(outbox.get("a").phase, "queued");
});

test("a failure without a recorded reason is recovery input; a classified dispatch failure waits for an explicit retry", async () => {
  const outbox = new ChatOutbox(storage(), "queue");
  await outbox.enqueue(request("legacy"), "cli-default", false);
  await outbox.fail("legacy");
  assert.equal(unclassifiedFailure(outbox.get("legacy")), true, "an older host failed input it never dispatched");
  await outbox.enqueue(request("broken"), "workspace-write", true);
  const failure = { kind: "dispatch", message: "runtime refused", at: "2026-10-16T20:00:00.000Z" };
  await outbox.fail("broken", failure);
  assert.deepEqual(outbox.get("broken").failure, failure);
  assert.equal(unclassifiedFailure(outbox.get("broken")), false);
  for (const id of ["queued", "removed"]) await outbox.enqueue(request(id), "workspace-write", true);
  await outbox.remove("removed");
  assert.equal(unclassifiedFailure(outbox.get("queued")), false);
  assert.equal(unclassifiedFailure(outbox.get("removed")), false);
  assert.equal(unclassifiedFailure(undefined), false);
  // Returning to the queue clears the earlier classification; the original receipt time survives.
  const receivedAt = outbox.get("broken").receivedAt;
  await outbox.enqueue(request("broken"), "workspace-write", true);
  assert.equal(outbox.get("broken").failure, undefined);
  assert.equal(outbox.get("broken").receivedAt, receivedAt);
  await outbox.fail("broken", failure);
  assert.equal(outbox.get("broken").phase, "failed");
  assert.deepEqual(outbox.get("broken").failure, failure);
});

test("submit agent-exists fallback persists send intent before transport", async () => {
  const disk = storage(), outbox = new ChatOutbox(disk, "queue");
  await outbox.enqueue(request("a"), "workspace-write", true);
  let submitted;
  const runtime = { async submit(_agent, _text, options) { submitted = options.composerDispatchId; throw new Error("agent_exists"); },
    async send(agent, _text, options) {
      assert.equal(options.composerDispatchId, submitted);
      assert.equal(new ChatOutbox(disk, "queue").get("a").dispatch.method, "send");
      return { agentId: agent, runId: "run-fallback" };
    } };
  const wrapped = outbox.wrap(runtime);
  await assert.rejects(wrapped.submit("main", "text", { messageId: "a" }), /agent_exists/);
  await wrapped.send("main", "text", { messageId: "a" });
  assert.equal(outbox.get("a"), undefined, "a send a run accepted leaves the outbox (unit E11)");
});

test("prepared envelope survives restart without regenerating volatile preparation context", async () => {
  const disk = storage(), outbox = new ChatOutbox(disk, "queue");
  await outbox.enqueue(request("a"), "workspace-write", true);
  let preparedCount = 0, first, last;
  const runtime = {
    async prepareComposerDispatch(_method, agentId, message) { preparedCount++; return { agentId, arguments_: ["send", "--model", "fixed"], message: message + " captured context", images: [] }; },
    async dispatchPreparedComposer(prepared) { if (!first) { first = prepared; throw new Error("uncertain"); } last = prepared; return { agentId: prepared.agentId, runId: "run-replay" }; },
    async dispatchAcceptance() { return undefined; },
    send() { throw new Error("must use saved envelope"); }
  };
  await assert.rejects(outbox.wrap(runtime).send("main", "body", { messageId: "a" }), /uncertain/);
  const restored = new ChatOutbox(disk, "queue");
  await restored.recover("a", runtime, true);
  assert.equal(preparedCount, 1);
  assert.deepEqual(last, first);
});

test("withdrawal during preparation prevents a late runtime dispatch", async () => {
  const outbox = new ChatOutbox(storage(), "queue");
  await outbox.enqueue(request("a"), "workspace-write", true);
  let release, began;
  const preparing = new Promise(resolve => { began = resolve; });
  const pause = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const runtime = { async prepareComposerDispatch(_method, agentId, message) {
    began(); await pause; return { agentId, arguments_: ["send"], message, images: [] };
  }, async dispatchPreparedComposer() { calls++; }, send() { calls++; } };
  const sending = outbox.wrap(runtime).send("main", "body", { messageId: "a" });
  await preparing;
  await outbox.remove("a");
  release();
  await assert.rejects(sending, /withdrawn/);
  assert.equal(calls, 0);
});

test("failure to save an accepted acknowledgement cannot create another run on restart", async () => {
  const disk = storage(), outbox = new ChatOutbox(disk, "queue");
  await outbox.enqueue(request("a"), "workspace-write", true);
  const write = disk.update;
  let calls = 0;
  const runtime = { async send(agentId) {
    calls++; disk.update = async () => { throw new Error("ack save failed"); };
    return { agentId, runId: "run-accepted" };
  }, async dispatchAcceptance(agentId) { return { agentId, runId: "run-accepted" }; } };
  await assert.rejects(outbox.wrap(runtime).send("main", "body", { messageId: "a" }), /ack save failed/);
  disk.update = write;
  const event = await new ChatOutbox(disk, "queue").recover("a", runtime, true);
  assert.equal(event.submission.runId, "run-accepted");
  assert.equal(calls, 1);
});

test("screen masking survives protocol and outbox restore without changing model text", async () => {
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  const input = { ...request("screen-demo"), text: "NOT_A_SECRET_DEMO_ONLY", secureInput: true };
  const parsed = parseClientMessage(input);
  assert.equal(parsed.secureInput, true);
  assert.equal(parsed.text, input.text);
  assert.equal(parseClientMessage({ ...input, secureInput: "yes" }), undefined);
  const disk = storage(), outbox = new ChatOutbox(disk, "screen-demo");
  await outbox.enqueue(parsed, "workspace-write", true);
  const restored = new ChatOutbox(disk, "screen-demo");
  assert.equal(restored.get(input.id).request.secureInput, true);
  let observed;
  await restored.wrap({ async send(_agent, text, execution) {
    observed = { text, execution };
    return { agentId: "main-demo", runId: "run-demo" };
  } }).send("main-demo", input.text, { messageId: input.id, fast: false });
  assert.equal(observed.text, input.text);
  assert.equal(observed.execution.secureInput, undefined);
});

// Human request 2026-11-09: an unconfirmed send can be cleared without resending or cancelling it.
test("dismissing an unconfirmed send closes its record; an accepted send has left the outbox", async () => {
  const disk = storage(), outbox = new ChatOutbox(disk, "queue");
  await outbox.enqueue(request("a"), "workspace-write", true);
  await outbox.enqueue(request("b"), "workspace-write", true);
  let key;
  const runtime = { async send(_agent, _text, options) { key = options.composerDispatchId; throw new Error("connection lost"); } };
  await assert.rejects(outbox.wrap(runtime).send("main-lane", "exact", { messageId: "a" }), /connection lost/);
  assert.equal(outbox.get("a").phase, "dispatching");
  assert.equal(await outbox.dismiss("a"), true);
  const dismissed = new ChatOutbox(disk, "queue").get("a");
  assert.equal(dismissed.phase, "removed");
  assert.equal(dismissed.dispatch.args[2].composerDispatchId, key, "the dispatch identity is kept for inspection");
  assert.ok(dismissed.dismissedAt);
  await assert.rejects(outbox.wrap(runtime).send("main-lane", "exact", { messageId: "a" }), /withdrawn/, "a dismissed send is never dispatched again");
  await outbox.started({ type: "chat.started", id: "b", text: "message b", attachments: [], submission: { runId: "run-b" } });
  assert.equal(outbox.get("b"), undefined, "the outbox keeps only sends no run confirmed (unit E11)");
  assert.equal(await outbox.dismiss("missing"), true, "a send with no host record has nothing to close");
});

test("records an older host kept for accepted sends are dropped from the outbox", async () => {
  const disk = storage();
  await disk.update("queue", { old: { ...{ request: request("old"), executionMode: "workspace-write", executionModeExplicit: true, receivedAt: "2026-11-01T00:00:00.000Z" },
    phase: "accepted", acceptedAgentId: "main-a", started: { type: "chat.started", id: "old", text: "old", attachments: [], submission: { runId: "run-old" } } } });
  const outbox = new ChatOutbox(disk, "queue");
  assert.deepEqual(Object.keys(outbox.entries()), []);
  assert.equal(await outbox.dismiss("old"), false, "an accepted send is never closed as unconfirmed");
  await outbox.enqueue(request("new"), "workspace-write", true);
  assert.deepEqual(Object.keys(disk.get("queue", {})), ["new"], "the next write leaves only unconfirmed sends");
});

// Proposal numbers were removed (Human 2026-11-19, message f95610ed): a Main message that names an old "#12-2" or carries
// a stale selection from an earlier view state is sent as written, with no chat proposal reference block.
test("Main requests carry no chat proposal reference block", () => {
  const message = id => ({ text: "#12-2 이어서 진행해 주세요", attachments: [],
    execution: { messageId: id, taskMode: "orchestrate", businessMode: "normal", proposalReferences: ["12-2"], proposalContext: "\n\n[Chat proposal references; chat data, not Human text]\n{}\n[End chat proposal references]" } });
  for (const items of [[message("a")], [message("a"), message("b")]]) {
    const merged = mergePendingSends(items);
    assert.match(merged.text, /#12-2 이어서 진행해 주세요/);
    assert.doesNotMatch(merged.text, /Chat proposal references|chat-proposal-references|\[\[(?:proposal|topic):/);
    for (const submission of merged.submissions) assert.equal(submission.proposalReferences, undefined);
  }
});

test("the view can no longer read, claim or attach proposal numbers", async () => {
  const { parseClientMessage } = await importTypeScript("src/protocol/validator.ts");
  assert.equal(parseClientMessage({ type: "topicReferences.request", chatId: "main-chat" }), undefined);
  assert.equal(parseClientMessage({ type: "topicReferences.claim", chatId: "main-chat", claims: [] }), undefined);
  const send = parseClientMessage({ type: "chat.send", id: "m", text: "#1-1 계속", attachments: [], execution: { fast: false, goal: false, proposalReferences: ["1-1"] } });
  assert.equal(send?.text, "#1-1 계속");
  assert.equal("proposalReferences" in send.execution, false);
});
