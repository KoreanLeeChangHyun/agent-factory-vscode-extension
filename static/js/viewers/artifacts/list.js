// The project artifact list (design-main-chat 33.9): every artifact record and docs/artifact file, newest first, with a
// search box and type and domain filters. The chat's artifact panel and the owner window's document library both show it;
// the caller answers `request(args)` with `artifact.py list` and opens the chosen row.
(function (root) {
  "use strict";
  const TYPES = ["html", "markdown", "svg", "image", "diagram", "data", "code", "text", "file"];
  const DOMAINS = ["output", "media", "diagram", "data", "model", "software", "interactive", "evidence", "release", "other"];
  const PAGE = 200;
  const MARKS = { html: "</>", markdown: "MD", svg: "SVG", image: "IMG", diagram: "DG", data: "TB", code: "{ }", text: "TXT", file: "F" };

  /** Short local time; the date too when it is not today. Full date and time are the tip. */
  function timeNode(value, locale) {
    const node = document.createElement("time");
    const date = new Date(value || "");
    if (Number.isNaN(date.getTime())) return node;
    node.dateTime = date.toISOString();
    const today = new Date().toDateString() === date.toDateString();
    node.textContent = today ? date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
      : date.toLocaleDateString(locale, { month: "2-digit", day: "2-digit" });
    node.title = date.toLocaleString(locale);
    return node;
  }

  /** Who made an artifact: owner, helper or user, with the provider and the agent that wrote it. */
  function sourceLabel(source, t) {
    if (!source || !source.kind) return t("artifact.author.file");
    const who = t("artifact.author." + source.kind);
    return source.provider ? who + " · " + source.provider : who;
  }

  function create(options) {
    const { container, t, components, request, onOpen } = options;
    const locale = options.locale || undefined;
    let items = [], total = 0, shown = PAGE, selected = options.selected || "", sequence = 0;
    const filters = { query: "", kind: "", domain: "" };
    container.classList.add("artifact-list");
    const toolbar = document.createElement("div");
    toolbar.className = "artifact-list-toolbar";
    const search = document.createElement("input");
    search.type = "search";
    search.className = "artifact-list-search";
    search.placeholder = t("artifact.list.search");
    search.setAttribute("aria-label", t("artifact.list.search"));
    const select = (label, values, labelOf) => {
      const node = document.createElement("select");
      node.setAttribute("aria-label", label);
      node.title = label;
      node.append(new Option(label, ""));
      for (const value of values) node.append(new Option(labelOf(value), value));
      return node;
    };
    const kind = select(t("artifact.list.type"), TYPES, value => t("artifact.type." + value));
    const domain = select(t("artifact.list.domain"), DOMAINS, value => value);
    const count = document.createElement("span");
    count.className = "artifact-list-count";
    toolbar.append(search, kind, domain, count);
    if (components.helpTip) toolbar.append(components.helpTip(t("artifact.list.help")));
    const rows = document.createElement("div");
    rows.className = "artifact-list-rows";
    rows.setAttribute("role", "listbox");
    rows.setAttribute("aria-label", t("artifact.list"));
    container.replaceChildren(toolbar, rows);

    function render() {
      const fragment = document.createDocumentFragment();
      count.textContent = t("artifact.list.count", total);
      if (!items.length) {
        const filtered = filters.query || filters.kind || filters.domain;
        fragment.append(components.emptyState(t(filtered ? "artifact.list.none" : "artifact.list.empty")));
      }
      for (const item of items.slice(0, shown)) {
        const mark = document.createElement("span");
        mark.className = "artifact-type-mark";
        mark.textContent = MARKS[item.type] || "F";
        mark.title = t("artifact.type." + (TYPES.includes(item.type) ? item.type : "file"));
        const versions = item.versionCount > 1 ? " · v" + item.latest.version : "";
        const row = components.listRow({ key: item.id, mark, title: item.title, selected: item.id === selected,
          note: item.domain + versions + " · " + (item.source?.kind ? t("artifact.author." + item.source.kind) : t("artifact.author.file"))
            + (item.openComments ? " · " + t("artifact.comments", item.openComments) : ""),
          metaNode: timeNode(item.updatedAt, locale),
          tip: [item.title, item.latest.path, sourceLabel(item.source, t), item.source?.agentId].filter(Boolean).join("\n") });
        row.addEventListener("click", () => { selected = item.id; render(); onOpen(item); });
        fragment.append(row);
      }
      if (items.length > shown) {
        const more = components.button({ label: t("artifact.list.more", items.length - shown), variant: "secondary", size: "small", className: "artifact-list-more" });
        more.addEventListener("click", () => { shown += PAGE; render(); });
        fragment.append(more);
      }
      rows.replaceChildren(fragment);
    }

    async function refresh() {
      const mine = ++sequence;
      const args = { ...(filters.query ? { query: filters.query } : {}), ...(filters.kind ? { kind: filters.kind } : {}), ...(filters.domain ? { domain: filters.domain } : {}) };
      try {
        const data = await request(args);
        if (mine !== sequence) return;
        items = Array.isArray(data?.artifacts) ? data.artifacts : [];
        total = Number(data?.total) || items.length;
      } catch (error) {
        if (mine !== sequence) return;
        items = []; total = 0;
        rows.replaceChildren(components.emptyState(String(error?.message || error)));
        return;
      }
      shown = PAGE;
      render();
    }

    let typing;
    search.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => { filters.query = search.value.trim(); void refresh(); }, 200); });
    kind.addEventListener("change", () => { filters.kind = kind.value; void refresh(); });
    domain.addEventListener("change", () => { filters.domain = domain.value; void refresh(); });
    rows.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      const all = [...rows.querySelectorAll(".af-list-row")], index = all.indexOf(document.activeElement);
      const next = all[Math.max(0, Math.min(all.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))];
      if (next) { event.preventDefault(); next.focus(); }
    });
    return { refresh, select(id) { selected = id || ""; render(); }, focus() { search.focus(); } };
  }

  root.AgentFactoryArtifactList = { create, timeNode, sourceLabel, TYPES, DOMAINS };
})(globalThis);
