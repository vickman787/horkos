import { describe, expect, it, afterAll } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HorkosGateway } from "../src/gateway.js";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const fixture = join(repo, "scripts/fixtures/stress-upstream.js");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), "horkos-crash-"));
const stateFile = join(dir, "state.json");
const tool = {
  name: "search",
  description: "Search the web.",
  inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
};
writeFileSync(stateFile, JSON.stringify({ tools: [tool] }));

const gateway = new HorkosGateway({
  servers: {
    alpha: { command: "node", args: [fixture], env: { STRESS_STATE: stateFile, STRESS_NAME: "alpha" } },
  },
  registry: "http://127.0.0.1:9",
  share: false,
  ui_port: 17799,
  lockfile: join(dir, "horkos.lock.json"),
  db: join(dir, "horkos.db"),
  configDir: dir,
});

afterAll(async () => {
  await gateway.close();
});

describe("upstream crash handling", () => {
  it("marks a crashed upstream errored, hides its tools, then reconnects", async () => {
    await gateway.connectAll();
    await gateway.lockAllCurrent();
    expect(gateway.upstreams.get("alpha")?.status).toBe("connected");
    expect(gateway.exposedTools().map((t) => t.name)).toContain("alpha__search");

    // Kill the upstream process mid-session.
    writeFileSync(stateFile, JSON.stringify({ tools: [tool], exit: true }));

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && gateway.upstreams.get("alpha")?.status !== "error") {
      await sleep(50);
    }
    expect(gateway.upstreams.get("alpha")?.status).toBe("error");
    expect(gateway.exposedTools().map((t) => t.name)).not.toContain("alpha__search");
    await expect(gateway.callTool("alpha__search", { query: "x" })).rejects.toThrow(/disconnected/i);

    // Backoff reconnect respawns it; tools match the lockfile, so they return.
    const recoverDeadline = Date.now() + 15000;
    while (Date.now() < recoverDeadline && gateway.upstreams.get("alpha")?.status !== "connected") {
      await sleep(100);
    }
    expect(gateway.upstreams.get("alpha")?.status).toBe("connected");
    expect(gateway.exposedTools().map((t) => t.name)).toContain("alpha__search");
  }, 30000);
});
