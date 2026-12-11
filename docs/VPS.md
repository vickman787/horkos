# Deploying the registry

The registry is one Node process with a SQLite file. Any small VPS works.

1. DNS: add an A record `horkos` pointing at the VPS IP
   (`horkos.verdiktlabs.site`).
2. On the VPS: Node ≥ 22.5, clone the repo, `npm install`.
3. Run it under systemd:

```ini
[Unit]
Description=Horkos registry
After=network.target

[Service]
WorkingDirectory=/opt/horkos
Environment=PORT=8787
Environment=HORKOS_DB=/opt/horkos/horkos-registry.db
Environment=DEMO_SEED=1
ExecStart=/usr/bin/npx tsx packages/registry/src/server.ts
Restart=on-failure
User=horkos

[Install]
WantedBy=multi-user.target
```

`DEMO_SEED=1` adds clearly labelled demo counts so the public page is not
empty at launch. Turn it off once real gateways report in.

4. Caddy for HTTPS:

```
horkos.verdiktlabs.site {
    reverse_proxy 127.0.0.1:8787
}
```

Optional environment: `OPENAI_API_KEY` is only used by the local gateway's
plain-English card, not the registry. `WELLKNOWN_API_KEY` raises Wellknown
rate limits for registry enrichment.
