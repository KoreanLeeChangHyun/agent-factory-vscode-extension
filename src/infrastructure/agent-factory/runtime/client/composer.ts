/**
 * Sending a message to an agent (moved from `agent-client.ts`, unit 30): the provider capabilities a send is checked
 * against, the runtime `submit`/`send` arguments, the app guidance added to a message and the private input files
 * that carry long messages, document selections and images.
 */
import { constants as fsConstants } from "node:fs";
import { mkdtemp, open as openFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localize } from "../../../../common/localization";
import { isPermissionMode, readPermissionCapability } from "../../../../common/permission-modes";
import { imageRuleViolation, readInputCapability } from "../../../../common/input-capability";
import { readCompactionCapability } from "../../../../common/compaction-capability";
import { readSessionCommandsCapability } from "../../../../common/input-capability";
import { DISPATCH_ID, TASK_MODES, refusedBeforeSend, type ExecutionCapabilities, type ExecutionOptions, type TaskMode } from "../../../../common/types/agent-runtime";
import { secureValuesGuidance, sharedNotesGuidance } from "../../../../modules/timeline";
import { noteHandoffEnvironment } from "../../../vscode/brokers/note-broker";
import { secretHandoffEnvironment, secretHandoffKeys } from "../../../vscode/brokers/secret-broker";
import { sudoHandoffEnvironment } from "../../../vscode/brokers/sudo-broker";
import { codexExecutable } from "../../providers/setup/process-environment";
import { executionArguments, executionPolicyArguments } from "../records/process";
import { readAcceptance, readRecord, readRecordOrUndefined } from "../records/records";
import type { RunAcceptance, RuntimeImageInput } from "../records/types";
import { submissionContext } from "../submission-context";
import type { Capabilities, ClientCore } from "./client-core";

export interface PreparedComposerDispatch {
  readonly agentId: string;
  readonly arguments_: string[];
  readonly message: string;
  readonly images: readonly RuntimeImageInput[];
  readonly preparationGuidance?: string;
}

export function capabilities(client: ClientCore, agentId?: string, model?: string): Promise<Capabilities> {
  return client.state.capabilityCache.get(JSON.stringify([client.execPath, agentId ?? "", model ?? "", codexExecutable()]), () => readCapabilities(client, agentId, model));
}

async function readCapabilities(client: ClientCore, agentId?: string, model?: string): Promise<Capabilities> {
  const document = await client.command(["capabilities", "--project-root", client.projectRoot, ...(agentId ? ["--agent", agentId] : []), ...(model ? ["--model", model] : [])]);
  if (document.kind !== "execution-capabilities" || document.schemaVersion !== "0.1.0") {
    throw new Error(localize("ui.update.to.an.agent.factory.runtime.that.provides.native.capability.information"));
  }
  const read = (value: unknown): ExecutionCapabilities => {
    const record = readRecord(value, "execution capabilities");
    for (const key of ["model", "reasoning", "fast", "goal"]) {
      if (typeof record[key] !== "boolean") throw new Error(localize("ui.invalid.codex.capability.response.format"));
    }
    if (record.sessionProvider !== undefined && !["codex", "claude", "antigravity"].includes(String(record.sessionProvider))) {
      throw new Error(localize("ui.invalid.codex.capability.response.format"));
    }
    return {
      ...record,
      roleDirectExceptions: record.roleDirectExceptions === true,
      taskAllocation: record.taskAllocation === true,
      modelRecommendation: record.modelRecommendation === true,
      providerHandoff: record.providerHandoff === true,
      delegationGuidance: record.delegationGuidance === true,
      roleModelCandidates: record.roleModelCandidates === true,
      ...(record.intentUnderstanding === true ? { intentUnderstanding: true } : {}),
      // Missing image metadata means an older runtime contract; an explicit
      // false is a provider limitation (or an unavailable provider CLI).
      images: typeof record.images === "boolean" ? record.images : undefined,
      taskModes: Array.isArray(record.taskModes) ? record.taskModes.filter((mode): mode is TaskMode => TASK_MODES.includes(mode as TaskMode)) : [],
      ...(typeof document.diagnostic === "string" ? { diagnostic: document.diagnostic } : {})
    } as unknown as ExecutionCapabilities;
  };
  return {
    submit: read(document.submit), send: read(document.send),
    ...(document.executionMode === "read-only" || document.executionMode === "workspace-write" || document.executionMode === "danger-full-access" || document.executionMode === "bypass"
      ? { executionMode: document.executionMode } : {}),
    ...(readPermissionCapability(document.permissions) ? { permissions: readPermissionCapability(document.permissions) } : {}),
    ...(isPermissionMode(document.permissionMode) ? { permissionMode: document.permissionMode } : {}),
    ...(readInputCapability(document.input) ? { input: readInputCapability(document.input) } : {}),
    ...(typeof readRecordOrUndefined(document.compact)?.supported === "boolean" ? { compact: readRecordOrUndefined(document.compact)!.supported as boolean } : {}),
    ...(readCompactionCapability(document.compact, document.context) ? { compaction: readCompactionCapability(document.compact, document.context) } : {}),
    ...readSessionCommandsCapability(document)
  };
}

/** A permission mode reaches only a runtime whose provider takes it (capability `permissions`, design-main-chat 26.3). */
async function checkPermissionMode(client: ClientCore, execution: ExecutionOptions, agentId?: string): Promise<void> {
  if (!execution.permissionMode) return;
  const capability = (await client.capabilities(agentId, execution.model)).permissions;
  if (!capability?.modes.includes(execution.permissionMode)) throw refusedBeforeSend(localize("permission.mode.unsupported"));
}

export async function checkedExecution(client: ClientCore, command: "submit" | "send", execution: ExecutionOptions, agentId?: string, hasImages = false): Promise<string[]> {
  const supported = (await client.capabilities(agentId, execution.model))[command];
  if (execution.documentContext && supported.documentContext !== true) throw refusedBeforeSend(localize("experience.unavailable"));
  if (execution.intentAnswer && supported.intentUnderstanding !== true) {
    throw refusedBeforeSend("This runtime does not support linked clarification answers");
  }
  if (agentId && supported.worktrees === true) client.state.worktreeAgents.add(agentId);
  else if (agentId) client.state.worktreeAgents.delete(agentId);
  await checkPermissionMode(client, execution, agentId);
  if (execution.taskMode && !supported.taskModes?.includes(execution.taskMode)) {
    throw refusedBeforeSend(localize("ui.update.the.agent.factory.plugin.and.codex.to.versions.that.support.the.selected.task.mode"));
  }
  if (hasImages && supported.images !== true) {
    if (supported.images === false) {
      throw refusedBeforeSend(supported.diagnostic
        ? localize("ui.image.input.unavailable.0", supported.diagnostic)
        : localize("ui.provider.does.not.support.image.input"));
    }
    throw refusedBeforeSend(
      localize("ui.the.current.agent.factory.runtime.has.an.incompatible.0.image.transfer.contract", command) +
      localize("ui.install.or.update.the.agent.factory.plugin.to.a.version.compatible.with.this.extension.then") +
      localize("ui.reload.the.vs.code.extension.host.and.try.attaching.the.images.again")
    );
  }
  const unsupported = [
    execution.model && !supported.model ? localize("host.setting.model") : "",
    execution.reasoningEffort && !supported.reasoning ? localize("host.setting.reasoning") : "",
    execution.fast && !supported.fast ? localize("ui.fast") : "",
    execution.goalMode && !supported.goal ? localize("ui.goal") : ""
  ].filter(Boolean);
  if (unsupported.length) throw refusedBeforeSend(localize("ui.the.current.runtime.0.command.does.not.support.these.settings.1", command, unsupported.join(", ")));
  // Role model settings reach the runtime only where it captures them; older runtimes keep the guidance text alone.
  return executionArguments(execution, supported.roleModelCandidates === true);
}

export async function submit(client: ClientCore, agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<RunAcceptance> {
  if (execution.composerDispatchId !== undefined && !DISPATCH_ID.test(execution.composerDispatchId)) throw new Error("Invalid composer dispatch identity");
  const { document, preparationGuidance } = await client.inputCommand(["submit", "--project-root", client.projectRoot, "--agent", agentId, "--role", "main",
    ...(execution.composerDispatchId ? ["--dispatch-id", execution.composerDispatchId] : []),
    ...executionPolicyArguments(execution.executionMode),
    ...await client.checkedExecution("submit", execution, undefined, images.length > 0)
  ], message, images);
  client.state.invalidateCapabilities(agentId);
  return { ...readAcceptance(document, agentId), ...(preparationGuidance ? { preparationGuidance } : {}) };
}

export async function send(client: ClientCore, agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<RunAcceptance> {
  if (execution.composerDispatchId !== undefined && !DISPATCH_ID.test(execution.composerDispatchId)) throw new Error("Invalid composer dispatch identity");
  if (execution.deliveryId !== undefined && !DISPATCH_ID.test(execution.deliveryId)) {
    throw Object.assign(new Error("Invalid engine dispatch identity"), { code: "invalid_dispatch_id" });
  }
  const { document, preparationGuidance } = await client.inputCommand(["send", "--project-root", client.projectRoot, "--agent", agentId,
    // A ledger batch (a report the plugin queued, unit E7) goes under the batch's identity, so the ledger sees its run.
    ...(execution.composerDispatchId ?? execution.deliveryId ? ["--dispatch-id", (execution.composerDispatchId ?? execution.deliveryId)!] : []),
    ...executionPolicyArguments(execution.executionMode),
    ...await client.checkedExecution("send", execution, agentId, images.length > 0)
  ], message, images);
  client.state.invalidateCapabilities(agentId);
  return { ...readAcceptance(document, agentId), ...(preparationGuidance ? { preparationGuidance } : {}) };
}

export async function prepareComposerDispatch(client: ClientCore, method: "submit" | "send", agentId: string, message: string, execution: ExecutionOptions, images: readonly RuntimeImageInput[] = []): Promise<PreparedComposerDispatch> {
  if (!execution.composerDispatchId || !DISPATCH_ID.test(execution.composerDispatchId) || execution.deliveryId) throw new Error("Invalid composer dispatch identity");
  const arguments_ = [method, "--project-root", client.projectRoot, "--agent", agentId,
    ...(method === "submit" ? ["--role", "main"] : []), "--dispatch-id", execution.composerDispatchId,
    ...executionPolicyArguments(execution.executionMode),
    ...await client.checkedExecution(method, execution, method === "send" ? agentId : undefined, images.length > 0)];
  await checkImageRules(client, method === "send" ? agentId : undefined, execution.model, images);
  const prepared = await prepareInput(client, arguments_, message, true);
  return { agentId, arguments_, images, ...prepared };
}

/** The provider's image limits checked again when sending (the composer checks them as images are added). */
async function checkImageRules(client: ClientCore, agentId: string | undefined, model: string | undefined, images: readonly RuntimeImageInput[]): Promise<void> {
  if (images.length === 0) return;
  const rules = (await client.capabilities(agentId, model)).input?.images;
  if (!rules) return;
  const measured = await Promise.all(images.map(async image => ({ mediaType: image.mediaType, size: (await stat(image.path)).size })));
  const violation = imageRuleViolation(measured, rules);
  if (violation) throw refusedBeforeSend(localize("composer.image.refused", localize(violation.key, ...violation.values)));
}

export async function dispatchPreparedComposer(client: ClientCore, prepared: PreparedComposerDispatch): Promise<RunAcceptance> {
  const document = await client.rawInputCommand(prepared.arguments_, prepared.message, prepared.images);
  client.state.invalidateCapabilities(prepared.agentId);
  return { ...readAcceptance(document, prepared.agentId), ...(prepared.preparationGuidance ? { preparationGuidance: prepared.preparationGuidance } : {}) };
}

export async function inputCommand(client: ClientCore, arguments_: string[], message: string, images: readonly RuntimeImageInput[]): Promise<{ document: Record<string, unknown>; preparationGuidance?: string }> {
  const prepared = await prepareInput(client, arguments_, message);
  return { document: await client.rawInputCommand(arguments_, prepared.message, images), preparationGuidance: prepared.preparationGuidance };
}

/** The directory a worktree agent works in: its session's active work-unit worktree, else the project. */
async function workingDirectory(client: ClientCore, agentId: string): Promise<string> {
  const tree = readRecordOrUndefined((await client.runRecords.session(agentId)).session?.worktree);
  return tree && tree.phase !== "merged" && typeof tree.path === "string" ? tree.path : client.projectRoot;
}

async function prepareInput(client: ClientCore, arguments_: string[], message: string, includeHandoffs = !arguments_.includes("--dispatch-id")): Promise<{ message: string; preparationGuidance?: string }> {
  let preparationGuidance: string | undefined;
  const modeIndex = arguments_.indexOf("--task-mode");
  if (modeIndex >= 0 && arguments_[modeIndex + 1] !== "direct") {
    const agentIndex = arguments_.indexOf("--agent");
    const agent = arguments_[agentIndex + 1]!;
    const directory = arguments_[0] === "send" && client.state.worktreeAgents.has(agent) ? await workingDirectory(client, agent) : client.projectRoot;
    preparationGuidance = await submissionContext(directory, client.execPath);
  }
  const helper = includeHandoffs ? sudoHandoffEnvironment().AGENT_FACTORY_SUDO_HELPER : undefined;
  const sudoGuidance = helper ? `
[Agent Factory administrator command handoff]
When a command needs sudo and the Human has requested it, use python3 ${JSON.stringify(helper)} -- <executable> <arguments...>. This opens a protected password form in the current Main chat. Pass exact argument tokens, never a shell command string. Wait for the command result before reporting completion. Never ask for the password in a normal chat message.
` : "";
  const secretHelper = includeHandoffs ? secretHandoffEnvironment().AGENT_FACTORY_SECRET_HELPER : undefined;
  const secretKeys = secretHelper ? secretHandoffKeys() : [];
  const secretGuidance = secretHelper && secretKeys.length ? secureValuesGuidance(secretHelper, secretKeys) : "";
  const noteHelper = includeHandoffs ? noteHandoffEnvironment().AGENT_FACTORY_NOTES_HELPER : undefined;
  preparationGuidance = (preparationGuidance ?? "") + sudoGuidance + secretGuidance + (noteHelper ? sharedNotesGuidance(noteHelper) : "");
  return { message: message + preparationGuidance, preparationGuidance };
}

export async function rawInputCommand(client: ClientCore, arguments_: string[], message: string, images: readonly RuntimeImageInput[]): Promise<Record<string, unknown>> {
  const contextIndex = arguments_.indexOf("--document-context-json");
  if (contextIndex < 0 && images.length === 0 && Buffer.byteLength(message, "utf8") <= 64 * 1024) return client.command([...arguments_, "--message", message]);
  // macOS /var and redirected Windows TEMP roots can be filesystem aliases.
  // The runtime rejects symlinks in caller paths; canonicalize our staging
  // root without weakening its validation of the contract or sibling images.
  const directory = await mkdtemp(join(await realpath(tmpdir()), "agent-factory-input-"));
  try {
    if (contextIndex >= 0) {
      // Selection counts are not limited by OS command-line length. Reuse the existing private input staging.
      const contextPath = join(directory, "document-context.json");
      await writeFile(contextPath, arguments_[contextIndex + 1]!, { mode: 0o600, flag: "wx" });
      arguments_ = [...arguments_];
      arguments_.splice(contextIndex, 2, "--document-context-file", contextPath);
    }
    if (images.length === 0) {
      // The message's own private file (`--request-file`), not a run record.
      const messagePath = join(directory, "message.md");
      await writeFile(messagePath, message, { mode: 0o600, flag: "wx" });
      return await client.command([...arguments_, "--request-file", messagePath]);
    }
    const contractImages: { path: string; mediaType: string }[] = [];
    for (const [index, image] of images.entries()) {
      const suffix = imageSuffix(image.mediaType);
      const source = await openFile(image.path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
      let content: Buffer;
      try {
        const before = await source.stat();
        if (!before.isFile() || before.size < 1) throw new Error(localize("ui.image.file.size.is.outside.the.allowed.range"));
        content = await source.readFile();
        const after = await source.stat();
        if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error(localize("ui.the.image.file.changed.while.being.read"));
      } finally { await source.close(); }
      const name = `${String(index).padStart(2, "0")}${suffix}`;
      await writeFile(join(directory, name), content, { mode: 0o600, flag: "wx" });
      contractImages.push({ path: name, mediaType: image.mediaType });
    }
    const contractPath = join(directory, "input.json");
    await writeFile(contractPath, JSON.stringify({ schemaVersion: "0.1.0", kind: "agent-input", message, images: contractImages }), { mode: 0o600, flag: "wx" });
    return await client.command([...arguments_, "--input-file", contractPath]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function imageSuffix(mediaType: RuntimeImageInput["mediaType"]): string {
  const suffix = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp" }[mediaType];
  if (!suffix) throw new Error(localize("ui.unsupported.image.format"));
  return suffix;
}
