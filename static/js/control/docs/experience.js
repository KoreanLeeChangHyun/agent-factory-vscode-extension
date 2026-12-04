(function () {
  "use strict";
  /** Project evidence is read through the plugin; source prose is never interpreted as UI commands. */
  globalThis.AgentFactoryControlExperience = function ({ list, view, vscode, t, nextId, sync: syncActions }) {
    let mode = "runs", query = "", pageOffset = 0, searchId, readId, selected;
    /** The sync details: the host shown, the error and write state from the docs tab, and the two-step confirmation. */
    let syncHost, syncError = "", syncView = {}, confirming = false, focusConfirm = false;
    const SYNC_RESOLVABLE = ["conflict", "recovery-required", "partial"];
    const uses = new Map();
    const node = (tag, text, className) => {
      const element = document.createElement(tag);
      if (text !== undefined) element.textContent = String(text);
      if (className) element.className = className;
      return element;
    };
    // The shared small button (static/css/base/components/button.css) for the sync action band, unit E10.
    const SMALL_BUTTON = "af-button af-button--small";
    const button = (label, click) => {
      const element = node("button", label, "maestro-button"); element.type = "button";
      element.addEventListener("click", click); return element;
    };
    const status = value => t("experience.status." + value) === "experience.status." + value ? String(value || "") : t("experience.status." + value);
    function request(action, input) {
      const requestId = nextId();
      vscode.postMessage({ type: "experience.request", requestId, action, input });
      return requestId;
    }
    function search(nextQuery = query, offset = 0) {
      query = nextQuery; pageOffset = offset;
      searchId = request(mode, mode === "sync-status" ? {} : { query, offset, limit: 30 });
      list.replaceChildren(globalThis.AgentFactoryLoading.indicator(t("docs.loading"), "docs-status"));
    }
    function open(source, offset = 0) {
      selected = source;
      readId = request("read", { source, offset, length: 8000 });
      view.replaceChildren(globalThis.AgentFactoryLoading.indicator(t("docs.reading"), "docs-status"));
    }
    function use(source, trigger) {
      trigger.disabled = true;
      const requestId = request("use", { source });
      uses.set(requestId, trigger);
    }
    function useButton(source) {
      const result = button(t("experience.use"), () => use(source, result));
      result.dataset.evidenceUse = "true"; return result;
    }
    function renderList(data) {
      list.replaceChildren();
      const summary = node("p", t("experience.count", data.totalCount), "docs-status");
      list.append(summary);
      for (const row of data.entries || []) {
        const item = button(row.title, () => open(row.source, row.start || 0));
        item.className = "docs-recent-entry experience-entry";
        item.append(node("span", [status(row.status), row.scope].filter(Boolean).join(" · "), "docs-entry-description"));
        item.append(node("span", mode === "lessons" && !query.trim()
          ? t("experience.lessonSummary", row.occurrences, row.publications, Object.values(row.outcomes || {}).reduce((a, b) => a + b, 0))
          : row.excerpt, "docs-entry-description"));
        list.append(item);
      }
      if (!data.entries?.length) list.append(node("p", t("docs.noMatch"), "docs-status"));
      const paging = node("div", undefined, "experience-paging");
      if (pageOffset > 0) paging.append(button(t("experience.previous"), () => search(query, Math.max(0, pageOffset - 30))));
      if (data.nextOffset !== null) paging.append(button(t("experience.next"), () => search(query, data.nextOffset)));
      list.append(paging);
      if (data.warnings?.length) {
        const details = node("details", undefined, "docs-metadata");
        details.append(node("summary", t("experience.unreadable", data.warnings.length)), node("pre", JSON.stringify(data.warnings, null, 2)));
        list.append(details);
      }
    }
    const SVG = "http://www.w3.org/2000/svg";
    /** Tool state icons: up to date ✓, update or review needed ⚠, failed or recovery needed ✕. */
    const SYNC_TONES = { current: "ok", outdated: "warn", conflict: "warn", partial: "warn" };
    const SYNC_TONE_PATHS = { ok: ["M3.5 8.5 6.5 11.5 12.5 4.5"], warn: ["M8 2.2 14.2 13H1.8L8 2.2Z", "M8 6.5v3", "M8 11.4v.1"], fail: ["M4 4l8 8", "M12 4l-8 8"] };
    /** The most urgent state first when the summary names tools that need attention. */
    const SYNC_ORDER = ["recovery-required", "error", "source-missing", "partial", "conflict", "outdated"];
    const syncTone = state => SYNC_TONES[state] || "fail";
    function syncIcon(state) {
      const icon = document.createElementNS(SVG, "svg"); icon.setAttribute("viewBox", "0 0 16 16");
      icon.setAttribute("aria-hidden", "true"); icon.setAttribute("focusable", "false"); icon.setAttribute("class", "sync-state-icon");
      for (const d of SYNC_TONE_PATHS[syncTone(state)]) { const path = document.createElementNS(SVG, "path"); path.setAttribute("d", d); icon.append(path); }
      return icon;
    }
    const stamp = time => {
      const date = new Date(time), two = value => String(value).padStart(2, "0");
      return two(date.getMonth() + 1) + "/" + two(date.getDate()) + " " + two(date.getHours()) + ":" + two(date.getMinutes());
    };
    /** One line: every tool up to date with the last sync time, or the tools that need attention by state. */
    function syncSummary(data) {
      const rows = data.hosts || [], parts = [t("sync.summary.skills")];
      if (!rows.length) parts.push(t("sync.header.noTargets"));
      else if (rows.every(row => row.state === "current")) {
        parts.push(rows.length === 1 ? rows[0].host + " " + t("sync.state.current") : t("sync.summary.allCurrent", rows.length));
        const newest = Math.max(0, ...rows.map(row => Date.parse(row.lastSyncedAt) || 0));
        if (newest > 0) parts.push(t("sync.summary.lastSynced", stamp(newest)));
      } else {
        const states = [...new Set(rows.map(row => row.state).filter(state => state !== "current"))]
          .sort((a, b) => (SYNC_ORDER.indexOf(a) + 1 || 99) - (SYNC_ORDER.indexOf(b) + 1 || 99));
        for (const state of states) parts.push(rows.filter(row => row.state === state).map(row => row.host).join(", ") + " " + t("sync.state." + state));
      }
      return parts.join(" · ");
    }
    /** A revision shows its first 8 characters; the full value is the tooltip. */
    function shortHash(value) {
      const full = String(value), code = node("code", full.replace(/^sha256:/, "").slice(0, 8), "experience-revision sync-hash");
      code.title = full; return code;
    }
    /** The tools as a single-select list: state icon, name and state; arrows, Home and End move the selection. */
    function renderSync(data) {
      const rows = data.hosts || [];
      const hadFocus = list.contains(document.activeElement);
      syncHost = (rows.find(row => row.host === syncHost) || rows[0])?.host;
      const box = node("div", undefined, "sync-tool-list"); box.setAttribute("role", "listbox"); box.setAttribute("aria-label", t("sync.tools"));
      const options = rows.map(row => {
        const option = node("div", undefined, "sync-tool"); option.setAttribute("role", "option");
        option.dataset.syncHost = row.host; option.dataset.state = row.state; option.dataset.tone = syncTone(row.state);
        option.append(syncIcon(row.state), node("span", row.host, "sync-tool-name"), node("span", t("sync.state." + row.state), "sync-tool-state"));
        option.addEventListener("click", () => choose(row));
        return option;
      });
      const mark = () => options.forEach((option, index) => {
        const chosen = rows[index].host === syncHost;
        option.setAttribute("aria-selected", String(chosen)); option.tabIndex = chosen ? 0 : -1;
      });
      function choose(row) {
        syncHost = row.host; mark(); renderSyncHost(row, data);
        options[rows.indexOf(row)].focus({ preventScroll: true });
      }
      box.addEventListener("keydown", event => {
        const index = rows.findIndex(row => row.host === syncHost);
        const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key];
        if (next === undefined || !rows.length) return;
        event.preventDefault(); choose(rows[Math.max(0, Math.min(rows.length - 1, next))]);
      });
      mark(); box.append(...options); list.replaceChildren(box);
      renderSyncHost(currentRow(data), data);
      if (hadFocus && options.length) options[Math.max(0, rows.findIndex(row => row.host === syncHost))].focus({ preventScroll: true });
    }
    /** "← Memory" and the one-line summary, then the actions: sync an update, or back up and rebuild conflicting hosts. */
    function syncHead(data) {
      const head = node("header", undefined, "sync-head");
      const back = button(t("sync.back"), () => syncActions?.back());
      back.className = "sync-back"; back.dataset.syncBack = "true";
      const summary = node("h2", syncSummary(data)); summary.dataset.syncSummary = "true";
      head.append(back, summary);
      const parts = [head];
      const managed = (data.hosts || []).filter(row => data.syncHosts?.includes(row.host));
      const resolvable = managed.filter(row => SYNC_RESOLVABLE.includes(row.state));
      const outcome = syncView.outcome;
      if (!data.syncPlanId || (!resolvable.length && !syncView.reconciling)) confirming = false;
      if (resolvable.length || syncView.reconciling) {
        const band = node("section", undefined, "sync-resolve"); band.dataset.syncResolve = "true";
        const controls = node("div", undefined, "sync-resolve-controls");
        if (syncView.reconciling) {
          controls.append(globalThis.AgentFactoryLoading?.indicator?.(t("sync.reconcile.running"), "docs-status") || node("span", t("sync.reconcile.running"), "docs-status"));
        } else if (confirming) {
          const confirm = button(t("sync.reconcile.confirm"), () => { confirming = false; syncActions?.reconcile(); });
          confirm.className = SMALL_BUTTON + " af-button--primary sync-confirm"; confirm.dataset.syncReconcileConfirm = "true";
          const cancel = button(t("sync.reconcile.cancel"), () => { confirming = false; renderSyncHost(currentRow(data), data); });
          cancel.className = SMALL_BUTTON;
          controls.append(confirm, cancel,
            node("span", t("sync.reconcile.hosts") + ": " + resolvable.map(row => row.host).join(", "), "sync-resolve-about"));
          if (focusConfirm) { focusConfirm = false; queueMicrotask(() => confirm.focus({ preventScroll: true })); }
        } else {
          const start = button(t("sync.reconcile"), () => { confirming = focusConfirm = true; renderSyncHost(currentRow(data), data); });
          start.className = SMALL_BUTTON;
          start.dataset.syncReconcile = "true"; start.disabled = Boolean(syncView.busy) || !data.syncPlanId;
          // What the action does is a ? tip beside it (Human 2026-12-03, message d9579d68), not a sentence after it.
          controls.append(start, globalThis.AgentFactoryComponents.helpTip(t("sync.reconcile.about"), { label: t("helpTip.label") }));
        }
        band.append(controls); parts.push(band);
      } else if (managed.some(row => row.state === "outdated") && syncActions?.run) {
        const band = node("section", undefined, "sync-update"); band.dataset.syncUpdate = "true";
        const run = button(t(syncView.busy ? "sync.running" : "sync.run"), () => syncActions.run());
        run.className = SMALL_BUTTON + " af-button--primary"; run.dataset.syncDetailRun = "true"; run.disabled = Boolean(syncView.busy) || !data.syncPlanId;
        band.append(run); parts.push(band);
      }
      if (outcome) {
        const result = node("section", undefined, "sync-outcome"); result.dataset.syncOutcome = "true";
        if (outcome.error) result.append(node("p", t("sync.reconcile.failed") + ": " + outcome.error, "docs-status docs-error"));
        else {
          const facts = node("dl", undefined, "experience-summary");
          const states = managed.map(row => row.host + " · " + t("sync.state." + row.state));
          facts.append(node("dt", t("sync.reconcile.matched")), node("dd", outcome.hosts.join(", ") || t("sync.reconcile.none")));
          const backups = node("dd"); backups.dataset.syncBackups = "true";
          for (const path of outcome.backups) backups.append(node("code", path, "experience-revision sync-backup-path"));
          if (!outcome.backups.length) backups.textContent = t("sync.reconcile.none");
          facts.append(node("dt", t("sync.reconcile.backups")), backups);
          facts.append(node("dt", t("sync.reconcile.state")), node("dd", states.join(", ") || t("sync.unknown")));
          result.append(node("p", t("sync.reconcile.done"), "sync-outcome-title"), facts);
        }
        parts.push(result);
      }
      if (syncError) parts.push(node("p", syncError, "docs-status docs-error"));
      return parts;
    }
    const currentRow = data => (data.hosts || []).find(row => row.host === syncHost) || data.hosts?.[0];
    /** The selected tool: its state sentence and file differences; revisions and backups stay in one closed "Details". */
    function renderSyncHost(row, data) {
      view.replaceChildren(...syncHead(data));
      if (!row) { view.append(node("p", t("sync.noHosts"), "docs-status")); return; }
      syncHost = row.host;
      view.append(node("h3", row.host + " · " + t("sync.state." + row.state), "sync-host-title"));
      view.append(node("p", t("sync.sentence." + row.state), "sync-sentence"));
      if (row.error) view.append(node("p", row.error, "docs-status docs-error"));
      if (row.batch && row.batch.status !== "completed") {
        view.append(node("p", t("sync.partialHosts") + ": " + (row.batch.completedHosts || []).join(", "), "docs-status"));
      }
      for (const file of row.files || []) {
        const detail = node("details", undefined, "docs-metadata sync-file");
        detail.append(node("summary", file.path + " · " + t("sync.kind." + file.kind)));
        const hashes = node("dl", undefined, "experience-summary");
        for (const key of ["base", "source", "destination"]) {
          hashes.append(node("dt", t("sync." + key)), node("dd", file[key] || "—", "experience-revision"));
        }
        detail.append(hashes);
        if (file.diff) detail.append(node("pre", file.diff));
        view.append(detail);
      }
      const more = node("details", undefined, "docs-metadata sync-more"); more.dataset.syncMore = "true";
      const facts = node("dl", undefined, "experience-summary");
      // A session revision is shown only once a session reports reading one.
      for (const [key, value] of [["source", data.sourceRevision], ["disk", row.revision],
        ["last", row.lastSyncedRevision], ["plan", data.planId], ["session", row.sessionRevision]]) {
        if (key === "session" && !value) continue;
        const cell = node("dd"); cell.dataset.syncFact = key;
        if (value) cell.append(shortHash(value)); else cell.textContent = t("sync.unknown");
        facts.append(node("dt", t("sync." + key)), cell);
      }
      if (row.backups?.length) {
        const backups = node("dd"); backups.dataset.syncFact = "backups";
        for (const path of row.backups) backups.append(node("code", path, "experience-revision sync-backup"));
        facts.append(node("dt", t("sync.backups")), backups);
      }
      more.append(node("summary", t("sync.more")), facts);
      view.append(more);
    }
    function lifecycle(record) {
      const section = node("section", undefined, "experience-lifecycle");
      const summary = node("dl", undefined, "experience-summary");
      for (const [label, value] of [["experience.state", status(record.status)], ["experience.scope", record.scope]]) {
        summary.append(node("dt", t(label)), node("dd", value));
      }
      section.append(summary);
      for (const key of ["occurrences", "candidates", "publications", "applications", "retirements"]) {
        const values = record[key] || [];
        const group = node("section"); group.append(node("h3", t("experience." + key) + " (" + values.length + ")"));
        for (const [index, value] of values.entries()) {
          const details = node("details", undefined, "docs-metadata");
          details.open = key === "applications";
          const label = [value.version !== undefined ? "v" + value.version : String(index + 1),
            value.outcome ? status(value.outcome) : status(value.status), value.recordedAt || value.createdAt || value.runId || value.occurrenceId,
            key === "candidates" ? t("experience.evaluationSummary", (value.evaluations || []).filter(item => item.passed === true).length,
              (value.evaluations || []).filter(item => item.passed === false).length) : ""].filter(Boolean).join(" · ");
          details.append(node("summary", label));
          for (const field of ["source", "ruleName", "trigger", "exceptions", "evidence", "reason"]) {
            if (value[field]) details.append(node("p", value[field]));
          }
          for (const evaluation of value.evaluations || []) {
            const result = evaluation.passed === true ? "pass" : evaluation.passed === false ? "fail" : "unknown";
            const item = node("p", [t("experience.evaluation." + evaluation.kind), evaluation.caseId,
              t("experience.evaluation." + result), evaluation.evidence].filter(Boolean).join(" · "));
            details.append(item);
          }
          const original = node("details");
          original.append(node("summary", t("experience.original")), node("pre", JSON.stringify(value, null, 2)));
          details.append(original);
          group.append(details);
        }
        if (!values.length) group.append(node("p", t("experience.none"), "docs-status"));
        section.append(group);
      }
      return section;
    }
    function renderRead(data) {
      selected = data.source;
      const header = node("header", undefined, "docs-head");
      const title = node("span", data.title, "docs-path"); title.title = data.title;
      header.append(title, useButton(data.source));
      view.replaceChildren(header);
      view.append(node("p", data.revision, "experience-revision"));
      if (data.source.kind === "lesson") view.append(lifecycle(data.record));
      if (data.source.kind === "run" && data.record?.documentContext) {
        const context = node("details", undefined, "docs-metadata");
        context.append(node("summary", t("experience.usedSources")), node("pre", JSON.stringify({
          documentContext: data.record.documentContext, attempts: data.record.documentContextAttempts
        }, null, 2))); view.append(context);
      }
      const original = node("details", undefined, "docs-metadata experience-original"); original.open = data.source.kind !== "lesson";
      original.append(node("summary", t("experience.original")), node("pre", data.text)); view.append(original);
      const paging = node("div", undefined, "experience-paging");
      paging.append(node("span", t("experience.characters", data.offset, Math.min(data.offset + data.text.length, data.totalChars), data.totalChars)));
      if (data.offset > 0) paging.append(button(t("experience.previous"), () => open(selected, Math.max(0, data.offset - 8000))));
      if (data.nextOffset !== null) paging.append(button(t("experience.next"), () => open(selected, data.nextOffset)));
      view.append(paging);
      view.scrollTop = 0;
    }
    return {
      activate(nextMode, nextQuery) { mode = nextMode; selected = undefined; readId = undefined; view.replaceChildren(); search(nextQuery); },
      deactivate() { searchId = readId = undefined; confirming = false; },
      showSync(data, error, state = {}) {
        mode = "sync-status"; searchId = readId = undefined; syncError = error || ""; syncView = state; renderSync(data);
      },
      search,
      useButton,
      receive(message) {
        if (message.type !== "experience.result") return;
        if (uses.has(message.requestId)) {
          const trigger = uses.get(message.requestId); uses.delete(message.requestId); trigger.disabled = false;
          trigger.textContent = message.error || (message.data?.staged ? t("experience.staged") : t("experience.use"));
          trigger.title = message.error || ""; return;
        }
        const target = message.requestId === searchId ? list : message.requestId === readId ? view : undefined;
        if (!target) return;
        if (message.error) {
          target.replaceChildren(node("p", message.error, "docs-status docs-error"));
          if (target === view && selected) {
            const { revision, ...current } = selected;
            target.append(button(t("experience.reread"), () => open(current)));
          }
          return;
        }
        if (target === list) {
          if (mode === "sync-status") renderSync(message.data); else renderList(message.data);
        } else renderRead(message.data);
      }
    };
  };
})();
