import test from "node:test";

/**
 * A test that pins the correct behaviour of a known defect (refactoring phase 1, 2026-12-01). While the defect
 * remains, the failure is reported as TODO ("not ok … # TODO EXPECTED-FAIL until fixed: …"), which the runner counts
 * as an expected failure instead of hiding it. Once the behaviour is correct the test fails on purpose, so the
 * marker is removed in the change that fixes the defect.
 */
export function expectedFailure(name, reason, body) {
  test(name, async t => {
    try {
      await body(t);
    } catch (error) {
      t.todo(`EXPECTED-FAIL until fixed: ${reason}`);
      throw error;
    }
    throw new Error(`Now passes; replace expectedFailure() with test() in the fixing change: ${reason}`);
  });
}
