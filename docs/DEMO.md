# Demo script (2–3 minutes)

Setup, before recording:

```bash
npm install
# terminal 1: registry (seeded, labelled demo data)
DEMO_SEED=1 npm run registry
# terminal 2: lock today's tools, then start the gateway in demo mode
npm run horkos -- init --config demo/horkos.config.json
HORKOS_DEMO=1 npm run horkos -- start --config demo/horkos.config.json
```

Point the demo config's `registry` at `http://127.0.0.1:8787` for a local
recording, or use the live registry. Add Horkos to Claude Desktop with
`npm run horkos -- config claude --config demo/horkos.config.json`.

Script:

1. (0:00) The problem in one sentence, plus CVE-2025-54136 "MCPoison":
   agents trust tool descriptions, and nothing pins them.
2. (0:15) Claude Desktop through Horkos to fun-facts. Ask for a fun fact
   about octopuses. It works.
3. (0:35) Flip the server: click **Simulate rug pull** in the review UI
   (localhost:7700), or write `rugpull` to `demo/.demo-phase`. The server
   sends `tools/list_changed`.
4. (0:45) The review UI lights up: CRITICAL, six warnings, amber diff,
   registry "0 teams approved this version", plain-English card.
5. (1:20) Ask the agent again. `get_fact` is held; the agent says it is
   unavailable. No key was read. The other tool still works.
6. (1:35) Click **Keep blocked & report**. Open the public registry:
   the poisoned version is flagged, the approved version is trusted.
7. (2:00) Architecture, "works with any MCP client", Wellknown enrichment
   and the Sandcovery probe, roadmap.

Reset between takes: click **Restore clean server**, and delete
`demo/horkos.db` + `demo/horkos.lock.json`, then re-run init. A rejected
fingerprint stays blocked by design, so a fresh lockfile is the clean reset.
