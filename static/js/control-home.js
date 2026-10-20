// Project navigation. Search uses metadata; pinned and visited resources are persisted by the Host.
globalThis.AgentFactoryControlHome = function (host) {
  "use strict";
  const { container, vscode, t, projectRoot } = host;
  const project = document.getElementById("control-home-project"), status = document.getElementById("control-home-status");
  const query = document.getElementById("control-home-query"), refresh = document.getElementById("control-home-refresh");
  const matches = document.getElementById("control-home-search-results");
  let visible = false, loaded = false, invalidated = false, loading = true, error = "";
  let resources = [], pinned = [], recent = [];
  const key = resource => resource.kind === "document" ? JSON.stringify([resource.kind, resource.source, resource.path])
    : resource.kind === "note" ? JSON.stringify([resource.kind, resource.scope, resource.id]) : JSON.stringify([resource.kind, resource.path]);
  function setProject(root) {
    if (typeof root !== "string") return;
    project.textContent = root.split(/[\\/]/).filter(Boolean).at(-1) || root; project.title = root;
  }
  project.textContent = t("control.home.projectPending"); setProject(projectRoot);
  function request() { invalidated = false; loading = true; error = ""; render(); vscode.postMessage({ type: "control.home.request" }); }
  refresh.addEventListener("click", request);
  query.addEventListener("input", render);
  document.getElementById("control-home-add-folder").addEventListener("click", () => vscode.postMessage({ type: "control.home.folder" }));
  container.addEventListener("click", event => {
    const settings = event.target.closest("button[data-home-settings]");
    if (settings) { vscode.postMessage({ type: "control.home.settings", section: settings.dataset.homeSettings }); return; }
    const button = event.target.closest("button[data-home-key]");
    if (!button) return;
    error = ""; renderStatus();
    vscode.postMessage(button.dataset.homeAction === "pin"
      ? { type: "control.home.pin", key: button.dataset.homeKey, pinned: button.getAttribute("aria-pressed") !== "true" }
      : { type: "control.home.open", key: button.dataset.homeKey });
  });
  function renderList(section, items, emptyKey) {
    section.querySelector(".control-home-count").textContent = String(items.length);
    const list = section.querySelector(".control-home-list");
    const old = new Map([...list.querySelectorAll(".control-home-row")].map(row => [row.dataset.homeKey, row]));
    list.querySelector(".control-home-empty")?.remove();
    const pins = new Set(pinned.map(key));
    for (const [index, item] of items.entries()) {
      const id = key(item); let row = old.get(id);
      if (!row) {
        row = document.createElement("div"); row.className = "control-home-row"; row.dataset.homeKey = id;
        const open = document.createElement("button"); open.type = "button"; open.className = "control-home-resource"; open.dataset.homeAction = "open"; open.dataset.homeKey = id;
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"); icon.classList.add("control-home-kind"); icon.setAttribute("aria-hidden", "true"); icon.setAttribute("viewBox", "0 0 16 16");
        const glyph = document.createElementNS("http://www.w3.org/2000/svg", "path"); icon.append(glyph);
        const main = document.createElement("span"); main.className = "control-home-row-main";
        for (const name of ["title", "meta"]) { const node = document.createElement("span"); node.className = "control-home-row-" + name; main.append(node); }
        open.append(icon, main);
        const pin = document.createElement("button"); pin.type = "button"; pin.className = "maestro-icon-button control-home-pin"; pin.dataset.homeAction = "pin"; pin.dataset.homeKey = id;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 16 16"); svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", "m8 1.5 2 4 4.5.7-3.2 3.1.7 4.5L8 11.7 4 13.8l.7-4.5-3.2-3.1 4.5-.7z"); svg.append(path); pin.append(svg);
        row.append(open, pin);
      }
      row.querySelector(".control-home-row-title").textContent = item.title;
      row.querySelector(".control-home-row-meta").textContent = item.detail;
      row.querySelector(".control-home-kind path").setAttribute("d", item.kind === "folder" ? "M1.5 4h5l1.5 2h6.5v7h-13zM1.5 6h6.5" : item.kind === "note" ? "M4 1.5h6l3 3v10H4zM10 1.5v3h3M6 7h5M6 9.5h5M6 12h3" : "M3.5 1.75h6l3 3v9.5h-9zM9.5 1.75v3h3M5.75 8h4.5M5.75 10.75h3");
      const open = row.querySelector(".control-home-resource"); open.title = t("control.home." + item.kind) + " · " + item.detail;
      const pin = row.querySelector(".control-home-pin"), isPinned = pins.has(id);
      pin.setAttribute("aria-pressed", String(isPinned)); pin.title = t(isPinned ? "control.home.unpin" : "control.home.pin", item.title); pin.setAttribute("aria-label", pin.title);
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      old.delete(id);
    }
    for (const row of old.values()) { const focused = row.contains(document.activeElement); row.remove(); if (focused) query.focus({ preventScroll: true }); }
    if (!items.length) { const empty = document.createElement("p"); empty.className = "control-home-empty"; empty.textContent = loaded ? t(emptyKey) : t("control.home.loading"); list.append(empty); }
  }
  function renderStatus() {
    status.hidden = !error && !loading;
    status.setAttribute("role", error ? "alert" : "status");
    status.textContent = error || t("control.home.loading");
    container.setAttribute("aria-busy", String(loading));
  }
  function render() {
    if (!visible) return;
    const words = query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    matches.hidden = !words.length;
    if (words.length) renderList(matches, resources.filter(item => words.every(word => (item.title + " " + item.detail).toLocaleLowerCase().includes(word))), "control.home.matchesEmpty");
    renderList(document.getElementById("control-home-pinned"), pinned, "control.home.pinnedEmpty");
    renderList(document.getElementById("control-home-recent"), recent, "control.home.recentEmpty");
    renderStatus();
  }
  return {
    setVisible(value) { visible = value; container.hidden = !value; if (value && invalidated) request(); else render(); },
    receive(message) {
      if (message.type === "control.center.project") setProject(message.projectRoot);
      else if (message.type === "control.home.state") {
        loading = false; loaded = true; error = message.error ? t("control.home.error", message.error) : "";
        resources = message.resources || []; pinned = message.pinned || []; recent = message.recent || [];
      } else if (message.type === "control.home.changed" || message.type === "docs.changed") { invalidated = true; if (visible) request(); }
      else if (message.type === "host.notice" && message.level === "error") { error = message.text; loading = false; }
      else return;
      render();
    }
  };
};
