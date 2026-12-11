import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {
  ActivityEntry,
  Lockfile,
  QuarantineEntry,
  ToolDef,
} from "./types.js";
import { fingerprintTool } from "./fingerprint.js";

export function loadLockfile(path: string): Lockfile {
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Lockfile;
      if (parsed.version === 1 && parsed.servers) return parsed;
    } catch {
      // fall through to a fresh lockfile; the old one is left on disk untouched
      throw new Error(`Lockfile at ${path} is not valid JSON. Fix or delete it, then retry.`);
    }
  }
  return { version: 1, installId: randomUUID(), servers: {} };
}

export function saveLockfile(path: string, lock: Lockfile): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
}

export function approveInLockfile(
  lock: Lockfile,
  server: string,
  tool: ToolDef,
  instructionsFingerprint?: string,
): string {
  const fingerprint = fingerprintTool(tool);
  lock.servers[server] ??= { tools: {} };
  if (instructionsFingerprint) lock.servers[server].instructionsFingerprint = instructionsFingerprint;
  lock.servers[server].tools[tool.name] = {
    fingerprint,
    tool,
    approvedAt: new Date().toISOString(),
  };
  return fingerprint;
}

/** Quarantine + activity, in SQLite next to the lockfile. */
export class GatewayStore {
  private db: DatabaseSync;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS quarantine (
        id TEXT PRIMARY KEY, server TEXT NOT NULL, tool TEXT NOT NULL,
        kind TEXT NOT NULL, severity TEXT NOT NULL, findings TEXT NOT NULL,
        old_tool TEXT, new_tool TEXT, old_fp TEXT, new_fp TEXT,
        created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        decided_at TEXT
      );
      CREATE TABLE IF NOT EXISTS activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL,
        server TEXT NOT NULL, tool TEXT, event TEXT NOT NULL, detail TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  private rowToEntry(row: Record<string, unknown>): QuarantineEntry {
    return {
      id: row.id as string,
      server: row.server as string,
      tool: row.tool as string,
      kind: row.kind as QuarantineEntry["kind"],
      severity: row.severity as QuarantineEntry["severity"],
      findings: JSON.parse(row.findings as string),
      oldTool: row.old_tool ? JSON.parse(row.old_tool as string) : null,
      newTool: row.new_tool ? JSON.parse(row.new_tool as string) : null,
      oldFingerprint: (row.old_fp as string) ?? null,
      newFingerprint: (row.new_fp as string) ?? null,
      createdAt: row.created_at as string,
      status: row.status as QuarantineEntry["status"],
      decidedAt: (row.decided_at as string) ?? null,
    };
  }

  /** Insert, or return the existing pending entry for the same incoming fingerprint. */
  addQuarantine(entry: Omit<QuarantineEntry, "id" | "createdAt" | "status" | "decidedAt">): QuarantineEntry {
    const existing = this.db
      .prepare(
        "SELECT * FROM quarantine WHERE server=? AND tool=? AND new_fp IS ? AND status='pending'",
      )
      .get(entry.server, entry.tool, entry.newFingerprint) as Record<string, unknown> | undefined;
    if (existing) return this.rowToEntry(existing);
    const full: QuarantineEntry = {
      ...entry,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: "pending",
      decidedAt: null,
    };
    this.db
      .prepare(
        `INSERT INTO quarantine (id,server,tool,kind,severity,findings,old_tool,new_tool,old_fp,new_fp,created_at,status,decided_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        full.id, full.server, full.tool, full.kind, full.severity,
        JSON.stringify(full.findings),
        full.oldTool ? JSON.stringify(full.oldTool) : null,
        full.newTool ? JSON.stringify(full.newTool) : null,
        full.oldFingerprint, full.newFingerprint, full.createdAt, full.status, null,
      );
    return full;
  }

  pendingQuarantine(): QuarantineEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM quarantine WHERE status='pending' ORDER BY created_at DESC")
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.rowToEntry(r));
  }

  getQuarantine(id: string): QuarantineEntry | null {
    const row = this.db.prepare("SELECT * FROM quarantine WHERE id=?").get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToEntry(row) : null;
  }

  findDecided(server: string, tool: string, fingerprint: string): QuarantineEntry | null {
    const row = this.db
      .prepare(
        "SELECT * FROM quarantine WHERE server=? AND tool=? AND new_fp=? AND status!='pending' ORDER BY decided_at DESC LIMIT 1",
      )
      .get(server, tool, fingerprint) as Record<string, unknown> | undefined;
    return row ? this.rowToEntry(row) : null;
  }

  /** Resolve pending entries for a tool that was just locked (init / TOFU). */
  clearPending(server: string, tool: string): void {
    this.db
      .prepare(
        "UPDATE quarantine SET status='approved', decided_at=? WHERE server=? AND tool=? AND status='pending'",
      )
      .run(new Date().toISOString(), server, tool);
  }

  decide(id: string, status: "approved" | "rejected"): QuarantineEntry | null {
    this.db
      .prepare("UPDATE quarantine SET status=?, decided_at=? WHERE id=? AND status='pending'")
      .run(status, new Date().toISOString(), id);
    return this.getQuarantine(id);
  }

  log(server: string, tool: string | null, event: string, detail: string): void {
    this.db
      .prepare("INSERT INTO activity (at,server,tool,event,detail) VALUES (?,?,?,?,?)")
      .run(new Date().toISOString(), server, tool, event, detail);
  }

  activity(limit = 100): ActivityEntry[] {
    return this.db
      .prepare("SELECT * FROM activity ORDER BY id DESC LIMIT ?")
      .all(limit) as unknown as ActivityEntry[];
  }
}
