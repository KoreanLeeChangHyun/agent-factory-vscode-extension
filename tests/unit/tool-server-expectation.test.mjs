import assert from "node:assert/strict";
import test from "node:test";
import { importTypeScript } from "../support/import-typescript.mjs";

const { expectsToolServer } = await importTypeScript("src/infrastructure/agent-factory/plugin/plugin-locator.ts");

test("only extensions from the release that carries the tool server require it of the plugin", () => {
  assert.equal(expectsToolServer("1.0.31"), false, "1.0.31 plugins were released before the tool server");
  assert.equal(expectsToolServer("1.0.32"), true);
  assert.equal(expectsToolServer("1.0.32+codex.1"), true);
  assert.equal(expectsToolServer("1.1.0"), true);
  assert.equal(expectsToolServer("0.9.99"), false);
  assert.equal(expectsToolServer(undefined), false);
});
