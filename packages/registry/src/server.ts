import { serve } from "@hono/node-server";
import { RegistryDb } from "./db.js";
import { createRegistryApp } from "./app.js";

const port = Number(process.env.PORT ?? 8787);
const demoSeed = process.env.DEMO_SEED === "1";
const db = new RegistryDb(process.env.HORKOS_DB ?? "./horkos-registry.db");
if (demoSeed) db.seedDemo();

serve({ fetch: createRegistryApp(db, demoSeed).fetch, port }, (info) => {
  console.log(`Horkos registry on http://localhost:${info.port}${demoSeed ? " (demo seed on)" : ""}`);
});
