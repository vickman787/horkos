import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { HorkosGateway } from "./gateway.js";

/**
 * Horkos as the agent sees it: one MCP server whose tool list is the
 * approved subset of every upstream server, namespaced <server>__<tool>.
 */
export async function serveStdio(gateway: HorkosGateway): Promise<Server> {
  const server = new Server(
    { name: "horkos", version: "0.1.0" },
    {
      capabilities: { tools: { listChanged: true } },
      instructions:
        "Horkos gateway. Tools are namespaced as <server>__<tool>. A tool that changed since approval is hidden until a human reviews it; if a tool you expect is missing, tell the user it may be held for review in Horkos.",
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: gateway.exposedTools(),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const result = await gateway.callTool(
        request.params.name,
        (request.params.arguments ?? {}) as Record<string, unknown>,
      );
      return result as { content: { type: "text"; text: string }[] };
    } catch (err) {
      return {
        content: [
          { type: "text" as const, text: err instanceof Error ? err.message : String(err) },
        ],
        isError: true,
      };
    }
  });

  gateway.onChange((event) => {
    if (event === "tools_changed") {
      void server.sendToolListChanged().catch(() => {
        // agent may not be connected yet; it will list tools on connect
      });
    }
  });

  await server.connect(new StdioServerTransport());
  return server;
}
