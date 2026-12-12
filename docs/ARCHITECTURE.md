# Architecture

```
  Agent (Claude Desktop / Claude Code / any MCP client)
        │  MCP (stdio)
        ▼
┌───────────────────────────────┐        HTTPS        ┌──────────────────────────┐
│ horkos gateway (Node, local) │ ──────────────────▶ │ horkos registry          │
│ - MCP server to the agent     │  fingerprints +     │ Hono + SQLite            │
│ - MCP client to each server   │  decisions only     │ public API + public pages│
│ - fingerprint / diff / rules  │ ◀────────────────── │ horkos.verdiktlabs.site  │
│ - quarantine store (SQLite)   │   approval counts   └──────────────────────────┘
│ - review UI at :7700          │            ▲ Wellknown index enrichment
└──────────┬────────────────────┘            │ (known? alive?)
           │ MCP (stdio)
           ▼
   Real MCP servers (fun-facts demo, filesystem, github, …)

   horkos probe <url> ──▶ Sandcovery sandbox ──▶ remote MCP server
                          (egress allowlisted where supported, plain-sandbox fallback on trial
                          capacity, 180s TTL, destroyed after)
```

## Quarantine semantics

On every upstream `tools/list` (startup, reconnect, and after
`notifications/tools/list_changed`) each tool is canonicalized and
fingerprinted (SHA-256 over name, title, description, input/output schema,
annotations; sorted keys; Unicode deliberately not normalized) and compared
with the local lockfile.

- Unchanged: exposed to the agent as `<server>__<tool>`.
- Changed or new: hidden from the agent entirely, quarantined with a diff,
  detection findings, registry counts and a plain-English explanation. The
  old description is not served either, because the server's behaviour may
  have changed too.
- Removed: recorded in Activity.
- A call to a hidden tool returns an MCP error: "Tool held for review by
  Horkos".
- When the exposed set changes, the gateway sends
  `notifications/tools/list_changed` to the agent.
- Approve writes the new fingerprint to the lockfile, exposes the tool and
  publishes the decision. Reject keeps it hidden (that exact fingerprint
  stays blocked) and publishes "reported".
- `horkos init` locks today's tools: trust on first use, stated plainly.

## Registry status rule

`flagged` if reports ≥ 3 and reports > approvals. `trusted` if approvals
≥ 10 and no reports. `superseded` if a newer trusted version of the same
tool exists. Otherwise `unverified`. One vote per install per fingerprint.

## Packages

- `packages/core` — fingerprinting, diff, detection rules, lockfile and
  quarantine store. Pure, unit-tested.
- `packages/gateway` — aggregating stdio proxy, quarantine logic, CLI,
  review UI server (SSE), registry client, Sandcovery probe.
- `packages/ui` — review UI static files (design tokens from the spec).
- `packages/registry` — Hono API, landing and registry pages, Wellknown
  enrichment, agent card, demo seed.
- `demo` — fun-facts MCP server that rug-pulls on a phase flip, fake home.
