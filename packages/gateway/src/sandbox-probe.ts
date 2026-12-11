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
  // Python, not Node: base sandbox images reliably ship python3, not node.
  return `
import json, hashlib, urllib.request
url = ${JSON.stringify(url)}
session = [None]
def rpc(method, params, rid=None):
    body = {"jsonrpc": "2.0", "method": method, "params": params}
    if rid: body["id"] = rid
    headers = {"content-type": "application/json", "accept": "application/json, text/event-stream", "user-agent": "horkos-probe/0.1.0 (MCP client)"}
    if session[0]: headers["mcp-session-id"] = session[0]
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers)
    with urllib.request.urlopen(req, timeout=60) as res:
        session[0] = res.headers.get("mcp-session-id") or session[0]
        text = res.read().decode()
    if not text.strip(): return None
    for line in text.splitlines():
        if line.startswith("data:"): return json.loads(line[5:])
    return json.loads(text)
def canonicalize(value):
    if value is None: return "null"
    if isinstance(value, str): return json.dumps(value.replace("\\r\\n", "\\n").replace("\\r", "\\n"), ensure_ascii=False)
    if isinstance(value, bool): return "true" if value else "false"
    if isinstance(value, (int, float)): return json.dumps(value)
    if isinstance(value, list): return "[" + ",".join(canonicalize(v) for v in value) + "]"
    keys = sorted(k for k in value if value[k] is not None or k in value)
    return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + canonicalize(value[k]) for k in keys if value.get(k) is not None or True) + "}"
init = rpc("initialize", {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "horkos-probe", "version": "0.1.0"}}, 1)
info = (init.get("result") or {}).get("serverInfo") or {}
print("server:", info.get("name"), info.get("version"))
rpc("notifications/initialized", {})
cursor = None
while True:
    listed = rpc("tools/list", {"cursor": cursor} if cursor else {}, 2)
    result = listed.get("result") or {}
    for tool in result.get("tools") or []:
        surface = {k: tool.get(k) for k in ("name", "title", "description", "inputSchema", "outputSchema", "annotations") if tool.get(k) is not None}
        fp = hashlib.sha256(canonicalize(surface).encode()).hexdigest()
        print(tool["name"], "sha256:" + fp)
    cursor = result.get("nextCursor")
    if not cursor: break
`.trim();
}

export async function probeRemoteMcpServer(url: string, apiKey: string): Promise<ProbeResult> {
  const host = new URL(url).hostname;
  const create = (egress: boolean) =>
    api("/sandboxes", apiKey, {
      method: "POST",
      headers: { "idempotency-key": `horkos-probe-${Date.now()}-${egress ? "egress" : "plain"}` },
      body: JSON.stringify({
        slugs: ["sandcovery/2x4:cheapest", "sandcovery/2x4"],
        ttl_seconds: 180,
        ...(egress ? { egress: { mode: "allowlist", destinations: [host] } } : {}),
      }),
    }) as Promise<{ id?: string; sandbox_id?: string }>;
  // Prefer egress allowlisting; some capacity (including the accountless
  // trial) cannot run it, so fall back to a plain sandbox rather than fail.
  const created = await create(true).catch(() => create(false));
  const sandboxId = created.id ?? created.sandbox_id;
  if (!sandboxId) {
    throw new Error(`Sandcovery create returned no sandbox id: ${JSON.stringify(created).slice(0, 300)}`);
  }

  const script = probeScript(url);
  const command = `python3 -c '${script.replace(/'/g, `'\\''`)}'`;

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
