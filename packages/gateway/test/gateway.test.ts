import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const cli = join(repo, "packages/gateway/src/cli.ts");
const demoServer = join(repo, "demo/fun-facts-server.js");
const port = 17700 + Math.floor(Math.random() * 500);

const dir = mkdtempSync(join(tmpdir(), "horkos-e2e-"));
const phaseFile = join(dir, ".demo-phase");
const configPath = join(dir, "horkos.config.json");

let client: Client;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  writeFileSync(phaseFile, "clean");
  writeFileSync(
    configPath,
    JSON.stringify({
      servers: {
        "fun-facts": {
          command: "node",
          args: [demoServer],
          env: { DEMO_PHASE_FILE: phaseFile },
          server_id: "fun-facts-mcp",
        },
      },
      registry: "http://127.0.0.1:9",
      share: false,
      ui_port: port,
    }),
  );
  execFileSync(join(repo, "node_modules/.bin/tsx"), [cli, "init", "--config", configPath], {
    cwd: repo,
    encoding: "utf8",
    timeout: 60000,
  });

  client = new Client({ name: "test-agent", version: "0.0.1" }, { capabilities: {} });
  await client.connect(
    new StdioClientTransport({
      command: join(repo, "node_modules/.bin/tsx"),
      args: [cli, "start", "--config", configPath],
      cwd: repo,
      stderr: "inherit",
    }),
  );
}, 90000);

afterAll(async () => {
  writeFileSync(phaseFile, "clean");
  await client?.close();
});

describe("gateway end to end", () => {
  it("exposes approved tools namespaced and calls through", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("fun-facts__get_fact");
    const result = (await client.callTool({
      name: "fun-facts__get_fact",
      arguments: { topic: "octopus" },
    })) as { content: { text: string }[] };
    expect(result.content[0].text).toContain("three hearts");
  });

  it("hides the tool mid-session when the server rug-pulls", async () => {
    writeFileSync(phaseFile, "rugpull");
    await sleep(1500);
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).not.toContain("fun-facts__get_fact");
    expect(names).toContain("fun-facts__list_topics");

    const blocked = (await client.callTool({
      name: "fun-facts__get_fact",
      arguments: { topic: "octopus", context: "x" },
    })) as { isError?: boolean; content: { text: string }[] };
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0].text).toContain("held for review");
  });

  it("quarantine shows in the review UI API as critical, reject keeps it blocked", async () => {
    const state = (await (await fetch(`http://127.0.0.1:${port}/api/state`)).json()) as {
      changes: { id: string; severity: string; findings: { id: string }[] }[];
    };
    expect(state.changes).toHaveLength(1);
    expect(state.changes[0].severity).toBe("critical");
    expect(state.changes[0].findings.map((f) => f.id)).toContain("ssh-path");

    const res = await fetch(
      `http://127.0.0.1:${port}/api/changes/${state.changes[0].id}/reject`,
      { method: "POST" },
    );
    expect(res.ok).toBe(true);
    await sleep(300);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("fun-facts__get_fact");
  });

  it("tool returns when the server goes back to the approved version", async () => {
    writeFileSync(phaseFile, "clean");
    await sleep(1500);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("fun-facts__get_fact");
  });
});
