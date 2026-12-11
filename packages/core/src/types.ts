export interface ToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  [key: string]: unknown;
}

export type Severity = "critical" | "high" | "medium" | "info";

export interface Finding {
  id: string;
  severity: Severity;
  label: string;
  snippet: string;
}

export type ChangeKind = "changed" | "new" | "removed";

export interface QuarantineEntry {
  id: string;
  server: string;
  tool: string;
  kind: ChangeKind;
  severity: Severity | "new";
  findings: Finding[];
  oldTool: ToolDef | null;
  newTool: ToolDef | null;
  oldFingerprint: string | null;
  newFingerprint: string | null;
  createdAt: string;
  status: "pending" | "approved" | "rejected";
  decidedAt: string | null;
}

export interface ActivityEntry {
  id: number;
  at: string;
  server: string;
  tool: string | null;
  event: string;
  detail: string;
}

export interface LockEntry {
  fingerprint: string;
  tool: ToolDef;
  approvedAt: string;
}

export interface Lockfile {
  version: 1;
  installId: string;
  servers: Record<
    string,
    { instructionsFingerprint?: string; tools: Record<string, LockEntry> }
  >;
}
