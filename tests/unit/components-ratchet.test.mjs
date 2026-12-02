// Component ratchet (scripts/check-static.mjs, refactoring unit E12): spin and pulse animations, small round dots,
// button classes and badge classes are defined once in static/css/base/components/, and the recorded debt only falls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { COMPONENT_HOME, compareComponents, inspectComponents, inspectStylesheet } from "../../scripts/check-static.mjs";

test("a stylesheet's own spinner, status dot, button class or badge class is found", () => {
  const found = inspectStylesheet("static/css/chat/example.css", `
    /* @keyframes commented-spin { to { transform: rotate(360deg); } } */
    .row::before { content: ""; width: 9px; height: 9px; border-radius: 50%; animation: row-spin 1s linear infinite; }
    @keyframes row-spin { to { transform: rotate(360deg); } }
    @keyframes row-turn { to { transform: rotate(1turn); } }
    @keyframes bot-breathe { 50% { transform: scale(1.1); } }
    @keyframes fade { from { opacity: 0; } }
    .mark { width: var(--af-spinner-size); height: var(--af-spinner-size); border-radius: 50%; }
    .avatar { width: 30px; height: 30px; border-radius: 50%; }
    .row-button:hover, .copy-btn { color: red; }
    .count-badge, .file-chip-name { padding: 0 4px; }`);
  assert.deepEqual(found.keyframes, ["static/css/chat/example.css @keyframes row-spin", "static/css/chat/example.css @keyframes row-turn"]);
  assert.equal(found.dots, 2, "a px dot and a token-sized ring count; an avatar does not");
  assert.deepEqual(found.buttons, ["static/css/chat/example.css .copy-btn", "static/css/chat/example.css .row-button"]);
  assert.deepEqual(found.badges, ["static/css/chat/example.css .count-badge"]);
});

test("the component home defines them; everything else is measured", () => {
  const files = { [`${COMPONENT_HOME}spinner.css`]: "@keyframes af-spin { to { transform: rotate(360deg); } } .af-spinner { width: 12px; height: 12px; border-radius: 50%; }",
    "static/css/chat/a.css": "@keyframes local-spin { to { transform: rotate(360deg); } }" };
  const found = inspectComponents(Object.keys(files), file => files[file]);
  assert.deepEqual(found.keyframes, ["static/css/chat/a.css @keyframes local-spin"]);
  assert.deepEqual(found.dots, {});
});

test("new definitions fail, fixed ones must be removed from the record, and dot counts only fall", () => {
  const baseline = { keyframes: ["a.css @keyframes old-spin"], buttons: ["a.css .old-button"], badges: [], dots: { "a.css": 2, "b.css": 1 } };
  assert.deepEqual(compareComponents(baseline, baseline), { errors: [], notes: [] });
  const grown = compareComponents({ keyframes: ["a.css @keyframes old-spin", "c.css @keyframes new-spin"], buttons: ["a.css .old-button"], badges: ["c.css .new-badge"],
    dots: { "a.css": 3, "b.css": 1, "c.css": 1 } }, baseline);
  assert.deepEqual(grown.errors.map(error => error.split(":")[0]), ["new spin or pulse @keyframes (use af-spin or af-status-pulse)", "new badge or chip class (use af-badge)",
    "round status dots grew (use af-status-dot)", "new round status dot outside static/css/base/components/ (use af-status-dot)"]);
  const shrunk = compareComponents({ keyframes: [], buttons: ["a.css .old-button"], badges: [], dots: { "a.css": 1 } }, baseline);
  assert.deepEqual(shrunk.errors, ["fixed keyframes entry still recorded (run --update): a.css @keyframes old-spin", "dots entry is gone; remove its ceiling (run --update): b.css"]);
  assert.deepEqual(shrunk.notes, ["a.css dots shrank to 1 (ceiling 2; --update lowers it)"]);
});

test("the recorded baseline matches the tree and the single chat no longer defines its own spinners", () => {
  const baseline = JSON.parse(readFileSync(new URL("../../scripts/check-static.baseline.json", import.meta.url), "utf8"));
  assert.deepEqual(compareComponents(inspectComponents(), baseline).errors, []);
  // Unit E12 removed the single chat's rings and pulses (activity rows, compaction, waiting messages, attachments,
  // the composer glyph, the loading dot, the managed agent dot); they must not come back under any file.
  for (const name of ["act-spin", "compaction-spin", "pending-request-spin", "attachment-spin", "af-single-orbit", "af-loading-breathe", "managed-agent-pulse"]) {
    assert.equal(baseline.keyframes.some(entry => entry.endsWith(` @keyframes ${name}`)), false, name);
  }
});
