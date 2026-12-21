// The timeline's entries (refactoring unit E4, split from timeline.js): notices, the timeline index, where a run's rows
// go, live answer previews, activity rows and the restore-time collapsing of repeated notices and reads. timeline.js
// renders them and makes this part; chat.js reaches both through `chatTimeline`.
globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
globalThis.AgentFactoryChat.entries = function (host) {
  "use strict";

  const { vscode, persist, t, localizedText, assistantDisplayText, chatMarkdown, timeline, chatTerminal, followingLatest, readerOwnsScroll, updateAutoScrollControl, createId, pendingPreviews, messageRenderKeys, messageElements, eventVersion, hasTranscriptSelection, scheduleTimelineRender, renderTimeline } = host;
  let state, chatTaskFlow, chatActivities, chatInterview;
  function connect() {
    ({ state, chatTaskFlow, chatActivities, chatInterview } = host);
  }
  let previewFrame;
  let previewTimer;
  let previewRenderAfter = 0;
  const timelineIndexes = new WeakMap();
  let nextTimelineIndex = 0;

  function isDuplicateCancellation(previous, current) {
    // Older hosts emitted both an error notice and a final cancellation summary.
    return previous?.type === "notice" && previous.level === "error" &&
      current?.type === "assistant" && current.phase !== "commentary" &&
      current.text?.trim() === "The run was cancelled." &&
      previous.text?.split("\n")[0].trim() === "The run was cancelled." &&
      (!previous.runId || !current.runId || previous.runId === current.runId);
  }

  // Restoring also joins repeated notices saved by older versions, which stacked the same notice once per arrival
  // (single-uiux audit #5, 2026-12-02: the same error three times in a row).
  function collapseCancellationNotices(events) {
    const retained = [];
    for (const event of events) {
      const previous = retained.at(-1);
      if (isDuplicateCancellation(previous, event)) continue;
      if (sameNotice(previous, event)) {
        retained[retained.length - 1] = { ...previous, count: (previous.count || 1) + (event.count || 1), lastAt: event.lastAt ?? event.at ?? previous.lastAt };
        continue;
      }
      retained.push(event);
    }
    return retained;
  }

  function sameNotice(previous, current) {
    return previous?.type === "notice" && current?.type === "notice" && previous.level === current.level && previous.text === current.text;
  }

  // A notice that repeats while only notices follow it is one line with its count and last time (single-uiux audit #5:
  // a failing background delivery stacked the same error three times, with nothing to act on).
  // `helper` names the helper a notice is about ({ key, agentId }); the notice then selects it in the helper dock.
  function appendNotice(level, text, localization = globalThis.AgentFactoryI18n.describe(text), helper) {
    if (typeof text !== "string" || !text) {
      return;
    }
    if (level === "error") chatTaskFlow.releaseWorkflowDecisions();
    const now = Date.now();
    let repeated;
    for (let index = state.timeline.length - 1; index >= 0 && state.timeline[index].type === "notice"; index--) {
      if (sameNotice(state.timeline[index], { type: "notice", level, text })) { repeated = state.timeline[index]; break; }
    }
    if (repeated) {
      repeated.count = (repeated.count || 1) + 1;
      repeated.lastAt = now;
    } else {
      state.timeline.push({ type: "notice", id: createId(), level, text, localization, at: now, ...(helper ? { helper } : {}) });
    }
    renderTimeline();
    persist();
    if (level === "error" && !repeated) revealNotice(state.timeline.at(-1));
  }

  // A new error is where the run stopped: the reader who scrolled up sees why instead of only "실행 실패" with an unseen
  // count (single-uiux audit #4). Like the jump button, it returns to the latest entry and follows it again, so entries
  // that settle afterwards keep it in view. A repeat, a selection, the conductor chat's reader-owned scrolling and
  // automatic scrolling switched off leave the position alone.
  function revealNotice(event) {
    if (!event || !state.autoScroll || followingLatest() || readerOwnsScroll() || hasTranscriptSelection()) return;
    // A notice outside the shown history page (the reader paging older history) is not rendered and stays unseen.
    if (!messageElements.get(event.id)?.isConnected) return;
    host.followLatest = true;
    updateAutoScrollControl();
    timeline.scrollTop = timeline.scrollHeight;
  }

  /**
   * What a raw error notice means and what the user can do, for the errors whose cause is known (single-uiux audit #5,
   * #12): a provider sign-in that ended, and a run record that was deleted. The raw text stays the notice's tooltip.
   * Returns a localization descriptor, or undefined to show the notice as it came.
   */
  function noticeGuide(text) {
    if (typeof text !== "string") return undefined;
    if (/failed to authenticate|authentication (?:failed|required|expired)|not (?:logged|signed) in|(?:log ?in|sign in) again|login (?:expired|required)|(?:invalid|expired) (?:api key|oauth token|access token)/i.test(text)) {
      const provider = text.match(/\b(claude|codex|antigravity|gemini)\b/i)?.[1];
      const name = provider ? provider[0].toUpperCase() + provider.slice(1).toLowerCase() : "";
      const command = text.match(/`((?:claude|codex|agy|gemini)\b[^`]*?\blog ?in\b[^`]*)`/i)?.[1];
      return command ? { key: "ui.notice.signin.command", values: [name || t("ui.notice.provider"), command] }
        : { key: "ui.notice.signin", values: [name || t("ui.notice.provider")] };
    }
    const missing = text.match(/\bENOENT\b[^']*'([^']+)'/);
    if (missing) {
      const run = missing[1].match(/\/runs\/run-(\d{4})(\d{2})(\d{2})T[^/]*?-([0-9a-f]{6,})(?:\/|$)/);
      if (run) return { key: "ui.notice.run.record.missing", values: [run[1] + "-" + run[2] + "-" + run[3], run[4]] };
      return { key: "ui.notice.file.missing", values: [missing[1].split("/").filter(Boolean).at(-1) || missing[1]] };
    }
    return undefined;
  }

  function indexedTimeline() {
    let index = timelineIndexes.get(state.timeline);
    if (!index || index.length > state.timeline.length) {
      index = { id: ++nextTimelineIndex, length: 0, activities: new Map(), positions: new Map(), streams: new Map(), questions: [], latestTurn: undefined, flows: new Map(), flowRevision: 0, runFiles: new Map(), finals: new Map() };
      timelineIndexes.set(state.timeline, index);
    }
    // Existing entries keep their type/turn identity; ingestion replaces the array
    // for history merges and resets. Append-only updates visit only the new tail.
    for (; index.length < state.timeline.length; index.length++) {
      const event = state.timeline[index.length];
      const type = event.type;
      if (!index.positions.has(event.id)) index.positions.set(event.id, index.length);
      if (event.streaming && event.streamKey) index.streams.set(event.streamKey, { event, position: index.length });
      if (type === "user" && event.submission?.backgroundContinuation === true && event.text === "") continue;
      if (type === "assistant") {
        const text = event.text || "";
        let parsed = chatTaskFlow.taskFlowParseCache.get(event);
        if (!parsed || parsed.text !== text) {
          parsed = { text, flows: chatTaskFlow.extractTaskFlows(text).flows };
          chatTaskFlow.taskFlowParseCache.set(event, parsed);
        }
        for (const flow of parsed.flows) {
          index.flows.set(flow.id, flow);
          index.flowRevision++;
        }
      }
      indexRunChanges(index, event);
      if (type === "activity" && !index.activities.has(event.id)) index.activities.set(event.id, event);
      if (type === "user") index.questions.push(event);
      if (type === "user" || (type === "assistant" && event.phase !== "commentary")) index.latestTurn = event;
    }
    return index;
  }

  /** Each run's file rows and its latest plain final answer, for the answer's change line (runChanges). */
  function indexRunChanges(index, event) {
    const fileRun = event.type === "activity" && event.category === "file" && !index.activities.has(event.id) ? /^run-[^:]+(?=:)/.exec(event.id || "")?.[0] : undefined;
    if (fileRun) index.runFiles.set(fileRun, index.runFiles.get(fileRun) || []).get(fileRun).push(event);
    if (event.type === "assistant" && event.phase === "final" && event.runId && !event.streaming) index.finals.set(event.runId, event.id);
  }

  // A complete message supersedes the latest matching preview. Goal turns share
  // a run: never move a later result into an older turn's final position.
  /**
   * Several sessions write into one chat. A run's rows (activity, commentary, previews) belong to the turn of the
   * message that started the run: when that turn is not the latest, they go inside it, before its answer block,
   * instead of after another message. -1 means the end of the timeline.
   */
  function turnInsertPosition(runId) {
    if (!runId) return -1;
    const timeline = state.timeline;
    let anchor = -1;
    for (let index = timeline.length - 1; index >= 0 && anchor < 0; index--) {
      if (timeline[index].type === "user" && timeline[index].submission?.runId === runId) anchor = index;
    }
    // A background report has no message of its own: its rows go above its own answer block.
    if (anchor < 0) return timeline.findIndex(item => item.presentation?.runs?.some(run => run.runId === runId));
    let end = anchor + 1;
    while (end < timeline.length && timeline[end].type !== "user") end++;
    while (end > anchor + 1 && timeline[end - 1].presentation) end--;
    return end === timeline.length ? -1 : end;
  }

  function insertForRun(entry, runId) {
    const position = turnInsertPosition(runId);
    if (position < 0) state.timeline.push(entry);
    else state.timeline = [...state.timeline.slice(0, position), entry, ...state.timeline.slice(position)];
  }

  // Every complete answer passes here on arrival, so it takes its arrival time here (`at`, the stream's one time pattern
  // in timeline.js); a saved or restored answer keeps the time it has.
  function liveAssistantPreview(complete) {
    if (!Number.isFinite(complete.at)) complete.at = Date.now();
    const normalize = function (text) { return String(text || "").replace(/\s+/g, " ").trim(); };
    const full = normalize(complete.text);
    if (!complete.runId) return -1;
    for (let index = state.timeline.length - 1; index >= 0; index--) {
      const entry = state.timeline[index];
      if (!entry.streaming || entry.runId !== complete.runId || entry.phase !== complete.phase) continue;
      const partial = normalize(entry.text);
      if (partial && full.startsWith(partial)) {
        timelineIndexes.get(state.timeline)?.streams.delete(entry.streamKey);
        return index;
      }
      if (complete.phase === "final") return -1;
    }
    return -1;
  }

  // Growing previews re-render only their own content once per frame instead of the whole timeline.
  function schedulePreviewRender(entry) {
    // Visibility restoration renders current timeline text; hidden previews do
    // not need a second queue retaining superseded message objects.
    if (document.hidden) return;
    pendingPreviews.add(entry);
    if (previewFrame !== undefined || previewTimer !== undefined) return;
    const delay = previewRenderAfter - performance.now();
    if (delay > 0) {
      previewTimer = setTimeout(function () {
        previewTimer = undefined;
        schedulePreviewRender(entry);
      }, delay);
      return;
    }
    previewFrame = requestAnimationFrame(function () {
      previewFrame = undefined;
      if (document.hidden) return;
      if (hasTranscriptSelection()) { host.selectionRenderPending = true; return; }
      const started = performance.now();
      let rendered = false;
      for (const item of pendingPreviews) {
        const element = messageElements.get(item.id);
        const key = element && messageRenderKeys.get(element);
        const content = element && element.querySelector(":scope > .message-content");
        if (!content || !key || state.timeline[indexedTimeline().positions.get(item.id)] !== item) {
          scheduleTimelineRender();
          continue;
        }
        renderPreviewMarkdown(content, item.text, item);
        key[0] = eventVersion(item);
        rendered = true;
      }
      pendingPreviews.clear();
      if (rendered && followingLatest()) timeline.scrollTop = timeline.scrollHeight;
      // Coalesce more fragments when full Markdown parsing is expensive. Final messages still render immediately.
      const finished = performance.now();
      previewRenderAfter = finished + Math.min(250, (finished - started) * 4);
    });
  }

  // Parse the whole document for a completed answer: later reference definitions can change earlier blocks. A streaming
  // preview re-parses only its last block, and earlier blocks again when a new link definition arrives (markdown.js).
  // A streaming answer may begin with an interview question marker that the runtime turns into a question only when the
  // answer ends; while it streams, the marker line is not shown as raw text (Human 2026-12-05, message 1a963047).
  const INTERVIEW_OPEN = "<agent-factory-interview-question>", INTERVIEW_CLOSE = "</agent-factory-interview-question>";
  function hideStreamingInterviewMarker(text) {
    if (typeof text !== "string" || !text.includes(INTERVIEW_OPEN)) return text;
    return text.split("\n").map(line => {
      const start = line.indexOf(INTERVIEW_OPEN);
      if (start < 0) return line;
      const close = line.indexOf(INTERVIEW_CLOSE, start);
      return close < 0 ? line.slice(0, start) : line.slice(0, start) + line.slice(close + INTERVIEW_CLOSE.length);
    }).join("\n").replace(/^\s+/, "");
  }
  function renderAssistantContent(content, event) {
    const shownText = assistantDisplayText(localizedText(event.text, event.localization));
    const taskContent = chatTaskFlow.extractTaskFlows(event.streaming ? hideStreamingInterviewMarker(shownText) : shownText);
    // A streaming answer is rebuilt on each update; reuse its unchanged parts. The final render consumes the pool.
    const reuseKey = event.runId && event.phase !== "commentary" ? (event.outputParentId || event.id || "") + ":" + event.runId : undefined;
    content.querySelector(":scope > .answer-changes")?.remove();
    // The copy actions are added again below. Taken out first, they leave the answer's unchanged leading blocks first
    // in the content, so redrawing it in place keeps those blocks attached (markdown.js placeMarkdownNodes).
    content.querySelector(":scope > .answer-copy-rail")?.remove();
    // A streaming answer also parses only its growing last block (markdown.js, design A).
    chatMarkdown.renderAssistantText(content, taskContent.text, event.phase, reuseKey
      ? { reuseKey, keepReusable: Boolean(event.streaming), streaming: Boolean(event.streaming) }
      : { streaming: Boolean(event.streaming) });
    for (const flow of taskContent.flows) content.append(chatTaskFlow.createTaskFlow(flow));
    chatInterview.renderInterviewChoices(content, event);
    // Read the latest event on every render, including streaming updates. Only the
    // user-visible answer is copied; transport envelopes are unwrapped above.
    content.querySelector(":scope > .answer-copy-rail")?.remove();
    const copyText = assistantDisplayText(localizedText(event.text, event.localization));
    content.classList.toggle("answer-copy-host", Boolean(copyText?.trim()));
    if (copyText?.trim()) {
      const rail = document.createElement("div");
      rail.className = "answer-copy-rail";
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "answer-copy af-icon-button";
      copy.title = t("ui.copy.answer");
      copy.setAttribute("aria-label", t("ui.copy.answer"));
      copy.append(globalThis.AgentFactoryIcons.action("copy", "message-copy-icon"));
      copy.addEventListener("click", () => vscode.postMessage({ type: "message.copy", text: copyText }));
      rail.append(copy);
      // A finished answer can continue in a new chat from this point (contract WC-cli-feature-parity F04).
      const forkable = Boolean(event.runId) && event.phase === "final" && !event.streaming;
      content.classList.toggle("answer-fork-host", forkable);
      if (forkable) {
        const fork = document.createElement("button");
        fork.type = "button";
        fork.className = "answer-fork af-icon-button";
        fork.title = t("chat.fork.action");
        fork.setAttribute("aria-label", t("chat.fork.action"));
        fork.append(globalThis.AgentFactoryIcons.action("fork", "message-copy-icon"));
        fork.addEventListener("click", () => vscode.postMessage({ type: "chat.fork", runId: event.runId, ...(event.agentId ? { agentId: event.agentId } : {}) }));
        // The copy action keeps its place at the right edge; the fork action sits just left of it.
        rail.insertBefore(fork, copy);
      }
      // The latest finished answer can be generated again: its question is sent once more with the same settings through
      // the message editing path (the conversation is rewound to before that run). Hidden while anything runs.
      const question = forkable ? regenerableQuestion(event) : undefined;
      content.classList.toggle("answer-regenerate-host", Boolean(question));
      if (question) {
        const again = document.createElement("button");
        again.type = "button";
        again.className = "answer-regenerate af-icon-button";
        again.title = t("chat.regenerate.action");
        again.setAttribute("aria-label", t("chat.regenerate.action"));
        again.append(globalThis.AgentFactoryIcons.action("regenerate", "message-copy-icon"));
        again.addEventListener("click", () => host.chatComposer?.regenerate(question));
        rail.insertBefore(again, rail.firstChild);
      }
      content.insertBefore(rail, content.firstChild);
    }
    // Beside a first line of text the button shares that line at the answer's top-right (Human choice 2026-10-23,
    // reported again 2026-11-09 as a lone row); above a table, code block or report card it keeps its own row so they
    // keep the full width.
    let firstBlock = content.querySelector(":scope > .answer-copy-rail")?.nextElementSibling;
    while (firstBlock?.tagName === "DIV" && !firstBlock.className && firstBlock.firstElementChild) firstBlock = firstBlock.firstElementChild;
    const inlineCopy = Boolean(firstBlock && /^(P|H[1-6]|UL|OL|BLOCKQUOTE)$/.test(firstBlock.tagName));
    // Only an element that changes is touched: a class taken off and put back still restyles what depends on it.
    content.querySelectorAll(".answer-copy-clear").forEach(element => { if (!inlineCopy || element !== firstBlock) element.classList.remove("answer-copy-clear"); });
    content.classList.toggle("answer-copy-inline", inlineCopy);
    if (inlineCopy) firstBlock.classList.add("answer-copy-clear");

    renderRunChanges(content, event);
    renderRunUsage(content, event);
    if (!event.streaming && event.runId && event.runId === state.pendingDecisionRunId && event.phase !== "commentary") {
      chatActivities.renderDecisionActions(content);
    }
  }

  // The question of the conversation's latest finished answer, when it can be sent again: a main chat, nothing running,
  // and the answer is the latest turn with its own question (not a secure input, not a background continuation).
  function regenerableQuestion(event) {
    if (state.role !== "main" || state.readOnly === true || state.running || !state.runtimeAvailable || indexedTimeline().latestTurn !== event) return undefined;
    for (let index = state.timeline.length - 1; index >= 0; index--) {
      const item = state.timeline[index];
      if (item.type !== "user" || (item.runId || item.submission?.runId) !== event.runId) continue;
      return item.secureInput || item.submission?.backgroundContinuation || !String(item.text || "").trim() ? undefined : item;
    }
    return undefined;
  }

  // A finished answer ends with the files its run changed, on one line (Human 2026-12-08, interview answer 4 = 1): "파일 N개
  // +a −d", then each file, which opens with Ctrl/⌘+click like a code path in an answer (page-events/transcript-events.js).
  // No fold. When several answers share a run (goal turns), its latest one carries the line.
  function runChanges(event) {
    if (!event.runId || event.phase !== "final" || event.streaming) return undefined;
    const index = indexedTimeline();
    return event.outputParentId || index.finals.get(event.runId) === event.id ? index.runFiles.get(event.runId) : undefined;
  }

  /** What redraws a message when the file rows or the reported usage of its answer's run change (timeline.js render key). */
  function changesKey(event) {
    let rows = [];
    if (event.presentation) rows = event.presentation.runs.flatMap(run => indexedTimeline().runFiles.get(run.runId) || []);
    else if (event.type === "assistant") rows = runChanges(event) || [];
    const usage = usageKey(event);
    return rows.length || usage ? rows.map(eventVersion).join() + changeReadingKey(event) + usage : null;
  }

  // The answer's tokens and cost (design-main-chat 32.4): one muted line under the run's last answer of a single chat.
  const usageView = () => globalThis.AgentFactoryRunUsage;
  function answerUsage(event) {
    if (!usageView() || event.type !== "assistant" || event.phase !== "final" || event.streaming || !event.runId) return undefined;
    if (state.role !== "main" || state.readOnly === true || indexedTimeline().finals.get(event.runId) !== event.id) return undefined;
    return usageView().answer(state, event.runId);
  }
  function usageKey(event) {
    const usage = answerUsage(event);
    return usage ? "|usage" + usageView().key(usage) : "";
  }
  function renderRunUsage(content, event) {
    content.querySelector(":scope > .answer-usage")?.remove();
    const usage = answerUsage(event);
    const node = usage && usageView().line(usage, t, "answer-usage");
    if (node) content.append(node);
  }

  // The answer's files come from its run's checkpoints in a single chat (design-main-chat 29.3): each file is a button
  // with its lines that opens the run's before/after diff. A conductor chat keeps the Ctrl/⌘+click file links.
  let runChangeStore;
  const runChangeFiles = () => runChangeStore ??= globalThis.AgentFactoryRunChanges({ vscode, t, scheduleRender: () => scheduleTimelineRender() });
  function changeReadingKey(event) {
    const owner = changeOwner(event);
    return owner ? runChangeFiles().key(owner, event.runId) : "";
  }
  function changeOwner(event) {
    return state.role === "main" && state.readOnly !== true && typeof state.agentId === "string" && event.runId ? state.agentId : undefined;
  }

  function renderRunChanges(content, event) {
    const rows = runChanges(event);
    let summary = rows && globalThis.agentFactoryActivityRows.changeSummary(rows);
    if (!summary) return;
    const line = document.createElement("div");
    line.className = "answer-changes";
    const head = document.createElement("span");
    const owner = changeOwner(event);
    if (owner) {
      const files = document.createElement("span");
      files.className = "answer-changes-files";
      summary = runChangeFiles().renderFiles(files, summary.files, owner, event.runId, globalThis.agentFactoryActivityRows.shortPaths) || summary;
      line.append(head, files);
    } else line.append(head);
    const count = document.createElement("span");
    count.className = "answer-changes-count";
    count.textContent = t(summary.count === 1 ? "work.outcome.file" : "work.outcome.files", summary.count);
    head.append(count);
    if (summary.measured) {
      const stats = document.createElement("span");
      stats.className = "answer-changes-stats";
      const added = document.createElement("span"), removed = document.createElement("span");
      added.className = "git-diff-count-addition";
      added.textContent = "+" + summary.additions;
      removed.className = "git-diff-count-deletion";
      removed.textContent = "−" + summary.deletions;
      stats.append(added, " ", removed);
      head.append(" ", stats);
    }
    head.className = "answer-changes-head";
    if (owner) { content.append(line); return; }
    head.replaceWith(...head.childNodes);
    const paths = summary.files.map(file => file.path);
    const labels = globalThis.agentFactoryActivityRows.shortPaths(paths);
    const key = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "") ? "⌘" : "Ctrl";
    for (const [index, file] of summary.files.entries()) {
      const link = document.createElement("code");
      link.className = "code-path answer-changes-file";
      link.dataset.codePath = file.path.replaceAll("%", "%25");
      link.textContent = labels[index];
      link.title = [file.path + (file.additions === undefined ? "" : "  +" + file.additions + " −" + file.deletions), t("link.codePath", key)].join("\n");
      line.append(link);
    }
    content.append(line);
  }

  function renderPreviewMarkdown(container, text, entry) {
    renderAssistantContent(container, entry || { text, streaming: true });
  }

  function dropLivePreviews(runId) {
    const before = state.timeline.length;
    state.timeline = state.timeline.filter(function (entry) { return !entry.streaming || (runId !== undefined && entry.runId !== runId); });
    if (state.timeline.length !== before) scheduleTimelineRender();
  }

  // Optional row fields from the host; anything malformed is dropped, never guessed.
  function activityDetails(message) {
    const details = {};
    if (["read", "search", "list", "run", "test", "git", "edit", "web", "page", "tool", "think", "skill"].includes(message.kind)) details.kind = message.kind;
    for (const [key, limit] of [["target", 500], ["scope", 500], ["error", 2000], ["summary", 16384]]) {
      if (typeof message[key] === "string" && message[key] && message[key].length <= limit) details[key] = message[key];
    }
    for (const key of ["lineStart", "lineEnd", "durationMs"]) {
      if (Number.isSafeInteger(message[key]) && message[key] >= 0) details[key] = message[key];
    }
    if (Number.isSafeInteger(message.exitCode) && message.exitCode !== 0) details.exitCode = message.exitCode;
    return details;
  }

  function upsertActivity(id, category, phase, text, diff, title, output, details = {}) {
    let existing = indexedTimeline().activities.get(id);
    // Activity IDs are "<runId>:<item>"; the run decides which message's turn the row belongs to.
    const runId = /^run-[^:]+(?=:)/.exec(id)?.[0];
    const position = existing ? -1 : turnInsertPosition(runId);
    if (!existing) {
      const previous = state.timeline[(position < 0 ? state.timeline.length : position) - 1];
      const incoming = { type: "activity", category, title };
      if (sameReadActivity(previous, incoming)) {
        existing = previous;
      }
    }
    const now = Date.now();
    if (existing) {
      existing.category = category;
      existing.phase = phase;
      existing.text = text;
      existing.diff = diff;
      existing.title = title;
      existing.output = output;
      for (const key of ["kind", "target", "scope", "error", "summary", "lineStart", "lineEnd", "durationMs", "exitCode"]) {
        if (Object.hasOwn(details, key)) existing[key] = details[key];
        else if (phase !== "started") delete existing[key];
      }
      // Receipt times give providers without durations an approximate elapsed time.
      if (phase !== "started" && existing.completedAt === undefined) existing.completedAt = now;
    } else {
      const entry = { type: "activity", id, category, phase, text, diff, title, output, ...details,
        ...(phase === "started" ? { startedAt: now } : { completedAt: now }) };
      if (position < 0) state.timeline.push(entry);
      else state.timeline = [...state.timeline.slice(0, position), entry, ...state.timeline.slice(position)];
    }
    scheduleTimelineRender();
  }

  function collapseAdjacentReads(events) {
    const collapsed = [];
    for (const savedEvent of events) {
      const event = normalizeSavedReadActivity(savedEvent);
      if (event?.title === "Read run request" || event?.title === "실행 요청 읽기") continue;
      const previous = collapsed[collapsed.length - 1];
      if (sameReadActivity(previous, event)) {
        collapsed[collapsed.length - 1] = { ...event, id: previous.id };
      } else {
        collapsed.push(event);
      }
    }
    return collapsed;
  }

  function normalizeSavedReadActivity(event) {
    if (event?.type !== "activity" || event.category !== "command" || event.title) return event;
    const text = event.text || "";
    if (!/\b(?:cat|head|tail|sed|awk)\b/.test(text)) return event;
    const runDocument = text.match(/\.agent-factory\/agent\/[^/\s'\"]+\/runs\/[^/\s'\"]+\/(request|result)\.md\b/);
    if (runDocument?.[1] === "request") return { ...event, title: "Read run request" };
    if (runDocument?.[1] === "result") return { ...event, title: "Read run result" };
    return event;
  }

  function sameReadActivity(left, right) {
    return left?.type === "activity" &&
      right?.type === "activity" &&
      left.category === "command" &&
      right.category === "command" &&
      typeof left.title === "string" &&
      typeof right.title === "string" &&
      isReadActivityTitle(left.title) &&
      (left.title === right.title ||
        chatTerminal.readActivityDisplayTitle(left.title, "completed") === chatTerminal.readActivityDisplayTitle(right.title, "completed"));
  }

  function isReadActivityTitle(title) {
    return title.startsWith("Read Skill · ") ||
      title === "Read run result" ||
      title.startsWith("Skill 읽기 · ") || title === "실행 결과 읽기";
  }

  // A full render drops the previews still waiting for a frame; it draws their latest text itself.
  function cancelScheduledPreviews() {
    cancelAnimationFrame(previewFrame);
    previewFrame = undefined;
    clearTimeout(previewTimer);
    previewTimer = undefined;
    previewRenderAfter = 0;
    pendingPreviews.clear();
  }

  return { connect, isDuplicateCancellation, collapseCancellationNotices, appendNotice, noticeGuide, indexedTimeline, insertForRun, liveAssistantPreview, schedulePreviewRender, renderAssistantContent, changesKey, renderPreviewMarkdown, dropLivePreviews, activityDetails, upsertActivity, collapseAdjacentReads, cancelScheduledPreviews,
    get pendingPreviews() { return pendingPreviews; } };
};
