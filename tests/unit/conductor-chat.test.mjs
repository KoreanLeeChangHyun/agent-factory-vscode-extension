import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { CONDUCTOR_CHAT_TITLE, chooseConductorChat, conductorRenameRefusal } = await importTypeScript("src/modules/chat/conductor-chat.ts");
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
