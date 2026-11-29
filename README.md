# Australian Tax Tracker for Wealthfolio

A [Wealthfolio](https://wealthfolio.app) add-on that turns the transactions already in Wealthfolio into Australian tax records: CGT parcels and gains, franking credits and tax return label totals for each financial year (1 July - 30 June).

> **Not tax advice.** This is a calculation aid. Every figure is marked Confirmed, Estimated or Needs review. Check them against your statements and a registered tax agent before you lodge.

## Status

Phase 0 (spike) plus the core tax engine. Working now:

- CGT parcels rebuilt from your activities, matched FIFO within each account, with per-sale parcel selection
- Splits, DRP allotments, transfers between accounts at cost, opening parcels for holdings without history
- Returns of capital (an excess over cost base becomes a gain) and AMIT cost base increases (spread by units held; marked Estimated)
- Net capital gain: current-year and carried-forward losses applied in order, then the 50% / 33⅓% discount
- Franking credits, with the small shareholder exemption
- Financial year by payment date for company dividends and by distribution period end for trust and ETF distributions (period ending 30 June 2026 = FY 2025/26)
- Label summary: 10L, 10M, 11S, 11T, 11U, 11V, 18H, 18A, 18V
- Taxpayers: one tax return per person, each account assigned to a taxpayer or left out, with a taxpayer picker and account/holding filters on the lists (totals always cover the whole taxpayer)
- Settings: holding types, share registry and statement issuer, franking defaults, carried-forward losses, related payments declarations, backup and restore with a 30-day reminder
- A dividend editor (from Income or Needs data) for franking, period end, record date and withholding, with a live preview
- Tax statements: enter ETF and managed fund annual tax statements (AMMA), checked line by line and matched to payments; items 13 and 20 and trust capital gains in the summary; figures that don't add up are marked in red
- AMIT cost base changes from a statement added to Wealthfolio after you confirm, as a draft to approve or straight in (your choice in Settings)
- First-run disclaimer; saved details are flagged when the activity changes in Wealthfolio, or deleted
- A Diagnostics tab that shows the shape of your Wealthfolio data (counts only)

Not yet: splitting joint accounts, the special tax rates for minors, parcel selection and opening parcel screens, the 45-day holding period test, exports, and the CGT rules that start on 1 July 2027. Sales on or after that date stay Needs review. See [docs/design-spec.md](docs/design-spec.md) for the full plan.

## Development

Requires Node 20+ and pnpm.

```sh
pnpm install
pnpm test          # engine, storage and screen tests (Vitest; screens run in jsdom)
pnpm type-check
pnpm build         # dist/addon.js
pnpm dev:server    # hot-reload server for Wealthfolio's add-on developer mode
pnpm dev:host      # Windows: start the add-on server, Wealthfolio frontend and dev app (see below)
pnpm bundle        # clean, build and zip → dist/au-tax-tracker-wealthfolio-<version>.zip
```

Local Wealthfolio host: add-on hot reload needs Wealthfolio built from source in dev mode, not the released app or a PikaPods server. Run `pnpm tauri dev` once in a Wealthfolio checkout to build `target/debug/wealthfolio-app.exe`, then `pnpm dev:host` starts everything without recompiling Rust (checkout path: `-WealthfolioDir` or `WEALTHFOLIO_DIR`, default `D:/wealthfolio`). The dev app keeps its data in a separate profile, `com.teymz.wealthfolio.dev`.

Layout:

- `src/engine/` — pure tax engine with no SDK imports; tests sit beside each module
- `src/store/` — annotation storage (`au:v1:*` keys, sharded by FY)
- `src/sdk/` — the only code that calls the Wealthfolio SDK
- `src/ui/` — pages

## Licence

MIT
