(function () {
  "use strict";
  /** Project evidence is read through the plugin; source prose is never interpreted as UI commands. */
  globalThis.AgentFactoryControlExperience = function ({ list, view, vscode, t, nextId }) {
    let mode = "runs", query = "", pageOffset = 0, searchId, readId, selected;
    const uses = new Map();
    const node = (tag, text, className) => {
      const element = document.createElement(tag);
      if (text !== undefined) element.textContent = String(text);
      if (className) element.className = className;
      return element;
    };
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
    function renderSync(data) {
      list.replaceChildren(node("p", t("sync.source") + ": " + (data.sourceRevision || t("sync.unknown")), "docs-status experience-revision"));
      view.replaceChildren();
      for (const row of data.hosts || []) {
        const entry = button(row.host + " · " + t("sync.state." + row.state), () => renderSyncHost(row, data));
        entry.className = "docs-recent-entry experience-entry";
        entry.dataset.syncHost = row.host;
        list.append(entry);
      }
      if (data.hosts?.length) renderSyncHost(data.hosts[0], data);
      else view.append(node("p", t("sync.noHosts"), "docs-status"));
    }
    function renderSyncHost(row, data) {
      view.replaceChildren(node("h2", row.host + " · " + t("sync.state." + row.state)));
      const facts = node("dl", undefined, "experience-summary");
      for (const [key, value] of [["source", data.sourceRevision], ["disk", row.revision],
        ["last", row.lastSyncedRevision], ["plan", data.planId], ["session", row.sessionRevision]]) {
        facts.append(node("dt", t("sync." + key)), node("dd", value || t("sync.unknown"), "experience-revision"));
      }
      view.append(facts);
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
      if (row.backups?.length) {
        const backups = node("details", undefined, "docs-metadata");
        backups.append(node("summary", t("sync.backups")));
        for (const path of row.backups) backups.append(node("p", path, "experience-revision"));
        view.append(backups);
      }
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
      deactivate() { searchId = readId = undefined; },
      showSync(data, error) {
        mode = "sync-status"; searchId = readId = undefined; renderSync(data);
        if (error) view.prepend(node("p", error, "docs-status docs-error"));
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
