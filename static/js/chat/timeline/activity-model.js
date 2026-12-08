// The activity model shared by the chat timeline, the conductor board and the owner window: what one recorded action is
// (kind, verb, target, result, duration). Its rows are drawn by activity-rows.js (split off at refactoring unit E4).
(function () {
  "use strict";

  const KINDS = new Set(["read", "search", "list", "run", "test", "git", "edit", "web", "page", "tool", "think", "skill"]);
  const READERS = new Set(["cat", "bat", "less", "more", "nl", "head", "tail"]);
  const SEARCHERS = new Set(["rg", "grep", "egrep", "fgrep", "ag", "ack"]);
  const LISTERS = new Set(["ls", "tree", "find", "fd", "fdfind"]);
  // Options whose next word is a value, not a pattern or path; head/tail use -n/-c for counts.
  const VALUE_OPTIONS = new Set(["-e", "--regexp", "-g", "--glob", "-t", "--type", "-T", "--type-not", "-A", "-B", "-C", "-m", "--max-count",
    "-f", "--file", "--max-depth", "-d", "--context", "--after-context", "--before-context", "--include", "--exclude",
    "--exclude-dir", "--lines", "--bytes", "--sort", "-M", "--max-columns", "--color", "--colors"]);
  const COUNT_OPTIONS = new Set(["-n", "-c"]);
  // Provider tool names known before structured arguments existed in saved history.
  const LEGACY_TOOL_KINDS = { Read: "read", view_file: "read", Grep: "search", grep_search: "search", Glob: "list", LS: "list",
    list_dir: "list", find_by_name: "list", WebSearch: "web", search_web: "web", WebFetch: "page", read_url_content: "page" };

  // An unquoted redirection at the start of a word: `2>/dev/null`, `> out`, `2>&1`. It and its target are not
  // arguments (observed 2026-12-02: `grep -ril x . 2>/dev/null` showed its scope as "., null").
  const REDIRECTION = /^(?:\d+|&)?(?:>>|>\||<<-?|<<<|<>|>|<)(&(?:\d+|-))?/;

  function shellWords(line) {
    const words = [];
    let word = "", quote = "", started = false, redirected = false;
    const finish = () => {
      if ((started || word) && !redirected) words.push(word);
      else if (started || word) redirected = false;
      word = "";
      started = false;
    };
    for (let index = 0; index < line.length; index++) {
      const character = line[index];
      if (quote) {
        if (character === quote) quote = "";
        // Inside double quotes a backslash escapes only $ ` " \ and a newline; elsewhere it stays (`"a\b"` keeps `\b`).
        else if (character === "\\" && quote === "\"" && index + 1 < line.length && "$`\"\\\n".includes(line[index + 1])) word += line[++index];
        else word += character;
      } else if (character === "'" || character === "\"") {
        quote = character;
        started = true;
      } else if (character === "\\" && index + 1 < line.length) {
        word += line[++index];
        started = true;
      } else if (/\s/.test(character)) {
        finish();
      } else if (!started && !word && REDIRECTION.test(line.slice(index))) {
        const operator = REDIRECTION.exec(line.slice(index));
        index += operator[0].length - 1;
        // `2>&1` names no target; any other operator's target is the next word.
        if (!operator[1]) redirected = true;
      } else {
        word += character;
        started = true;
      }
    }
    finish();
    return words;
  }

  // Leading setup that does no work of its own: `cd dir`, variable assignments and `export NAME=value`, each ended by
  // `&&`, `;` or the end of the line.
  const VALUE = String.raw`(?:"[^"]*"|'[^']*'|[^\s;&|"']+)`;
  const SETUP = new RegExp(String.raw`^(?:cd\s+${VALUE}|(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=${VALUE}?(?:\s+[A-Za-z_][A-Za-z0-9_]*=${VALUE}?)*)\s*(?:&&|;|$)\s*`);

  /**
   * A command as one short line: the user's home as `~`, and an installed plugin's cache directory or an installed
   * editor extension's directory as its name (observed 2026-12-02: rows showed
   * `P=/home/<user>/.codex/plugins/cache/<marketplace>/<plugin>/<version>; …`). The row's tooltip and opened detail keep
   * the command as run.
   */
  function shortCommand(text) {
    const segment = String.raw`[^/\s"'\`;|&]+`;
    return String(text || "")
      .replace(new RegExp(String.raw`(?:/home/${segment}|/Users/${segment}|~)/\.(${segment})/plugins/cache/${segment}/(${segment})/${segment}`, "g"), "~/.$1/…/$2")
      .replace(new RegExp(String.raw`(?:/home/${segment}|/Users/${segment}|~)/\.(vscode${segment}?)/extensions/[^/\s"'\`;|&.]+\.(${segment}?)-\d[^/\s"'\`;|&]*`, "g"), "~/.$1/…/$2")
      .replace(new RegExp(String.raw`(^|[\s=:"'(])(?:/home|/Users)/${segment}(?=/|$|[\s"';)])`, "g"), "$1~");
  }

  // First shell segment that does work: leading `cd dir &&`, assignments and wrappers are skipped.
  function commandSegment(line) {
    let rest = line.trim();
    for (;;) {
      const setup = rest ? SETUP.exec(rest) : null;
      if (!setup || !setup[0]) break;
      rest = rest.slice(setup[0].length);
    }
    const end = rest.search(/(?:\s(?:&&|\|\||\||;)\s)|(?:\s(?:&&|\|\||\|)$)/);
    const segment = end >= 0 ? rest.slice(0, end) : rest;
    const words = shellWords(segment);
    while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]) || ["env", "sudo", "command", "time", "nice"].includes(words[0]))) words.shift();
    if (words[0] === "timeout" && words.length > 2) words.splice(0, 2);
    return { display: rest, words };
  }

  function positional(words) {
    const values = [];
    const counts = ["head", "tail"].includes((words[0] || "").split("/").pop());
    for (let index = 1; index < words.length; index++) {
      const word = words[index];
      if (word === "--") { values.push(...words.slice(index + 1)); break; }
      if (word.startsWith("-") && word.length > 1) {
        if (VALUE_OPTIONS.has(word) || (counts && COUNT_OPTIONS.has(word))) index++;
        continue;
      }
      values.push(word);
    }
    return values;
  }

  function isTestCommand(words) {
    const [tool, first, second] = words;
    const name = (tool || "").split("/").pop();
    if (["npm", "pnpm", "yarn", "bun"].includes(name)) return first === "test" || first === "t" || (first === "run" && /^test/.test(second || ""));
    if (["pytest", "jest", "vitest", "mocha", "ava", "tap"].includes(name)) return true;
    if (name === "npx" || name === "bunx") return ["jest", "vitest", "mocha", "playwright"].includes(first) && (first !== "playwright" || second === "test");
    if (/^python[\d.]*$/.test(name)) return first === "-m" && ["pytest", "unittest"].includes(second);
    if (name === "uv" || name === "poetry") return words.includes("pytest");
    if (name === "node") return first === "--test" || /(?:^|\/)tests?\//.test(first || "") || /\.test\.[cm]?js$/.test(first || "");
    if (["go", "cargo", "dotnet", "mvn", "gradle", "make"].includes(name)) return first === "test";
    return false;
  }

  /** Kind and target of a shell command, from its first line. Unknown commands run as written. */
  function classifyCommand(text) {
    const source = String(text || "");
    const lines = source.split("\n");
    // A line that only changes directory or sets variables leads to the line that does the work.
    let lineIndex = 0;
    while (lineIndex < lines.length - 1 && !commandSegment(lines[lineIndex]).display) lineIndex++;
    const firstLine = lines[lineIndex].trim();
    const segment = commandSegment(firstLine);
    const words = segment.words, display = segment.display || firstLine;
    const runTarget = shortCommand(display) + (lines.slice(lineIndex + 1).some(line => line.trim()) ? " …" : "");
    const name = (words[0] || "").split("/").pop();
    const args = positional(words);
    if (/<<-?\s*['"]?\w+/.test(firstLine)) return { kind: "run", target: runTarget };
    if (name === "sed" && words.includes("-n")) {
      // sed's -n takes no value, unlike head's.
      const values = words.slice(1).filter(word => !word.startsWith("-"));
      const range = /^(\d+)(?:,(\d+))?p$/.exec(values[0] || "");
      const files = values.slice(1);
      if (range && files.length) {
        return { kind: "read", target: files.join(", "), lineStart: Number(range[1]), lineEnd: Number(range[2] || range[1]) };
      }
    }
    if (READERS.has(name) && args.length) {
      const result = { kind: "read", target: args.join(", ") };
      if (name === "head") {
        const count = words.find((word, index) => index > 0 && (/^-\d+$/.test(word) || (words[index - 1] === "-n" && /^\d+$/.test(word))));
        if (count) Object.assign(result, { lineStart: 1, lineEnd: Number(count.replace("-", "")) });
      }
      return result;
    }
    if (name === "rg" && words.includes("--files")) return { kind: "list", target: args.join(", ") || "." };
    if (SEARCHERS.has(name) || (name === "git" && words[1] === "grep")) {
      const values = name === "git" ? positional(words.slice(1)) : args;
      const explicit = words.indexOf("-e");
      const pattern = explicit > 0 ? words[explicit + 1] : values[0];
      const paths = explicit > 0 ? values : values.slice(1);
      if (pattern !== undefined) return { kind: "search", target: pattern, ...(paths.length ? { scope: paths.join(", ") } : {}) };
    }
    if (LISTERS.has(name)) {
      if (name === "find") {
        const named = words.findIndex(word => ["-name", "-iname", "-path", "-ipath"].includes(word));
        const firstOption = words.findIndex((word, index) => index > 0 && word.startsWith("-"));
        const roots = words.slice(1, firstOption > 0 ? firstOption : words.length);
        if (named > 0 && words[named + 1]) return { kind: "list", target: words[named + 1], ...(roots.length ? { scope: roots.join(", ") } : {}) };
        return { kind: "list", target: roots.join(", ") || "." };
      }
      return { kind: "list", target: args.join(", ") || "." };
    }
    if (name === "git") return { kind: "git", target: runTarget };
    if (isTestCommand(words)) return { kind: "test", target: runTarget };
    return { kind: "run", target: runTarget };
  }

  /** Per-file sections of a git diff, so each changed file gets its own row. */
  function splitDiff(diff) {
    const files = [];
    let current;
    for (const line of String(diff || "").split("\n")) {
      if (line.startsWith("diff --git ")) {
        const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
        current = { path: match ? match[2] : line.slice(11), additions: 0, deletions: 0, lines: [line] };
        files.push(current);
        continue;
      }
      if (!current) continue;
      current.lines.push(line);
      if (line.startsWith("+") && !line.startsWith("+++")) current.additions++;
      else if (line.startsWith("-") && !line.startsWith("---")) current.deletions++;
    }
    return files.map(file => ({ path: file.path, additions: file.additions, deletions: file.deletions, diff: file.lines.join("\n") }));
  }

  /** Host plus the first and last path segments of a URL. */
  function pageTarget(value) {
    try {
      const url = new URL(String(value));
      const parts = url.pathname.split("/").filter(Boolean);
      const path = parts.length > 3 ? "/" + parts[0] + "/…/" + parts.slice(-2).join("/") : url.pathname === "/" ? "" : url.pathname;
      return url.host + path;
    } catch {
      return String(value || "");
    }
  }

  function stripAnsi(text) {
    return String(text || "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
  }

  function meaningfulLines(text) {
    return stripAnsi(text).split("\n").map(line => line.trim()).filter(Boolean);
  }

  const DIAGNOSTIC = /(?:\b[\w.]*Error\s*:|\b(?:error|exception|fatal|failed|failure)\b|\b(?:no such file or directory|permission denied|command not found|no module named|cannot (?:open|access))\b)/i;
  /** Prefer diagnostics over file contents printed after a command failed. */
  function errorLine(event) {
    // A provider may report the whole output as the error (observed 2026-12-03: a README printed before "command not
    // found"); its diagnostic line, not the first printed line, says why the row failed.
    const reported = meaningfulLines(event.error).filter(line => !/^Exit code \d+$/.test(line));
    const reportedDiagnostic = reported.length > 1 ? reported.filter(line => DIAGNOSTIC.test(line)) : [];
    if (reportedDiagnostic.length) return reportedDiagnostic[reportedDiagnostic.length - 1];
    if (reported.length) return reported[0];
    const outcome = globalThis.agentFactoryExecutionReferences?.commandOutcome?.(event);
    if (outcome?.detail) return outcome.detail;
    const output = meaningfulLines(event.output);
    // Mixed output can contain a shell error followed by a successfully read JSON
    // file. Its closing brace (or a property) is not an explanation of the failure.
    const isContent = line => /[\p{L}\p{N}]/u.test(line) && !/^["'].*["']\s*:/.test(line);
    const diagnostic = output.filter(line => isContent(line) && DIAGNOSTIC.test(line));
    if (diagnostic.length) return diagnostic[diagnostic.length - 1];
    const last = output[output.length - 1];
    return last && isContent(last) ? last : "";
  }

  function outputResult(kind, event) {
    if (event.phase === "started" || typeof event.output !== "string") return undefined;
    const lines = meaningfulLines(event.output);
    if (kind === "search") {
      const found = /^Found (\d+) (file|files|line|lines|match|matches|occurrence|occurrences)\b/i.exec(lines[0] || "");
      if (found) return { key: /^file/i.test(found[2]) ? "diff.files" : "activity.result.matches", values: [Number(found[1])] };
      if (lines.length && lines.every(line => /^(?:[^\s:][^:]*:)?\d+[:-]/.test(line))) return { key: "activity.result.matches", values: [lines.length] };
    }
    if (kind === "list") {
      if (/^No (files|matches) found/i.test(lines[0] || "")) return { key: "activity.result.items", values: [0] };
      return { key: "activity.result.items", values: [lines.filter(line => !/^total \d+$/.test(line)).length] };
    }
    if (kind === "read") return lines.length ? { key: "activity.result.lines", values: [stripAnsi(event.output).replace(/\n$/, "").split("\n").length] } : undefined;
    return lines.length ? { key: "activity.result.output", values: [lines.length] } : undefined;
  }

  // Agent Factory utility commands (lessons, help, environment checks, unidentified requests) are ordinary
  // rows; only managed agent runs keep cards. Each recognized script names its purpose beside the result.
  const FACTORY_ACTIONS = { doctor: "ui.check.execution.environment", capabilities: "ui.check.supported.features", submit: "ui.submit.task",
    send: "ui.send.follow.up", status: "ui.check.task.status", result: "ui.read.task.result", start: "ui.start.task", cancel: "ui.cancel",
    reconcile: "ui.reconcile.work", "recover-receipt": "ui.recover.run" };
  const LESSON_ACTIONS = new Set(["retrieve", "record", "resolve", "audit", "apply"]);

  function factoryScripts(event) {
    const references = globalThis.agentFactoryExecutionReferences;
    if (!references) return [];
    const structured = references.runtimeScripts(event.output);
    return structured.length ? structured : references.scriptInvocations(event.text);
  }

  function factoryLabel(script) {
    if (script.help) return script.script === "loop.py" && script.action === "start" ? "activity.factory.help.start" : "activity.factory.help.title";
    if (script.skill === "agent" && ["exec.py", "loop.py"].includes(script.script) && Object.hasOwn(FACTORY_ACTIONS, script.action)) return FACTORY_ACTIONS[script.action];
    if (script.script === "lessons.py" && LESSON_ACTIONS.has(script.action)) return "activity.factory.lessons." + script.action;
    return undefined;
  }

  function webTitles(key) {
    const message = globalThis.AgentFactoryI18n?.messages?.[key];
    return message ? Object.values(message) : [];
  }

  /** Display model for one activity event: one row, or one row per changed file. */
  function describe(event) {
    const base = { phase: globalThis.AgentFactoryRunStatus.eventPhases.includes(event.phase) ? event.phase : "started" };
    const provided = KINDS.has(event.kind) ? event.kind : undefined;
    const lines = Number.isInteger(event.lineStart) && event.lineStart > 0
      ? { lineStart: event.lineStart, lineEnd: Number.isInteger(event.lineEnd) && event.lineEnd >= event.lineStart ? event.lineEnd : undefined } : {};
    if (event.category === "file") {
      const files = base.phase === "started" ? [] : splitDiff(event.diff);
      if (!files.length) return [{ ...base, key: "0", kind: "edit", target: event.text || "", path: true, detail: event.diff ? "diff" : "text", diff: event.diff }];
      return files.map((file, index) => ({ ...base, key: String(index), kind: "edit", target: file.path, path: true, detail: "diff",
        diff: file.diff, stats: { additions: file.additions, deletions: file.deletions } }));
    }
    if (provided === "think") return [{ ...base, key: "0", kind: "think", target: "", detail: event.summary ? "summary" : undefined }];
    if (event.category === "command") {
      const skills = globalThis.agentFactoryExecutionReferences?.skillDocuments?.(event.text) || [];
      if (skills.length) {
        return [{ ...base, key: "0", kind: "skill", target: skills.map(item => item.skill).join(", "), detail: "command",
          result: { text: [...new Set(skills.map(item => item.document))].join(", ") } }];
      }
      const scripts = factoryScripts(event);
      const labels = [...new Set(scripts.map(factoryLabel).filter(Boolean))].map(key => ({ key, values: [] }));
      // Factory runtime JSON can report an error even when the shell exited cleanly.
      const phase = scripts.length && globalThis.agentFactoryExecutionReferences.commandOutcome(event).status === "failed" ? "failed" : base.phase;
      const classified = classifyCommand(event.text);
      const kind = provided || classified.kind;
      const sameAction = classified.kind === kind;
      const raw = event.target || classified.target;
      const target = kind === "search" ? "\"" + raw + "\"" : raw;
      const range = lines.lineStart ? lines : sameAction && classified.lineStart ? { lineStart: classified.lineStart, lineEnd: classified.lineEnd } : {};
      const scope = event.scope || (sameAction ? classified.scope : undefined);
      const exit = Number.isInteger(event.exitCode) && event.exitCode !== 0 ? { key: "activity.result.exit", values: [event.exitCode] } : undefined;
      const result = range.lineStart
        ? range.lineEnd && range.lineEnd !== range.lineStart ? { key: "activity.result.lines.range", values: [range.lineStart, range.lineEnd] }
          : { key: "activity.result.lines.from", values: [range.lineStart] }
        : outputResult(kind, event);
      const parts = [...labels, exit, result].filter(Boolean);
      return [{ ...base, phase, key: "0", kind, target, scope, path: ["read", "list"].includes(kind) && !scope, detail: "command",
        result: parts.length > 1 ? parts : parts[0] }];
    }
    // Tools: web search, page, provider read/search/list tools and connected tools.
    const legacyTool = /^([A-Za-z0-9_.-]+)\/([^\s/]+)$/.exec(event.text || "");
    const isWebSearch = webTitles("ui.web.search").includes(event.title);
    const isPage = webTitles("ui.web.page.open").includes(event.title) || (!provided && /^https?:\/\/\S+$/.test(event.text || ""));
    const kind = provided || (isPage ? "page" : isWebSearch ? "web" : legacyTool && LEGACY_TOOL_KINDS[legacyTool[2]]) || "tool";
    if (kind === "web" || kind === "page") {
      const raw = event.target || event.text || "";
      return [{ ...base, key: "0", kind, target: kind === "page" ? pageTarget(raw) : raw.split("\n").join(" · "), argument: event.scope, detail: "text" }];
    }
    if (kind === "tool") {
      const identity = legacyTool ? legacyTool[1] + " · " + legacyTool[2] : event.text || "";
      return [{ ...base, key: "0", kind, target: identity, argument: event.scope, detail: "text" }];
    }
    // A provider read/search/list tool: its arguments name the target; legacy history only had the tool name.
    const range = lines.lineStart ? lines : {};
    const result = range.lineStart
      ? range.lineEnd && range.lineEnd !== range.lineStart ? { key: "activity.result.lines.range", values: [range.lineStart, range.lineEnd] }
        : { key: "activity.result.lines.from", values: [range.lineStart] }
      : outputResult(kind, event);
    const target = event.target ? kind === "search" ? "\"" + event.target + "\"" : event.target : legacyTool ? legacyTool[2] : event.text || "";
    return [{ ...base, key: "0", kind, target, scope: event.scope, path: Boolean(event.target) && kind !== "search" && !event.scope,
      detail: "text", result }];
  }

  /** The separate paths of a path or scope list; commands join several files with ", ". */
  function splitPaths(value) {
    return String(value || "").split(", ").filter(Boolean);
  }

  function pathSegments(path) {
    return String(path).split("/").filter(Boolean);
  }

  /**
   * Short label for each path: its last segment, plus as many parent directories as needed
   * to tell it apart from other paths in the same group that end the same way.
   */
  function shortPaths(paths, peers = paths) {
    const others = [...new Set(peers.map(String))];
    return paths.map(function (path) {
      const segments = pathSegments(path);
      if (!segments.length) return String(path);
      let count = 1;
      for (const other of others) {
        if (other === String(path)) continue;
        const theirs = pathSegments(other);
        let shared = 0;
        while (shared < segments.length && shared < theirs.length && segments[segments.length - 1 - shared] === theirs[theirs.length - 1 - shared]) shared++;
        count = Math.max(count, shared + 1);
      }
      return segments.slice(-Math.min(count, segments.length)).join("/");
    });
  }

  function durationText(ms, t) {
    if (!(ms >= 0)) return "";
    if (ms < 1000) return t("activity.duration.ms", Math.round(ms));
    const seconds = ms / 1000;
    if (seconds < 10) return t("duration.seconds", (Math.round(seconds * 10) / 10).toFixed(1));
    if (seconds < 60) return t("duration.seconds", Math.round(seconds));
    const whole = Math.round(seconds);
    if (whole < 3600) return t("duration.minutes", Math.floor(whole / 60), whole % 60);
    return t("duration.hours", Math.floor(whole / 3600), Math.floor(whole % 3600 / 60), whole % 60);
  }

  /**
   * One activity event as a single line, in the words of its timeline row: verb, target (path names only), scope,
   * result and duration. `full` names the full paths and the raw command for a tooltip. Several changed files share one line.
   */
  function headline(event, t) {
    const rows = describe(event);
    const row = rows[0];
    if (!row) return undefined;
    const verb = t("activity.verb." + row.kind + "." + row.phase);
    const targets = rows.map(item => item.target).filter(Boolean);
    const paths = row.path ? targets.flatMap(splitPaths) : [];
    const target = row.path ? shortPaths(paths).join(", ") : targets.join(", ");
    const scopes = splitPaths(row.scope);
    const scope = scopes.length ? t("activity.target.in", "", shortPaths(scopes).join(", ")).trim() : "";
    const results = (Array.isArray(row.result) ? row.result : row.result ? [row.result] : [])
      .map(part => part.key ? t(part.key, ...part.values) : part.text).filter(Boolean);
    const took = row.phase !== "started" && Number.isFinite(event.durationMs) ? durationText(event.durationMs, t) : "";
    const tail = [...results, took].filter(Boolean);
    const text = [verb, target, scope, row.argument].filter(Boolean).join(" ") + (tail.length ? " · " + tail.join(" · ") : "");
    const fullTarget = row.path ? paths.join(", ") : targets.join(", ");
    const fullScope = scopes.length ? t("activity.target.in", "", scopes.join(", ")).trim() : "";
    const raw = row.kind === "edit" || row.kind === "think" ? "" : String(event.text || "");
    const first = [verb, fullTarget, fullScope, row.argument].filter(Boolean).join(" ") + (tail.length ? " · " + tail.join(" · ") : "");
    const full = [first, raw && !fullTarget.split(", ").includes(raw) && raw !== fullTarget ? raw : ""].filter(Boolean).join("\n");
    return { kind: row.kind, phase: row.phase, text, full };
  }

  /**
   * The conversation's one time pattern (Orca chat match, stream lane, 2026-12-05): a short local time — with the date
   * when it is not today — and the full date and time for the accessible name and the tip. Returns undefined without a time.
   */
  function timeText(value, locale, now = Date.now()) {
    const ms = typeof value === "string" ? Date.parse(value) : value;
    if (!Number.isFinite(ms)) return undefined;
    const date = new Date(ms), format = timeFormats(locale);
    const today = date.toDateString() === new Date(now).toDateString();
    return { iso: date.toISOString(), short: (today ? format.clock : format.day).format(date), full: format.full.format(date) };
  }
  // One formatter set per language: a refresh formats every helper row and stamp (helper dock, 36 helpers measured).
  const timeFormatCache = new Map();
  function timeFormats(locale) {
    const key = locale || "";
    let formats = timeFormatCache.get(key);
    if (!formats) {
      const clock = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
      formats = { clock: new Intl.DateTimeFormat(locale, clock), day: new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", ...clock }),
        full: new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }) };
      timeFormatCache.set(key, formats);
    }
    return formats;
  }

  /**
   * `<time datetime>` showing the short time; screen readers read the full time (a visually hidden part), and the timeline's
   * row tip shows it on hover (activity-rows.js). Undefined without a time.
   */
  function timeStamp(value, locale, className = "stream-time") {
    const text = timeText(value, locale);
    if (!text) return undefined;
    const time = document.createElement("time");
    time.className = className;
    time.dateTime = text.iso;
    const shown = document.createElement("span");
    shown.setAttribute("aria-hidden", "true");
    shown.textContent = text.short;
    const full = document.createElement("span");
    full.className = "stream-time-full";
    full.textContent = text.full;
    time.append(shown, full);
    return time;
  }

  /**
   * The files one answer changed, from its run's file rows: { files: [{ path, additions?, deletions? }], count, additions,
   * deletions, measured }, or undefined when it changed none. A row's diff is the file against HEAD when the row was made
   * (runtime/runs/events.ts readGitDiff), so a file edited again counts once, with its latest row's lines. A row without a
   * diff names its files only (a file in another repository, say): it counts, its lines stay unknown, and the files its
   * text leaves out ("a, b and 3 more") count without a name.
   */
  function changeSummary(events) {
    const files = new Map(), unnamed = new Map();
    for (const event of events) {
      if (event?.category !== "file" || event.phase !== "completed") continue;
      const changed = splitDiff(event.diff);
      for (const file of changed) files.set(file.path, { path: file.path, additions: file.additions, deletions: file.deletions });
      if (!changed.length) namedFiles(event, files, unnamed);
    }
    const list = [...files.values()];
    const count = list.length + [...unnamed.values()].reduce((sum, value) => sum + value, 0);
    if (!count) return undefined;
    const measured = list.filter(file => file.additions !== undefined);
    return { files: list, count, measured: measured.length > 0,
      additions: measured.reduce((sum, file) => sum + file.additions, 0), deletions: measured.reduce((sum, file) => sum + file.deletions, 0) };
  }

  /** A row without a diff: the files its text names, and how many it leaves out, keyed by the text so a repeat counts once. */
  function namedFiles(event, files, unnamed) {
    const text = String(event.text || "");
    const more = / and (\d+) more$/.exec(text);
    if (more) unnamed.set(text, Number(more[1]));
    for (const path of splitPaths(more ? text.slice(0, more.index) : text)) if (!files.has(path)) files.set(path, { path });
  }

  globalThis.agentFactoryActivityRows = Object.freeze({ shellWords, shortCommand, classifyCommand, splitDiff, pageTarget, errorLine, describe, splitPaths, shortPaths, durationText, headline, timeText, timeStamp, changeSummary,
    // The glyph per row kind lives in the shared icon set (static/js/icon-set.js, 24-unit grid), read when a row is drawn:
    // the owner window loads that file after this one.
    get ICONS() { return globalThis.AgentFactoryIcons.activity; } });
})();
