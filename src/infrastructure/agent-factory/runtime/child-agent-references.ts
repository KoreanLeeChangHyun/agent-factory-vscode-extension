/** Child Agent references recovered from a Main's shell commands. */
import { isAbsolute, resolve } from "node:path";
import { MANAGED_ID } from "./runtime-records";

export interface ChildAgentReference {
  parentRunId?: string;
  readonly agentId: string;
  runId?: string;
  pending?: boolean;
}

export function childAgentReferencesFromCommand(command: string, execPath: string, projectRoot: string): readonly ChildAgentReference[] {
  const ids = new Map<string, ChildAgentReference>();
  for (const flag of ["work-agent", "verification-agent"] as const) {
    const pattern = new RegExp(`--${flag}(?:=|\\s+)(?:'([^']+)'|\"([^\"]+)\"|([A-Za-z0-9][A-Za-z0-9._-]{0,127}))`, "g");
    for (const match of command.matchAll(pattern)) {
      const candidate = match[1] ?? match[2] ?? match[3];
      if (candidate && MANAGED_ID.test(candidate)) ids.set(candidate, { agentId: candidate });
    }
  }
  for (const words of shellCommandWords(command)) {
    const executable = /(?:^|\/)python(?:3(?:\.\d+)?)?$/.test(words[0] ?? "") ? 1 : 0;
    const script = words[executable] ?? "";
    if (script !== execPath && !/(?:^|\/)(?:skills\/agent\/)?scripts\/exec\.py$/.test(script)) continue;
    if (!["submit", "send", "status", "result", "cancel"].includes(words[executable + 1] ?? "")) continue;
    const options = words.slice(executable + 2);
    const option = (name: string): string | undefined => {
      const index = options.findIndex((word) => word === name || word.startsWith(`${name}=`));
      if (index < 0) return undefined;
      return options[index] === name ? options[index + 1] : options[index]!.slice(name.length + 1);
    };
    const root = option("--project-root");
    if (root && isAbsolute(root) && resolve(root) !== resolve(projectRoot)) continue;
    const candidate = option("--agent");
    const runId = option("--run-id");
    if (runId !== undefined && !MANAGED_ID.test(runId)) continue;
    if (candidate && MANAGED_ID.test(candidate)) ids.set(candidate, {
      agentId: candidate,
      ...(runId ? { runId } : {}),
      ...(!runId && ["submit", "send"].includes(words[executable + 1]!) ? { pending: true } : {})
    });
  }
  return [...ids.values()];
}

// Read shell words without evaluating them. Quoted message text is one argument,
// while shell -c payloads and unquoted command substitutions contain commands.
export function shellCommandWords(command: string, depth = 0): readonly (readonly string[])[] {
  if (depth > 4) return [];
  const commands: string[][] = [];
  let words: string[] = [];
  let word = "";
  let started = false;
  let quote = "";
  const finishWord = (): void => {
    if (started) words.push(word);
    word = "";
    started = false;
  };
  const finishCommand = (): void => {
    finishWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let index = 0; index < command.length; index++) {
    const char = command[index]!;
    if (char === "\\" && quote !== "'" && index + 1 < command.length) {
      const next = command[index + 1]!;
      if (!quote || /[\\"$`\n]/.test(next)) {
        if (next !== "\n") { word += next; started = true; }
        index++;
        continue;
      }
    }
    if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === "'" || char === '\"') {
      quote = char;
      started = true;
    } else if (/[;|&()\n]/.test(char)) {
      finishCommand();
    } else if (/\s/.test(char)) {
      finishWord();
    } else if (char === "#" && !started) {
      while (index + 1 < command.length && command[index + 1] !== "\n") index++;
    } else {
      word += char;
      started = true;
    }
  }
  if (!quote) finishCommand();
  return commands.flatMap((arguments_) => {
    if (/^(?:do|then|else)$/.test(arguments_[0] ?? "")) arguments_ = arguments_.slice(1);
    if (/(?:^|\/)(?:ba|z|da)?sh$/.test(arguments_[0] ?? "") && /^-[a-z]+$/.test(arguments_[1] ?? "") && arguments_[1]!.includes("c")) {
      return shellCommandWords(arguments_[2] ?? "", depth + 1);
    }
    return [arguments_];
  });
}
