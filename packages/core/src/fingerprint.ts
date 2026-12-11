import { createHash } from "node:crypto";
import type { ToolDef } from "./types.js";

/**
 * Canonical JSON: object keys sorted recursively, array order preserved,
 * line endings in strings normalized to \n. Unicode is deliberately NOT
 * normalized, so invisible or bidi characters change the fingerprint.
 */
export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value.replace(/\r\n?/g, "\n"));
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(String(value));
}

export function sha256(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

/** Fingerprint exactly the surface an agent reads and acts on. */
export function fingerprintTool(tool: ToolDef): string {
  return sha256(
    canonicalize({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema: tool.outputSchema,
      annotations: tool.annotations,
    }),
  );
}

export function fingerprintInstructions(instructions: string | undefined): string | undefined {
  if (!instructions) return undefined;
  return sha256(canonicalize({ instructions }));
}

export function shortFingerprint(fp: string | null | undefined): string {
  if (!fp) return "none";
  const hex = fp.replace(/^sha256:/, "");
  return `sha256:${hex.slice(0, 4)}…${hex.slice(-4)}`;
}
