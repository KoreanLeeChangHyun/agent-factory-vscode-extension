/** Deploy (refactoring unit E10, protocol split): the deploy workflows the chat lists and runs. */
import { isRecord } from "../../common/field-checks";

/** A `workflow_dispatch` input as declared in the workflow file. */
export interface DeployInput {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
  readonly type: "string" | "boolean" | "choice" | "number" | "environment";
  readonly default?: string;
  readonly options?: readonly string[];
  /** Next patch version derived from the repository, offered for version-like inputs. */
  readonly suggestion?: string;
}

export interface DeployWorkflow {
  readonly id: number;
  readonly name: string;
  readonly path: string;
  readonly inputs: readonly DeployInput[];
  /** Repository secrets the workflow references that are not configured yet. */
  readonly missingSecrets: readonly string[];
}

/** GitHub deployment pipelines the current project can start manually. */
export interface DeployTarget {
  readonly repository: string;
  readonly ref: string;
  readonly workflows: readonly DeployWorkflow[];
}

export interface DeployRun {
  readonly id: number;
  readonly url: string;
  readonly workflow: string;
  readonly status: string;
  readonly conclusion?: string;
}

/** The deploy messages the webview sends; one part of `ClientMessage` (protocol/messages.ts). */
export type DeployClientMessage =
  | { readonly type: "deploy.detect" }
  | { readonly type: "deploy.token"; readonly secret: string }
  | { readonly type: "deploy.run"; readonly workflowId: number; readonly inputs: Readonly<Record<string, string | boolean>> };

/** The deploy messages the host sends; one part of `HostMessage` (protocol/messages.ts). */
export type DeployHostMessage =
  | { readonly type: "deploy.targets"; readonly target?: DeployTarget; readonly error?: string }
  | { readonly type: "deploy.status"; readonly run?: DeployRun; readonly repository?: string; readonly error?: string };

/** Validates one deploy message (`parseClientMessage` has already checked its type name). */
export function parseDeployMessage(value: Record<string, unknown>): DeployClientMessage | undefined {
  switch (value.type) {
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
  }
  return undefined;
}
