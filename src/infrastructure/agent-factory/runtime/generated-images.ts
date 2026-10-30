import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { hasImageSignature } from "../../../common/image-input";
import type { GeneratedImage } from "../../../common/types/generated-image";
import { readManagedBytes } from "./managed-files";

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const formats = ["image/png", "image/jpeg", "image/gif", "image/webp"];

function fromBytes(id: string, bytes: Buffer): GeneratedImage | undefined {
  const mime = formats.find(type => hasImageSignature(bytes, type));
  return mime ? { id, phase: "ready", src: `data:${mime};base64,${bytes.toString("base64")}`,
    digest: createHash("sha256").update(bytes).digest("hex") } : undefined;
}

function fromBase64(id: string, value: unknown): GeneratedImage | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const payload = value.replace(/^data:image\/(?:png|jpeg|gif|webp);base64,/, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return undefined;
  return fromBytes(id, Buffer.from(payload, "base64"));
}

/** Only provider-owned generation items qualify, never user text or a read-image tool. */
export async function generatedImages(event: Record<string, unknown>, projectRoot: string, resultPath: string): Promise<GeneratedImage[]> {
  if (event.type !== "item.started" && event.type !== "item.completed") return [];
  const item = record(event.item);
  if (!item || typeof item.id !== "string" || !item.id) return [];
  const native = ["imageGeneration", "image_generation", "image_generation_call"].includes(String(item.type));
  const tool = [item.server, item.tool].filter(value => typeof value === "string").join("/");
  const connected = item.type === "mcp_tool_call" && /(?:^|[\/_])(?:imagegen|image_gen|generate_image|image_generation)(?:$|[\/_])/.test(tool);
  if (!native && !connected) return [];
  const id = item.id;
  if (event.type === "item.started") return [{ id, phase: "generating" }];
  const result = record(item.result);
  if (item.status === "failed" || item.status === "declined" || item.error || result?.isError === true) return [{ id, phase: "failed" }];
  const inline = fromBase64(id, item.result) ?? fromBase64(id, result?.image_url);
  if (inline) return [inline];
  if (Array.isArray(result?.content)) {
    const images = result.content.filter(value => record(value)?.type === "image");
    if (images.length) return images.map((value, index) => fromBase64(index ? `${id}:${index}` : id, record(value)?.data)
      ?? { id: index ? `${id}:${index}` : id, phase: "failed" });
  }
  // Native savedPath is provider evidence, but still restricted to known output roots.
  if (native && typeof item.savedPath === "string") {
    try {
      const path = await realpath(item.savedPath.startsWith("file:") ? fileURLToPath(item.savedPath) : resolve(projectRoot, item.savedPath));
      const roots = [projectRoot, dirname(resultPath), resolve(process.env.CODEX_HOME || resolve(homedir(), ".codex"), "generated_images")];
      for (const root of roots) {
        const canonical = await realpath(root).catch(() => undefined);
        if (!canonical) continue;
        const child = relative(canonical, path);
        if (child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child)) continue;
        return [fromBytes(id, await readManagedBytes(path, Infinity)) ?? { id, phase: "failed" }];
      }
    } catch { /* Missing or inaccessible output stays a visible failure. */ }
  }
  return [{ id, phase: "failed" }];
}
