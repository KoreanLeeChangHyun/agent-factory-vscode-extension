// Streaming answers, split from markdown.js (2026-12-06): where a growing answer's top-level blocks end (design A),
// the display-only closing of unfinished Markdown in its last block (design B) and the code block that keeps colouring
// its completed lines while it grows (design C). markdown.js parses and places the blocks; this part decides the text.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.markdownStream = function (host) {
  "use strict";

  const fenceOpener = /^( *)(`{3,}|~{3,})(.*)$/;
  function fenceCloses(line, fence) {
    const close = /^( *)(`{3,}|~{3,})[ \t]*$/.exec(line);
    return Boolean(close && close[2][0] === fence.marker[0] && close[2].length >= fence.marker.length && close[1].length <= fence.indent + 3);
  }
  function openFence(line, list) {
    const opener = fenceOpener.exec(line);
    if (!opener || (opener[1].length > 3 && !list) || (opener[2][0] === "`" && opener[3].includes("`"))) return undefined;
    return { marker: opener[2], indent: opener[1].length };
  }
  // The close marker of a display-math block that this line opens and does not close itself (markdownMath's rule).
  function openMath(line) {
    const indent = /^[ \t]*/.exec(line)[0];
    if (indent.length > 3 || indent.includes("\t")) return "";
    const trimmed = line.trim();
    const close = trimmed.startsWith("$$") ? "$$" : trimmed.startsWith("\\[") ? "\\]" : "";
    return close && !trimmed.slice(2).trimEnd().endsWith(close) ? close : "";
  }
  /**
   * The answer's top-level blocks, joined back they are the text again. A block ends at a blank line followed by an
   * unindented line, except inside a fence or display math, and a list continues across blank lines while its items do.
   * Joining more than needed only costs time; a split happens only where CommonMark cannot join the two sides again.
   */
  function markdownBlocks(text) {
    const blocks = [];
    let start = 0;
    let offset = 0;
    let fence;
    let math = "";
    let list = false;
    let blank = false;
    let content = false;
    for (const line of text.split("\n")) {
      const lineStart = offset;
      offset += line.length + 1;
      if (fence) {
        if (fenceCloses(line, fence)) fence = undefined;
        continue;
      }
      if (math) {
        if (line.trimEnd().endsWith(math)) math = "";
        continue;
      }
      if (!line.trim()) { blank = true; continue; }
      const item = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(line);
      // A line still being typed ("2" before "2. two") decides nothing yet: it stays with the block before it.
      const typing = offset > text.length;
      if (blank && content && !typing && !/^[ \t]/.test(line) && !(list && item)) {
        blocks.push(text.slice(start, lineStart));
        start = lineStart;
        list = false;
      }
      blank = false;
      content = true;
      if (item) list = true;
      fence = openFence(line, list);
      if (!fence) math = openMath(line);
    }
    blocks.push(text.slice(start));
    return blocks;
  }

  // Design B (Remend-style): the growing last block closes what it has opened, so a half-typed `**bold`, `code`,
  // [link](… or fence shows formatted instead of as raw symbols. Display only: the answer text, its copy and the
  // completed render never contain these additions. Nothing inside a fence is changed.
  function closeIncompleteMarkdown(block) {
    const lines = block.split("\n");
    let fence;
    let math;
    let list = false;
    lines.forEach(function (line, index) {
      if (fence) { if (fenceCloses(line, fence)) fence = undefined; return; }
      if (math) { if (line.trimEnd().endsWith(math.close)) math = undefined; return; }
      if (/^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(line)) list = true;
      fence = openFence(line, list);
      const close = fence ? "" : openMath(line);
      if (close) math = { close, line: index };
    });
    if (fence) {
      return { text: block.replace(/\n?$/, "\n") + " ".repeat(fence.indent) + fence.marker, partialLine: !block.endsWith("\n") };
    }
    if (math) {
      const opened = lines.slice(math.line).join("\n").trim().slice(2);
      return { text: opened.trim() ? block.replace(/\n?$/, "\n") + math.close : lines.slice(0, math.line).join("\n") };
    }
    // A fence or emphasis marker that is still being typed at the start of the last line.
    let text = block.replace(/(^|\n) {0,3}(?:`{1,2}|~{1,2}|\$)$/, "$1");
    let segmentStart = 0;
    const blockStart = /(?:^|\n)(?:[ \t]*\n|[ \t]*(?:[-+*]|\d{1,9}[.)]|#{1,6}|>)[ \t]+)/g;
    for (let match; (match = blockStart.exec(text));) {
      segmentStart = match.index + match[0].length;
    }
    const head = text.slice(0, segmentStart);
    let segment = text.slice(segmentStart);
    const space = character => !character || /\s/.test(character);
    const word = character => Boolean(character) && /[\p{L}\p{N}]/u.test(character);
    // Next to Korean, Chinese or Japanese text a marker may open (markdownCjkEmphasis).
    const cjk = character => Boolean(character) && /[\u1100-\u11FF\u2E80-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFF00-\uFFEF]/.test(character);
    const scan = function (value) {
      const openers = [];
      let code = 0;
      let codeStart = -1;
      for (let index = 0; index < value.length;) {
        const character = value[index];
        if (character === "`") {
          let run = 1;
          while (value[index + run] === "`") run++;
          if (!code) { code = run; codeStart = index; } else if (run === code) code = 0;
          index += run;
          continue;
        }
        if (code) { index++; continue; }
        if (character === "\\") { index += 2; continue; }
        if (character === "*" || character === "_" || character === "~") {
          let run = 1;
          while (value[index + run] === character) run++;
          const before = value[index - 1];
          const after = value[index + run];
          const marker = character.repeat(run);
          const top = openers.at(-1);
          // A marker at the very end may still be an opener being typed; it is hidden below if nothing follows it.
          const end = index + run === value.length;
          if (top?.marker === marker && !space(before)) openers.pop();
          else if (end && (space(before) || /[^\p{L}\p{N}]/u.test(before)) && run <= 3 && (character !== "~" || run === 2)) openers.push({ marker, index });
          // Only a clear opener counts: a marker between two words ("2*3", snake_case) stays text.
          else if (!space(after) && (space(before) || /[^\p{L}\p{N}]/u.test(before) || (character === "*" && cjk(before))) && (character !== "~" || run === 2) && run <= 3 &&
            !(character === "_" && word(before))) openers.push({ marker, index });
          index += run;
          continue;
        }
        index++;
      }
      return { openers, code, codeStart };
    };
    const code = scan(segment);
    if (code.code) {
      segment = segment.slice(code.codeStart + code.code).trim()
        ? segment.trimEnd() + "`".repeat(code.code)
        : segment.slice(0, code.codeStart);
    } else {
      // An unfinished link or image shows its text only until its target is complete.
      segment = segment.replace(/(!?)\[([^[\]\n`]*)\](?:\([^)\s]*)?$|(!?)\[([^[\]\n`]*)$/, function (match, image, label, image2, label2) {
        if (match.endsWith("]")) return match;
        return image || image2 ? "" : label ?? label2;
      });
    }
    // Emphasis opened around a code span closes after it.
    const open = scan(segment).openers;
    const empty = open.findIndex(opener => !segment.slice(opener.index + opener.marker.length).trim());
    if (empty >= 0) segment = segment.slice(0, open[empty].index);
    const closing = open.slice(0, empty >= 0 ? empty : open.length).reverse().map(opener => opener.marker).join("");
    if (closing) segment = segment.trimEnd() + closing;
    return { text: head + segment };
  }

  // Design C: a growing code block keeps one element across frames. Its frame (language and copy action) shows at once;
  // completed lines are coloured in order and stay coloured, the line still being typed stays plain text.
  function connectLiveCode(state, items, partialLine) {
    const previous = state.lives;
    const next = [];
    const blocks = items.filter(item => item.fresh && item.node.nodeType === Node.ELEMENT_NODE && item.node.matches(".code-block"));
    blocks.forEach(function (item, index) {
      const freshCode = item.node.querySelector("pre > code");
      if (!freshCode) return;
      const text = freshCode.textContent;
      const language = freshCode.className;
      let live = previous.shift();
      while (live && !(live.language === language && text.startsWith(live.colored))) live = previous.shift();
      if (!live) {
        live = { wrapper: item.node, code: freshCode, language, colored: "", lines: 0, state: undefined, text, target: 0 };
        freshCode.dataset.highlighted = "true";
        freshCode.dataset.streamCode = "true";
        freshCode.replaceChildren(live.tail = document.createTextNode(text));
      } else item.live = live.wrapper;
      const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
      const growing = item.last && index === blocks.length - 1 && partialLine;
      live.text = text;
      live.all = lines;
      live.target = growing ? lines.length - 1 : lines.length;
      live.tail.data = text.slice(live.colored.length);
      colourLiveCode(live);
      if (item.last) next.push(live);
    });
    state.lives = next;
  }
  function colourLiveCode(live) {
    if (live.pending || live.disabled || live.lines >= live.target || !host.highlightCodeLines || !host.appendHighlightedTokens) return;
    const lines = live.all.slice(live.lines, live.target);
    const language = live.language.split(/\s+/).find(name => name.startsWith("language-"))?.slice(9) || "";
    live.pending = host.highlightCodeLines(lines.join("\n"), language, live.state).then(function (result) {
      live.pending = undefined;
      // The completed answer replaces this element with a whole-block highlight; nothing to add after that.
      if (!result || live.code.dataset.streamCode !== "true" || live.tail.parentNode !== live.code || result.tokens.length !== lines.length) { live.disabled = true; return; }
      const fragment = document.createDocumentFragment();
      for (const tokens of result.tokens) {
        host.appendHighlightedTokens(fragment, tokens);
        fragment.append(document.createTextNode("\n"));
      }
      live.code.insertBefore(fragment, live.tail);
      live.colored += lines.map(line => line + "\n").join("");
      live.lines += lines.length;
      live.state = result.state;
      live.tail.data = live.text.slice(live.colored.length);
      colourLiveCode(live);
    }, function () { live.pending = undefined; live.disabled = true; });
  }
  return { markdownBlocks, closeIncompleteMarkdown, connectLiveCode };
};
