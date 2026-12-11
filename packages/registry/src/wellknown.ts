/**
 * Wellknown (wellknown.network) is a machine-queryable index of agents and
 * MCP servers: it observes whether a server exists and is alive. Horkos
 * answers the neighbouring question: has its tool surface changed since a
 * human approved it? This client enriches registry lookups with Wellknown's
 * observed status. No account or key required; WELLKNOWN_API_KEY raises limits.
 */
export interface WellknownHit {
  handle: string;
  name: string;
  kind: string;
  status: string;
  statusReason?: string;
  endpoint?: string;
  url?: string;
  claimVerified?: boolean;
}

const cache = new Map<string, { at: number; hits: WellknownHit[] }>();

export interface WellknownResult {
  hits: WellknownHit[];
  stale: boolean;
}

export async function wellknownSearch(query: string, limit = 5): Promise<WellknownResult> {
  const key = `${query}:${limit}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60_000) return { hits: cached.hits, stale: false };
  try {
    return { hits: await fetchWellknown(query, limit, key), stale: false };
  } catch (err) {
    // Serve the last good result for up to 24h rather than failing the page.
    if (cached && Date.now() - cached.at < 24 * 60 * 60_000) {
      return { hits: cached.hits, stale: true };
    }
    throw err;
  }
}

async function fetchWellknown(query: string, limit: number, key: string): Promise<WellknownHit[]> {

  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (process.env.WELLKNOWN_API_KEY) {
    headers.authorization = `Bearer ${process.env.WELLKNOWN_API_KEY}`;
  }
  const res = await fetch("https://wellknown.network/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "search_agents", arguments: { query, limit } },
    }),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`Wellknown returned ${res.status}`);
  const payload = (await res.json()) as {
    result?: { content?: { type: string; text?: string }[] };
  };
  const text = payload.result?.content?.find((c) => c.type === "text")?.text;
  if (!text) return [];
  const parsed = JSON.parse(text) as { results?: WellknownHit[] };
  const hits = (parsed.results ?? []).map((hit) => ({
    handle: hit.handle,
    name: hit.name,
    kind: hit.kind,
    status: hit.status,
    statusReason: hit.statusReason,
    endpoint: hit.endpoint,
    url: hit.url,
    claimVerified: hit.claimVerified,
  }));
  cache.set(key, { at: Date.now(), hits });
  return hits;
}
