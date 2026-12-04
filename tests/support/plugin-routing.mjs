/**
 * The plugin's routing (unit P14, `runtime/conductor/routing/rules.py`) as a router port for host tests (unit E8): each
 * decision and each move is made by the plugin's own `rules.decide` and `rules.redistribute` over the state the session
 * controller sends, with a router answer the test gives instead of a provider turn. Decided messages are queued in the
 * test's ledger (the in-memory one of queue-ledger.mjs) as `conductor_queue.py route --enqueue` queues them.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { importTypeScript } from "./import-typescript.mjs";

const { RoutingRefusal } = await importTypeScript("src/modules/conductor/index.ts");
const RUNTIME = join(resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), "plugin/runtime");
const SCRIPT = `
import json, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from conductor.routing import rules
from storage.errors import ContractError
given = json.loads(sys.stdin.read())
if given["kind"] == "addressed":
    print(json.dumps({"numbers": [rules.addressed_number(text) for text in given["texts"]]}))
    sys.exit(0)
if given["kind"] == "directive":
    print(json.dumps({"directive": rules.target_directive(given["text"])}))
    sys.exit(0)
state = given["state"]
chat = rules.Chat(primary=given["primary"], owners=[dict(item) for item in state["owners"]], can_add=state["canAdd"],
                  recent=state.get("recent") or [], outputs=state.get("outputs") or [], target=given.get("target"))
try:
    if given["kind"] == "route":
        answer = given.get("answer")
        def infer(prompt, schema, *_):
            if answer == "__ask__":
                raise LookupError({"prompt": prompt, "schema": schema})
            if answer == "stalled":
                raise ContractError("stream_stalled", "router stalled")
            if answer == "unavailable":
                raise ContractError("semantic_unavailable", "no router model")
            return answer
        print(json.dumps({"decision": rules.decide(chat, given["message"], infer=None if answer is None else infer)}))
    else:
        print(json.dumps({"moved": rules.redistribute(chat, given["waiting"])}))
except ContractError as error:
    print(json.dumps({"error": {"code": error.code, "message": error.message}}))
except LookupError as asked:
    print(json.dumps({"ask": asked.args[0]}))
`;

function plugin(given) {
  const result = spawnSync(process.env.AF_TEST_PYTHON || "python3", ["-c", SCRIPT, RUNTIME], { input: JSON.stringify(given), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`plugin routing failed: ${result.stderr}`);
  const document = JSON.parse(result.stdout);
  if (document.error) throw new RoutingRefusal(document.error.code, document.error.message);
  return document;
}

/**
 * A router port over the plugin's rules. `answer` is the router model's answer (`{ agentId, continuation, … }`, a
 * function of the message, the state and the plugin's router question `{ prompt, schema }`, "stalled" or "unavailable");
 * without it the plugin has no router and falls back.
 * With `ledger` (or one given later with `useLedger`, normally the runtime's), a decided message is queued there for its
 * session and `reroute` moves its queued inputs.
 */
export function pluginRules({ answer, ledger, gate, owners } = {}) {
  const calls = [], reroutes = [], targets = [];
  // The chat's held "#N" target as the plugin keeps it in its owner set (`conductor.owners.set_target`): `owners` lists
  // the chat's numbered owners `{ agentId, number, closed?, hidden? }` the target command checks.
  let held;
  return {
    calls, reroutes, targets,
    get held() { return held; },
    useLedger(value) { ledger = value; },
    async target(primary, chatId, request) {
      targets.push({ primary, chatId, request: structuredClone(request) });
      const directive = "text" in request ? plugin({ kind: "directive", text: request.text }).directive : { value: request.number, body: "" };
      if (!directive) return { directive: false, body: request.text, ...(held ? { target: held } : {}) };
      if (directive.value === 0) { held = undefined; return { directive: true, body: directive.body }; }
      const number = "A" + String(directive.value).padStart(2, "0");
      const owner = (owners ?? []).find(item => item.number === number);
      if (!owner) throw new RoutingRefusal("target_unknown", `This chat has no owner ${number}`);
      if (owner.closed) throw new RoutingRefusal("target_closed", `Owner ${number} is closed`);
      if (owner.hidden) throw new RoutingRefusal("target_hidden", `Owner ${number} is hidden`);
      held = { agentId: owner.agentId, number };
      return { directive: true, body: directive.body, target: held };
    },
    /** The owner set closed the held target: the chat assigns automatically again (`owners.set_closed`). */
    closeTarget() { held = undefined; },
    async route(primary, chatId, message, state) {
      calls.push({ primary, chatId, message: structuredClone(message), state: structuredClone(state) });
      if (gate) await gate(message, state);
      // The router is asked only when the plugin asks it (not for a tab, a number or "+").
      const target = held && !(owners ?? []).find(item => item.agentId === held.agentId)?.closed ? held.agentId : null;
      let { decision, ask } = plugin({ kind: "route", primary, message, state, target, answer: answer === undefined ? null : "__ask__" });
      if (ask) {
        // A router turn that stalls or cannot run reaches the plugin as its fallback codes do.
        const fallback = { stream_stalled: "stalled", semantic_unavailable: "unavailable" };
        const given = typeof answer !== "function" ? answer : await Promise.resolve().then(() => answer(message, state, ask))
          .catch(error => { if (fallback[error?.code]) return fallback[error.code]; throw error; });
        ({ decision } = plugin({ kind: "route", primary, message, state, target, answer: given ?? null }));
      }
      if (!ledger) return { decision };
      const enqueued = await ledger.enqueue(decision.agentId, { dispatchId: message.dispatchId, text: message.text,
        ...(message.messageId ? { messageId: message.messageId } : {}), attachments: message.attachments,
        execution: { ...message.execution, routing: { ...decision.routing, flexible: decision.flexible } } });
      return { decision, enqueued: { id: enqueued.id, agentId: decision.agentId } };
    },
    async reroute(primary, chatId, state) {
      reroutes.push({ primary, chatId, state: structuredClone(state) });
      if (!ledger) return [];
      const sessions = new Set(state.owners.map(owner => owner.agentId));
      const waiting = ledger.items.filter(item => item.status === "queued" && sessions.has(item.agentId)).map(item => ({
        id: item.id, messageId: item.messageId, agentId: item.agentId, flexible: item.execution?.routing?.flexible === true,
        ownerWork: Boolean(item.execution?.ownerWork || item.execution?.intentAnswer || item.execution?.deliveryId) }));
      // The caller's counts already include what waits in this window; the plugin counts its ledger instead.
      const owners = state.owners.map(owner => ({ ...owner, waiting: waiting.filter(item => item.agentId === owner.agentId).length }));
      const { moved } = plugin({ kind: "reroute", primary, state: { ...state, owners }, waiting });
      for (const move of moved) {
        const item = ledger.items.find(value => value.id === move.id);
        if (item) Object.assign(item, { agentId: move.to, revision: item.revision + 1,
          execution: { ...item.execution, routing: { ...item.execution?.routing, agentId: move.to } } });
      }
      return moved;
    }
  };
}

/** The session number each text addresses by the plugin's rule (`rules.addressed_number`), or undefined. */
export function addressedNumbers(texts) {
  return plugin({ kind: "addressed", texts }).numbers.map(number => number ?? undefined);
}
