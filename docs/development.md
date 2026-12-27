# Development

Requires:

- **Node 22.12 or later** (Vitest needs `^22.12`, `^24` or `>=26`; `package.json` → `engines` says the same).
- **pnpm**, the version in `package.json` → `packageManager` (`corepack enable` picks it up).
- **For `pnpm dev:host` on Windows: PowerShell 7** (`pwsh`). The built-in Windows PowerShell 5.1 is a different program and won't run it. Install with `winget install Microsoft.PowerShell`.

```sh
pnpm install
pnpm test          # engine, storage and screen tests (Vitest; screens run in jsdom)
pnpm type-check
pnpm check:rules   # the project rules a script can check (see below)
pnpm build         # dist/addon.js
pnpm test:browser  # the built add-on in a real browser (run `pnpm build` first; see below)
pnpm test:coverage # the tests, recording which lines they reach → coverage/index.html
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

`.github/workflows/ci.yml` runs on every pull request and every push to `main`. `main` only accepts a pull request once its `checks` job passes, which needs all of these, run side by side:

| Job | Runs |
| --- | --- |
| Format, types and project rules | `pnpm format:check`, `pnpm check:rules`, `pnpm type-check` |
| Tests (UTC) and Tests (Australia/Sydney) | every test, once in each time zone, since a date can already be the next day in Sydney |
| Build and browser test | `pnpm bundle`, then `pnpm test:browser` on what it built |

Run the same locally before opening a pull request (`TZ=Australia/Sydney pnpm test` for the second time zone, on macOS or Linux). The release workflow checks formatting, types, tests and the build again before it publishes.

- **Project rules** (`scripts/check-rules.mjs`): the engine and store import nothing from Wealthfolio or the screens, screens import the engine through its index, files stay under 600 lines (except `parcels.ts`), and no en dashes. Rules that need judgement, such as citing the law behind a calculation, are for review.
- **Coverage:** the UTC job's summary page lists how much of each file the tests reach, the tax engine first. It is information only and never fails a build: a line that ran isn't always a line that was checked.

## Tests

Tests are organised by feature: a test goes in the file for the area it covers (`parcels.test.ts`, `income.test.ts`, `amit-weighting.test.ts`, `annotations.test.ts`, `parcels/ParcelsTab.test.tsx` …), named for the behaviour. Screen tests render the whole add-on with the helpers in `src/ui/shared/test-utils.tsx`; import it in every screen test file, as it also cleans up after each test. Test data is synthetic or from published ATO examples; never real financial data.

**Browser test** (`e2e/`, Playwright): `host.tsx` stands in for Wealthfolio, starting the packaged `dist/addon.js` with made-up transactions, and `addon.spec.ts` opens every screen. It fails on any error the page logs. Keep it to what jsdom can't show, such as the package starting and how browser controls behave; what a screen says belongs in its screen test. It doesn't replace trying the zip in Wealthfolio before a release: it has none of the host's own code, theme or saved data.

- The add-on ships no CSS, so the test page compiles only the classes in `e2e/host-classes.txt`: those Wealthfolio has. After using a new class, run `node scripts/host-classes.mjs` (it needs the Wealthfolio checkout beside this one). If the class isn't added to the list, Wealthfolio doesn't have it.

- First time: `pnpm exec playwright install chromium`. This is the full browser, which the trace viewer below needs; CI installs only the part the tests use.
- When the add-on uses more of the SDK, the test page says what it is missing; add it to `host.tsx`.
- When it fails in CI, the run has a `browser-test-traces` download: open one with `pnpm exec playwright show-trace <file>`.
