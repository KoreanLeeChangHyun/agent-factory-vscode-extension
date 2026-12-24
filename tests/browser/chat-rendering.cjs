const { artifactDirectory, prepareArtifactEnvironment } = require('../support/artifact-output.cjs');
prepareArtifactEnvironment();
const { checkQueueConfirmation } = require("./queue-confirmation.cjs");
const { checkLocalization, checkGalleryLocalization } = require('./localization.cjs');
const { checkGeneralSettings } = require('./general-settings.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createCheckEvidence, observeBrowser } = require('../support/check-evidence.cjs');
const { checkStatusCustomizationLayout, checkStatusAvailability, checkStatusRoleSettings } = require('./status-customization.cjs');
const { checkAutoScroll } = require('./auto-scroll.cjs');
const { checkFactoryBot } = require('./factory-bot.cjs');
const { checkImageComposer } = require('./image-composer.cjs');
const { checkFactoryRendering } = require('./factory-rendering.cjs');
const { checkFastSetting, checkAgentModels, checkReasoningSlider } = require('./agent-models.cjs');
const { checkAstraStars } = require('./astra-stars.cjs');
const { checkOneShotComposer } = require('./one-shot-composer.cjs');
const { checkMessageSubmission, checkMessageLayout } = require('./message-submission.cjs');
const { checkActivityRows } = require('./activity-rows.cjs');
const { checkTaskStripRemoval } = require('./task-strip-removal.cjs');

// Domain checks own their assertions; this table owns selection and common execution.
const scenarios = [
  // Removed domain/worker editors are covered through legacy-route migration and current work queries.
  ['--work-view-compatibility-only', page => require('./work-view-compatibility.cjs').checkWorkViewCompatibility(page), true],
  ['--main-progress-only', page => require('./main-progress.cjs').checkMainProgress(page), true],
  ['--edit-message-only', page => require('./edit-message.cjs').checkEditMessage(page), true],
  ['--rewind-only', page => require('./rewind.cjs').checkRewind(page), true],
  ['--real-rewind-only', page => require('./rewind.cjs').renderRealRewind(page), true],
  ['--query-actions-only', page => require('./query-actions.cjs').checkQueryActions(page), true],
  ['--query-history-only', page => require('./query-history.cjs').checkQueryHistory(page), true],
  ['--secure-input-only', page => require('./secure-input.cjs').checkSecureInput(page), true],
  ['--work-queue-bar-only', page => require('./unified-work.cjs').checkWorkQueueBar(page), true],
  ['--session-display-sync-only', page => require('./unified-work.cjs').checkSessionDisplaySync(page), true],
  ['--work-queries-only', page => require('./work-queries.cjs').checkWorkQueries(page), true],
  ['--owner-window-smooth-only', page => require('./owner-window-smooth.cjs').checkOwnerWindowSmooth(page), true],
  ['--owner-helper-docs-only', page => require('./owner-helper-docs.cjs').checkOwnerHelperDocs(page), true],
  ['--finished-helpers-only', page => require('./finished-helpers.cjs').checkFinishedHelpers(page), true],
  ['--direct-room-only', page => require('./direct-room.cjs').checkDirectRoom(page), true],
  ['--real-direct-only', page => require('./direct-room.cjs').checkRealDirect(page), true],
  ['--owner-compact-only', page => require('./owner-compact.cjs').checkOwnerCompact(page), true],
  ['--owner-stop-cancel-only', page => require('./owner-stop-cancel.cjs').checkOwnerStopCancel(page), true],
  ['--session-models-only', page => require('./unified-work.cjs').checkSessionModels(page), true],
  ['--ui-ux-safety-only', page => require('./ui-ux-safety.cjs').checkUiUxSafety(page), false],
  ['--answer-copy-only', page => require('./answer-copy.cjs').checkAnswerCopy(page), true],
  ['--answer-actions-only', page => require('./answer-copy.cjs').checkAnswerActions(page), true],
  ['--code-path-links-only', page => require('./code-path-links.cjs').checkCodePathLinks(page), true],
  ['--send-now-only', page => require('./send-now.cjs').checkSendNow(page), true],
  ['--real-send-now-only', page => require('./send-now.cjs').renderRealSendNow(page), true],
  ['--change-summary-only', page => require('./change-summary.cjs').checkChangeSummary(page), true],
  ['--block-comments-only', page => require('./block-comments.cjs').checkBlockComments(page), true],
  ['--artifacts-only', page => require('./artifacts.cjs').checkArtifacts(page), true],
  ['--output-presenter-only', page => require('./output-presenter.cjs').checkOutputPresenter(page), true],
  ['--streaming-output-only', page => require('./streaming-output.cjs').checkStreamingOutput(page), true],
  ['--message-flow-only', page => require('./output-presenter.cjs').checkMessageFlow(page), true],
  ['--owner-flow-only', page => require('./owner-flow.cjs').checkOwnerFlow(page), true],
  ['--control-flow-refresh-only', page => require('./control-flow-refresh.cjs').checkControlFlowRefresh(page), true],
  ['--real-flow-refresh-only', page => require('./control-flow-refresh.cjs').measureControlFlowRefresh(page), true],
  ['--helper-state-parity-only', page => require('./helper-state-parity.cjs').checkHelperStateParity(page), true],
  ['--managed-state-only', page => require('./managed-state.cjs').checkManagedState(page), true],
  ['--helper-dock-only', page => require('./helper-dock.cjs').checkHelperDock(page), true],
  ['--helper-dock-actions-only', page => require('./helper-dock.cjs').checkHelperDockActions(page), true],
  ['--helper-dock-retry-only', page => require('./helper-dock.cjs').checkHelperDockRetry(page), true],
  ['--helper-requests-only', page => require('./helper-requests.cjs').checkHelperRequests(page), true],
  ['--helper-dock-rows-only', page => require('./helper-dock-rows.cjs').checkHelperDockRows(page), true],
  ['--task-flow-cards-only', page => require('./task-flow-cards.cjs').checkTaskFlowCards(page), true],
  ['--restored-helpers-only', page => require('./restored-helpers.cjs').checkRestoredHelpers(page), true],
  ['--status-placement-only', page => require('./status-placement.cjs').checkStatusPlacement(page), false],
  ['--model-label-only', page => require('./model-label.cjs').checkModelLabel(page), false],
  ['--chat-performance-only', page => require('./chat-performance.cjs').checkChatPerformance(page), false],
  ['--conversation-scale-only', page => require('./conversation-scale.cjs').checkConversationScale(page), false],
  ['--component-theme-only', page => require('./component-theme.cjs').checkComponentTheme(page), false],
  ['--component-gallery-only', page => require('./component-gallery.cjs').checkComponentGallery(page), true],
  ['--native-elements-only', page => require('./native-elements.cjs').checkNativeElements(page), false],
  ['--timeline-accessibility-only', page => require('./native-elements.cjs').checkTimelineAccessibility(page), true],
  ['--control-logs-only', page => require('./control-logs.cjs').checkControlLogs(page), false],
  ['--control-dashboard-only', page => require('./control-dashboard.cjs').checkControlDashboard(page), false],
  ['--control-launcher-only', page => require('./control-launcher.cjs').checkControlLauncher(page), false],
  ['--request-format-only', page => require('./helper-board.cjs').checkHelperBoard(page), false],
  ['--worker-row-motion-only', page => require('./helper-board.cjs').checkWorkerRowMotionView(page), true],
  ['--prompt-shortcuts-only', page => require('./prompt-shortcuts.cjs').checkPromptShortcuts(page), false],
  ['--composer-input-only', page => require('./composer-input.cjs').checkComposerInput(page), true],
  ['--context-compaction-only', page => require('./context-compaction.cjs').checkContextCompaction(page), true],
  ['--session-commands-only', page => require('./session-commands.cjs').checkSessionCommands(page), true],
  ['--run-usage-only', page => require('./run-usage.cjs').checkRunUsage(page), true],
  ['--extensions-menu-only', page => require('./extensions-menu.cjs').checkExtensionsMenu(page), true],
  ['--variables-manager-only', page => require('./variables-manager.cjs').checkVariablesManager(page), true],
  ['--input-history-only', page => require('./input-history.cjs').checkInputHistory(page), true],
  ['--shell-mode-only', page => require('./shell-mode.cjs').checkShellMode(page), true],
  ['--composer-alignment-only', page => require('./composer-alignment.cjs').checkComposerAlignment(page), false],
  ['--control-appearance-only', page => require('./appearance.cjs').checkControlCenterAppearance(page), true],
  ['--appearance-only', page => require('./appearance.cjs').checkAppearance(page), true],
  ['--queue-edit-only', page => require('./queue-edit.cjs').checkQueueEdit(page), false],
  ['--debug-bridge-only', page => require('./debug-bridge.cjs').checkDebugBridge(page), false],
  ['--queue-confirmation-only', page => checkQueueConfirmation(page), false],
  ['--companion-position-only', page => require('./companion.cjs').checkCompanionOverlay(page), true],
  ['--task-strip-removal-only', page => checkTaskStripRemoval(page), true],
  ['--companion-only --companion-care-only', page => require('./companion.cjs').checkCompanion(page, { careOnly: process.argv.includes('--companion-care-only') }), true],
  ['--contracts-only', page => require('./contracts.cjs').checkContracts(page), true],
  ['--image-conversion-only', page => require('./image-conversion.cjs').checkImageConversion(page), true],
  ['--generated-images-only', page => require('./generated-images.cjs').checkGeneratedImages(page), true],
  ['--notes-only', page => require('./notes.cjs').checkNotes(page), true],
  ['--note-sharing-only', page => require('./notes.cjs').checkNoteSharing(page), true],
  ['--note-performance-only', page => require('./notes.cjs').checkNotePerformance(page), true],
  ['--tab-focus-only', page => require('./tab-focus.cjs').checkTabFocus(page), true],
  ['--conversation-history-only', page => require('./conversation-history.cjs').checkConversationHistory(page), true],
  ['--streaming-parity-only', page => require('./rich-markdown.cjs').checkStreamingParity(page), true],
  ['--streaming-markdown-only', page => require('./streaming-markdown.cjs').checkStreamingMarkdown(page), true],
  ['--report-card-only', page => require('./rich-markdown.cjs').checkReportCard(page), true],
  ['--pending-queue-header-only', page => require('./composer-rendering.cjs').checkPendingQueueHeader(page), true],
  ['--composer-status-line-only', page => require('./composer-rendering.cjs').checkComposerStatusLine(page), true],
  ['--composer-rendering-only', page => require('./composer-rendering.cjs').checkComposerRendering(page), true],
  ['--question-navigation-only', page => require('./question-navigation.cjs').checkQuestionNavigation(page), true],
  ['--quick-jump-only', page => require('./quick-jump.cjs').checkQuickJump(page), true],
  ['--history-index-only', page => require('./history-index.cjs').checkHistoryIndex(page), true],
  ['--history-controls-only', page => require('./history-controls.cjs').checkHistoryControls(page), true],
  ['--rendering-feedback-only', page => require('./rendering-feedback.cjs').checkRenderingFeedback(page), true],
  ['--ui-efficiency-only', page => require('./ui-efficiency.cjs').checkUiEfficiency(page), true],
  ['--auto-scroll-only', page => checkAutoScroll(page), true],
  ['--scroll-follow-only', page => require('./scroll-follow.cjs').checkScrollFollow(page), true],
  ['--rendering-throughput-only', page => require('./rendering-throughput.cjs').checkRenderingThroughput(page), true],
  ['--rendering-performance-only', page => require('./rendering-performance.cjs').checkRenderingPerformance(page), true],
  ['--perf-monitor-only', page => require('./perf-monitor.cjs').checkPerfMonitor(page), true],
  ['--local-file-picker-only', page => require('./local-file-picker.cjs').checkLocalFilePicker(page), true],
  ['--long-history-only', page => require('./long-history.cjs').checkLongHistory(page), true],
  ['--input-performance-only', page => require('./input-performance.cjs').checkInputPerformance(page), true],
  ['--transcript-alignment-only', page => require('./transcript-alignment.cjs').checkTranscriptAlignment(page), true],
  ['--message-layout-only', page => checkMessageLayout(page), true],
  ['--status-layout-only', page => checkStatusCustomizationLayout(page), true],
  ['--status-role-settings-only', page => checkStatusRoleSettings(page), true],
  ['--decision-approval-only', page => require('./decision-approval.cjs').checkDecisionApproval(page), true],
  ['--cancellation-notice-only', page => require('./cancellation-notice.cjs').checkCancellationNotice(page), true],
  ['--repeated-notices-only', page => require('./cancellation-notice.cjs').checkRepeatedNotices(page), true],
  ['--run-state-status-only', page => require('./run-state-status.cjs').checkRunStateStatus(page), true],
  ['--helper-session-only', page => require('./helper-session.cjs').checkHelperSession(page), true],
  ['--factory-bot-only', page => checkFactoryBot(page), true],
  ['--bot-talk-only', page => require('./bot-talk.cjs').checkBotTalk(page), true],
  ['--bot-prompt-only', page => require('./bot-talk.cjs').checkBotPrompt(page), true],
  ['--message-submission-only', page => checkMessageSubmission(page), true],
  ['--document-submissions-only', page => require('./one-shot-composer.cjs').checkDocumentSubmissions(page), true],
  ['--one-shot-composer-only', page => checkOneShotComposer(page), true],
  ['--astra-stars-only', page => checkAstraStars(page), true],
  ['--work-units-only', page => require('./work-units.cjs').checkWorkUnits(page), true],
  ['--interview-choices-only', page => require('./interview-choices.cjs').checkInterviewChoices(page), true],
  ['--decision-interview-only', page => require('./decision-interview.cjs').checkDecisionInterview(page), true],
  ['--permission-modes-only', page => require('./permission-modes.cjs').checkPermissionModes(page), true],
  ['--run-review-only', page => require('./run-review.cjs').checkRunReview(page), true],
  ['--real-run-review-only', page => require('./run-review.cjs').renderRealRunReview(page), true],
  ['--change-approval-only', page => require('./change-approval.cjs').checkChangeApproval(page), true],
  ['--new-chat-isolation-only', page => require('./change-approval.cjs').checkNewChatIsolation(page), true],
  ['--helper-workspace-only', page => require('./change-approval.cjs').checkHelperWorkspace(page), true],
  ['--real-change-approval-only', page => require('./change-approval.cjs').renderRealChangeApproval(page), true],
  ['--restored-interview-only', page => require('./restored-interview.cjs').checkRestoredInterview(page), true],
  ['--question-jump-only', page => require('./question-jump.cjs').checkQuestionJump(page), true],
  ['--model-chip-last-run-only', page => require('./model-chip-last-run.cjs').checkModelChipLastRun(page), true],
  ['--tab-attention-only', page => require('./tab-attention.cjs').checkTabAttention(page), true],
  ['--high-contrast-buttons-only', page => require('./high-contrast-buttons.cjs').checkHighContrastButtons(page), true],
  ['--request-tracking-only', page => require('./request-tracking.cjs').checkRequestTracking(page), true],
  ['--control-toolbar-only', page => require('./control-toolbar.cjs').checkControlToolbar(page), true],
  ['--tab-row-height-only', page => require('./tab-row-height.cjs').checkTabRowHeight(page), true],
  ['--owner-sessions-only', page => require('./owner-sessions.cjs').checkOwnerSessions(page), true],
  ['--agent-settings-consistency-only', page => require('./agent-presets.cjs').checkAgentSettingsConsistency(page), true],
  ['--owner-providers-only', page => require('./mode-switch.cjs').checkOwnerProviders(page), true],
  ['--project-chat-kinds-only', page => require('./mode-switch.cjs').checkProjectChatKinds(page), true],
  ['--model-candidates-only', page => require('./model-candidates.cjs').checkModelCandidates(page), true],
  ['--role-artwork-only', page => require('./role-artwork.cjs').checkRoleArtwork(page), true],
  ['--real-settings-only', page => require('./real-settings.cjs').renderRealSettings(page), true],
  ['--real-performers-only', page => require('./real-performers.cjs').renderRealPerformers(page), true],
  ['--real-usage-only', page => require('./real-usage.cjs').renderRealUsage(page), true],
  ['--real-docs-only', page => require('./real-docs.cjs').renderRealDocs(page), true],
  ['--real-work-tree-only', page => require('./real-work-tree.cjs').renderRealWorkTree(page), true],
  ['--real-helpers-only', page => require('./real-helpers.cjs').renderRealHelpers(page), true],
  ['--experience-only', page => require('./experience.cjs').checkExperience(page), true],
  ['--real-skill-sync-only', page => require('./experience.cjs').renderRealSkillSync(page), true],
  ['--docs-tree-state-only', page => require('./real-docs.cjs').checkDocumentTreeState(page), true],
  ['--docs-artifacts-only', page => require('./real-docs.cjs').checkDocumentArtifacts(page), true],
  ['--agent-presets-only', page => require('./agent-presets.cjs').checkAgentPresets(page), true],
  ['--scrollbars-only', page => require('./scrollbars.cjs').checkScrollbars(page), true],
  ['--settings-tab-order-only', page => require('./settings-tab-order.cjs').checkSettingsTabOrder(page), true],
  ['--settings-fit-only', page => require('./settings-fit.cjs').checkSettingsFit(page), true],
  ['--test-environment-only', page => require('./test-environment.cjs').checkTestEnvironment(page), true],
  ['--tab-loading-only', page => require('./tab-loading.cjs').checkTabLoading(page), true],
  ['--loading-states-only', page => require('./loading-states.cjs').checkLoadingStates(page), true],
  ['--revision-limit-only', page => require('./revision-limit.cjs').checkRevisionLimit(page), true],
  ['--control-screens-only', page => require('./control-screens.cjs').checkControlScreens(page), true],
  ['--desktop-bot-webview-only', page => require('./desktop-bot-webview.cjs').checkDesktopBotWebview(page), true],
  ['--general-preferences-only', page => require('./general-preferences.cjs').checkGeneralPreferences(page), true],
  ['--performer-chat-only', page => require('./performer-chat.cjs').checkPerformerChatViewOnly(page), true],
  ['--general-settings-only', page => checkGeneralSettings(page), true],
  ['--docs-audit-only', page => require('./docs-audit.cjs').checkDocsAudit(page), true],
  ['--provider-versions-only', page => require('./provider-versions.cjs').checkProviderVersions(page), true],
  ['--fast-settings-only', page => checkFastSetting(page), true],
  ['--agent-models-only', page => checkAgentModels(page), true],
  ['--owner-mentions-only', page => require('./owner-mentions.cjs').checkOwnerMentions(page), true],
  ['--reopened-run-only', page => require('./reopened-run.cjs').checkReopenedRun(page), true],
  ['--reasoning-slider-only', page => checkReasoningSlider(page), true],
  ['--factory-rendering-only', page => checkFactoryRendering(page), true],
  ['--image-composer-only', page => checkImageComposer(page), true],
].flatMap(([flags, check, checkConsole]) => flags.split(' ').map(flag => [flag, { check, checkConsole }]));
const scenarioChecks = new Map(scenarios);
const inlineScenarios = {
  activityRows: '--activity-rows-only',
  compaction: '--compaction-only',
  completionRight: '--completion-right-only',
  documentAttachments: '--document-attachments-only',
  historyGuidance: '--history-guidance-only',
  localization: '--localization-only',
  managedAgents: '--managed-agents-only',
  markdownImage: '--markdown-image-only',
  modelLock: '--model-lock-only',
  questionCopy: '--question-copy-only',
  resource: '--resource-only',
  richMarkdown: '--rich-markdown-only',
  shortcuts: '--shortcuts-only',
  statusAvailability: '--status-availability-only',
  terminalCommands: '--terminal-commands-only',
  worktree: '--worktree-only',
};
const scenarioFlags = [...scenarioChecks.keys(), ...Object.values(inlineScenarios)].sort();

const root = process.env.CHAT_INSTALLED_FIXTURE_ROOT || path.resolve(__dirname, '../..');
const longCommand = Array.from({ length: 8 }, (_, index) => 'echo ' + index).join('\n');
const diff = [
  'diff --git a/example.py b/example.py', '--- a/example.py', '+++ b/example.py',
  '@@ -1,2 +1,2 @@', '-value = """old', '-old continuation"""',
  '+value = """new', '+new continuation"""',
  '@@ -20 +30 @@', '-print("before")', '+print("after")'
].join('\n');
const fixture = [
  { type: 'user', id: 'user', text: 'Render CLI transcript' },
  { type: 'assistant', id: 'fences', phase: 'final', text: '```python\nprint("hello")\n```\n\n```unknown\n<raw> preserved\n```' },
  { type: 'activity', id: 'short', category: 'command', phase: 'completed', text: 'echo ready', output: 'ready' },
  { type: 'activity', id: 'long', category: 'command', phase: 'started', text: longCommand, output: 'one\ntwo\nthree\nfour' },
  { type: 'activity', id: 'diff', category: 'file', phase: 'completed', text: 'example.py', diff }
];
const secondDiff = [
  'diff --git a/app.ts b/app.ts', '--- a/app.ts', '+++ b/app.ts',
  '@@ -1 +1 @@', '-const count: number = 1;', '+const count: number = 2;'
].join('\n');
const ansiOutput = '\x1b[31mred\x1b[0m plain \x1b[94mbright\x1b[0m \x1b[38;5;196mindexed\x1b[0m \x1b[38;2;12;34;56mtruecolor\x1b[0m <raw>';
fixture.push(
  { type: 'assistant', id: 'aliases', phase: 'final', text: '```py\nprint("python alias")\n```\n```ts\nconst value: number = 42;\n```\n```shell\necho "$HOME"\n```' },
  { type: 'assistant', id: 'inferred', phase: 'final', text: '```\n#!/usr/bin/env python3\nprint("inferred")\n```\n```\nplain <raw> text\n```' },
  { type: 'activity', id: 'ansi', category: 'command', phase: 'completed', text: 'printf colors', output: ansiOutput },
  { type: 'activity', id: 'multi-diff', category: 'file', phase: 'completed', text: 'Two files', diff: diff + '\n' + secondDiff }
);
const theme = ':root{--vscode-font-family:monospace;--vscode-font-size:14px;--vscode-editor-font-family:monospace;--vscode-editor-font-size:14px;--vscode-editor-foreground:#d4d4d4;--vscode-textLink-foreground:#3794ff;--vscode-foreground:#d4d4d4;--vscode-descriptionForeground:#999;--vscode-editor-background:#1e1e1e;--vscode-editorWidget-background:#252526;--vscode-panel-border:#454545;--vscode-input-background:#313131}';

async function main() {
  if (process.argv.includes('--list') || process.argv.includes('--help')) {
    console.log('Select exactly one scenario. These are browser fixture checks; actual-host E2E and visual review remain unverified.\n' + scenarioFlags.join('\n'));
    return;
  }
  const selected = process.argv.slice(2).filter(value => value.endsWith('-only'));
  if (selected.length !== 1 || !scenarioFlags.includes(selected[0])) throw new Error('Select exactly one known --<scenario>-only flag; use --list');
  const { chromium } = require('../../scripts/playwright-module.cjs').loadPlaywright().playwright;
  const directory = artifactDirectory('browser-check', process.env.AF_BROWSER_EVIDENCE_DIR);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const evidence = createCheckEvidence(path.join(directory, 'check.jsonl'), 'extension.browser-fixture', { node: process.version, sourceRoot: root, scenario: selected[0], host: 'browser fixture; acquireVsCodeApi is simulated' });
  let browser, capture, failure;
  console.log('Browser fixture check; actual-host E2E and direct visual review remain unverified. Evidence: ' + directory);
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/' || url.pathname === '/gallery' || url.pathname === '/center' || url.pathname === '/archify') {
      const settingsHome = url.pathname === '/center' && url.searchParams.get('view') === 'home';
      let html = fs.readFileSync(path.join(root, settingsHome ? 'templates/chat.html' : url.pathname === '/archify' ? 'templates/archify.html' : url.pathname === '/gallery' ? 'templates/loading-animation-gallery.html' : url.pathname === '/center' ? 'templates/control-center.html' : 'templates/chat.html'), 'utf8');
      for (const [key, value] of Object.entries({
        homeContent: url.pathname === '/center' ? fs.readFileSync(path.join(root, 'templates/control-home.html'), 'utf8') : '',
        settingsHome: settingsHome ? 'true' : 'false',
        controlView: url.searchParams.get("view") || "performers",
        hostLanguage: ["ko", "en", "fr"].includes(url.searchParams.get("lang")) ? url.searchParams.get("lang") : "en", cspSource: "'self'", nonce: 'browser-regression', styleUri: url.pathname === '/archify' ? '/static/css/archify.css' : url.pathname === '/gallery' ? '/static/css/loading-animation-gallery.css' : '/static/css/chat.css',
        localizationScriptUri: '/static/js/localization.js', chatModuleBaseUri: '/static/js', chatStyleBaseUri: '/static/css', scriptUri: url.pathname === '/archify' ? '/static/js/archify.js' : url.pathname === '/gallery' ? '/static/js/loading-animation-gallery.js' : '/static/js/chat.js', markdownScriptUri: '/static/vendor/markdown-it.min.js',
        svgScriptUri: '/static/js/archify-svg.js', syntaxScriptUri: '/static/vendor/syntax-highlighter.js', ansiScriptUri: '/static/js/ansi-renderer.js', executionReferencesScriptUri: '/static/js/execution-references.js', iconUri: '/static/images/agent-factory.svg',
        performerArtUri: '/static/images/role-owner.svg'
      })) html = html.replaceAll('{{' + key + '}}', value);
      response.setHeader('Content-Type', 'text/html');
      response.end(html.replace('</head>', '<link rel="stylesheet" href="/theme.css"></head>'));
    } else if (url.pathname === '/variables') {
      // The Variables window (templates/secret-manager.html) with the same simulated host API as the chat.
      let html = fs.readFileSync(path.join(root, 'templates/secret-manager.html'), 'utf8');
      for (const [key, value] of Object.entries({ hostLanguage: url.searchParams.get('lang') === 'en' ? 'en' : 'ko', cspSource: "'self'", nonce: 'browser-regression',
        styleUri: '/static/css/secret-manager.css', focusScriptUri: '/static/js/focus-modality.js', localizationScriptUri: '/static/js/localization.js',
        sealScriptUri: '/static/js/seal-for-host.js', scriptUri: '/static/js/secret-manager.js', helpTipScriptUri: '/static/js/shared/components/help-tip.js' })) html = html.replaceAll('{{' + key + '}}', value);
      response.setHeader('Content-Type', 'text/html');
      response.end(html.replace('</head>', '<link rel="stylesheet" href="/theme.css"></head>'));
    } else if (url.pathname === '/favicon.ico') {
      response.writeHead(204).end();
    } else if (url.pathname === '/theme.css') {
      response.setHeader('Content-Type', 'text/css');
      response.end(theme);
    } else if (url.pathname.startsWith('/static/')) {
      const target = path.resolve(root, '.' + decodeURIComponent(url.pathname));
      if (!target.startsWith(path.join(root, 'static') + path.sep) || !fs.existsSync(target)) {
        response.writeHead(404).end();
        return;
      }
      response.setHeader('Content-Type', target.endsWith('.css') ? 'text/css' : target.endsWith('.svg') ? 'image/svg+xml' : target.endsWith('.png') ? 'image/png' : 'text/javascript');
      let source = fs.readFileSync(target);
      if (url.pathname === '/static/js/chat.js' && (process.argv.includes('--chat-performance-only') || process.argv.includes('--conversation-scale-only') || process.argv.includes('--ui-ux-safety-only'))) {
        if (process.env.CHAT_PERFORMANCE_BASELINE) source = fs.readFileSync(process.env.CHAT_PERFORMANCE_BASELINE);
        source = Buffer.from(source.toString().replace(/\}\)\(\);\s*$/, 'window.performanceChat = { state, persistNow: chatPersistence.persistNow, renderTimeline: chatTimeline.renderTimeline, indexedTimeline: chatTimeline.indexedTimeline, messageElements: chatTimeline.messageElements, messageViewStates: chatTimeline.messageViewStates, pendingPreviews: chatTimeline.pendingPreviews };\n})();'));
      }
      response.end(source);
    } else response.writeHead(404).end();
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({
      headless: true,
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {})
    });
    capture = await observeBrowser(browser, evidence, directory);
    const page = await browser.newPage({ viewport: { width: 795, height: 900 } });
    const errors = [];
    const pageErrors = [];
    page.on('pageerror', error => { errors.push(error.message); pageErrors.push(error.message); console.error('Browser page error:', error.message); });
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.addInitScript(events => {
      // A sandboxed frame (an artifact's HTML) has no storage; it is not a chat page.
      let restored; try { restored = sessionStorage.getItem("submission-restoration-fixture"); } catch { return; }
      window.saved = JSON.parse(restored || "null") || { timeline: events };
      window.sentMessages = [];
      window.acquireVsCodeApi = () => ({ getState: () => window.saved, setState: value => {
        window.saved = value;
        if (window.measurePersistence) {
          window.persistenceBytes = JSON.stringify(value).length;
          window.persistenceCalls = (window.persistenceCalls || 0) + 1;
        }
      }, postMessage(message) { window.sentMessages.push(structuredClone(message)); } });
    }, fixture);
    await page.goto('http://127.0.0.1:' + server.address().port);
    // A startup exception (e.g. a TDZ access) stops chat.js entirely; fail here instead of timing out in a later check.
    assert.deepEqual(pageErrors, [], 'chat.js threw during startup');
    evidence.record('scenario.started', { scenario: selected[0] });
    const scenario = scenarioChecks.get(selected[0]);
    if (scenario) {
      // AF_BROWSER_PROFILE=<new .cpuprofile path> records the scenario's page CPU profile (DevTools, Perfetto, speedscope).
      const profiler = process.env.AF_BROWSER_PROFILE ? await page.context().newCDPSession(page) : undefined;
      if (profiler) { await profiler.send('Profiler.enable'); await profiler.send('Profiler.setSamplingInterval', { interval: 200 }); await profiler.send('Profiler.start'); }
      await scenario.check(page);
      if (profiler) {
        const { profile } = await profiler.send('Profiler.stop');
        fs.writeFileSync(process.env.AF_BROWSER_PROFILE, JSON.stringify(profile), { flag: 'wx' });
        console.log('CPU profile: ' + process.env.AF_BROWSER_PROFILE + ' (summary: node scripts/profile-summary.mjs <file>)');
      }
      assert.deepEqual(scenario.checkConsole ? errors : pageErrors, [], selected[0] + ': browser errors');
      return;
    }

    if (process.argv.includes(inlineScenarios.worktree)) {
      await require('./worktrees.cjs').checkWorktrees(page);
      assert.deepEqual(errors, []);
      return;
    }

    if (process.argv.includes(inlineScenarios.richMarkdown)) {
      await require('./rich-markdown.cjs').checkRichMarkdown(page);
      await require('./rich-markdown.cjs').checkSafeMarkup(page);
      await require('./rich-markdown.cjs').checkManagedEnvelope(page);
      // Mermaid measures labels in the document, where the CSP refuses its inline styles; the rendered image is unaffected.
      // Chromium reports the same refusal as "Refused to apply inline style" or "Applying inline style violates".
      assert.deepEqual(errors.filter(error => !/^(Refused to apply inline style|Applying inline style violates)/.test(error)), []);
      console.log('Rich Markdown browser checks passed');
      return;
    }

    if (process.argv.includes(inlineScenarios.resource)) {
      await page.evaluate(() => {
        for (let i = 0; i < 120; i++) window.postMessage({ type: 'chat.assistant', phase: 'final', text: 'Resource message ' + i }, '*');
      });
      await page.waitForFunction(() => document.querySelectorAll('.message-assistant').length >= 120);
      await page.evaluate(() => {
        window.resourceInspections = 0;
        const original = Element.prototype.querySelectorAll;
        Element.prototype.querySelectorAll = function (selector) {
          if (this.classList.contains('message') && selector.includes('.bash-command-toggle')) window.resourceInspections++;
          return original.call(this, selector);
        };
        window.postMessage({ type: 'chat.assistant', phase: 'final', text: 'Resource final marker' }, '*');
      });
      await page.waitForFunction(() => document.querySelector('.message-assistant:last-child')?.textContent.includes('Resource final marker'));
      assert.equal(await page.evaluate(() => window.resourceInspections), 0, 'Unchanged message controls must not be rescanned');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      assert.equal(await page.locator('html').getAttribute('data-af-hidden'), 'true');
      assert.equal(await page.locator('.message-assistant').first().evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
      await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      assert.equal(await page.locator('html').getAttribute('data-af-hidden'), 'false');
      assert.deepEqual(errors, []);
      await page.evaluate(() => {
        for (let i = 0; i < 500; i++) window.postMessage({ type: 'chat.assistant', phase: 'final', text: 'Paged resource ' + i }, '*');
      });
      await page.waitForFunction(() => document.querySelector('.message-assistant:last-child')?.textContent.includes('Paged resource 499'));
      assert.equal(await page.locator('#timeline .message').count(), 200, 'Long history has a bounded DOM');
      // Scrolling up mounts earlier messages and lets the latest go, within 400 (사용자님 2026-12-05, D); down brings it back.
      const scrollTimeline = (toTop, times) => page.evaluate(async ({ toTop, times }) => {
        const timeline = document.getElementById('timeline');
        for (let i = 0; i < times; i++) {
          // To 50px inside the first (or last) mounted message, where the next ones attach.
          const messages = timeline.querySelectorAll(':scope > .message'), view = timeline.getBoundingClientRect();
          timeline.scrollTop += toTop ? messages[0].getBoundingClientRect().top - view.top - 50 : messages[messages.length - 1].getBoundingClientRect().bottom - view.bottom + 50;
          timeline.dispatchEvent(new WheelEvent('wheel', { deltaY: toTop ? -120 : 120 }));
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
      }, { toTop, times });
      await scrollTimeline(true, 4);
      assert.equal(await page.locator('#timeline .message').count(), 400);
      assert.equal(await page.locator('#timeline').textContent().then(text => text.includes('Paged resource 499')), false);
      await scrollTimeline(false, 8);
      assert.equal(await page.locator('.message-assistant:last-child').textContent().then(text => text.includes('Paged resource 499')), true);
      if (process.env.AF_RESOURCE_REPORT) {
        const session = await page.context().newCDPSession(page);
        await session.send('Performance.enable');
        const before = await session.send('Performance.getMetrics');
        await page.waitForTimeout(1000);
        const after = await session.send('Performance.getMetrics');
        const metrics = value => Object.fromEntries(value.metrics.map(item => [item.name, item.value]));
        const a = metrics(before), b = metrics(after);
        fs.writeFileSync(process.env.AF_RESOURCE_REPORT, JSON.stringify({
          scenario: 'Chromium fixture, 621 retained messages, 200 mounted messages, one second idle',
          mountedMessages: await page.locator('#timeline .message').count(),
          heapUsedBytes: b.JSHeapUsedSize, idleTaskSeconds: b.TaskDuration - a.TaskDuration,
          idleLayoutCount: b.LayoutCount - a.LayoutCount,
          gpuUtilizationMeasured: false, vscodeHostMeasured: false
        }, null, 2));
        await session.detach();
      }
      console.log('Resource rendering and hidden lifecycle checks passed');
      return;
    }
    if (process.argv.includes(inlineScenarios.historyGuidance)) {
      const { build } = require('esbuild');
      const compiled = await build({ entryPoints: [path.join(root, 'src/modules/timeline/index.ts')], bundle: true, write: false, platform: 'node', format: 'esm' });
      const { historyPresentation } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
      const guidance = '\n\n[Orchestrator mode]\nThis is ordinary conversation in orchestrator mode, not a Human-selected workflow.\nRecorded internal instructions.\n[End orchestrator mode]';
      const human = '원문 [Orchestrator mode] · 직접 입력한 Maestro\n\n```text\n[Orchestrator mode]\n사용자 인용 코드\n[End orchestrator mode]\n```\n첨부 설명: image.png';
      const batch = parts => parts.map((part,index) => `--- 대기 메시지 ${index+1} 시작 ---\n${part}\n--- 대기 메시지 ${index+1} 끝 ---`).join('\n\n');
      const business = await build({ entryPoints: [path.join(root, 'src/common/types/business-mode.ts')], bundle: true, write: false, platform: 'node', format: 'esm' });
      const { withBusinessMode } = await import('data:text/javascript;base64,' + Buffer.from(business.outputFiles[0].text).toString('base64'));
      const rawRequests = [human + guidance, withBusinessMode(human + guidance, 'maestro'), batch([human + guidance, '두 번째 원문' + guidance])];
      const attachments = [{ id:'original-file', kind:'file', name:'image.png', uri:'file:///fixture/image.png' }];
      for (const [index, raw] of rawRequests.entries()) {
        const restored = { type:'user', id:'history-user-clean', runId:'clean', ...historyPresentation(raw, 'work', false), attachments };
        assert.ok(restored.submission.guidance);
        for (const timeline of [[], [{ ...restored, text:raw, submission:undefined }], [{ ...restored, submission:{ ...restored.submission, businessMode:'maestro' } }]]) {
          await page.evaluate(timeline => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ agentId:'main-history', timeline, guidanceExpanded:['history-user-clean'] })), timeline);
          await page.reload();
          await page.evaluate(item => window.postMessage({ type:'conversation.history', agentId:'main-history', history:{messages:[item]} }, '*'), restored);
          await page.waitForFunction(text => window.saved.timeline.find(item => item.id === 'history-user-clean')?.text === text, restored.text);
          const row = page.locator('[data-id="history-user-clean"]');
          await row.waitFor();
          assert.equal(await row.locator('.message-guidance').count(), 0);
          assert.ok((await row.innerText()).includes('사용자 인용 코드'));
          assert.ok((await row.innerText()).includes('직접 입력한 Maestro'));
          assert.ok(!(await row.innerText()).includes('Recorded internal instructions.'));
          assert.ok(!(await row.locator('.message-submission').innerText()).includes('Maestro'));
          assert.equal(await row.locator('.history-reference').innerText(), 'image.png');
          assert.equal(await row.locator('.history-reference').getAttribute('title'), attachments[0].uri);
          assert.equal(await page.evaluate(() => window.saved.timeline.find(item => item.id === 'history-user-clean').submission.guidance), restored.submission.guidance);
          await page.evaluate(() => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(window.saved)));
          await page.reload();
          await row.waitFor();
          assert.equal(await row.locator('.message-guidance').count(), 0);
          assert.ok((await row.innerText()).includes('사용자 인용 코드'));
          assert.ok((await row.innerText()).includes('직접 입력한 Maestro'));
        }
        await page.evaluate(item => window.postMessage({ type:'chat.started', id:'live-clean', text:item.text, submission:item.submission, attachments:item.attachments }, '*'), restored);
        await page.locator('[data-id="live-clean"]').waitFor();
        await page.waitForFunction(() => window.saved.timeline.some(item => item.id === 'live-clean'));
        assert.equal(await page.locator('[data-id="live-clean"] .message-guidance').count(), 0);
        assert.ok(!(await page.locator('[data-id="live-clean"]').innerText()).includes('Recorded internal instructions.'));
        assert.equal(await page.evaluate(() => window.saved.timeline.find(item => item.id === 'live-clean').submission.guidance), restored.submission.guidance);
        assert.ok(index < 2 || restored.capturedRequest === raw);
      }
      assert.deepEqual(errors, []);
      console.log('Live, cached, restored and queued messages hide internal guidance; Human quotes, attachments and captured metadata survive.');
      return;
    }

    if (process.argv.includes(inlineScenarios.markdownImage)) {
      const href = '/workspace/preview.png';
      await page.evaluate(href => window.postMessage({ type: 'run.event', event: { type: 'assistant', id: 'local-image', phase: 'final', text: `![Preview](${href})` } }, '*'), href);
      // Replay through persisted timeline to exercise normal transcript restoration.
      await page.evaluate(href => { sessionStorage.setItem('submission-restoration-fixture', JSON.stringify({ timeline: [{ type: 'assistant', id: 'local-image', phase: 'final', text: `![Preview](${href})` }] })); }, href);
      await page.reload();
      await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'image.resolve'));
      const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aU1sAAAAASUVORK5CYII=';
      await page.evaluate(({ href, src }) => window.postMessage({ type: 'image.resolved', href, src }, '*'), { href, src });
      await page.waitForFunction(() => document.querySelector('img[data-local-image]')?.naturalWidth === 1);
      assert.equal(await page.locator('img[data-local-image]').getAttribute('src'), src);
      console.log('Local Markdown image host resolution and browser rendering passed.');
      return;
    }
    if (process.argv.includes(inlineScenarios.statusAvailability)) {
      await checkStatusAvailability(page);
      await checkStatusCustomizationLayout(page);
      assert.deepEqual(errors, []);
      console.log('Status availability, saved preferences and settings layout passed.');
      return;
    }

    if (process.argv.includes(inlineScenarios.documentAttachments)) {
      const attachments = [
        { id: 'doc', kind: 'file', name: 'communication.md', uri: 'vscode-remote://ssh-remote+host/home/docs/communication.md' },
        { id: 'folder', kind: 'folder', name: 'references', uri: 'file:///tmp/references' }
      ];
      await page.evaluate(attachments => window.postMessage({ type: 'attachments.add', attachments }, '*'), attachments);
      await page.waitForFunction(() => document.querySelectorAll('#attachment-list .attachment-chip').length === 2);
      assert.match(await page.locator('#attachment-list').innerText(), /communication\.md/);
      await page.evaluate(attachments => window.postMessage({ type: 'chat.started', id: 'doc-message', text: 'Attached document', attachments }, '*'), attachments);
      await page.waitForFunction(() => document.querySelectorAll('.history-reference').length === 2);
      assert.deepEqual(await page.locator('.history-reference').allTextContents(), ['communication.md', 'references']);
      assert.equal(await page.locator('.history-reference').first().getAttribute('title'), attachments[0].uri);
      assert.equal(await page.locator('.history-reference button').count(), 0);
      console.log('Document composer and sent-message attachment checks passed.');
      return;
    }

    if (process.argv.includes(inlineScenarios.questionCopy)) {
      const text = '  질문 원문\n두 번째 줄 <tag> & **내용**  ';
      await page.evaluate(text => window.postMessage({ type: 'chat.started', id: 'copy-question', text, attachments: [], submission: { taskMode: 'work', businessMode: 'normal', goal: false, guidance: 'INTERNAL GUIDANCE' } }, '*'), text);
      const button = page.locator('.message-user[data-id="copy-question"] .message-copy');
      await button.click();
      assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text });
      await page.setViewportSize({ width: 320, height: 600 });
      assert.equal(await button.isVisible(), true);
      await button.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text });
      assert.deepEqual(errors, []);
      await page.locator('#question-button').click();
      const artifact = artifactDirectory('question-menu'); fs.mkdirSync(artifact, { recursive: true });
      for (const width of [795, 494, 320]) {
        await page.setViewportSize({ width, height: 600 });
        await page.evaluate(() => new Promise(requestAnimationFrame));
        const anchor = await page.locator('.composer-actions').boundingBox();
        const frame = await page.locator('.composer').boundingBox();
        const menu = await page.locator('#question-menu').boundingBox();
        const left = frame.x;
        assert.ok(Math.abs(menu.width - frame.width) < 2);
        assert.ok(Math.abs(menu.x - left) < 2);
        assert.ok(Math.abs(anchor.y - menu.y - menu.height - 8) < 2);
        assert.ok(menu.x >= 8 && menu.x + menu.width <= width - 8 && menu.y >= 0);
        for (const row of await page.locator('.question-row').all()) {
          const item = await row.locator('.question-item').boundingBox();
          const copy = await row.locator('.question-copy').boundingBox();
          assert.ok(Math.abs(item.y + item.height / 2 - copy.y - copy.height / 2) < 1);
          assert.ok(copy.x - item.x - item.width >= 7);
        }
        await page.screenshot({ path: path.join(artifact, `aligned-${width}.png`) });
      }
      await page.locator('.question-row').filter({ has: page.locator('[data-question-id="copy-question"]') }).locator('.question-copy').click();
      assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text });
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#question-menu').isVisible(), false);
      assert.equal(await page.locator('#question-button').evaluate(el => el === document.activeElement), true);
      assert.deepEqual(errors, []);
      const answer = '선택해서 복사할 답변입니다.\n\n**강조**와 `코드`를 포함합니다.';
      await page.evaluate(text => window.postMessage({ type: 'chat.assistant', phase: 'final', text }, '*'), answer);
      const answerMessage = page.locator('.message-assistant').filter({ hasText: '선택해서 복사할 답변입니다.' });
      const answerButton = answerMessage.locator('.answer-copy');
      // Each answer owns the top-right action, without adding a row below its text.
      await page.setViewportSize({ width: 795, height: 600 });
      const answerBox = await answerMessage.locator('.answer-copy-host').boundingBox();
      const answerCopyBox = await answerButton.boundingBox();
      const answerText = await answerMessage.locator('p').first().boundingBox();
      // The button shares the first text line at the answer's right edge (Human choice 2026-10-23).
      assert.ok(answerCopyBox.y < answerText.y + answerText.height && answerCopyBox.y + answerCopyBox.height > answerText.y);
      assert.ok(Math.abs(answerBox.x + answerBox.width - 6 - answerCopyBox.x - answerCopyBox.width) < 1);
      const answerPadding = await answerMessage.locator('p').first().evaluate(el => parseFloat(getComputedStyle(el).paddingRight));
      assert.ok(answerText.x + answerText.width - answerPadding <= answerCopyBox.x, 'the first line keeps clear of the button');
      await answerMessage.screenshot({ path: path.join(artifact, 'answer-copy-795.png') });
      await answerButton.click();
      assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: answer });
      await answerButton.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: answer });
      assert.equal(await answerButton.locator('svg').evaluate(el => getComputedStyle(el).fill), 'none');
      const body = answerMessage.locator('.answer-copy-host');
      assert.equal(await body.evaluate(el => getComputedStyle(el).userSelect), 'text');
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await body.locator('p').first().evaluate(el => {
        document.activeElement?.blur();
        const range = document.createRange(); range.selectNodeContents(el);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      });
      await page.keyboard.press('Control+c');
      assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: '선택해서 복사할 답변입니다.' });
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '선택해서 복사할 답변입니다.');
      const prompt = page.locator('#prompt');
      await prompt.fill('앞 ');
      await prompt.press('End');
      await prompt.press('Control+v');
      await page.waitForFunction(() => document.getElementById('prompt').value === '앞 선택해서 복사할 답변입니다.');
      assert.equal(await prompt.inputValue(), '앞 선택해서 복사할 답변입니다.');
      // Copy inside an editable field must not copy the old transcript selection.
      await prompt.selectText();
      const sentBeforeCopy = await page.evaluate(() => window.sentMessages.filter(item => item.type === 'message.copy').length);
      await prompt.press('Control+c');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '앞 선택해서 복사할 답변입니다.');
      assert.equal(await page.evaluate(() => window.sentMessages.filter(item => item.type === 'message.copy').length), sentBeforeCopy);
      for (const width of [320, 721]) {
        await page.setViewportSize({ width, height: 556 });
        await answerButton.scrollIntoViewIfNeeded();
        const bounds = await answerButton.boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
        const questionBounds = await button.boundingBox();
        assert.ok(Math.abs(bounds.x - questionBounds.x) < 1, 'Question and answer copy buttons share the same right alignment');
        const answerIcon = await answerButton.locator('svg').boundingBox();
        const questionIcon = await button.locator('svg').boundingBox();
        assert.ok(Math.abs(answerIcon.x - questionIcon.x) < 1, 'Copy icons remain centered in their buttons');
      }
      if (process.env.AF_COPY_SCREENSHOT) await page.screenshot({ path: process.env.AF_COPY_SCREENSHOT });
      assert.deepEqual(errors, []);
      console.log('Question copy checks passed');
      return;
    }

    if (process.argv.includes(inlineScenarios.localization)) {
      await checkLocalization(page);
      await checkGalleryLocalization(page);
      assert.deepEqual(errors, []);
      console.log('Localization, restoration and source preservation checks passed.');
      return;
    }

    if (process.argv.includes(inlineScenarios.completionRight)) {
      const emit = async data => {
        await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      };
      await emit({ type: 'run.activity', id: 'completion-right', category: 'command', phase: 'completed',
        text: 'python3 skills/agent/scripts/exec.py result --agent work-card --run-id run-card',
        output: '{"run":{"agentId":"work-card","runId":"run-card","status":"completed"}}' });
      await emit({ type: 'agents.list', agents: [{ agentId: 'work-card', role: 'work', status: 'completed', runId: 'run-card' }] });
      const card = page.locator('[data-id="completion-right"] .managed-agent-card');
      await card.waitFor();
      const artifactDir = artifactDirectory('completion-right', process.env.AF_RENDERING_ARTIFACT_DIR);
      fs.mkdirSync(artifactDir, { recursive: true });
      for (const width of [820, 320]) {
        await page.setViewportSize({ width, height: 900 });
        // Exercise the longer work-only completion annotation as well as the button.
        await card.locator('.managed-agent-status').evaluate(node => { node.textContent = '완료 · 별도 검증 요청 없음'; });
        const geometry = await card.locator('.managed-agent-heading').evaluate(node => {
          const badge = node.querySelector('.managed-agent-status');
          const status = badge.getBoundingClientRect();
          const button = node.closest('.managed-agent-card').querySelector('.managed-agent-open').getBoundingClientRect();
          return { last: node.lastElementChild === badge, rightGap: node.getBoundingClientRect().right - status.right,
            overlap: status.left < button.right && status.right > button.left && status.top < button.bottom && status.bottom > button.top };
        });
        assert.equal(geometry.last, true);
        assert.ok(Math.abs(geometry.rightGap) <= 1, JSON.stringify(geometry));
        assert.equal(geometry.overlap, false);
        await card.screenshot({ path: path.join(artifactDir, `completion-right-${width}.png`) });
      }
      await card.getByRole('button', { name: 'Open chat', exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'agent.open', agentId: 'work-card' });
      await card.locator('summary').first().click();
      assert.equal(await card.locator('details').first().getAttribute('open'), '');
      assert.deepEqual(errors, []);
      console.log('Completion badge right alignment, narrow layout, open chat and details passed.');
      return;
    }

    if (process.argv.includes(inlineScenarios.shortcuts)) {
      await page.evaluate(() => window.postMessage({ type: 'host.initialize', panelId: 'shortcuts', role: 'main', runtimeAvailable: true, capabilities: { submit: { model: true }, send: { model: true } } }, '*'));
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await require('./settings-fit.cjs').openRecoveryPreferences(page);
      await page.locator('#settings-tab-keyboard').click();
      // What the tab covers is a ? tip at its top, not a sentence (Human 2026-12-04, message 93597034).
      const keyboardTip = page.locator('#settings-panel-keyboard .shortcut-panel-help .af-help-tip');
      assert.equal(await page.locator('#settings-panel-keyboard > p.status-settings-hint[data-i18n]').count(), 0);
      assert.equal(await keyboardTip.locator('.af-help-tip-bubble').getAttribute('data-i18n'), 'ui.keyboard.controls.in.this.chat');
      await keyboardTip.locator('button').hover();
      await keyboardTip.locator('.af-help-tip-bubble').waitFor();
      await page.mouse.move(1, 1);
      await keyboardTip.locator('.af-help-tip-bubble').waitFor({ state: 'hidden' });
      const record = async (action, keys) => {
        await page.locator('[data-shortcut-action="' + action + '"] .shortcut-change').click();
        assert.equal(await page.locator('[data-shortcut-action="' + action + '"]').getAttribute('data-recording'), 'listening');
        await page.keyboard.press(keys);
      };
      await record('send', 'Control+Enter');
      assert.equal(await page.locator('#shortcut-send').getAttribute('data-binding'), 'Mod+Enter');
      assert.equal(await page.evaluate(() => document.activeElement.className), 'shortcut-confirm', 'Recorded keys wait for confirmation');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('#shortcut-send').getAttribute('data-binding'), 'Mod+Enter');
      assert.equal(await page.locator('[data-shortcut-action="send"]').getAttribute('data-recording'), null);
      await record('bot', 'Control+Enter');
      assert.equal(await page.locator('[data-shortcut-action="bot"] .shortcut-confirm').isDisabled(), true);
      assert.match(await page.locator('#shortcuts-status').textContent(), /already|이미/i);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#shortcut-bot').getAttribute('data-binding'), 'Mod+Shift+Enter');
      await record('botFeed', 'KeyF');
      assert.match(await page.locator('#shortcuts-status').textContent(), /Ctrl|Alt/);
      assert.equal(await page.locator('[data-shortcut-action="botFeed"]').getAttribute('data-recording'), 'listening', 'Unmodified letters are rejected');
      await page.keyboard.press('Alt+Shift+F');
      await page.locator('[data-shortcut-action="botFeed"] .shortcut-confirm').click();
      assert.equal(await page.locator('#shortcut-botFeed').getAttribute('data-binding'), 'Alt+Shift+F');
      await record('botMenu', 'Alt+KeyB');
      await page.locator('[data-shortcut-action="botMenu"] .shortcut-cancel').click();
      assert.equal(await page.locator('#shortcut-botMenu').getAttribute('data-binding'), 'Alt+Shift+B');
      const groups = await page.locator('#shortcut-bindings .shortcut-group:not([hidden]) > h3').allTextContents();
      assert.deepEqual(groups.length >= 3, true, JSON.stringify(groups));
      // Request phrases are built-in prompt shortcuts, so no key sends a draft with a workflow, route or Goal.
      assert.equal(await page.locator('[data-shortcut-group="document"], [data-shortcut-group="workflow"], [data-shortcut-action^="submit"]').count(), 0);
      for (const [action, keys] of [['openConversationHistory', 'Alt+Shift+H']]) {
        await record(action, keys);
        await page.keyboard.press('Enter');
        assert.equal(await page.locator('#shortcut-' + action).getAttribute('data-binding'), keys);
      }
      await page.keyboard.press('Escape');
      await page.locator('#prompt').fill('shortcut test');
      const count = () => page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').length);
      const before = await count();
      await page.locator('#prompt').press('Enter');
      assert.equal(await count(), before);
      assert.match(await page.locator('#prompt').inputValue(), /\n/);
      // The rebound send key that ends an IME composition (the last Hangul syllable) commits it and sends once, as Enter
      // does (orca-keys, area 5: one key flow for the configured send key); a held key sends nothing more.
      await page.locator('#prompt').dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true });
      await page.waitForFunction(expected => window.sentMessages.filter(m => m.type === 'chat.send').length === expected, before + 1);
      assert.equal((await page.evaluate(() => window.sentMessages.filter(m => m.type === 'chat.send').at(-1).text)).trim(), 'shortcut test');
      await page.locator('#prompt').fill('shortcut test');
      await page.locator('#prompt').dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, repeat: true, bubbles: true });
      assert.equal(await count(), before + 1);
      await page.locator('#prompt').press('Control+Enter');
      assert.equal(await count(), before + 2);
      await require('./settings-fit.cjs').openRecoveryPreferences(page);
      await page.locator('#settings-tab-keyboard').click();
      await record('newLine', 'Alt+Enter');
      await page.keyboard.press('Enter');
      await record('close', 'Alt+KeyQ');
      await page.keyboard.press('Enter');
      await record('settingsTabNext', 'Alt+ArrowDown');
      await page.keyboard.press('Enter');
      await record('focusNext', 'Alt+KeyN');
      await page.keyboard.press('Enter');
      const focused = () => page.evaluate(() => (document.activeElement.closest('[data-shortcut-action]')?.dataset.shortcutAction || '') + ':' + document.activeElement.className);
      const beforeTab = await focused();
      await page.keyboard.press('Tab');
      assert.equal(await focused(), beforeTab, 'Replaced Tab no longer moves focus');
      await page.keyboard.press('Alt+KeyN');
      assert.notEqual(await focused(), beforeTab, 'Rebound focus shortcut moves focus');
      assert.equal(await page.locator('#shortcut-close').getAttribute('data-binding'), 'Alt+Q');
      await page.locator('#settings-tab-keyboard').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#settings-tab-keyboard').getAttribute('aria-selected'), 'true', 'Replaced default tab key no longer switches');
      await page.keyboard.press('Alt+ArrowDown');
      assert.equal(await page.locator('#settings-tab-general').getAttribute('aria-selected'), 'true', 'Rebound tab key switches');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#status-settings').isVisible(), true, 'Replaced Esc no longer closes');
      await page.keyboard.press('Alt+KeyQ');
      assert.equal(await page.locator('#status-settings').isVisible(), false, 'Rebound close shortcut closes settings');
      await page.locator('#prompt').fill('a');
      await page.locator('#prompt').press('End');
      await page.locator('#prompt').press('Shift+Enter');
      assert.equal(await page.locator('#prompt').inputValue(), 'a', 'Replaced Shift+Enter no longer inserts a line');
      await page.locator('#prompt').press('Alt+Enter');
      assert.equal(await page.locator('#prompt').inputValue(), 'a\n', 'Rebound new line inserts a line');
      await page.locator('#prompt').fill('interview shortcut');
      await page.locator('#prompt').press('Alt+Shift+I');
      assert.equal(await count(), before + 2, 'the former menu keys no longer send');
      await page.keyboard.press('Alt+Shift+H');
      assert.equal(await page.locator('#question-menu').isVisible(), true, 'History shortcut opens the integrated list panel');
      assert.equal(await page.locator('#question-tab-history').getAttribute('aria-selected'), 'true', 'History shortcut selects the conversation history tab');
      await page.keyboard.press('Alt+KeyQ');
      assert.equal(await page.locator('#question-menu').isVisible(), false, 'Rebound close shortcut closes the integrated list panel');
      assert.equal(await page.locator('#question-button').evaluate(el => el === document.activeElement), true, 'Closing the integrated panel restores its trigger focus');
      await page.waitForFunction(() => window.saved.shortcuts?.send === 'Mod+Enter' && window.saved.shortcuts?.botFeed === 'Alt+Shift+F');
      const persisted = await page.evaluate(() => window.saved);
      await page.evaluate(saved => sessionStorage.setItem('submission-restoration-fixture', JSON.stringify(saved)), persisted);
      await page.reload();
      assert.equal(await page.locator('#shortcut-send').getAttribute('data-binding'), 'Mod+Enter');
      assert.equal(await page.locator('#shortcut-bot').getAttribute('data-binding'), 'Mod+Shift+Enter');
      assert.equal(await page.locator('#shortcut-botFeed').getAttribute('data-binding'), 'Alt+Shift+F');
      await require('./settings-fit.cjs').openRecoveryPreferences(page);
      await page.locator('#settings-tab-keyboard').click();
      await page.locator('#shortcuts-reset').click();
      assert.equal(await page.locator('#shortcut-send').getAttribute('data-binding'), 'Enter');
      assert.equal(await page.locator('#shortcut-bot').getAttribute('data-binding'), 'Mod+Shift+Enter');
      assert.equal(await page.locator('#shortcut-botFeed').getAttribute('data-binding'), 'Alt+Shift+1');
      assert.equal(await page.locator('#shortcut-submitWork').count(), 0);
      assert.equal(await page.locator('#shortcut-close').getAttribute('data-binding'), 'Escape');
      assert.equal(await page.locator('#shortcut-newLine').getAttribute('data-binding'), 'Shift+Enter');
      assert.deepEqual(errors, []);
      const controlHeights = await page.evaluate(() => ['shortcuts-reset', 'bot-prompt-save', 'bot-prompt-reset', 'ui-language', 'bot-character'].map(id => [id, getComputedStyle(document.getElementById(id)).height]));
      assert.ok(controlHeights.every(([, height]) => height === '28px'), JSON.stringify(controlHeights));
      const rowHeights = await page.locator('.settings-shortcuts > div').evaluateAll(rows => rows.filter(row => !row.hidden).map(row => row.getBoundingClientRect().height));
      // Compact rows (control height plus a little) keep the whole list on screen; tall settings windows grow instead of scrolling.
      assert.ok(rowHeights.every(height => height >= 27 && height <= 55), JSON.stringify(rowHeights));
      const panelHeights = [];
      for (const name of ['general', 'status', 'bot', 'keyboard']) {
        await page.locator('#settings-tab-' + name).click();
        panelHeights.push((await page.locator('#status-settings').boundingBox()).height);
      }
      assert.ok(panelHeights.every(height => height >= Math.min(600, page.viewportSize().height - 38) - 1), JSON.stringify(panelHeights));
      const screenshots = process.env.AF_SHORTCUT_SCREENSHOTS;
      for (const width of [560, 320]) {
        await page.setViewportSize({ width, height: 600 });
        const geometry = await page.locator('#settings-panel-keyboard').evaluate(el => {
          const button = el.querySelector('.shortcut-change'); const style = getComputedStyle(button);
          return { overflow: el.scrollWidth > el.clientWidth + 1, radius: style.borderRadius, background: style.backgroundColor };
        });
        assert.equal(geometry.overflow, false);
        assert.equal(geometry.radius, '6px');
        assert.notEqual(geometry.background, 'rgb(255, 255, 255)');
        if (screenshots) { fs.mkdirSync(screenshots, { recursive: true }); await page.locator('#settings-panel-keyboard').evaluate(el => { el.scrollTop = 0; }); await page.locator('#status-settings').screenshot({ path: path.join(screenshots, 'shortcuts-' + width + '-top.png') }); await page.locator('#settings-panel-keyboard').evaluate(el => { el.scrollTop = el.scrollHeight; }); await page.locator('#status-settings').screenshot({ path: path.join(screenshots, 'shortcuts-' + width + '.png') }); }
      }
      console.log('Shortcut behavior and themed layout at 560px/320px passed.');
      return;
    }
    if (process.argv.includes(inlineScenarios.modelLock)) {
      const emit = async message => { await page.evaluate(value => window.postMessage(value, '*'), message); await page.evaluate(() => new Promise(requestAnimationFrame)); };
      const caps = { model: true, reasoning: true };
      await emit({ type: 'host.initialize', panelId: 'lock', agentId: 'main-lock', role: 'main', resetConversation: true, conversationId: 'conversation-lock', runtimeAvailable: true, model: 'gpt-one', capabilities: { submit: caps, send: { ...caps, sessionProvider: 'codex' } } });
      await emit({ type: 'models.list', models: ['gpt-one', 'gpt-two', 'claude-one', 'antigravity/claude-test', 'gemini-test', 'antigravity/gpt-test'] });
      await page.locator('#model-button').click();
      // The model control is a picker button; its popup holds vendor tabs and option buttons for the active tab.
      const mainRow = page.locator('#model-menu .agent-model-row[data-agent-role="direct"]');
      const model = mainRow.locator('button[data-field="model"]');
      const tabs = mainRow.locator('.model-vendor-tab');
      const openPicker = async () => { if (await model.getAttribute('aria-expanded') !== 'true') await model.click(); };
      const option = value => mainRow.locator(`.model-picker-option[data-value="${value}"]`);
      const showTab = async index => { await openPicker(); await tabs.nth(index).click(); };
      assert.equal(await model.isDisabled(), false);
      await emit({ type: 'chat.started', id: 'accepted-lock', text: 'hello', attachments: [] });
      assert.equal(await model.isDisabled(), false);
      await showTab(0);
      await option('gpt-two').click();
      assert.equal(await page.evaluate(() => window.saved.agentModels?.direct?.model), 'gpt-two');
      await openPicker();
      assert.equal(await tabs.nth(0).isDisabled(), false);
      assert.equal(await tabs.nth(1).isDisabled(), true);
      assert.equal(await option('antigravity/gpt-test').isDisabled(), true);
      await emit({ type: 'conversation.cleared', conversationId: 'conversation-new-lock' });
      await openPicker();
      assert.equal(await tabs.nth(1).isDisabled(), false, 'Reset unlocks providers even before capability refresh');
      await showTab(1);
      await option('antigravity/claude-test').click();
      await emit({ type: 'capabilities.updated', capabilities: { submit: caps, send: { ...caps, sessionProvider: 'antigravity' } } });
      await emit({ type: 'chat.started', id: 'accepted-agy', text: 'next', attachments: [] });
      await showTab(1);
      assert.equal(await option('claude-one').isDisabled(), true);
      assert.equal(await tabs.nth(2).isDisabled(), false);
      await showTab(2);
      await option('gemini-test').click();
      assert.equal(await page.evaluate(() => window.saved.agentModels?.direct?.model), 'gemini-test', 'Different vendors on one provider remain selectable');
      await page.keyboard.press('Escape');
      await page.locator('#prompt').fill('same provider send');
      await page.locator('#prompt').press('Enter');
      await page.waitForFunction(() => window.sentMessages.some(m => m.type === 'chat.send' && m.execution.model === 'gemini-test'));
      assert.deepEqual(errors, []);
      console.log('Same-provider model changes, cross-provider lock, reset and dispatch passed.');
      return;
    }

    if (process.argv.includes(inlineScenarios.compaction)) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      for (const [phase, title, text] of [
        ['started', 'Context compaction', 'Compacting context'],
        ['completed', 'Context compaction', 'Context compaction completed'],
        ['started', '컨텍스트 압축', '컨텍스트 압축 중'],
        ['completed', '컨텍스트 압축', '컨텍스트 압축 완료']
      ]) {
        await page.evaluate(({ phase, text, title }) => window.postMessage({
          type: 'run.activity', id: 'compaction-render-check', category: 'tool', phase,
          text, title
        }, '*'), { phase, text, title });
        const card = page.locator('[data-id="compaction-render-check"]');
        await card.waitFor();
        await page.waitForFunction(text => document.querySelector('[data-id="compaction-render-check"]')?.textContent.includes(text), text);
        assert.equal(await card.count(), 1);
        assert.equal(await card.isVisible(), true);
        assert.equal(await card.locator('.message-heading').count(), 0, 'Compaction uses one status row without a duplicate heading');
        assert.equal(await card.locator('[role="status"]').textContent(), (phase === 'completed' ? '✓' : '') + text);
        assert.ok((await card.boundingBox()).height <= 24, 'Compaction occupies a single compact row');
        // While compacting, the indicator box holds the common spinner (unit E12); afterwards it shows the outcome mark.
        const indicator = card.locator(phase === 'started' ? '.compaction-indicator .af-spinner' : '.compaction-indicator');
        assert.equal(await indicator.evaluate(el => getComputedStyle(el).animationName), phase === 'started' ? 'af-spin' : 'none');
        if (phase === 'started') {
          const before = await indicator.evaluate(el => getComputedStyle(el).transform);
          await page.waitForTimeout(150);
          assert.notEqual(await indicator.evaluate(el => getComputedStyle(el).transform), before, 'The progress indicator rotates');
          await page.emulateMedia({ reducedMotion: 'reduce' });
          assert.equal(await indicator.evaluate(el => getComputedStyle(el).animationName), 'none');
          await page.emulateMedia({ reducedMotion: 'no-preference' });
        }
      }
      assert.deepEqual(errors, []);
      console.log('Compact context status, animation, completion and reduced motion checks passed.');
      return;
    }
    if (process.argv.includes(inlineScenarios.activityRows)) {
      await page.waitForSelector('[data-id="multi-diff"] .act-row');
      await checkActivityRows(page);
      assert.deepEqual(errors, []);
      console.log('Activity tracking rows, targets, failure, progress, thinking, tooltip and keyboard checks passed.');
      return;
    }

    // Raw commands, output and diffs fold behind tracking rows; these checks inspect them opened.
    const openRows = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {
      document.querySelectorAll('#timeline .act-row[aria-expanded="false"]').forEach(row => row.click());
      requestAnimationFrame(resolve);
    })));
    await page.waitForSelector('[data-id="multi-diff"] .act-row');
    await checkActivityRows(page);
    await openRows();
    await page.waitForFunction(() => document.querySelector('code.language-python span') && document.querySelector('.git-diff-source span'));
    const emit = async message => {
      await page.evaluate(value => window.postMessage(value, '*'), message);
      await openRows();
      await page.waitForFunction(() => document.querySelector('.bash-command-text .syntax-code span'));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    await checkStatusCustomizationLayout(page);
    const unknown = page.locator('code.language-unknown');
    assert.equal(await unknown.textContent(), '<raw> preserved\n');
    assert.equal(await unknown.locator('span').count(), 0);
    assert.ok(await page.locator('code.language-python span').count() > 0);
    // A code block sits in a frame with its language and a copy action; long code scrolls inside the frame.
    const python = page.locator('[data-id="fences"] .code-block').first();
    assert.equal(await python.locator('.code-block-language').textContent(), 'python');
    assert.deepEqual(await python.locator('pre').evaluate(pre => [getComputedStyle(pre).overflowY, getComputedStyle(pre).maxHeight !== 'none']), ['auto', true]);
    await python.locator('.code-block-copy').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'message.copy', text: 'print("hello")' });
    assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /'wasm-unsafe-eval'/);

    const command = page.locator('[data-id="long"]');
    const shortCommand = page.locator('[data-id="short"]');
    const file = page.locator('[data-id="diff"]');
    assert.equal(await shortCommand.locator('.terminal-command-card').count(), 0);
    assert.equal(await shortCommand.locator('.terminal-command-content').evaluate(element => getComputedStyle(element).borderTopStyle), 'none');
    const runtimePath = '/home/test/.agent-factory/projects/project-0123456789abcdef0123456789abcdef/agents/main-01234567-89ab-cdef-0123-456789abcdef/runs/run-20260919T101953966118Z-example/path-errors.md';
    const checksumCommand = 'sha256sum ' + runtimePath + ' ' + runtimePath;
    await emit({ type: 'run.activity', id: 'checksum-card', category: 'command', phase: 'completed', text: checksumCommand, output: 'a'.repeat(64) + '  ' + runtimePath });
    const checksumCard = page.locator('[data-id="checksum-card"] .terminal-command-content');
    assert.equal(await checksumCard.locator('.syntax-code').textContent(), checksumCommand);
    assert.equal(await checksumCard.locator('.message-phase').getAttribute('aria-label'), '성공');
    assert.ok(await checksumCard.evaluate(element => element.scrollWidth <= element.clientWidth));
    // The row's one detail shows the whole command and its output; no expand button or fold inside it (orca-stream).
    assert.equal(await checksumCard.locator('.bash-command-toggle, details').count(), 0);
    assert.equal(await checksumCard.locator('.bash-command-text').evaluate(element => element.classList.contains('is-expanded')), true);
    assert.match(await checksumCard.locator('.act-output').textContent(), /path-errors\.md/);
    if (process.argv.includes(inlineScenarios.terminalCommands)) {
      // The activity-row checks leave a 420px window, where the toolbar moves the auto-scroll switch into its "more" menu.
      await page.setViewportSize({ width: 795, height: 900 });
      await checkAutoScroll(page);
      assert.deepEqual(errors, []);
      return;
    }

    assert.equal(await shortCommand.locator('.bash-command-toggle').isHidden(), true);
    // An opened command row is the one disclosure: its whole command and output, with no toggle or fold inside it.
    assert.equal(await command.locator('.bash-command-toggle, details').count(), 0);
    await command.locator('.act-row').focus();
    const checkDisclosures = async () => {
      assert.equal(await command.locator('.act-row').getAttribute('aria-expanded'), 'true');
      assert.equal(await command.locator('.act-output').isVisible(), true);
      // The opened edit row keeps its diff view through re-renders (the row is the diff's only fold).
      assert.equal(await file.locator('.act-row').first().getAttribute('aria-expanded'), 'true');
      assert.equal(await file.locator('.git-diff-view').isVisible(), true);
      assert.equal(await command.locator('.act-row').evaluate(element => document.activeElement === element), true);
    };
    await emit({ type: 'run.activity', id: 'long', category: 'command', phase: 'completed', text: longCommand, output: 'one\ntwo\nthree\nfour\nfive' });
    await checkDisclosures();
    await emit({ type: 'chat.assistant', phase: 'commentary', text: 'Unrelated progress' });
    await checkDisclosures();
    await page.evaluate(() => { document.body.className = 'vscode-light'; });
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.syntax-code span')).some(element => element.style.color === 'rgb(30, 102, 245)'));
    await checkDisclosures();
    await command.locator('.act-row').focus();
    await emit({ type: 'chat.assistant', phase: 'commentary', text: 'More progress' });
    assert.equal(await command.locator('.act-row').evaluate(element => document.activeElement === element), true);
    await page.evaluate(() => { document.body.className = 'vscode-dark'; });
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.syntax-code span')).some(element => element.style.color === 'rgb(137, 180, 250)'));
    assert.equal(await command.locator('.act-row').evaluate(element => document.activeElement === element), true);
    assert.equal(await command.locator('.act-row').getAttribute('aria-expanded'), 'true');
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.git-diff-source')).filter(element => element.textContent.includes('continuation')).every(element => Array.from(element.querySelectorAll('span')).some(token => token.textContent.includes('continuation') && token.style.color === 'rgb(166, 227, 161)')));
    const continuations = await file.locator('.git-diff-source').evaluateAll(elements => elements.filter(element => element.textContent.includes('continuation')).map(element => Array.from(element.querySelectorAll('span')).map(token => ({ text: token.textContent, color: token.style.color }))));
    assert.equal(continuations.length, 2);
    for (const tokens of continuations) assert.ok(tokens.some(token => token.text.includes('continuation') && token.color === 'rgb(166, 227, 161)'));
    assert.deepEqual(await file.locator('.git-diff-line-number').allTextContents(), ['1', '2', '1', '2', '20', '30']);
    // The opened row is the one fold: its whole diff shows in one bounded view that scrolls inside itself, each hunk under
    // its @@ header and each line with its number and sign (single-uiux Orca lane code, 2026-12-05).
    assert.equal(await file.locator('.act-detail details').count(), 0);
    assert.deepEqual(await file.locator('.git-diff-view .git-diff-hunk').allTextContents(), ['@@ -1,2 +1,2 @@', '@@ -20 +30 @@']);
    assert.deepEqual(await file.locator('.git-diff-view .git-diff-sign').allTextContents(), ['-', '-', '+', '+', '-', '+']);
    assert.deepEqual(await file.locator('.git-diff-view .git-diff-source').allTextContents(),
      diff.split('\n').filter(line => /^[+-](?![+-]{2} )/.test(line)).map(line => line.slice(1)));
    assert.deepEqual(await file.locator('.git-diff-view').evaluate(view => [getComputedStyle(view).overflowY, view.tabIndex]), ['auto', 0]);

    // Fence aliases and shebang inference must reach the displayed DOM.
    for (const language of ['py', 'ts', 'shell']) {
      await page.waitForFunction(label => document.querySelector('code.language-' + label + ' span'), language);
    }
    const inferred = page.locator('[data-id="inferred"] pre > code');
    assert.equal(await inferred.count(), 2);
    assert.ok(await inferred.nth(0).locator('span').count() > 0);
    assert.equal(await inferred.nth(1).locator('span').count(), 0);
    assert.equal(await inferred.nth(1).textContent(), 'plain <raw> text\n');

    const ansi = page.locator('[data-id="ansi"] .terminal-command-output').last();
    assert.equal(await ansi.textContent(), 'red plain bright indexed truecolor <raw>');
    const runs = await ansi.locator('span').evaluateAll(elements => elements.map(element => ({ text: element.textContent, color: getComputedStyle(element).color })));
    assert.deepEqual(runs, [
      { text: 'red', color: 'rgb(205, 49, 49)' },
      { text: 'bright', color: 'rgb(59, 142, 234)' },
      { text: 'indexed', color: 'rgb(255, 0, 0)' },
      { text: 'truecolor', color: 'rgb(12, 34, 56)' }
    ]);
    assert.equal(await ansi.locator('raw').count(), 0);
    assert.equal(await ansi.evaluate(element => Array.from(element.childNodes).filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('')), ' plain    <raw>');

    const multi = page.locator('[data-id="multi-diff"]');
    assert.deepEqual(await multi.locator('.act-row .act-target').allTextContents(), ['example.py', 'app.ts'], 'Each changed file has its own row');
    assert.equal(await multi.locator('details').count(), 0, 'Each file row shows its diff without a second fold');
    assert.deepEqual(await multi.locator('.git-diff-view .git-diff-hunk').allTextContents(), ['@@ -1,2 +1,2 @@', '@@ -20 +30 @@', '@@ -1 +1 @@']);
    assert.deepEqual(await multi.locator('.git-diff-line-number').allTextContents(), ['1', '2', '1', '2', '20', '30', '1', '1']);
    assert.ok(await multi.locator('.git-diff-source span').count() > 8);

    const tokenColors = () => page.locator('code.language-ts span').evaluateAll(elements => elements.map(element => element.style.color).join('|'));
    const darkColors = await tokenColors();
    for (const themeClass of ['vscode-high-contrast', 'vscode-high-contrast-light', 'vscode-light', 'vscode-dark']) {
      const before = await tokenColors();
      await page.evaluate(value => { document.body.className = value; }, themeClass);
      await page.waitForFunction(previous => Array.from(document.querySelectorAll('code.language-ts span')).map(element => element.style.color).join('|') !== previous, before);
      assert.equal(await page.locator('code.language-ts').textContent(), 'const value: number = 42;\n');
    }
    assert.equal(await tokenColors(), darkColors);

    await emit({ type: 'syntax.theme', selection: { name: 'dracula' } });
    await page.waitForFunction(previous => Array.from(document.querySelectorAll('code.language-ts span')).map(element => element.style.color).join('|') !== previous, darkColors);
    const draculaColors = await tokenColors();
    const customSelection = { name: 'browser-custom', theme: { name: 'browser-custom', settings: [
      { settings: { foreground: '#123456', background: '#101010' } },
      { scope: 'keyword, storage', settings: { foreground: '#abcdef', fontStyle: 'italic' } }
    ] } };
    await emit({ type: 'syntax.theme', selection: customSelection });
    await page.waitForFunction(() => Array.from(document.querySelectorAll('code.language-ts span')).some(element => element.style.color === 'rgb(18, 52, 86)'));
    assert.notEqual(await tokenColors(), draculaColors);
    assert.ok(await page.locator('code.language-ts span').evaluateAll(elements => elements.some(element => element.style.color === 'rgb(171, 205, 239)' && element.style.fontStyle === 'italic')));
    await emit({ type: 'syntax.theme', selection: { name: 'nonexistent-browser-theme' } });
    await page.waitForFunction(previous => Array.from(document.querySelectorAll('code.language-ts span')).map(element => element.style.color).join('|') === previous, darkColors);
    assert.ok(await page.locator('[data-id="syntax-theme-warning"]').count());

    // Incomplete fences arrive as transcript snapshots; retain their partial source.
    await emit({ type: 'chat.assistant', phase: 'commentary', text: '```python\nprint("partial' });
    const partial = page.locator('code.language-python').last();
    // EOF has no trailing LF; markdown-it preserves the incomplete source exactly.
    assert.equal(await partial.textContent(), 'print("partial');
    await emit({ type: 'chat.assistant', phase: 'final', text: '```python\nprint("partial complete")\n```' });
    assert.equal(await page.locator('code.language-python').last().textContent(), 'print("partial complete")\n');

    const longCode = 'const oversized = "' + 'x'.repeat(512_000) + '";';
    await emit({ type: 'chat.assistant', phase: 'final', text: '```typescript\n' + longCode + '\n```' });
    const oversized = page.locator('code.language-typescript').last();
    assert.equal(await oversized.textContent(), longCode + '\n');
    assert.equal(await oversized.locator('span').count(), 0);

    // A failed highlighter must not erase or HTML-interpret source text.
    await page.evaluate(() => {
      window.originalHighlight = window.agentFactorySyntaxHighlighter.highlight;
      window.agentFactorySyntaxHighlighter.highlight = async () => { throw new Error('intentional highlighter failure'); };
    });
    await page.evaluate(() => window.postMessage({ type: 'chat.assistant', phase: 'final', text: '```rust\nlet raw = "<unsafe>";\n```' }, '*'));
    await page.waitForFunction(() => document.querySelector('code.language-rust'));
    assert.equal(await page.locator('code.language-rust').textContent(), 'let raw = "<unsafe>";\n');
    assert.equal(await page.locator('code.language-rust span, code.language-rust unsafe').count(), 0);
    await page.evaluate(() => { window.agentFactorySyntaxHighlighter.highlight = window.originalHighlight; });
    await emit({ type: 'run.activity', id: 'long', category: 'command', phase: 'completed', text: longCommand, output: Array.from({ length: 100 }, (_, index) => 'Output line ' + index).join('\n') });
    const fullOutput = command.locator('.act-output .terminal-command-output');
    assert.equal(await command.locator('.act-row').getAttribute('aria-expanded'), 'true');
    const outputGeometry = await fullOutput.evaluate(element => ({
      height: element.clientHeight, scrollHeight: element.scrollHeight, overflowY: getComputedStyle(element).overflowY
    }));
    assert.ok(outputGeometry.height >= outputGeometry.scrollHeight - 1);
    assert.equal(await page.locator('.timeline').evaluate(element => element.scrollHeight > element.clientHeight), true);
    const jsonOutput = JSON.stringify({ value: 'x'.repeat(3000) });
    await emit({ type: 'run.activity', id: 'single-line-output', category: 'command', phase: 'completed', text: 'read json', output: jsonOutput });
    const jsonResult = page.locator('[data-id="single-line-output"]');
    // The opened row shows the whole JSON at once: no preview, no fold inside it and no nested vertical scroll.
    const jsonOutputView = jsonResult.locator('.act-output .terminal-command-output');
    await jsonOutputView.waitFor();
    assert.equal(await jsonResult.locator('details, .terminal-output-preview').count(), 0);
    assert.equal(await jsonOutputView.textContent(), jsonOutput);
    assert.equal(await jsonOutputView.evaluate(element => element.scrollHeight <= element.clientHeight + 1), true, 'expanded JSON has no nested vertical scroll');
    // The same holds at any width: a resize neither adds nor removes a fold.
    const resizingOutput = JSON.stringify({ value: 'x'.repeat(180) });
    await page.setViewportSize({ width: 1200, height: 900 });
    await emit({ type: 'run.activity', id: 'resizing-output', category: 'command', phase: 'completed', text: 'read json', output: resizingOutput });
    for (const width of [1200, 390, 1200]) {
      await page.setViewportSize({ width, height: 900 });
      assert.equal(await page.locator('[data-id="resizing-output"] .act-output .terminal-command-output').textContent(), resizingOutput);
      assert.equal(await page.locator('[data-id="resizing-output"] details').count(), 0);
    }
    await emit({ type: 'run.activity', id: 'skill-reference-card', category: 'command', phase: 'completed', text: 'cat /home/test/.codex/plugins/cache/agent-factory/agent-factory/1.0.0/skills/convention/references/communication.md', output: '# Human communication' });
    const skillCard = page.locator('[data-id="skill-reference-card"] .act-row-wrap[data-kind="skill"]');
    assert.equal(await skillCard.locator('.act-target').textContent(), 'agent-factory:convention');
    assert.equal(await skillCard.locator('.act-meta').textContent(), 'references/communication.md');
    assert.equal(await skillCard.locator('.act-row').getAttribute('aria-expanded'), 'true');
    assert.equal(await skillCard.locator('.syntax-code').first().isVisible(), true);
    await emit({ type: 'run.activity', id: 'skill-reference-card', category: 'command', phase: 'failed', text: 'cat /home/test/.codex/plugins/cache/agent-factory/agent-factory/1.0.0/skills/convention/references/communication.md', output: 'read failed' });
    // The failed update renders on the next frame; wait for it instead of racing the render.
    await page.waitForFunction(() => document.querySelector('[data-id="skill-reference-card"] .act-row-wrap')?.dataset.phase === 'failed');
    assert.equal(await skillCard.locator('.act-mark .af-state-mark').getAttribute('data-kind'), 'failed');
    assert.equal(await skillCard.locator('.act-row').getAttribute('aria-expanded'), 'true', 'An opened row stays open across updates');
    await page.locator('#ui-language').evaluate(select => { select.value = 'en'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    const managedSubmit = 'python3 skills/agent/scripts/exec.py submit --agent work-card --role work --message "Update UI"';
    await emit({ type: 'run.activity', id: 'managed-submit', category: 'command', phase: 'completed', text: managedSubmit, output: '{"agentId":"work-card","runId":"run-card"}' });
    const managedCard = page.locator('[data-id="managed-submit"] .managed-agent-card');
    assert.equal(await managedCard.count(), 1);
    assert.equal(await managedCard.locator('.managed-agent-status').textContent(), 'Status unknown');
    assert.equal(await managedCard.locator('.managed-agent-progress').textContent(), 'Request acceptance unconfirmed');
    assert.equal(await managedCard.locator('.managed-agent-details').getAttribute('open'), null);
    assert.equal(await managedCard.locator('.managed-agent-open.setting-button').count(), 0);
    await emit({ type: 'agents.list', agents: [{ agentId: 'work-card', role: 'work', status: 'running', runId: 'run-card' }] });
    assert.equal(await managedCard.locator('.managed-agent-status').textContent(), 'Running');
    assert.equal(await managedCard.locator('.managed-agent-progress').textContent(), 'Request accepted');
    await managedCard.locator('.managed-agent-open.setting-button').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'agent.open', agentId: 'work-card' });
    await managedCard.locator('.managed-agent-details > summary').click();
    await emit({ type: 'run.activity', id: 'managed-status', category: 'command', phase: 'completed', text: 'for i in {1..15}; do state_json=$(python3 skills/agent/scripts/exec.py status --agent work-card --run-id run-card); done', output: '{"run":{"agentId":"work-card","runId":"run-card","status":"running"}}' });
    assert.equal(await page.locator('.managed-agent-card').count(), 1);
    assert.equal(await managedCard.locator('.managed-agent-details').getAttribute('open'), '');
    assert.equal(await managedCard.locator('.managed-agent-status').textContent(), 'Running');
    await emit({ type: 'run.activity', id: 'managed-result', category: 'command', phase: 'completed', text: 'python3 skills/agent/scripts/exec.py result --agent work-card --run-id run-card', output: '{"run":{"agentId":"work-card","runId":"run-card","status":"completed"}}' });
    await emit({ type: 'agents.list', agents: [{ agentId: 'work-card', role: 'work', status: 'completed', runId: 'run-card' }] });
    assert.equal(await managedCard.locator('.managed-agent-status').textContent(), 'Completed');
    assert.match(await managedCard.locator('.managed-agent-details > summary').textContent(), /3$/);
    await emit({ type: 'agents.list', agents: [{ agentId: 'work-card', role: 'work', status: 'running', runId: 'run-new' }] });
    assert.equal(await managedCard.locator('.managed-agent-status').textContent(), 'Completed');
    await managedCard.locator('.managed-agent-details > summary').click();
    await emit({ type: 'run.activity', id: 'managed-verify', category: 'command', phase: 'completed', text: 'python3 skills/agent/scripts/exec.py submit --agent verification-card --role verification --message "Verify UI"', output: '{"agentId":"verification-card","runId":"verify-run"}' });
    await emit({ type: 'agents.list', agents: [{ agentId: 'work-card', role: 'work', status: 'completed', runId: 'run-card' }, { agentId: 'verification-card', role: 'verification', status: 'running', runId: 'verify-run' }] });
    assert.equal(await page.locator('[data-id="managed-verify"] strong').textContent(), 'Helper · Verify');
    await managedCard.scrollIntoViewIfNeeded();
    const managedArtifactDir = artifactDirectory('managed-agents', process.env.AF_RENDERING_ARTIFACT_DIR);
    fs.mkdirSync(managedArtifactDir, { recursive: true });
    const cardBox = await managedCard.boundingBox();
    const verifyBox = await page.locator('[data-id="managed-verify"] .managed-agent-card').boundingBox();
    await page.screenshot({ path: path.join(managedArtifactDir, 'cards.png'), clip: { x: cardBox.x, y: cardBox.y, width: cardBox.width, height: verifyBox.y + verifyBox.height - cardBox.y } });
    await emit({ type: 'run.activity', id: 'managed-pending', category: 'command', phase: 'started', text: managedSubmit });
    assert.equal(await page.locator('[data-id="managed-pending"] .managed-agent-status').textContent(), 'Status unknown');
    if (process.argv.includes(inlineScenarios.managedAgents)) {
      await checkAutoScroll(page);
    await checkImageComposer(page);
    assert.deepEqual(errors, []);
      console.log('Managed agent cards: browser checks passed');
      return;
    }
    const referencesText = '앞선 설명\n\n실행 식별자:\n- Work Agent: `work-reference`\n- Work Run: run-reference\n- Work Session: session-reference\n- 예약된 Verification Agent: verification-reserved\n- Loop: loop-reference\n\n뒤쪽 설명';
    await emit({ type: 'agents.list', agents: [{ agentId: 'work-reference', role: 'work', status: 'completed' }] });
    await emit({ type: 'chat.assistant', phase: 'final', text: referencesText });
    const references = page.locator('.execution-references').last();
    assert.equal(await references.locator('li').count(), 5);
    assert.equal(await references.locator('button.execution-reference-main').count(), 1);
    await references.locator('button.execution-reference-main').click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'agent.open', agentId: 'work-reference' });
    await references.getByRole('button', { name: 'Work Run run-reference · Copy', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'reference.copy', id: 'run-reference' });
    assert.equal(await references.locator('.execution-reference-id').first().evaluate(element => getComputedStyle(element).userSelect), 'text');
    const parsedMessage = references.locator('..');
    assert.equal((await parsedMessage.innerText()).includes('실행 식별자:'), false);
    assert.ok((await parsedMessage.innerText()).includes('앞선 설명'));
    assert.ok(await parsedMessage.locator('p').first().evaluate((before, list) => Boolean(before.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING), await references.elementHandle()));
    assert.ok(await parsedMessage.locator('p').last().evaluate((after, list) => Boolean(after.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING), await references.elementHandle()));
    await emit({ type: 'chat.assistant', phase: 'final', text: '[문서](https://example.com/docs) · [파일](/workspace/app.ts:12)' });
    const chatLinks = page.locator('.message-assistant').last().locator('a');
    await chatLinks.first().click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'link.open', href: 'https://example.com/docs' });
    await chatLinks.last().click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'link.open', href: '/workspace/app.ts:12' });
    await emit({ type: 'agents.list', agents: [] });
    assert.equal(await references.locator('button.execution-reference-main').count(), 0);
    await emit({ type: 'chat.assistant', phase: 'final', text: '실행 식별자:\n- Work Agent: ../invalid' });
    assert.equal(await page.locator('.message-assistant').last().locator('.execution-references').count(), 0);
    assert.ok((await page.locator('.message-assistant').last().innerText()).includes('../invalid'));
    await emit({ type: 'chat.assistant', phase: 'commentary', text: referencesText });
    assert.equal(await page.locator('.message-assistant').last().locator('.execution-references').count(), 0);
    await page.setViewportSize({ width: 795, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { document.body.className = 'vscode-dark'; });
    await emit({ type: 'run.state', running: true });
    await emit({ type: 'run.progress', text: '작업 결과를 검증하고 있습니다' });
    await emit({ type: 'run.observed', status: 'running' });
    await emit({ type: 'agents.list', agents: [
      { agentId: 'work-loop-1', role: 'work', status: 'completed', runId: 'work-run-1' },
      { agentId: 'verification-loop-1', role: 'verification', status: 'running', runId: 'verification-run-1' }
    ], workflows: [{ kind: 'work-verification-loop', loopId: 'loop-status', status: 'active', taskMode: 'work-verification',
      workAgentId: 'work-loop-1', verificationAgentId: 'verification-loop-1', workflow: { id: 'status-flow', title: 'Status fixture', index: 0,
        tasks: [{ id: 'status-task', title: 'Status task', description: 'Bound accepted stages', completionCriteria: 'Open exact child',
          workStatus: 'completed', verificationStatus: 'running', workRunId: 'work-run-1', verificationRunId: 'verification-run-1' }] } }] });
    assert.equal(await page.locator('#run-status-agents').textContent(), '· Verifier 1 · 1 tasks', 'Completed Work is not counted and zero roles are omitted');
    assert.equal(await page.locator('#run-status-toggle').getAttribute('aria-label'), 'Task workflow · Verifier 1 · 1 tasks');
    if (await page.locator('#run-status-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#run-status-toggle').click();
    assert.equal(await page.locator('#run-status-toggle').getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#run-details').isVisible(), true);
    const statusTask = page.locator('#run-stage-list [data-flow-id="status-flow"] .task-flow-single');
    assert.equal(await statusTask.getAttribute('data-status'), 'verifying', 'A single task follows its Verification stage after Work completes');
    assert.equal(await statusTask.locator('.task-flow-single-title').textContent(), 'Status task');
    await statusTask.locator(':scope > summary').click();
    assert.equal(await statusTask.locator('.task-flow-open').count(), 2, 'Both exact stage sessions remain accessible');
    await page.locator('#run-stage-list [data-flow-id="status-flow"] .task-flow-open').last().click();
    assert.deepEqual(await page.evaluate(() => window.sentMessages.at(-1)), { type: 'agent.open', agentId: 'verification-loop-1', runId: 'verification-run-1' });
    await page.locator('#run-status-toggle').click();
    assert.equal(await page.locator('#run-details').isHidden(), true);
    const statusStyle = await page.locator('#agent-progress').evaluate(element => {
      const label = getComputedStyle(element.querySelector('.run-status-label'));
      const meta = getComputedStyle(element.querySelector('.run-status-meta'));
      const copy = getComputedStyle(element.querySelector('.run-status-copy'));
      let background;
      for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
        const color = getComputedStyle(ancestor).backgroundColor;
        if (color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') { background = color; break; }
      }
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d');
      const gradientColors = (label.backgroundImage.match(/(?:rgba?|color)\([^)]*\)/g) || []).map(color => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const pixel = context.getImageData(0, 0, 1, 1).data;
        return `rgb(${pixel[0]}, ${pixel[1]}, ${pixel[2]})`;
      });
      return {
        gradientColors,
        labelColor: label.color, gradient: label.backgroundImage, labelAnimation: label.animationName,
        metaColor: meta.color, metaFill: meta.webkitTextFillColor, metaAnimation: meta.animationName,
        copyColor: copy.color, copyAnimation: copy.animationName,
        background
      };
    });
    assert.equal(statusStyle.labelColor, 'rgb(55, 148, 255)');
    assert.equal(statusStyle.background, 'rgb(30, 30, 30)');
    assert.equal(statusStyle.labelAnimation, 'run-status-text-scan');
    assert.equal(statusStyle.metaAnimation, 'none');
    assert.equal(statusStyle.copyAnimation, 'none');
    assert.equal(statusStyle.metaColor, statusStyle.labelColor);
    assert.equal(statusStyle.metaFill, statusStyle.metaColor);
    const luminance = color => {
      const values = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
        value /= 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
    };
    const contrast = color => {
      const foreground = luminance(color), background = luminance(statusStyle.background);
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
    };
    const gradientColors = statusStyle.gradientColors;
    assert.equal(gradientColors.length, 3);
    assert.equal(gradientColors[0], statusStyle.labelColor);
    assert.equal(gradientColors[2], statusStyle.labelColor);
    const middle = gradientColors[1].match(/\d+/g).map(Number);
    const resting = statusStyle.labelColor.match(/\d+/g).map(Number);
    middle.forEach((channel, index) => assert.ok(Math.abs(channel - (resting[index] * 0.7 + 212 * 0.3)) <= 1));
    assert.ok(luminance(gradientColors[1]) > luminance(statusStyle.labelColor));
    assert.ok(gradientColors.every(color => contrast(color) >= 4.5));
    assert.ok(contrast(statusStyle.metaColor) >= 4.5);
    const artifactDir = artifactDirectory('cli-comparison', process.env.AF_RENDERING_ARTIFACT_DIR);
    fs.mkdirSync(artifactDir, { recursive: true });
    const positions = [];
    for (const time of [0, 600, 1200, 1800]) {
      const position = await page.locator('.run-status-label').evaluate((element, time) => {
        const animation = element.getAnimations()[0];
        animation.pause();
        animation.currentTime = time;
        return getComputedStyle(element).backgroundPosition;
      }, time);
      positions.push(position);
    }
    assert.equal(new Set(positions).size, 4);
    await page.locator('.run-status-label').evaluate(element => { element.getAnimations()[0].currentTime = 1200; });
    await page.locator('.composer-region').screenshot({ path: path.join(artifactDir, 'run-status-dark-scan.png'), animations: 'allow' });
    const scanFrames = [];
    // Sample only the text scan: the composer's glow and status dot also animate its backdrop.
    await page.evaluate(() => {
      window.scanFixtureAnimations = document.getAnimations().filter(animation => animation.effect?.target !== document.querySelector('.run-status-label'))
        .map(animation => ({ animation, state: animation.playState, time: animation.currentTime }));
      for (const { animation } of window.scanFixtureAnimations) { animation.pause(); animation.currentTime = 0; }
    });
    for (const viewportWidth of [795, 320]) {
      await page.setViewportSize({ width: viewportWidth, height: 900 });
      for (const [sample, label] of [['short', '검증중'], ['long', '작업 결과를 검증하고 있습니다. 실행 결과와 변경 내용을 확인하고 있습니다']]) {
        await emit({ type: 'run.progress', text: label });
        // The first element screenshot can change layout (scrolling or scrollbar toggling) and resize the
        // label; take a discarded capture so the resting baseline and later frames share one width.
        await page.locator('.run-status-label').screenshot({ animations: 'allow' });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const snapshots = new Map();
        const visibleFrames = [];
        let scanWidth;
        for (const time of [0, 300, 600, 900, 1200, 1500, 1800, 2100, 2399, 2400]) {
          const computed = await page.locator('.run-status-label').evaluate((element, time) => {
            const animation = element.getAnimations()[0];
            animation.pause();
            animation.currentTime = time;
            const style = getComputedStyle(element);
            return { width: element.clientWidth, backgroundSize: style.backgroundSize, repeat: style.backgroundRepeat, delay: style.animationDelay, position: style.backgroundPosition };
          }, time);
          assert.equal(computed.repeat, 'no-repeat');
          assert.equal(computed.backgroundSize, '230% 100%');
          assert.equal(computed.delay, '0s');
          if (time === 0) scanWidth = computed.width;
          assert.equal(computed.width, scanWidth, 'Scan frames must share one settled layout width');
          // Style reads settle immediately; the compositor paints a paused animation on a later frame.
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          const screenshot = await page.locator('.run-status-label').screenshot({ path: path.join(artifactDir, 'scan-' + viewportWidth + '-' + sample + '-' + time + '.png'), animations: 'allow' });
          snapshots.set(time, screenshot);
          const pixels = await page.evaluate(async ({ base64, baseline }) => {
            const load = async value => {
              const image = new Image();
              image.src = 'data:image/png;base64,' + value;
              await image.decode();
              return image;
            };
            const image = await load(base64);
            const resting = await load(baseline);
            const canvas = document.createElement('canvas');
            canvas.width = image.width; canvas.height = image.height;
            const context = canvas.getContext('2d');
            context.drawImage(resting, 0, 0);
            const before = context.getImageData(0, 0, canvas.width, canvas.height).data;
            context.clearRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0);
            const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const xs = [];
            let maxDelta = 0;
            for (let index = 0; index < data.length; index += 4) {
              const delta = Math.max(...[0, 1, 2].map(channel => Math.abs(data[index + channel] - before[index + channel])));
              maxDelta = Math.max(maxDelta, delta);
              if (delta > 8) xs.push(index / 4 % canvas.width);
            }
            return { count: xs.length, maxDelta, center: xs.length ? xs.reduce((sum, x) => sum + x, 0) / xs.length : null };
          }, { base64: screenshot.toString('base64'), baseline: snapshots.get(0).toString('base64') });
          const frame = { viewportWidth, sample, time, ...computed, ...pixels };
          scanFrames.push(frame);
          if (pixels.count) visibleFrames.push(frame);
          if ([0, 2399, 2400].includes(time)) {
            // The frame 1 ms before the boundary can round a channel by one level.
            assert.ok(pixels.maxDelta <= (time === 2399 ? 1 : 0), 'Loop boundaries must preserve resting text pixels: ' + JSON.stringify(frame));
          }
        }
        assert.ok(visibleFrames.length >= 3);
        for (let index = 1; index < visibleFrames.length; index++) {
          assert.ok(visibleFrames[index].center > visibleFrames[index - 1].center, 'Highlight must move right without wrapping back');
        }
      }
    }
    fs.writeFileSync(path.join(artifactDir, 'run-status-scan-frames.json'), JSON.stringify(scanFrames, null, 2));
    await page.evaluate(() => {
      for (const { animation, state, time } of window.scanFixtureAnimations) {
        animation.currentTime = time;
        if (state === 'running') animation.play();
      }
      delete window.scanFixtureAnimations;
    });
    await page.setViewportSize({ width: 795, height: 900 });
    await emit({ type: 'run.progress', text: '작업 결과를 검증하고 있습니다' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reducedStyle = await page.locator('.run-status-label').evaluate(element => {
      const style = getComputedStyle(element);
      return { animation: style.animationName, color: style.color, fill: style.webkitTextFillColor, background: style.backgroundImage };
    });
    assert.deepEqual(reducedStyle, { animation: 'none', color: statusStyle.labelColor, fill: statusStyle.labelColor, background: 'none' });
    await page.locator('.composer-region').screenshot({ path: path.join(artifactDir, 'run-status-dark-reduced-motion.png') });
    fs.writeFileSync(path.join(artifactDir, 'run-status-visibility.json'), JSON.stringify({ statusStyle, positions, reducedStyle, minimumGradientContrast: Math.min(...gradientColors.map(contrast)), metaContrast: contrast(statusStyle.metaColor) }, null, 2));
    await emit({ type: 'agents.list', agents: [], workflows: [{ kind: 'work-verification-loop', loopId: 'loop-status', status: 'completed', taskMode: 'work-verification',
      workAgentId: 'work-loop-1', verificationAgentId: 'verification-loop-1', workflow: { id: 'status-flow', title: 'Status fixture', index: 0,
        tasks: [{ id: 'status-task', title: 'Status task', description: 'Bound accepted stages', completionCriteria: 'Open exact child',
          workStatus: 'completed', verificationStatus: 'completed', workRunId: 'work-run-1', verificationRunId: 'verification-run-1' }] } }] });
    await emit({ type: 'run.state', running: false });
    assert.equal(await page.locator('#run-status').isVisible(), true, 'The task panel keeps completed task history available');
    assert.equal(await page.locator('#run-status-toggle').getAttribute('aria-expanded'), 'false');
    await checkAutoScroll(page);
    await checkImageComposer(page);
    assert.deepEqual(errors, []);
    console.log('Strict CSP, aliases, ANSI, themes/contrast, streaming fences, fallback, live disclosures/focus, and multi-file diff rendering passed.');
  } catch (error) {
    failure = error;
    evidence.record('scenario.error', { message: error.message, stack: error.stack });
    throw error;
  } finally {
    try {
      const captures = capture ? await capture() : [];
      evidence.record('scenario.finished', { scenario: selected[0], assertionOutcome: failure ? 'failed' : 'passed', captures });
    } catch (error) {
      evidence.record('capture.failed', { message: error.message, stack: error.stack });
      failure ||= error;
      console.error('Capture evidence unavailable:', error.message);
      process.exitCode = 1;
    } finally {
      const cleanup = await Promise.allSettled([
        browser?.close(), new Promise(resolve => server.close(resolve))
      ]);
      for (const result of cleanup) {
        if (result.status !== 'rejected') continue;
        failure ||= result.reason;
        evidence.record('cleanup.failed', { message: result.reason.message });
        console.error('Browser cleanup failed:', result.reason.message);
        process.exitCode = 1;
      }
      evidence.finish(failure ? 'fixture-check-failed' : 'fixture-check-passed');
      console.log('Fixture check evidence saved; functional E2E unverified and visual review required.');
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
