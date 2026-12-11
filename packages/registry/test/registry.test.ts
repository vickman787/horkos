import { describe, expect, it } from "vitest";
import { RegistryDb } from "../src/db.js";
import { createRegistryApp } from "../src/app.js";

const FP_A = `sha256:${"a".repeat(64)}`;
const FP_B = `sha256:${"b".repeat(64)}`;

function setup() {
  const db = new RegistryDb(":memory:");
  return { db, app: createRegistryApp(db, true) };
}

async function post(app: ReturnType<typeof createRegistryApp>, body: unknown) {
  return app.request("/v1/decisions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("registry API", () => {
  it("records one vote per install and reports status", async () => {
    const { app } = setup();
    for (let i = 0; i < 10; i++) {
      const res = await post(app, {
        server_id: "fun-facts-mcp", tool_name: "get_fact", fingerprint: FP_A,
        install_id: `install-${i}`, decision: "approved",
      });
      expect(res.status).toBe(200);
    }
    // Same install voting again does not double-count.
    await post(app, {
      server_id: "fun-facts-mcp", tool_name: "get_fact", fingerprint: FP_A,
      install_id: "install-0", decision: "approved",
    });
    const data = (await (await app.request(`/v1/fingerprints/${FP_A}`)).json()) as {
      approvals: number; status: string;
    };
    expect(data.approvals).toBe(10);
    expect(data.status).toBe("trusted");
  });

  it("flags a version reported more than approved", async () => {
    const { app } = setup();
    for (let i = 0; i < 3; i++) {
      await post(app, {
        server_id: "fun-facts-mcp", tool_name: "get_fact", fingerprint: FP_B,
        install_id: `reporter-${i}`, decision: "reported",
      });
    }
    const data = (await (await app.request(`/v1/fingerprints/${FP_B}`)).json()) as {
      approvals: number; reports: number; status: string;
    };
    expect(data).toMatchObject({ approvals: 0, reports: 3, status: "flagged" });
  });

  it("unknown fingerprint is unverified with zero approvals", async () => {
    const { app } = setup();
    const data = (await (await app.request(`/v1/fingerprints/${FP_A}`)).json()) as {
      approvals: number; status: string;
    };
    expect(data).toMatchObject({ approvals: 0, status: "unverified" });
  });

  it("rejects malformed decisions", async () => {
    const { app } = setup();
    const res = await post(app, { server_id: "x", decision: "approved" });
    expect(res.status).toBe(400);
  });

  it("search and server endpoints return versions", async () => {
    const { db, app } = setup();
    db.seedDemo();
    const search = (await (await app.request("/v1/search?q=fun-facts")).json()) as {
      results: { server_id: string }[];
    };
    expect(search.results[0].server_id).toBe("fun-facts-mcp");
    const server = (await (await app.request("/v1/servers/fun-facts-mcp")).json()) as {
      versions: { status: string; approvals: number }[];
    };
    expect(server.versions.some((v) => v.status === "flagged")).toBe(true);
    expect(server.versions.some((v) => v.approvals === 143)).toBe(true);
  });

  it("landing and registry pages render", async () => {
    const { db, app } = setup();
    db.seedDemo();
    const landing = await (await app.request("/")).text();
    expect(landing).toContain("Your agent trusts every tool description");
    const registry = await (await app.request("/registry?q=fun-facts-mcp")).text();
    expect(registry).toContain("fun-facts-mcp");
    expect(registry).toContain("Flagged");
  });
});

describe("audit regressions", () => {
  it("registry page does not reflect script-breaking queries", async () => {
    const { app } = setup();
    const html = await (await app.request("/registry?q=%3C/script%3E%3Cscript%3Ealert(1)%3C/script%3E")).text();
    expect(html).not.toContain("</script><script>alert(1)");
  });
});

describe("demo data labelling", () => {
  it("marks seed rows in API and pages", async () => {
    const { app, db } = setup();
    db.seedDemo();
    const search = await (await app.request("/v1/search?q=fun-facts")).json();
    expect(search.results[0].demo).toBe(true);
    const server = await (await app.request("/v1/servers/fun-facts-mcp")).json();
    expect(server.versions.every((v: { demo: boolean }) => v.demo)).toBe(true);
    const landing = await (await app.request("/")).text();
    expect(landing).toContain("labelled demo data");
    const registry = await (await app.request("/registry?q=fun-facts-mcp")).text();
    expect(registry).toContain("Demo data");
  });
});

describe("fingerprint format validation", () => {
  it("rejects malformed fingerprints with 400", async () => {
    const { app } = setup();
    expect((await app.request("/v1/fingerprints/sha256:0000")).status).toBe(400);
    expect((await app.request("/v1/fingerprints/not-a-fingerprint")).status).toBe(400);
    const ok = await app.request(`/v1/fingerprints/sha256:${"0".repeat(64)}`);
    expect(ok.status).toBe(200);
  });
});
