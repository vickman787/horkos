import { Hono } from "hono";
import type { RegistryStore } from "./db.js";
import { landingPage, registryPage } from "./pages.js";
import { wellknownSearch } from "./wellknown.js";

const FAVICON = `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><rect width="64" height="64" fill="#0B0D10"/><circle cx="32" cy="32" r="26" fill="none" stroke="#E6E8EB" stroke-width="5"/><rect x="19" y="17" width="5" height="30" rx="1" fill="#E6E8EB"/><rect x="40" y="17" width="5" height="30" rx="1" fill="#E6E8EB"/><path d="M24 32H40" stroke="#F5B640" stroke-width="3"/><circle cx="32" cy="32" r="4.5" fill="#F5B640"/></svg>`;

export function createRegistryApp(db: RegistryStore, demoSeed = false): Hono {
  const app = new Hono();

  app.get("/", (c) => c.html(landingPage(demoSeed, db.stats())));
  // Wellknown ownership proof for the verdikt-labs-horkos listing.
  app.get("/.well-known/wellknown-verify.txt", (c) =>
    c.text("wellknown-verify=wk-ye3tDsPTjGRvxXaX29B5Edie\n"),
  );
  app.get("/favicon.svg", (c) => c.body(FAVICON, 200, { "content-type": "image/svg+xml" }));
  app.get("/healthz", (c) => c.json({ ok: true, ...db.stats() }));

  // A2A Agent Card, so indexes like Wellknown can list Horkos itself.
  app.get("/.well-known/agent-card.json", (c) =>
    c.json({
      name: "Horkos",
      description:
        "MCP gateway and shared registry that fingerprints tool descriptions, holds changed tools for human review, and shows which tool versions other teams approved.",
      url: "https://horkos.verdiktlabs.site",
      version: "0.1.0",
      provider: { organization: "Verdikt Labs" },
      capabilities: { streaming: false },
      skills: [
        {
          id: "tool-fingerprint-lookup",
          name: "Tool fingerprint lookup",
          description: "Look up approvals, reports and status for an MCP tool fingerprint.",
          tags: ["mcp", "security", "tool-poisoning", "registry"],
        },
      ],
      endpoints: {
        registry: "https://horkos.verdiktlabs.site/registry",
        api: "https://horkos.verdiktlabs.site/v1",
      },
    }),
  );

  app.get("/registry", (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (q.startsWith("sha256:")) {
      const rows = db.fingerprint(q);
      const detail = rows.length ? { serverId: rows[0].server_id, rows } : null;
      return c.html(registryPage(demoSeed, q, [], detail));
    }
    const servers = db.search(q);
    const exact = servers.find((s) => s.server_id === q);
    const detail = exact ? { serverId: exact.server_id, rows: db.server(exact.server_id) } : null;
    return c.html(registryPage(demoSeed, q, servers, detail));
  });

  app.post("/v1/decisions", async (c) => {
    const raw = await c.req.text();
    if (raw.length > 4096) return c.json({ error: "body too large" }, 413);
    let body: Record<string, unknown> | null = null;
    try { body = JSON.parse(raw) as Record<string, unknown>; } catch { /* handled below */ }
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    const server_id = str(body?.server_id, 200);
    const tool_name = str(body?.tool_name, 200);
    const fingerprint = str(body?.fingerprint, 80);
    const install_id = str(body?.install_id, 100);
    const decision = body?.decision;
    if (
      !server_id || !tool_name || !install_id ||
      !/^sha256:[0-9a-f]{64}$/.test(fingerprint) ||
      (decision !== "approved" && decision !== "reported")
    ) {
      return c.json({ error: "server_id, tool_name, fingerprint (sha256:<64 hex>), install_id and decision are required" }, 400);
    }
    const { rateLimited } = await db.recordDecision({ server_id, tool_name, fingerprint, install_id, decision });
    if (rateLimited) return c.json({ error: "rate limited" }, 429);
    return c.json({ ok: true });
  });

  app.get("/v1/fingerprints/:fp", (c) => {
    const fp = c.req.param("fp");
    if (!/^sha256:[0-9a-f]{64}$/.test(fp)) {
      return c.json({ error: "fingerprint must be sha256: followed by 64 hex characters" }, 400);
    }
    const rows = db.fingerprint(fp);
    if (rows.length === 0) {
      return c.json({ approvals: 0, reports: 0, first_seen: null, status: "unverified" });
    }
    const approvals = rows.reduce((n, r) => n + r.approvals, 0);
    const reports = rows.reduce((n, r) => n + r.reports, 0);
    const first_seen = rows.map((r) => r.first_seen).sort()[0];
    const status = rows.some((r) => r.status === "flagged")
      ? "flagged"
      : rows[0].status;
    return c.json({ approvals, reports, first_seen, status, demo: rows.some((r) => r.demo), versions: rows });
  });

  app.get("/v1/servers/:server_id", (c) => {
    const serverId = c.req.param("server_id");
    const versions = db.server(serverId);
    return c.json({ server_id: serverId, demo: versions.some((v) => v.demo), versions });
  });

  app.get("/v1/search", (c) => c.json({ results: db.search(c.req.query("q") ?? "") }));

  // Enrichment from the Wellknown index: is this server known, and is it alive?
  app.get("/v1/wellknown/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    if (!q) return c.json({ error: "q is required" }, 400);
    try {
      const { hits, stale, index } = await wellknownSearch(q);
      return c.json({ source: "wellknown.network", results: hits, ...(stale ? { stale: true } : {}), ...(index ? { index } : {}) });
    } catch {
      // Degrade cleanly: enrichment is optional, never a 502.
      return c.json({ source: "wellknown.network", results: [], error: "wellknown_unavailable" });
    }
  });

  return app;
}
