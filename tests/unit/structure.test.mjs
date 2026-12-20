import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { runUiInNewContext } from "../support/ui-localization.mjs";
import { readChatSource, readChatStylesSync } from "../support/chat-source.mjs";
const nls = JSON.parse(await readFile(new URL("../../package.nls.json", import.meta.url), "utf8"));
const nlsKo = JSON.parse(await readFile(new URL("../../package.nls.ko.json", import.meta.url), "utf8"));

const packageJson = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
const template = await readFile(new URL("../../templates/chat.html", import.meta.url), "utf8");
const chatScript = await readChatSource();
const templateRenderer = await readFile(new URL("../../src/infrastructure/vscode/chat/panels/chat-template-renderer.ts", import.meta.url), "utf8");
const chatStyles = readChatStylesSync();
const runEvents = await readFile(new URL("../../src/infrastructure/agent-factory/runtime/runs/events.ts", import.meta.url), "utf8");
const runtimeProcess = await readFile(new URL("../../src/infrastructure/agent-factory/runtime/records/process.ts", import.meta.url), "utf8");
// The runtime client is split by feature (unit 30 마무리 lane 2); its checks read every client file.
const clientDirectory = new URL("../../src/infrastructure/agent-factory/runtime/client/", import.meta.url);
const agentClient = (await Promise.all((await readdir(clientDirectory)).filter(name => name.endsWith(".ts")).sort()
  .map(name => readFile(new URL(name, clientDirectory), "utf8")))).join("\n");
// The chat panel manager and the parts and module hosts its feature sections moved to (unit 30 lane 3).
const panelManager = (await Promise.all([
  "infrastructure/vscode/chat/panels/chat-panel-manager.ts", "infrastructure/vscode/chat/panels/features.ts",
  "infrastructure/vscode/chat/panels/control-center.ts", "infrastructure/vscode/chat/panels/messages.ts",
  "infrastructure/vscode/chat/panels/initialize.ts", "infrastructure/vscode/chat/sessions.ts", "infrastructure/vscode/chat/panel-opening.ts",
  "modules/helpers/host.ts", "modules/owners/session-models.ts", "modules/owners/session-actions.ts", "modules/conductor/chats.ts"
].map(path => readFile(new URL(`../../src/${path}`, import.meta.url), "utf8")))).join("\n");
const chatAttachments = await readFile(new URL("../../src/infrastructure/vscode/chat/chat-attachments.ts", import.meta.url), "utf8");
const queueHost = await readFile(new URL("../../src/modules/chat-queue/host.ts", import.meta.url), "utf8");
const syntaxHighlighter = await readFile(new URL("../../src/webview/syntax-highlighter.ts", import.meta.url), "utf8");
const loadingGallery = await readFile(new URL("../../templates/loading-animation-gallery.html", import.meta.url), "utf8");
const loadingGalleryStyles = await readFile(new URL("../../static/css/loading-animation-gallery.css", import.meta.url), "utf8");
const bootstrap = await readFile(new URL("../../src/core/bootstrap.ts", import.meta.url), "utf8");

test("extension runs in the workspace extension host", function () {
  assert.deepEqual(packageJson.extensionKind, ["workspace"]);
  assert.equal(packageJson.main, "./dist/extension.js");
});

test("loading animation gallery previews themed candidates from the command palette", function () {
  const command = packageJson.contributes.commands.find(function (item) {
    return item.command === "agentFactory.loadingAnimations.preview";
  });
  assert.equal(command.title, "%agentFactory.loadingAnimations.preview.title%");
  assert.equal(nls[command.title.slice(1, -1)], "Preview Loading Animations");
  assert.equal(nlsKo[command.title.slice(1, -1)], "로딩 애니메이션 미리보기");
  assert.match(bootstrap, /command\("agentFactory\.loadingAnimations\.preview"/);
  assert.match(loadingGallery, /class="sample-card/g);
  assert.match(loadingGallery, /id="motion-toggle"/);
  assert.match(loadingGalleryStyles, /var\(--vscode-editor-background/);
  assert.match(loadingGalleryStyles, /prefers-reduced-motion: reduce/);
});

test("chat is restored as an editor webview panel", function () {
  assert.ok(packageJson.activationEvents.includes("onWebviewPanel:agentFactory.mainChat"));
});

test("main chat can be added from the editor tab context menu", function () {
  const items = packageJson.contributes.menus["editor/title/context"];
  assert.ok(items.some(function (item) {
    return item.command === "agentFactory.mainChat.open";
  }));
});

test("an active main chat exposes an add button in the editor title", function () {
  const items = packageJson.contributes.menus["editor/title"];
  const add = items.find(function (item) {
    return item.command === "agentFactory.mainChat.open";
  });
  assert.equal(add.when, "activeWebviewPanelId == agentFactory.mainChat");
  const command = packageJson.contributes.commands.find(function (item) {
    return item.command === "agentFactory.mainChat.open";
  });
  assert.equal(command.icon, "$(add)");
});

test("an active main chat other than the conductor can be renamed from the tab context menu", function () {
  const items = packageJson.contributes.menus["editor/title/context"];
  const rename = items.find(function (item) {
    return item.command === "agentFactory.mainChat.rename";
  });
  // The conductor chat's name is fixed (Human request 2026-10-20); the host sets this context for its tab.
  assert.equal(rename.when, "activeWebviewPanelId == agentFactory.mainChat && !agentFactory.conductorChatActive");
  const sidebar = packageJson.contributes.menus["view/item/context"];
  assert.equal(sidebar.find(item => item.command === "agentFactory.sidebar.rename").when, "view == agentFactory.agents && viewItem == agentFactoryAgent");
  for (const item of sidebar.filter(entry => ["agentFactory.sidebar.delete", "agentFactory.sidebar.move"].includes(entry.command))) {
    assert.equal(item.when, "view == agentFactory.agents && viewItem =~ /^agentFactory(Agent|Conductor)$/", "the conductor can still be moved or deleted");
  }
});

test("chat template uses external static assets and a nonce CSP with WebAssembly compilation", function () {
  assert.match(template, /Content-Security-Policy/);
  assert.match(template, /script-src 'nonce-\{\{nonce\}\}' 'wasm-unsafe-eval';/);
  assert.doesNotMatch(template, /'(?:unsafe-eval|unsafe-inline)'/);
  assert.match(template, /src="\{\{scriptUri\}\}"/);
  assert.match(template, /src="\{\{markdownScriptUri\}\}"/);
  // The 3.5 MB highlighter is not a page script: chat/syntax.js loads it with the page nonce on first need.
  assert.doesNotMatch(template, /\ssrc="\{\{syntaxScriptUri\}\}"/);
  assert.match(template, /<script nonce="\{\{nonce\}\}" src="\{\{chatModuleBaseUri\}\}\/chat\/syntax\.js" data-highlighter-src="\{\{syntaxScriptUri\}\}"><\/script>/);
  assert.match(template, /src="\{\{conductorArtUri\}\}"/);
  assert.match(template, /src="\{\{performerArtUri\}\}"/);
  assert.match(template, /href="\{\{styleUri\}\}"/);
  assert.doesNotMatch(template, /<style[ >]/);
});

test("session menu remains available without a composer session-load button", function () {
  const actionsStartIndex = template.indexOf('class="composer-actions-start"');
  const sessionIndex = template.indexOf('id="session-menu"');
  const actionsEndIndex = template.indexOf('class="composer-actions-end ');
  assert.ok(actionsStartIndex > 0);
  assert.ok(sessionIndex > actionsStartIndex);
  assert.ok(sessionIndex < actionsEndIndex);
  assert.match(template, /id="session-menu"[^>]*role="listbox"/);
  assert.match(template, /id="session-list"/);
  assert.doesNotMatch(template, /id="session-button"/);
  assert.doesNotMatch(chatScript, /sessionButton|updateSessionControl/);
  assert.match(chatScript, /case "sessions\.open":[\s\S]*?openSessionMenu\(\)/);
  assert.doesNotMatch(template, /id="resume-button"/);
  assert.match(chatScript, /type: "sessions\.request"/);
  assert.match(chatScript, /type: "session\.select"/);
  assert.match(chatStyles, /\.session-item/);
  assert.doesNotMatch(chatStyles, /\.session-actions/);
});

test("user question picker lists prompts and jumps to the selected message", function () {
  assert.match(template, /id="question-button"[^>]*aria-controls="question-menu"/);
  assert.match(template, /id="question-button"[^>]*>[\s\S]*?<svg/);
  assert.match(template, /id="question-menu"[^>]*role="dialog"/);
  assert.match(template, /class="question-tabs"[^>]*role="tablist"/);
  assert.match(template, /id="question-tab-questions"[^>]*role="tab"[^>]*aria-selected="true"[^>]*aria-controls="question-panel-questions"/);
  assert.match(template, /id="question-tab-history"[^>]*role="tab"[^>]*aria-selected="false"[^>]*aria-controls="question-panel-history"/);
  assert.match(template, /id="question-panel-questions"[^>]*role="tabpanel"[^>]*aria-labelledby="question-tab-questions"/);
  assert.match(template, /id="question-panel-history"[^>]*role="tabpanel"[^>]*aria-labelledby="question-tab-history"/);
  assert.match(template, /id="question-list"/);
  assert.match(template, /id="conversation-history-list"/);
  assert.doesNotMatch(template, /<details id="conversation-history"/);
  assert.match(chatScript, /event\.type === "user"/);
  assert.match(chatScript, /jumpToEntry\(question\.id\)/);
  assert.match(chatScript, /target\.scrollIntoView\(\{ block: [^}]*"center" \}\)/);
  assert.match(chatScript, /target\.focus\(\{ preventScroll: true \}\)/);
  assert.match(chatStyles, /\.question-item/);
  assert.match(chatStyles, /\.question-tab-panel[^}]*overflow-y:\s*auto/);
  assert.match(chatStyles, /\.message-user\.message-jump-target/);
});

test("history and user question lists share one popup width", function () {
  assert.match(template, /id="session-menu" class="utility-list-menu session-menu"/);
  assert.match(template, /id="question-menu" class="utility-list-menu question-menu"/);
  assert.match(chatStyles, /\.utility-list-menu \{[\s\S]*width: min\(440px, calc\(100vw - 36px\)\);/);
});

test("composer keeps Fast inside agent settings and requests through prompt shortcuts", function () {
  assert.match(template, /id="model-button"/);
  assert.match(template, /id="model-menu"[^>]*role="dialog"/);
  assert.doesNotMatch(template, /id="submission-(?:menu|button)"/, "the former action menu is the built-in prompt shortcuts");
  assert.match(template, /id="prompt-shortcut-menu"/);
  assert.doesNotMatch(template, /id="(?:reasoning|execution-mode)-button"/);
  // The former execution permission select is the composer's permission mode (design-main-chat 26).
  assert.doesNotMatch(chatScript, /select.dataset.setting = "permissions"|type: "execution\.select"/);
  assert.match(template, /id="permission-mode-control"[\s\S]*id="permission-mode-button"[\s\S]*id="permission-mode-menu"/);
  assert.match(chatScript, /type: "permission\.mode\.select", mode/);
  assert.match(template, /id="fast-mode-button"/);
  assert.match(template, /id="agent-scope-parts"[\s\S]*id="agent-fast-setting"[\s\S]*id="fast-mode-button"/);
  assert.doesNotMatch(template, /id="goal-mode-button"/);
});

test("composer uses one SVG send button that becomes the stop control", function () {
  assert.match(template, /id="send-icon"/);
  assert.match(template, /id="stop-icon"/);
  assert.doesNotMatch(template, /id="stop-button"/);
  assert.match(chatScript, /sendButton\.classList\.toggle\("is-running"/);
});

test("composer submits active-run input to the host queue and retains the empty-composer stop control", function () {
  assert.doesNotMatch(chatScript, /state\.running \|\| !state\.capabilities/);
  assert.match(chatScript, /state\.running && !hasComposerContent\(\)/);
  assert.match(chatScript, /t\("ui\.add\.message\.to\.queue"\)/);
  assert.match(chatScript, /case "queue\.updated"/);
  assert.match(chatScript, /queue: t\("ui\.queue"\) \+ Math\.max/);
  assert.match(panelManager, /onQueueChanged: \(count\)/);
  assert.match(queueHost, /managed\.chatSendPreparation = sendPreparation\.then/);
});

test("image attachments render as previews inside the composer", function () {
  const composerIndex = template.indexOf('class="composer"');
  const attachmentsIndex = template.indexOf('id="attachment-list"');
  const promptIndex = template.indexOf('id="prompt"');
  assert.ok(attachmentsIndex > composerIndex);
  assert.ok(attachmentsIndex < promptIndex);
  assert.match(chatScript, /preview\.src = attachment\.previewUri/);
  assert.match(chatScript, /URL\.createObjectURL\(file\)/);
  assert.match(chatStyles, /\.attachment-image\s*\{/);
  assert.match(chatStyles, /\.attachment-preview\s*\{[^}]*object-fit: cover/);
  assert.match(chatAttachments, /previewUri: panel\.webview\.asWebviewUri\(uri\)\.toString\(\)/);
});

test("long pasted text becomes a real text-file attachment", function () {
  assert.match(chatScript, /longPasteThreshold = 8_000/);
  assert.match(chatScript, /event\.target === prompt && text\.length >= longPasteThreshold/);
  assert.match(chatScript, /type: "attachments\.createText", text/);
  assert.match(chatAttachments, /"pasted-text"/);
  assert.match(chatAttachments, /vscode\.workspace\.fs\.writeFile\(uri, contents\)/);
  assert.match(chatAttachments, /name: "Pasted text\.txt"/);
  // Attachments alone still count as content; secure key references now count too. The check lives in
  // chat/controls/composer-controls.js since unit 30 and reads the restored state through host.
  assert.match(chatScript, /function hasComposerContent\(\)[\s\S]*?return prompt\.value\.trim\(\)\.length > 0 \|\| (?:host\.)?state\.attachments\.length > 0 \|\|/);
  assert.match(template, /id="input-feedback"[^>]*role="alert"/);
});

test("status bar keeps the Work and Verification count selectable but off by default", function () {
  const defaults = packageJson.contributes.configuration.properties[
    "agentFactory.mainChat.statusItems"
  ].default;
  // Performer counts live in the control center (Human decision 2026-10-17, message 5fa1925a); account windows
  // replace context remaining by default (message a5c4ac86). Both stay selectable.
  assert.ok(!defaults.includes("agents"));
  assert.ok(defaults.includes("fiveHourRemaining") && defaults.includes("weeklyRemaining") && !defaults.includes("context"));
  for (const duplicate of ["model", "reasoning", "fast", "goal"]) {
    assert.ok(!defaults.includes(duplicate));
  }
  assert.match(chatScript, /case "context\.usage"/);
  assert.match(template, /id="status-catalog"/);
  assert.match(chatScript, /meter\.setAttribute\("role", "progressbar"\)/);
  assert.match(chatScript, /fill\.style\.width = remainingRatio \* 100 \+ "%"/);
  assert.match(chatScript, /fill\.dataset\.level = remainingRatio < 0\.1 \? "critical" : remainingRatio < 0\.3 \? "warning" : "healthy"/);
  assert.match(chatStyles, /\.context-token-meter/);
  assert.match(runEvents, /last_token_usage/);
  assert.match(runEvents, /model_context_window/);
  assert.match(runEvents, /readRateLimitWindow\(payload\.rate_limits, 7 \* 24 \* 60\)/);
  assert.match(runEvents, /readRateLimitWindow\(payload\.rate_limits, 5 \* 60\)/);
  // The count leads; pending decisions and failures follow it when present.
  assert.match(chatScript, /agents: main \? state\.workUnitsKnown \? \[t\("status\.agents", state\.workUnits\.workActive, state\.workUnits\.verificationActive\)/);
  assert.match(template, /id="agents-menu"[^>]*aria-label="Called work and verification agents"/);
  assert.match(chatScript, /type: "agents\.request"/);
  assert.match(chatScript, /type: "agent\.open", agentId: agent\.agentId/);
  assert.match(panelManager, /sharedRefresh\(connection\.client, agentId\)/);
  assert.match(panelManager, /listChildSessions\(sessionId\)/);
  // Every Main session of the chat is observed, never driven (Human report 2026-10-18).
  assert.match(panelManager, /advanceWorkflows\?\.\(sessionId, agents, false\)/);
  assert.match(panelManager, /onStatusObserved:[\s\S]*scheduleAgentList\(managed\)/);
  assert.match(panelManager, /AGENT_REFRESH_INTERVAL_MS = 2_000/);
  assert.match(panelManager, /AGENT_IDLE_VISIBLE_REFRESH_INTERVAL_MS = 5_000/);
  assert.match(panelManager, /AGENT_IDLE_HIDDEN_REFRESH_INTERVAL_MS = 15_000/);
  assert.doesNotMatch(panelManager, /catch \(error\) \{\s*await this\.post\(managed\.panel, \{ type: "agents\.list", agents: \[\] \}\)/);
  assert.match(panelManager, /actor: "human" as const/);
  assert.match(panelManager, /verifiedWorkRunId: managed\.state\.verifiedWorkRunId/);
  // A run without a child index has its children from the plugin's run records; no shell command is parsed (unit E7).
  assert.match(agentClient, /pluginProcess\("background\.py", \["helpers", "--agent", mainAgentId\]\)/);
  assert.doesNotMatch(agentClient, /shellCommandWords|child-agent-references/);
  assert.match(runtimeProcess, /"--verified-work-run-id"/);
});

test("composer settings persist and Goal is scoped to one submission", function () {
  assert.match(chatScript, /type: "composer\.settings"/);
  assert.match(chatScript, /saveComposerSettings\(\)/);
  assert.match(panelManager, /context\.globalState\.get\(COMPOSER_PREFERENCES_KEY\)/);
  assert.match(panelManager, /context\.globalState\.update\(COMPOSER_PREFERENCES_KEY/);
  assert.match(chatScript, /case "host\.initialize":[\s\S]*updateModeControls\(\);[\s\S]*renderTimeline\(\);/);
  assert.doesNotMatch(template, /id="goal-objective"/);
  assert.match(panelManager, /const goalObjective = goalMode \? text\.trim\(\) : undefined/);
  assert.doesNotMatch(panelManager, /goalObjective: execution\.taskMode/);
  // The composer settings message itself (saveComposerSettings), wherever the boot script's parts place it (unit 30).
  assert.match(chatScript, /type: "composer\.settings",[^}]*model: (?:host\.)?state\.model \|\| undefined,[^}]*reasoning: (?:host\.)?state\.reasoning \|\| undefined,[^}]*fastMode: (?:host\.)?state\.fastMode,\s*goalMode: false/);
});

test("running state appears above the composer in the accessible progress dock", function () {
  const runStatusIndex = template.indexOf('id="agent-progress"');
  const composerIndex = template.indexOf('class="composer"');
  assert.ok(runStatusIndex > 0);
  assert.ok(runStatusIndex < composerIndex);
  assert.match(template, /role="status"/);
  assert.match(template, /id="run-elapsed"/);
  assert.match(template, /class="composer-topline"><div class="agent-progress-dock"/);
  assert.match(template, /id="agent-progress"[^>]*aria-live="polite"[^>]*hidden/);
  assert.match(template, /id="run-status-label"/);
  // The composer send button is the single Main stop control; the task panel has no duplicate.
  assert.doesNotMatch(template, /id="run-stop-button"/);
  assert.match(chatScript, /aria-busy/);
  assert.match(chatScript, /formatElapsed/);
  assert.match(chatStyles, /\.run-status/);
  assert.doesNotMatch(template, /run-status-marker/);
  assert.doesNotMatch(chatStyles, /\.run-status-marker/);
  assert.match(chatStyles, /@keyframes run-status-text-scan\s*\{[\s\S]*?from\s*\{\s*background-position: 100% 0;[\s\S]*?to\s*\{\s*background-position: 0% 0;/);
  assert.match(chatStyles, /\.run-status-label\s*\{[^}]*background-size: 300% 100%;[^}]*background-repeat: no-repeat;/);
  assert.match(template, /class="run-status-copy"[\s\S]*run-status-label[\s\S]*run-status-meta/);
  assert.match(chatStyles, /\.run-status\.is-running\s*\{[^}]*--run-status-active-color: var\(--vscode-textLink-foreground, var\(--vscode-progressBar-background, var\(--vscode-focusBorder, var\(--af-color-accent\)\)\)\)[^}]*--run-status-text-color: var\(--run-status-active-color\)/);
  assert.match(chatStyles, /\.run-status-label\s*\{[^}]*color: var\(--run-status-text-color\)[^}]*background-clip: text/);
  // The shimmer runs only while Main is observed running; the base label stays still.
  const baseLabelRules = [...chatStyles.matchAll(/(?:^|\n)\.run-status-label\s*\{([^}]*)\}/g)];
  assert.ok(baseLabelRules.length > 0);
  // Reduced-motion rules may disable motion; no unqualified label rule starts it.
  for (const [, declarations] of baseLabelRules) assert.doesNotMatch(declarations, /animation\s*:(?!\s*none\b)/);
  assert.match(chatStyles, /\.agent-progress\.is-progressing \.run-status-label\s*\{\s*animation: run-status-text-scan/);
  assert.match(chatStyles, /\.agent-progress\.is-progressing \.run-status-pulse::before[\s\S]*?animation: run-status-dot-ripple/);
  assert.match(chatStyles, /var\(--run-status-text-color\) 42%,[\s\S]*var\(--run-status-scan-color, color-mix\(in srgb, var\(--run-status-text-color\) 70%, var\(--af-chat-background\)\)\) 50%,[\s\S]*var\(--run-status-text-color\) 58%/);
  for (const [, declarations] of baseLabelRules) assert.doesNotMatch(declarations, /ansiCyan|#94e2d5/);
  assert.doesNotMatch(chatStyles.match(/\.run-status-copy\s*\{[^}]*\}/)[0], /animation|transparent|background-image/);
  assert.match(chatStyles, /\.run-status-meta\s*\{[^}]*color: var\(--run-status-text-color\)/);
  assert.match(chatStyles, /prefers-reduced-motion: reduce\)\s*\{\s*\.agent-progress\.is-progressing \.run-status-label \{ animation: none; \}/);
  assert.match(chatStyles, /prefers-reduced-motion: reduce\)[^@]*\.run-status-pulse::before, \.run-status-pulse::after \{ animation: none !important; \}/);
  assert.match(chatStyles, /prefers-reduced-motion: reduce\)[^@]*\.run-status-pulse::before, \.run-status-pulse::after \{ content: none !important;\s*\}/);
  assert.doesNotMatch(chatStyles, /\.run-status::after/);
  assert.doesNotMatch(chatStyles, /\.message-running/);
  assert.match(chatScript, /runPanelExpanded: saved\?\.runPanelExpanded === true/);
});

test("runtime status stays in the loader while concrete activity updates the timeline", function () {
  assert.match(chatScript, /case "run\.progress":[\s\S]*state\.runProgress = message\.text/);
  // The timeline helpers are reached through the timeline feature instance (chat/timeline/timeline.js, unit E4).
  assert.match(chatScript, /case "run\.activity":[\s\S]*chatTimeline\.upsertActivity\(message\.id, message\.category, message\.phase, message\.text, message\.diff, message\.title, message\.output, chatTimeline\.activityDetails\(message\)\)/);
  assert.match(chatScript, /indexedTimeline\(\)\.activities\.get\(id\)/);
  assert.match(chatStyles, /\.message-activity/);
  // The run status line is in chat/runs/progress-line.js since unit 30 and reads the restored state through host.
  assert.match(chatScript, /runStatusLabel\.textContent = (?:host\.)?state\.cancellationRequested \? t\("ui\.cancellation\.requested"\) : localizedText\((?:host\.)?state\.runProgress, (?:host\.)?state\.runProgressLocalization\) \|\| t\("ui\.working"\)/);
});

test("commands, file changes, tools, and assistant responses have distinct presentation", function () {
  assert.match(chatScript, /chatActivityRows\.render\(content, event\)/);
  assert.match(chatScript, /verb\(row\)/);
  assert.doesNotMatch(chatScript, /event\.type === "assistant" \? "Response"/);
  assert.doesNotMatch(chatScript, /return "Bash"/);
  assert.match(chatScript, /renderTerminalCommand\(detail, event\.text, event\.phase\)/);
  assert.match(chatStyles, /\.message-activity-command \.message-content[\s\S]*font-family/);
  assert.doesNotMatch(chatStyles, /\.message-activity-command\s*\{[^}]*(?:border|background):/);
  assert.match(chatStyles, /\.git-diff-overview/);
  assert.doesNotMatch(chatStyles, /\.message-activity-file\s*\{[^}]*(?:border|background):/);
  assert.doesNotMatch(chatScript, /return "Runtime records"/);
  assert.match(chatStyles, /\.message-activity-tool/);
  assert.doesNotMatch(chatStyles, /\.message-activity-tool\s*\{[^}]*(?:border|background):/);
  assert.match(chatStyles, /\.message-activity \.message-kind/);
  assert.doesNotMatch(chatStyles, /\.message-assistant\s*\{[^}]*border-left/);
  assert.doesNotMatch(chatStyles, /\.message-activity\s*\{[^}]*border-left/);
  assert.doesNotMatch(chatStyles, /\.message-activity \.message-content::before/);
});

test("recognized read commands use concise activity labels instead of Bash text", function () {
  assert.match(chatScript, /skillDocuments\?\.\(event\.text\)/);
  assert.match(chatScript, /message\.title\.length <= 200/);
  assert.doesNotMatch(runEvents, /return truncate\(summary, 140\)/);
  assert.match(runEvents, /return summary\.trim\(\) \|\| undefined/);
  assert.match(runEvents, /title === "Read run request"/);
  assert.match(runEvents, /return \[statusUpdate\(localize\("ui\.main\.agent\.is\.analyzing\.the\.request"\)\)\]/);
  assert.match(runEvents, /return "Read run result"/);
  assert.match(chatScript, /context\.title = command/);
  assert.match(chatScript, /text\.append\(context\);[\s\S]*container\.append\(row\);[\s\S]*return;/);
});

test("adjacent reads of the same skill or run document collapse into one activity", function () {
  assert.match(chatScript, /timeline: chatTimeline\.collapseAdjacentReads\(chatTimeline\.collapseCancellationNotices\(Array\.isArray\(saved\?\.timeline\)/);
  assert.match(chatScript, /normalizeSavedReadActivity\(savedEvent\)/);
  assert.match(chatScript, /event\?\.title === "Read run request"/);
  assert.match(chatScript, /return \{ \.\.\.event, title: "Read run result" \}/);
  assert.match(chatScript, /sameReadActivity\(previous, incoming\)/);
  assert.match(chatScript, /isReadActivityTitle\(left\.title\)/);
  assert.match(chatScript, /left\.title === right\.title/);
});

test("read activities visibly distinguish in-progress and completed phases", function () {
  assert.match(chatScript, /readActivityDisplayTitle\(title, phaseValue\)/);
  const source = chatScript.slice(chatScript.indexOf('  function readActivityDisplayTitle('), chatScript.indexOf('  function createCommandOutput('));
  const render = runUiInNewContext(source + '\nreadActivityDisplayTitle;', {});
  assert.equal(render('Read Skill · example', 'started'), 'Reading Skill · example');
  assert.equal(render('Read Skill · example', 'completed'), 'Read Skill · example');
  assert.equal(render('Read run result', 'started'), 'Reading run result');
  assert.equal(render('Read run result', 'completed'), 'Read run result');
  assert.equal(render('opaque command title', 'started'), 'opaque command title');
});

test("activity completion uses accessible success and failure dots instead of text labels", function () {
  assert.match(chatScript, /message-phase-" \+ \(phaseValue \|\| "started"\)/);
  assert.match(chatScript, /overview\.append\(createActivityPhase\(phaseValue\)\)/);
  assert.match(chatScript, /stateMark\(\{ kind: running \? "working" : state \}\)/);
  assert.match(chatScript, /phase\.setAttribute\("aria-label", activityPhaseAccessibleLabel\(phaseValue\)\)/);
  assert.doesNotMatch(chatScript, /return "Completed"/);
  assert.match(chatStyles, /\.message-phase\s*\{[^}]*width: 2ch[^}]*height: 1\.5em/);
  assert.match(chatScript, /createElementNS\("http:\/\/www\.w3\.org\/2000\/svg", "circle"\)/);
  assert.match(chatStyles, /\.message-phase-failed\s*\{[^}]*af-cli-failure/);
});

test("terminal commands show three lines before offering an accessible command expansion", function () {
  assert.match(chatScript, /renderTerminalCommand\(detail, event\.text, event\.phase\)/);
  assert.match(chatScript, /prompt\.textContent = phaseValue === "failed" \? t\("ui\.failed\.0f4f56"\) : phaseValue === "completed" \? t\("ui\.ran"\) : t\("ui\.running"\)/);
  assert.match(chatScript, /row\.append\(createActivityPhase\(phaseValue\), text\)/);
  assert.match(chatScript, /updates\.push\(\[toggle, text\.scrollHeight <= text\.clientHeight \+ 1\]\)/);
  assert.match(chatScript, /commandDisclosureObserver = new ResizeObserver\(function \(\) \{[\s\S]*?scheduleCommandDisclosureMeasurement\(\)/);
  assert.match(chatScript, /toggle\.setAttribute\("aria-label", t\("ui\.expand\.full\.command"\)\)/);
  assert.match(chatScript, /toggle\.setAttribute\("aria-expanded", String\(expanded\)\)/);
  assert.match(chatScript, /togglePath\.setAttribute\("d", "m4 6 4 4 4-4"\)/);
  assert.match(chatStyles, /\.bash-command-text\s*\{[^}]*max-height: calc\(1\.5em \* 3\)/);
  assert.match(chatStyles, /\.bash-command-text\.is-expanded\s*\{[^}]*max-height: none/);
  assert.match(chatStyles, /\.bash-command-toggle\s*\{[^}]*display: grid[^}]*margin: 3px 0 0 2ch/);
  assert.match(chatStyles, /\.bash-command-toggle\[hidden\]\s*\{[^}]*display: none/);
  assert.doesNotMatch(chatStyles.match(/\.bash-command-toggle\s*\{[^}]*\}/)[0], /position: absolute|linear-gradient/);
  assert.match(chatStyles, /\.bash-command-toggle\.is-expanded svg\s*\{[^}]*rotate\(180deg\)/);
});

test("terminal commands and extension-aware diffs use VS Code TextMate highlighting", function () {
  assert.equal(packageJson.dependencies.shiki, "^4.4.3");
  assert.match(syntaxHighlighter, /createHighlighterCore/);
  assert.match(syntaxHighlighter, /createOnigurumaEngine/);
  assert.match(syntaxHighlighter, /@shikijs\/themes\/catppuccin-mocha/);
  assert.match(syntaxHighlighter, /@shikijs\/themes\/catppuccin-latte/);
  assert.match(syntaxHighlighter, /"\.tsx": "tsx"/);
  assert.match(syntaxHighlighter, /"\.py": "python"/);
  assert.match(chatScript, /applySyntaxHighlighting\(commandCode, command, "bash"\)/);
  assert.match(chatScript, /highlighter\.languageForPath\(item\.path\)/);
  // The diff view keeps the +/- sign in its own column, so the highlighted tokens replace only the line's source text.
  assert.match(chatScript, /renderHighlightedTokens\(element, tokens\)/);
  assert.match(chatScript, /span\.textContent = token\.content/);
});

test("Git changes render one bounded unified diff view with file statistics", function () {
  assert.match(chatScript, /renderGitDiff\(detail, row\.diff, row\.target, event\.phase\)/);
  assert.match(chatScript, /t\("ui\.edited"\) \+ \(files\.length === 1 \? files\[0\]\.path/);
  // The opened activity row is the one fold, so the diff view is not a second <details> inside it.
  assert.match(chatScript, /view\.className = "git-diff-view"/);
  assert.doesNotMatch(chatScript, /git-diff-preview/);
  assert.match(chatScript, /header\.className = "git-diff-line git-diff-hunk"/);
  assert.match(chatStyles, /\.git-diff-view \{[^}]*max-height: min\(24em, 50vh\);[^}]*overflow: auto;/);
  assert.match(chatStyles, /\.git-diff-addition/);
  assert.match(chatStyles, /\.git-diff-deletion/);
  assert.match(chatStyles, /\.git-diff-hunk/);
});

test("every chat feature module is loaded before chat.js and installed once", async function () {
  // Maestro and Notes are control center modules (Notes moved there with its button); that template loads them.
  const controlCenter = await readFile(new URL("../../templates/control-center.html", import.meta.url), "utf8");
  // The conductor center is split in four scripts (unit E8): projections, 작업 흐름, 작업자 보기 and the view itself.
  const centerModules = ["conductor/center-model.js", "conductor/flow-view.js", "conductor/workers-view.js", "conductor/maestro.js"];
  for (const name of centerModules) assert.ok(controlCenter.includes(`src="{{chatModuleBaseUri}}/chat/${name}"`), name + " is loaded by the control center");
  // Notes moved to control/notes/ (unit E10): its attachments part loads first and the screen script creates it.
  const notesScripts = ["control/notes/attachments.js", "control/notes/notes.js"].map(name => controlCenter.indexOf(`src="{{chatModuleBaseUri}}/${name}"`));
  assert.ok(notesScripts[0] > 0 && notesScripts[1] > notesScripts[0], "the notes scripts are loaded by the control center in order");
  // A feature folder (chat/<feature>/, e.g. chat/panels/) holds scripts of one feature; each still defines its own object.
  // A shared model script loads before chat.js too but installs no feature: the activity model the timeline's rows, the
  // conductor board and the owner window read (globalThis.agentFactoryActivityRows, split off at unit E4).
  const sharedModels = ["timeline/activity-model.js"];
  // The model menu order (unit E5 moved it beside the composer settings) is a shared helper, not a feature.
  // The task list and an answer's changed files (design-main-chat 29.2–29.3) are shared components the timeline, the
  // decisions and the helper dock draw with (globalThis.AgentFactoryTodoList, globalThis.AgentFactoryRunChanges).
  const helpers = ["composer-settings/model-order.js", "runs/todo-list.js", "runs/run-changes.js"];
  const modules = (await readdir(new URL("../../static/js/chat/", import.meta.url), { recursive: true })).map(name => String(name).split("\\").join("/"))
    .filter(name => name.endsWith(".js") && !centerModules.includes(name));
  assert.ok(modules.length > 0);
  const chatIndex = template.indexOf('src="{{scriptUri}}"');
  for (const name of modules) {
    const tagIndex = template.indexOf(`src="{{chatModuleBaseUri}}/chat/${name}"`);
    assert.ok(tagIndex > 0 && tagIndex < chatIndex, name + " must load before chat.js");
    if (helpers.includes(name)) continue;
    if (sharedModels.includes(name)) {
      assert.ok(tagIndex < template.indexOf(`src="{{chatModuleBaseUri}}/chat/${name.replace("-model.js", "-rows.js")}"`), name + " loads before its rows");
      continue;
    }
    const feature = name.split("/").at(-1).slice(0, -3).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
    assert.equal(chatScript.split(`globalThis.AgentFactoryChat.${feature} = function (host)`).length, 2, name + " defines its feature");
    assert.equal(chatScript.split(`globalThis.AgentFactoryChat.${feature}({`).length, 2, name + " is installed once");
  }
  assert.match(templateRenderer, /"\{\{chatModuleBaseUri\}\}": webview\.asWebviewUri\(vscode\.Uri\.joinPath\(this\.extensionUri, "static", "js"\)\)/);
});

test("every chat feature stylesheet is linked after chat.css", async function () {
  // A feature folder (chat/<feature>/, e.g. chat/timeline/) holds stylesheets of one feature.
  const sheets = (await readdir(new URL("../../static/css/chat/", import.meta.url), { recursive: true })).map(name => String(name).split("\\").join("/"))
    .filter(name => name.endsWith(".css") && name !== "maestro.css");
  assert.ok(sheets.length > 0);
  const baseIndex = template.indexOf('href="{{styleUri}}"');
  for (const name of sheets) {
    assert.ok(template.indexOf(`href="{{chatStyleBaseUri}}/chat/${name}"`) > baseIndex, name + " must be linked after chat.css");
  }
  assert.equal(template.split('href="{{chatStyleBaseUri}}/chat/').length - 1, sheets.length);
  assert.match(templateRenderer, /"\{\{chatStyleBaseUri\}\}": webview\.asWebviewUri\(vscode\.Uri\.joinPath\(this\.extensionUri, "static", "css"\)\)/);
});

test("assistant responses render safe local Markdown", function () {
  const markdownIndex = template.indexOf('src="{{markdownScriptUri}}"');
  const chatIndex = template.indexOf('src="{{scriptUri}}"');
  assert.ok(markdownIndex > 0);
  assert.ok(markdownIndex < chatIndex);
  assert.match(chatScript, /markdownit\(\{ html: false, linkify: true/);
  assert.match(chatScript, /chatMarkdown\.renderAssistantText\(content, /);
  // A streaming preview passes its stream as a fourth argument (block-by-block parsing).
  assert.match(chatScript, /renderAssistantMarkdown\(container, extracted\.text, environment[,)]/);
  assert.match(chatStyles, /\.markdown-body h1/);
  assert.match(chatStyles, /\.markdown-body pre code/);
  assert.doesNotMatch(chatScript, /innerHTML = event\.text/);
});

test("reasoning options match the installed runtime capability", function () {
  assert.match(chatScript, /reasoning: \["", "none", "low", "medium", "high", "xhigh", "max"\]/);
  assert.doesNotMatch(chatScript, /reasoning: \[[^\]]*"minimal"/);
});


test("control center assets belong to the separate window and use the shared theme", async () => {
  const center = await readFile(new URL("../../templates/control-center.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../../static/js/boot/control-center.js", import.meta.url), "utf8");
  assert.ok(center.indexOf('/chat/conductor/maestro.js') < center.indexOf('/boot/control-center.js'));
  for (const part of ["center-model.js", "flow-view.js", "workers-view.js"]) {
    assert.ok(center.indexOf('/chat/conductor/' + part) < center.indexOf('/chat/conductor/maestro.js'), part + " loads before the view that uses it");
  }
  assert.match(center, /href="\{\{chatStyleBaseUri\}\}\/chat\/maestro.css"/);
  assert.match(center, /href="\{\{styleUri\}\}"/);
  assert.match(script, /AgentFactoryChat.maestro\(/);
  assert.doesNotMatch(template, /maestro.css|maestro.js|id="maestro-center"/);
});


test("both + buttons add soloists and the project conductor uses a stateful ON/OFF command", () => {
  const open = packageJson.contributes.commands.find(item => item.command === "agentFactory.mainChat.open");
  assert.equal(nlsKo[open.title.slice(1, -1)], "단독자 추가");
  for (const menu of ["editor/title", "view/title"]) {
    assert.ok(packageJson.contributes.menus[menu].some(item => item.command === open.command));
  }
  const toggle = packageJson.contributes.commands.find(item => item.command === "agentFactory.mainChat.toggleConductor");
  const on = packageJson.contributes.commands.find(item => item.command === "agentFactory.mainChat.toggleConductorOff");
  assert.equal(nlsKo[toggle.title.slice(1, -1)], "지휘자 OFF");
  assert.equal(nlsKo[on.title.slice(1, -1)], "지휘자 ON");
  const offEntry = packageJson.contributes.menus["view/title"].find(item => item.command === toggle.command);
  const onEntry = packageJson.contributes.menus["view/title"].find(item => item.command === on.command);
  assert.equal(offEntry.when, "view == agentFactory.agents && !agentFactory.conductorEnabled");
  assert.equal(onEntry.when, "view == agentFactory.agents && agentFactory.conductorEnabled");
  assert.equal(offEntry.group, onEntry.group, "one position, with mutually exclusive states");
  assert.match(bootstrap, /command\("agentFactory\.mainChat\.toggleConductor", \(\) => container\.chatPanels\.setConductorEnabled\(true\)\)/);
  assert.match(bootstrap, /command\("agentFactory\.mainChat\.toggleConductorOff", \(\) => container\.chatPanels\.setConductorEnabled\(false\)\)/);
});
