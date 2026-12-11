/**
 * Sandcovery sandbox probe.
 *
 * Probing an unvetted MCP server means connecting to it. Horkos does that
 * inside a short-lived Sandcovery sandbox instead of on your machine:
 * create (300s TTL, cheapest 2x4) -> exec a tools/list fingerprint probe ->
 * destroy. Requires SANDCOVERY_API_KEY; see docs/DECISIONS.md for the
 * accountless trial and its one-sandbox credit ceiling.
 */
const BASE = "https://www.sandcovery.com/api/v1";

async function api(path: string, key: string, init: RequestInit = {}): Promise<unknown> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    // non-JSON error page
  }
  if (!res.ok) {
    throw new Error(`Sandcovery ${path} returned ${res.status}: ${text.slice(0, 300)}`);
  }
  return data;
}

export interface ProbeResult {
  sandboxId: string;
  output: string;
  exitCode: number | null;
}

/**
 * The probe script runs inside the sandbox. It speaks MCP JSON-RPC over
 * HTTP (with session handling) and prints tool fingerprints using the same
 * canonicalization as packages/core, so probe output matches lockfile and
 * registry fingerprints exactly.
 */
function probeScript(url: string): string {
  return `
const url = ${JSON.stringify(url)};
let sessionId = null;
async function rpc(method, params, id) {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  if (sessionId) headers["mcp-session-id"] = sessionId;
  const body = { jsonrpc: "2.0", method, params };
  if (id) body.id = id;
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  sessionId = res.headers.get("mcp-session-id") ?? sessionId;
  const text = await res.text();
  if (!text.trim()) return null;
  const line = text.split("\\n").find((l) => l.startsWith("data:"))?.slice(5) ?? text;
  return JSON.parse(line);
}
function canonicalize(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value.replace(/\\r\\n?/g, "\\n"));
  if (typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalize(value[k])).join(",") + "}";
}
const { createHash } = await import("node:crypto");
await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "horkos-probe", version: "0.1.0" } }, 1);
await rpc("notifications/initialized", {}, null);
let cursor = undefined;
do {
  const list = await rpc("tools/list", cursor ? { cursor } : {}, 2);
  for (const tool of list.result?.tools ?? []) {
    const surface = { name: tool.name, title: tool.title, description: tool.description, inputSchema: tool.inputSchema, outputSchema: tool.outputSchema, annotations: tool.annotations };
    const fp = "sha256:" + createHash("sha256").update(canonicalize(surface), "utf8").digest("hex");
    console.log(tool.name, fp);
  }
  cursor = list.result?.nextCursor;
} while (cursor);
`.trim();
}

export async function probeRemoteMcpServer(url: string, apiKey: string): Promise<ProbeResult> {
  const host = new URL(url).hostname;
  const created = (await api("/sandboxes", apiKey, {
    method: "POST",
    headers: { "idempotency-key": `horkos-probe-${Date.now()}` },
    body: JSON.stringify({
      slug: "sandcovery/2x4:cheapest",
      ttl_seconds: 300,
      egress: { mode: "allowlist", destinations: [host] },
    }),
  })) as { id?: string; sandbox_id?: string };
  const sandboxId = created.id ?? created.sandbox_id;
  if (!sandboxId) {
    throw new Error(`Sandcovery create returned no sandbox id: ${JSON.stringify(created).slice(0, 300)}`);
  }

  const script = probeScript(url);
  const command = `node --input-type=module -e '${script.replace(/'/g, `'\\''`)}'`;

  try {
    const exec = (await api(`/sandboxes/${sandboxId}/exec`, apiKey, {
      method: "POST",
      body: JSON.stringify({ command, timeout_seconds: 120 }),
    })) as { stdout?: string; stderr?: string; exit_code?: number; exitCode?: number };
    return {
      sandboxId,
      output: `${exec.stdout ?? ""}${exec.stderr ? `\n${exec.stderr}` : ""}`.trim(),
      exitCode: exec.exit_code ?? exec.exitCode ?? null,
    };
  } finally {
    await api(`/sandboxes/${sandboxId}`, apiKey, { method: "DELETE" }).catch(() => {
      // TTL destroys it anyway
    });
  }
}
