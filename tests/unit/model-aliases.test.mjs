import assert from "node:assert/strict";
import { importTypeScript } from "../support/import-typescript.mjs";
import test from "node:test";

const { parseModelAliases, modelAliasReader } = await importTypeScript("src/infrastructure/agent-factory/providers/models/model-aliases.ts");

test("model aliases keep only bounded string entries", () => {
  assert.deepEqual(parseModelAliases({ version: 1, aliases: { "gpt-6-luna": " 6-luna ", empty: " ", number: 3, long: "x".repeat(33) } }), { "gpt-6-luna": "6-luna" });
  assert.deepEqual(parseModelAliases({ aliases: ["a"] }), {});
  assert.deepEqual(parseModelAliases(null), {});
});

test("the alias file is read once per interval, shared by concurrent callers, and a failure keeps the last aliases", async () => {
  let now = 0, reads = 0, fail = false;
  const read = modelAliasReader(async () => { reads++; if (fail) throw new Error("offline"); return { aliases: { m: "short" + reads } }; }, () => now);
  const [first, second] = await Promise.all([read(), read()]);
  assert.deepEqual(first, { m: "short1" }); assert.equal(second, first); assert.equal(reads, 1);
  now = 9 * 60_000; assert.equal(await read(), first); assert.equal(reads, 1);
  now = 11 * 60_000; fail = true;
  assert.deepEqual(await read(), { m: "short1" }, "a failed refresh keeps the last aliases");
  now = 22 * 60_000; fail = false;
  assert.deepEqual(await read(), { m: "short3" });
});
