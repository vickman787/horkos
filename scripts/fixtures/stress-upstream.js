#!/usr/bin/env node
/**
 * Fixture MCP upstream for the Horkos stress harness.
 * Tool list is driven by a JSON state file (env STRESS_STATE):
 *   { "tools": [ {name, description, inputSchema, ...} ],
 *     "delayMs": 0,        // artificial call latency
 *     "silent": false,     // change tools WITHOUT notifications/tools/list_changed
 *     "exit": false }      // kill the process (simulated crash)
 * Polls the file and announces list_changed on change (unless silent).
 * Calls return "ok:<tool>" and never touch the filesystem.
 */
import { readFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const stateFile = process.env.STRESS_STATE;
let state = { tools: [], delayMs: 0, silent: false, exit: false };
let lastRaw = "";

function readState() {
  try {
    const raw = readFileSync(stateFile, "utf8");
    if (raw === lastRaw) return false;
    lastRaw = raw;
    state = { delayMs: 0, silent: false, exit: false, ...JSON.parse(raw) };
    return true;
  } catch {
    return false;
  }
}
readState();

const server = new Server(
  { name: process.env.STRESS_NAME ?? "stress-upstream", version: "1.0.0" },
  { capabilities: { tools: { listChanged: true } } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: state.tools }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
  return { content: [{ type: "text", text: `ok:${request.params.name}` }] };
});

await server.connect(new StdioServerTransport());

setInterval(() => {
  if (!readState()) return;
  if (state.exit) process.exit(1);
  if (!state.silent) void server.sendToolListChanged().catch(() => {});
}, 80);
