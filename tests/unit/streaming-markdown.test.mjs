import assert from "node:assert/strict";
import vm from "node:vm";
import test from "node:test";
import { readFileSync } from "node:fs";
import MarkdownIt from "markdown-it";

// Streaming answers parse only their growing last block (markdown.js, design A) and close unfinished constructs for
// display (design B). The splitter and the closing helper are markdown-stream.js.
const script = readFileSync(new URL("../../static/js/chat/timeline/markdown-stream.js", import.meta.url), "utf8");
const context = { globalThis: {} };
vm.runInNewContext(script, context);
const { markdownBlocks, closeIncompleteMarkdown } = context.globalThis.AgentFactoryChat.markdownStream({});
const markdown = new MarkdownIt({ html: false, linkify: true, typographer: false });

const documents = [
  "# Title\n\nFirst paragraph with **bold**.\n\nSecond paragraph\ncontinues here.\n",
  "- a\n- b\n\n- loose c\n  continued\n\nAfter the list.\n\n1. one\n\n2. two\n",
  "Intro:\n- a\n- b\n\n- c\n\nDone.",
  "```js\nconst a = 1;\n\n\nconst b = 2;\n```\n\nText after.\n\n~~~\n```\n\nstill code\n~~~\n",
  "$$\nx = 1\n\ny = 2\n$$\n\nAfter math.\n\n\\[\na\n\n\\]\n",
  "    indented code\n\n    more code\n\nParagraph.\n",
  "> quote one\n\n> quote two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nEnd",
  "- item\n\n  ```py\n  x = 1\n\n  y = 2\n  ```\n\nNext\n",
  "Para\n\n\n\nAnother\n\n---\n\n## Heading\n\ntext"
];

test("blocks join back to the text and keep fences, math, lists and indented code whole", () => {
  for (const text of documents) assert.equal(markdownBlocks(text).join(""), text);
  assert.deepEqual(Array.from(markdownBlocks("a\n\nb\n")), ["a\n\n", "b\n"]);
  assert.deepEqual(Array.from(markdownBlocks("1. one\n\n2")), ["1. one\n\n2"], "a line still being typed decides no boundary");
  assert.equal(markdownBlocks(documents[3]).length, 3, "blank lines inside fences do not split");
  assert.equal(markdownBlocks(documents[4]).length, 3, "blank lines inside display math do not split");
  assert.equal(markdownBlocks(documents[1])[0], "- a\n- b\n\n- loose c\n  continued\n\n", "a loose list stays one block");
  assert.equal(markdownBlocks(documents[2] + "\n")[0], "Intro:\n- a\n- b\n\n- c\n\n", "a list after a paragraph stays one block");
  assert.equal(markdownBlocks(documents[5]).length, 2, "indented code continues across a blank line");
  assert.equal(markdownBlocks(documents[7]).length, 2, "a fence inside a list item keeps its blank lines");
});

test("finished blocks of every prefix are the final blocks, so a cached block never changes", () => {
  for (const text of documents) {
    const final = markdownBlocks(text);
    for (let length = 0; length <= text.length; length++) {
      const blocks = markdownBlocks(text.slice(0, length));
      blocks.slice(0, -1).forEach((block, index) => assert.equal(block, final[index], JSON.stringify(text.slice(0, length))));
    }
  }
});

test("rendering block by block equals one full render", () => {
  for (const text of documents) {
    assert.equal(markdownBlocks(text).map(block => markdown.render(block)).join(""), markdown.render(text), text);
  }
});

test("unfinished constructs close for display only", () => {
  const cases = [
    ["Start **bold te", "Start **bold te**"],
    ["an *itali", "an *itali*"],
    ["an _itali", "an _itali_"],
    ["a ~~struck", "a ~~struck~~"],
    ["run `npm te", "run `npm te`"],
    ["A **bold with `co", "A **bold with `co`**"],
    ["see [the guide](https://exa", "see the guide"],
    ["see [the gui", "see the gui"],
    ["![alt](ima", ""],
    ["closed [label] stays", "closed [label] stays"],
    ["**", ""],
    ["text **", "text "],
    ["2*3 and snake_case", "2*3 and snake_case"],
    ["`a[b` text [c", "`a[b` text c"],
    ["- item **one\n- item tw", "- item **one\n- item tw"],
    ["이것은**굵게", "이것은**굵게**"],
    ["para\n``", "para\n"],
    ["para\n$", "para\n"]
  ];
  for (const [input, expected] of cases) assert.equal(closeIncompleteMarkdown(input).text, expected, input);
  assert.deepEqual({ ...closeIncompleteMarkdown("```python\nprint(1)\npri") }, { text: "```python\nprint(1)\npri\n```", partialLine: true });
  assert.deepEqual({ ...closeIncompleteMarkdown("```python\nprint(1)\n") }, { text: "```python\nprint(1)\n```", partialLine: false });
  assert.equal(closeIncompleteMarkdown("```md\n**not closed").text, "```md\n**not closed\n```", "nothing inside a fence changes");
  assert.equal(closeIncompleteMarkdown("$$\nx^2").text, "$$\nx^2\n$$");
  assert.equal(closeIncompleteMarkdown("Before\n$$").text, "Before", "an empty display-math opener is hidden");
  for (const text of documents) assert.equal(closeIncompleteMarkdown(text).text, text, "a finished block is unchanged");
});
