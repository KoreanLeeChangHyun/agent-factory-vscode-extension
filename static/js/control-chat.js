/* Chat screen: the conversations agents had with each other, read-only: the conductors' project room first, then each
   domain's room (its conductor and performers) and the session rooms of conductors without a domain. */
(function () {
  "use strict";
  globalThis.AgentFactoryControlChat = function ({ container, vscode, t, language, saved, persist }) {
    const node = (tag, text, className) => { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; };
    const PROFILES = { work: "agentChat.profile.work", workLight: "agentChat.profile.workLight", explore: "agentChat.profile.explore",
      scribe: "agentChat.profile.scribe", designer: "agentChat.profile.designer", verification: "agentChat.profile.verification" };
    // Message text renders like the work screen's documents: no raw HTML, links as plain text, images as their text.
    const md = globalThis.markdownit ? globalThis.markdownit({ html: false, linkify: false, breaks: true }) : undefined;
    if (md) {
      md.renderer.rules.link_open = (tokens, index) => '<span class="document-link" title="' + md.utils.escapeHtml(tokens[index].attrGet("href") || "") + '">';
      md.renderer.rules.link_close = () => "</span>";
      md.renderer.rules.image = (tokens, index) => md.utils.escapeHtml(tokens[index].content || tokens[index].attrGet("src") || "");
    }
    function textNode(text) {
      const body = node("div", "", "agent-chat-text");
      if (md) body.innerHTML = md.render(text || ""); else body.textContent = text || "";
      return body;
    }
    let rooms = [], listError = "", loaded = false, visible = false;
    let selected = typeof saved?.room === "string" ? saved.room : undefined;
    // Each room's last read, and the entry count it was read at, so a room is read again only when it grew.
    const contents = new Map(), readAt = new Map();
    let painted = "", paintedRoom;
    const layout = node("div", "", "agent-chat");
    const list = node("nav", "", "agent-chat-rooms"); list.setAttribute("aria-label", t("agentChat.rooms"));
    const thread = node("section", "", "agent-chat-thread"); thread.setAttribute("aria-live", "polite");
    layout.append(list, thread); container.replaceChildren(layout);

    const summary = room => rooms.find(item => item.room === room);
    function request(room) {
      const item = summary(room);
      readAt.set(room, item ? item.entries : 0);
      contents.set(room, { ...contents.get(room), loading: true });
      vscode.postMessage({ type: "team.room.request", room });
    }
    /** A room's name: the project room, a domain room by its domain, a session room by its lead's chat name. */
    function roomTitle(room) {
      const item = summary(room);
      if (item?.kind === "project") return t("agentChat.projectRoom");
      if (item?.kind === "domain") return item.name || room;
      return item?.label || room;
    }
    /** A participant's name: a conductor by its domain, a session room's lead by its chat name, the user and the runtime by their own names. */
    function name(id, room, profiles = {}) {
      if (!id) return "";
      if (id === "human") return t("agentChat.user");
      if (id === "runtime") return t("agentChat.runtime");
      const item = summary(room);
      if (id === room && item?.label) return item.label;
      if (profiles[id]?.role === "main") {
        if (item?.kind === "domain" && item.name) return item.name;
        const row = (contents.get(room)?.status || []).find(value => value.conductor === id);
        if (row) return row.name;
      }
      return id;
    }
    function sender(from, room, profiles) { return from?.agentId ? name(from.agentId, room, profiles) : name(from?.actor === "runtime" ? "runtime" : "human", room); }
    // Project room entries in fixed forms carry a label and the paths they concern.
    const FORMS = { claim: "agentChat.form.claim", release: "agentChat.form.release", change: "agentChat.form.change",
      conflict: "agentChat.form.conflict", signal: "agentChat.form.signal" };
    function profileLabel(profile) {
      if (!profile) return "";
      if (profile.workProfile) return PROFILES[profile.workProfile] ? t(PROFILES[profile.workProfile]) : profile.workProfile;
      if (profile.role === "main") return t("agentChat.profile.main");
      // A work run without a recorded profile may be an expert or a worker; it is named only as a performer.
      if (profile.role === "work") return t("agentChat.profile.performer");
      return PROFILES[profile.role] ? t(PROFILES[profile.role]) : profile.role || "";
    }
    const locale = language && language.startsWith("ko") ? "ko" : "en";
    function shortTime(value) {
      const date = new Date(value || "");
      if (Number.isNaN(date.getTime())) return "";
      const today = new Date().toDateString() === date.toDateString();
      return today ? date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
        : date.toLocaleDateString(locale, { month: "numeric", day: "numeric" }) + " " + date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    }
    const clock = value => { const date = new Date(value || ""); return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }); };
    const day = value => { const date = new Date(value || ""); return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric", weekday: "short" }); };

    function renderList() {
      // With one room or none there is nothing to choose: the conversation takes the full width.
      const single = rooms.length < 2;
      list.hidden = single; layout.dataset.single = String(single);
      if (!loaded) { list.replaceChildren(node("p", t("agentChat.loading"), "agent-chat-status")); return; }
      const items = node("ul", "", "agent-chat-room-list");
      for (const room of rooms) {
        const button = node("button", "", "agent-chat-room"); button.type = "button"; button.dataset.room = room.room;
        if (room.room === selected) button.setAttribute("aria-current", "true");
        button.title = room.room;
        const title = node("span", roomTitle(room.room), "agent-chat-room-name");
        const time = node("time", shortTime(room.lastAt), "agent-chat-room-time"); if (room.lastAt) time.dateTime = room.lastAt;
        // Runtime-worded forms preview by their name; posts and claims by their own text.
        const said = ["release", "conflict", "signal"].includes(room.lastKind) ? t(FORMS[room.lastKind]) : room.lastText;
        const preview = node("span", said ? `${room.lastFromName || name(room.lastFrom, room.room)}: ${said}` : "", "agent-chat-room-preview");
        const count = node("span", t("agentChat.messages", room.entries), "agent-chat-room-count");
        button.append(title, time, preview, count);
        button.addEventListener("click", () => select(room.room));
        const item = node("li"); item.append(button); items.append(item);
      }
      list.replaceChildren(items);
    }

    /** Initials and one of eight stable tones per speaker, so each one is recognised at a glance as in Slack. */
    function avatar(id, label) {
      const words = String(label || id || "?").replace(/-[0-9a-f]{6,}$/i, "").split(/[-_\s]+/).filter(Boolean);
      const initials = (words.length > 1 ? words.slice(0, 2).map(word => [...word][0]) : [...(words[0] || "?")].slice(0, words[0] && /^[\x00-\x7f]+$/.test(words[0]) ? 2 : 1)).join("").toUpperCase();
      let hash = 0; for (const char of String(id || label || "")) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
      const mark = node("span", initials, "agent-chat-avatar"); mark.setAttribute("aria-hidden", "true");
      mark.dataset.tone = String(hash % 8);
      return mark;
    }
    // Consecutive lines from one speaker to the same addressee within a few minutes read as one block.
    const GROUP_MS = 5 * 60 * 1000;
    const speaker = entry => entry.from?.agentId || entry.from?.actor || "human";
    const addressee = entry => entry.kind === "room-direct" ? entry.to || "" : "*";
    const continues = (previous, entry) => Boolean(previous) && !FORMS[entry.kind] && previous.kind === entry.kind && speaker(previous) === speaker(entry)
      && addressee(previous) === addressee(entry) && Date.parse(entry.createdAt) - Date.parse(previous.createdAt) < GROUP_MS;

    function messageNode(entry, room, profiles, continued) {
      const item = node("li", "", "agent-chat-message");
      item.dataset.kind = entry.kind;
      if (entry.from?.agentId && (entry.from.agentId === room || profiles[entry.from.agentId]?.role === "main" && summary(room)?.kind === "domain")) item.dataset.lead = "true";
      if (FORMS[entry.kind]) item.dataset.form = entry.kind;
      const main = node("div", "", "agent-chat-main");
      if (continued) {
        // A continued line keeps only its time, shown in the avatar column on hover.
        item.dataset.continued = "true";
        const at = node("time", clock(entry.createdAt), "agent-chat-gutter-time"); if (entry.createdAt) { at.dateTime = entry.createdAt; at.title = new Date(entry.createdAt).toLocaleString(locale); }
        main.append(textNode(entry.text)); item.append(at, main);
        return item;
      }
      const head = node("div", "", "agent-chat-head");
      const who = node("span", sender(entry.from, room, profiles), "agent-chat-sender");
      const profile = profiles[entry.from?.agentId] || (entry.from?.role ? { role: entry.from.role } : undefined);
      const details = [entry.from?.agentId !== who.textContent ? entry.from?.agentId : "", profile?.provider || entry.from?.provider, profile?.model].filter(Boolean);
      if (details.length) who.title = details.join(" · ");
      head.append(who);
      const label = profileLabel(profile); if (label) head.append(node("span", label, "agent-chat-profile"));
      if (FORMS[entry.kind]) head.append(node("span", t(FORMS[entry.kind]), "agent-chat-form"));
      else head.append(node("span", entry.kind === "room-direct" && entry.to ? "→ " + name(entry.to, room, profiles)
        : "→ " + t(summary(room)?.kind === "project" ? "agentChat.allConductors" : "agentChat.everyone"), "agent-chat-target"));
      const at = node("time", clock(entry.createdAt), "agent-chat-time"); if (entry.createdAt) { at.dateTime = entry.createdAt; at.title = new Date(entry.createdAt).toLocaleString(locale); }
      head.append(at);
      const body = textNode(displayText(entry, room));
      // Runtime notices are written for the agents; the screen shows a short summary and keeps the original on hover.
      if (entry.kind === "conflict" || entry.kind === "signal") body.title = entry.text;
      main.append(head, body);
      if (entry.paths?.length) {
        const paths = node("ul", "", "agent-chat-paths"); paths.setAttribute("aria-label", t("agentChat.paths"));
        for (const path of entry.paths) { const line = node("li"); line.append(node("code", path)); paths.append(line); }
        main.append(paths);
      }
      item.append(avatar(entry.from?.agentId || speaker(entry), who.textContent), main);
      return item;
    }

    /** A domain's name from the project room's board, else its id. */
    function domainLabel(room, domainId) {
      return (contents.get(room)?.status || []).find(row => row.domainId === domainId)?.name || summary(domainId)?.name || domainId || "";
    }
    /** What a message says on screen: the agents' own words, or a summary of a release, overlap or boundary signal. */
    function displayText(entry, room) {
      if (entry.kind === "release") return t("agentChat.text.release", entry.claimIds?.length || 1);
      if (entry.kind === "conflict") return t("agentChat.text.conflict", (entry.domains || []).map(id => domainLabel(room, id)).join(", "));
      if (entry.kind === "signal") return t("agentChat.text.signal", domainLabel(room, entry.domainId), (entry.sessions || []).length);
      return entry.text;
    }
    /** The project room's status board: per domain its conductor's state, working performers and claimed paths. */
    function board(rows) {
      const list = node("ul", "", "agent-chat-board"); list.setAttribute("aria-label", t("agentChat.board"));
      for (const row of rows) {
        const item = node("li", "", "agent-chat-board-row"); item.dataset.domain = row.domainId;
        const top = node("div", "", "agent-chat-board-top");
        const state = node("span", t(row.active ? "agentChat.board.working" : "agentChat.board.idle"), "agent-chat-board-state");
        state.dataset.active = String(row.active);
        top.append(node("strong", row.name, "agent-chat-board-name"), state,
          node("span", t("agentChat.board.performers", row.working.length, row.performers), "agent-chat-board-performers"));
        if (row.conductor) top.title = row.conductor;
        item.append(top);
        const claims = node("ul", "", "agent-chat-board-claims");
        if (!row.claims.length) claims.append(node("li", t("agentChat.board.noClaims"), "agent-chat-board-none"));
        for (const claim of row.claims) {
          const line = node("li"); line.title = claim.text;
          for (const path of claim.paths) line.append(node("code", path));
          claims.append(line);
        }
        item.append(claims); list.append(item);
      }
      return list;
    }

    function renderThread() {
      const room = selected && summary(selected) ? selected : undefined;
      if (loaded && !rooms.length && !listError) {
        const empty = node("div", "", "agent-chat-empty");
        empty.append(node("strong", t("agentChat.empty.title")), node("p", t("agentChat.empty.body")));
        thread.replaceChildren(empty); painted = "empty"; paintedRoom = undefined; return;
      }
      if (!room) {
        // A failed room list leaves no list to show its error in, so the conversation pane reports it.
        thread.replaceChildren(node("p", listError || (loaded ? t("agentChat.select") : t("agentChat.loading")), listError ? "agent-chat-status agent-chat-error" : "agent-chat-status"));
        painted = ""; paintedRoom = undefined; return;
      }
      const content = contents.get(room) || { loading: true };
      const entries = content.entries || [];
      const signature = JSON.stringify([room, roomTitle(room), content.error, content.loading && !content.entries, entries.length, entries[entries.length - 1]?.id, content.unreadable, content.status]);
      if (signature === painted) return;
      const previous = thread.querySelector(".agent-chat-messages");
      // Stay at the newest message when the reader was already there; keep the reader's place otherwise.
      const following = !previous || paintedRoom !== room || previous.scrollHeight - previous.scrollTop - previous.clientHeight < 40;
      const scrolled = previous ? previous.scrollTop : 0;
      painted = signature; paintedRoom = room;
      const header = node("header", "", "agent-chat-header");
      const title = node("h2", roomTitle(room), "agent-chat-title");
      if (summary(room)?.label || summary(room)?.kind === "domain") title.append(node("span", room, "agent-chat-room-id"));
      header.append(title);
      const profiles = content.profiles || {};
      if (content.status?.length) header.append(board(content.status));
      // Participants are the agents who speak or are addressed here, not every performer the conductor ever dispatched.
      const people = [...new Set(entries.flatMap(entry => [entry.from?.agentId, entry.kind === "room-direct" ? entry.to : undefined]).filter(Boolean))]
        .sort((a, b) => (a === room ? -1 : b === room ? 1 : a.localeCompare(b)));
      if (people.length && summary(room)?.kind !== "project") {
        const row = node("ul", "", "agent-chat-people"); row.setAttribute("aria-label", t("agentChat.members"));
        for (const id of people) {
          const person = node("li", "", "agent-chat-person");
          person.append(node("span", name(id, room, profiles), "agent-chat-person-name"));
          const label = profileLabel(profiles[id]); if (label) person.append(node("span", label, "agent-chat-profile"));
          person.title = [id, profiles[id]?.provider, profiles[id]?.model].filter(Boolean).join(" · ");
          row.append(person);
        }
        header.append(row);
      }
      const children = [header];
      if (content.unreadable) children.push(node("p", t("agentChat.unreadable", content.unreadable), "agent-chat-status agent-chat-unreadable"));
      if (content.error) children.push(node("p", content.error, "agent-chat-status agent-chat-error"));
      else if (content.loading && !content.entries) children.push(node("p", t("agentChat.loading"), "agent-chat-status"));
      else if (!entries.length) children.push(node("p", t("agentChat.roomEmpty"), "agent-chat-status"));
      else {
        const messages = node("ol", "", "agent-chat-messages"); messages.tabIndex = 0;
        messages.setAttribute("aria-label", t("agentChat.conversation", roomTitle(room)));
        let lastDay = "", previous;
        for (const entry of entries) {
          const label = day(entry.createdAt);
          if (label && label !== lastDay) {
            const separator = node("li", "", "agent-chat-day"); separator.setAttribute("role", "separator");
            separator.append(node("span", label)); messages.append(separator); lastDay = label; previous = undefined;
          }
          messages.append(messageNode(entry, room, profiles, continues(previous, entry)));
          previous = entry;
        }
        children.push(messages);
        thread.replaceChildren(...children);
        messages.scrollTop = following ? messages.scrollHeight : scrolled;
        return;
      }
      thread.replaceChildren(...children);
    }

    function select(room) {
      if (room === selected) return;
      selected = room; persist?.({ room });
      renderList();
      const item = summary(room);
      if (!contents.has(room) || readAt.get(room) !== item?.entries) request(room);
      renderThread();
    }

    function receive(message) {
      if (message.type === "team.rooms") {
        loaded = true; listError = message.error || "";
        rooms = Array.isArray(message.rooms) ? message.rooms : [];
        if (!selected || !summary(selected)) { selected = rooms[0]?.room; if (selected) persist?.({ room: selected }); }
        // The open room follows new entries as they are recorded.
        if (selected && visible && (!contents.has(selected) || readAt.get(selected) !== summary(selected).entries)) request(selected);
        renderList(); renderThread();
        return true;
      }
      if (message.type === "team.room.result") {
        contents.set(message.room, { loading: false, error: message.error, entries: Array.isArray(message.entries) ? message.entries : [],
          profiles: message.profiles && typeof message.profiles === "object" ? message.profiles : {},
          status: Array.isArray(message.status) ? message.status : undefined,
          unreadable: Number.isSafeInteger(message.unreadable) && message.unreadable > 0 ? message.unreadable : 0 });
        if (message.room === selected) renderThread();
        return true;
      }
      return false;
    }

    function setVisible(value) {
      visible = value === true;
      container.hidden = !visible;
      if (visible && selected && summary(selected) && (!contents.has(selected) || readAt.get(selected) !== summary(selected).entries)) request(selected);
    }

    renderList(); renderThread();
    return { receive, setVisible, state: () => ({ room: selected }) };
  };
})();
