import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ToolCatalogEntry, ToolRole, ToolEffect } from "../../../protocol/messages";

const ROLES: readonly ToolRole[] = ["main", "work", "explore", "verification"];
const EFFECTS: readonly ToolEffect[] = ["read", "records", "project"];

/**
 * The plugin's generated tool catalog (runtime/execution/tools/tool_catalog.json since unit 30; an older plugin keeps it
 * at runtime/execution/tool_catalog.json): what each role may call, read-only.
 */
export async function readToolCatalog(pluginRoot: string): Promise<readonly ToolCatalogEntry[]> {
  const text = await readFile(join(pluginRoot, "runtime", "execution", "tools", "tool_catalog.json"), "utf8").catch(error => {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return readFile(join(pluginRoot, "runtime", "execution", "tool_catalog.json"), "utf8");
  });
  const value: unknown = JSON.parse(text);
  const tools = value && typeof value === "object" ? (value as { tools?: unknown }).tools : undefined;
  if (!Array.isArray(tools)) throw new Error("Invalid tool catalog");
  return tools.flatMap(parseTool);
}

function parseTool(value: unknown): ToolCatalogEntry[] {
  if (!value || typeof value !== "object") return [];
  const tool = value as Record<string, unknown>;
  if (typeof tool.name !== "string" || typeof tool.script !== "string" || !EFFECTS.includes(tool.effect as ToolEffect)) return [];
  const roles = Array.isArray(tool.roles) ? ROLES.filter(role => (tool.roles as unknown[]).includes(role)) : [];
  const schema = tool.inputSchema && typeof tool.inputSchema === "object" ? tool.inputSchema as Record<string, unknown> : {};
  const properties = schema.properties && typeof schema.properties === "object" ? schema.properties as Record<string, unknown> : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  const args = Object.entries(properties).map(([name, property]) => {
    const item = property && typeof property === "object" ? property as Record<string, unknown> : {};
    return { name, kind: typeof item.type === "string" ? item.type : "", required: required.includes(name),
      ...(typeof item.description === "string" ? { description: item.description } : {}) };
  });
  return [{ name: tool.name, script: tool.script.replace(/\.py$/, ""), ...(typeof tool.command === "string" ? { command: tool.command } : {}),
    description: typeof tool.description === "string" ? tool.description : "", roles, effect: tool.effect as ToolEffect, arguments: args }];
}
