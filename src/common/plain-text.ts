/** Strip simple inline Markdown links without retrying at every unmatched bracket. */
export function stripMarkdownLinks(text: string, images = false): string {
  const parts: string[] = [];
  let cursor = 0, kept = 0;
  while (cursor < text.length) {
    const open = text.indexOf("[", cursor);
    if (open < 0) break;
    const close = text.indexOf("]", open + 1);
    if (close < 0) break;
    cursor = close + 1;
    if ((!images && close === open + 1) || text[cursor] !== "(") continue;
    const end = text.indexOf(")", cursor + 1);
    if (end < 0) break;
    const start = images && open > kept && text[open - 1] === "!" ? open - 1 : open;
    parts.push(text.slice(kept, start), text.slice(open + 1, close));
    kept = cursor = end + 1;
  }
  parts.push(text.slice(kept));
  return parts.join("");
}
