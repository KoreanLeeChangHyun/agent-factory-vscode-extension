globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Session mentions in a conductor chat (Human 2026-11-10, message 416c3716: "지휘자 전체에서 @ 로 담당자 타켓 할 수 있게
// 마치 멘션 넣듯이"): typing "@" at the start of a word lists the chat's numbered sessions; choosing one replaces only that
// "@query" with "@A03 ". A message from any tab that mentions exactly one session goes to that session without the
// router (Human 2026-11-10, message 11765da7: "@2" must mean A02); the text itself stays as written.
// As in a chat app (Human 2026-11-10, message 18de6733): several mentioned sessions each receive the message and answer in
// the owners' room, "@전체" mentions every open session the same way (Human 2026-11-16: "공지는 필요 없고 전체 멘션이
// 필요한거라"), and mentions show in their own colour like keywords.
globalThis.AgentFactoryChat.sessionMentions = function (host) {
  "use strict";

  const { t, prompt, menu, sessions, isComposing, onDraftChanged } = host;
  let open = false, query = "", trigger = null, active = 0;
  const TRIGGER = /(^|\s)@([^\s@]*)$/u;
  const MENTION = /(?:^|\s)@([Aa]?\d{1,3})(?![0-9A-Za-z])/gu;
  const EVERYONE_WORD = "전체";
  const EVERYONE = /(?:^|\s)@(?:전체|all|everyone)(?![0-9a-z])/iu;
  // Mention tokens shown in colour: "@A01", "@1" and "@전체".
  const TOKEN = /(^|\s)(@(?:a?\d{1,3}|전체|all|everyone))(?![0-9a-z])/giu;
  const ALL = { agentId: "", number: EVERYONE_WORD, everyone: true };

  const normal = value => "A" + String(Number(String(value).replace(/^[Aa]/, ""))).padStart(2, "0");
  const numbered = () => (sessions() || []).filter(session => session.number);
  /** "@전체" first when it matches, then the sessions. */
  function matches() {
    const wanted = query.toLocaleLowerCase();
    const everyone = !wanted || EVERYONE_WORD.startsWith(wanted) || "all".startsWith(wanted) || "everyone".startsWith(wanted);
    return [...(everyone ? [ALL] : []), ...sessionMatches()];
  }
  /** "@2" lists A02 first, then other numbers starting with 2 (A20…); words search the number, role and ID. */
  function sessionMatches() {
    const wanted = query.toLocaleLowerCase(), digits = /^[a]?(\d{1,3})$/.exec(wanted)?.[1];
    if (digits !== undefined) {
      const typed = String(Number(digits)), exact = digits === "0" ? undefined : normal(digits);
      return numbered().filter(session => session.number === exact || (Number(digits) > 0 && String(Number(session.number.slice(1))).startsWith(typed)))
        .sort((a, b) => Number(b.number === exact) - Number(a.number === exact) || a.number.localeCompare(b.number));
    }
    return numbered().filter(session => [session.number, session.role || "", session.agentId].some(text => text.toLocaleLowerCase().includes(wanted)));
  }
  function el(tag, text, cls) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
  function close() {
    if (!open) return;
    open = false; trigger = null; active = 0;
    menu.hidden = true; menu.replaceChildren();
    prompt.removeAttribute("aria-activedescendant");
    prompt.setAttribute("aria-expanded", "false");
  }
  function detect() {
    if (prompt.selectionStart !== prompt.selectionEnd || !numbered().length) return close();
    const before = prompt.value.slice(0, prompt.selectionStart);
    const found = TRIGGER.exec(before);
    if (!found) return close();
    trigger = { start: before.length - found[2].length - 1, end: prompt.selectionStart };
    if (query !== found[2]) active = 0;
    query = found[2]; open = true;
    render();
  }
  function insert(session) {
    const span = trigger;
    if (!span || prompt.value.slice(span.start, span.end) !== "@" + query) { close(); return; }
    prompt.focus();
    prompt.setSelectionRange(span.start, span.end);
    const text = "@" + session.number + " ";
    if (!document.execCommand("insertText", false, text)) {
      prompt.setRangeText(text, span.start, span.end, "end");
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
    }
    close();
    onDraftChanged();
  }
  function render() {
    const list = matches();
    menu.replaceChildren();
    menu.hidden = false;
    prompt.setAttribute("aria-expanded", "true");
    const heading = el("div", undefined, "prompt-shortcut-heading");
    heading.append(el("strong", t("sessionMentions.title")));
    const listbox = el("ul", undefined, "prompt-shortcut-list");
    listbox.id = "session-mention-list";
    listbox.setAttribute("role", "listbox");
    listbox.setAttribute("aria-label", t("sessionMentions.title"));
    prompt.setAttribute("aria-controls", listbox.id);
    if (!list.length) listbox.append(el("li", t("sessionMentions.noMatch", query), "prompt-shortcut-empty"));
    active = Math.min(active, Math.max(0, list.length - 1));
    list.forEach((session, index) => {
      const row = el("li", undefined, "prompt-shortcut-option session-mention-option");
      row.id = "session-mention-" + (session.everyone ? "everyone" : session.agentId);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(index === active));
      const choose = el("span", undefined, "prompt-shortcut-choose");
      const title = el("span", undefined, "prompt-shortcut-title");
      title.append(el("strong", "@" + session.number));
      if (session.role) title.append(el("span", session.role, "prompt-shortcut-source"));
      choose.append(title, el("span", session.everyone ? t("sessionMentions.everyone") : session.agentId, "prompt-shortcut-preview"));
      row.append(choose);
      row.addEventListener("mousedown", event => event.preventDefault());
      row.addEventListener("click", () => insert(session));
      listbox.append(row);
    });
    menu.append(heading, listbox);
    const selected = list[active];
    if (selected) prompt.setAttribute("aria-activedescendant", "session-mention-" + (selected.everyone ? "everyone" : selected.agentId));
    else prompt.removeAttribute("aria-activedescendant");
    menu.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }
  function keydown(event) {
    if (!open || isComposing(event)) return false;
    const list = matches();
    if (event.key === "Escape") { close(); return true; }
    if (!list.length) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { active = (active + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length; render(); return true; }
    if ((event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) || (event.key === "Tab" && !event.shiftKey)) { insert(list[active]); return true; }
    return false;
  }
  /** The sessions the text mentions with "@A03" or "@3", in the order written, each once. */
  function targets(text) {
    // A hidden owner (past the owner window's count) receives no copy; the host tells a shown owner it was named.
    const known = new Map(numbered().filter(session => session.visible !== false).map(session => [session.number, session]));
    const found = new Map();
    for (const match of String(text || "").matchAll(MENTION)) {
      const session = known.get(normal(match[1]));
      if (session && !found.has(session.agentId)) found.set(session.agentId, { agentId: session.agentId, number: session.number });
    }
    return [...found.values()];
  }
  /** The session the text mentions, when it names exactly one session of this chat. */
  function target(text) {
    const found = targets(text);
    return found.length === 1 ? found[0].agentId : undefined;
  }
  /** Whether the text mentions every session ("@전체"). */
  function everyone(text) { return numbered().length > 0 && EVERYONE.test(String(text || "")); }
  /** The text without its "@전체" mention: what is left to say to every session. */
  function withoutEveryone(text) { return String(text || "").replace(new RegExp(EVERYONE.source, "giu"), " ").replace(/[ \t]{2,}/g, " ").trim(); }
  /** Every open, shown session "@전체" reaches, in number order, each once; a closed or hidden session receives no message. */
  function everyoneTargets() {
    const found = new Map();
    for (const session of numbered().filter(item => !item.closed && item.visible !== false).sort((a, b) => Number(a.number.slice(1)) - Number(b.number.slice(1)))) {
      if (!found.has(session.agentId)) found.set(session.agentId, { agentId: session.agentId, number: session.number });
    }
    return [...found.values()];
  }
  /** Appends the text to the node with each mention token in its own span. */
  function appendHighlighted(node, text, known) {
    let last = 0;
    for (const match of text.matchAll(TOKEN)) {
      const start = match.index + match[1].length, token = match[2];
      if (known && !/^@(?:전체|all|everyone)$/iu.test(token) && !known.has(normal(token.slice(1)))) continue;
      if (start > last) node.append(document.createTextNode(text.slice(last, start)));
      node.append(el("span", token, "session-mention"));
      last = start + token.length;
    }
    if (last < text.length) node.append(document.createTextNode(text.slice(last)));
  }
  /** Colours the mentions in a sent message's own text (its first text node), as keywords. */
  function highlight(content) {
    const node = content?.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE || !TOKEN.test(node.textContent)) return;
    TOKEN.lastIndex = 0;
    const fragment = document.createDocumentFragment();
    appendHighlighted(fragment, node.textContent);
    node.replaceWith(fragment);
  }
  // The composer shows its mentions in colour too: a mirror under the transparent textarea text draws the same text.
  const mirror = el("div", undefined, "prompt-mention-mirror");
  mirror.setAttribute("aria-hidden", "true");
  prompt.before(mirror);
  const COPIED = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "tabSize"];
  function paint() {
    const text = prompt.value, known = new Set(numbered().map(session => session.number));
    TOKEN.lastIndex = 0;
    const active = known.size > 0 && TOKEN.test(text);
    TOKEN.lastIndex = 0;
    prompt.classList.toggle("has-mentions", active);
    mirror.hidden = !active;
    if (!active) { mirror.replaceChildren(); return; }
    const style = getComputedStyle(prompt);
    for (const key of COPIED) mirror.style[key] = style[key];
    mirror.style.top = prompt.offsetTop + "px"; mirror.style.left = prompt.offsetLeft + "px";
    mirror.style.width = prompt.clientWidth + "px"; mirror.style.height = prompt.clientHeight + "px";
    mirror.replaceChildren();
    appendHighlighted(mirror, text + "\n", known);
    mirror.scrollTop = prompt.scrollTop;
  }
  document.addEventListener("pointerdown", event => { if (open && event.target !== prompt && !menu.contains(event.target)) close(); });
  prompt.addEventListener("keydown", function (event) {
    if (keydown(event)) { event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation(); }
  }, true);
  prompt.addEventListener("input", function (event) { paint(); if (!event.isComposing) detect(); });
  prompt.addEventListener("scroll", () => { mirror.scrollTop = prompt.scrollTop; });
  // The mirror sits at the textarea's offset in the composer, which moves when attachments appear above it (Human 2026-11-18,
  // message 2e8335f1: an image pasted after "@A03" drew the text over the image). The composer grows or shrinks with them.
  const follow = new ResizeObserver(() => { if (!mirror.hidden) paint(); });
  follow.observe(prompt);
  const box = prompt.closest(".composer") || prompt.offsetParent;
  if (box && box !== prompt) follow.observe(box);
  // Sending, input history and restores set the draft without an input event; the mirror follows those too.
  const valueProperty = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  let paintQueued = false;
  Object.defineProperty(prompt, "value", { configurable: true, enumerable: true, get() { return valueProperty.get.call(this); },
    set(value) { valueProperty.set.call(this, value); if (!paintQueued) { paintQueued = true; queueMicrotask(() => { paintQueued = false; paint(); }); } } });
  prompt.addEventListener("compositionend", function () { setTimeout(detect, 0); });
  prompt.addEventListener("click", detect);
  prompt.addEventListener("blur", function () { setTimeout(function () { if (!menu.contains(document.activeElement)) close(); }, 0); });
  return { close, target, targets, everyone, everyoneTargets, withoutEveryone, highlight, paint, get open() { return open; } };
};
