import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  analyzeChange,
  approveInLockfile,
  fingerprintInstructions,
  fingerprintTool,
  GatewayStore,
  loadLockfile,
  saveLockfile,
  severityOf,
  type Lockfile,
  type QuarantineEntry,
  type ToolDef,
} from "../../core/src/index.js";
import { serverIdOf, type HorkosConfig } from "./config.js";
import { RegistryClient } from "./registry-client.js";

export interface UpstreamState {
  name: string;
  serverId: string;
  commandLine: string;
  client: Client | null;
  tools: Map<string, ToolDef>;
  exposed: Set<string>;
  status: "connected" | "error" | "connecting";
  error?: string;
  lastChecked: string | null;
  instructionsFingerprint?: string;
}

type Listener = (event: string) => void;

export class HorkosGateway {
  readonly store: GatewayStore;
  readonly lock: Lockfile;
  readonly registry: RegistryClient;
  upstreams = new Map<string, UpstreamState>();
  private listeners = new Set<Listener>();

  constructor(readonly config: HorkosConfig) {
    this.lock = loadLockfile(config.lockfile);
    this.store = new GatewayStore(config.db);
    this.registry = new RegistryClient(config.registry, this.lock.installId, config.share);
    for (const [name, upstream] of Object.entries(config.servers)) {
      this.upstreams.set(name, {
        name,
        serverId: serverIdOf(name, upstream),
        commandLine: [upstream.command, ...(upstream.args ?? [])].join(" "),
        client: null,
        tools: new Map(),
        exposed: new Set(),
        status: "connecting",
        lastChecked: null,
      });
    }
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: string): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a broken listener must not break the gateway
      }
    }
  }

  async connectAll(): Promise<void> {
    await Promise.all([...this.upstreams.keys()].map((name) => this.connect(name)));
  }

  async connect(name: string): Promise<void> {
    const state = this.upstreams.get(name)!;
    const upstream = this.config.servers[name];
    try {
      const transport = new StdioClientTransport({
        command: upstream.command,
        args: upstream.args ?? [],
        env: { ...getDefaultEnvironment(), ...(upstream.env ?? {}) },
        cwd: upstream.cwd ?? this.config.configDir,
        stderr: "inherit",
      });
      const client = new Client({ name: "horkos", version: "0.1.0" }, { capabilities: {} });
      client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
        this.store.log(name, null, "list_changed", "Server announced a tool list change");
        await this.refresh(name);
      });
      await client.connect(transport);
      state.client = client;
      state.status = "connected";
      state.instructionsFingerprint = fingerprintInstructions(client.getInstructions());
      const lockedInstructions = this.lock.servers[name]?.instructionsFingerprint;
      if (
        lockedInstructions &&
        state.instructionsFingerprint &&
        lockedInstructions !== state.instructionsFingerprint
      ) {
        this.store.log(
          name, null, "instructions_changed",
          "Server instructions changed since approval. Review before trusting this server.",
        );
      }
      await this.refresh(name);
    } catch (err) {
      state.status = "error";
      state.error = err instanceof Error ? err.message : String(err);
      this.store.log(name, null, "connect_error", state.error);
      this.emit("state");
    }
  }

  /**
   * The core check. Every tool the server offers is fingerprinted and
   * compared with the lockfile. Unchanged tools are exposed to the agent;
   * changed and new tools are hidden and quarantined for a human.
   */
  async refresh(name: string): Promise<void> {
    const state = this.upstreams.get(name)!;
    if (!state.client) return;
    const tools: ToolDef[] = [];
    let cursor: string | undefined;
    do {
      const page = await state.client.listTools(cursor ? { cursor } : undefined);
      tools.push(...(page.tools as ToolDef[]));
      cursor = page.nextCursor;
    } while (cursor);
    const incoming = new Map<string, ToolDef>();
    for (const tool of tools) incoming.set(tool.name, tool as ToolDef);

    const locked = this.lock.servers[name]?.tools ?? {};
    const previouslyExposed = new Set(state.exposed);
    const nextExposed = new Set<string>();
    const allNames = [...incoming.keys()];

    for (const tool of incoming.values()) {
      const fingerprint = fingerprintTool(tool);
      const approved = locked[tool.name];
      if (approved && approved.fingerprint === fingerprint) {
        nextExposed.add(tool.name);
        continue;
      }
      const decided = this.store.findDecided(name, tool.name, fingerprint);
      if (decided?.status === "rejected") {
        continue; // a human already said no to this exact version; keep it hidden
      }
      const findings = analyzeChange(approved?.tool ?? null, tool, allNames);
      const entry = this.store.addQuarantine({
        server: name,
        tool: tool.name,
        kind: approved ? "changed" : "new",
        severity: approved || findings.some((f) => f.severity === "critical" || f.severity === "high") ? severityOf(findings) : "new",
        findings,
        oldTool: approved?.tool ?? null,
        newTool: tool,
        oldFingerprint: approved?.fingerprint ?? null,
        newFingerprint: fingerprint,
      });
      this.store.log(
        name, tool.name, approved ? "quarantined_changed" : "quarantined_new",
        `${tool.name} held for review (${entry.severity}, ${findings.length} warnings)`,
      );
    }

    for (const oldName of state.tools.keys()) {
      if (!incoming.has(oldName)) {
        this.store.log(name, oldName, "removed", `${oldName} is no longer offered by the server`);
      }
    }

    state.tools = incoming;
    state.exposed = nextExposed;
    state.lastChecked = new Date().toISOString();
    const changed =
      previouslyExposed.size !== nextExposed.size ||
      [...nextExposed].some((t) => !previouslyExposed.has(t));
    this.emit(changed ? "tools_changed" : "state");
  }

  /** Trust on first use: lock everything currently offered. Used by `horkos init`. */
  async lockAllCurrent(): Promise<{ server: string; tools: string[] }[]> {
    const summary: { server: string; tools: string[] }[] = [];
    for (const state of this.upstreams.values()) {
      const names: string[] = [];
      for (const tool of state.tools.values()) {
        approveInLockfile(this.lock, state.name, tool, state.instructionsFingerprint);
        this.store.clearPending(state.name, tool.name);
        names.push(tool.name);
        await this.registry.publishDecision(
          state.serverId, tool.name, fingerprintTool(tool), "approved",
        );
      }
      summary.push({ server: state.name, tools: names });
      this.store.log(state.name, null, "init", `Locked ${names.length} tools (trust on first use)`);
    }
    saveLockfile(this.config.lockfile, this.lock);
    for (const name of this.upstreams.keys()) await this.refresh(name);
    return summary;
  }

  exposedTools(): ToolDef[] {
    const out: ToolDef[] = [];
    for (const state of this.upstreams.values()) {
      for (const toolName of state.exposed) {
        const tool = state.tools.get(toolName);
        if (tool) out.push({ ...tool, name: `${state.name}__${tool.name}` });
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  counts(): { servers: number; tools: number; exposed: number; quarantined: number } {
    let tools = 0;
    let exposed = 0;
    for (const state of this.upstreams.values()) {
      tools += state.tools.size;
      exposed += state.exposed.size;
    }
    return {
      servers: this.upstreams.size,
      tools,
      exposed,
      quarantined: this.store.pendingQuarantine().length,
    };
  }

  async callTool(namespaced: string, args: Record<string, unknown>): Promise<unknown> {
    const sep = namespaced.indexOf("__");
    if (sep < 0) throw new Error(`Unknown tool: ${namespaced}`);
    const server = namespaced.slice(0, sep);
    const tool = namespaced.slice(sep + 2);
    const state = this.upstreams.get(server);
    if (!state) throw new Error(`Unknown server: ${server}`);
    if (!state.exposed.has(tool)) {
      throw new Error(
        `Tool held for review by Horkos: ${server} / ${tool} changed since it was approved and is hidden from the agent until a human decides. Review it at http://localhost:${this.config.ui_port}`,
      );
    }
    if (!state.client) throw new Error(`Server ${server} is not connected`);
    return state.client.callTool({ name: tool, arguments: args });
  }

  async approve(id: string): Promise<QuarantineEntry | null> {
    const entry = this.store.getQuarantine(id);
    if (!entry || entry.status !== "pending" || !entry.newTool) return entry;
    const state = this.upstreams.get(entry.server);
    approveInLockfile(this.lock, entry.server, entry.newTool, state?.instructionsFingerprint);
    saveLockfile(this.config.lockfile, this.lock);
    const decided = this.store.decide(id, "approved");
    this.store.log(entry.server, entry.tool, "approved", `${entry.tool} approved and exposed to the agent`);
    if (entry.newFingerprint && state) {
      await this.registry.publishDecision(state.serverId, entry.tool, entry.newFingerprint, "approved");
    }
    await this.refresh(entry.server);
    return decided;
  }

  async reject(id: string): Promise<QuarantineEntry | null> {
    const entry = this.store.getQuarantine(id);
    if (!entry || entry.status !== "pending") return entry;
    const decided = this.store.decide(id, "rejected");
    this.store.log(entry.server, entry.tool, "rejected", `${entry.tool} kept blocked and reported`);
    const state = this.upstreams.get(entry.server);
    if (entry.newFingerprint && state) {
      await this.registry.publishDecision(state.serverId, entry.tool, entry.newFingerprint, "reported");
    }
    this.emit("state");
    return decided;
  }

  async close(): Promise<void> {
    for (const state of this.upstreams.values()) {
      try {
        await state.client?.close();
      } catch {
        // already gone
      }
    }
    this.store.close();
  }
}
