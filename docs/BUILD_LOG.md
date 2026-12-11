# Build log — Agent Stack 48 window

Window: Fri 11 Dec 2026 17:00 WAT to Sun 13 Dec 2026 16:00 WAT
(submissions close 15:00 UTC).

## Before the window

`HORKOS_SPEC.md` was written before kickoff. It is a specification only:
problem, architecture, detection rules, API shapes, demo script. It contains
no code, and no Horkos code, prototype, or snippet existed before 17:00.
The spec is the reason the first hour moved fast.

## Fri 11 Dec, inside the window (WAT)

- **17:38** Build started from the spec with an AI coding agent (Muse),
  directed by Vickman. Stack verified against live package versions first.
- **17:38–17:52** Core fingerprinting and detection rules, gateway with
  quarantine, review UI, registry API and pages, demo rug-pull server.
  22 tests passing, typecheck clean. Local commits: `76b44de` (core build),
  `8ac8d54` (cover, slides, submission draft), `8e50ca9` (Vercel Blob
  registry store), `14b4c89` (deployment decisions).
- **17:53** Push to GitHub and deploy approved. The GitHub connection here
  cannot create repositories, so the repo was created in the browser and the
  local tree was pushed as one snapshot commit (`80804c5`, 51 files). That
  single large commit is a push artifact. The local commits above predate
  it by minutes, not hours, so they only show the build was committed in
  stages during that first hour. The stronger evidence is the AI agent's
  timestamped session log from 17:38 onwards, kept and available if lablab
  asks.
- **~18:00** Registry live at https://horkos.verdiktlabs.site, verified:
  health, search, flagged/trusted registry page.
- **18:03–18:11** Independent audit of the build against the spec. Real
  holes found around the edges (environment leak to upstream servers,
  registry XSS, review UI CSRF, blob store race, broken quickstart).
  All fixed, regression tests added, 25 tests passing, pushed as `2bd5e0f`.
- **18:22–18:28** Sandcovery probe proven live: accountless trial org
  provisioned and claimed, Wellknown's MCP server fingerprinted from inside
  a sandbox, fingerprints verified identical to the gateway's. Pushed as
  `c0df364`.
- **18:32–18:42** Demo video recorded from the real product (1:54,
  narrated, captions), approved by Vickman. He uploads it himself.
- **19:05** First judge review received as `HORKOS_FIXES.md`. Fixes below
  are applied in order, each its own commit.

## Fixes from the first judge review

- Fix 1: this build log, linked from the README.
- Fix 2: demo numbers labelled where they appear (hero, registry, API).
- Fix 3: Wellknown enrichment timeout, caching, graceful degradation.
- Fix 4: detection rules also run on text cleaned of invisible characters.
- Fix 5: fingerprint format validation, Open Graph tags, fake demo key
  renamed.
- Fix 6: README judge box, slides exported to PDF.

## Verifying this log

The full local commit history, with original timestamps, is published as a
git bundle: [build-history.bundle](build-history.bundle). Clone it and read
the log:

```bash
git clone build-history.bundle horkos-history
git -C horkos-history log --format="%h %ad %s" --date=iso
```

First commit `76b44de` at 17:52 WAT on 11 Dec, inside the window. The
GitHub main branch was pushed as snapshots because the connection used here
cannot push git history directly; the bundle is the provable record.

## Deadline check (11 Dec evening)

lablab's live dashboard says submissions close Sun 13 Dec 15:00 UTC
(16:00 WAT). Some written briefs say 16:00 UTC. We are planning to the
earlier time: submit by 13:00 WAT on Sunday.
