import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { CONDUCTOR_CHAT_TITLE, chooseConductorChat, conductorRenameRefusal } = await importTypeScript("src/modules/conductor/index.ts");
const { MessageFlowStore } = await importTypeScript("src/modules/chat/message-flow.ts");

test("only an explicitly named conductor is reused; soloist chats are never promoted", () => {
  const chat = (panelId, title, extra = {}) => ({ panelId, title, role: "main", projectRoot: "/a", ...extra });
  const saved = [chat("one", "Main Agent"), chat("two", "수행자테스트"), chat("three", CONDUCTOR_CHAT_TITLE, { projectRoot: "/b" }), chat("child", "Work", { role: "work" })];
  assert.equal(chooseConductorChat(saved, "/a"), undefined);
  assert.equal(chooseConductorChat([...saved, chat("named", CONDUCTOR_CHAT_TITLE)], "/a").panelId, "named");
  assert.equal(chooseConductorChat(saved, "/b").panelId, "three", "each project keeps its own");
  assert.equal(chooseConductorChat(saved, "/c"), undefined);
});

test("the conductor's name is fixed and reserved", () => {
  assert.equal(CONDUCTOR_CHAT_TITLE, "지휘자");
  assert.equal(conductorRenameRefusal(true, "다른 이름"), "fixed");
  assert.equal(conductorRenameRefusal(false, " 지휘자 "), "reserved");
  assert.equal(conductorRenameRefusal(false, "작업 채팅"), undefined);
});

test("renaming a chat renames its recorded flow without touching its requests", () => {
  const store = new MessageFlowStore([{ chatId: "panel-1", title: "디버그센터", routes: [{ messageId: "m1", producer: "chat", revision: 1 }], outputs: [] }]);
  assert.equal(store.rename("panel-1", "지휘자"), true);
  assert.equal(store.rename("panel-1", "지휘자"), false, "an unchanged name writes nothing");
  assert.equal(store.rename("missing", "지휘자"), false);
  const [chat] = store.snapshot();
  assert.equal(chat.title, "지휘자");
  assert.deepEqual(chat.routes.map(route => route.messageId), ["m1"]);
});

test("the earliest recorded conductor whose primary session exists is kept; soloists and missing sessions never count", async () => {
  const { recordedConductors, DEMOTED_CONDUCTOR_TITLE } = await importTypeScript("src/modules/conductor/index.ts");
  const flow = (chatId, sessionRole, sessionNumbers, routes = []) => ({ chatId, title: CONDUCTOR_CHAT_TITLE, sessionRole, sessionNumbers, routes, outputs: [] });
  const original = flow("f3803963", "conductor", { "main-0775-c2": "A03", "main-0775": "A01", "main-0775-c1": "A02" });
  const second = flow("3afb09dc", "conductor", { "main-83c0": "A07" });
  const solo = flow("solo", "soloist", { "main-solo": "S001" });
  const all = new Set(["main-0775", "main-83c0", "main-solo"]);
  // Saved order must not decide: the chat holding A01 is the earlier conductor.
  assert.deepEqual(recordedConductors([second, solo, original], id => all.has(id)), [
    { chatId: "f3803963", agentId: "main-0775" }, { chatId: "3afb09dc", agentId: "main-83c0" }]);
  assert.deepEqual(recordedConductors([second, original], id => id !== "main-0775"), [{ chatId: "3afb09dc", agentId: "main-83c0" }],
    "a conductor whose runtime session was deleted is not recovered");
  // A chat whose numbers were never given falls back to its first recorded message, then to record order.
  const early = flow("early", "conductor", {}, [{ agentId: "main-e-c1", observedAt: "2026-11-01T00:00:00Z" }]);
  const late = flow("late", "conductor", {}, [{ agentId: "main-l", observedAt: "2026-11-20T00:00:00Z" }]);
  assert.deepEqual(recordedConductors([late, early], () => true).map(chat => [chat.chatId, chat.agentId]), [["early", "main-e"], ["late", "main-l"]]);
  assert.equal(conductorRenameRefusal(false, DEMOTED_CONDUCTOR_TITLE), undefined, "the demoted name is not the reserved name");
});

test("a demoted conductor becomes an ordinary soloist chat; its owner numbers are kept unused and soloists are never demoted", async t => {
  const route = (messageId, agentId, observedAt) => ({ messageId, producer: "chat", revision: 1, status: "completed", agentId, observedAt });
  const store = new MessageFlowStore([
    { chatId: "kept", title: CONDUCTOR_CHAT_TITLE, sessionRole: "conductor", sessionNumbers: { "main-a": "A01", "main-a-c1": "A02" }, routes: [], outputs: [] },
    { chatId: "solo", title: "단독", sessionRole: "soloist", sessionNumbers: { "main-s": "S001" }, routes: [route("s1", "main-s", "2026-11-20T00:00:00Z")], outputs: [] },
    { chatId: "later", title: CONDUCTOR_CHAT_TITLE, sessionRole: "conductor", sessionNumbers: { "main-b": "A03" }, sessionLabels: { "main-b": "검토" },
      routes: [route("b1", "main-b", "2026-11-24T00:00:00Z")], outputs: [] }
  ]);
  assert.equal(store.demoteConductor("solo", "다른 이름"), false, "a soloist chat is never changed by the one-conductor rule");
  assert.equal(store.demoteConductor("later", "지휘자 (정리됨)"), true);
  assert.equal(store.demoteConductor("later", "지휘자 (정리됨)"), false, "demotion happens once");
  const later = store.snapshot().find(chat => chat.chatId === "later");
  assert.equal(later.sessionRole, "soloist");
  assert.deepEqual(later.sessionNumbers, { "main-b": "S002" });
  assert.deepEqual(later.formerConductorNumbers, { "main-b": "A03" });
  assert.deepEqual(later.sessionLabels, { "main-b": "검토" });
  assert.deepEqual(later.routes.map(item => item.messageId), ["b1"]);
  assert.equal(store.sessionNumber("later", "main-b"), "S002");
  // Owner numbers are the plugin's since unit E9 (`owner-add`): the flow store gives none, and A03 stays reserved there.
  assert.equal(typeof store.addSession, "undefined", "the window numbers no owner itself");
  const { pluginOwnerCommands } = await import("../support/plugin-owners.mjs");
  const { pluginOwnerSet } = await importTypeScript("src/modules/owners/index.ts");
  const plugin = pluginOwnerCommands();
  t.after(() => plugin.dispose());
  const port = pluginOwnerSet(plugin.command);
  await port.numbers("owners-main-a", ["A01=main-a", "A02=main-a-c1"]);
  await port.numbers("owners-main-b", ["A03=main-b"]);
  plugin.demote(["main-b"], "main-a");
  assert.equal(await port.add("owners-main-a", "main-a-c2"), "A04", "the demoted chat's A03 is never given again");
});
