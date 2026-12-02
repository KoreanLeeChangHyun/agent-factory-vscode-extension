import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// Bold that ends in punctuation and is followed by a Korean particle renders as bold; English rules are unchanged.
const script = readFileSync(new URL("../../static/js/chat/timeline/markdown.js", import.meta.url), "utf8");
const body = script.slice(script.indexOf("  function markdownCjkEmphasis("), script.indexOf("  function markdownSafeMarkup("));
const plugin = new Function(body + "; return markdownCjkEmphasis;")();
const markdownit = createRequire(import.meta.url)("markdown-it");

test("emphasis next to Korean text closes after punctuation", () => {
  const md = markdownit().use(plugin);
  assert.equal(md.renderInline("많아 **모바일 앱(1번)**을 권해"), "많아 <strong>모바일 앱(1번)</strong>을 권해");
  assert.equal(md.renderInline("**(가)**는 좋음"), "<strong>(가)</strong>는 좋음");
  assert.equal(md.renderInline("이것은*(강조)*이다"), "이것은<em>(강조)</em>이다");
  assert.equal(md.renderInline("**bold** text"), "<strong>bold</strong> text");
  assert.equal(md.renderInline("a ** b ** c"), "a ** b ** c");
  assert.equal(md.renderInline("snake **x(y)**z"), "snake **x(y)**z");
});
