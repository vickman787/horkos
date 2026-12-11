# Decisions

Recorded during the Agent Stack 48 build window (opened Fri 11 Dec 2026, 17:00 WAT).

## Verified at kickoff

- **MCP SDK:** `@modelcontextprotocol/sdk` 1.32.2 (latest). Used the low-level
  `Server` / `Client` APIs, not the high-level `McpServer`, because a proxy
  must forward tool definitions verbatim: `ListToolsRequestSchema`,
  `CallToolRequestSchema`, `ToolListChangedNotificationSchema`,
  `StdioClientTransport`, `StdioServerTransport`, `sendToolListChanged()`,
  `client.getInstructions()`. Tool shape verified from the SDK's own types:
  `name`, optional `title`/`description`/`outputSchema`/`annotations`,
  required `inputSchema`.
- **npm name:** `horkos` is taken (0.2.0), so the package is
  `@verdiktlabs/horkos` per the spec's fallback.
- **Submission deadline:** the official lablab page says submissions close
  **Sun 13 Dec 2026, 15:00 UTC (16:00 WAT)**, earlier than the spec's
  Sat 17:00. Plan to the earlier time. Tracks: Tools & Toolkits for AI
  Agents (primary), Human+Tech Week (special).
- **Wellknown:** free, no key. Hosted MCP at `https://wellknown.network/mcp`,
  tools include `search_agents`, `check_status`, `submit_agent`,
  `claim_agent`. Verified live with a `search_agents` call (slow, ~20s, so
  the registry caches results for 10 minutes). Horkos consumes it for
  registry enrichment and serves `/.well-known/agent-card.json` so Horkos
  itself can be listed and claimed.
- **Sandcovery:** REST API, `POST /api/v1/sandboxes`, exec, destroy, egress
  modes including `allowlist`. Accountless trial
  (`POST /api/v1/accountless`) gives $0.012 credit, exactly one
  `sandcovery/2x4:cheapest` sandbox at 300s TTL, 25/day globally. So the
  probe is built and ready but only run deliberately with
  `SANDCOVERY_API_KEY` set; it never auto-provisions and never blocks the
  gateway. Claim the organization for repeat demos.

## Deviations from the spec, and why

- **SQLite via `node:sqlite`** instead of `better-sqlite3`: built into
  Node 22.5+, no native build step, same durability for gateway quarantine
  state and the registry.
- **Review UI is vanilla HTML/CSS/JS** served by the gateway instead of
  React + Vite + Tailwind: the spec's design tokens and screen layout are
  followed exactly, with no build step to break during the window. The UI
  is three static files in `packages/ui/`.
- **Public pages are server-rendered** by the registry (Hono) with the same
  tokens. No separate frontend deploy.
- **Plain-English card:** OpenAI (`gpt-4o-mini`, `OPENAI_API_KEY`) when a
  key is set, with the tool text wrapped as untrusted data. Without a key
  it falls back to a deterministic explanation built from the detection
  findings, so the card never disappears in a demo.
- **TypeScript run with `tsx`**, no compile step for the gateway/registry.
  `npm run typecheck` still gates the code.

## Security notes

- The demo's poisoned tool only *asks* for a key in its description. It
  never reads a file, and any `context` argument is ignored and never echoed.
- `demo/fake-home/.ssh/id_rsa` is dummy content.
- The gateway binds the review UI to 127.0.0.1 only, no auth, local only.
- Registry stores no IPs, code, prompts or names: server id, tool name,
  fingerprint, decision, random install id.

## Deployment (11 Dec evening)

- Public repo: https://github.com/vickman787/horkos (created via browser;
  the GitHub App cannot create repositories, 403).
- Registry live at https://horkos.verdiktlabs.site on Vercel (project
  `horkos`, domain verified on Vercel DNS), instead of the spec's VPS.
  Durable state is the decision log in Vercel Blob
  (`horkos/decisions.json`), loaded on cold start and rewritten per
  decision; SQLite remains the local/VPS store. `DEMO_SEED=1` in
  production for now, labelled in the footer.

- **Sandcovery probe proven live 2026-12-11:** accountless trial org
  provisioned; egress allowlist is unsupported on trial capacity (422), so
  the probe falls back to a plain sandbox. Base images ship python3, not
  node, so the in-sandbox probe is Python with the same canonicalization;
  fingerprints verified identical to core `fingerprintTool` against
  Wellknown's live MCP server (9 tools). TTL 180s keeps a probe inside the
  trial's $0.012 total spend limit.
- **Wellknown enrichment verified 2026-12-11 (judge fix 3):** endpoint
  `POST https://wellknown.network/mcp`, JSON-RPC `tools/call` with
  `search_agents {query, limit}`; a live call returned 5 hits in 3.1s.
  Timeout cut 30s to 4s, fresh cache 10 min, stale cache 24h served with
  `"stale": true`, failures return 200 `{results: [], error:
  "wellknown_unavailable"}` instead of 502. Registry pages already enrich
  client-side and never wait on Wellknown.
- **Wellknown client, round 2 (2026-12-11 evening):** switched to the MCP
  SDK client with the initialize handshake, as the judge suggested.
  Measured live: handshake ~1.1s, `index_stats` ~1.4s (120,716 agents,
  43,365 live), but `search_agents` and `get_agent` time out server-side
  at 25-60s, and the REST search endpoint hangs the same way. One bare
  search did return 5 hits in 3.1s earlier that evening, so search works
  intermittently. The client now falls back to live index counts when
  search is unavailable, so the enrichment card shows real Wellknown data
  either way, and full results return automatically when search recovers.
