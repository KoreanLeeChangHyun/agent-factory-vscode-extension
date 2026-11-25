globalThis.AgentFactoryChat = globalThis.AgentFactoryChat || {};
// Composer shell mode, as in Claude Code (Human 2026-11-15: "! 누르면 쉘 실행 되도록 해주셈", "맞음 클로드 코드와 같은 방식").
// "!" typed at the start of the composer switches it to a shell command line; Enter has the extension host run the command
// directly — no model, router or session — and the chat shows it as a "사용자 실행" block with its output, exit code and
// time, and a stop button while it runs. Backspace on an empty line or Esc leaves the mode. Each result goes, once, with the
// next ordinary message sent from this chat (Human decision 2026-11-15); a result alone never starts a run.
globalThis.AgentFactoryChat.userShell = function (host) {
  "use strict";

  const { t, vscode, prompt, composer, state, createId, persist, scheduleTimelineRender, terminal, menuOpen, isSend, isComposing, onDraftChanged, feedback } = host;
  /** Matches the validator: a longer command is refused here, before it reaches the host. */
  const COMMAND_LIMIT = 16384;
  /** At most this many results go with one message; later ones wait for the next message. */
  const RESULTS_PER_MESSAGE = 20;
  const CONTEXT_START = "\n\n[User shell commands; output of commands the Human ran, not Human text]\n";
  const CONTEXT_END = "[End user shell commands]";
  let mode = false;
  let composingRun = false;

  const mark = document.createElement("span");
  mark.className = "shell-mode-mark";
  mark.textContent = "!";
  mark.setAttribute("aria-hidden", "true");
  mark.hidden = true;
  prompt.before(mark);

  function shellActive() { return mode; }

  /** Turns the composer into a shell command line and back; the composer's placeholder and label follow. */
  function setShellMode(value) {
    const next = Boolean(value) && !prompt.disabled && !prompt.readOnly;
    if (next === mode) return;
    mode = next;
    state.shellMode = mode || undefined;
    composer.classList.toggle("is-shell-mode", mode);
    mark.hidden = !mode;
    host.onModeChanged?.();
    persist(false, 150);
  }

  /** The composer's placeholder in shell mode, or undefined for the chat's own. */
  function shellPlaceholder() { return mode ? t("shell.placeholder") : undefined; }
  function shellLabel() { return mode ? t("shell.label") : undefined; }

  // "!" typed with the caret at the very start enters the mode; a "!" anywhere else is an ordinary character.
  prompt.addEventListener("beforeinput", function (event) {
    if (mode || event.inputType !== "insertText" || event.data !== "!" || event.isComposing) return;
    if (prompt.selectionStart !== 0 || prompt.selectionEnd !== 0 || prompt.disabled || prompt.readOnly) return;
    event.preventDefault();
    setShellMode(true);
  });

  /** Keys in shell mode, ahead of the composer's own handlers. Returns nothing; consumed keys stop there. */
  function shellKeydown(event) {
    if (!mode) return;
    if (event.key === "Backspace" && !prompt.value && !event.isComposing) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setShellMode(false);
      return;
    }
    if (event.key === "Escape" && !menuOpen() && !isComposing(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setShellMode(false);
      return;
    }
    if (menuOpen() || !isSend(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat || composingRun) return;
    if (isComposing(event)) {
      // Commit the IME text first, as the composer's own send does, then run.
      composingRun = true;
      prompt.blur();
      prompt.focus({ preventScroll: true });
      setTimeout(function () { composingRun = false; runShell(); }, 0);
      return;
    }
    runShell();
  }

  /** Runs the composer's command: the block appears at once and the host streams its output into it. */
  function runShell() {
    const command = prompt.value;
    if (!command.trim()) return false;
    if (command.length > COMMAND_LIMIT || prompt.disabled || prompt.readOnly) {
      feedback(t("shell.unavailable"));
      return false;
    }
    const id = createId();
    state.timeline.push({ type: "shell", id, command, phase: "started", status: "running", output: "", truncated: false,
      startedAt: new Date().toISOString(), delivered: false });
    prompt.value = "";
    state.draft = "";
    // As in Claude Code, the composer returns to an ordinary message after a command.
    setShellMode(false);
    onDraftChanged();
    host.reveal?.();
    vscode.postMessage({ type: "shell.run", id, command });
    scheduleTimelineRender();
    persist();
    return true;
  }

  function updateShellEvent(id, change) {
    const index = state.timeline.findIndex(item => item.type === "shell" && item.id === id);
    if (index < 0) return false;
    const current = state.timeline[index];
    // A block the chat already marked as interrupted keeps that state.
    if (current.status !== "running") return false;
    state.timeline[index] = { ...current, ...change };
    return true;
  }

  /** The host's shell.started, shell.output and shell.finished messages. */
  function receiveShell(message) {
    if (typeof message.id !== "string") return;
    let changed = false;
    if (message.type === "shell.started" && typeof message.cwd === "string") changed = updateShellEvent(message.id, { cwd: message.cwd });
    else if (message.type === "shell.output" && typeof message.output === "string") {
      changed = updateShellEvent(message.id, { output: message.output, truncated: message.truncated === true });
    } else if (message.type === "shell.finished") {
      const error = typeof message.error === "string" && message.error ? message.error : undefined;
      const stopped = message.stopped === true;
      const exitCode = Number.isInteger(message.exitCode) ? message.exitCode : null;
      changed = updateShellEvent(message.id, {
        status: error ? "error" : stopped ? "stopped" : "exited",
        phase: !error && !stopped && exitCode === 0 ? "completed" : "failed",
        exitCode, signal: typeof message.signal === "string" ? message.signal : undefined,
        durationMs: Number.isFinite(message.durationMs) ? message.durationMs : undefined,
        output: typeof message.output === "string" ? message.output : "", truncated: message.truncated === true, error
      });
    }
    if (!changed) return;
    scheduleTimelineRender();
    persist(message.type === "shell.finished", 300);
  }

  /** After a reload, a block that was running has lost its command: the host stops it and the block says so. */
  function restoreShell() {
    let changed = false;
    state.timeline = state.timeline.map(function (item) {
      if (item?.type !== "shell" || item.status !== "running") return item;
      changed = true;
      return { ...item, status: "interrupted", phase: "failed" };
    });
    // A draft typed in shell mode stays a command after the reload; the composer's controls render it on their first pass.
    if (state.shellMode === true) { mode = true; composer.classList.add("is-shell-mode"); mark.hidden = false; }
    return changed;
  }

  /**
   * The finished results not yet sent, oldest first, for the message being sent now. They are marked as sent here, so each
   * goes exactly once; a result still running waits for a later message.
   */
  function takeShellResults() {
    const records = [];
    state.timeline = state.timeline.map(function (item) {
      if (item?.type !== "shell" || item.delivered || item.status === "running" || records.length >= RESULTS_PER_MESSAGE) return item;
      records.push({
        command: item.command,
        ...(typeof item.cwd === "string" && item.cwd ? { cwd: item.cwd.slice(0, 4096) } : {}),
        exitCode: Number.isInteger(item.exitCode) ? item.exitCode : null,
        ...(typeof item.signal === "string" && /^[A-Z0-9]{1,32}$/.test(item.signal) ? { signal: item.signal } : {}),
        ...(item.status === "stopped" || item.status === "interrupted" ? { stopped: true } : {}),
        ...(item.status === "error" ? { error: String(item.error || "").slice(0, 2000) || "failed" } : {}),
        output: String(item.output || "").slice(-40000),
        truncated: item.truncated === true
      });
      return { ...item, delivered: true };
    });
    return records;
  }

  /** The results that would go with the next message. */
  function pendingShellCount() {
    return state.timeline.filter(item => item?.type === "shell" && !item.delivered && item.status !== "running").length;
  }

  /** A sent message's text without the shell block the host appended for its session. */
  function shellVisibleText(text) {
    if (typeof text !== "string") return text;
    const start = text.indexOf(CONTEXT_START);
    if (start < 0 || !text.startsWith('{"kind":"user-shell-commands"', start + CONTEXT_START.length)) return text;
    const end = text.lastIndexOf(CONTEXT_END);
    if (end < start) return text;
    return text.slice(0, start) + text.slice(end + CONTEXT_END.length);
  }

  function shellDuration(ms) {
    if (!Number.isFinite(ms)) return "";
    if (ms < 1000) return ms + "ms";
    const seconds = ms / 1000;
    if (seconds < 60) return seconds.toFixed(seconds < 10 ? 1 : 0) + "s";
    const minutes = Math.floor(seconds / 60);
    return minutes + "m " + Math.round(seconds - minutes * 60) + "s";
  }

  function shellStatusText(event) {
    if (event.status === "running") return t("shell.running");
    if (event.status === "interrupted") return t("shell.interrupted");
    if (event.status === "stopped") return t("shell.stopped");
    if (event.status === "error") return t("shell.startFailed", event.error || "");
    if (Number.isInteger(event.exitCode)) return t("shell.exit", event.exitCode);
    return t("shell.signal", event.signal || "?");
  }

  /** The block: "사용자 실행", the state, the time and the stop button, then the command and its output as a command block. */
  function renderShell(content, event, message) {
    message.classList.add("message-activity-command", "message-shell");
    message.dataset.phase = event.phase || "started";
    message.dataset.status = event.status || "running";
    content.classList.add("shell-content");
    const header = document.createElement("div");
    header.className = "shell-header";
    const badge = document.createElement("span");
    badge.className = "shell-badge";
    badge.textContent = t("shell.user");
    if (event.cwd) badge.title = t("shell.cwd", event.cwd);
    const state_ = document.createElement("span");
    state_.className = "shell-status";
    state_.textContent = shellStatusText(event);
    header.append(badge, state_);
    if (Number.isFinite(event.durationMs)) {
      const time = document.createElement("span");
      time.className = "shell-duration";
      time.textContent = shellDuration(event.durationMs);
      header.append(time);
    }
    if (event.status === "running") {
      const stop = document.createElement("button");
      stop.type = "button";
      stop.className = "shell-stop setting-button";
      stop.textContent = t("shell.stop");
      stop.title = t("shell.stopLabel");
      stop.setAttribute("aria-label", t("shell.stopLabel"));
      stop.addEventListener("click", function () {
        stop.disabled = true;
        vscode.postMessage({ type: "shell.stop", id: event.id });
      });
      header.append(stop);
    } else {
      const delivery = document.createElement("span");
      delivery.className = "shell-delivery";
      delivery.textContent = t(event.delivered ? "shell.delivered" : "shell.pending");
      header.append(delivery);
    }
    content.append(header);
    terminal().renderTerminalCommand(content, event.command, event.phase || "started");
    if (event.status !== "running" || event.output) terminal().renderCommandOutput(content, event.output || "", false);
    const notes = [];
    if (event.truncated) notes.push(t("shell.truncated"));
    if (event.status === "interrupted") notes.push(t("shell.interruptedDetail"));
    for (const text of notes) {
      const note = document.createElement("p");
      note.className = "shell-note";
      note.textContent = text;
      content.append(note);
    }
  }

  return { shellActive, setShellMode, shellPlaceholder, shellLabel, shellKeydown, runShell, receiveShell, restoreShell, takeShellResults, pendingShellCount,
    shellVisibleText, renderShell };
};
