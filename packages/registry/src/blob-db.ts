import { createHash } from "node:crypto";
import { list, put } from "@vercel/blob";
import {
  demoDecisions,
  type DecisionRow,
  type FingerprintRow,
  type RegistryStore,
} from "./db.js";

const PATHNAME = "horkos/decisions.json";

function hashInstall(installId: string): string {
  return `sha256:${createHash("sha256").update(installId).digest("hex")}`;
}

/**
 * Durable registry store for serverless hosting: the full decision log is
 * kept as one JSON document in Vercel Blob, loaded on cold start and
 * rewritten on each decision. Volume is small (one row per install per
 * fingerprint); the SQLite store remains the VPS/local option.
 */
export class BlobRegistryDb implements RegistryStore {
  private rows: DecisionRow[] = [];
  private loadPromise: Promise<void> | null = null;

  load(): Promise<void> {
    // Memoize the in-flight load so concurrent cold-start requests cannot
    // observe (or overwrite) an empty decision log.
    this.loadPromise ??= this.doLoad();
    return this.loadPromise;
  }

  private async doLoad(): Promise<void> {
    try {
      const { blobs } = await list({ prefix: PATHNAME });
      const blob = blobs.find((b) => b.pathname === PATHNAME);
      if (blob) {
        const res = await fetch(blob.url, { cache: "no-store" });
        if (res.ok) this.rows = (await res.json()) as DecisionRow[];
      }
    } catch {
      // start empty; seedDemo below repopulates the demo view
    }
    if (this.rows.length === 0 && process.env.DEMO_SEED === "1") {
      this.seedDemo();
      await this.save();
    }
  }

  private async save(): Promise<void> {
    await put(PATHNAME, JSON.stringify(this.rows), {
      access: "public",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  }

  seedDemo(): void {
    const seen = new Set(this.rows.map((r) => `${r.server_id}|${r.tool_name}|${r.fingerprint}|${r.install_id}`));
    for (const row of demoDecisions()) {
      const key = `${row.server_id}|${row.tool_name}|${row.fingerprint}|${row.install_id}`;
      if (!seen.has(key)) this.rows.push(row);
    }
  }

  async recordDecision(input: {
    server_id: string; tool_name: string; fingerprint: string;
    install_id: string; decision: "approved" | "reported";
  }): Promise<{ rateLimited: boolean }> {
    await this.load();
    const minuteAgo = Date.now() - 60_000;
    const recent = this.rows.filter(
      (r) => r.install_id === hashInstall(input.install_id) && Date.parse(r.created_at) > minuteAgo,
    ).length;
    if (recent >= 60) return { rateLimited: true };
    const existing = this.rows.find(
      (r) =>
        r.server_id === input.server_id && r.tool_name === input.tool_name &&
        r.fingerprint === input.fingerprint && r.install_id === hashInstall(input.install_id),
    );
    if (existing) {
      existing.decision = input.decision;
    } else {
      // Store only a hash of the install id: the blob is public, and the
      // raw id would let anyone link an install's decision history.
      this.rows.push({ ...input, install_id: hashInstall(input.install_id), created_at: new Date().toISOString() });
    }
    await this.save();
    return { rateLimited: false };
  }

  private aggregate(filter: (row: DecisionRow) => boolean): FingerprintRow[] {
    const groups = new Map<string, FingerprintRow>();
    for (const row of this.rows) {
      const key = `${row.server_id}|${row.tool_name}|${row.fingerprint}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          server_id: row.server_id, tool_name: row.tool_name, fingerprint: row.fingerprint,
          approvals: 0, reports: 0, first_seen: row.created_at, status: "unverified", demo: false,
        };
        groups.set(key, group);
      }
      if (row.install_id.startsWith("demo-seed")) group.demo = true;
      if (row.decision === "approved") group.approvals++;
      else group.reports++;
      if (row.created_at < group.first_seen) group.first_seen = row.created_at;
    }
    const all = [...groups.values()];
    for (const group of all) {
      if (group.reports >= 3 && group.reports > group.approvals) group.status = "flagged";
      else if (group.approvals >= 10 && group.reports === 0) group.status = "trusted";
      else if (
        all.some(
          (other) =>
            other.server_id === group.server_id && other.tool_name === group.tool_name &&
            other.fingerprint !== group.fingerprint && other.first_seen > group.first_seen &&
            other.approvals >= 10 && other.reports === 0,
        )
      ) group.status = "superseded";
    }
    return all
      .filter((g) => filter({ ...g, install_id: "", decision: "approved", created_at: g.first_seen }))
      .sort((a, b) => b.first_seen.localeCompare(a.first_seen));
  }

  fingerprint(fingerprint: string): FingerprintRow[] {
    return this.aggregate((r) => r.fingerprint === fingerprint);
  }

  server(serverId: string): FingerprintRow[] {
    return this.aggregate((r) => r.server_id === serverId);
  }

  search(query: string): { server_id: string; tools: number; approvals: number; reports: number; demo: boolean }[] {
    const byServer = new Map<string, { server_id: string; tools: Set<string>; approvals: number; reports: number; demo: boolean }>();
    for (const row of this.rows) {
      if (!row.server_id.includes(query)) continue;
      let entry = byServer.get(row.server_id);
      if (!entry) {
        entry = { server_id: row.server_id, tools: new Set(), approvals: 0, reports: 0, demo: false };
        byServer.set(row.server_id, entry);
      }
      if (row.install_id.startsWith("demo-seed")) entry.demo = true;
      entry.tools.add(row.tool_name);
      if (row.decision === "approved") entry.approvals++;
      else entry.reports++;
    }
    return [...byServer.values()]
      .map((e) => ({ server_id: e.server_id, tools: e.tools.size, approvals: e.approvals, reports: e.reports, demo: e.demo }))
      .sort((a, b) => b.approvals - a.approvals)
      .slice(0, 25);
  }

  stats(): { servers: number; fingerprints: number; decisions: number; demoDecisions: number } {
    return {
      servers: new Set(this.rows.map((r) => r.server_id)).size,
      fingerprints: new Set(this.rows.map((r) => r.fingerprint)).size,
      decisions: this.rows.length,
      demoDecisions: this.rows.filter((r) => r.install_id.startsWith("demo-seed")).length,
    };
  }
}
