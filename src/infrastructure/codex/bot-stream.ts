import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { claudeExecutable, codexExecutable, runtimeEnvironment } from "../agent-factory/providers/setup/process-environment";

/** Decode only the reply string, leaving incomplete escapes for the next chunk. */
export function partialBotReply(json: string): string {
  const match = /"reply"\s*:\s*"/.exec(json);
  if (!match) return "";
  let result = "";
  for (let i = match.index + match[0].length; i < json.length; i++) {
    const char = json[i];
    if (char === '"') break;
    if (char !== "\\") { result += char; continue; }
    const escaped = json[++i];
    if (!escaped) break;
    if (escaped === "u") {
      const code = json.slice(i + 1, i + 5);
      if (!/^[0-9a-f]{4}$/i.test(code)) break;
      result += String.fromCharCode(parseInt(code, 16)); i += 4;
    } else {
      const values: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
      if (!(escaped in values)) break;
      result += values[escaped];
    }
  }
  return /[\uD800-\uDBFF]$/.test(result) ? result.slice(0, -1) : result;
}

/** Provider-owned identity; role sessions never acquire managed execution or tool authority. */
export interface BotSession {
  id?: string;
  context?: { readonly usedTokens: number; readonly contextWindowTokens: number };
}

export async function streamBotTurn(provider: "codex" | "claude", prompt: string, schema: object,
  model: string, cwd: string, signal: AbortSignal, publish: (text: string) => void,
  settings?: {
    readonly reasoningEffort?: string; readonly fast?: boolean; readonly isolated?: boolean;
    readonly session?: BotSession;
    /** Compact only a settled role session, on its standby slot. */
    readonly compact?: boolean;
    /**
     * Silence allowed once answer text is streaming. Reasoning before the answer is never bounded here; this only
     * detects a provider stream that stopped mid-answer (observed 2026-10-17: deltas stopped and nothing followed).
     */
    readonly answerStallMs?: number;
  }): Promise<string> {
  const claudeSessionId = settings?.session?.id ?? (settings?.session ? randomUUID() : undefined);
  const args = provider === "codex"
    ? ["app-server", "--disable", "shell_tool", "--disable", "apps", "--disable", "multi_agent",
      "-c", "mcp_servers={}", "-c", 'web_search="disabled"']
    : ["-p", "--model", model, "--tools", "", "--setting-sources", "", "--strict-mcp-config",
      ...(claudeSessionId ? [settings?.session?.id ? "--resume" : "--session-id", claudeSessionId] : ["--no-session-persistence"]),
      "--permission-mode", "dontAsk", "--output-format", "stream-json",
      "--verbose", "--include-partial-messages", ...(!settings?.compact ? ["--json-schema", JSON.stringify(schema)] : []),
      ...(settings?.reasoningEffort ? ["--effort", settings.reasoningEffort] : [])];
  return new Promise<string>((resolve, reject) => {
    const child = spawn(provider === "codex" ? codexExecutable() : claudeExecutable(), args,
      { cwd, env: runtimeEnvironment(), signal, stdio: ["pipe", "pipe", "ignore"] });
    let finished = false, text = "", last = "", final = "", compacted = false, compactTurn = false;
    let threadId: string;
    const models: { model?: string; id?: string; serviceTiers?: { id: string; name?: string }[] }[] = [];
    const messages = new Map<string, { text: string; phase?: string }>();
    const lines = createInterface({ input: child.stdout });
    let stall: ReturnType<typeof setTimeout> | undefined, answering = false;
    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      if (stall !== undefined) clearTimeout(stall);
      lines.close(); child.stdin.end(); child.kill();
      if (error) reject(error); else resolve(provider === "codex" ? text : final || text);
    };
    const send = (value: object) => { if (!finished) child.stdin.write(JSON.stringify(value) + "\n"); };
    const startTurn = (serviceTier?: string) => settings?.compact
      ? send({ id: 3, method: "thread/compact/start", params: { threadId } })
      : send({ id: 3, method: "turn/start", params: { threadId,
      input: [{ type: "text", text: prompt, text_elements: [] }], outputSchema: schema,
      ...(settings?.reasoningEffort ? { effort: settings.reasoningEffort } : {}),
      ...(serviceTier ? { serviceTier } : {}) } });
    const emit = () => {
      const reply = partialBotReply(text);
      if (reply && reply !== last && !signal.aborted) { last = reply; publish(reply); }
    };
    const message = (id: string, phase?: string) => {
      let value = messages.get(id);
      if (!value) { value = { text: "", phase }; messages.set(id, value); }
      if (phase !== undefined) value.phase = phase;
      return value;
    };
    const emitMessage = () => {
      // Creation order, rather than completion order, identifies the latest
      // answer. Late deltas/completions from earlier items cannot replace it.
      const latest = [...messages.values()].reverse().find(value => value.phase !== "commentary");
      text = latest?.text ?? "";
      emit();
    };
    child.on("error", error => finish(error));
    child.stdin.on("error", error => finish(error));
    child.on("close", () => { if (!finished) finish(new Error("Bot stream ended before completion")); });
    const watchAnswer = () => {
      if (!settings?.answerStallMs) return;
      if (stall !== undefined) clearTimeout(stall);
      if (!answering) return;
      stall = setTimeout(() => finish(Object.assign(new Error("Provider stream stalled while answering"), { code: "stream_stalled" })), settings.answerStallMs);
      stall.unref?.();
    };
    lines.on("line", line => {
      if (finished) return;
      try {
        const event = JSON.parse(line);
        if (provider === "codex") {
          if (event.method === "item/agentMessage/delta" || (event.method === "item/started" && event.params?.item?.type === "agentMessage")) answering = true;
          else if (event.method === "item/completed" && event.params?.item?.type === "agentMessage") answering = false;
        } else if (event.type === "stream_event" && ["text_delta", "input_json_delta"].includes(event.event?.delta?.type)) answering = true;
        watchAnswer();
        if (provider === "codex") {
          if (event.error) return finish(new Error(settings?.isolated && typeof event.error.message === "string" ? event.error.message : "Bot stream request failed"));
          if (event.method === "thread/tokenUsage/updated" && settings?.session) {
            const usage = event.params?.tokenUsage;
            if (Number.isFinite(usage?.last?.totalTokens) && Number.isFinite(usage?.modelContextWindow) && usage.modelContextWindow > 0) {
              settings.session.context = { usedTokens: usage.last.totalTokens, contextWindowTokens: usage.modelContextWindow };
            }
          }
          if (settings?.compact && event.method === "turn/started") compactTurn = true;
          if (settings?.compact && (event.method === "thread/compacted" ||
            event.method === "item/completed" && event.params?.item?.type === "contextCompaction")) {
            compacted = true;
            if (!compactTurn) return finish();
          }
          if (event.id === 1) {
            send({ method: "initialized", params: {} });
            send({ id: 2, method: settings?.session?.id ? "thread/resume" : "thread/start", params: { model, cwd,
              ...(settings?.session?.id ? { threadId: settings.session.id } : { ephemeral: !settings?.session }),
              approvalPolicy: "never", sandbox: "read-only", config: { "mcp_servers": {}, "web_search": "disabled",
                ...(settings?.isolated ? { project_doc_max_bytes: 0 } : {}),
                ...(settings?.reasoningEffort ? { model_reasoning_effort: settings.reasoningEffort } : {}),
                ...(settings?.fast === false ? { service_tier: "default" } : {}) },
              ...(settings?.isolated ? { baseInstructions: "Only transform the supplied data according to the turn instructions. No tools, file access, task execution or delegation." } : {}) } });
          } else if (event.id === 2) {
            threadId = event.result.thread.id;
            if (settings?.session) settings.session.id = threadId;
            if (settings?.fast && !settings.compact) send({ id: 4, method: "model/list", params: {} });
            else startTurn(settings?.fast === false ? "default" : undefined);
          } else if (event.id === 4) {
            models.push(...event.result.data);
            if (event.result.nextCursor) { send({ id: 4, method: "model/list", params: { cursor: event.result.nextCursor } }); return; }
            const selected = models.find(value => value.model === model || value.id === model);
            const tiers = selected?.serviceTiers?.filter(tier => tier.name?.toLowerCase() === "fast" || ["fast", "priority"].includes(tier.id)) ?? [];
            if (tiers.length !== 1) return finish(new Error("Selected model does not advertise an unambiguous Fast tier"));
            startTurn(tiers[0]!.id);
          } else if (event.method === "item/started" && event.params.item.type === "agentMessage") {
            const item = event.params.item;
            message(item.id ?? "", item.phase).text = item.text ?? "";
            emitMessage();
          } else if (event.method === "item/agentMessage/delta") {
            message(event.params.itemId ?? "", event.params.phase).text += event.params.delta;
            emitMessage();
          }
          else if (event.method === "item/completed" && event.params.item.type === "agentMessage") {
            const item = event.params.item;
            message(item.id ?? "", item.phase).text = item.text;
            emitMessage();
          } else if (event.method === "turn/completed") {
            // Keep the provider's own reason (observed 2026-11-07: a 400 invalid_json_schema hid behind "Bot turn failed").
            const reason = event.params.turn.error?.message;
            finish(event.params.turn.status === "completed" && (!settings?.compact || compacted) ? undefined
              : new Error("Bot turn failed" + (typeof reason === "string" && reason.trim() ? ": " + reason.trim().slice(0, 600) : "")));
          } else if (event.id !== undefined && event.method) {
            send({ id: event.id, error: { code: -32601, message: "Bot tools are unavailable" } });
          }
        } else {
          if (settings?.session && event.type === "system" && event.subtype === "init" && typeof event.session_id === "string") {
            settings.session.id = event.session_id;
          }
          if (event.type === "stream_event") {
            const delta = event.event?.delta;
            if (event.event?.type === "content_block_start") text = "";
            if (delta?.type === "text_delta") { text += delta.text; emit(); }
            if (delta?.type === "input_json_delta") { text += delta.partial_json; emit(); }
          } else if (event.type === "result") {
            if (settings?.session) {
              settings.session.id = event.session_id || claudeSessionId;
              const usage = event.usage;
              const windows = Object.values(event.modelUsage ?? {}).map(value => (value as { contextWindow?: number }).contextWindow ?? 0);
              const window = Math.max(0, ...windows);
              if (usage && window > 0) settings.session.context = {
                usedTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.output_tokens ?? 0),
                contextWindowTokens: window
              };
            }
            if (event.is_error || !settings?.compact && !event.structured_output) return finish(new Error("Bot turn failed"));
            if (settings?.compact) return finish();
            final = JSON.stringify(event.structured_output); text = final; emit(); finish();
          }
        }
      } catch (error) { finish(error instanceof Error ? error : new Error("Invalid bot stream")); }
    });
    if (provider === "codex") send({ id: 1, method: "initialize", params: {
      clientInfo: { name: "agent_factory_bot", version: "1.0.0" }, capabilities: { experimentalApi: true } } });
    else child.stdin.end(prompt);
  });
}
