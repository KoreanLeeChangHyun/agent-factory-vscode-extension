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
const { markdownBlocks, blockTokens, closeIncompleteMarkdown } = context.globalThis.AgentFactoryChat.markdownStream({});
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

test("a table header row without its delimiter shows as a table frame, never as raw pipes", () => {
  const cases = [
    ["| Name | Va", "| Name | Va\n|---|---|"],
    ["| Name | Value |\n", "| Name | Value |\n|---|---|"],
    ["| Name | Value |\n|--", "| Name | Value |\n|---|---|"],
    ["| Name | Value |\n---", "| Name | Value |\n|---|---|"],
    ["| **Na", "| **Na**\n|---|"],
    ["| A \\| B | C", "| A \\| B | C\n|---|---|"],
    ["Intro\n|", "Intro"],
    ["a | b", "a | b"],
    ["| Name | Value |\n|---|---|\n| a", "| Name | Value |\n|---|---|\n| a"]
  ];
  for (const [input, expected] of cases) {
    const shown = closeIncompleteMarkdown(input).text;
    assert.equal(shown, expected, input);
    if (input.startsWith("|") && shown) assert.match(markdown.render(shown), /^<table>/, input);
  }
});

test("unfinished inline math closes when it reads as TeX; prices and shell variables stay text", () => {
  const cases = [
    ["see $x", "see $x$"],
    ["see $x^2 + y", "see $x^2 + y$"],
    ["**bold $\\alpha", "**bold $\\alpha$**"],
    ["a $$\\frac{1}{2", "a $$\\frac{1}{2$$"],
    ["see $x$ then $y", "see $x$ then $y$"],
    ["the $", "the "],
    ["set $HOME to", "set $HOME to"],
    ["set $my_var to", "set $my_var to"],
    ["read $my_var/path", "read $my_var/path"],
    ["see $x_1 + y", "see $x_1 + y$"],
    ["costs $5 and", "costs $5 and"],
    ["a $ sign", "a $ sign"],
    ["run `$x` now", "run `$x` now"]
  ];
  for (const [input, expected] of cases) assert.equal(closeIncompleteMarkdown(input).text, expected, input);
});

test("block-wise tokens of every prefix equal one whole parse for the report and identifier recognizers", () => {
  const report = "Intro line.\n\nTitle: Report\n\n## Summary\n\n- done\n\n## Results\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n## Evidence\n\n```\ncode\n\nmore\n```\n\n## Follow-up\n\n실행 식별자:\n\n- Work Agent: `work-1`\n\n[ref]: https://example.test\n";
  const shape = tokens => Array.from(tokens, token => [token.type, token.level, token.map?.join(","), token.type === "inline" ? token.content : ""].join("|"));
  for (const text of [...documents, report]) {
    const cache = {};
    for (let length = 0; length <= text.length; length += 3) {
      const prefix = text.slice(0, length);
      const environment = {};
      const expected = {};
      assert.deepEqual(shape(blockTokens(markdown, cache, prefix, environment)), shape(markdown.parse(prefix, expected)), JSON.stringify(prefix));
      assert.deepEqual(Object.keys(environment.references || {}), Object.keys(expected.references || {}), "link definitions");
    }
  }
  let parsed = 0;
  const counted = { parse(source, environment) { parsed += source.length; return markdown.parse(source, environment); } };
  const cache = {};
  blockTokens(counted, cache, report.slice(0, 200), {});
  parsed = 0;
  blockTokens(counted, cache, report.slice(0, 210), {});
  assert.ok(parsed < 60, "a later update tokenizes only the growing block: " + parsed);
});
