/**
 * Wellknown (wellknown.network) is a machine-queryable index of agents and
 * MCP servers: it observes whether a server exists and is alive. Horkos
 * answers the neighbouring question: has its tool surface changed since a
 * human approved it? This client enriches registry lookups with Wellknown's
 * observed status. No account or key required; WELLKNOWN_API_KEY raises limits.
 *
 * Uses the MCP SDK client with the full initialize handshake. A bare
 * tools/call POST is rejected or left hanging by Wellknown's server, which
 * is why the first version of this client never returned results in
 * production.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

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
let indexCache: { at: number; index: { agents: number; live: number } } | null = null;

export interface WellknownResult {
  hits: WellknownHit[];
  stale: boolean;
  /** Live index counts, returned when search itself is unavailable. */
  index?: { agents: number; live: number };
}

export async function wellknownSearch(query: string, limit = 5): Promise<WellknownResult> {
  const key = `${query}:${limit}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < 10 * 60_000) return { hits: cached.hits, stale: false };
  try {
    return await fetchWellknown(query, limit, key);
  } catch (err) {
    // Serve the last good result for up to 24h rather than failing the page.
    if (cached && Date.now() - cached.at < 24 * 60 * 60_000) {
      return { hits: cached.hits, stale: true };
    }
    throw err;
  }
}

async function fetchWellknown(query: string, limit: number, key: string): Promise<WellknownResult> {
  const headers: Record<string, string> = {
    "user-agent": "horkos-registry/0.1.0 (MCP client)",
  };
  if (process.env.WELLKNOWN_API_KEY) {
    headers.authorization = `Bearer ${process.env.WELLKNOWN_API_KEY}`;
  }
  const transport = new StreamableHTTPClientTransport(
    new URL("https://wellknown.network/mcp"),
    { requestInit: { headers } },
  );
  const client = new Client({ name: "horkos-registry", version: "0.1.0" });
  // Wellknown is slow (seconds, not milliseconds). The registry page
  // enriches client-side and never waits on this, so a generous timeout
  // that actually returns data beats a tight one that never does.
  const timeout = { timeout: 5000 };
  try {
    await client.connect(transport, timeout);
    try {
      const result = await client.callTool(
        { name: "search_agents", arguments: { query, limit } },
        undefined,
        timeout,
      );
      const content = (result.content ?? []) as { type: string; text?: string }[];
      const text = content.find((c) => c.type === "text")?.text;
      if (!text) return { hits: [], stale: false };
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
      return { hits, stale: false };
    } catch {
      if (indexCache && Date.now() - indexCache.at < 10 * 60_000) {
        return { hits: [], stale: false, index: indexCache.index };
      }
      // Wellknown search itself is currently very slow server-side (the
      // handshake and index_stats answer in about a second; search_agents
      // and get_agent time out). Fall back to live index counts so the
      // enrichment card still shows real Wellknown data.
      const stats = await client.callTool(
        { name: "index_stats", arguments: {} },
        undefined,
        { timeout: 10000 },
      );
      const content = (stats.content ?? []) as { type: string; text?: string }[];
      const text = content.find((c) => c.type === "text")?.text;
      const parsed = text ? (JSON.parse(text) as { agents?: number; live?: number }) : {};
      const index = { agents: parsed.agents ?? 0, live: parsed.live ?? 0 };
      indexCache = { at: Date.now(), index };
      return { hits: [], stale: false, index };
    }
  } finally {
    await client.close().catch(() => {});
  }
}
