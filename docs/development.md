# Development

Requires Node 20+ and pnpm (the version in `package.json` → `packageManager`).

```sh
pnpm install
pnpm test          # engine, storage and screen tests (Vitest; screens run in jsdom)
pnpm type-check
pnpm build         # dist/addon.js
pnpm dev:server    # hot-reload server for Wealthfolio's add-on developer mode
pnpm dev:host      # Windows: start the add-on server, Wealthfolio frontend and dev app (see below)
pnpm bundle        # clean, build and zip → dist/au-tax-tracker-wealthfolio-<version>.zip
```

## Running it in Wealthfolio while you work

Add-on hot reload needs Wealthfolio built from source in dev mode, not the released app or a hosted server.

1. Clone Wealthfolio and run `pnpm tauri dev` in it once. This builds `target/debug/wealthfolio-app.exe` (slow the first time).
2. In this repo, run `pnpm dev:host`. It starts, each in its own window and only if not already running:
   - the add-on dev server (`localhost:3001`)
   - the Wealthfolio frontend with add-on developer mode on (`localhost:1420`)
   - the debug Wealthfolio app

   It reuses the debug build, so Rust isn't recompiled. The Wealthfolio checkout path comes from `-WealthfolioDir`, else `WEALTHFOLIO_DIR`, else `D:/wealthfolio`.
3. Code changes rebuild automatically; press Ctrl+R in the app to reload. A change to `manifest.json` (permissions, name) needs the app restarted, because Wealthfolio reads it at start-up.

The dev app keeps its data in a separate profile (`com.teymz.wealthfolio.dev`), so your real data isn't touched. Keep that profile signed out of Wealthfolio Connect, or test data could sync to your real devices.

To try a packaged build instead, run `pnpm bundle` and install `dist/au-tax-tracker-wealthfolio-<version>.zip` through **Settings → Add-ons → Install from file**.

## Layout

- `src/engine/`: the tax engine. Pure functions with no SDK imports.
- `src/store/`: saved details (`au:v1:*` keys, split by financial year). No SDK imports either; it takes a key-value store.
- `src/sdk/`: the only code that calls the Wealthfolio SDK.
- `src/ui/`: screens.
- `docs/`: design spec, legislation notes, this guide and the release process.

Project rules (tax rule citations, statuses, privacy, UI conventions, how tests are organised) are in [CLAUDE.md](../CLAUDE.md).

## Tests

Tests are organised by feature: a test goes in the file for the area it covers (`parcels.test.ts`, `income.test.ts`, `amit-adjustments.test.ts`, `annotations.test.ts`, `App.test.tsx` …), named for the behaviour. Test data is synthetic or from published ATO examples; never real financial data.
