# Australian Investor Toolkit for Wealthfolio

A Wealthfolio add-on (TypeScript/React, `@wealthfolio/addon-sdk`) that turns the transactions in Wealthfolio into Australian tax records: CGT parcels and gains, franking credits, AMMA trust distribution components, and myTax label totals per financial year (1 Jul - 30 Jun), including the CGT changes from 1 July 2027.

Full design: [docs/design-spec.md](docs/design-spec.md), an index of the files in `docs/design/` (one per area; code comments cite a section by its heading). Legislation and sources: [docs/legislation.md](docs/legislation.md). Building and running: [docs/development.md](docs/development.md). Publishing a version: [docs/releasing.md](docs/releasing.md). The README is for users installing the add-on; keep developer detail in docs/. Read the relevant spec section before changing behaviour, and update the spec when a decision changes.

## Core rules

- **Wealthfolio core is the only source of transactions.** Never edit or delete activities. The only write to core is `ADJUSTMENT` activities (`RETURN_OF_CAPITAL`, `NOTIONAL_DISTRIBUTION`) created from an AMMA entry, only after the user confirms them in the add-on. They are saved as DRAFT for the user to approve in Wealthfolio, unless Settings → Adding to Wealthfolio is "straight in" (`coreActivityStatus: posted`).
- **Derived, not stored.** Parcels, gains and totals are recalculated from activities + annotations. Only user inputs are persisted, in `ctx.api.storage` (keys `au:v1:*`, sharded by FY. Storage has no key listing, so shards are found by probing `au:v1:ann:fy<Y>[:n]`; the index key is only a hint, because device sync can leave a stale one). Store writes run one at a time and apply changes to the value as stored now, never to a copy a screen was drawn with.
- **The tax engine (`src/engine/`) has no SDK imports.** Pure functions, unit tested. Only `src/sdk/` talks to the SDK.
- **Every tax rule cites its source** (ITAA 1997 section, EM paragraph or ATO guide) in a code comment and a test name.
- **Every figure carries a status**: confirmed, estimated or needs_review. A needs_review figure also carries its reasons, and on screen Needs review opens them (design spec, "Why a figure needs review").
- **Saved details that depend on an activity carry its fingerprint.** If the fingerprint no longer matches, whatever reads those details is Needs review, for every kind of detail. Any activity field a calculation reads must be in the fingerprint (`src/engine/fingerprint.ts`). Versions have been published (since 0.1.0), so never change the fingerprint's fields in place: users' saved details would all turn Needs review. A change needs a versioned comparison: keep the current fingerprint as version 1 (saved fingerprints have no prefix), give new fingerprints a version prefix, compare a saved fingerprint using the version it was made with, and save the new version when the details are next saved.
- **Matching is one-to-one.** A Wealthfolio activity matched to something the add-on saved (a payment to a statement, an adjustment to a statement) counts for one of them only.
- **Only `status === 'POSTED'` activities count.** Dates from the SDK arrive as ISO strings.
- **Parcels are matched per account**: the portfolio default (Settings: FIFO, LIFO, maximise gain, minimise gain or minimise CGT; FIFO until changed, each change applying from its date only), or the holding's own method if it has one, unless a sale has its own method or chosen parcels. Never pool across accounts.
- **Trust/ETF distributions belong to the FY their distribution period ends** (period ending 30 June 2026 = FY 2025/26), not the payment date. Without a period end the FY is estimated from the record date or payment date (design spec, "Financial year attribution").
- **Design for every order of use.** Before building a feature, go through the matrix in the design spec, "Order of use" (new or existing Wealthfolio data, new or existing add-on, data or settings that change later, an update, a restore), say what happens before, during and after in each situation that applies, and test each one.

## Data privacy

- Never commit real financial data. Spreadsheets, AMMA PDFs, payment advices, backups and personal notes live in `private/` (git-ignored).
- Test fixtures are synthetic or built from published worked examples (ATO guides, the Tax Reform No. 1 Explanatory Memorandum).

## File size and layout

Keep every file, tests included, under 600 lines; aim for under 400. When a change would take a file past 600, split it by feature in the same change rather than leaving it for a later refactor. The only exception is `src/engine/parcels.ts`, because `buildParcels` is one pass that doesn't split cleanly; move its helpers out instead.

- Engine: one module per concept (`ex-dates.ts`, `transfers.ts`, `labels.ts`, `year-issues.ts` …), exported through `src/engine/index.ts`. UI code imports from the engine index, not from module paths. The exception is test code (test files and `src/ui/shared/test-utils.tsx`) importing `src/engine/test-helpers.ts`, which stays out of the index so test fixtures never become part of the engine's API.
- UI: `src/ui/App.tsx` is only the shell (toolbar, tabs, sheets). Each tab has a folder (`src/ui/<tab>/`) holding its tab, its sheets and their screen tests. Code used by more than one tab goes in `src/ui/shared/`. Settings has one file per card.
- Tests sit beside the code they cover, split by feature like the code. Every screen test file imports `src/ui/shared/test-utils.tsx`, which also cleans up after each test.
- A split only moves code: keep names and behaviour unchanged, and make any behaviour change in a separate step.

## UI conventions

The add-on ships no CSS: it uses the Tailwind classes Wealthfolio compiles from its own source. Use only classes the host already uses (check `apps/frontend/src` in the Wealthfolio checkout); arbitrary values like `grid-cols-[1fr_9rem]` silently do nothing. Use `@wealthfolio/ui` components and native elements.

Build forms and side sheets from the shared parts: `Field`, `FieldRow` and `OptionSelect` (`src/ui/shared/forms.tsx`), `DateField`, and `src/ui/shared/SheetLayout.tsx`. Never a browser `<select>`, a field with its own height, corners or colours, more than two fields in a row, side padding inside a sheet, or a label long enough to wrap (put the question in the help). See the design spec, "Forms and sheets".

Use a plain hyphen (-), never an en dash (–), in UI text, code and docs, including ranges such as 2025-26.

When a status (Confirmed, Estimated, Needs review) appears in a sentence of UI text, render it with `<StatusChip status="…" />` from `src/ui/shared/bits.tsx`, never as plain words, so it reads as the same status shown on figures.

## Not tax advice

The add-on is a calculation aid. Keep the disclaimer (first-run dialog, report banner, export footer) intact, and never present an estimate as confirmed.

## Commands

pnpm (esbuild's build script is allowed in `pnpm-workspace.yaml`).

- Dev server: `pnpm dev:server` (Wealthfolio add-on developer mode; `pnpm dev` rebuilds on change)
- Local dev host (Windows): `pnpm dev:host` (`scripts/dev-host.ps1`; reuses the debug build from `pnpm tauri dev` in the Wealthfolio checkout)
- Tests: `pnpm test` (Vitest; `src/**/*.test.ts` and `*.test.tsx`; screens in jsdom). Tests are organised by feature: a test goes in the file for the area it covers, named for the behaviour, never in a file per review or PR. Every code review finding that is fixed, and every edge case found, gets a test in the same change, including each place that reads what the fix changed (design spec, "Testing"). When a test fails or is awkward to write, fix the root cause in the code; never change the test's inputs or expectations just to make it pass. Change a test only when the behaviour it describes is meant to change, and say why
- Type check: `pnpm type-check`
- Project rules: `pnpm check:rules` (`scripts/check-rules.mjs`: imports between layers, shared form parts, file size, en dashes)
- Browser test: `pnpm build && pnpm test:browser` (Playwright, `e2e/`): the packaged add-on in a real browser. Only for what jsdom can't show; what a screen says goes in its screen test
- Format: `pnpm format` (oxfmt, the formatter Wealthfolio uses; settings in `.oxfmtrc.json`, print width 100). Run it before handing over changes: CI (`.github/workflows/ci.yml`) runs `pnpm format:check`, project rules, type check, tests (in UTC and Sydney time), bundle and a browser test on every pull request, and `main` needs them to pass. Markdown is not formatted, so docs keep their own line breaks and tables
- Package add-on zip: `pnpm bundle` → `dist/au-investor-toolkit-wealthfolio-<version>.zip` (versions in `package.json` and `manifest.json` must match)

`src/store/` has no SDK imports either: it takes a `KeyValueStore`, and `src/sdk/adapter.ts` passes `ctx.api.storage`.
