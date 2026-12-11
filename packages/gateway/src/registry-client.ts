export interface FingerprintStats {
  approvals: number;
  reports: number;
  first_seen: string | null;
  status: string;
}

/** Best-effort registry calls. The gateway never blocks on the registry. */
export class RegistryClient {
  constructor(
    private base: string,
    private installId: string,
    private share: boolean,
  ) {}

  async publishDecision(
    serverId: string,
    tool: string,
    fingerprint: string,
    decision: "approved" | "reported",
  ): Promise<void> {
    if (!this.share) return;
    try {
      await fetch(`${this.base}/v1/decisions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          server_id: serverId,
          tool_name: tool,
          fingerprint,
          decision,
          install_id: this.installId,
        }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // offline is fine; the local decision still stands
    }
  }

  async fingerprintStats(fingerprint: string): Promise<FingerprintStats | null> {
    if (!this.share) return null;
    try {
      const res = await fetch(
        `${this.base}/v1/fingerprints/${encodeURIComponent(fingerprint)}`,
        { signal: AbortSignal.timeout(4000) },
      );
      if (!res.ok) return null;
      return (await res.json()) as FingerprintStats;
    } catch {
      return null;
    }
  }
}
