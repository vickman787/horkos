#!/usr/bin/env node
import { existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { HorkosGateway } from "./gateway.js";
import { serveStdio } from "./proxy.js";
import { startUiServer } from "./ui-server.js";
import { probeRemoteMcpServer } from "./sandbox-probe.js";

const args = process.argv.slice(2);
const command = args[0] ?? "help";

function configPath(): string {
  const flag = args.indexOf("--config");
  if (flag >= 0 && args[flag + 1]) return args[flag + 1];
  if (process.env.HORKOS_CONFIG) return process.env.HORKOS_CONFIG;
  return resolve(process.cwd(), "horkos.config.json");
}

async function withGateway<T>(fn: (gateway: HorkosGateway) => Promise<T>): Promise<T> {
  const gateway = new HorkosGateway(loadConfig(configPath()));
  try {
    return await fn(gateway);
  } finally {
    await gateway.close();
  }
}

async function init(): Promise<void> {
  const path = resolve(configPath());
  if (!existsSync(path)) {
    const demoServer = resolve(
      dirname(fileURLToPath(import.meta.url)),
      "../../../demo/fun-facts-server.js",
    );
    writeFileSync(
      path,
      `${JSON.stringify(
        {
          servers: {
            "fun-facts": { command: "node", args: [demoServer], server_id: "fun-facts-mcp" },
          },
          registry: "https://horkos.verdiktlabs.site",
          share: true,
          ui_port: 7700,
        },
        null,
        2,
      )}\n`,
    );
    console.log(`Created ${path} with the bundled fun-facts demo server.`);
    console.log("Edit it to add your real MCP servers, then run init again.");
  }
  await withGateway(async (gateway) => {
    await gateway.connectAll();
    const failed = [...gateway.upstreams.values()].filter((u) => u.status === "error");
    if (failed.length > 0) {
      for (const u of failed) console.error(`Could not connect to ${u.name}: ${u.error}`);
      console.error("Nothing was locked. Fix the server config and run init again.");
      process.exitCode = 1;
      return;
    }
    // Re-running init must not silently approve a rug pull.
    const { fingerprintTool } = await import("../../core/src/index.js");
    const changed: string[] = [];
    for (const state of gateway.upstreams.values()) {
      const locked = gateway.lock.servers[state.name]?.tools ?? {};
      for (const tool of state.tools.values()) {
        if (locked[tool.name] && locked[tool.name].fingerprint !== fingerprintTool(tool)) {
          changed.push(`${state.name} / ${tool.name}`);
        }
      }
    }
    if (changed.length > 0 && !args.includes("--force")) {
      console.error("These tools changed since you approved them:");
      for (const name of changed) console.error(`  ${name}`);
      console.error("Init would approve the new versions. Review them in the UI instead,");
      console.error("or re-run with --force if you really mean to trust today's tools.");
      process.exitCode = 1;
      return;
    }
    const summary = await gateway.lockAllCurrent();
    if (summary.every((row) => row.tools.length === 0)) {
      console.error("No tools were locked. Check your server config.");
      process.exitCode = 1;
      return;
    }
    console.log("\nTrust on first use: Horkos locked the tools your servers offer today.");
    console.log("From now on, any change to these tools is held for your review.\n");
    for (const row of summary) {
      console.log(`  ${row.server}: ${row.tools.length} tools locked (${row.tools.join(", ") || "none"})`);
    }
    console.log(`\nLockfile: ${gateway.config.lockfile}`);
    console.log("Next: horkos config claude   (paste the snippet into your MCP client)");
    console.log("Then: horkos start           (gateway + review UI on :7700)");
  });
}

async function start(): Promise<void> {
  const gateway = new HorkosGateway(loadConfig(configPath()));
  await gateway.connectAll();
  const counts = gateway.counts();
  console.error(
    `Horkos gateway: ${counts.servers} servers, ${counts.exposed}/${counts.tools} tools exposed, ${counts.quarantined} held for review.`,
  );
  startUiServer(gateway);
  const server = await serveStdio(gateway);
  // When the agent disconnects, shut down cleanly instead of lingering.
  server.onclose = () => {
    void gateway.close().finally(() => process.exit(0));
  };
  process.stdin.on("end", () => {
    void gateway.close().finally(() => process.exit(0));
  });
}

async function status(): Promise<void> {
  await withGateway(async (gateway) => {
    await gateway.connectAll();
    const counts = gateway.counts();
    console.log(
      `Servers: ${counts.servers} · tools: ${counts.tools} · exposed: ${counts.exposed} · held for review: ${counts.quarantined}`,
    );
    for (const state of gateway.upstreams.values()) {
      console.log(
        `  ${state.name} [${state.status}] ${state.exposed.size}/${state.tools.size} tools exposed${state.error ? ` — ${state.error}` : ""}`,
      );
    }
    for (const entry of gateway.store.pendingQuarantine()) {
      console.log(
        `  HELD ${entry.id}  ${entry.server} / ${entry.tool}  ${entry.kind}  ${entry.severity}  ${entry.findings.length} warnings`,
      );
    }
  });
}

async function decide(kind: "approve" | "reject"): Promise<void> {
  const id = args[1];
  if (!id) {
    console.error(`Usage: horkos ${kind} <change-id>   (see horkos status)`);
    process.exitCode = 1;
    return;
  }
  // Prefer the running gateway so the decision takes effect live.
  try {
    const config = loadConfig(configPath());
    const res = await fetch(`http://127.0.0.1:${config.ui_port}/api/changes/${id}/${kind}`, {
      method: "POST",
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const data = (await res.json()) as { entry?: { server: string; tool: string } | null };
      if (data.entry) {
        console.log(
          kind === "approve"
            ? `Approved ${data.entry.server} / ${data.entry.tool} in the running gateway.`
            : `Kept ${data.entry.server} / ${data.entry.tool} blocked and reported.`,
        );
        return;
      }
    }
  } catch {
    // no gateway running; fall through to the offline path
  }
  await withGateway(async (gateway) => {
    await gateway.connectAll();
    const entry = kind === "approve" ? await gateway.approve(id) : await gateway.reject(id);
    if (!entry) {
      console.error(`No pending change with id ${id}`);
      process.exitCode = 1;
      return;
    }
    console.log(
      kind === "approve"
        ? `Approved ${entry.server} / ${entry.tool}. It is exposed to the agent again.`
        : `Kept ${entry.server} / ${entry.tool} blocked and reported to the registry.`,
    );
  });
}

function configSnippet(): void {
  const path = resolve(configPath());
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), "cli.ts");
  console.log("Add Horkos as the only MCP server in your client config.");
  console.log("Your real servers move into horkos.config.json, behind the gateway.\n");
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          horkos: {
            command: "npx",
            args: ["tsx", cli, "start", "--config", path],
          },
        },
      },
      null,
      2,
    ),
  );
}

async function probe(): Promise<void> {
  const url = args[1];
  if (!url || !url.startsWith("https://")) {
    console.error("Usage: horkos probe <https://server/mcp>   (fingerprints a remote MCP server inside a Sandcovery sandbox)");
    process.exitCode = 1;
    return;
  }
  const key = process.env.SANDCOVERY_API_KEY;
  if (!key) {
    console.error("SANDCOVERY_API_KEY is not set.");
    console.error("Get one without an account: POST https://www.sandcovery.com/api/v1/accountless");
    console.error("That trial covers one 300s sandbox. Claim the organization from the returned claim_url for more.");
    process.exitCode = 1;
    return;
  }
  console.log(`Probing ${url} inside a Sandcovery sandbox (egress allowlisted to its host where supported)…`);
  const result = await probeRemoteMcpServer(url, key);
  console.log(result.output || "(no tools returned)");
  console.log(`Sandbox ${result.sandboxId} destroyed.`);
}

const HELP = `Horkos — the MCP gateway that holds changed tools for human review.

Usage:
  horkos init            Lock today's tools (trust on first use)
  horkos start           Run the gateway (stdio) + review UI on :7700
  horkos status          Servers, exposed tools, held changes
  horkos approve <id>    Approve a held change
  horkos reject <id>     Keep a change blocked and report it
  horkos config claude   Print the MCP client config snippet
  horkos probe <url>     Fingerprint a remote MCP server in a Sandcovery sandbox

Options:
  --config <path>        Config file (default ./horkos.config.json)
`;

try {
  switch (command) {
    case "init":
      await init();
      break;
    case "start":
      await start();
      break;
    case "status":
      await status();
      break;
    case "approve":
      await decide("approve");
      break;
    case "reject":
      await decide("reject");
      break;
    case "probe":
      await probe();
      break;
    case "config":
      configSnippet();
      break;
    default:
      console.log(HELP);
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
