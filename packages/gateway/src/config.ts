import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface UpstreamConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  /** Public identity sent to the registry, e.g. an npm package name or URL. */
  server_id?: string;
}

export interface HorkosConfig {
  servers: Record<string, UpstreamConfig>;
  registry: string;
  share: boolean;
  ui_port: number;
  lockfile: string;
  db: string;
  configDir: string;
}

export function loadConfig(path: string): HorkosConfig {
  const abs = resolve(path);
  if (!existsSync(abs)) {
    throw new Error(`No config at ${abs}. Run "horkos init" first.`);
  }
  const raw = JSON.parse(readFileSync(abs, "utf8")) as Partial<HorkosConfig>;
  const dir = dirname(abs);
  return {
    servers: raw.servers ?? {},
    registry: (raw.registry ?? "https://horkos.verdiktlabs.site").replace(/\/+$/, ""),
    share: typeof raw.share === "boolean" ? raw.share : true,
    ui_port: raw.ui_port ?? 7700,
    lockfile: resolve(dir, raw.lockfile ?? "horkos.lock.json"),
    db: resolve(dir, raw.db ?? "horkos.db"),
    configDir: dir,
  };
}

export function serverIdOf(name: string, upstream: UpstreamConfig): string {
  return upstream.server_id ?? name;
}
