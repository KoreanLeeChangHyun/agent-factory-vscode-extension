import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

// A message whose `type` one side does not know is dropped without an error the user can act on.
// Each direction therefore has one authoritative list, the union in src/protocol/messages.ts as the
// type checker resolves it, and every other place that spells a type is compared with that list.

const root = new URL("../../", import.meta.url);
const messagesPath = "src/protocol/messages.ts";
const validatorPath = "src/protocol/validator.ts";
// The chat's message switch moved from the chat panel manager to its messages part (unit 30 lane 3); the owner window's
// requests and the owner session actions are handled by parts outside src/modules/<feature>/host.ts.
const panelMessagesPath = "src/infrastructure/vscode/chat/panels/messages.ts";
const partHosts = ["src/infrastructure/vscode/chat/panels/control-center.ts", "src/modules/owners/session-actions.ts"];
const contractPanelPath = "src/infrastructure/vscode/windows/contract-panel.ts";

/** The chat webview: chat.js and its feature modules. Its requests go through parseClientMessage. */
// The notes screen moved from chat/ to control/notes/ (unit E10); it keeps the chat feature module contract.
const isChatSource = path => ["static/js/chat.js", "static/js/control/home/home.js", "static/js/settings-home.js"].includes(path) || /^static\/js\/(?:chat\/(?:[^/]+\/)?|control\/notes\/)[^/]+\.js$/.test(path);
/** The contract panel is a second webview whose host reads its requests without parseClientMessage. */
const contractSource = "static/js/contracts.js";
const secretManagerSource = "static/js/secret-manager.js";
const secretManagerPath = "src/infrastructure/vscode/windows/secret-manager.ts";
const centerSource = "static/js/boot/control-center.js";
const workSources = ["static/js/control/owners/work-detail.js", "static/js/work-chat-api.js", "static/js/control/owners/work-list.js", "static/js/control/owners/bar.js", "static/js/control/owners/model-menu.js", "static/js/viewers/helper-report/helper-report.js", "static/js/team-room.js"];
// Archify is a custom editor with its own host message handler: its status page and the official viewer's bridge.
const archifySources = ["static/js/archify.js", "static/js/archify-viewer.js", "static/js/erd-viewer.js"];

// Known mismatches. An entry names the type, where it is spelled and why it is tolerated; an entry
// that no longer describes the source fails the test, so these lists cannot go stale.

/** Sent by the chat webview, rejected by parseClientMessage. */
const sentButNotValidated = [];
/** Named in the validator's allow-list or in its switch, but not in both. */
const validatorListDisagreements = [];
/** Accepted by parseClientMessage, without a case in handleMessage. */
const validatedButNotHandled = [
  {type:"work.pending.action", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"Explicit recovery of a failed unassigned message is owned by the unified work screen and its source chat."},
  {type:"work.chat.open", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The unified work window binds an inline view to its exact session owner."},
  {type:"work.chat.message", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The unified work window forwards the registered session's messages to the same chat controller."},
  {type:"work.session.label", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"Session labels are stored by the unified work window's flow store, not by a chat."},
  {type:"work.session.reopen", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"Closed owner sessions are reopened from the work tab, whose window keeps them in its flow store."},
  {type:"work.session.add", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window adds a conductor chat's owner; the window hands it to that chat as its own session.add."},
  {type:"work.session.close", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window closes an owner; the window hands it to that chat as its own session.close."},
  {type:"work.session.reset", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window resets one owner's conversation; the window hands it to that chat as its own session.reset."},
  {type:"work.session.compact", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window compacts one owner's conversation; the window hands it to that chat as its own session.compact."},
  {type:"work.session.detach", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window detaches an owner as a single; the window hands it to that conductor chat's owner actions, which open the single chat."},
  {type:"work.session.stop", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window stops one owner's running turn; the window hands it to that chat's controller."},
  {type:"work.session.model", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window sets one owner's model; the window hands it to that chat's panel state."},
  {type:"work.query.cancel", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window cancels one waiting query; the window hands it to that chat's queue withdrawal."},
  {type:"work.room.open", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window opens the owners' room, which the host then shows in that chat."},
  {type:"work.helper.report", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The owner window reads a helper's request and report from the runtime store for its modal; no chat is involved."},
  {type:"docs.sync.request", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"Document context synchronization is served by the project control center window."},
  {type:"experience.request", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"Run evidence and lesson searches are served by the project control center window."},
  {type:"image.tool.save", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The settings image tool saves its new file through the settings home window."},
  {type:"image.tool.reveal", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"Only the settings home window knows the files its image tool saved."},
  {type:"developer.apply", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"Only the settings home of the Agent Factory source workspace runs its release tooling."},
  {type:"developer.reload", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The developer tab of the settings home reloads the window after it applied a build."},
  {type:"secret.delete", source:secretManagerPath, reason:"Only the separate secure key management page deletes a key; chats never do."},
  {type:"secret.prepare", source:secretManagerPath, reason:"Values are added in the secure key management page; the chat's lock button opens it."},
  {type:"secret.store", source:secretManagerPath, reason:"Values are stored from the secure key management page; chats attach key names only."},
];
/** Accepted by parseClientMessage but absent from ClientMessage, or declared there and never accepted. */
const clientDeclarationDisagreements = [];
/** Handled by the chat webview, absent from HostMessage. */
const handledButNotDeclared = [
  {type:"control.center.project", source:"src/infrastructure/vscode/windows/control-center-window.ts", reason:"The home presenter also receives the control center's private project initialization message."},
];
/** Declared in HostMessage and deliberately ignored by the chat webview. */
const intentionallyUnhandled = [
  {type:"secret.challenge", source:secretManagerSource, reason:"Only the secure key management page seals values."},
  {type:"secret.stored", source:secretManagerSource, reason:"Store results are shown by the secure key management page."},
  {type:"secret.deleted", source:secretManagerSource, reason:"Deletion failures are shown by the secure key management page."},
  {type:"variables.section", source:secretManagerSource, reason:"Only the Variables window switches tabs when a chat's \"/\" or \"$\" menu opens it."},
  {type:"work.pending.result", source:"static/js/control/flow/flow.js", reason:"The work screen settles its pending recovery buttons; the source chat receives normal queue events."},
  {type:"work.session.label.result", source:"static/js/control/flow/flow.js", reason:"Only the work screen edits session labels and settles their save result."},
  {type:"work.helper.report.result", source:"static/js/viewers/helper-report/helper-report.js", reason:"Only the owner window's helper modal shows a helper's request and report."},
  {type:"work.chat.view", source:"static/js/control/owners/work-detail.js", reason:"The unified work screen owns the embedded session channel."},
  {type:"work.selection", source:centerSource, reason:"Legacy session links select a record in the unified work screen."},
  {type:"requests.state", source:"static/js/control/flow/flow.js", reason:"Tracked requests are rendered by the control center's flow graph."},
  {type:"control.flow.snapshot", source:"static/js/control/flow/flow.js", reason:"Message flow observations belong to the control center."},
  {type:"control.flow.owners", source:"static/js/control/flow/flow.js", reason:"Owner marks (primary session, calls, reservations) belong to the work tab's owner window."},
  {type:"control.flow.selection", source:"static/js/control/flow/flow.js", reason:"Message navigation belongs to the control center."},
  {type:"usage.report", source:"static/js/control/dashboard/dashboard.js", reason:"Project usage is rendered in the control center."},
  {type:"usage.account.report", source:"static/js/control/dashboard/dashboard.js", reason:"Account usage is rendered in the dashboard."},
  {type:"control.notes.open", source:centerSource, reason:"Notes navigation and draft recovery belong to the control center."},
  {type:"control.notes.select", source:centerSource, reason:"Stored note selection belongs to the independent notes panel."},
  {type:"control.docs.open", source:centerSource, reason:"Document selection belongs to the independent documents panel."},
  {type:"control.logs.selection", source:centerSource, reason:"Exact log selection belongs to the project control center."},
  {type:"logs.runs", source:"static/js/control/logs/logs.js", reason:"The log catalogue is only rendered in the project control center."},
  {type:"logs.page", source:"static/js/control/logs/logs.js", reason:"Log pages are only rendered in the project control center."},
  {type:"tools.catalog", source:"static/js/control/tools/tools.js", reason:"The tool catalog is only rendered in the project control center."},
  {type:"image.tool.saved", source:"static/js/image-tool.js", reason:"Only the settings image tool settles its save result."},
  {type:"developer.tools", source:"static/js/developer-tools.js", reason:"Only the settings home shows the developer tab."},
  {type:"developer.apply.progress", source:"static/js/developer-tools.js", reason:"Only the settings developer tab shows its apply progress."},
  {type:"developer.apply.result", source:"static/js/developer-tools.js", reason:"Only the settings developer tab settles its apply result."},
  {type:"docs.list", source:"static/js/control/docs/docs.js", reason:"The Document list is only rendered in the project control center."},
  {type:"docs.tree.state", source:"static/js/control/docs/docs.js", reason:"Document explorer preferences belong to the control center."},
  {type:"docs.read", source:"static/js/control/docs/docs.js", reason:"Documents are only rendered in the project control center."},
  {type:"docs.changed", source:"static/js/control/docs/docs.js", reason:"Document folder changes only reload the project control center's Document viewer."},
  {type:"docs.diagram", source:"static/js/control/docs/docs.js", reason:"Linked diagrams are only rendered in the project control center's Document viewer."},
  {type:"docs.sync.result", source:"static/js/control/docs/docs.js", reason:"Document context synchronization results only settle the project control center's Document viewer."},
  {type:"experience.result", source:"static/js/control/docs/experience.js", reason:"Run evidence and lesson searches are only rendered in the project control center."},
  {type:"request.view", source:centerSource, reason:"Readonly requests are displayed in the control center."},
  {type:"team.rooms", source:"static/js/team-room.js", reason:"Team rooms are listed only in the control center's work list and chat screen."},
  {type:"team.room.result", source:"static/js/team-room.js", reason:"A team room's conversation is shown only in the control center's work list and chat screen."},
  {type:"worker.visibility.result", source:centerSource, reason:"Project visibility preferences belong to the control center."},
];

/**
 * postMessage arguments whose `type` is not a literal (a variable, a helper parameter) or that spread a
 * variable after `type`, which could replace it.
 * Key: "<file> <argument source>"; value: every type that call can send.
 */
const dynamicSends = {
  // Relay of the already audited maestro, queue, performer and role-pool send sites; navigation is consumed locally.
  'static/js/boot/control-center.js message': [],
  // A private iframe transport wraps HostMessage; it is not a ClientMessage send.
  'static/js/control/owners/work-detail.js { channel: "agent-factory-work-host", chatId, action: data.message ? "message" : "mode", ...data }': [],
  // The configuration-only API forwards the already-checked call sites below through canPost.
  'static/js/chat.js message': [],
  // composer.js submit and sendEditedMessage: `message` holds id, text and settings and no `type`, so the spread cannot rename the request.
  'static/js/chat/queue/composer.js { type: "chat.send", ...message }': ["chat.send"],
  // providers.js startInstall: its three callers pass literal provider update or CLI install requests.
  'static/js/chat/composer-settings/providers.js message': ["providers.update", "providers.cli.install"],
  // bot.js saveBotPrompt: botPromptPending is assigned { requestId, prompt, character } on the preceding lines.
  'static/js/chat/bot.js { type: "bot.prompt.save", ...botPromptPending }': ["bot.prompt.save"],
  // work-units.js: the click handlers of a loop over ["create", "merge", "refresh"].
  'static/js/chat/work-units.js { type: "worktree." + action }': ["worktree.create", "worktree.merge", "worktree.refresh"],
  // task-actions.js (split from task-flow.js at unit 30): target holds only the validated task-deletion target fields.
  'static/js/chat/helpers/task-actions.js { type: "task.delete", ...target }': ["task.delete"],
  // workers-view.js workerAction: `message` is one of the literal worker actions built by the worker detail.
  'static/js/chat/conductor/workers-view.js message': ["worker.command", "worker.stop", "worker.handoff"]
};

const usedDynamicSends = new Set();

const sources = new Map();
function parse(path) {
  if (!sources.has(path)) {
    const text = readFileSync(new URL(path, root), "utf8");
    sources.set(path, ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS));
  }
  return sources.get(path);
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, child => walk(child, visit));
}

function find(node, accept, label) {
  let found;
  walk(node, candidate => { if (!found && accept(candidate)) found = candidate; });
  assert.ok(found, `${label} was not found; update the extractor in this test`);
  return found;
}

const where = node => `${node.getSourceFile().fileName}:${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
const unique = values => [...new Set(values)].sort();
const difference = (left, right) => unique(left).filter(value => !right.includes(value));

/** Every string an expression can evaluate to, or undefined when it is not a literal choice. */
function literals(expression) {
  if (ts.isParenthesizedExpression(expression)) return literals(expression.expression);
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  if (ts.isConditionalExpression(expression)) {
    const [yes, no] = [literals(expression.whenTrue), literals(expression.whenFalse)];
    return yes && no ? [...yes, ...no] : undefined;
  }
  return undefined;
}

/**
 * A broken pattern must not pass as "nothing to compare": an extractor has to find something, and at
 * least half of what a plain text search for the same construct counts in the same source.
 */
function extracted(label, types, node, pattern) {
  const crude = new Set([...node.getText().matchAll(pattern)].map(match => match[1])).size;
  assert.ok(types.length > 0, `${label}: the extractor found no types`);
  assert.ok(types.length * 2 >= crude, `${label}: the extractor found ${types.length} types where the source text has ${crude}`);
  return unique(types);
}

const casePattern = /\bcase\s+["']([^"']+)["']\s*:/g;

/** Case labels of every `switch (<subject>)` below a node. */
function switchCases(label, node, subject) {
  const types = [];
  walk(node, candidate => {
    if (!ts.isSwitchStatement(candidate) || candidate.expression.getText() !== subject) return;
    for (const clause of candidate.caseBlock.clauses) {
      if (!ts.isCaseClause(clause)) continue;
      const values = literals(clause.expression);
      assert.ok(values, `${label}: ${where(clause)} has a case that is not a string literal`);
      types.push(...values);
    }
  });
  return extracted(label, types, node, casePattern);
}

/** Literals compared with `<subject>` through ===, !==, == or != below a node. */
function comparedTypes(node, subject) {
  const operators = [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken];
  const types = [];
  walk(node, candidate => {
    if (!ts.isBinaryExpression(candidate) || !operators.includes(candidate.operatorToken.kind)) return;
    for (const [side, other] of [[candidate.left, candidate.right], [candidate.right, candidate.left]]) {
      if (subject.test(side.getText()) && literals(other)) types.push(...literals(other));
    }
  });
  return types;
}

/** True when a spread operand is written out as object literals that hold no `type`. */
function spreadsNoType(expression) {
  if (ts.isParenthesizedExpression(expression)) return spreadsNoType(expression.expression);
  if (ts.isConditionalExpression(expression)) return spreadsNoType(expression.whenTrue) && spreadsNoType(expression.whenFalse);
  return ts.isObjectLiteralExpression(expression) && expression.properties.every(item =>
    !ts.isSpreadAssignment(item) && item.name && !ts.isComputedPropertyName(item.name) && item.name.getText().replace(/["']/g, "") !== "type");
}

/** Types passed to `<anything>.postMessage(...)` in one file, with every call site accounted for. */
function sentTypes(path) {
  const source = parse(path);
  const types = [];
  let calls = 0;
  walk(source, node => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "postMessage") return;
    calls += 1;
    const argument = node.arguments[0];
    const property = argument && ts.isObjectLiteralExpression(argument)
      ? argument.properties.find(item => ts.isPropertyAssignment(item) && item.name.getText().replace(/["']/g, "") === "type") : undefined;
    // Only a spread written after `type` can replace it.
    const renamed = property && argument.properties.slice(argument.properties.indexOf(property) + 1)
      .some(item => ts.isSpreadAssignment(item) && !spreadsNoType(item.expression));
    const values = property && !renamed ? literals(property.initializer) : undefined;
    if (values) return void types.push(...values);
    const key = `${path} ${argument ? argument.getText().replace(/\s+/g, " ") : ""}`;
    assert.ok(Object.hasOwn(dynamicSends, key),
      `${where(node)} sends a message whose type is not a literal; list the types it can send in dynamicSends under ${JSON.stringify(key)}`);
    usedDynamicSends.add(key);
    types.push(...dynamicSends[key]);
  });
  // A call the syntax walk does not see (an alias, a renamed helper) would otherwise go unchecked.
  const textual = [...source.text.matchAll(/\bpostMessage\s*\(/g)].length;
  assert.equal(calls, textual, `${path}: ${textual} postMessage( occurrences in the text, ${calls} recognized as calls`);
  return types;
}

function staticScripts() {
  return readdirSync(new URL("static/js/", root), { recursive: true })
    .map(name => "static/js/" + String(name).replaceAll("\\", "/")).filter(name => name.endsWith(".js")).sort();
}

/** The `type` literals of an exported union in messages.ts, with imported and intersected members resolved. */
function declaredTypes(alias) {
  const config = fileURLToPath(new URL("tsconfig.json", root));
  const { options } = ts.getParsedCommandLineOfConfigFile(config, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw new Error(String(diagnostic.messageText)); } });
  const file = fileURLToPath(new URL(messagesPath, root));
  const program = declaredTypes.program ??= ts.createProgram([file], { ...options, noEmit: true });
  const checker = program.getTypeChecker();
  const declaration = find(program.getSourceFile(file), node => ts.isTypeAliasDeclaration(node) && node.name.text === alias, alias);
  const union = checker.getTypeAtLocation(declaration.name);
  const types = [];
  for (const member of union.isUnion() ? union.types : [union]) {
    const property = checker.getPropertyOfType(member, "type");
    assert.ok(property, `${alias}: member ${checker.typeToString(member)} has no type property`);
    const type = checker.getTypeOfSymbol(property);
    for (const literal of type.isUnion() ? type.types : [type]) {
      assert.ok(literal.isStringLiteral(), `${alias}: type ${checker.typeToString(literal)} is not a string literal`);
      types.push(literal.value);
    }
  }
  return extracted(alias, types, declaration, /\btype: ((?:"[^"]+"(?: \| )?)+)/g);
}

/** Fails on a mismatch that is not listed, and on a listed one that no longer occurs. */
function assertOnly(label, mismatches, exceptions) {
  assert.deepEqual(unique(mismatches), unique(exceptions.map(item => item.type)), label);
}

test("every chat request type is sent, validated, handled and declared under the same name", function () {
  const scripts = staticScripts();
  const chatScripts = scripts.filter(isChatSource);
  const sendingScripts = scripts.filter(path => /\bpostMessage\b/.test(parse(path).text));
  // A new script that posts messages must be assigned to a channel before its types can be checked.
  // role-pools.js and performers.js post only on the control center's private role.pool.control channel;
  assert.deepEqual(difference(sendingScripts, [...chatScripts, ...workSources, contractSource, secretManagerSource, centerSource, "static/js/control/logs/logs.js", "static/js/control/docs/docs.js", "static/js/control/tools/tools.js", "static/js/image-tool.js", "static/js/developer-tools.js", "static/js/control/docs/experience.js", "static/js/control/dashboard/dashboard.js", "static/js/control/flow/flow.js", "static/js/control/flow/graph.js", "static/js/role-pools.js", "static/js/performers.js", ...archifySources]), []);
  const sent = unique([...chatScripts, "static/js/control/owners/work-detail.js", "static/js/team-room.js", centerSource, "static/js/control/logs/logs.js", "static/js/control/docs/docs.js", "static/js/control/tools/tools.js", "static/js/image-tool.js", "static/js/developer-tools.js", "static/js/control/docs/experience.js", "static/js/control/dashboard/dashboard.js", "static/js/control/flow/flow.js", "static/js/control/flow/graph.js"].flatMap(sentTypes));
  assert.ok(sent.length > 0, "the chat webview sends no types");
  assert.deepEqual(difference(Object.keys(dynamicSends), [...usedDynamicSends]), [], "dynamicSends lists a call that no longer exists");

  const validator = parse(validatorPath);
  const allowList = find(validator, node => ts.isVariableDeclaration(node) && node.name.getText() === "clientMessageTypes", "clientMessageTypes");
  const allowed = [];
  walk(allowList.initializer, node => {
    if (!ts.isArrayLiteralExpression(node)) return;
    for (const element of node.elements) {
      assert.ok(literals(element), `${where(element)}: clientMessageTypes holds a value that is not a string literal`);
      allowed.push(...literals(element));
    }
  });
  const parser = find(validator, node => ts.isFunctionDeclaration(node) && node.name?.text === "parseClientMessage", "parseClientMessage");
  const parsed = switchCases("parseClientMessage", parser, "value.type");
  assert.ok(allowed.length > 0 && allowed.length * 2 >= parsed.length, `clientMessageTypes: ${allowed.length} types for ${parsed.length} parser cases`);
  assert.equal(allowed.length, new Set(allowed).size, "clientMessageTypes repeats a type");
  // parseClientMessage rejects a type missing from the allow-list first and one without a case last.
  const accepted = unique(allowed).filter(type => parsed.includes(type));
  assertOnly("validator allow-list and parser cases disagree", [...difference(allowed, parsed), ...difference(parsed, allowed)], validatorListDisagreements);

  const handler = find(parse(panelMessagesPath), node => ts.isMethodDeclaration(node) && node.name.getText() === "handle", "handleMessage");
  // The panel shell hands a feature's messages to that feature's host (src/modules/<feature>/host.ts, `handle`).
  const featureHosts = readdirSync(new URL("src/modules/", root), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && readdirSync(new URL(`src/modules/${entry.name}/`, root)).includes("host.ts"))
    .map(entry => `src/modules/${entry.name}/host.ts`).sort();
  assert.ok(featureHosts.length > 0, "no feature host was found; update the extractor in this test");
  const handled = unique([switchCases("handleMessage", handler, "message.type"), ...[...featureHosts, ...partHosts].map(path => switchCases(path,
    find(parse(path), node => ts.isMethodDeclaration(node) && node.name.getText() === "handle", `${path} handle`), "message.type"))].flat());
  const declared = declaredTypes("ClientMessage");

  assertOnly("sent by the chat webview but rejected by parseClientMessage", difference(sent, accepted), sentButNotValidated);
  assertOnly("accepted by parseClientMessage but not handled by handleMessage", difference(accepted, handled), validatedButNotHandled);
  assertOnly("parseClientMessage and the ClientMessage union disagree",
    [...difference(accepted, declared), ...difference(declared, accepted)], clientDeclarationDisagreements);
});

test("every host message type is declared and handled by its chat or control-center webview", function () {
  const chat = parse("static/js/chat.js");
  const listener = find(chat, node => ts.isCallExpression(node) && node.expression.getText() === "window.addEventListener"
    && literals(node.arguments[0])?.[0] === "message", "the chat message listener");
  // The listener hands the boot script's own messages to the area handlers of chat/host-messages/ (unit 30).
  const areas = ["setup", "conversation", "run"];
  for (const area of areas) assert.match(listener.getText(), new RegExp(`chat${area[0].toUpperCase() + area.slice(1)}Messages\\.receive\\(message\\)`), `${area} messages are handed over`);
  const dispatched = areas.flatMap(area => switchCases(`${area} host messages`, find(parse(`static/js/chat/host-messages/${area}-messages.js`),
    node => ts.isFunctionDeclaration(node) && node.name?.text === "receive", `${area} receive`), "message.type"));
  // Feature modules branch again on the message they were handed.
  const compared = staticScripts().filter(isChatSource).flatMap(path => {
    // canPost compares outbound requests; only mount handles inbound configuration messages.
    const source = path === "static/js/settings-home.js" ? find(parse(path), node => ts.isMethodDeclaration(node) && node.name.getText() === "mount", "settings home mount") : parse(path);
    return comparedTypes(source, /^(?:message|data)\??\.type$/);
  });
  const handled = unique([...dispatched, ...compared]);
  const declared = declaredTypes("HostMessage");

  assertOnly("handled by the chat webview but absent from HostMessage", difference(handled, declared), handledButNotDeclared);
  assertOnly("declared in HostMessage but not handled by the chat webview", difference(declared, handled), intentionallyUnhandled);
});

test("the Variables page and its window use the same message types", function () {
  const window = parse(secretManagerPath);
  const requested = unique(sentTypes(secretManagerSource));
  assert.deepEqual(requested, ["promptShortcuts.delete", "promptShortcuts.list", "promptShortcuts.save", "secret.delete", "secret.list", "secret.prepare", "secret.store"]);
  assert.deepEqual(unique(switchCases("secret manager", window, "message?.type")), requested);
});

test("the contract panel and its webview use the same message types", function () {
  const panel = parse(contractPanelPath);
  const webview = parse(contractSource);
  const requested = unique(sentTypes(contractSource));
  const answered = unique(sentTypes(contractPanelPath));
  assert.ok(requested.length > 0 && answered.length > 0, "the contract panel exchanges no types");
  assert.deepEqual(requested, unique(comparedTypes(panel, /^message\??\.type$/)));
  assert.deepEqual(answered, unique(comparedTypes(webview, /^message\??\.type$/)));
});
