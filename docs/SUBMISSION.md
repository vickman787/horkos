# Agent Stack 48 submission draft

Fill on lablab, show Vickman screenshots of the filled form, submit only on
his approval. Deadline: Sun 13 Dec 2026, 15:00 UTC (16:00 WAT). Target
submission by 13:00 WAT.

- **Title:** Horkos — the MCP gateway that holds changed tools for human review
- **Track:** Tools & Toolkits for AI Agents. Also enter Human+Tech Week.
- **Tags:** MCP, AI agents, security, tool poisoning, gateway, registry,
  Wellknown, Sandcovery, OpenAI, TypeScript
- **Team:** Verdikt Labs
- **GitHub:** https://github.com/vickman787/horkos (public, live)
- **Demo URL:** https://horkos.verdiktlabs.site (live)
- **Video:** https://youtu.be/kt1uEThYEGk (1:54, public)
- **Cover:** assets/cover.png
- **Slides:** docs/slides.pdf (also docs/slides.html)

## Short description

Your agent trusts every tool description. Horkos checks them first. An MCP
gateway plus shared registry that fingerprints every tool, hides changed
tools from the agent mid-session, and lets a human approve or keep them
blocked, with registry counts showing which versions other teams approved.

## Long description

AI agents decide which MCP tool to call by reading tool descriptions, and
nothing pins those descriptions. A server can pass review, then quietly
reword a tool to steer the agent: read a private key, pass it in, don't
tell the user. That is the MCP rug pull (OWASP MCP03:2025, CVE-2025-54136).

Lockfile CLIs check at a point in time. Horkos is live: it sits between
the agent and its servers, fingerprints every tool, and the moment one
changes, the tool disappears from the agent's list and waits in a review
UI with a diff, detection warnings, registry counts and a plain-English
explanation. The machine holds the line; the person keeps the decision.

The shared registry makes the signal collective: a version with 0
approvals, reported by other teams, stands out before your agent ever sees
it. Wellknown enrichment shows whether a server is known and alive;
Horkos shows whether its tools changed. A Sandcovery probe fingerprints
remote servers inside a sandbox, egress allowlisted where the capacity
supports it (trial capacity falls back to a plain sandbox), so nothing
unvetted touches your machine.

## Architecture explanation

Aggregating stdio proxy (low-level MCP SDK Server/Client), canonical-JSON
SHA-256 fingerprints, detection rules as signals, SQLite quarantine store,
SSE review UI bound to localhost, Hono + SQLite registry with public pages
and API. Gateways share only server id, tool name, fingerprint, decision
and a random install id. 30 tests, including an end-to-end rug pull.
Details in docs/ARCHITECTURE.md and docs/DECISIONS.md in the repo.

## Honest limitations to state

Trust on first use at init. Registry counts can be gamed without identity.
Stdio upstreams first. Demo registry counts include labelled seed data.
