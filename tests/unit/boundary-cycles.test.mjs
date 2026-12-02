import assert from "node:assert/strict";
import test from "node:test";
import { compare, narrowedCycles } from "../../scripts/check-boundaries.mjs";

// Refactoring unit E4 moved a file out of the recorded import cycle: the cycle shrinking is the ratchet working.
const empty = { imports: [], cycles: [], statusSets: [], crossScripts: [], strayFiles: [], missingEntries: [], sizes: {} };
const recorded = "a.ts <-> b.ts <-> c.ts";

test("a recorded cycle that lost members is a note, and --update narrows it", () => {
  assert.deepEqual(narrowedCycles(["a.ts <-> c.ts"], [recorded]), ["a.ts <-> c.ts"]);
  const result = compare({ ...empty, cycles: ["a.ts <-> c.ts"] }, { ...empty, cycles: [recorded] });
  assert.deepEqual(result.errors, []);
  assert.match(result.notes.join("\n"), /cycle shrank to 2 files/);
});

test("a cycle with a member outside every recorded cycle, or a grown one, is still new", () => {
  assert.deepEqual(narrowedCycles(["a.ts <-> d.ts"], [recorded]), []);
  assert.deepEqual(compare({ ...empty, cycles: ["a.ts <-> d.ts"] }, { ...empty, cycles: [recorded] }).errors,
    ["new cycles violation: a.ts <-> d.ts", `fixed cycles entry still recorded (run --update): ${recorded}`]);
  assert.deepEqual(compare({ ...empty, cycles: [`${recorded} <-> d.ts`] }, { ...empty, cycles: [recorded] }).errors,
    [`new cycles violation: ${recorded} <-> d.ts`, `fixed cycles entry still recorded (run --update): ${recorded}`]);
  assert.deepEqual(compare({ ...empty, cycles: [recorded] }, { ...empty, cycles: [recorded] }).errors, []);
});
