# Australian Investor Toolkit for Wealthfolio

A Wealthfolio add-on (TypeScript/React, `@wealthfolio/addon-sdk`) that turns the transactions in Wealthfolio into Australian tax records: CGT parcels and gains, franking credits, AMMA trust distribution components, and myTax label totals per financial year (1 Jul - 30 Jun), including the CGT changes from 1 July 2027.

Full design: [docs/design-spec.md](docs/design-spec.md). Legislation and sources: [docs/legislation.md](docs/legislation.md). Building and running: [docs/development.md](docs/development.md). Publishing a version: [docs/releasing.md](docs/releasing.md). The README is for users installing the add-on; keep developer detail in docs/. Read the relevant spec section before changing behaviour, and update the spec when a decision changes.

## Core rules

- **Wealthfolio core is the only source of transactions.** Never edit or delete activities. The only write to core is `ADJUSTMENT` activities (`RETURN_OF_CAPITAL`, `NOTIONAL_DISTRIBUTION`) created from an AMMA entry, only after the user confirms them in the add-on. They are saved as DRAFT for the user to approve in Wealthfolio, unless Settings → Adding to Wealthfolio is "straight in" (`coreActivityStatus: posted`).
- **Derived, not stored.** Parcels, gains and totals are recalculated from activities + annotations. Only user inputs are persisted, in `ctx.api.storage` (keys `au:v1:*`, sharded by FY. Storage has no key listing, so shards are found by probing `au:v1:ann:fy<Y>[:n]`; the index key is only a hint, because device sync can leave a stale one). Store writes run one at a time and apply changes to the value as stored now, never to a copy a screen was drawn with.
- **The tax engine (`src/engine/`) has no SDK imports.** Pure functions, unit tested. Only `src/sdk/` talks to the SDK.
- **Every tax rule cites its source** (ITAA 1997 section, EM paragraph or ATO guide) in a code comment and a test name.
- **Every figure carries a status**: confirmed, estimated or needs_review.
- **Saved details that depend on an activity carry its fingerprint.** If the fingerprint no longer matches, whatever reads those details is Needs review, for every kind of detail. Any activity field a calculation reads must be in the fingerprint (`src/engine/fingerprint.ts`). The add-on is unreleased, so the fingerprint is changed in place; once released, a change needs a versioned comparison so existing saved details aren't all flagged.
- **Matching is one-to-one.** A Wealthfolio activity matched to something the add-on saved (a payment to a statement, an adjustment to a statement) counts for one of them only.
- **Only `status === 'POSTED'` activities count.** Dates from the SDK arrive as ISO strings.
- **Parcels are matched per account**: the portfolio default (Settings: FIFO, LIFO, maximise gain, minimise gain or minimise CGT; FIFO until changed, each change applying from its date only), unless a sale has its own method or chosen parcels. Never pool across accounts.
- **Trust/ETF distributions belong to the FY their distribution period ends** (period ending 30 June 2026 = FY 2025/26), not the payment date. Without a period end the FY is estimated from the record date or payment date (design spec, "Financial year attribution").

## Data privacy

- Never commit real financial data. Spreadsheets, AMMA PDFs, payment advices, backups and personal notes live in `private/` (git-ignored).
- Test fixtures are synthetic or built from published worked examples (ATO guides, the Tax Reform No. 1 Explanatory Memorandum).

## UI conventions

The add-on ships no CSS: it uses the Tailwind classes Wealthfolio compiles from its own source. Use only classes the host already uses (check `apps/frontend/src` in the Wealthfolio checkout); arbitrary values like `grid-cols-[1fr_9rem]` silently do nothing. Use `@wealthfolio/ui` components and native elements.

Use a plain hyphen (-), never an en dash (–), in UI text, code and docs, including ranges such as 2025-26.

When a status (Confirmed, Estimated, Needs review) appears in a sentence of UI text, render it with `<StatusChip status="…" />` from `src/ui/bits.tsx`, never as plain words, so it reads as the same status shown on figures.

## Not tax advice

The add-on is a calculation aid. Keep the disclaimer (first-run dialog, report banner, export footer) intact, and never present an estimate as confirmed.

## Commands

pnpm (esbuild's build script is allowed in `pnpm-workspace.yaml`).

- Dev server: `pnpm dev:server` (Wealthfolio add-on developer mode; `pnpm dev` rebuilds on change)
- Local dev host (Windows): `pnpm dev:host` (`scripts/dev-host.ps1`; reuses the debug build from `pnpm tauri dev` in the Wealthfolio checkout)
- Tests: `pnpm test` (Vitest; `src/**/*.test.ts` and `*.test.tsx`; screens in jsdom). Tests are organised by feature: a test goes in the file for the area it covers, named for the behaviour, never in a file per review or PR. When a test fails or is awkward to write, fix the root cause in the code; never change the test's inputs or expectations just to make it pass. Change a test only when the behaviour it describes is meant to change, and say why
- Type check: `pnpm type-check`
- Package add-on zip: `pnpm bundle` → `dist/au-investor-toolkit-wealthfolio-<version>.zip` (versions in `package.json` and `manifest.json` must match)

`src/store/` has no SDK imports either: it takes a `KeyValueStore`, and `src/sdk/adapter.ts` passes `ctx.api.storage`.
