import type * as GeneralSettingsTypes from "../common/types/general-settings";
import type * as AgentRuntimeTypes from "../common/types/agent-runtime";
import type * as NoteStoreTypes from "../infrastructure/vscode/settings/note-store";
import type * as MessagesTypes from "./messages";
import { validGeneralSetting } from "../common/types/general-settings";
import { parseDocumentContext, parseExperienceInput, type ExperienceAction } from "../common/types/document-context";
import { parseTestEnvironmentRequest } from "./test-environment";
import { parseDocsAuditSchedule } from "../common/types/docs-audit";
import { isBotModel } from "../modules/chat/bot-model";
import { parseControlHomeMessage } from "./control-home";
import { parseRequestTrackingMessage } from "./request-tracking";
import { COMPANION_ACTIONS, type CompanionAction } from "../modules/chat/companion";
import { validNoteFolder, validNoteAttachment } from "../infrastructure/vscode/settings/note-store";
import { DOCUMENT_SOURCES, type DocumentSource } from "../infrastructure/vscode/windows/document-library";
import { AGENT_ROLES, validAgentValue } from "../core/config/agent-settings";
import { parseAgentPermissions } from "../common/types/agent-permissions";
import { parseAgentFastModes, parseAgentModels, parseModelFastModes } from "../common/types/agent-models";
import { BUSINESS_MODES, parseIntentAnswerBinding, parseInterviewAnswerSelection, type BusinessMode } from "../common/types/business-mode";
export { parseInterviewQuestion } from "../common/types/business-mode";
import { TASK_SELECTIONS, type TaskSelection } from "../modules/chat/task-selection";
import type { UserShellRecord } from "../modules/chat/user-shell-context";
import { STATUS_ITEM_IDS, type StatusItemId } from "../core/config/types";
import type { AttachmentKind, AttachmentReference } from "../common/types/attachment";
import type { ClientMessage, RunLogQuery } from "./messages";
import { PROVIDER_IDS, PLUGIN_UPDATE_MODES, SETUP_TARGETS, FACTORY_SOFTWARE_IDS, type FactorySoftwareId, type ProviderId, type PluginUpdateMode, type SetupTarget } from "../common/types/provider";

function logUsageScope(raw: Record<string, unknown>): Pick<RunLogQuery, "provider" | "providers" | "model" | "runFrom" | "runTo"> | undefined {
  const result: Pick<RunLogQuery, "provider" | "providers" | "model" | "runFrom" | "runTo"> = {};
  if (raw.providers !== undefined) {
    if (raw.provider !== undefined || !Array.isArray(raw.providers) || raw.providers.some(value => typeof value !== "string" || value.length > 4096 || value.includes("\0"))) return undefined;
    result.providers = [...new Set(raw.providers as string[])];
  }
  for (const key of ["provider", "model", "runFrom", "runTo"] as const) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== "string" || raw[key].length > 4096 || raw[key].includes("\0")) return undefined;
    if ((key === "runFrom" || key === "runTo") && !Number.isFinite(Date.parse(raw[key]))) return undefined;
    result[key] = raw[key];
  }
  if (result.runFrom && result.runTo && Date.parse(result.runFrom) >= Date.parse(result.runTo)) return undefined;
  return result;
}

const clientMessageTypes = new Set([
  "agent.defaults.save", "agent.defaults.fast", "agent.preset", "agent.preset.field", "agent.preset.fast",
  "client.ready",
  "worktree.create", "worktree.merge", "worktree.refresh", "worktree.repositories",
  "deploy.detect", "deploy.run", "deploy.token",
  "notes.list", "notes.folder.create", "notes.folder.rename", "notes.folder.move",
  "notes.save", "notes.insert", "notes.draft.accepted",
  "notes.attachment.add", "notes.attachment.import", "notes.attachment.preview", "notes.attachment.open", "notes.attachment.download",
  "promptShortcuts.list", "promptShortcuts.save", "promptShortcuts.delete",
  "bots.configure", "bot.interact",
  "desktopBot.reveal", "desktopBot.status",
  "bot.talk",
  "bot.prompt.save",
  "bot.model.save",
  "bot.character.save",
  "execution.select",
  "reference.copy",
  "message.copy",
  "chat.fork",
  "requests.request", "requests.acknowledge", "requests.reveal", "requests.reveal.result",
  "link.open",
  "image.resolve",
  "image.displayed",
  "chat.send",
  "shell.run",
  "shell.stop",
  "chat.status",
  "decision.approve",
  "sudo.reply",
  "secret.prepare",
  "secret.store",
  "secret.list",
  "secret.delete",
  "host.dialog.result",
  "run.cancel",
  "queue.resume",
  "client.log",
  "debug.report",
  "queue.answer",
  "queue.remove",
  "session.migrate",
  "conversation.clear",
  "goal.control",
  "sessions.request",
  "models.request",
  "usage.refresh",
  "providers.request",
  "providers.detect",
  "providers.configure",
  "providers.pick",
  "providers.update",
  "providers.cli.install",
  "providers.versions.request",
  "providers.updateMode.select",
  "providers.auth.request",
  "providers.login",
  "providers.setup",
  "testing.request",
  "providers.dependencies.detect",
  "providers.testTools.detect",
  "providers.managed.install",
  "providers.testTools.setup",
  "providers.dependencies.configure",
  "providers.dependencies.pick",
  "session.select",
  "agents.request",
  "history.request",
  "contract.open",
  "contracts.request",
  "project.tasks.request",
  "worker.command",
  "worker.stop",
  "worker.handoff",
  "supervision.request",
  "team.history.request",
  "team.run.open",
  "team.run.result",
  "team.room.request",
  "owners.room.request",
  "owners.room.post",
  "owners.reservation.cancel",
  "handoff.models.request",
  "worker.order",
  "worker.visibility",
  "conductor.control",
  "conductor.resync",
  "project.task.open",
  "control.center.open",
  "control.logs.open",
  "control.view.open",
  "control.home.settings",
  "control.tabs.order",
  "control.flow.collapsed",
  "control.flow.sessionLimit",
  "docs.tree.state",
  "experience.request",
  "docs.sync.request",
  "docs.list.request",
  "tools.request",
  "docs.read.request",
  "docs.diagram.request",
  "docs.open",
  "worker.chat.open",
  "work.chat.open",
  "work.chat.message",
  "work.pending.action",
  "work.session.label",
  "work.session.reopen",
  "session.close",
  "session.reset",
  "session.compact",
  "session.reopen",
  "session.add",
  "work.session.add",
  "work.session.close",
  "work.session.reset",
  "work.session.compact",
  "work.session.stop",
  "work.session.model",
  "work.query.cancel",
  "work.room.open",
  "work.helper.report",
  "logs.runs.request",
  "usage.request",
  "usage.account.request",
  "logs.read.request",
  "conversations.request",
  "conversation.read",
  "task.stop",
  "task.delete",
  "workflow.close",
  "workflow.decision",
  "workflow.answer",
  "agent.open",
  "attachments.pick",
  "attachments.addUris",
  "attachments.createText",
  "attachments.createImage",
  "attachments.createFile",
  "attachments.restore",
  "attachment.revealConverted",
  "attachment.convert",
  "attachment.converted",
  "attachment.conversionFailed",
  "image.tool.save",
  "image.tool.reveal",
  "developer.apply",
  "developer.reload",
  "attachment.open",
  "attachment.remove",
  "composer.settings",
  "workIsolation.set",
  "chat.role",
  "general.set",
  "docsAudit.set",
  "docsAudit.started",
  "status.reorder"
]);
const attachmentKinds = new Set<AttachmentKind>(["file", "folder", "image"]);
const statusItemIds = new Set<string>(STATUS_ITEM_IDS);
const reasoningEfforts = new Set(["none", "low", "medium", "high", "xhigh", "max"]);

export function parseClientMessage(value: unknown): ClientMessage | undefined {
  if (!isRecord(value) || typeof value.type !== "string" || !clientMessageTypes.has(value.type)) {
    return undefined;
  }

  switch (value.type) {
    case "testing.request": return parseTestEnvironmentRequest(value);
    case "host.dialog.result":
      if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id) || typeof value.confirmed !== "boolean") return undefined;
      return { type: "host.dialog.result", id: value.id, confirmed: value.confirmed };
    case "sudo.reply":
      if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id)) return undefined;
      if (value.cancelled === true) return { type: "sudo.reply", id: value.id, cancelled: true };
      if ([value.key, value.iv, value.data].every(part => typeof part === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(part)))
        return { type: "sudo.reply", id: value.id, key: value.key as string, iv: value.iv as string, data: value.data as string };
      return undefined;
    case "secret.prepare":
      if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id)) return undefined;
      return { type: "secret.prepare", id: value.id };
    case "secret.store":
      if (typeof value.id !== "string" || !/^[0-9a-f-]{36}$/.test(value.id) ||
          typeof value.name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value.name)) return undefined;
      if ([value.key, value.iv, value.data].every(part => typeof part === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(part)))
        return { type: "secret.store", id: value.id, name: value.name, key: value.key as string, iv: value.iv as string, data: value.data as string };
      return undefined;
    case "secret.list":
      return { type: "secret.list" };
    case "secret.delete":
      if (typeof value.name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value.name)) return undefined;
      return { type: "secret.delete", name: value.name };
    case "worktree.create":
      if (![value.repository, value.name, value.base].every(v => typeof v === "string")) return undefined;
      if (![value.repository, value.name, value.base].every(v => (v as string).trim())) return undefined;
      return { type: value.type, repository: value.repository as string, name: value.name as string, base: value.base as string };
    case "deploy.detect":
      return { type: value.type };
    case "deploy.token":
      return typeof value.secret === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(value.secret) ? { type: value.type, secret: value.secret } : undefined;
    case "deploy.run": {
      if (!Number.isSafeInteger(value.workflowId) || (value.workflowId as number) <= 0 || !isRecord(value.inputs)) return undefined;
      const entries = Object.entries(value.inputs);
      if (entries.length > 25 || !entries.every(([key, item]) => /^[A-Za-z_][A-Za-z0-9_-]{0,99}$/.test(key) &&
        (typeof item === "boolean" || (typeof item === "string" && item.length <= 1000)))) return undefined;
      return { type: value.type, workflowId: value.workflowId as number, inputs: Object.fromEntries(entries) as Record<string, string | boolean> };
    }
    case "worktree.repositories":
    case "worktree.merge":
    case "worktree.refresh":
      return { type: value.type };
    case "providers.dependencies.detect":
    case "providers.testTools.detect":
    case "providers.testTools.setup":
    case "providers.managed.install":
      return { type: value.type };
    case "providers.dependencies.configure":
      if (!FACTORY_SOFTWARE_IDS.includes(value.dependency as FactorySoftwareId) || typeof value.path !== "string"
          || value.path.length > 4096 || /[\u0000-\u001f]/.test(value.path)) return undefined;
      return { type: value.type, dependency: value.dependency as FactorySoftwareId, path: value.path };
    case "providers.dependencies.pick":
      return FACTORY_SOFTWARE_IDS.includes(value.dependency as FactorySoftwareId)
        ? { type: value.type, dependency: value.dependency as FactorySoftwareId } : undefined;
    case "providers.configure":
      if (!PROVIDER_IDS.includes(value.provider as ProviderId) || typeof value.path !== "string"
          || value.path.length > 4096 || /[\u0000-\u001f]/.test(value.path)) return undefined;
      return { type: value.type, provider: value.provider as ProviderId, path: value.path };
    case "providers.pick":
    case "providers.login":
      return PROVIDER_IDS.includes(value.provider as ProviderId)
        ? { type: value.type, provider: value.provider as ProviderId } : undefined;
    case "providers.setup":
      if (!Array.isArray(value.targets) || value.targets.length < 1 || value.targets.length > SETUP_TARGETS.length
          || !value.targets.every(target => SETUP_TARGETS.includes(target as SetupTarget))) return undefined;
      return { type: value.type, targets: [...new Set(value.targets as SetupTarget[])] };
    case "providers.updateMode.select":
      if (!PLUGIN_UPDATE_MODES.includes(value.mode as PluginUpdateMode)) return undefined;
      return { type: value.type, mode: value.mode as PluginUpdateMode };
    case "bot.interact":
      return COMPANION_ACTIONS.includes(value.action as CompanionAction) ? { type: value.type, action: value.action as CompanionAction } : undefined;
    case "bots.configure":
      return typeof value.enabled === "boolean" ? { type: value.type, enabled: value.enabled } : undefined;
    case "desktopBot.reveal":
      return { type: value.type };
    case "desktopBot.status":
      return typeof value.connected === "boolean" && typeof value.visible === "boolean"
        ? { type: value.type, connected: value.connected, visible: value.visible } : undefined;
    case "bot.character.save":
      return value.character === "lumi" || value.character === "factory" ? { type: value.type, character: value.character } : undefined;
    case "bot.model.save":
      return isBotModel(value.model) ? { type: value.type, model: value.model } : undefined;
    case "bot.prompt.save":
      return typeof value.requestId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value.requestId) && typeof value.prompt === "string" && (value.character === undefined || value.character === "lumi" || value.character === "factory")
        ? { type: value.type, requestId: value.requestId, prompt: value.prompt, character: value.character as "lumi" | "factory" | undefined } : undefined;
    case "bot.talk":
      return typeof value.requestId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value.requestId) &&
        typeof value.text === "string" && value.text.trim().length > 0
        ? { type: value.type, requestId: value.requestId, text: value.text } : undefined;
    case "image.displayed":
      return isRuntimeId(value.runId) && typeof value.imageId === "string" && value.imageId.length > 0 && value.imageId.length <= 512 &&
        typeof value.digest === "string" && /^[a-f0-9]{64}$/.test(value.digest) && typeof value.displayed === "boolean"
        ? { type: value.type, runId: value.runId, imageId: value.imageId, digest: value.digest, displayed: value.displayed } : undefined;
    case "image.resolve":
    case "link.open":
      if (typeof value.href !== "string" || value.href.length < 1 || value.href.length > 8192 || /[\u0000-\u001f]/.test(value.href)) return undefined;
      if (!/^(?:https?:\/\/|mailto:|file:\/\/|\/|\.\.?\/)/i.test(value.href)) return undefined;
      return { type: value.type, href: value.href };
    case "message.copy":
      if (typeof value.text !== "string" || !value.text.length) return undefined;
      return { type: value.type, text: value.text };
    case "shell.run":
      if (!isShellId(value.id) || typeof value.command !== "string" || !value.command.trim() || value.command.length > USER_SHELL_COMMAND_LIMIT) return undefined;
      return { type: value.type, id: value.id, command: value.command };
    case "shell.stop":
      if (!isShellId(value.id)) return undefined;
      return { type: value.type, id: value.id };
    case "chat.fork":
      if (!isRuntimeId(value.runId) || (value.agentId !== undefined && !isRuntimeId(value.agentId))) return undefined;
      return { type: value.type, runId: value.runId, ...(value.agentId !== undefined ? { agentId: value.agentId } : {}) };
    case "requests.request":
    case "requests.acknowledge":
    case "requests.reveal":
    case "requests.reveal.result":
      return parseRequestTrackingMessage(value);
    case "decision.approve":
      if (!isRuntimeId(value.runId)) return undefined;
      if (value.language !== undefined && value.language !== "ko" && value.language !== "en") return undefined;
      return { type: value.type, runId: value.runId, ...(value.language ? { language: value.language } : {}) };
    case "workIsolation.set":
      if (typeof value.value !== "boolean" || (value.agentId !== undefined && !isRuntimeId(value.agentId))) return undefined;
      return { type: "workIsolation.set", value: value.value, ...(value.agentId !== undefined ? { agentId: value.agentId } : {}) };
    case "chat.role":
      return value.role === "conductor" || value.role === "performer" ? { type: "chat.role", role: value.role } : undefined;
    case "general.set":
      return validGeneralSetting(value.key, value.value) ? { type: "general.set", key: value.key, value: value.value as GeneralSettingsTypes.GeneralSettings[keyof GeneralSettingsTypes.GeneralSettings] } : undefined;
    case "docsAudit.set": {
      const schedule = parseDocsAuditSchedule(value);
      return schedule ? { type: "docsAudit.set", ...schedule } : undefined;
    }
    case "docsAudit.started":
      if (value.messageId !== undefined && (typeof value.messageId !== "string" || !value.messageId || value.messageId.length > 256)) return undefined;
      return { type: "docsAudit.started", ...(typeof value.messageId === "string" ? { messageId: value.messageId } : {}) };
    case "goal.control":
      if (typeof value.action !== "string" || !["get", "refresh", "pause", "cancel", "disable", "reopen"].includes(value.action)) return undefined;
      return { type: "goal.control", action: value.action as AgentRuntimeTypes.GoalAction };
    case "execution.select":
      if (typeof value.mode !== "string" || !["cli-default", "workspace-write", "danger-full-access", "bypass"].includes(value.mode)) return undefined;
      return { type: value.type, mode: value.mode as AgentRuntimeTypes.ExecutionMode };
    case "attachments.createText":
      if (typeof value.text !== "string" || value.text.length < 8_000) return undefined;
      return { type: value.type, text: value.text };
    case "attachments.createFile": {
      if (!isRuntimeId(value.id)
          || typeof value.name !== "string" || !value.name || value.name.length > 255 || /[\\/\x00-\x1f]/.test(value.name) || [".", ".."].includes(value.name)
          || !Number.isSafeInteger(value.size) || (value.size as number) < 0
          || typeof value.data !== "string") return undefined;
      const content = Buffer.from(value.data, "base64");
      if (content.byteLength !== value.size || content.toString("base64") !== value.data) return undefined;
      return { type: value.type, id: value.id, name: value.name, size: value.size as number, data: value.data };
    }
    case "attachment.converted":
    case "image.tool.save":
    case "attachments.createImage": {
      if (!isRuntimeId(value.id)
          || typeof value.name !== "string" || !value.name || value.name.length > 255
          || typeof value.mediaType !== "string" || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(value.mediaType)
          || typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size < 1
          || typeof value.data !== "string"
          || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data)) return undefined;
      if (value.type !== "attachments.createImage" && value.mediaType === "image/gif") return undefined;
      const content = Buffer.from(value.data, "base64");
      if (content.byteLength !== value.size || content.toString("base64") !== value.data) return undefined;
      return { type: value.type, id: value.id, name: value.name, mediaType: value.mediaType, size: value.size, data: value.data };
    }
    case "attachments.restore": {
      if (!Array.isArray(value.attachments)) return undefined;
      const attachments = value.attachments.filter((item): item is { id: string; name: string; target: "composer" | "history" } => isRecord(item)
        && isRuntimeId(item.id)
        && typeof item.name === "string" && item.name.length > 0 && item.name.length <= 255
        && (item.target === "composer" || item.target === "history"))
        .map(item => ({ id: item.id, name: item.name, target: item.target }));
      if (attachments.length !== value.attachments.length) return undefined;
      return { type: value.type, attachments };
    }
    case "attachment.convert":
      if (!isRuntimeId(value.id)
          || typeof value.name !== "string" || !value.name || value.name.length > 255
          || !isRuntimeId(value.requestId)
          || typeof value.mediaType !== "string" || !["image/png", "image/jpeg", "image/webp"].includes(value.mediaType)) return undefined;
      return { type: value.type, id: value.id, name: value.name, requestId: value.requestId, mediaType: value.mediaType };
    case "contract.open":
    case "reference.copy":
    case "attachment.revealConverted":
    case "image.tool.reveal":
    case "attachment.conversionFailed":
    case "attachment.open":
    case "attachment.remove":
      if (!isRuntimeId(value.id)) return undefined;
      return { type: value.type, id: value.id };
    case "notes.folder.move":
      return (value.scope === "global" || value.scope === "workspace") && isRuntimeId(value.requestId)
        && validNoteFolder(value.folder) && value.folder && validNoteFolder(value.parent)
        ? { type: value.type, scope: value.scope, folder: value.folder, parent: value.parent, requestId: value.requestId } : undefined;
    case "notes.folder.create":
    case "notes.folder.rename": {
      if ((value.scope !== "global" && value.scope !== "workspace") || !isRuntimeId(value.requestId)
        || !validNoteFolder(value.name) || !value.name || value.name.includes("/") || value.name !== value.name.trim()) return undefined;
      if (value.type === "notes.folder.create") {
        return validNoteFolder(value.parent) ? { type: value.type, scope: value.scope, parent: value.parent, name: value.name, requestId: value.requestId } : undefined;
      }
      return validNoteFolder(value.folder) && value.folder ? { type: value.type, scope: value.scope, folder: value.folder, name: value.name, requestId: value.requestId } : undefined;
    }
    case "notes.insert": {
      if (typeof value.text !== "string" || !isRuntimeId(value.requestId)) return undefined;
      if (value.attachmentIds === undefined) return { type: value.type, text: value.text, requestId: value.requestId };
      // Attachment identities only: the Host resolves each one to its managed copy in that scope.
      if ((value.scope !== "global" && value.scope !== "workspace") || !Array.isArray(value.attachmentIds) || !value.attachmentIds.length
        || !value.attachmentIds.every(id => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id))
        || new Set(value.attachmentIds).size !== value.attachmentIds.length) return undefined;
      return { type: value.type, text: value.text, requestId: value.requestId, scope: value.scope, attachmentIds: value.attachmentIds as string[] };
    }
    case "notes.draft.accepted":
      return isRuntimeId(value.id) && (value.scope === "global" || value.scope === "workspace") ? { type: value.type, id: value.id, scope: value.scope } : undefined;
    case "notes.list":
      if ((value.scope !== "global" && value.scope !== "workspace") || (value.requestId !== undefined && !isRuntimeId(value.requestId))) return undefined;
      return { type: value.type, scope: value.scope, ...(value.requestId === undefined ? {} : { requestId: value.requestId as string }) };
    case "notes.attachment.add":
      return (value.scope === "global" || value.scope === "workspace") && isRuntimeId(value.id) && isRuntimeId(value.requestId)
        && Number.isSafeInteger(value.revision) && Number(value.revision) >= 0
        ? { type: value.type, scope: value.scope, id: value.id, revision: Number(value.revision), requestId: value.requestId } : undefined;
    case "notes.attachment.import": {
      if ((value.scope !== "global" && value.scope !== "workspace") || !isRuntimeId(value.id) || !isRuntimeId(value.requestId)) return undefined;
      const reference = { type: value.type, scope: value.scope as "global" | "workspace", id: value.id, requestId: value.requestId };
      if (value.uri !== undefined) {
        // Picked and dropped resources are opened by the Host; clipboard URIs are UI-machine paths.
        if (typeof value.uri !== "string" || value.uri.length > 4096 || /[\u0000-\u001f]/.test(value.uri) || !/^(file|vscode-remote):/i.test(value.uri)
          || (value.clipboard !== undefined && value.clipboard !== true) || value.data !== undefined) return undefined;
        return { ...reference, uri: value.uri, ...(value.clipboard ? { clipboard: true as const } : {}) };
      }
      if (typeof value.name !== "string" || !value.name || value.name.length > 255 || /[\\/\x00-\x1f]/.test(value.name) || [".", ".."].includes(value.name)
        || !Number.isSafeInteger(value.size) || (value.size as number) < 0 || typeof value.data !== "string") return undefined;
      const content = Buffer.from(value.data, "base64");
      if (content.byteLength !== value.size || content.toString("base64") !== value.data) return undefined;
      return { ...reference, name: value.name, size: value.size as number, data: value.data };
    }
    case "notes.attachment.preview":
    case "notes.attachment.open":
    case "notes.attachment.download":
      return (value.scope === "global" || value.scope === "workspace") && isRuntimeId(value.id) && isRuntimeId(value.requestId)
        && typeof value.attachmentId === "string" && /^[a-f0-9-]{36}$/.test(value.attachmentId)
        ? { type: value.type, scope: value.scope, id: value.id, attachmentId: value.attachmentId, requestId: value.requestId } : undefined;
    case "notes.save": {
      if ((value.scope !== "global" && value.scope !== "workspace") || (value.requestId !== undefined && !isRuntimeId(value.requestId))) return undefined;
      const note = value.note as Record<string, unknown> | undefined;
      if (!note || typeof note.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(note.id) || typeof note.title !== "string" || typeof note.body !== "string" || !Number.isSafeInteger(note.revision) || Number(note.revision) < 0) return undefined;
      if (!validNoteFolder(note.folder ?? "")) return undefined;
      if (note.shared !== undefined && typeof note.shared !== "boolean") return undefined;
      if (note.attachments !== undefined && (!Array.isArray(note.attachments) || !note.attachments.every(validNoteAttachment)
        || new Set(note.attachments.map(item => item.id)).size !== note.attachments.length)) return undefined;
      return { type: value.type, scope: value.scope, ...(value.requestId === undefined ? {} : { requestId: value.requestId as string }), note: { folder: (note.folder as string) || "", id: note.id, title: note.title, body: note.body, revision: Number(note.revision),
        ...(note.shared === undefined ? {} : { shared: note.shared }),
        ...(note.attachments === undefined ? {} : { attachments: (note.attachments as NoteStoreTypes.NoteAttachment[]).map(({ id, name, size, mediaType }) => ({ id, name, size, mediaType })) }) } };
    }
    case "promptShortcuts.list":
      return { type: value.type };
    case "promptShortcuts.save": {
      // Saved text is passed through whole. Description is optional for older shortcuts.
      const shortcut = value.shortcut as Record<string, unknown> | undefined;
      if (!shortcut || typeof shortcut.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(shortcut.id) || typeof shortcut.name !== "string" || typeof shortcut.body !== "string" || !Number.isSafeInteger(shortcut.revision) || Number(shortcut.revision) < 0) return undefined;
      if (shortcut.description !== undefined && typeof shortcut.description !== "string") return undefined;
      return { type: value.type, shortcut: { id: shortcut.id, name: shortcut.name, ...(shortcut.description !== undefined ? { description: shortcut.description } : {}), body: shortcut.body, revision: Number(shortcut.revision) } };
    }
    case "promptShortcuts.delete":
      if (typeof value.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value.id) || !Number.isSafeInteger(value.revision)) return undefined;
      return { type: value.type, id: value.id, revision: Number(value.revision) };
    case "agent.preset.field":
      if ((value.scope !== "global" && value.scope !== "project" && value.scope !== "chat") || typeof value.name !== "string" || !value.name.trim() || !AGENT_ROLES.includes(value.role as typeof AGENT_ROLES[number]) || !["model", "reasoningEffort", "fast"].includes(String(value.field)) || !validAgentValue(String(value.field), value.value)) return undefined;
      return {type: value.type, scope: value.scope, name: value.name.trim(), role: value.role as typeof AGENT_ROLES[number], field: value.field as "model" | "reasoningEffort" | "fast", value: value.value as string | boolean};
    case "agent.preset.fast":
      if ((value.scope !== "global" && value.scope !== "project" && value.scope !== "chat") || typeof value.name !== "string" || !value.name.trim() || !AGENT_ROLES.includes(value.role as typeof AGENT_ROLES[number]) || !validAgentValue("model", value.model) || typeof value.value !== "boolean") return undefined;
      return {type: value.type, scope: value.scope, name: value.name.trim(), role: value.role as typeof AGENT_ROLES[number], model: value.model as string, value: value.value};
    case "agent.preset":
      if ((value.action !== "save" && value.action !== "apply" && value.action !== "copy" && value.action !== "update" && value.action !== "delete" && value.action !== "rename" && value.action !== "default") || (value.scope !== "global" && value.scope !== "project" && value.scope !== "chat") || typeof value.name !== "string" || !value.name.trim() || (value.action === "rename" && (typeof value.newName !== "string" || !value.newName.trim()))) return undefined;
      return {type: value.type, action: value.action, scope: value.scope, name: value.name.trim(), ...(value.action === "rename" ? {newName: (value.newName as string).trim()} : {}), ...(value.action === "save" && typeof value.sourceName === "string" ? {sourceName: value.sourceName.trim()} : {})};
    case "agent.defaults.save":
      if ((value.scope !== "global" && value.scope !== "project") ||
          !AGENT_ROLES.includes(value.role as typeof AGENT_ROLES[number]) ||
          (value.field !== "model" && value.field !== "reasoningEffort" && value.field !== "fast") || !validAgentValue(value.field, value.value)) return undefined;
      return { type: value.type, scope: value.scope, role: value.role as typeof AGENT_ROLES[number], field: value.field, value: value.value };
    case "agent.defaults.fast":
      if ((value.scope !== "global" && value.scope !== "project") || !AGENT_ROLES.includes(value.role as typeof AGENT_ROLES[number]) || !validAgentValue("model", value.model) || typeof value.value !== "boolean") return undefined;
      return { type: value.type, scope: value.scope, role: value.role as typeof AGENT_ROLES[number], model: value.model as string, value: value.value };
    case "chat.status": {
      if (!Array.isArray(value.ids) || !value.ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 128)) return undefined;
      if (value.retry !== undefined && typeof value.retry !== "boolean") return undefined;
      const pendingRequests = parsePendingRequests(value.pendingRequests);
      if (pendingRequests === null) return undefined;
      return { type: value.type, ids: value.ids as string[], ...(value.retry === true ? { retry: true } : {}), ...(pendingRequests ? { pendingRequests } : {}) };
    }
    case "debug.report":
      if (typeof value.requestId !== "string" || !value.requestId || value.requestId.length > 200 ||
          (value.kind !== "input" && value.kind !== "snapshot" && value.kind !== "capture") || !isRecord(value.payload)) return undefined;
      return { type: value.type, requestId: value.requestId, kind: value.kind, payload: value.payload };
    case "client.log":
      if ((value.level !== "warn" && value.level !== "error") || typeof value.event !== "string" || !value.event || value.event.length > 120
          || (value.detail !== undefined && typeof value.detail !== "string")) return undefined;
      return { type: value.type, level: value.level, event: value.event, ...(typeof value.detail === "string" ? { detail: value.detail.slice(0, 4_000) } : {}) };
    case "client.ready": {
      if (value.pendingMessageIds !== undefined && (!Array.isArray(value.pendingMessageIds) || !value.pendingMessageIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 128))) return undefined;
      const pendingRequests = parsePendingRequests(value.pendingRequests);
      if (pendingRequests === null) return undefined;
      const unfinished = value.unfinishedRuns;
      if (unfinished !== undefined && (!Array.isArray(unfinished) ||
        !unfinished.every(run => isRecord(run) && isRuntimeId(run.agentId) && isRuntimeId(run.runId)))) return undefined;
      return { type: value.type, ...(value.pendingMessageIds ? { pendingMessageIds: value.pendingMessageIds as string[] } : {}), ...(pendingRequests ? { pendingRequests } : {}),
        ...(unfinished?.length ? { unfinishedRuns: (unfinished as { agentId: string; runId: string }[]).map(run => ({ agentId: run.agentId, runId: run.runId })) } : {}) };
    }
    case "conductor.resync":
      return { type: value.type };
    case "conductor.control": {
      // Exact runtime identifiers and the version the Human saw; the runtime decides the transition.
      if (!["cancel", "approve", "resolve-input", "answer-worker", "answer-question", "resolve-area", "integrate-workspace", "cleanup-workspace", "revise"].includes(String(value.action))) return undefined;
      const optional = (key: "requestId" | "delegationId" | "inputId" | "questionId") => value[key] === undefined ? {} : isRuntimeId(value[key]) ? { [key]: value[key] as string } : undefined;
      const ids = [optional("requestId"), optional("delegationId"), optional("inputId"), optional("questionId")];
      if (ids.some(id => id === undefined)) return undefined;
      if (value.relation !== undefined && value.relation !== "new" && value.relation !== "followup") return undefined;
      if (value.expectedVersion !== undefined && (!Number.isSafeInteger(value.expectedVersion) || Number(value.expectedVersion) < 1)) return undefined;
      if (value.action === "resolve-input" ? !value.inputId || !value.relation : value.action === "resolve-area" ? !value.inputId : value.expectedVersion === undefined || (!value.requestId && !value.delegationId)) return undefined;
      if (value.area !== undefined && (!isRecord(value.area) || !isRuntimeId(value.area.domainId))) return undefined;
      if (value.action === "resolve-area" && !isRecord(value.area)) return undefined;
      // The control center names the chat of the row it acts on; a chat panel always uses its own chat.
      if (value.chatId !== undefined && (typeof value.chatId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value.chatId))) return undefined;
      if (value.action === "answer-worker" && (!value.delegationId || typeof value.text !== "string" || !value.text.trim())) return undefined;
      if (value.action === "answer-question" && (!value.requestId || !value.questionId || typeof value.text !== "string" || !value.text.trim())) return undefined;
      if (["integrate-workspace", "cleanup-workspace"].includes(String(value.action)) && !value.delegationId) return undefined;
      // An explicit change of direction names the original request and the version the Human saw.
      if (value.action === "revise" && (!value.requestId || value.delegationId !== undefined || typeof value.text !== "string" || !value.text.trim())) return undefined;
      return { type: value.type, ...(["answer-worker", "answer-question", "revise"].includes(String(value.action)) ? { text: value.text as string } : {}), action: value.action as "cancel" | "approve" | "resolve-input" | "answer-worker" | "answer-question" | "resolve-area" | "integrate-workspace" | "cleanup-workspace" | "revise", ...Object.assign({}, ...ids),
        ...(isRecord(value.area) ? { area: { domainId: value.area.domainId as string } } : {}),
        ...(value.chatId !== undefined ? { chatId: value.chatId as string } : {}),
        ...(value.relation ? { relation: value.relation as "new" | "followup" } : {}),
        ...(value.expectedVersion !== undefined ? { expectedVersion: Number(value.expectedVersion) } : {}) };
    }
    case "queue.remove":
      if (typeof value.id !== "string" || !value.id || value.id.length > 200 || (value.restore !== undefined && typeof value.restore !== "boolean") ||
        (value.dismiss !== undefined && typeof value.dismiss !== "boolean")) return undefined;
      return { type: value.type, id: value.id, ...(value.restore ? { restore: true } : {}), ...(value.dismiss ? { dismiss: true } : {}) };
    case "session.migrate":
      if (typeof value.model !== "string" || !value.model.trim() || value.model.length > 200 ||
        (value.reasoningEffort !== undefined && !["none", "low", "medium", "high", "xhigh", "max"].includes(String(value.reasoningEffort)))) return undefined;
      return { type: value.type, model: value.model.trim(),
        ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort as "none" | "low" | "medium" | "high" | "xhigh" | "max" } : {}) };
    case "queue.resume":
    case "queue.answer":
    case "run.cancel":
    case "conversation.clear":
    case "contracts.request":
    case "project.tasks.request":
    case "conversations.request":
    case "sessions.request":
    case "models.request":
    case "developer.apply":
    case "developer.reload":
    case "usage.refresh":
    case "providers.request":
    case "providers.detect":
    case "providers.versions.request":
    case "providers.auth.request":
    case "agents.request":
    case "attachments.pick":
      return { type: value.type };
    case "attachments.addUris":
      if (!Array.isArray(value.uris) || value.uris.length < 1 ||
          (value.requestId !== undefined && !isRuntimeId(value.requestId)) ||
          !value.uris.every(uri => typeof uri === "string" && uri.length <= 4096 && !/[\u0000-\u001f]/.test(uri))) return undefined;
      return { type: value.type, uris: value.uris as string[], ...(value.requestId === undefined ? {} : { requestId: value.requestId as string }) };
    case "providers.update":
      if (value.provider !== undefined) return undefined;
      if (value.version === undefined) return { type: value.type };
      return typeof value.version === "string" && value.version.length <= 128
        && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value.version)
        ? { type: value.type, version: value.version } : undefined;
    case "providers.cli.install":
      return (value.provider === "codex" || value.provider === "claude")
        && typeof value.version === "string" && value.version.length <= 128
        && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value.version)
        ? { type: value.type, provider: value.provider, version: value.version } : undefined;
    case "conversation.read": {
      if ((value.conversationId !== null && !isRuntimeId(value.conversationId)) || !isRuntimeId(value.requestId) || (value.before !== undefined && !isRuntimeId(value.before))) return undefined;
      return { type: value.type, conversationId: value.conversationId as string | null, requestId: value.requestId, ...(value.before ? { before: value.before as string } : {}) };
    }
    case "history.request":
      // A session tab's first page has no cursor; the chat-wide page always has one.
      if (value.session !== undefined && (typeof value.session !== "string" || !/^[A-Za-z0-9._-]{1,200}$/.test(value.session))) return undefined;
      if (value.before === undefined ? value.session === undefined : !isRuntimeId(value.before)) return undefined;
      return { type: value.type, ...(value.before !== undefined ? { before: value.before as string } : {}), ...(value.session !== undefined ? { session: value.session as string } : {}) };
    case "task.delete":
      if (!isRuntimeId(value.workflowId) || !isRuntimeId(value.taskId) || (value.mainAgentId !== undefined && !isRuntimeId(value.mainAgentId))) return undefined;
      return { type: value.type, workflowId: value.workflowId as string, taskId: value.taskId as string,
        ...(value.mainAgentId ? { mainAgentId: value.mainAgentId as string } : {}) };
    case "task.stop": {
      if (!isRuntimeId(value.workflowId) || !isRuntimeId(value.taskId)) return undefined;
      const loop = value.loopId !== undefined || value.workAgentId !== undefined;
      if (loop ? !isRuntimeId(value.loopId) || !isRuntimeId(value.workAgentId) || value.agentId !== undefined || value.runId !== undefined
        : !isRuntimeId(value.agentId) || !isRuntimeId(value.runId)) return undefined;
      return { type: value.type, workflowId: value.workflowId as string, taskId: value.taskId as string,
        ...(loop ? { loopId: value.loopId as string, workAgentId: value.workAgentId as string }
          : { agentId: value.agentId as string, runId: value.runId as string }) };
    }
    case "workflow.close":
      if (![value.workAgentId, value.loopId].every(isRuntimeId)) return undefined;
      return { type: value.type, workAgentId: value.workAgentId as string, loopId: value.loopId as string };
    case "workflow.answer":
      if (![value.workAgentId, value.loopId, value.decisionId].every(isRuntimeId)
        || typeof value.questionHash !== "string" || !/^[a-f0-9]{64}$/.test(value.questionHash)
        || typeof value.answer !== "string" || !value.answer.trim()) return undefined;
      return { type: value.type, workAgentId: value.workAgentId as string, loopId: value.loopId as string,
        decisionId: value.decisionId as string, questionHash: value.questionHash, answer: value.answer };
    case "workflow.decision":
      // Exactly the two revision-limit decisions; accepting failed Verification stays an explicit runtime command.
      if (![value.workAgentId, value.loopId].every(isRuntimeId)
        || (value.decision !== "continue" && value.decision !== "stop")) return undefined;
      return { type: value.type, workAgentId: value.workAgentId as string, loopId: value.loopId as string, decision: value.decision };
    case "session.select":
    case "agent.open":
      if (!isRuntimeId(value.agentId)) {
        return undefined;
      }
      if (value.type === "agent.open" && value.runId !== undefined &&
        (!isRuntimeId(value.runId))) return undefined;
      return { type: value.type, agentId: value.agentId,
        ...(value.type === "agent.open" && typeof value.runId === "string" ? { runId: value.runId } : {}) };
    case "worker.chat.open":
      return isRuntimeId(value.agentId) && isRuntimeId(value.runId) ? { type: value.type, agentId: value.agentId as string, runId: value.runId as string } : undefined;
    case "work.pending.action":
      return isRuntimeId(value.chatId) && isRuntimeId(value.messageId) && (value.action === "retry" || value.action === "remove")
        ? { type: value.type, chatId: value.chatId, messageId: value.messageId, action: value.action } : undefined;
    case "work.session.reopen":
      return isRuntimeId(value.chatId) && isRuntimeId(value.agentId) ? { type: value.type, chatId: value.chatId, agentId: value.agentId } : undefined;
    case "session.reopen":
    case "session.close":
    case "session.reset":
    case "session.compact":
      return isRuntimeId(value.agentId) ? { type: value.type, agentId: value.agentId } : undefined;
    case "session.add":
      return { type: value.type };
    case "work.session.add":
    case "work.room.open":
      return isRuntimeId(value.chatId) ? { type: value.type, chatId: value.chatId } : undefined;
    case "work.session.close":
    case "work.session.reset":
    case "work.session.compact":
    case "work.session.stop":
      return isRuntimeId(value.chatId) && isRuntimeId(value.agentId) ? { type: value.type, chatId: value.chatId, agentId: value.agentId } : undefined;
    case "work.session.model": {
      if (!isRuntimeId(value.chatId) || !isRuntimeId(value.agentId)) return undefined;
      if (value.role !== undefined && value.role !== "owner" && value.role !== "work" && value.role !== "workLight") return undefined;
      const role = value.role === "work" || value.role === "workLight" ? { role: value.role as "work" | "workLight" } : {};
      if (value.model === undefined) return { type: value.type, chatId: value.chatId, agentId: value.agentId, ...role };
      if (typeof value.model !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(value.model)
        || (value.reasoningEffort !== undefined && !reasoningEfforts.has(String(value.reasoningEffort)))) return undefined;
      return { type: value.type, chatId: value.chatId, agentId: value.agentId, ...role, model: value.model,
        ...(value.reasoningEffort ? { reasoningEffort: value.reasoningEffort as "none" | "low" | "medium" | "high" | "xhigh" | "max" } : {}) };
    }
    case "work.query.cancel":
      return isRuntimeId(value.chatId) && isRuntimeId(value.messageId) ? { type: value.type, chatId: value.chatId, messageId: value.messageId } : undefined;
    case "work.helper.report":
      return isRuntimeId(value.agentId) && isRuntimeId(value.runId) ? { type: value.type, agentId: value.agentId, runId: value.runId } : undefined;
    case "work.session.label":
      return isRuntimeId(value.chatId) && isRuntimeId(value.agentId) && typeof value.label === "string" && !/[\r\n\0]/.test(value.label)
        ? { type: value.type, chatId: value.chatId, agentId: value.agentId, label: value.label.trim() } : undefined;
    case "work.chat.open":
      if (!isRuntimeId(value.requestId) || (!isRuntimeId(value.agentId) && !isRuntimeId(value.chatId))
        || value.agentId !== undefined && !isRuntimeId(value.agentId) || value.chatId !== undefined && !isRuntimeId(value.chatId)
        || value.runId !== undefined && !isRuntimeId(value.runId) || value.writable !== undefined && typeof value.writable !== "boolean") return undefined;
      return { type: value.type, requestId: value.requestId as string,
        ...(isRuntimeId(value.agentId) ? { agentId: value.agentId as string } : {}), ...(isRuntimeId(value.chatId) ? { chatId: value.chatId as string } : {}),
        ...(isRuntimeId(value.runId) ? { runId: value.runId as string } : {}), ...(typeof value.writable === "boolean" ? { writable: value.writable } : {}) };
    case "work.chat.message":
      return isRuntimeId(value.chatId) && value.message && typeof value.message === "object"
        ? { type: value.type, chatId: value.chatId as string, message: value.message } : undefined;
    case "control.home.settings":
      return parseControlHomeMessage(value);
    case "control.view.open": {
      if (!["home", "performers", "dashboard", "flow", "logs", "docs", "notes", "connections", "secrets"].includes(value.view as string)) return undefined;
      const view = value.view as "home" | "performers" | "dashboard" | "flow" | "logs" | "docs" | "notes" | "connections" | "secrets";
      // Only the Variables window (view "secrets") has tabs to choose; without one it opens the tab last viewed.
      if (value.section === undefined) return { type: value.type, view };
      return view === "secrets" && (value.section === "shortcuts" || value.section === "secrets") ? { type: value.type, view, section: value.section } : undefined;
    }
    case "control.flow.sessionLimit":
      return Number.isSafeInteger(value.count) && Number(value.count) > 0 ? { type: value.type, count: value.count as number } : undefined;
    case "control.flow.collapsed":
      return Array.isArray(value.ids) && value.ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 4096 && !id.includes("\0")) && new Set(value.ids).size === value.ids.length
        ? { type: value.type, ids: [...value.ids] } : undefined;
    case "docs.sync.request":
      return Object.keys(value).every(key => ["type", "requestId", "planId", "reconcile"].includes(key)) &&
        Number.isSafeInteger(value.requestId) && Number(value.requestId) >= 0 &&
        typeof value.planId === "string" && /^[a-f0-9]{64}$/.test(value.planId) &&
        (value.reconcile === undefined || value.reconcile === true)
        ? { type: value.type, requestId: value.requestId as number, planId: value.planId, ...(value.reconcile ? { reconcile: true as const } : {}) } : undefined;
    case "experience.request": {
      if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 ||
          !["runs", "lessons", "read", "select", "use", "sync-status"].includes(String(value.action))) return undefined;
      const action = value.action as ExperienceAction | "use";
      const input = parseExperienceInput(action, value.input);
      return input ? { type: "experience.request", requestId: value.requestId as number, action, input } : undefined;
    }
    case "docs.tree.state": {
      const keys = (items: unknown): items is string[] => Array.isArray(items) && items.every(id => typeof id === "string" && id.length > 0 && id.length <= 4096 && !id.includes("\0")) && new Set(items).size === items.length;
      return keys(value.expanded) && keys(value.collapsed) && !value.expanded.some(id => (value.collapsed as string[]).includes(id)) && (value.scope === "global" || value.scope === "project")
        ? { type: value.type, expanded: [...value.expanded], collapsed: [...value.collapsed], scope: value.scope } : undefined;
    }
    case "control.tabs.order": {
      const ids = ["performers", "dashboard", "flow", "logs", "docs", "notes"];
      return Array.isArray(value.order) && value.order.length === ids.length && new Set(value.order).size === ids.length && value.order.every(id => ids.includes(id))
        ? { type: value.type, order: [...value.order] } : undefined;
    }
    case "control.logs.open": {
      const ids: { agentId?: string; runId?: string; workflowId?: string; taskId?: string } = {};
      for (const key of ["agentId", "runId", "workflowId", "taskId"] as const) {
        if (value[key] !== undefined) { if (!isRuntimeId(value[key])) return undefined; ids[key] = value[key] as string; }
      }
      if (ids.runId && !ids.agentId || ids.taskId && !ids.workflowId) return undefined;
      const scope = logUsageScope(value);
      return scope ? { type: value.type, ...ids, ...scope } : undefined;
    }
    case "docs.read.request":
    case "docs.diagram.request":
    case "docs.open": {
      // A source-relative document path; the host still confines it to its real source root.
      if (!DOCUMENT_SOURCES.includes(value.source as DocumentSource)) return undefined;
      const source = value.source as DocumentSource;
      const path = value.path;
      if (typeof path !== "string" || !path || path.length > 4096 || path.includes("\0") || path.includes("\\") || path.startsWith("/") || /^[a-z]:/i.test(path)) return undefined;
      if (value.type === "docs.open") return { type: value.type, source, path };
      if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0) return undefined;
      if (value.language !== undefined && value.language !== "ko" && value.language !== "en") return undefined;
      return { type: value.type, requestId: Number(value.requestId), source, path, ...(value.language ? { language: value.language } : {}) };
    }
    case "usage.account.request":
      if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 || (value.force !== undefined && typeof value.force !== "boolean")) return undefined;
      return { type: value.type, requestId: Number(value.requestId), ...(value.force === true ? { force: true } : {}) };
    case "tools.request":
      return Number.isSafeInteger(value.requestId) && Number(value.requestId) >= 0 ? { type: value.type, requestId: Number(value.requestId) } : undefined;
    case "docs.list.request":
      if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 || (value.language !== undefined && value.language !== "ko" && value.language !== "en")) return undefined;
      return { type: value.type, requestId: Number(value.requestId), ...(value.language ? { language: value.language } : {}) };
    case "usage.request":
      if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 || (value.analysis !== undefined && typeof value.analysis !== "boolean")) return undefined;
      return { type: value.type, requestId: Number(value.requestId), ...(value.analysis === true ? { analysis: true } : {}) };
    case "logs.runs.request":
      if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0) return undefined;
      return { type: value.type, requestId: Number(value.requestId) };
    case "logs.read.request": {
      if (!Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0 || !value.query || typeof value.query !== "object" || Array.isArray(value.query)) return undefined;
      const raw = value.query as Record<string, unknown>;
      const query: MessagesTypes.RunLogQuery = {};
      const scope = logUsageScope(raw);
      if (!scope) return undefined;
      Object.assign(query, scope);
      for (const key of ["agentId", "runId", "workflowId", "taskId", "request"] as const) {
        if (raw[key] !== undefined) { if (!isRuntimeId(raw[key])) return undefined; query[key] = raw[key] as string; }
      }
      if (query.runId && !query.agentId || query.taskId && !query.workflowId) return undefined;
      for (const key of ["search", "event", "from", "to"] as const) {
        if (raw[key] !== undefined) {
          if (typeof raw[key] !== "string" || raw[key].length > 4096) return undefined;
          if ((key === "from" || key === "to") && !Number.isFinite(Date.parse(raw[key]))) return undefined;
          query[key] = raw[key];
        }
      }
      if (query.from && query.to && Date.parse(query.from) > Date.parse(query.to)) return undefined;
      for (const key of ["errorsOnly", "raw", "all"] as const) {
        if (raw[key] !== undefined) { if (typeof raw[key] !== "boolean") return undefined; query[key] = raw[key]; }
      }
      if (raw.offset !== undefined) { if (!Number.isSafeInteger(raw.offset) || Number(raw.offset) < 0) return undefined; query.offset = Number(raw.offset); }
      return { type: value.type, requestId: Number(value.requestId), query };
    }
    case "control.center.open":
      if (value.view === "flow") {
        if (value.workflowId !== undefined || value.taskId !== undefined || value.draft !== undefined) return undefined;
        if (value.messageId !== undefined && (typeof value.messageId !== "string" || !value.messageId.trim() || value.messageId.length > 256)) return undefined;
        return { type: value.type, view: "flow", ...(value.messageId === undefined ? {} : { messageId: value.messageId as string }) };
      }
      if (value.view === "notes") {
        if (value.workflowId !== undefined || value.taskId !== undefined) return undefined;
        if (value.draft === undefined) return { type: value.type, view: "notes" };
        const draft = value.draft as Record<string, unknown> | null;
        const parsed = draft && parseClientMessage({ type: "notes.save", scope: draft.scope, note: draft });
        return parsed?.type === "notes.save" ? { type: value.type, view: "notes", draft: { ...parsed.note, scope: parsed.scope } } : undefined;
      }
      if (value.view !== undefined || value.draft !== undefined) return undefined;
      if (value.workflowId === undefined && value.taskId === undefined) return { type: value.type };
      if (typeof value.workflowId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.workflowId)
          || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.taskId)) return undefined;
      return { type: value.type, workflowId: value.workflowId, taskId: value.taskId };
    case "worker.command": {
      // Natural-language instruction for a worker, never a shell command line; the host binds the exact session.
      if (!isRuntimeId(value.agentId) || typeof value.text !== "string" || !value.text.trim() || value.text.length > 20_000
          || typeof value.commandId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(value.commandId)
          || (value.loopId !== undefined && !isRuntimeId(value.loopId)) || (value.runId !== undefined && !isRuntimeId(value.runId))) return undefined;
      // A rework names the ended task it revises; it cannot also target a running loop or run.
      const rework = value.rework;
      if (rework !== undefined && (!isRecord(rework) || !isRuntimeId(rework.workflowId) || !isRuntimeId(rework.taskId)
        || (rework.runId !== undefined && !isRuntimeId(rework.runId))
        || value.loopId !== undefined || value.runId !== undefined)) return undefined;
      return { type: value.type, agentId: value.agentId as string, text: value.text, commandId: value.commandId,
        ...(typeof value.loopId === "string" ? { loopId: value.loopId } : {}), ...(typeof value.runId === "string" ? { runId: value.runId } : {}),
        ...(isRecord(rework) ? { rework: { workflowId: rework.workflowId as string, taskId: rework.taskId as string,
          ...(typeof rework.runId === "string" ? { runId: rework.runId } : {}) } } : {}) };
    }
    case "worker.stop":
      if (!isRuntimeId(value.agentId) || !isRuntimeId(value.loopId) || !isRuntimeId(value.workflowId) || !isRuntimeId(value.taskId)) return undefined;
      return { type: value.type, agentId: value.agentId as string, loopId: value.loopId as string, workflowId: value.workflowId as string, taskId: value.taskId as string };
    case "worker.handoff":
      // The model is a provider identifier the host checks against its detected catalog; the reason is recorded text.
      if (!isRuntimeId(value.agentId) || !isRuntimeId(value.loopId) || typeof value.toModel !== "string"
          || !/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,127}$/.test(value.toModel) || typeof value.reason !== "string"
          || !value.reason.trim() || value.reason.length > 2_000) return undefined;
      return { type: value.type, agentId: value.agentId as string, loopId: value.loopId as string, toModel: value.toModel, reason: value.reason.trim() };
    case "supervision.request":
    case "handoff.models.request":
      return { type: value.type };
    case "team.history.request":
      if (!isRuntimeId(value.agentId) || !Number.isSafeInteger(value.requestId) || Number(value.requestId) < 0) return undefined;
      return { type: value.type, agentId: value.agentId, requestId: Number(value.requestId) };
    case "team.run.open":
      if (!isRuntimeId(value.agentId) || !isRuntimeId(value.runId) || !["request", "result", "receipt"].includes(String(value.document))) return undefined;
      if (value.raw !== undefined && value.raw !== true) return undefined;
      return { type: value.type, agentId: value.agentId, runId: value.runId, document: value.document as "request" | "result" | "receipt", ...(value.raw ? { raw: true as const } : {}) };
    case "team.run.result":
      return isRuntimeId(value.agentId) && isRuntimeId(value.runId) ? { type: value.type, agentId: value.agentId, runId: value.runId } : undefined;
    case "team.room.request":
      return isRuntimeId(value.room) ? { type: value.type, room: value.room } : undefined;
    case "owners.room.request":
      return { type: value.type };
    case "owners.reservation.cancel":
      return typeof value.id === "string" && /^msg-\d{8}T\d{12}Z-[a-f0-9]{8}$/.test(value.id) ? { type: value.type, id: value.id } : undefined;
    case "owners.room.post":
      return typeof value.text === "string" && value.text.trim() && value.text.length <= 100_000 ? { type: value.type, text: value.text } : undefined;
    case "worker.visibility":
      if (!isRuntimeId(value.agentId) || typeof value.hidden !== "boolean") return undefined;
      return { type: value.type, agentId: value.agentId, hidden: value.hidden };
    case "worker.order": {
      // Agent IDs only, each once; the host keeps this list as display data and never acts on it.
      const order = value.order;
      if (!Array.isArray(order) || order.length > 10_000 || !order.every(isRuntimeId) || new Set(order).size !== order.length) return undefined;
      return { type: value.type, order: [...order] };
    }
    case "project.task.open":
      if (typeof value.workflowId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.workflowId)
          || typeof value.taskId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.taskId)
          || !["chat", "run", "records", "feedback", "result", "request"].includes(String(value.target))) return undefined;
      if ((value.target === "result" || value.target === "request" || value.target === "run" && (value.agentId !== undefined || value.runId !== undefined)) && (typeof value.agentId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.agentId)
          || typeof value.runId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value.runId))) return undefined;
      return { type: value.type, workflowId: value.workflowId, taskId: value.taskId,
        target: value.target as "chat" | "run" | "records" | "feedback" | "result" | "request",
        ...((value.target === "result" || value.target === "request" || value.target === "run" && value.agentId !== undefined) ? { agentId: value.agentId as string, runId: value.runId as string } : {}) };
    case "composer.settings":
      if (
        (value.businessMode !== undefined && !BUSINESS_MODES.includes(value.businessMode as BusinessMode)) ||
        (value.taskMode !== undefined && !TASK_SELECTIONS.includes(value.taskMode as TaskSelection)) ||
        (value.agentModels !== undefined && !parseAgentModels(value.agentModels)) ||
        (value.modelFastModes !== undefined && !parseModelFastModes(value.modelFastModes)) ||
        (value.agentFastModes !== undefined && !parseAgentFastModes(value.agentFastModes)) ||
        (value.agentPermissions !== undefined && !parseAgentPermissions(value.agentPermissions)) ||
        (value.model !== undefined && (typeof value.model !== "string" || value.model.length > 100)) ||
        (value.reasoning !== undefined && (typeof value.reasoning !== "string" || !reasoningEfforts.has(value.reasoning))) ||
        (value.agentSettingsScope !== undefined && value.agentSettingsScope !== "global" && value.agentSettingsScope !== "project" && value.agentSettingsScope !== "chat") ||
        (value.agentSettingsSet !== undefined && (typeof value.agentSettingsSet !== "string" || !value.agentSettingsSet.trim())) ||
        (value.maestroMode !== undefined && typeof value.maestroMode !== "boolean") ||
        typeof value.fastMode !== "boolean" ||
        (value.workLoopMode !== undefined && typeof value.workLoopMode !== "boolean") ||
        typeof value.goalMode !== "boolean"
      ) {
        return undefined;
      }
      return {
        type: value.type,
        ...(value.agentModels !== undefined ? { agentModels: parseAgentModels(value.agentModels) } : {}),
        ...(value.modelFastModes !== undefined ? { modelFastModes: parseModelFastModes(value.modelFastModes) } : {}),
        ...(value.agentFastModes !== undefined ? { agentFastModes: parseAgentFastModes(value.agentFastModes) } : {}),
        ...(value.agentPermissions !== undefined ? { agentPermissions: parseAgentPermissions(value.agentPermissions) } : {}),
        ...(typeof value.model === "string" && value.model ? { model: value.model } : {}),
        ...(typeof value.reasoning === "string"
          ? { reasoning: value.reasoning as "none" | "low" | "medium" | "high" | "xhigh" | "max" }
          : {}),
        ...(value.maestroMode !== undefined ? { maestroMode: value.maestroMode as boolean } : {}),
        ...(value.businessMode !== undefined ? { businessMode: value.businessMode as BusinessMode } : {}),
        ...(value.taskMode !== undefined ? { taskMode: value.taskMode as TaskSelection } : {}),
        ...(value.agentSettingsScope !== undefined ? { agentSettingsScope: value.agentSettingsScope as "global" | "project" | "chat" } : {}),
        ...(typeof value.agentSettingsSet === "string" ? { agentSettingsSet: value.agentSettingsSet.trim() } : {}),
        fastMode: value.fastMode,
        goalMode: value.goalMode,
        ...(typeof value.workLoopMode === "boolean" ? { workLoopMode: value.workLoopMode } : {})
      };
    case "chat.send": {
      const answer = isRecord(value.execution) ? parseInterviewAnswerSelection(value.execution.interviewAnswer) : undefined;
      if (isRecord(value.execution) && value.execution.interviewAnswer !== undefined && (!answer || answer.value !== value.text
        || (value.execution.sessionTarget !== undefined && answer.agentId !== value.execution.sessionTarget)
        || (isRecord(value.execution.intentAnswer) && (answer.agentId !== value.execution.intentAnswer.agentId
          || answer.questionId !== value.execution.intentAnswer.questionId)))) return undefined;
      const target = value.conductorTarget;
      if (target !== undefined && (!isRecord(target) || !["new", "followup"].includes(String(target.relation)) ||
          (target.relation === "followup" ? !isRuntimeId(target.requestId) : target.requestId !== undefined))) return undefined;
      if (
        typeof value.id !== "string" ||
        !value.id ||
        typeof value.text !== "string" ||
        (value.secureInput !== undefined && typeof value.secureInput !== "boolean") ||
        !Array.isArray(value.attachments) ||
        !isRecord(value.execution) ||
        (value.execution.documentContext !== undefined && !parseDocumentContext(value.execution.documentContext)) ||
        (value.execution.intentAnswer !== undefined && !parseIntentAnswerBinding(value.execution.intentAnswer)) ||
        (value.execution.docsAudit !== undefined && value.execution.docsAudit !== true) ||
        (value.execution.businessMode !== undefined && !BUSINESS_MODES.includes(value.execution.businessMode as BusinessMode)) ||
        (value.execution.taskMode !== undefined && !TASK_SELECTIONS.includes(value.execution.taskMode as TaskSelection)) ||
        (value.execution.agentModels !== undefined && !parseAgentModels(value.execution.agentModels)) ||
        (value.execution.agentPermissions !== undefined && !parseAgentPermissions(value.execution.agentPermissions)) ||
        (value.execution.conversationTarget !== undefined && value.execution.conversationTarget !== "current" && value.execution.conversationTarget !== "new") ||
        (value.execution.sessionTarget !== undefined && (typeof value.execution.sessionTarget !== "string" || !/^[A-Za-z0-9._-]{1,200}$/.test(value.execution.sessionTarget))) ||
        (value.execution.editRunId !== undefined && (!isRuntimeId(value.execution.editRunId) || !isRuntimeId(value.execution.sessionTarget)
          || value.execution.goal !== false || value.execution.newSession !== undefined || value.execution.intentAnswer !== undefined
          || value.execution.docsAudit !== undefined || target !== undefined)) ||
        (value.execution.newSession !== undefined && (value.execution.newSession !== true || value.execution.sessionTarget !== undefined)) ||
        (value.execution.interviewTarget !== undefined && (value.execution.interviewTarget !== true || value.execution.sessionTarget === undefined)) ||
        (value.execution.mentionGroup !== undefined && (!Array.isArray(value.execution.mentionGroup) || value.execution.mentionGroup.length < 2
          || value.execution.mentionGroup.length > 100 || value.execution.sessionTarget === undefined
          || value.execution.mentionGroup.some(number => typeof number !== "string" || !/^A\d{2,3}$/.test(number)))) ||
        (value.execution.everyone !== undefined && (value.execution.everyone !== true || value.execution.sessionTarget === undefined)) ||
        (value.execution.workIsolation !== undefined && typeof value.execution.workIsolation !== "boolean") ||
        (value.execution.shellResults !== undefined && !parseShellResults(value.execution.shellResults)) ||
        (value.execution.model !== undefined && (
          typeof value.execution.model !== "string" || value.execution.model.length > 100
        )) ||
        (value.execution.reasoningEffort !== undefined && (
          typeof value.execution.reasoningEffort !== "string" ||
          !reasoningEfforts.has(value.execution.reasoningEffort)
        )) ||
        (value.execution.goalObjective !== undefined && (typeof value.execution.goalObjective !== "string" ||
          !value.execution.goalObjective.trim() || value.execution.goal !== true)) ||
        typeof value.execution.fast !== "boolean" ||
        typeof value.execution.goal !== "boolean"
      ) {
        return undefined;
      }
      const attachments = value.attachments
        .map(parseAttachment)
        .filter((attachment): attachment is AttachmentReference => Boolean(attachment));
      if (attachments.length !== value.attachments.length) {
        return undefined;
      }

      return {
        type: value.type,
        id: value.id,
        text: value.text,
        ...(value.secureInput === true ? { secureInput: true } : {}),
        ...(isRecord(target) ? { conductorTarget: { relation: target.relation as "new" | "followup", ...(target.requestId ? { requestId: target.requestId as string } : {}) } } : {}),
        attachments,
        execution: {
          ...(value.execution.documentContext !== undefined ? { documentContext: parseDocumentContext(value.execution.documentContext) } : {}),
          ...(value.execution.docsAudit === true ? { docsAudit: true as const } : {}),
          ...(value.execution.intentAnswer !== undefined ? { intentAnswer: parseIntentAnswerBinding(value.execution.intentAnswer) } : {}),
          ...(value.execution.businessMode !== undefined ? { businessMode: value.execution.businessMode as BusinessMode } : {}),
          ...(value.execution.taskMode !== undefined ? { taskMode: value.execution.taskMode as TaskSelection } : {}),
          ...(value.execution.agentModels !== undefined ? { agentModels: parseAgentModels(value.execution.agentModels) } : {}),
          ...(value.execution.agentPermissions !== undefined ? { agentPermissions: parseAgentPermissions(value.execution.agentPermissions) } : {}),
          ...(value.execution.conversationTarget === "current" || value.execution.conversationTarget === "new" ? { conversationTarget: value.execution.conversationTarget as "current" | "new" } : {}),
          ...(typeof value.execution.editRunId === "string" ? { editRunId: value.execution.editRunId } : {}),
          ...(typeof value.execution.sessionTarget === "string" ? { sessionTarget: value.execution.sessionTarget } : {}),
          ...(answer ? { interviewAnswer: answer } : {}),
          ...(value.execution.interviewTarget === true ? { interviewTarget: true as const } : {}),
          ...(Array.isArray(value.execution.mentionGroup) ? { mentionGroup: [...new Set(value.execution.mentionGroup as string[])] } : {}),
          ...(value.execution.everyone === true ? { everyone: true as const } : {}),
          ...(value.execution.newSession === true ? { newSession: true as const } : {}),
          ...(typeof value.execution.workIsolation === "boolean" ? { workIsolation: value.execution.workIsolation } : {}),
          ...(value.execution.shellResults !== undefined && parseShellResults(value.execution.shellResults)!.length
            ? { shellResults: parseShellResults(value.execution.shellResults)! } : {}),
          ...(typeof value.execution.model === "string" && value.execution.model
            ? { model: value.execution.model }
            : {}),
          ...(typeof value.execution.reasoningEffort === "string"
            ? { reasoningEffort: value.execution.reasoningEffort as "none" | "low" | "medium" | "high" | "xhigh" | "max" }
            : {}),
          fast: value.execution.fast,
          goal: value.execution.goal,
          ...(typeof value.execution.goalObjective === "string" ? { goalObjective: value.execution.goalObjective } : {})
        }
      };
    }
    case "status.reorder": {
      if (!Array.isArray(value.items)) {
        return undefined;
      }
      const items = value.items.filter(
        (item): item is StatusItemId => typeof item === "string" && statusItemIds.has(item)
      );
      if (items.length !== value.items.length || new Set(items).size !== items.length) {
        return undefined;
      }
      if (value.scope !== undefined && value.scope !== "conductor" && value.scope !== "performer") return undefined;
      return { type: value.type, items, ...(value.scope === "performer" ? { scope: "performer" as const } : {}) };
    }
  }
  return undefined;
}

function parseAttachment(value: unknown): AttachmentReference | undefined {
  if (
    !isRecord(value) ||
    !isRuntimeId(value.id) ||
    typeof value.name !== "string" ||
    !value.name || value.name.length > 255 ||
    typeof value.kind !== "string" ||
    !attachmentKinds.has(value.kind as AttachmentKind)
  ) {
    return undefined;
  }

  if (
    (value.uri !== undefined && (typeof value.uri !== "string" || value.uri.length > 8192 || /[\u0000-\u001f]/.test(value.uri))) ||
    (value.previewUri !== undefined && (typeof value.previewUri !== "string" || value.previewUri.length > 8192)) ||
    (value.mediaType !== undefined && (typeof value.mediaType !== "string" || value.mediaType.length > 100)) ||
    (value.size !== undefined && (typeof value.size !== "number" || !Number.isSafeInteger(value.size) || value.size < 0))
  ) {
    return undefined;
  }

  return {
    id: value.id,
    name: value.name,
    kind: value.kind as AttachmentKind,
    ...(typeof value.uri === "string" ? { uri: value.uri } : {}),
    ...(typeof value.previewUri === "string" ? { previewUri: value.previewUri } : {}),
    ...(typeof value.mediaType === "string" ? { mediaType: value.mediaType } : {}),
    ...(typeof value.size === "number" ? { size: value.size } : {})
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRuntimeId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}

/** Shell mode limits: one command's text, and the records one message carries (each is already shortened by the host). */
const USER_SHELL_COMMAND_LIMIT = 16_384;
const USER_SHELL_RESULTS_LIMIT = 20;
const USER_SHELL_OUTPUT_LIMIT = 40_000;

function isShellId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}

/** The shell results a message carries, or undefined when any record is malformed. */
export function parseShellResults(value: unknown): UserShellRecord[] | undefined {
  if (!Array.isArray(value) || value.length > USER_SHELL_RESULTS_LIMIT) return undefined;
  const records: UserShellRecord[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.command !== "string" || !item.command.trim() || item.command.length > USER_SHELL_COMMAND_LIMIT ||
      (item.cwd !== undefined && (typeof item.cwd !== "string" || item.cwd.length > 4096)) ||
      !(item.exitCode === null || Number.isInteger(item.exitCode)) ||
      (item.signal !== undefined && (typeof item.signal !== "string" || !/^[A-Z0-9]{1,32}$/.test(item.signal))) ||
      (item.stopped !== undefined && typeof item.stopped !== "boolean") ||
      (item.error !== undefined && (typeof item.error !== "string" || item.error.length > 2000)) ||
      typeof item.output !== "string" || item.output.length > USER_SHELL_OUTPUT_LIMIT || typeof item.truncated !== "boolean") return undefined;
    records.push({ command: item.command, ...(typeof item.cwd === "string" ? { cwd: item.cwd } : {}), exitCode: item.exitCode as number | null,
      ...(typeof item.signal === "string" ? { signal: item.signal } : {}), ...(item.stopped === true ? { stopped: true } : {}),
      ...(typeof item.error === "string" ? { error: item.error } : {}), output: item.output, truncated: item.truncated });
  }
  return records;
}

function parsePendingRequests(value: unknown): Extract<ClientMessage, { type: "chat.send" }>[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return null;
  const requests: Extract<ClientMessage, { type: "chat.send" }>[] = [];
  for (const item of value) {
    // Older Webviews persisted composer rows before adding the transport type.
    // Normalize that discriminator and blank model controls; payload and authority
    // still pass the same chat.send validation (no permission or model defaults added).
    if (!isRecord(item) || (item.type !== undefined && item.type !== "chat.send")) return null;
    const execution = isRecord(item.execution) && isRecord(item.execution.agentModels)
      ? { ...item.execution, agentModels: Object.fromEntries(Object.entries(item.execution.agentModels).map(([role, setting]) => [role,
        isRecord(setting) ? Object.fromEntries(Object.entries(setting).filter(([key, field]) =>
          !((key === "model" || key === "reasoningEffort") && field === ""))) : setting])) }
      : item.execution;
    const parsed = parseClientMessage({ ...item, execution, type: "chat.send" });
    if (parsed?.type !== "chat.send") return null;
    requests.push(parsed);
  }
  return requests;
}
