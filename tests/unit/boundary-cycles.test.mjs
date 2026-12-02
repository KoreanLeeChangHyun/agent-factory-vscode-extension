import assert from "node:assert/strict";
import test from "node:test";
import { MOVES, compare, movedCycle, narrowedCycles } from "../../scripts/check-boundaries.mjs";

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

test("a recorded cycle keeps a member a directory move renamed (unit E3, D7)", () => {
  const [from, to] = Object.entries(MOVES)[0];
  assert.equal(movedCycle(`z.ts <-> ${from} <-> a.ts`), [to, "z.ts", "a.ts"].sort().join(" <-> "));
  const now = { ...empty, cycles: [movedCycle(`a.ts <-> ${from}`)] };
  assert.deepEqual(compare(now, { ...empty, cycles: [`a.ts <-> ${from}`] }).errors, []);
  // A cycle with a member that was not moved into it is still new.
  assert.equal(compare({ ...empty, cycles: [`a.ts <-> new.ts <-> ${to}`] }, { ...empty, cycles: [`a.ts <-> ${from}`] }).errors.length, 2);
});
