// The change between two versions of a text artifact as a unified diff (design-main-chat 33.5). The panel draws it with
// the chat's own diff view (chat/syntax.js renderGitDiff), so a version change looks like a change in an answer.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.artifactDiff = function () {
  "use strict";
  const CONTEXT = 3;
  // Above this many line pairs the table would be too large; the change is shown as one replacement.
  const MAX_CELLS = 4_000_000;

  /** The longest-common-subsequence table of two line lists, row-major with `b.length + 1` columns. */
  function table(a, b) {
    const width = b.length + 1, cells = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        cells[i * width + j] = a[i] === b[j] ? cells[(i + 1) * width + j + 1] + 1 : Math.max(cells[(i + 1) * width + j], cells[i * width + j + 1]);
      }
    }
    return cells;
  }

  /** The edit script of two differing middles: common lines kept, the rest removed then added. */
  function middle(a, b) {
    if (a.length * b.length > MAX_CELLS) return [...a.map(line => ["-", line]), ...b.map(line => ["+", line])];
    const cells = table(a, b), width = b.length + 1, out = [];
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        out.push([" ", a[i]]);
        i++;
        j++;
      } else if (cells[(i + 1) * width + j] >= cells[i * width + j + 1]) out.push(["-", a[i++]]);
      else out.push(["+", b[j++]]);
    }
    while (i < a.length) out.push(["-", a[i++]]);
    while (j < b.length) out.push(["+", b[j++]]);
    return out;
  }

  /** Edit script of two line lists: [kind, line] with kind " " (same), "-" (only before) or "+" (only after). */
  function edits(before, after) {
    let start = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    let endBefore = before.length, endAfter = after.length;
    while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
      endBefore--;
      endAfter--;
    }
    const same = line => [" ", line];
    return [...before.slice(0, start).map(same), ...middle(before.slice(start, endBefore), after.slice(start, endAfter)),
      ...before.slice(endBefore).map(same)];
  }

  const lines = text => {
    const out = String(text).split("\n");
    if (out.length && out[out.length - 1] === "") out.pop();
    return out;
  };

  /** Where a hunk that starts changing at `index` ends: more than twice the context of unchanged lines closes it. */
  function hunkEnd(script, index) {
    let end = index;
    while (end < script.length) {
      if (script[end][0] !== " ") {
        end++;
        continue;
      }
      let run = end;
      while (run < script.length && script[run][0] === " ") run++;
      if (run >= script.length || run - end > CONTEXT * 2) return Math.min(script.length, end + CONTEXT);
      end = run;
    }
    return end;
  }

  /** A unified diff with `@@` hunks and three lines of context; empty when nothing changed. */
  function unified(beforeText, afterText, path) {
    const script = edits(lines(beforeText), lines(afterText));
    if (!script.some(([kind]) => kind !== " ")) return "";
    const out = ["diff --git a/" + path + " b/" + path, "--- a/" + path, "+++ b/" + path];
    let oldLine = 1, newLine = 1;
    const positions = script.map(([kind]) => {
      const at = [oldLine, newLine];
      if (kind !== "+") oldLine++;
      if (kind !== "-") newLine++;
      return at;
    });
    let index = 0;
    while (index < script.length) {
      while (index < script.length && script[index][0] === " ") index++;
      if (index >= script.length) break;
      const start = Math.max(0, index - CONTEXT), end = hunkEnd(script, index);
      const slice = script.slice(start, end);
      const oldCount = slice.filter(([kind]) => kind !== "+").length, newCount = slice.filter(([kind]) => kind !== "-").length;
      out.push("@@ -" + positions[start][0] + "," + oldCount + " +" + positions[start][1] + "," + newCount + " @@");
      for (const [kind, line] of slice) out.push(kind + line);
      index = end;
    }
    return out.join("\n");
  }

  return { edits, unified };
};
