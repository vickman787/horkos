import { Hono } from "hono";
import { createRegistryApp } from "../packages/registry/src/app.js";
import { BlobRegistryDb } from "../packages/registry/src/blob-db.js";

const db = new BlobRegistryDb();
const app = new Hono();

// Load the durable decision log before serving (cold start).
app.use("*", async (_c, next) => {
  await db.load();
  await next();
});
app.route("/", createRegistryApp(db, process.env.DEMO_SEED === "1"));

export const GET = app.fetch;
export const POST = app.fetch;
export const PUT = app.fetch;
export const DELETE = app.fetch;
export const PATCH = app.fetch;
export const OPTIONS = app.fetch;
