# Development

Requires:

- **Node 22.12 or later** (Vitest needs `^22.12`, `^24` or `>=26`; `package.json` → `engines` says the same).
- **pnpm**, the version in `package.json` → `packageManager` (`corepack enable` picks it up).
- **For `pnpm dev:host` on Windows: PowerShell 7** (`pwsh`). The built-in Windows PowerShell 5.1 is a different program and won't run it. Install with `winget install Microsoft.PowerShell`.

```sh
pnpm install
pnpm test          # engine, storage and screen tests (Vitest; screens run in jsdom)
pnpm type-check
pnpm build         # dist/addon.js
pnpm dev:server    # hot-reload server for Wealthfolio's add-on developer mode
pnpm dev:host      # Windows: start the add-on server, Wealthfolio frontend and dev app (see below)
pnpm bundle        # clean, build and zip → dist/au-investor-toolkit-wealthfolio-<version>.zip
```

## Running it in Wealthfolio while you work

Add-on hot reload needs Wealthfolio built from source in dev mode, not the released app or a hosted server.

1. Clone Wealthfolio and run `pnpm tauri dev` in it once. This builds `target/debug/wealthfolio-app.exe` (slow the first time). When the app window opens, **close it and stop that session** (Ctrl+C). Left running, it holds port 1420 without add-on developer mode, and `pnpm dev:host` would reuse it, so the add-on wouldn't load.
2. In this repo, run `pnpm dev:host`. It starts, each in its own window and only if not already running:
   - the add-on dev server (`localhost:3001`)
   - the Wealthfolio frontend with add-on developer mode on (`localhost:1420`)
   - the debug Wealthfolio app

   It reuses the debug build, so Rust isn't recompiled. The Wealthfolio checkout path comes from `-WealthfolioDir`, else `WEALTHFOLIO_DIR`, else `D:/wealthfolio`.
3. Code changes rebuild automatically; press Ctrl+R in the app to reload. If AU Investor isn't in the sidebar at all, the frontend on port 1420 was started without add-on developer mode: close its window and run `pnpm dev:host` again. A change to `manifest.json` (permissions, name) needs the app restarted, because Wealthfolio reads it at start-up.

The dev app keeps its data in a separate profile (`com.teymz.wealthfolio.dev`), so your real data isn't touched. Keep that profile signed out of Wealthfolio Connect, or test data could sync to your real devices.

To try a packaged build instead, run `pnpm bundle` and install `dist/au-investor-toolkit-wealthfolio-<version>.zip` through **Settings → Add-ons → Install from file**.

## Layout

- `src/engine/`: the tax engine. Pure functions with no SDK imports.
- `src/store/`: saved details (`au:v1:*` keys, split by financial year). No SDK imports either; it takes a key-value store.
- `src/sdk/`: the only code that calls the Wealthfolio SDK.
- `src/ui/`: screens. `App.tsx` is the shell (toolbar, tabs, sheets); each tab has its own folder with its sheets and screen tests, and `shared/` holds what several tabs use.
- `docs/`: design spec, legislation notes, this guide and the release process.

Project rules (tax rule citations, statuses, privacy, UI conventions, how tests are organised) are in [CLAUDE.md](../CLAUDE.md).

## Formatting

`pnpm format` formats the code with [oxfmt](https://oxc.rs/docs/guide/usage/formatter), the formatter Wealthfolio uses, so code moves between the two repos without reflowing. `pnpm format:check` reports unformatted files without changing them. Settings are in `.oxfmtrc.json`: print width 100 and single quotes, with Tailwind classes sorted. Markdown is left alone, so the docs keep their own line breaks and tables. Line endings are LF everywhere (`.gitattributes`).

For format on save in VS Code, install the Oxc extension (`oxc.oxc-vscode`) and set it as the default formatter.

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and every push to `main`: `pnpm format:check`, `pnpm type-check`, `pnpm test` and `pnpm bundle`, in that order. Run the same four locally before opening a pull request. The release workflow runs them again before it publishes.

## Tests

Tests are organised by feature: a test goes in the file for the area it covers (`parcels.test.ts`, `income.test.ts`, `amit-weighting.test.ts`, `annotations.test.ts`, `parcels/ParcelsTab.test.tsx` …), named for the behaviour. Screen tests render the whole add-on with the helpers in `src/ui/shared/test-utils.tsx`; import it in every screen test file, as it also cleans up after each test. Test data is synthetic or from published ATO examples; never real financial data.
