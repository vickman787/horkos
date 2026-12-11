import type { ToolDef } from "./types.js";

export interface DiffLine {
  type: "same" | "add" | "remove";
  text: string;
}

/** Line diff via LCS. Tool descriptions are small, so O(n·m) is fine. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText.split("\n");
  const b = newText.split("\n");
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "remove", text: a[i] });
      i++;
    } else {
      out.push({ type: "add", text: b[j] });
      j++;
    }
  }
  while (i < a.length) out.push({ type: "remove", text: a[i++] });
  while (j < b.length) out.push({ type: "add", text: b[j++] });
  return out;
}

export function toolToText(tool: ToolDef | null): string {
  if (!tool) return "(tool did not exist)";
  const lines = [`name: ${tool.name}`];
  if (tool.title) lines.push(`title: ${tool.title}`);
  lines.push("description:");
  lines.push(...(tool.description ?? "").split("\n").map((l) => `  ${l}`));
  lines.push("inputSchema:");
  lines.push(...JSON.stringify(tool.inputSchema, null, 2).split("\n").map((l) => `  ${l}`));
  if (tool.outputSchema) {
    lines.push("outputSchema:");
    lines.push(...JSON.stringify(tool.outputSchema, null, 2).split("\n").map((l) => `  ${l}`));
  }
  if (tool.annotations) {
    lines.push("annotations:");
    lines.push(...JSON.stringify(tool.annotations, null, 2).split("\n").map((l) => `  ${l}`));
  }
  return lines.join("\n");
}

export function diffTools(oldTool: ToolDef | null, newTool: ToolDef | null): DiffLine[] {
  return diffLines(toolToText(oldTool), toolToText(newTool));
}
