# Australian Investor Toolkit for Wealthfolio — Design Spec

_Last updated 20 December 2026 · Status: Phase 1 complete and checked against a real year, released as 1.0.0 (see Phasing)_

## Overview

Australian Investor Toolkit is a Wealthfolio add-on for Australian investors. Built so far, it turns the transactions already in Wealthfolio into Australian tax records: CGT parcels and gains, franking credits, trust distribution components, and figures by tax return label for each financial year (1 Jul - 30 Jun).

Planned beyond tax (not built; each to be specified here before it is built):

- franking yield;
- more reports (the order parcels were sold in, a CGT report);
- CGT analysis and what-if scenarios (building on "Parcel management", which is built, with the parcel holdings view);
- calculators;
- super tracking.

The name changed from Australian Tax Tracker to reflect that scope (December 2026, after 0.1.0, the only release under the old name).

**Principles**

- **Wealthfolio core is the only source of transactions.** The add-on reads activities and keeps its own tax annotations alongside. It never edits or deletes activities; the only thing it writes to core is adjustment activities from an AMMA entry, after the user confirms them: as drafts the user approves, or posted immediately if they choose that in Settings.
- **Derived, not stored.** Parcels, gains and income totals are recalculated from activities plus annotations every time. Only user inputs are persisted.
- **Every figure shows where it came from.** Each number is Confirmed (from a statement), Estimated (from a default) or Needs review.
- **A guide, not advice.** Results are estimates to check with source statements and a registered tax agent.

**In scope (v1):** individual taxpayers and industry super funds' member-direct investment options, ASX shares and ETFs, dividends with franking, AMIT trust distributions, CGT with the 50% discount, capital losses, splits, DRP, transfers between accounts, AUD base currency, and the 1 July 2027 CGT changes (two rule sets, 30 June 2027 values).

**Later:** SMSFs, company rates, joint ownership, foreign income in AUD, demergers and rollovers, tax-loss planning.

**Non-goals:** lodging with the ATO, financial advice, replacing a tax agent, being a second ledger.

## Functional requirements

For each taxpayer and financial year, the add-on must give an accountant figures they can lodge from, each traceable to a transaction or a source document.

| # | Requirement | Why it matters for the return | Covered by |
| --- | --- | --- | --- |
| 1 | Every parcel's acquisition: contract (trade) date, units, price, brokerage and other incidental costs | Cost base and the 12-month test use the contract date, not settlement | CGT parcels |
| 2 | Cost base **and reduced cost base** per parcel, with every dated adjustment (AMIT shortfall and excess, tax-deferred amounts, returns of capital) | Gains use the cost base; losses use the reduced cost base | Tax engine; AMIT apportionment |
| 3 | A CGT schedule line per disposal: dates, units, proceeds net of costs, cost base or reduced cost base, method (discount, indexation, other), gain or loss | Supports 18H and 18A and any CGT schedule | Reports |
| 4 | Capital losses applied in statutory order, and the carried-forward balance | 18V; loss order changes how much discount applies | Gain calculation |
| 5 | Each dividend's franked and unfranked amounts, franking credit and TFN amount withheld | 11S, 11T, 11U, 11V | Dividend annotations |
| 6 | The 45-day holding period result for each franked dividend, with the small shareholder exemption | Franking credits can be denied | 45-day rule |
| 7 | Every AMMA statement component, attributed to the year of entitlement (record date), with fund-specific conventions handled (discounted gains reported grossed up; 20E including NZ franking credits) | Items 13, 18 and 20; cost base adjustments | Distribution annotations; FY attribution |
| 8 | Each AMMA statement reconciled to the cash actually received | Catches transcription errors before lodgement | AMMA cash reconciliation |
| 9 | Foreign income, foreign income tax offsets and NZ franking credits | 20E, 20M, 20O, 20F | Distribution annotations |
| 10 | Corporate actions: splits, consolidations, DRP allotments, returns of capital, CGT event G3 liquidator declarations, class rulings | They change units or cost base, or create CGT events | CGT parcels; source notes |
| 11 | Investment-related deductions identified (interest on investment borrowings, other dividend deductions) | D7, D8 | Label summary |
| 12 | A source document and a status (confirmed, estimated, needs review) for every figure | Audit trail and accountant review | Annotation data model |
| 13 | Separate figures per taxpayer, with ownership shares for joint holdings | Each person lodges their own return | Settings |
| 14 | From 30 June 2027: each parcel's 30 June 2027 market value, each gain split into deferred and post-2027 parts, and the CPI factors used | The new rules produce two gains per asset | CGT changes from 1 July 2027 |
| 15 | Year exports: label summary, CGT schedule, income schedule, cost base register | Hand-off to the accountant | Reports and exports |

**Rules adopted**

- **FY by distribution period for trust distributions.** A distribution belongs to the financial year in which its distribution period ends: a June-quarter ETF distribution (period ending 30 June 2026) belongs to FY 2025/26 even though its record date and payment fall in July.
- **AMIT adjustments are spread across parcels weighted by the record dates each parcel was held for.** Record dates are required whenever units changed during the year; when they didn't, units held at 30 June give the same split, so none are needed.
- **The AMMA reconciliation** subtracts 20F when the fund's 20E already includes the NZ franking credit, and halves a discounted gain the fund reports grossed up.
- **AMIT excess and shortfall are held separately**, never netted.
- **Every figure cites its source document** (payment advice, AMMA statement, class ruling, liquidator's declaration).

## Wealthfolio data model findings

- **What core has:** dividends, withholding tax, return of capital, AMIT-style cost base increases, splits and transfers, modelled well enough to be the source of truth.
- **What it lacks:** **nothing for franking, AMMA components or AU CGT rules**, and its tax lots are not exposed to add-ons.
- **Checked against** the Wealthfolio source at commit 348ab5d (20 Nov 2026). Paths are in the [Wealthfolio repo](https://github.com/wealthfolio/wealthfolio); R-numbers are rule IDs in [`docs/architecture/portfolio-engine-rules.md`](https://github.com/wealthfolio/wealthfolio/blob/main/docs/architecture/portfolio-engine-rules.md).

| Need | Core support | Where | Add-on approach |
| --- | --- | --- | --- |
| Dividend cash, date, asset | Yes: DIVIDEND activity with amount, currency, fxRate | `crates/core/src/activities/activities_model.rs` | Read |
| Tax withheld from a dividend or distribution | Yes: `tax` field on DIVIDEND, or a TAX activity; optional labelled `metadata.charges`. Core does not say what kind of tax it is: brokers and users put TFN withholding, foreign withholding or non-resident withholding in the same field | `crates/core/src/activities/charges.rs` | Read as an amount withheld; its meaning comes from the annotation or asset default (see Franking and withholding) |
| DRP reinvestment | Yes: DIVIDEND subtype `DRIP` (engine expands to dividend + buy) | `crates/core/src/activities/activities_constants.rs` | Treat as income + new parcel |
| Franked / unfranked split, franking credit | **No** (requested upstream in [issue #2680](https://github.com/wealthfolio/wealthfolio/issues/2680)) | — | Add-on annotation; read core fields instead if #2680 lands |
| Ex-dividend date (45-day rule) | **No** | — | Add-on annotation |
| AMMA components (interest, foreign income, capital gains, FITO) | **No** | — | Add-on annotation |
| Tax-deferred / return of capital | Yes: DIVIDEND or ADJUSTMENT subtype `RETURN_OF_CAPITAL` reduces cost; excess realised as gain | `docs/architecture/portfolio-engine-rules.md` R7.4 | Record in core; add-on reads |
| AMIT cost base increase | Yes: ADJUSTMENT subtype `NOTIONAL_DISTRIBUTION` raises cost | `docs/architecture/portfolio-engine-rules.md` R7.4 | Record in core; add-on reads |
| Splits / consolidations | Yes: SPLIT, amount = ratio | `docs/architecture/portfolio-engine-rules.md` R1.5 | Read |
| Transfers between accounts | Yes: lots move at cost, original date kept | `docs/architecture/portfolio-engine-rules.md` R2.4 | Read; pair TRANSFER_OUT/IN |
| Mergers, fund switches at cost | Yes: ADJUSTMENT `CONVERSION_OUT`/`CONVERSION_IN` linked by `sourceGroupId` | `docs/architecture/portfolio-engine-rules.md` R7.5 | Read |
| Demergers (cost split) | **No**: a free BUY at 0 is allowed, but no cost moves from the parent | `docs/architecture/portfolio-engine-rules.md` §8 Known limits | Add-on annotation (cost split %) |
| Tax lots / parcels | Core keeps `lots` and `lot_disposals` tables, FIFO/LIFO/HIFO/WAC per account | `crates/storage-sqlite/src/schema.rs` | **Not in add-on SDK** (`Holding.lots` is always null) — rebuild parcels |
| Specific parcel identification | **No** | — | Add-on annotation |
| 12-month discount, holding period | **No** (source comment reserves this for "future tax-overlay tables") | `crates/core/src/lots/mod.rs` | Add-on engine |
| Financial-year income | **Not yet**: `getIncomeSummary` is calendar years only, no subtype split. Open [PR #2805](https://github.com/wealthfolio/wealthfolio/pull/2805) adds a tax year start setting (`Settings.taxYearStart`, `MM-DD`) and tax-year income periods | `crates/core/src/portfolio/income/income_service.rs` | Ignore `taxYearStart`: an Australian individual's income year is always 1 July to 30 June (ITAA 1997 s 995-1), so the add-on always uses `07-01`; compute FY figures from activities, because income summaries do not split by franking or record date |
| ASX / ETF detection | Partly: `exchangeMic` (`XASX`), `instrumentType`, taxonomy `instrument_type` (ETF, STOCK_COMMON) | `crates/core/src/assets/auto_classification.rs` | Read |
| Historical FX | Yes: `exchangeRates.getRatesForDates` | `packages/addon-sdk/src/host-api.ts` | Read |
| Distribution period end (FY attribution) and record date (AMIT weighting) | No: activityDate is the payment date | — | Add-on annotation |

**Points that shape the design**

- **Record cost base adjustments in core, not the add-on.**
  - **AMIT:** only the AMIT cost base net amount adjusts the cost base (s 104-107B(2), (3)): an excess becomes a `RETURN_OF_CAPITAL` activity and a shortfall a `NOTIONAL_DISTRIBUTION` activity. Tax-deferred amounts on an AMIT statement are already inside that net amount and are never applied again.
  - **Non-AMIT trust:** there is no net amount, so tax-deferred amounts and returns of capital become `RETURN_OF_CAPITAL` activities (CGT event E4, s 104-70).
  - **Why:** core's cost basis then stays right, and it fits the rule that all transactions live in core.
  - **How:** when an AMMA is saved the add-on creates these as DRAFT activities for the user to post.
- **Rebuild parcels in the add-on.** Core lots are not available through the SDK, and they lack discount dates and specific identification. Reconcile the add-on's cost base per account against core's `Holding.costBasis` as a self-check.
- **Filter by status.** `activities.getAll` returns DRAFT, PENDING and VOID rows too; only `status === 'POSTED'` counts.
- **Dates arrive as ISO strings** even though the SDK types them as `Date`.
- **Activity metadata is usable but risky.** Add-ons can read all of `metadata`. Writing `metadata.addons[<id>]` on update is a shallow merge that replaces the whole `addons` object, so another add-on's data can be wiped unless you merge first. Whether edits in the Wealthfolio UI preserve add-on metadata still needs testing.
- **Typed SDK gaps:** the search filters `dateFrom`, `dateTo` and `activityIds` work at runtime but are not in the SDK types; `sourceGroupId` and `instrumentType` are sent but untyped.

### Phase 0 findings (real data, 28 Nov 2026)

Checked against a real AUD account holding an ASX ETF with DRP, via the Wealthfolio MCP server. Only the structure was used; no figures are in the repo.

- **A trade's `amount` can already include the fee.** A BUY of 10 × $50.00 with a $9.50 fee has `amount` $509.50 (figures illustrative; the shape is real).
  - Core's cost basis matches quantity × price + fee, so the engine uses that and falls back to `amount` (with no fee added) only when quantity or price is missing.
  - Proceeds are quantity × price − fee on the same rule.
  - With this rule the add-on's open cost base equals core's `costBasis` for the holding to the cent.
- **Dates come in two encodings.** Manually entered rows are UTC midnight (`…T00:00:00+00:00`); CSV-imported rows are local midnight stored in UTC (`2026-02-09T13:00:00Z` = 10 February in Sydney). The adapter converts every timestamp to a calendar day in the Wealthfolio timezone setting (default `Australia/Sydney`), never by slicing the string.
- **DRP can be recorded as a cash DIVIDEND plus a separate BUY** for the allotment, instead of DIVIDEND subtype `DRIP`. Both shapes produce one parcel; the dividend stays income either way.
- **VOID rows are returned** by the activities API, as expected; only POSTED rows are used.
- **An ETF is reported as `instrumentType` `EQUITY`**, so the add-on cannot tell an ETF (trust) from a company share by itself. Per-asset `AssetDefaults.structure` is required; until it is set, payments are Needs review with "Set whether this holding is a company share, ETF or managed fund".
- **The activity `tax` field is used for TFN withholding** on AU distributions ("TFN not quoted withholding"), not only foreign tax. Its meaning now comes from `taxFieldMeans` (see Franking credits and dividends).
- **Vanguard's June-quarter distributions have early-July record dates and are paid 16-20 July.** This led to attributing trust distributions by distribution period end rather than record date (see Financial year attribution).

## Architecture

The add-on reads core through one adapter, combines it with its own annotations, and recalculates every tax figure in memory whenever the portfolio updates.

```mermaid
flowchart LR
  subgraph core["Wealthfolio core (source of truth)"]
    A[Activities]
    H[Accounts and holdings]
    F[FX rate history]
    Q[Price history]
    E[Portfolio events]
  end
  subgraph addon["Australian Investor Toolkit add-on (sandboxed)"]
    D["Data adapter<br/>only code using the SDK<br/>keeps POSTED rows"]
    S["Annotation store<br/>ctx.api.storage<br/>franking, AMMA, parcel choices, settings"]
    T["Tax engine<br/>pure TypeScript, no SDK<br/>parcels, gains, franking, 2027 rules"]
    U["Pages and exports<br/>Dashboard, CGT, Income,<br/>Needs data, Reports"]
  end
  A --> D
  H --> D
  F --> D
  Q --> D
  E --> D
  D --> T
  S --> T
  T --> U
  U -->|edits| S
  U -.->|adjustments the user confirms, DRAFT or POSTED| A
```

Only the dashed path writes to core, after the user confirms: as drafts the user posts, or posted immediately if Settings → Adding to Wealthfolio says so. Recalculation runs on `events.portfolio.onUpdateComplete` and when an annotation is saved.

### Permissions

| Category | Functions | Purpose shown to the user |
| --- | --- | --- |
| accounts | `getAll` | Map accounts to taxpayers |
| activities | `getAll`, `create` (adjustments from AMMA entries: DRAFT, or POSTED if the user chooses) | Read transactions for CGT and income, and add cost base adjustments from your annual tax statements after you confirm them: as drafts to approve in Wealthfolio, or posted immediately if you choose that in Settings |
| settings | `get` | Read your timezone so transaction dates fall on the right day |
| files | `openSaveDialog` | Save a backup of what you've entered, and CSV reports |
| quotes | `getHistory` | Read price history for the reports and for 30 June 2027 values, which the CGT rules from 1 July 2027 use, and exchange rate history |
| currency | `getAll` (`exchangeRates.getAll`) | Convert purchases, sales and prices in a foreign currency to Australian dollars |
| events | `onUpdateComplete` (`portfolio.onUpdateComplete`) | Recalculate after your portfolio changes |

These are the permissions the code calls today, matching `manifest.json`.

- Declare only functions the code calls: Wealthfolio detects undeclared calls at install and refuses them at runtime.
- Planned features will add `portfolio.getHoldings` (reconcile cost base with core), `assets.getProfile` (detect ASX shares, ETFs and trusts), `files.openCsvDialog` (import AMMA statements and backups) and optionally `network.request` for host `data.api.abs.gov.au` (ABS CPI series for indexation; no portfolio data sent).
- Add each to the manifest and this table when the feature lands.

### Manifest outline

```json
{
  "id": "au-investor-toolkit",
  "name": "Australian Investor Toolkit",
  "version": "1.0.0",
  "main": "dist/addon.js",
  "sdkVersion": "3.13.1",
  "minWealthfolioVersion": "3.13.0",
  "contributes": {
    "routes": [{ "id": "au-investor-toolkit", "path": "investor" }, { "id": "au-investor-reports", "path": "reports" }],
    "links": { "sidebar": [
      { "id": "au-investor-toolkit", "route": "au-investor-toolkit", "label": "AU Investor", "icon": "receipt", "order": 100 },
      { "id": "au-investor-reports", "route": "au-investor-reports", "label": "AU Reports", "icon": "chart-line-up", "order": 101 }
    ] }
  },
  "hostDependencies": { "@wealthfolio/addon-sdk": "^3.13.1", "@wealthfolio/ui": "^3.13.1", "lucide-react": "^1.70.0", "...": "..." },
  "permissions": [
    { "category": "accounts", "functions": ["getAll"], "purpose": "..." },
    { "category": "activities", "functions": ["getAll", "create"], "purpose": "..." },
    { "category": "settings", "functions": ["get"], "purpose": "..." },
    { "category": "files", "functions": ["openSaveDialog"], "purpose": "..." },
    { "category": "quotes", "functions": ["getHistory"], "purpose": "..." },
    { "category": "events", "functions": ["onUpdateComplete"], "purpose": "..." }
  ]
}
```

`minWealthfolioVersion` is 3.13.0 because the add-on uses the host's Lucide 1.x icons, which Wealthfolio shares only from 3.13. `manifest.json` is the source of truth; this outline only shows its shape.

### Code layout

- `src/sdk/` — data adapter; normalises dates (ISO strings), filters `status === 'POSTED'`, fills untyped fields.
- `src/engine/` — one module per concept, all exported through `index.ts`: parcels, transfers, activity-steps, ex-dates, matching, discount, cgt, income, franking, holding-period, statements, statement-fields, amit-adjustments, labels, year-issues, compute (ties them together for a year), reports, transition, fingerprint, integrity, settings, with dates, money, status, keys and types underneath
  - pure functions with tests beside them.
- `src/store/` — storage shards, index, fingerprints, migrations, backup.
- `src/ui/` — pages built with `@wealthfolio/ui` and React Query; the add-on invalidates its own queries after recalculation.
  - `App.tsx` is the shell (toolbar, tabs); `Sheets.tsx` holds the side sheets any tab can open
    - each tab has a folder (`summary/`, `capital-gains/`, `income/`, `parcels/`, `statements/`, `inbox/`, `reports/`, `settings/`, `diagnostics/`) holding its tab, its sheets and their screen tests
    - `shared/` holds what several tabs use (status chips, forms, filters, navigation, the data hook, screen test helpers).

## Annotation data model

Annotations are tax facts that core cannot hold: franking, AMMA components, ex-dates, parcel choices, opening parcels, demerger splits and settings. They live in `ctx.api.storage`, keyed to activity ids, and never duplicate a transaction.

### Why storage, not activity metadata (v1)

|  | `ctx.api.storage` | `metadata.addons[<id>]` on the activity |
| --- | --- | --- |
| Permission | Baseline, none needed | `activities.update` (high risk) |
| Survives uninstall | No: uninstall clears it, so Settings has an export | Yes |
| Follows the activity | No — needs stale/orphan detection | Yes — deleted with it |
| Risk to other data | None | Shallow merge can wipe other add-ons' data; UI edits untested |
| Syncs across devices | Yes: the `addon_storage` table is a device-sync entity | Yes |
| In Wealthfolio backups | Yes: `.wfbackup` keeps `addon_storage` | Yes |

Storage is a table in Wealthfolio's own database (checked in Wealthfolio 3.13 source: `addon_storage`, included in device sync and portable backups, cleared on uninstall). Everything the add-on saves goes there, never in browser-only storage, so it follows the user's data.

- **Sync:** values are whole keys, so two devices editing the same FY shard at once is last-write-wins for that shard.
- **Finding shards:** the index key is never trusted alone: a stale index synced from another device could otherwise hide a whole year, so loads probe each year's shard keys (`au:v1:ann:fy<Y>`, then `:2`, `:3` … until one is missing, years 2000 to two years ahead).
- **Writes:** within a device, store writes are queued. Saving writes the new copy before removing old copies.
- **Size:** notes are capped at 2,000 characters so no single entry nears the ~250 KB value limit.
- **Export:** builds its index from the shards actually found, leaves out unreadable values, and checks the file passes restore's own validation before it is saved. A cancelled save dialog records no backup.
- **Restore:** rejects a backup whose settings, holding defaults, acceptance or index is not an object, whose settings lists (taxpayers, accounts, losses, declarations) hold anything but complete records, or whose saved details or holding defaults lack the fields the add-on reads. A refused backup changes nothing.
- **Holding defaults** are patched against the stored record, like settings.

Start with storage. Revisit metadata once a test shows that editing an activity in the Wealthfolio UI keeps `metadata.addons` intact.

### Types

```typescript
type Status = 'confirmed' | 'estimated' | 'needs_review';

interface AnnotationBase {
  activityId: string;
  fingerprint: string;   // hash at save time of every field a calculation reads: type, subtype, date, qty, amount, asset, symbol, tax, fee, unit price, account, currency, transfer link, created time, exchange rate
  status: Status;
  source?: string;       // e.g. 'Registry payment advice, 2025-01-31'
  notes?: string;        // e.g. 'CGT event G1 per ATO class ruling'
  updatedAt: string;
}

interface DividendAnnotation extends AnnotationBase {   // one per DIVIDEND activity (company or trust)
  kind: 'dividend';
  periodEnd?: string;    // YYYY-MM-DD; last day of the distribution period; sets the FY for trusts
  recordDate?: string;   // YYYY-MM-DD; AMIT weighting
  exDate?: string;       // for the 45-day rule
  frankedAud?: number;
  unfrankedAud?: number;
  frankingCreditAud?: number;   // from the statement; blank = calculated from frankedAud at companyTaxRate
  companyTaxRate?: 0.30 | 0.25;
  taxFieldMeans?: 'tfn' | 'foreign' | 'non_resident' | 'none';   // what the activity's tax field holds; else AssetDefaults.taxFieldMeans
  tfnWithheldAud?: number;   // defaults to the activity's tax field when taxFieldMeans = 'tfn'
  takenAs: 'cash' | 'drp';
  drpUnits?: number;
  drpPrice?: number;
  drpResidualAud?: number;   // cash carried to the next DRP allotment
  relatedPayment?: 'none' | 'made' | 'unknown';   // overrides Settings.relatedPaymentsDeclaration for this dividend
}

// One per AMMA: account (HIN) + asset + FY, because each HIN gets its own statement.
// Not tied to one activity, so it has no activityId/fingerprint; it records the
// payments it covers instead. Storage key: distribution:<accountId>:<assetId>:<fy>.
interface DistributionAnnotation {   // built so far (AMIT trusts); fields marked "later" are not yet
  kind: 'distribution';
  accountId: string;
  assetId: string;
  fy: number;            // 2026 = year ended 30 June 2026
  status: Status; sourceDoc: 'annual_statement'; statementDate?: string; notes?: string; updatedAt: string;
  labels: Partial<Record<'13U'|'13C'|'13Q'|'13R'|'13A'|'18A'|'18H'|'19K'|'20E'|'20M'|'20O'|'20F', number>>;  // Part A as printed; 20F only when the fund received franking credits from a NZ franking company (also included in 20E)
  capitalGains: {
    discounted?: number;                      // sum of the discounted-method lines, as printed
    discountedShownAs: 'post_discount' | 'grossed_up';   // Vanguard: post_discount plus an "AMIT CGT gross up amount" line
    otherMethod?: number;
    amitGrossUp?: number;
    byCategory?: { ... };                     // later: s 115-235 trustee statement, FY 2027/28 on
  };                                          // 18A and 18H are typed from Part A and checked against these
  cash: { gross?: number; tfnWithheld?: number; nonResidentWithheld?: number; net?: number };
  nane?: number;                              // non-assessable non-exempt amount
  exemptIncome?: number; foreignTotal?: number; attributionTotal?: number;   // optional, for the checks
  amit: { excess?: number; shortfall?: number };   // kept separate, never netted
  payments: { activityId: string; fingerprint: string }[];   // the Wealthfolio payments it covers
  // later: non-AMIT taxDeferred/returnOfCapital, coreActivityIds
}

interface ParcelSelection extends AnnotationBase { kind: 'parcel_selection'; method?: 'fifo' | 'lifo' | 'maximise_gain' | 'minimise_gain' | 'minimise_cgt'; picks: { parcelId: string; units: number }[]; }  // a method for this sale or the parcels themselves; picks records the parcels chosen at save
interface OpeningParcel   extends AnnotationBase { kind: 'opening_parcel'; acquired: string; costBaseAud: number; units: number; }
interface DemergerSplit   extends AnnotationBase { kind: 'demerger'; parentAssetId: string; childAssetId: string; costSplitPct: number; }

// One per holding (asset), not per parcel: every parcel of a listed asset takes the same
// 30 June 2027 close, and parcel ids change when units move between accounts. Not tied to
// an activity, so no fingerprint. Storage key: transition_snapshot:<assetId>, FY2027 shard.
interface TransitionSnapshot {
  kind: 'transition_snapshot';
  assetId: string;
  valuePerUnitAud: number;
  valuationSource: 'quote' | 'manual';   // listed assets: 30 June 2027 close; apportioning method excludes them
  priceDate: string;                     // the close used: last trading day on or before 30 June 2027
  status: Status; notes?: string; updatedAt: string;
}

interface AssetDefaults {
  assetId: string;
  structure: 'etf_amit' | 'managed_fund' | 'ordinary_share';
  registry?: string;                          // Computershare, MUFG Corporate Markets, Automic
  frankingPct?: number;
  taxFieldMeans?: 'tfn' | 'foreign' | 'non_resident' | 'none';   // Australian-listed: usually 'tfn'; foreign shares: 'foreign'
  companyTaxRate?: 0.30 | 0.25;
  ammaConventions?: { discountedReportedGrossedUp?: boolean };
  trackPerformance?: boolean;                 // false for delisted holdings
  notes?: string;
}

interface Settings {
  schemaVersion: 1;
  taxpayers: { id: string; name: string; entity: 'individual' | 'super_member_direct' | 'smsf' | 'company' | 'trust' }[];
  accounts: { accountId: string; taxpayerId: string; ownershipPct: number }[];
  matching: 'fifo_account';   // per account (HIN); specific identification via ParcelSelection
  matchingDefaults?: { taxpayerId: string; method: 'fifo' | 'lifo' | 'maximise_gain' | 'minimise_gain' | 'minimise_cgt'; from: string }[];  // each change in force from its date until the next; FIFO before the first
  accountMatching?: { accountId: string; method: 'fifo' | 'lifo' | 'maximise_gain' | 'minimise_gain' | 'minimise_cgt'; from: string; until: string; discountRate?: number }[];  // methods kept for an account's earlier sales when it moves to another taxpayer or its taxpayer's discount changes, each with the CGT discount Minimise CGT used to rank those sales
  amitApportionment: 'record_date_weighted' | 'units_at_30_june';  // always record-date weighted; 'units_at_30_june' is no longer offered and is ignored
  cgtRules: { version: string; smsfDiscount: number; withinCategoryLossOrder: 'largest_gain_first' | 'manual' };  // category order fixed by s 102-5
  cpi: { source: 'abs' | 'manual'; series?: string; table?: { quarter: string; index: number }[] };
  minTaxEstimate?: { taxpayerId: string; fy: number; taxableIncomeAud: number; incomeSupportExempt: boolean }[];
  carriedLosses: { taxpayerId: string; fy: number; amountAud: number }[];
  relatedPaymentsDeclaration?: { taxpayerId: string; fy: number; noneMade: boolean }[];  // "I made no related payments this year"
  foreignTaxClaim?: { taxpayerId: string; fy: number; claimAud: number; taxPaidAud: number }[];  // 20O claimed over $1,000 of foreign tax, and the tax it was given for
  disclaimerAcceptedAt?: string;
}
```

### Storage keys

Storage has get/set/delete only (no key listing), values up to about 250 KB, keys up to 128 characters.

| Key | Value |
| --- | --- |
| `au:v1:settings` | Settings JSON |
| `au:v1:index` | List of shard keys and their sizes |
| `au:v1:ann:fy2026` | Map of annotation key → annotation for activities dated in FY2026. Key = `<kind>:<id>`, where id is the activityId, the parcelId for `opening_parcel`, or the assetId for `transition_snapshot`, so one activity can carry several annotations without overwriting each other |
| `au:v1:assetdefaults` | Map of assetId → AssetDefaults |
| `au:v1:ack` | Disclaimer acceptance record: `{ acceptedAt, textVersion }`; a higher text version asks again |

A shard over 200 KB splits into `au:v1:ann:fy2026:2`, and the index records it.

### Integrity

- **Stale:** the activity's current fingerprint differs from the saved one → Needs review, for every kind of detail (dividend details, parcel selections, opening parcels, statement payments).
  - The fingerprint includes every activity field a calculation reads.
  - Versions have been published, so its fields are never changed in place: a change needs a versioned comparison (each new version is prefixed, and a saved fingerprint is compared using the version it was made with), so existing saved details are not all flagged at once.
  - Version 1 (no prefix) was saved up to 0.5.0. Version 2 (`v2:`, from 0.6.0) adds the exchange rate, which converted trades use. Details saved with version 1 can't notice a changed exchange rate until they are saved again. Details with no fingerprint (an edited backup) don't match, so they are Needs review.
- **One copy per key:** saving details writes them to the shard of the activity's current year and removes any copy in another year's shard (the date may have moved in Wealthfolio); delete removes every copy. If an older version left copies, the newest `updatedAt` wins on load.
- **Settings saves** apply each change to the latest saved settings, one save at a time, so two quick changes can't overwrite each other.
- **Orphaned:** the activity id no longer exists → listed in the inbox to delete or keep.
- **Backup reminder:** once anything is saved, the Summary shows a reminder when no backup has been exported, or the last export was more than 30 days ago. The export date is kept in `au:v1:lastbackup`, which is not itself in backups.
- **Migrations:** `schemaVersion` bump runs a migration on load and writes a backup copy first.
- **Backup:** Settings → Export saves a single JSON (`{ format: "au-investor-toolkit-backup", version: 1, exportedAt, values }`, every `au:v1:*` key) via `files.openSaveDialog`.
  - Restore reads the file with a browser file picker (the SDK has no file-open dialog that returns content), validates it (format, version, only `au:v1:*` keys, every indexed shard present) before writing, writes shards before the index, and deletes keys the backup lacks.
  - A reminder appears after 30 days without a backup (not built yet).

## Tax engine

The engine is a set of pure TypeScript functions: `(activities, annotations, settings) → TaxResult`. It has no SDK imports, so every rule is unit tested against ATO worked examples.

### CGT parcels

Every event that adds units creates a parcel; every event that removes units consumes parcels.

| Event | Effect on parcels | Notes |
| --- | --- | --- |
| BUY | New parcel: qty, trade date, cost base = qty × price + brokerage (or `amount` alone when qty × price is unknown; see Phase 0 findings) | Trade date, not settlement date, sets the CGT event date |
| DIVIDEND, subtype DRIP | New parcel at the DRP price; dividend still counted as income | Reinvested amount = cost base |
| SELL | Consumes parcels by matching method; creates a CGT event | Proceeds = amount net of brokerage |
| SPLIT / consolidation | Scales qty on all open parcels; cost base and acquisition date kept | Ratio from activity |
| TRANSFER_OUT → TRANSFER_IN (same owner) | Parcels move between accounts; no CGT event | Paired by linked transfer or symbol + date + qty |
| TRANSFER_IN with no history | Needs an Opening parcel annotation (date, cost base) | Shown in the Needs data inbox |
| ADJUSTMENT, subtype NOTIONAL_DISTRIBUTION (AMIT increase) | Increases cost base of parcels, weighted by record dates held (see AMIT apportionment) | Recorded in core; usually drafted from an AMMA import |
| DIVIDEND or ADJUSTMENT, subtype RETURN_OF_CAPITAL (tax-deferred) | Reduces cost base; any excess over cost base is a capital gain | Recorded in core; not income |

### Matching sales to parcels

- **Source:** shares or units bought at different times can be told apart when the records show which were sold; where they can't, the ATO accepts the taxpayer's selection, such as first in, first out (ATO Guide to capital gains tax, "Identifying shares or units sold").
  - Every method below is only a way of picking identifiable parcels, so the parcels used are recorded per sale, and the CGT schedule's `matching` column says what chose them (`FIFO`, `LIFO`, `MAXIMISE_GAIN`, `MINIMISE_GAIN`, `MINIMISE_CGT` or `SPECIFIC`).
- **Within the account:** parcels never pool across accounts. Shares bought through different brokers sit on different HINs, and a sale through one broker can only deliver that account's shares. This also matches core and broker statements.
- **Methods:**
  - first in, first out (oldest first)
  - last in, first out (newest first) (the UI spells these out, never FIFO or LIFO; the CSV keeps the codes, which accountants know)
  - Maximise gain (largest gain per unit before the discount first, such as to use up capital losses; ties, lowest cost base first)
  - Minimise gain (smallest gain per unit before the discount first, so the largest losses lead; ties, highest cost base first)
  - Minimise CGT (see below). Ties otherwise keep the oldest first.
- **Per sale:** each sale is on the portfolio default unless a Parcel selection annotation says otherwise: a method for that sale (`method`), or the parcels themselves (specific identification). Either way `picks` records the parcels chosen when it was saved, the record of the sale, and the sale uses them. It carries the sale's fingerprint.
- **When a saved choice stops fitting:** saved parcels that are no longer all held before the sale, or no longer add up to the units sold, give way to the sale's method (or the portfolio default, for parcels chosen by hand), and the sale is Needs review (`bad_parcel_selection`).
  - Saved parcels that still fit but that the saved method would no longer pick (an earlier activity or parcel choice changed) are kept, labelled as parcels chosen (`SPECIFIC`) rather than the method, and the sale is Needs review (`parcel_choice_changed`) until it is saved again.
- **A method needs the units:** a method can be saved for a sale only if the account held at least the units sold before it; otherwise its picks couldn't add up to the sale.
- **Unknown proceeds:** a sale with no price or amount can't rank parcels by gain, so the gain-based methods use oldest first until the proceeds are entered; the sale is Needs review anyway (`proceeds_unknown`), and the sheet says the proceeds are unknown.
- **Portfolio default per taxpayer:** for sales with no selection, one of the five methods. Settings keeps each change with the date it was made (`matchingDefaults`), and a change applies from that day until the next, so sales already reported keep the parcels they were matched with. Before the first change, FIFO.
- **Moving an account:** when an account moves to another taxpayer (Settings → Accounts, or removing a taxpayer), the method its sales used on every day before the move is kept for that account (`accountMatching`), with the CGT discount those sales were ranked with (s 115-100), so the new taxpayer's defaults and discount apply only from the move.
  - Changing a taxpayer's entity to one with a different discount keeps the same for that taxpayer's accounts, so Minimise CGT doesn't re-match sales already reported.
- **Not affected:** the 45-day holding period rule always uses last in, first out across the taxpayer's accounts, whatever parcels are chosen for CGT.

### Parcel management

Built (`src/engine/matching.ts`, `src/ui/capital-gains/ParcelPickerSheet.tsx`).

- **Parcels sold:** on Capital gains, every line of a sale has **Parcels sold** (sorting or the Status filter can leave any one on its own; the choice is for the whole sale), and the Parcels column says which method chose them ("This sale" when chosen for that sale).
  - The sheet lists the parcels the account held just before the sale (`salePools`), each with its acquisition date, units, cost base, gain or loss if all sold, and whether the discount applies (or the date it would).
  - Each cost base includes the parcel's share of any AMIT cost base change applied just before the sale (s 104-107B(4)(b)), stopping at nil, and an excess over it is the parcel's E10 gain (s 104-107E), discounted on its own 12-month test and with the taxpayer's discount at its own date (the sale, or the fund year end if earlier), even when the sale is from 1 July 2027. The gain-based methods rank on both, so they rank on the gains the sale realises.
  - The sale's total includes any E10 gain its parcels make just before it (s 104-107E). With the proceeds unknown, no total is shown.
- **The choice:** Portfolio default (naming it), First in, first out, Last in, first out, Maximise gain, Minimise gain, Minimise CGT, or Choose parcels myself.
  - With a method, the units it takes from each parcel are shown; by hand, the user types them and the total must equal the units sold.
  - Saving the portfolio default deletes the sale's saved choice.
- **Preview:** once the units add up, the sale's CGT lines are rebuilt with that choice (`previewSale`), AMIT shares applied before the sale included, and the total gain or loss is shown with its discount-eligible gains, other gains and losses. The year's netting and discount stay on the Summary.
- **Minimise CGT:** ranks parcels by gain per unit after the discount, so losses come first, then the gains that add least to the net capital gain.
  - A discount-eligible gain counts at its discounted amount (s 102-5(1) step 3, s 115-100), so it can rank ahead of a smaller gain without the discount; a company, with no discount (s 115-10), ranks by the gain itself. Ties: highest cost base per unit.
  - Each parcel is ranked on its own: how the year's other gains and losses offset each other (s 102-5(1) steps 1 and 2) can change which choice is best overall.
  - No discount is assumed for a sale from 1 July 2027 until the post-2027 rules are applied.
- **Records:** the picker says the ATO expects a record made at the time of the sale, and shows the date the choice was saved.
- **Effects:** a different choice changes which parcels remain (later sales, the cost base register, the 30 June 2027 values) and won't match Wealthfolio's own cost basis, which is FIFO; the picker says so. The reconciliation view (not built) should explain the difference rather than flag it.
- **Needs data:** a selection that no longer fits, one whose method would now pick other parcels, or one whose sale changed in Wealthfolio, is listed with **Choose parcels**, which opens the same sheet.
- **Parcel holdings:** the Parcels page lists each open parcel with its account, acquisition date, the first day a sale gets the discount (the day after the first anniversary, s 115-25(1); "New rules from 1 July 2027" when that day, or today, is on or after 1 July 2027, since those sales get no discount until the post-2027 rules are applied), units, cost base, cost per unit, the net of its cost base changes (returns of capital and AMIT cost base changes, explained on hover) and its status.
  - The cost base register CSV has the same date in `discount_eligible_from`.
- **Why a parcel has its status:** selecting a parcel opens a sheet that splits its status into its parts: the purchase (with any transfers it came through to this account, kept on the parcel as `via`) and each cost base change, each with its own status and the Needs data messages raised on its activity. A parcel's status is the least certain of these.
  - Each part links to its activity in Wealthfolio (Activities, filtered to that one activity), and a cost base change matched to an annual tax statement also opens that statement.
  - A transfer in with no history, or an opening parcel, has a button to add or edit the opening parcels.
- **Not built:** the post-2027 split of each gain (Subdiv 112-E) in the preview and helpers (Phase 2), and what-if sales that haven't happened.

### Gain calculation

1. Per parcel: if proceeds exceed the cost base, capital gain = proceeds − cost base. If proceeds are below the reduced cost base, capital loss = reduced cost base − proceeds. If proceeds fall between the two, there is neither a gain nor a loss. (The reduced cost base excludes indexation and some cost elements.)
2. For gains accrued before 1 July 2027, discount eligible when held at least 12 months, excluding the purchase and sale days (sold after the first anniversary of the purchase date).
3. Net capital gain for the year: current-year losses offset non-discount gains first, then discount gains; prior-year carried-forward losses next; then the discount (50% individual or trust, 33⅓% SMSF, 0% company) applies to what is left of the discount gains.
4. Trust capital gains from AMMA statements are grossed up (discounted amount × 2) and enter the same calculation.
5. Losses left over are carried forward to next year.

### Financial year attribution

- **Trades and company dividends:** FY of the activity date (trade date for BUY/SELL, payment date for dividends).
- **Trust and ETF distributions:** FY of the **distribution period end** from the annotation (`periodEnd`).
  - The period ending 30 June 2026 belongs to FY 2025/26. A beneficiary is assessed on their share of the trust's net income for the income year (ITAA 1936 s 97; AMIT members ITAA 1997 s 276-80), and that year's AMMA statement includes the June-quarter distribution.
  - The record date does not decide the year: funds such as Vanguard set the June-quarter record date in early July and pay mid to late July.
- **Missing period end:** the engine estimates it and lists the distribution in Needs data:
  - record date in the first 15 days of July: prior FY, Estimated (a July record date relates to the June period);
  - other record date: FY of the record date, Estimated;
  - no record date, paid in July: prior FY, Estimated (the whole month, since June-quarter distributions are paid as late as 20 July or later);
  - no record date, paid in any other month: FY of the payment date, Estimated (the period ended the month before, in the same FY).
- **AMMA components and AMIT adjustments:** the FY on the statement.

### AMIT apportionment across parcels

- **Default:** each fund-year's AMIT excess and shortfall is spread across parcels in proportion to units held, weighted by how many of that year's distribution record dates each parcel was on the register for.
  - A parcel sold during the year therefore takes the share for the record dates it was on the register for, even if no units are held at 30 June.
- **Timing:** the adjustment is made at the end of the fund's income year, or just before a CGT event on the parcel if that is earlier (s 104-107B(4)), so a parcel sold mid-year has its share applied to its cost base before the gain is worked out.
- **No guessing:**
  - **Units steady:** if the units in the account didn't change from the start of the fund year to 15 days after its end (no buy, sale, DRP allotment or transfer; a June-quarter record date can be in early July; splits scale every parcel alike), every record date saw the same units, so spreading by units held at 30 June is exact and Confirmed, with no record dates needed; any entered aren't read.
  - **Units changed:** record dates are required. Until every one of the year's distributions has one, the adjustment and that year's sales of the holding are Needs review (never Estimated), and Needs data lists each payment missing its record date, with Fix opening it.
  - **Asked for from the statement** (decided 20 Dec 2026): the dates are needed as soon as a statement with an excess or a shortfall is entered and units changed, not only once its change is in Wealthfolio (`record-dates.ts`, `unitsChangedInYear`). A statement with neither, or with both (which can't be right), asks for none.
  - **What waits on them:** the payment (`IncomeItem.recordDates`), the statement's cost base change (`StatementResult.costBase`) and that year's sales. Never the payment's income, the statement's figures or any income label, which don't read the dates.
  - **Where they are entered:** beside each payment in the statement editor, all at once, or on the payment. That is every ticked payment, and any other whose own dates, as typed there, put it in the year, since the change is shared by its record date too. A sale waiting on them opens the statement. The ex-date shows there only when units changed just before the record date.
  - **What the statement says about them:** it asks for the dates while any is missing or can't be right, an ex-date it needs included; once all are entered, that they are used to share the change; and when units didn't change, that none are needed.
  - **Required, not blocking:** the statement and the payment can be saved without them, staying Needs review, so nobody is pushed to make a date up. Dates that can't be right do block saving (`distributionDatesProblem`): a record date after the payment, an ex-date after the record date, or either a year or more before the payment (a mistyped year).
  - **Saving from the statement** changes only the dates in the payment's details as stored now (`updateDividend`). If the other date changed since the form opened and the two can't both be right, nothing is stored and the form says so; saving again uses the dates it shows. Details whose payment changed in Wealthfolio keep their old fingerprint, so they stay Needs review until checked on the payment.
  - **Why no fallback:** earlier designs offered units at 30 June as an Estimated fallback, and a Settings choice for it; both are gone, because a parcel sold before 30 June gets nothing that way, so the figure could be wrong rather than rough.
- **As built:** applies to `ADJUSTMENT` activities (`NOTIONAL_DISTRIBUTION`, `RETURN_OF_CAPITAL`) on holdings set up as a trust.
  - **Fund year:** the year of the statement the adjustment was matched to.
    - An adjustment not matched to a statement is taken as the change for the year before when it is dated within six months after that year's end (as drafted or imported adjustments usually are), else for the year it is dated in; either way it is Estimated, with a Needs data item to enter the statement.
  - **Record dates:** from the payments' details (the dividend editor has a record date field for trust payments), for every payment attributed to that year in that account (see "No guessing" when any is missing). Dates read from details whose activity has changed since they were saved make the adjustment Needs review.
  - **Ex-dates:** a parcel is on the register at a record date if it was held at the start of the ex-date: the ex-date entered on the payment (the dividend editor has an optional ex-distribution date for trust payments), else one business day before the record date (ASX T+2 settlement), skipping weekends and ASX trading holidays (New Year's Day, Australia Day, Good Friday, Easter Monday, Anzac Day, the King's Birthday, Christmas Day, Boxing Day). Two distributions sharing an ex-date each count.
  - **When a worked-out ex-date matters:** it can be wrong (a substitute holiday, or an exchange closure no rule knows, such as the National Day of Mourning on 22 September 2022), but only matters when units changed (a trade, transfer or split) in the 7 calendar days before the record date.
    - With none, every candidate day sees the same units and the result is Confirmed.
    - With a change in that window, the worked-out ex-date is an estimate: the adjustment is Estimated, with a Needs data item on that payment to enter the ex-date.
  - **Why 7 days:** a judgement, not a rule. The worst calendar cases, a record date on the Tuesday after Easter or near Christmas and Boxing Day with a substitute holiday, put the ex-date 5 calendar days before the record date, and 7 adds a margin for one unforeseen closure; a trade earlier than that is before any possible ex-date.
  - **Weights:** a parcel's weight is the units it held at each record date; the total is the units held in the account at each record date.
    - The totals use the parcels' own figures (an unpaired transfer in counts its opening parcels' units, not the transfer's; a paired one moves parcels, so its own count), so the whole change is always shared out.
    - What is left goes to the parcels still holding weight once the year's last record date has passed (a June-quarter record date can be in July, after the adjustment's own date).
  - **Sales:** a sale takes the sold units' share of each of that year's adjustments into its cost base before the gain is worked out, whatever date the adjustment carries in Wealthfolio, so a sale after the year end but before that date is not flagged.
    - When several years' changes are pending at a sale they are applied in turn, oldest year first.
    - A sale during a statement's year while its AMIT change isn't posted in Wealthfolio is Needs review.
  - **Excess over the cost base (CGT event E10, s 104-107E):** an excess share larger than the cost base at that point is a capital gain, dated at the sale or the end of that fund year if earlier.
    - An excess applied at year end to a parcel still held is likewise a gain at the end of the fund year (s 104-107B(4)), whatever date the adjustment carries in Wealthfolio.
    - Its CGT schedule line names no matching method (no parcels were matched); one made at a sale carries the sale's.
  - **Transfers:** units transferred to the taxpayer's other account keep the weight they earned; units still on their way when the change is applied take their share when they arrive.
    - Units that leave with no matching transfer in take their share with them: it is applied to no parcel, and the adjustment is Needs review with a Needs data item naming the amount (if they left the taxpayer's ownership, the transfer should be a sale).
  - **Spread by units held instead:** adjustments on holdings not set up as a trust, and cash returns of capital (`DIVIDEND` subtype `RETURN_OF_CAPITAL`), are spread by units held on their date, Estimated, with their own Needs data item (record dates don't change them).
- **Effect on the core self-check:** core spreads `NOTIONAL_DISTRIBUTION` and `RETURN_OF_CAPITAL` its own way, so per-parcel figures can differ from core. The check compares totals per holding, which must match; per-parcel differences are expected and not flagged.

### Franking credits and dividends

The franking credit is the cash franked amount grossed up by the company tax rate t (30%, or 25% for base rate entities):

```latex
\text{franking credit} = \text{franked amount} \times \frac{t}{1 - t}
```

- A statement figure always wins over the calculated one.
- Per-asset defaults (franking %, company tax rate) fill in new dividends as Estimated.
- Assessable dividend = unfranked + franked + **eligible** franking credit. A credit denied by the holding period rule (no exemption) or the related payments rule is left out of both assessable income and 11U.
- **Missing values are not zero.** A buy with no price or amount has an unknown cost base, and a sale with no price or amount has unknown proceeds: each raises an item and is Needs review, while an amount entered as 0 is used as 0.
- **Foreign currency income is not converted yet** (purchases and sales are: see "Foreign currency"). Any non-AUD dividend, interest payment, or transfer from or to outside the user's accounts is used as entered, raises a "foreign currency" item and is Needs review, so an unconverted amount never reaches an AUD label as Confirmed. A split or a transfer between the user's own accounts isn't flagged for its currency: a split has only a ratio and a transfer keeps the parcels' cost, so no amount of theirs is used.
- **An amount in the tax field that isn't tax** (`taxFieldMeans: none`, e.g. a fee) is not added to the gross dividend. A franking credit copied from a statement is used even when the franked and unfranked amounts are left to the default %.
- **Amounts typed in the editors** must be blank or a number of zero or more; negative or garbled text blocks Save (and is marked in red in the statement editor) rather than being dropped.
- **The activity's tax field is an amount withheld, not a label.** Users are never asked about "the tax field".
  - On a company dividend with tax taken out, the editor asks in plain words: "Wealthfolio shows $X taken out of this payment as tax. What was it?" (my TFN wasn't quoted / foreign tax deducted overseas / non-resident withholding / it isn't tax). The answer is stored as `taxFieldMeans`.
  - Unanswered, it is inferred and the payment is Estimated with a "confirm it" item: non-AUD payment → `foreign`; foreign-resident taxpayer (Taxpayer.residency) → `non_resident` (ITAA 1936 s 128B); otherwise `tfn` (TAA 1953 Sch 1 s 12-140). The per-asset `taxFieldMeans` default is no longer shown.
  - Trust payments ask nothing: the AMMA's 13R and 13A are the figures.
  - `tfn` on a company dividend: 11V. On a trust distribution: the AMMA's 13R is the figure reported; the tax fields of that fund year's distributions only check it, and a difference is flagged. They are never added on top of the AMMA.
  - `foreign` on a directly held foreign share: the whole dividend, grossed up by the tax (ITAA 1997 s 6-5(4)), goes at 20E and 20M instead of item 11, and the tax at 20O (s 770-10(1); ATO question 20 Parts E, F and H).
    - **Franked part:** only a New Zealand franking company can attach Australian franking (s 220-25). Its dividend goes at 20E and 20M with the rest, and the credit allowed (after the 45-day and related payments rules) at 20F, not 11U (Part G).
    - **Over $1,000 of foreign tax** in the year (statements' 20O plus directly held shares), the offset is capped at a limit worked out from the whole return (s 770-75(2); Part H Step 2).
      - Until the taxpayer answers, 20O is the tax paid, Needs review, with a Needs data item (`foreign_tax_over_limit`).
      - The answer, in Needs data or on the Summary, is "Claim $1,000" (the rest can't be claimed later) or a worked-out limit, saved per taxpayer and year in `Settings.foreignTaxClaim` with the foreign tax it was given for (`taxPaidAud`). 20O is then the answer, never more than the tax paid. It takes the status of the foreign tax it counts: Estimated if that is (a franking default, say), Needs review if that is (a non-AUD payment; see the foreign currency rule), otherwise confirmed.
      - If the year's foreign tax changes after the answer (a corrected payment or statement), the answer no longer applies. It stays saved with the amount it was given for, and applies again if the foreign tax returns to that amount (as saved details do when an activity's fingerprint matches again). While the year is still over $1,000, 20O goes back to Needs review and the item says the answer was for a different amount. Once the foreign tax the add-on knows of is $1,000 or less, it takes no limit to apply (s 770-75(2)(a)): 20O is the tax paid and the old answer is ignored. That is a fallback, not a finding on the return: with foreign tax on other income in the return (next point), the total can still be over $1,000, and the taxpayer works out the limit themselves. Changes elsewhere in the return, which the add-on can't see, are the taxpayer's to recheck.
      - Restore rejects a claim or tax paid below 0, and more than one claim for a taxpayer and year.
      - Only foreign tax the add-on knows of counts towards the $1,000; the item says foreign tax on other income in the return counts too. Non-AUD tax is used as entered (no conversion yet), and the item says so.
    - The label summary, the taxable income report and the income schedule (kind "Foreign dividend (20E, 20M; foreign tax paid counts towards 20O)") agree. The report's column is "Foreign tax paid" per holding (CSV `foreign_tax_paid`); only 20O takes the claim, and over $1,000 the report has a note saying so. Its franking credits include a statement's 20F, which 20E leaves out.
    - TFN withheld recorded on a foreign dividend still goes at 11V, a credit wherever the dividend goes.
    - On a trust distribution the FITO comes from the AMMA only.
  - `non_resident`: a foreign resident withholding credit (13A for trusts). Shown for completeness; v1 taxpayers are residents.
  - `none`: the field holds something else (for example a fee) and is ignored for tax labels.

### Status and source

- No free-text source. A holding has a **share registry** (who sends payment advices: Computershare, MUFG Corporate Markets, Automic, Boardroom, Other) and, for trusts, a **statement issuer** (Vanguard, Betashares, iShares, VanEck, SPDR, Global X, Magellan, Other), both picked from lists in Settings → Holdings.
- A payment's details record **where the figures came from** (`sourceDoc`): payment advice, holding statement, or "no statement yet". The status follows: an estimate is Estimated, a document is Confirmed. An optional document date replaces typed references. The source label is built from these, e.g. "Computershare · Payment advice · 31 Jan 2026".
- An AMMA is saved as Confirmed and downgraded to Needs review by the engine while any check fails.

### AMMA statements

Entered on the **Tax statements** tab: one card per trust holding per account, one row per year, showing payments, cash and whether the statement is entered.

- **The form follows the fund's own statement** (decided 20 Dec 2026; `statement-layouts.ts`). "Issued by" sets the sections, order and wording, so the figures are copied straight down the page. The figures themselves are the same for every fund.
  - **iShares, Betashares and Vanguard** have their own layouts, checked against real 2026 statements. Every other fund gets a **general** one with every box, and the other names funds use for the same line.
  - Betashares' capital gains come from its item 18 table under Part A, which has the totals (discounted gains grossed up), not the 12 lines in Part B.
  - Lines that look as if they belong but have no box get a "Not needed" note, such as "Other non-attributable amounts" and "Return of capital": they are cash that isn't income, which the AMIT cost base net amount is worked out from already.
  - **Changing the fund never loses or hides a figure:** one the new layout has no box for stays under "Other figures entered", and still counts.
  - The fund is saved with the holding, not the statement, and changes no saved figure.
- **Adding up:** a box takes amounts joined with + ("1.50 + 2.25"), shows the total and saves only that.
- The figures, whatever the layout:
  - Part A's labels, with 20F (Australian franking credits from a New Zealand franking company, from any issuer) and 19K (CFC income) left blank when the statement has no such line
  - then the Part B figures the engine needs (discounted and other-method gains, AMIT gross-up, total foreign income, net exempt income, gross cash, NANE, AMIT excess and shortfall, TFN and non-resident withholding, net cash)
  - then the payments it covers, pre-ticked by estimated year (the July payment belongs to the June period) and excluding payments on another statement.
- Linking a payment gives it the statement's FY, confirmed, so period ends are only needed for payments with no statement.

Checks, each within 5 cents:

- Net cash = gross cash − TFN withheld − non-resident withholding.
How discounted gains are shown is not asked: a gross-up amount means they are printed after the discount (Vanguard), a blank gross-up means they are printed before it. If the user misses a gross-up line, the 18A/18H checks fail.

- 18A = discounted gains after the discount + other method; 18H = discounted gains grossed up + other method.
- AMIT cost base net amount (ITAA 1997 s 104-107B): shortfall − excess = (13U + 13C + 18H + 19K + 20E + NANE) − 13Q − 20O − 20F − gross cash.
  - Net exempt income is not in it: only assessable and non-assessable non-exempt income raise the cost base (s 104-107E(2)).
  - 13C and 20E already include their offsets; 20F, Australian franking credits from a New Zealand franking company, is shown on any statement where the fund received them.
  - Some issuers print 20E with the credit inside (iShares: "Total foreign income"), others without. The total foreign income, the attribution total and this balance each add up only one way, which shows which layout it is (`nz-credit.ts`).
    - A sum that adds up neither way is taken as having a mistyped figure, and the others decide.
    - **Where they disagree** (decided 20 Dec 2026), the layout most of them support. When two disagree, the total foreign income gives way: it is one box, easily 20E typed again, where the others need many boxes to agree. The attribution total comes before the balance.
    - A 20F of a few cents is within the tolerance of both layouts: the nearer one is used, and it is never a disagreement.
    - "Included" is only read when 20E is at least 20F, since 20E can't contain a bigger credit.
  - The credit is never in 20O.
  - Not handled: an NZ supplementary dividend, which reduces the gross-up and offset (s 220-400, 220-405); statement figures are used as printed.
- Net cash = the linked Wealthfolio payments.
- Optional: total foreign income = 20E + 19K (+ 20F when printed apart from 20E).
- Optional: Part B Gross Amount, Attribution column = 13U + 13C + 18H + 19K + 20E + NANE + net exempt income (+ 20F when printed apart from 20E).
- When 20F is entered: 20F is no more than 20E. The credit comes with an NZ dividend, which is in 20E, and is a fraction of it, so this holds however 20E is printed.

**What a passing check confirms.**

- A figure is confirmed by a passing check only if a different value would have made it fail.
- 20F is the case that needs care, because the layout is read from the same sums: with 20F inside 20E, the total foreign income and the attribution total pass whatever 20F is, and only the AMIT balance confirms it
  - with 20F printed apart, the AMIT balance adds it and takes it off again, so only the total foreign income or the attribution total confirms it (Betashares prints only the first). The "20F is no more than 20E" check confirms nothing.
- The total foreign income is never confirmed by a layout read from it alone: that layout is the one that makes it add up. Its pass then clears neither it nor 20E, and it is among the red boxes when the attribution total or the AMIT balance fails. With a 20F of a few cents it adds up in either layout, so there its pass does confirm both.
- Where the other figures support the other layout, only the total foreign income is marked red, and the check says why, such as "Total foreign income looks like it leaves out 20F".

When a check fails, the figures it uses that no passing check confirms are marked in red (if none, all its figures), with the difference; a difference divisible by 9 cents is flagged as likely swapped digits.

- A blank 20F counts as one of those figures only where a left-out NZ franking credit could explain the gap: the AMIT balance's expected figure too high, or the attribution total above the sum, by more than 0 and no more than 20E (the credit comes with an NZ dividend in 20E). Amount fields have browser autofill turned off.

**Checks that could not run.** A check whose figures are blank is skipped, not passed, and listed under "Not checked" with what to enter.

- **What the list names:** only the figures still blank: the gross or net cash
  - the discounted or other method gains behind 18A or 18H
  - the attribution total, if the statement shows one (never asked for when the fund's layout has none)
  - the gross cash, or the AMIT excess or shortfall (0 if neither)
  - and, when 20F is entered but no check confirms it, whatever the check that would confirm it still needs (the AMIT balance's figures when 20E includes 20F, the total foreign income or the attribution total when 20F is printed apart, any of them while that can't be told).
- **Status:** blank is often right, so these are notes, not failures, and they don't make the statement Needs review, with one exception: a 20F that no passing check confirms makes 20E, 20M and 20F Needs review in the year's results, since a wrong 20F changes 20E on the return. (A failing check never counts as confirming 20F.)
- **Heading:** while any check is skipped it reads "The figures that could be checked add up", never "The figures add up".
- **When it shows:** as soon as any figure is entered, in Part A or Part B, even before a check can run, so every amber field has its line. Clicking a line goes to the first field it needs.
- **Saving:** Save needs only one figure, in either part: a statement can be all Part B (a distribution that is entirely a return of capital), and the user decides when it is complete.

**Amber for blank figures.**

- A blank field that a skipped check needs is outlined amber (label too) once the user has moved past it, meaning a field further down the form has a value; fields not reached yet stay plain, so nothing nags while a statement is being typed in. Reopening a saved statement shows them straight away.
- The excess and shortfall are one pair: a value in either, 0 included, satisfies both.
- Amber marks a figure that may be missing, red one that doesn't add up; red wins, and amber never blocks Save.

In the year's results:

- **CFC income (19K)** is shown on the Summary only when it isn't $0, and has its own column in the taxable income report (CSV `cfc_income_19K`), never added to 20E. Every fund's form has its box, since a fund can start to have some.
- **Labels:** 13U, 13C, 13Q, 13R, 13A, 19K, 20E, 20M, 20O and 20F (shown only when non-zero) are summed from the statements. 20E, 20M, 20O and 20F also take directly held foreign shares (see "Franking credits and dividends", `foreign`), and item 20 shows whenever there is a trust or a foreign share.
- **NZ franking credit:** 20E and 20M are always **without** the NZ franking credit, which goes at 20F only (ATO question 20 instructions, Part E: "Don't include any Australian franking credits from a New Zealand franking company … Show these amounts at Part G").
  - A statement whose 20E includes the credit has it taken off 20E and 20M, never below 0 (20M is net of foreign deductions and can be smaller than the credit; then 20M is Needs review, since how much of the credit it carries isn't on the statement).
  - One whose figures can't show either way leaves 20E and 20M Needs review (lines shown only when the taxpayer has trust holdings).
- **Capital gains:** trust capital gains enter the s 102-5 method statement grossed up (discounted gains discountable, other-method not), so the taxpayer's own losses and discount apply to them.
- **Franking credits:** 13Q and 20F count toward the $5,000 small shareholder threshold; the 13Q line takes the franking credit status only when 13Q is not $0.
- **Missing or changed statements:** trust payments in a year with no statement raise one "statement not entered" item per account, holding and year, and keep the trust labels Needs review, once the year has ended. A linked payment edited or deleted in Wealthfolio flags the statement.
- **Statements not issued yet** (decided 20 Dec 2026): a statement covers a whole income year, so it can't exist until the year ends. Up to and including 30 June, a payment with none is Estimated, not Needs review (`IncomeItem.statementNotDue`), and so are the trust labels, gains and reports reading it, since there is nothing to enter. No Needs data item is raised; the Tax statements tab says "Issued after 30 June" with the year, and the reports' notes say why the credits aren't counted. From 1 July it is asked for. Entering one early still works.
- **Cost base change not in Wealthfolio:** while a statement's AMIT excess or shortfall has no matching `RETURN_OF_CAPITAL` / `NOTIONAL_DISTRIBUTION` activity in Wealthfolio (same account and holding, same amount, dated in or after the year), sales of that holding after the year stay Needs review.

**Drafting the cost base change** (permission `activities.create`).

- **When offered:** the Tax statements row and the Needs data item offer "Draft cost base change" while a side is neither posted nor drafted. It is not created on save: the user asks for it.
- **What is created:** after a confirmation listing what will be added, the add-on creates one `ADJUSTMENT` per side: `NOTIONAL_DISTRIBUTION` for the shortfall, `RETURN_OF_CAPITAL` for the excess, for the statement's account and holding, dated the last day of the statement's year, in the currency of its payments, flagged for review when a draft, with a comment naming the statement and "Created by Australian Investor Toolkit" (true whether draft or approved; a record of where the figure came from, not advice).
- **Draft or posted:** DRAFT by default, or POSTED when Settings → Adding to Wealthfolio is "straight in" (`Settings.coreActivityStatus`, for people who don't want a second approval step).
- **Existing drafts:** DRAFT rows are loaded only to spot a draft already made (same matching as posted ones), so the button is not offered twice; the Needs data item then says to approve the draft on Wealthfolio's Activities page, where approving posts it. Drafts never count in any figure.
- **Not yet:** non-AMIT tax-deferred amounts are not drafted.

### 45-day holding period rule

- For each dividend, check that the units were held at risk for at least 45 days in the window from the day after purchase to 45 days after the ex-dividend date. For preference shares the requirement is 90 days and the window ends 90 days after the ex-dividend date. The purchase and sale days are excluded in both cases.
- Shares sold are matched last-in, first-out for this test, across all the taxpayer's substantially identical shares (not just the account the sale came from), as the ATO requires.
- If the taxpayer is an individual and their total franking credits for the year are $5,000 or less, the small shareholder exemption applies and failures are only shown as information (former ITAA 1936 s 160APHT(1): the taxpayer "is an individual" and the total "does not exceed $5000"). Super funds, companies and trusts don't get it.
- Needs the ex-dividend date; if Wealthfolio does not hold it, it is a field on the dividend annotation.
- **Related payments rule.** The small shareholder exemption waives only the holding period test, not the related payments rule (former ITAA 1936 Part IIIAA Div 1A, applied by ITAA 1997 s 207-145).
  - **The rule:** a taxpayer who makes, or is under an obligation to make, a related payment for a dividend (for example passing on its value under a derivative or securities lending arrangement) must pass the holding period test over the secondary qualification period (45 days either side of the ex-dividend date, 90 for preference shares) whatever their total credits.
  - **Where the answer comes from:** each franked dividend takes its related-payment status from the dividend annotation, or else from the taxpayer's yearly answer ("No related payments were made in FY …").
    - It is a fact about the year's return, not a setting, so it is asked where the franking credits are: in place on its Needs data item, and on the year's Summary card whenever the year has franking credits (stored with the settings, `relatedPaymentsDeclaration`).
  - **Made:** the holding period test applies with no small shareholder exemption, and a failure excludes the credit from assessable income and 11U.
  - **Unknown** (no annotation and no declaration): the credit stays Needs review.
  - **Not sure:** a payment marked "Not sure" stays Needs review whatever the year's answer, with its own Needs data item to change it on the payment.
- **Source.**
  - ITAA 1997 s 207-145(1)(a) refers to "Division 1A of former Part IIIAA" of ITAA 1936, which is no longer printed in the ITAA 1936 compilations (checked: compilations of 1 April and 1 October 2026).
  - The rules here follow the ATO's statement of them in *You and your shares 2026* ("Holding period rule", "Related payments rule", Examples 6 and 7) and ATO "Franking credit trading" ("Qualified person test"), which are the golden tests.
- **As built:**
  - **Whose units:** the test sees only the dividend taxpayer's own accounts, so units transferred to another taxpayer's account are no longer held.
  - **One pool:** all the taxpayer's units of the holding are one pool for qualification: every unit held at the start of the ex-dividend date (in any account, or on its way between accounts) is tested; a sale from any account takes the most recently acquired units; and the share of units that pass applies to the dividend.
  - **Accounts:** kept only to apply splits and transfers to the right units.
    - When a sale takes another account's newer units, the same number of the seller's units take that account's label, so every account still holds its real count.
    - A sale in the account units arrive in on the same day comes after the arrival, as in the parcels, so it can take them.
    - A transfer in that arrives with a different count from the transfer out scales the units (a split on the way), but only when the out leg found all its units.
  - **Purchase dates:** units transferred in with no purchase history are dated at the transfer, standing in for an earlier purchase, so a result that relies on them is Needs review until opening parcels are entered.
    - That includes a sale taking them, since with the real date it could have taken other units.
    - Once no units at all are left before the ex-date, earlier sales can't change which units are held on it, so they no longer count.
    - Opening parcels that don't add up to their transfer make the result Needs review, as the parcels are.
    - A pass relying on an estimated opening parcel date is Estimated.
  - **Counting days:** each unit's qualifying days are counted from the day after acquisition (the later of that and 45 days before the ex-date with a related payment) to the day before disposal, capped at 45 days after the ex-date.
    - Because counting starts at acquisition, shares held long enough before the ex-date pass whatever happens after: the rule is met once per purchase.
    - Units still held whose 45 days haven't run yet pass, Estimated, until they have.
  - **Result:** the credit on units that fail is left out of 11U (the franked amount stays in 11T; Example 6), and a part pass allows the credit on the passing units only (Example 7). The Income tab's Credit allowed column shows what goes in 11U, with the statement's credit under it when they differ.
  - **Missing data:** a missing ex-dividend date where the test applies is Needs review with a Needs data item; no units held on the ex-date is Needs review; a payment with no holding in Wealthfolio can't be tested and says so.
  - **Not modelled:** preference shares (90 days) and days of materially diminished risk (hedges, options); shares are taken as ordinary shares held at risk. Trust franking credits (13Q, 20F) over the threshold stay Needs review: for a widely held trust the rule applies to the units in the trust, which isn't built yet.
- **Threshold boundary.** Settled: exactly $5,000.00 qualifies.
  - Former ITAA 1936 s 160APHT(1)(b) says the total of the franking rebates "does not exceed $5000" (ITAA 1936 compilation of 1 July 2006, which still prints Division 1A).
  - A credit relying on the exemption is only as certain as the credit amounts in that total: while a statement with 13Q or 20F is in review, or a dividend's credit is estimated, the credit is Estimated (a statement in review with no franking credits doesn't count).
- A franking credit is reported as confirmed at 11U only when its related-payment status is "none" and it passes the holding period test or the small shareholder exemption applies, or when the status is "made" and it passes the test. A credit with a missing ex-dividend date, when the exemption does not apply, stays Needs review.

### Industry super Member Direct accounts

- Investments in a Member Direct option are owned by the super fund, which is the taxpayer. Nothing from them goes on the member's myTax return, so these accounts are left out of the label summary.
- Each such account is its own taxpayer of type `super_member_direct`, using complying super fund rules: 15% on income, a 33⅓% CGT discount (10% effective on gains held over 12 months), 0% in retirement phase, franking credits offset against the fund's tax, and no 2027 indexation or minimum tax.
- Purpose: estimate the tax the fund deducts and reconcile it with the fund's transaction statements. *Open:* confirm from the fund's PDS how it applies tax and credits franking within Member Direct.

### Foreign currency

Purchases and sales in a foreign currency are converted to AUD once (`foreign-currency.ts`, `convertTrades`), before anything is calculated, so parcels, capital gains and every report use the same amounts. The activities in Wealthfolio are never changed.

- **Law:** an amount relevant to a capital gain is translated at the exchange rate applicable at the time of the transaction or event (s 960-50(6) item 5), and each amount is translated before the gain is worked out (s 960-50(4)). The time is the trade date (s 109-5(2)). So the price, the amount and the brokerage of a trade are each converted at its trade date's rate.
- **Rate used:** the rate saved on the trade (`fxRate`) when its account is in AUD, since Wealthfolio's `fxRate` converts to the account's currency. Otherwise Wealthfolio's daily rate for the trade date, or the last one up to 7 days before it; never a later one.
- **Currencies:** any that Wealthfolio has a direct AUD rate for, either way round; not through a third currency. With both ways round, the direct rate is used on a day that has both. Pence, cents and similar quote units (GBp, GBX, ZAc, ILA, USX, KWF) count as parts of their currency, in any letter case as in Wealthfolio (except that GBP is pounds), and a rate saved on such a trade is for the whole unit (the pound), as Wealthfolio applies it. AUD matches in any letter case too, for trades, income, prices and accounts.

| Rate | Status |
| --- | --- |
| Saved on the trade, within 5% of Wealthfolio's rate for the day | Confirmed |
| Saved on the trade, more than 5% away (mistyped or upside down) | Needs review (`fx_rate_check`) |
| Saved on the trade, with no Wealthfolio rate to compare | Estimated |
| Wealthfolio's daily rate | Estimated |
| None | Needs review (`non_aud_currency`), amounts as entered |
| Any, for a trade before 1 July 2003 (s 960-50 applies from then: s 960-55(1), s 775-155) | Needs review (`fx_rate_check`) |

- **Record of the rate:** the rate and where it came from are shown on the parcel and the sale, and are in the notes of the CGT schedule and cost base register CSVs. The ATO doesn't prescribe a source, but the rate and its source need to be kept.
- **Reading the rates:** `exchangeRates.getAll` gives the pairs, and each pair's id is also the id of its price history (`quotes.getHistory`). A rate's day is its London day: Yahoo stamps each rate at midnight there, which is 23:00 UTC the day before in British summer time. Of two rates for one day, the one the user entered in Wealthfolio is used, otherwise the later one. `getRatesForDates` is not used: it falls back to the nearest rate of any age, or a later one, without saying so. If the rates can't be read, the add-on still loads and the trades stay as entered.
- **Prices** (`prices.ts`, `convertPrices`): the Performance and Unrealised CGT reports and the chart convert each foreign close at the rate for its own day, or the last one up to 7 days before it. An AUD close is used over a converted one on the same day. A converted value is never better than Estimated, and the report's notes name the rate. A price with no rate isn't used, so the holding is Needs review as if it had no price.
  - The 30 June 2027 values saved in Parcels are filled in from AUD closes only; for another holding the user enters the value.
- **Not converted yet:** dividends, interest and transfers from or to outside the user's accounts in a foreign currency (Needs review, see "Missing values" and income rules above).
- **Not worked out:** gains and losses on foreign currency itself (Division 775): holding and spending foreign cash (s 775-40), and the change in the rate between a trade and its payment, which can adjust the cost base or be its own CGT event (s 775-70, s 775-75).

### CGT changes from 1 July 2027

The changes are law: the [Treasury Laws Amendment (Tax Reform No. 1) Act 2026](https://www.legislation.gov.au/C2026A00049/asmade/2026-06-26/text/original/epub/OEBPS/document_1/document_1.html) (Act No. 49 of 2026, assented 26 June 2026), with the 30% rate imposed by the Income Tax Rates Amendment (Tax Reform No. 1) Act 2026 (Act No. 50 of 2026, also assented 26 June 2026).

- For each asset held at 30 June 2027, the eventual sale produces **two separate gains**: a deferred pre-2027 gain that keeps the discount, and a post-2027 gain that is indexed and counts toward a 30% minimum tax.
- Section references below are to ITAA 1997 as amended; items marked *open* still await an instrument or ATO form.
- Checked against the ITAA 1997 compilation of 1 October 2026 (Compilation No. 268), which incorporates Act No. 49 of 2026.

| Sale | Bought | Treatment |
| --- | --- | --- |
| Before 1 Jul 2027 | Any | Current rules: 50% discount after 12 months (33⅓% SMSF) |
| On or after 1 Jul 2027 | Before 1 Jul 2027, held 12+ months at sale | Deemed sale at 30 June 2027 value: deferred gain with discount + post-2027 indexed gain |
| On or after 1 Jul 2027 | Before 1 Jul 2027, held under 12 months at sale | No deemed sale; whole gain non-discount and not indexed |
| On or after 1 Jul 2027 | On or after 1 Jul 2027 | Indexed after 12 months; no discount; 30% minimum applies |
| Any | Before 20 Sep 1985 (pre-CGT) | Gain to 30 June 2027 disregarded; cost base resets to market value (s 112-175) |

**Pre-CGT assets (`cgt-1985.ts`).**

- Acquired before 20 September 1985 (s 149-10).
- Before 1 July 2027, the gain or loss on a sale is disregarded (s 104-10(5)(a)), as is the gain from a return of capital larger than the cost base (E4 s 104-71(7), E10 s 104-107A(4), G1 s 104-135(5)).
- Such a disposal shows a gain of $0 with a note; it keeps its status, since for listed shares and ETFs CGT event K6 doesn't happen (s 104-230(9)), and the note says when it can.
- From 1 July 2027, for every kind of taxpayer, s 112-175 deems a sale at market value just before 1 July 2027 (gain disregarded) and a reacquisition on 1 July 2027 for that amount: the gain counts from the 30 June 2027 value, and the discount and indexation count from 1 July 2027, as for a purchase that day.
- The unrealised report uses the 30 June 2027 value; a sale from 1 July 2027 in the parcels is Needs review, since the parcels still work its gain from the purchase cost.
- A K6 gain deferred from the deemed sale (s 112-180) is not worked out.
- When parcels are chosen by gain (maximise gain, minimise gain, minimise CGT), a pre-CGT parcel sold before 1 July 2027 scores $0, its pending E10 gain included, as it is reported.

**Deemed sale and reacquisition (Subdiv 112-E)**

- Individuals (s 112-155) and trusts (s 112-165) are treated as selling each asset just before 1 July 2027 at market value and reacquiring it just after. It applies only where the eventual sale would qualify for the discount, and not to new residential dwellings or affordable housing.
- The deemed gain or loss is deferred to the income year of the real sale (s 112-160, s 112-170).
- **Value:** market value just before 1 July 2027. For listed shares and ETFs the add-on uses the 30 June 2027 close from `quotes.getHistory`, saved as a Transition snapshot. Phase 2 uses the values.
  - **Built (Phase 1 capture):** Capital gains → Parcels lists every holding with a parcel held at the end of 30 June 2027 (still held, or sold from 1 July 2027), filtered by the accounts that held it that day (units on their way between the taxpayer's accounts are listed under the account they arrive in). Each holding without a value raises a Needs data item.
  - **Fill in closing prices:** from 1 July 2027, "Fill in closing prices from Wealthfolio" takes the last AUD close on or before 30 June 2027, no more than a week older. A holding whose prices can't be read gets a note, and the rest carry on. Quotes are read by their UTC day, as Wealthfolio stores them. Prices can't be typed while a lookup runs.
  - **Typed prices:** a price can also be typed in (manual); it is dated 30 June 2027.
  - **Unsaved entries:** the card keeps only unsaved entries, so a value saved elsewhere shows at once.
- **Alternative — not for listed shares or ETFs:** the Act lets the Minister set an apportioning method (s 112-185).
  - The exposure draft, the *Income Tax Assessment (Method for Apportioning Capital Gains and Capital Losses) Determination 2026* (Treasury consultation, Aug 2026), limits it to real property and assets without a readily ascertainable market value, and its explanatory material says listed shares are not covered.
  - So for listed shares and ETFs the 30 June 2027 close is the only valuation.
  - The draft method compounds the growth from purchase to sale evenly by day: daily rate = (proceeds ÷ first element of cost base)^(1 ÷ days held) − 1, and pre-2027 proceeds = first element × (1 + daily rate)^(days held to 30 June 2027).
  - The engine implements it only if unlisted holdings come into scope.

**Calculating the two gains**

1. **Deferred gain** = 30 June 2027 value − cost base at that date (AMIT and return-of-capital adjustments to 30 June 2027 included).
   - An AMIT adjustment counts on the last day of the fund year it belongs to (s 104-107B(4)), whenever it is posted, so a shortfall for the year ending 30 June 2027 posted in August is in the deferred gain.
   - The 30 June 2027 value is for the units held that day: a split since then is undone (each parcel keeps its splits).
   - The reset cost base takes later adjustments in full: a return of capital that the historical cost base stopped at nil (which the parcel keeps as `requestedAud`) still lowers the reset cost base by all of it.
   - Adjustments apply in date order, each stopping at nil: a reduction below nil is a gain when it happens, so a later increase starts from nil. Not indexed.
   - Discount applies if held 12 months, measured from purchase to the **actual sale date** (s 112-160(3)(c)).
2. **Post-2027 gain** = proceeds − indexed cost base, where the cost base starts at the 30 June 2027 value plus later adjustments. Indexation needs 12 months' ownership, counted from the original purchase (s 114-10(9)).
3. **Indexation factor** (s 960-275(1B)) = index number for the quarter of the sale ÷ index number for the quarter the expenditure was incurred (1 July 2027 for the reset cost base).
   - The index is the All Groups CPI, weighted average of the 8 capital cities, as first published by the ABS; after a rebase, only index numbers on the new reference period are used (s 960-280).
   - The factor is worked to 3 decimal places, rounding half up (s 960-275(5)), and nothing is indexed if it is 1 or less (s 960-270(2)).
   - Indexation is automatic: the election in s 114-5(2) covers only pre-1999 indexation.
   - The earliest denominator is the quarter starting 1 July 2027 (the September 2027 quarter), and each later addition to the cost base is indexed from its own quarter (Explanatory Memorandum).
4. **Losses are never indexed** (s 100-40(2)).
5. **Loss order is fixed by s 102-5 step 1:** deferred non-residential, deferred residential, non-residential, residential gains; the taxpayer chooses the order within a category. Carried-forward losses follow the same order (step 2), and the discount applies after losses (step 5). For shares and ETFs: deferred gains first, then post-2027 gains.

**30% minimum tax (Div 119)**

- Applies to resident individuals, including gains attributed through trusts. The base is residential and non-residential gains left after step 6 (s 119-5). Deferred gains are separate categories under s 102-6, so they are outside it.
- The minimum tax gap is 30% of the base less the extra basic tax the gain causes, rounded down to whole dollars (s 119-10(2)). It is worked out **before tax offsets**, so franking credits and other offsets do not reduce it.
- Exempt: anyone receiving a listed payment at any time in the year, such as Age Pension, Disability Support Pension, JobSeeker, Carer Payment, Family Tax Benefit or Parental Leave Pay (s 119-15).
- The add-on reports the base for each taxpayer and, with an optional taxable income input, estimates the gap.

**Entities**

- Individuals and trusts, including partnership shares: new rules. Foreign and temporary residents: no indexation.
- SMSFs: keep the 33⅓% discount with no end date (s 115-100(b)). Complying super funds, companies, life insurers and foreign or temporary residents are outside the new indexation regime (Bills Digest No. 67, 2025-26), so for SMSFs nothing changes.
- Companies: no discount now, no indexation added; unchanged.

**Trusts and ETFs**

- Capital gains distributed by a trust arrive already indexed by the trustee, so an individual beneficiary does not re-index; a company beneficiary reverses the indexation (s 115-215, s 115-225(4); EM JTS Trust example).
  - Trustees must give each beneficiary a statement categorising every gain as non-residential, residential, deferred non-residential or deferred residential (s 115-235), in a form the ATO has not yet published.
  - The EM says this does not duplicate existing MIT reporting, so ETF AMMA statements are expected to carry the gain classes.
- AMMA statements from FY 2027/28 will therefore carry these categories, so DistributionAnnotation capital gains get a category for each amount.
  - The Tax Reform No. 3 Bill (Schedule 4; passed both Houses 26 Nov 2026, awaiting assent) extends the rules to attribution managed investment trusts (AMITs, which most ETFs are): capital gains an AMIT attributes to members under s 276-80 count toward the member's 30% minimum tax, and a trust may choose not to index where no beneficiary is entitled to indexation (new s 110-36A).
  - It also exempts gains of testamentary trusts, deceased estates, special disability trusts and, in some cases, minors from the minimum tax, and pro-rates discount and indexation by days resident for part-year residents (Bills Digest No. 24, 2026-27).

**Pre-1999 indexation:** the frozen indexation for assets acquired before 21 September 1999 applies only to sales before 1 July 2027.

**Planning view:** for each open parcel, show its estimated deferred gain at today's price and, after 30 June 2027, the locked-in deferred gain and discount. Selling before 1 July 2027 versus holding is shown side by side.

## UI and screens

Two sidebar entries (decided 6 Dec 2026; the SDK takes a list of routes and sidebar links):
- **AU Investor** opens the add-on at `/addons/au-investor-toolkit/investor`, laid out as in Navigation below. It has its own path because Wealthfolio highlights every sidebar entry whose address the open page's address starts with: at `/addons/au-investor-toolkit` it would stay highlighted on AU Reports.
- **AU Reports** (chart icon) opens the same app on the reports, at `/addons/au-investor-toolkit/reports` (route `au-investor-reports`). It only reports (decided 13 Dec 2026): nothing is entered or set there, so it has no Needs data, Settings or main tabs.
  - **Top of the page:** no page header, like Wealthfolio's own pages. The first row has the reports (Performance, Taxable income, Sold securities, Unrealised CGT, Tax agent files) at the left and the filters straight after them, as on AU Investor, wrapping to the next line when there isn't room; it opens on Performance.
  - **Under that row:** the disclaimer as one line, and, while anything needs data, how many items with **Open in AU Investor**, which opens Needs data there. Missing data is still in sight on every report, but is fixed in AU Investor.
  - The app takes the page as a prop (`App page="reports"`), so both entries share the data, settings and toolbar, and keep the same taxpayer, year and filters chosen (see Taxpayers and filters).

One toolbar, below the tabs, holds every control that decides what a tab shows, broad to narrow: Taxpayer, Year, Account, Holding (see Taxpayers and filters). The year defaults to the latest completed year.

### Looks and works like Wealthfolio

Decided 20 Dec 2026. The add-on should feel like part of Wealthfolio, not a separate app inside it.

- **Use a `@wealthfolio/ui` component wherever one exists,** and copy the layout of the closest Wealthfolio page: Holdings for tables and phone lists, Activity for filters, the dashboard for charts.
- **Only classes in Wealthfolio's stylesheet do anything** (the add-on ships no CSS). It has the direction-neutral ones (`text-end`, `ms-auto`, `end-3`), not `text-right`, `ml-auto` or `right-3`.
- **Exceptions are listed here, with the reason:**
  - The year tick boxes (`YearTicksMenu.tsx`) use Wealthfolio's dropdown menu, not its filter picker: in the picker nothing ticked means everything, and here it means no years.
  - Column choices in a table last only while its screen is open: Wealthfolio's table saves them in browser storage, which it blocks in add-ons.

### Navigation

Laid out so it fits a phone without hiding anything, following common practice for tabs: a handful of main sections, one level of tabs, setup kept out of the main sections, and warnings in sight on every screen.

- **Three main tabs** on AU Investor: Summary, Capital gains, Income. Reports has its own sidebar entry, AU Reports. On a screen too narrow even for these, the bar scrolls sideways and no tab is squeezed.
- **A toggle inside a tab** with more than one view, underlined so it reads as a level below the main tabs: Capital gains has Gains | Parcels, Income has Payments | Tax statements. Each tab, and Settings, remembers the view last open in it.
- **In AU Investor's page header:** **Needs data**, with its count, so missing figures are flagged on every screen, and a Settings button (gear). Settings has Settings | Diagnostics. While either is open, no main tab is selected. Both are hidden while the statement editor is open (it replaces the tabs until Save or Cancel) and while a load error shows.
- Code: `src/ui/shared/sections.tsx`. The views keep their own names (`cgt`, `parcels`, `statements` …), so the toolbar rules below are per view.

### Taxpayers and filters

- **One tax return per taxpayer.**
  - Settings → Taxpayers lists the people (or later, entities) whose accounts are in this Wealthfolio profile
    - Settings → Accounts assigns each account to one of them or to "Not included in any tax return" (`taxpayerId: "excluded"`), whose activities are left out of every calculation (integrity checks still see them, so their saved details are not reported as orphaned).
    - Settings → Holdings lists only holdings in included accounts, and counts only their payments. When that leaves some out, the card says so. Their saved defaults are kept, and come back when one of their accounts is included again.
  - With more than one taxpayer, a taxpayer picker sits beside the year picker; every tab, the Needs data count, carried losses and the related payments answer follow it.
  - Issues not tied to an account (a holding without a type) show for every taxpayer.
- **A Wealthfolio profile per person** needs nothing: each profile is its own database with its own add-on storage.
- **One toolbar, below the tabs,** holds Taxpayer, Year, Account and Holding, in that order. A tab's toggle (Gains | Parcels, Payments | Tax statements) goes first on the same row.
  - **Layout:** a control that does not apply on a tab is dropped from the right end, so nothing to its left moves. It always shows (even with one taxpayer, account or holding) so the layout never changes, except on a phone (see Narrow screens) and on AU Reports, where the taxpayer shows only when there is more than one, to fit one row. The page header holds only Needs data and Settings (see Navigation), never a filter.
  - **Year per tab:** one year required on Summary, Capital gains, Income and Reports (except Performance, which has range buttons instead, and Unrealised CGT, held now); a tick box per year on Tax statements (default the chosen year) and Needs data (default All years); "Held now" on Parcels, as plain text in the same slot since there is nothing to choose.
  - **Ticking years** (decided 20 Dec 2026; `YearTicksMenu.tsx`, `year-ticks.ts`): an "All years" box ticks or unticks every year, and the closed control reads "All years", "FY 2025/26", "3 years" or "No years".
    - All years is kept as such, not as a list, so a year that appears later is included. With nothing ticked the list is empty and says no years are chosen.
    - Ticks belong to their tab: they never change the year the other tabs use. Tax statements follow that year until years are ticked there. Reset filters and a change of taxpayer go back to the defaults, as does a tab whose ticked years are all gone from the data. "Go to Tax statements" on a payment opens the payment's year.
    - A Needs data item with no year shows whatever is ticked, and a year that only an item is in can be ticked too.
  - **Controls:** Taxpayer and a single Year are Wealthfolio's `Select`; Account and Holding its `FacetedFilter`, as on its Activity page.
  - **Account and Holding** show on the list tabs (Capital gains, Income, Tax statements, Parcels, Needs data).
    - Any number can be picked, and none picked is all of them (decided 20 Dec 2026). Report headings and file names list up to three of each, then "and 2 more".
    - Holding lists what any of the chosen accounts has activity in, holdings since sold included, as Gains and Income still list them. The list is the same on Parcels, so moving there keeps the chosen holdings; ones that have been sold say they have no open parcels.
    - Changing the accounts leaves out holdings none of them has. They come back if an account that has them is picked while the holdings are left alone, so ticking accounts one at a time loses nothing. The choice is also checked wherever it is used (`possibleFilter`), so an impossible one is never applied on another tab or on AU Reports.
  - **Reset filters** appears when anything differs from the tab's default and restores it, years included.
  - **Kept for the session** (decided 13 Dec 2026): the taxpayer, year, Account and Holding filters and the Performance period are held outside the screens (`src/ui/shared/selection.ts`), because each sidebar entry mounts its own app. Moving between AU Investor and AU Reports keeps them, so a file saved in AU Reports is for the taxpayer and year just checked. They are not saved: restarting Wealthfolio or turning the add-on off goes back to the defaults. Changing taxpayer clears the Account and Holding filters.
  - **No toolbar:** Settings and Diagnostics. Settings covers the whole profile, and its per-taxpayer card (carried-forward losses) has its own taxpayer picker when there is more than one taxpayer.
- **Long tables** (decided 20 Dec 2026): Capital gains, Income, Parcels, Performance, Taxable income, Sold securities and Unrealised CGT all use Wealthfolio's `DataTable`, as its Holdings page does, through one wrapper (`src/ui/shared/RecordTable.tsx`).
  - **The page never scrolls sideways.** The table sits in a box no taller than the window; what doesn't fit scrolls inside the box, with the headings staying at its top.
  - **Columns** menu: every figure can be shown or hidden, except the name and the status. Performance starts with Capital returns and Foreign tax credits hidden while every amount in them is $0, so a hidden column never hides an amount by default. One that gains an amount, say over a longer period, comes into view; the filter, sorting and other columns stay as set.
  - **Status** filter, and headings that sort. The total is the first row and stays there. While the filter is on it adds up the rows shown and says so ("Total of 3 shown"); its status is theirs too.
  - Neither changes the CSV, which always has every row and column, nor the toolbar's filters, which also decide what the chart and the CSV cover.
  - A trust payment on Income has "-" for its franked, unfranked and credit amounts, with where they are under its name.

### Why a figure needs review

Decided 19 Dec 2026. Every **Needs review** on every screen is a button. It opens a panel, "Why this needs review", that lists each reason the figure needs review, with a way to where it is fixed. Confirmed and Estimated stay plain labels.

- **Everywhere:** figures in tables and lists, parcel and sale sheets, the Summary's labels, the reports and their totals, on AU Investor and AU Reports.
- **In a sentence** (`<StatusChip>`), Needs review opens the panel when a figure is behind it: the count of Needs data items on AU Reports opens the items, and the Performance chart's note under it covers every bar of "Where it came from" (a bar's own tip can't be pressed, so its status is a plain label), and its notes on holdings left out or with gaps open their missing prices or exchange rates (`performanceSeries` `priceReasons`). A sentence that explains what a status means (the disclaimer, the report descriptions) or what a figure will be once saved (the statement and opening parcel editors) has no figure behind it, so its chip stays a plain label.
- **Always the panel,** even with one reason, so a click always does the same thing and the reason is read before anything opens.
- **Each reason is one of:**

| Reason | Its button |
| --- | --- |
| A Needs data item (`Issue`) | Its fix, as in Needs data: the dividend editor, opening parcels, choosing parcels, the statement editor, Settings, or the question it asks. Opened from AU Reports, AU Investor opens on that fix. An item with no fix in the add-on opens Needs data on it. |
| A missing price | Wealthfolio's page for the holding (`/holdings/<assetId>`), where its prices are |
| A missing exchange rate | Wealthfolio's exchange rates, in its general settings |
| Something the add-on can't work out or doesn't do yet (the CGT rules from 1 July 2027, indexation, a foreign resident's discount to 8 May 2012, a 29 February purchase sold the day after the anniversary, foreign income) | None: the panel says what it is, so nothing looks like the user's to fix |

- **Totals and labels** list the reasons of the figures in them, each once per holding, grouped by holding: a missing price, a missing exchange rate and a note with nothing to fix name their holding (`assetId`) when they are about one. With more than 10, the panel shows the first 10 and **Show all** lists the rest in the panel, since some (a missing price) aren't Needs data items.
- **Opening a fix** closes the panel and any sheet it was opened from, so the fix isn't left behind them. In the dividend editor with unsaved changes, the panel says to save the payment first in place of each way to a fix, so nothing typed is lost and a fix never opens for a year worked out from a period end not saved.
- **A franking credit waiting on an answer** (related payments, an ex-dividend date) lists what it waits on, and a foreign currency too, since the credit is in that currency. Its other amount reasons stay with the amounts (11T). The chip's clicks and keys stay on the chip, so in a row that opens on a click (a parcel) pressing it opens only the panel.
- **Phone:** the panel opens as a sheet from the bottom of the screen. In a phone list, where the whole row is a button, the chip is drawn over the row rather than inside it, so pressing it opens the panel, not the row.
- **A 30 June 2027 value** still to record opens Parcels, where the 30 June 2027 card records it; Needs data now offers the same button.
- **Engine** (`review.ts`): a Needs review figure carries `reasons: ReviewReason[]` beside its status (`issue`, `no_price`, `no_rate` or `no_fix`), and `combine` replaces `worstStatus` wherever figures are combined, keeping the reasons of the inputs that need review, each once. Two reasons for one Needs data item are one: items are matched by the key Needs data lists them by (code, activity, saved detail, holding, account, year, taxpayer). The report notes stay as they are.
  - **Never without a reason:** every test runs with `src/engine/review-setup.ts`, which checks what `computeTax` and the report functions return and fails the test on any Needs review figure without a reason. Each status is checked against its own reasons field (`amountsStatus` against `amountsReasons`, `creditStatus`, `trustCreditStatus`, `acquisitionStatus` and `datesStatus` likewise), since a label or report reads that field alone.
  - **A new cause joins the reasons already there:** a parcel, sale, AMIT change or label that gains a cause keeps the reasons it had, and a sale that depends on several statements names each. Inputs (saved details, activities, Needs data items) aren't checked.
  - **Each figure its own reasons:** a payment's `reasons` cover its year, amounts and franking credit, and `amountsReasons` and `creditReasons` each cover one, so a label made of amounts (11T, 11S) or of credits (11U) lists only what is wrong with that figure. A credit names the item it waits on (`creditAwaits`: its ex-dividend date, its related payments answer, or the year's question only when the payment has no answer of its own) and the reasons from the 45-day test, such as a transfer in with no purchase history (`acquisitionReasons`).
  - **A payment's record date** is kept apart (`recordDates`), and only its row and editor add it in (`paymentReview`), so no income label takes it on.
  - **Saved details whose activity changed** carry their `annotation_stale` item as their reason while the calculations use them (`reviewIfStale`); it is never saved.
  - **New Needs data item:** a dividend whose saved franked and unfranked amounts don't add up to the cash plus tax taken out (`dividend_amounts_mismatch`) was Needs review with no item; it now has one, fixed in the dividend editor.
  - **Reports:** Performance and Unrealised CGT take the Needs data items (`issues`), to link a row to the items for its activities or its 30 June 2027 value; without them the reason is the row's note. A missing close is `no_rate` when Wealthfolio has a price in another currency that day but no exchange rate, otherwise `no_price`.
- **Code:** Needs data and the panel open fixes the same way.
  - `StatusChip` takes the figure's `reasons`; Needs review with reasons is `ReviewChip` (`src/ui/shared/ReviewPanel.tsx`), and without them, or outside the app shell, a plain label. Performance and Unrealised CGT get the Needs data items from the app shell. Opening parcel sets have their reasons from `openingSetReview`.
  - `src/ui/shared/fixes.ts` says which fix each Needs data item has (`fixesFor`, `groupFix`) and holds the item titles; `FixActions.tsx` draws its buttons (`IssueActions`) and in-place questions (`IssueQuestion`), and `useFixOpener.ts` opens a fix: the dividend editor, opening parcels, choosing parcels, the statement editor, Settings, or Needs data with every filter cleared and the item marked. The app shell provides them to every screen (`FixProvider`).
  - **On AU Reports** a fix opens AU Investor on it: the link (`openInvestorOn`) carries the fix, not only the view, and AU Investor opens it once its data has loaded, that one time. A fix made in place (a question, an AMIT draft, deleting saved details) opens Needs data on the item instead, as AU Reports has no data entry.

### Narrow screens

On a screen under 768px wide (Wealthfolio's own phone breakpoint, `useIsMobile`), the first screen shows content, not controls; wide screens are unchanged. Code: `src/ui/shared/narrow.ts` (the one check every phone layout uses), `ListRows.tsx`, and a `compact` toolbar in `filters.tsx`.

- **Lists instead of tables:** Capital gains, Income, Parcels (open parcels and opening parcels) and the four reports show one small card per item, as Wealthfolio's Holdings page does: the holding and the amount (gain, cash, cost base, units) first, then what else to scan (units, dates, account, discount) and the status.
  - A capital gain or payment opens in place to show the other columns and its button (Parcels sold, Edit); a parcel opens the parcel sheet, and an opening parcel set its editor, as selecting them does on a wide screen.
  - A report's card opens to every figure, including those hidden in its table, and the total is the first card.
- **No card frame or heading row:** the Capital gains total is a line above the list.
- **Toolbar:** the year stays in view; Account and Holding sit behind a **Filters** button that counts what is picked and opens a sheet from the bottom (`FilterSheet.tsx`), as on Wealthfolio's Holdings page. Reset filters stays in view whenever anything differs from the tab's default, years included, so a changed toolbar is always visible. The taxpayer picker shows only with more than one taxpayer.
- **Disclaimer:** one line, "Not tax or financial advice · Full notice", once the notice has been accepted (the first-run dialog, the full notice and the export footer are unchanged).
- **Page header:** the subtitle is left out, since it would be cut off.
- **Filters narrow lists, never totals.**
  - The Summary labels always cover the whole taxpayer, because carried losses, the CGT discount (s 102-5) and the $5,000 small shareholder threshold (former ITAA 1936 s 160APHT, applied by s 207-145) apply across all holdings.
  - A filtered Capital gains list shows the shown rows' gains less losses, labelled as before losses and the discount.
- **Joint accounts** are not split yet (`ownershipPct` stays 100); the user assigns a joint account to one person. Splitting by percentage is Phase 3.
- **Minors:** a child under 18 is a separate taxpayer. Their labels are correct, but the special rates for minors (ITAA 1936 Div 6AA) are not applied; Settings says so.
- Transfers between accounts: units leave the source account on the earlier of the two dates and arrive on the later, so a sale in the source account in between can't use them.
- Transfers between an included and an excluded account: the included side has no parcels from the other; the existing transfer handling applies.

| Page | Route | Purpose | Key elements |
| --- | --- | --- | --- |
| Dashboard | `/` | Year at a glance | Net capital gain, assessable dividends, franking credits, foreign offsets; Needs data count; Draft or Ready badge |
| Capital gains | `/cgt` | CGT register for the year | Table of sales with parcels used, held days, discount flag, gain, and how the parcels were chosen; **Parcels sold** on each sale chooses the portfolio default, a method or the parcels for that sale (see "Parcel management"); unrealised gains tab with discount-eligible dates not built |
| Income | `/income` | Dividends and distributions | Table per payment: record date, FY, cash or DRP, franked, unfranked, credit, withholding, source, status; inline edit of the annotation; 45-day result column. A trust payment says where its amounts are (on the annual tax statement, not issued yet, or not entered) instead of showing $0.00 |
| Needs data | `/inbox` | Everything blocking a confirmed report | Grouped by type: dividends without franking, transfers without opening parcels, ETFs without AMMA for the year, stale or orphaned annotations, AMMA statements that do not reconcile, trust distributions without a distribution period end, AMMA adjustment drafts not yet posted. Every label that is Needs review has an item saying why, including year-level reasons: a year with franking credits and no related payments answer (answered in place, with the same checkbox the Summary shows), trust franking credits over $5,000 (45-day rule not checked for trust units), and a statement whose 20F no check confirms (Open goes to the statement) |
| Reports | `/reports` | Exports | Four CSV files: tax return label summary, CGT schedule, income schedule, cost base register (JSON not built) |
| Settings | `/settings` | Configuration and data | Entity type per account, which parcels a sale uses by default (per taxpayer, from the day it is changed), per-asset defaults, carried-forward losses, backup and restore, disclaimer |

**Flows**

1. **First run** (on AU Reports, accepting the notice opens Settings in AU Investor): disclaimer acknowledgement → choose entity type for each account → enter prior-year carried-forward losses → Needs data inbox.
2. **Fix a dividend:** inbox item → side panel with the dividend from Wealthfolio (read-only) and the annotation form (franked, unfranked, credit, ex-date) → Save marks it Confirmed.
3. **AMMA import:** Income → Enter AMMA (a form laid out like the statement) → match rows to assets and distributions → preview of income and cost base changes → confirm.
4. **Choose parcels for a sale:** Capital gains → sale row → Parcels sold → a method or the parcels, with the sale's gain shown → Save as Parcel selection (or back to the portfolio default).

**States**

- Every figure carries a status chip: Confirmed, Estimated, Needs review.
- A year with any Estimated or Needs review item shows a **Draft** badge and "DRAFT" on its exports.
- **Matching an existing adjustment:** before drafting, the add-on searches core for an existing adjustment that could be the same one (imported history often already contains it): same account and asset, same subtype, same amount to the cent, dated in or soon after the statement's fund year, POSTED or DRAFT.
  - A single candidate is shown for the user to confirm and is linked in `coreActivityIds` instead of drafting a duplicate; several candidates or a near miss keep the AMMA at Needs review until the user picks one or chooses to create a new draft.
  - An adjustment already linked to another AMMA is never reused.
  - **Built:** a matching activity must be an `ADJUSTMENT`, dated from the start of the statement's year to 6 months after its end; statements are matched oldest year first and each activity counts for one statement only.
    - A statement with both an excess and a shortfall fails a check, since the AMIT cost base net amount is one net figure under s 104-107B, and drafts nothing.
    - A failed create refreshes, so a retry never repeats a side already created.
- **Sales dated before the adjustment:** a sale after the statement's year that is dated before the matched adjustment still takes its share of the change (see "As built" under AMIT cost base adjustments), so the adjustment's date in Wealthfolio doesn't need to change.
- **From FY 2027/28:** trust capital gains are not discounted and are Needs review, like sales from 1 July 2027.
- **13Q and 20F** follow the company franking rules, and both count toward the $5,000 threshold (Part 3-6 applies to an NZ franking company as if it were an Australian resident, ITAA 1997 s 220-25, so its credits are grossed up and give a tax offset through a trust under s 207-35 and 207-45, subject to the qualified person rules in s 207-145 and 207-150): above the $5,000 threshold, or without a related payments declaration, it is Needs review.
- **Missing or unfinished statements:** while a trust payment has no statement, 18H, 18A and 18V are Needs review too, and so is the loss carried into the next year, since the missing gains could use it up. The same applies while any of the year's statements is in review (for example its figures don't add up).
- **One statement per payment:** a payment covers one statement only; if a restored backup links one payment to two statements, both are Needs review with an item to untick it on the wrong one.
- **Re-saving an AMMA with linked adjustments.** For each subtype the add-on compares the amount the statement now requires with the total of its linked adjustments that are not VOID.
  - **Equal** (including an unchanged re-save): nothing is drafted and the links stay.
  - **Different:** the AMMA goes to Needs review.
    - The user either edits the linked activity in Wealthfolio to the corrected amount, or voids it, after which the add-on drafts a fresh adjustment for the full corrected amount.
    - Core then recalculates the cost base and any excess gain from the corrected original.
    - The holding's CGT results cannot be confirmed until the linked adjustments equal the corrected amount, so the cost base never carries the old and new amounts together.
  - **Why no partial correction:** the add-on never drafts one for the difference, because a later opposite-subtype entry would not undo the original: a reduction that exceeded the cost base has already produced a gain in core, and the per-subtype comparison would keep seeing the original amount.
- A CGT result for a holding with an AMMA adjustment not yet posted in Wealthfolio stays Needs review, and the year cannot be marked confirmed: sales are never reported from an unadjusted cost base.
- Stale annotation (activity changed in Wealthfolio since it was saved): amber row, "Activity changed, check this" with a link to the activity.
- Orphaned annotation (activity deleted): listed in the inbox with Delete or Keep.
- Loading and calculation errors (for example `getHoldings` failing while Wealthfolio recalculates) show a retry banner, never stale numbers.

**When the tax rules are reviewed:**

- update `RULES_REVIEWED` in `src/ui/shared/bits.tsx` (the review date and the financial year the rules cover) in the same change, so the disclaimer's "Tax rules last reviewed" line stays true.
- A new date alone does not bump `DISCLAIMER_VERSION`, because what the user agrees to is unchanged; any change to the disclaimer's other wording does.

**Disclaimer placement:** first-run acknowledgement dialog, a one-line banner on every page (plain text on AU Reports, under its filters), footer on every export, full text in Settings.

- **Banner:** reads "Not tax or financial advice. Check every figure against your statements and a registered tax agent before you lodge. · Full notice". "Full notice" opens the notice in a dialog, word for word as in the first-run dialog (same title and text), ending "You accepted this on 29 Nov 2026 (notice v5)." with the date and text version from the acceptance record.
- **The text (version 5) says:**
  - general information only from a free tool;
  - the authors are not registered tax agents (TPB) and hold no AFS licence;
  - not tax or financial product advice;
  - no lodging or sending anything to the ATO;
  - not affiliated with or endorsed by the ATO;
  - personal circumstances not considered and no buy/sell/hold recommendations;
  - figures only as good as the data and the rules as written, with the date the tax rules were last reviewed and the financial year (`RULES_REVIEWED` in `src/ui/shared/bits.tsx`, update it with each rules review);
  - what each status means;
  - the user is legally responsible for their return, should check every figure and get advice from a registered tax agent (registration checkable at tpb.gov.au);
  - provided as is without warranty, liability excluded to the extent the law allows.
- **Acceptance:** once per text version (`DISCLAIMER_VERSION`, 5 since the rename to Australian Investor Toolkit), recorded with its date and shown in Settings; there is no periodic re-prompt, because the banner and export footer keep the reminder in view.

**Look:** built with `@wealthfolio/ui` components and the host theme, so it matches Wealthfolio. Charts use host-provided recharts.

## Reports and exports

Every report covers one financial year per taxpayer and exports through `files.openSaveDialog` as CSV, with the disclaimer footer, the rules applied and the count of unconfirmed items.

**As built (AU Reports):** four CSV files per taxpayer and year:

- **Files:** label summary (with the s 102-5 method statement lines), CGT schedule, income schedule (with the credit allowed after the holding period rule, the 45-day result, and TFN, foreign and non-resident withholding in their own columns) and cost base register (parcels held now).
- **Header:** the first row names the report, taxpayer and year.
  - While any figure in the file is not Confirmed, the second row reads "DRAFT - N figures in this file not Confirmed. Do not lodge from this file as it is."; when the file's own rows are all Confirmed but the year isn't, it reads "DRAFT - other figures for this year are not Confirmed (see Needs data)."
- **Footer:** each file ends with the export date, the year's Needs data count, the disclaimer, and the date the tax rules were last reviewed (`RULES_REVIEWED`).
- **Formula guard:** text cells a spreadsheet would read as a formula (starting =, +, - or @) get a leading apostrophe, since account names are typed by users.
- **Not built yet:** one column per holding in the label summary, and JSON export.

### Tax return label summary (individual)

Label codes change from year to year; the mapping is a versioned table in the add-on, checked against the ATO individual tax return instructions for each new year.

| Label | Meaning | Source in the engine |
| --- | --- | --- |
| 10L | Gross interest | INTEREST activities |
| 11S | Unfranked dividends | Dividend annotations, unfranked |
| 11T | Franked dividends | Dividend annotations, franked |
| 11U | Franking credits | Dividend annotations, credit (after the 45-day and related payments rules) |
| 11V | TFN amounts withheld from dividends | Dividend annotations; the activity tax field when it means `tfn` |
| D7 | Interest deductions | Interest and fee activities tagged as investment expenses |
| 13U, 13C, 13Q | Trust income excl. capital gains, franked distributions, franking credits | AMMA components |
| 18H | Total current year capital gains | CGT events + grossed-up trust gains |
| 18A | Net capital gain | Gain calculation step 3 |
| 18V | Net capital losses carried forward | Gain calculation step 5 |
| 20E, 20M | Foreign source income | AMMA foreign income, foreign dividends |
| 20O | Foreign income tax offset | AMMA FITO; plus the activity tax field on directly held foreign shares when it means `foreign` |
| 10M | TFN amounts withheld from gross interest | INTEREST activities, tax field |
| D8 | Dividend deductions | FEE activities tagged as investment expenses |
| 13R, 13A | Trust TFN credit, foreign resident withholding credit | AMMA income.l13R, l13A (activity tax fields check 13R, never add to it) |
| 19K | CFC income | AMMA 19K, shown when not $0 |
| 20F | Australian franking credits from a NZ company | AMMA foreign.l20F |

The summary shows one column per holding plus a total. ETF distributions are entered on myTax's **managed fund distributions** screen, not trust distributions; the report labels each holding with the screen it belongs on.

### Other reports

- **CGT schedule:** one row per parcel consumed — asset, acquired, disposed, units, cost base, proceeds, gain, discount method, matching method.
- **Income schedule:** one row per payment — date, asset, cash, franked, unfranked, credit, withholding, 45-day result, status.
- **Unrealised gains:** open parcels with cost base, market value, gain, the date each becomes discount-eligible, and from 30 June 2027 the locked-in pre-2027 gain. Built as the Unrealised CGT portfolio report (below), with the deferred pre-2027 gain from 1 July 2027 but without CPI indexation until Phase 2.
- **Cost base register:** per asset, parcels with every AMIT and return-of-capital adjustment applied, and the first day a sale of each gets the discount (`discount_eligible_from`).

### Portfolio reports

**As built (AU Reports, alongside "Tax agent files"):**

- four reports for following the portfolio and checking its figures.
- Each shows on screen as a table with a total row and saves as CSV with the disclaimer footer.
- They follow the toolbar's taxpayer, year, account and holding filters (the tax agent files always cover the whole taxpayer, so they offer no Account or Holding filter).
- Engine: `performance.ts`, `unrealised.ts`, `taxable-income.ts`, `sold-securities.ts`; CSV: `reports-portfolio.ts`.

- **Performance report** (`performanceReport`): per holding, over the range chosen with the range buttons above its chart, ending today (decided 6 Dec 2026: one period control for the chart and the table).
  - The toolbar's Year slot follows the report shown: hidden on Performance (its range buttons are the period control), "Held now" on Unrealised CGT, and one year on the others.
  - Capital gain = end value - start value - purchases + sale proceeds + cash returns of capital.
    - Purchases include brokerage and DRP shares; proceeds are after brokerage; a transfer between two of the user's accounts counts as neither.
    - Cash returns of capital are `DIVIDEND` activities with subtype `RETURN_OF_CAPITAL`.
    - AMIT cost base changes (`ADJUSTMENT` activities) stay out: they change the tax cost base, not what was paid or received.
  - Dividends: cash paid in the period, placed by payment date (not by the tax year of the distribution period), DRP included, returns of capital excluded.
  - Franking credits: for a company, the full credit entered on the payment (not the credit allowed after the 45-day rule); for a trust or ETF, the annual tax statement's 13Q plus 20F (Australian franking credits from a New Zealand franking company, s 220-25, s 220-30; ATO question 20 Part G), spread over the statement's payments by their cash.
  - Foreign tax credits: tax paid overseas on the income, which comes back as the foreign income tax offset (ATO question 20 Part H). For a company, the foreign tax withheld from the payment; for a trust or ETF, the statement's 20O, spread the same way.
  - A payment no statement covers yet gets $0 of both credits and is Needs review, since its credits arrive on a later statement (Estimated while that statement can't have been issued yet).
  - Units are counted per account and holding (a split applies to its own account's units), in the parcels' order and dates (`activity-order.ts`: a paired transfer leaves on the earlier of its two dates and arrives on the later; on one day, additions, cost changes, splits, sales, transfers out, transfers in), then added up per holding, so they agree with Capital gains → Parcels.
    - A sale or transfer out of more units than the account holds is Needs review, since the history before it is incomplete; selling every unit is not.
  - Prices are read only for holdings traded by the end of the period, four requests at a time.
  - Values use the last close on or before the date, at most 7 days old (`closeOn`), in AUD or converted to it (see "Foreign currency"); without one the holding is valued at $0 and is Needs review. Purchases and sales in another currency are in AUD with the status of their exchange rate (see "Foreign currency"); one with no rate is Needs review.
  - Total return = capital gain + dividends + franking credits + foreign tax credits: every tax credit paid for the investor counts, as each comes back as a tax offset. Each is also shown as a percentage of start value plus purchases; annualised returns are Phase 3.
  - **Chart** (`performanceSeries`, `src/ui/reports/PerformanceChart.tsx`), above the table, for the holdings the Account and Holding filters leave:
    - **Range buttons:** 1M, 3M, 6M, FY (financial year to date), 1Y (the default), 5Y and All (since the first purchase or other event the report counts, not an earlier cash deposit), ending today. The choice is kept while other screens are open. They set the period for the chart and the table, and the report's title names it ("Performance - past year").
    - **Points:** the report's totals worked out at up to 120 evenly spaced dates (`chartDates`), so the last point is the table's figures for the same period (less any holding left out, see Missing prices). A dated range starts from the value at the close before its first day, and that day is its first point, so the return starts at $0 and a one-day range (FY on 1 July) still has two points. Activities are paired and ordered, and prices sorted, once for all the points (`preparePerformance`).
    - **No holdings** in the range: a message instead of a chart and $0 figures.
    - **Missing prices** (decided 13 Dec 2026): missing prices never show as a gain or loss, and never hide the rest of the portfolio. Each case is named above the chart as Needs review.
      - **Left out:** a holding with no price for its start value or on the last date, or on more than a fifth of the dates it is held, is left out of the chart and its figures, its purchases and income included. It doesn't set where All starts either: that is the first purchase of the holdings drawn. The table still includes it, so the two differ by that holding.
      - **Gaps:** a holding missing fewer dates stays in, and the chart breaks on those dates (only money put in is drawn). If the gaps would leave nothing to draw, every holding with a gap is left out instead.
      - **No holding left to draw:** a message replaces the chart and its figures.
    - **Layout** (decided 13 Dec 2026): like Wealthfolio's own dashboard, above the table's card rather than inside it. The figure the view is about comes first (total return or market value, with the return as a percentage of start value plus purchases), then the plot across the full width of the page and about half the window's height (`PerformancePlot.tsx`), the range buttons centred under it, the legend, and the figures in one row (two columns on a phone).
    - **Return view** (default): total return as a line with a soft fill, in the theme's gain colour above zero and its loss colour below, on its own: a dashed line for capital gain alone ran nearly parallel to it and was removed (20 Dec 2026).
    - **Where it came from** (decided 20 Dec 2026; `performanceChanges`, `PerformanceBars.tsx`): a bar for each month, or for each financial year when the range is longer than a year, stacked into capital gain, dividends and tax credits, with losses below zero.
      - Each bar is the difference between the report's figures at its two ends, so the bars add up to the figures under the chart. Its status is the less certain of the two ends', with their reasons.
      - The first and last bars can cover part of a month or year; pointing at one says which days.
      - A period ending on a date with no price for a holding is joined to the next, so no false loss or gain shows.
      - Screen readers get the same figures as a table.
    - **Value view:** market value as a line with a soft fill, value plus dividends and tax credits as a line, and the money put in (start value + purchases - sale proceeds - capital returns) as a dashed line, named on the chart itself. Reinvested dividends (DRP shares) are left out of the last two: they are not new money, and the market value already holds them. The gap between those two is the total return, to within a cent or so per holding: each figure is rounded on its own, as in the table.
    - **Pointing at a date** shows every figure for it, dividends and tax credits included.
    - **Axes** (`chart-axis.ts`): round dollar amounts inside the plot, above faint gridlines, with enough decimals that no two read the same, and each month named once. The return views always show zero.
    - **Figures under the chart:** money put in, market value, capital gain, dividends, tax credits and total return at the end of the range, with the status when it isn't confirmed. Cost base and unrealised gain stay in the Unrealised CGT report.
    - **Colours:** Wealthfolio's theme variables, so the chart follows the theme and the user's choice of gain and loss colours: `--gain` and `--loss` for the return, `--investments` (the dashboard's own line) for market value, `--chart-7` for value plus income, `--muted-foreground` for the dashed line, and `--chart-1` to `--chart-3` for the bars' parts. Colour is never the only cue: a loss is below the zero line, the comparison line is dashed, and dividends and tax credits have lines across them.
    - **How the figures are worked out** is explained under the table, so the chart comes first.
- **Taxable income report** (`taxableIncomeReport`): one financial year per holding.
  - Companies: cash, franked, unfranked, the credit allowed after the 45-day rule, TFN withheld, foreign tax.
  - A company dividend with foreign tax taken out (a directly held foreign share) is foreign income at 20E, not an unfranked amount. Foreign tax is shown as tax paid. Over $1,000 for the year, a note says either to answer the claim question or, once answered, that 20O is the amount claimed.
  - Trusts and ETFs: cash plus the statement's 13U, 13C, 13Q, 13R, 18H, 20E (without a NZ franking credit it included), 20O and the AMIT excess and shortfall. 20F is added to the franking credits, and like 13Q makes the row no more certain than the trust credit status.
  - Statements are checked per account and holding: a trust paid in the year in an account with no statement for it is Needs review, and the tax taken from those payments is shown as TFN withheld (with a note) until the statement gives 13R.
- **Sold securities report** (`soldSecuritiesReport`): one row per CGT event (a sale, or an E10 line made at a sale, kept apart per sale and date) (the CGT schedule has one per parcel): date, holding, account, units, parcels, proceeds, cost base, gain that gets the discount, gain that doesn't, loss, matching method.
  - The columns follow the discount, not the holding period: from 1 July 2027 a parcel held 12 months gets none on the sale line (the deemed sale decides it).
  - Its totals agree with the CGT method statement before losses and the discount; trust capital gains are in the taxable income report.
- **Unrealised CGT report** (`unrealisedReport`): each parcel held now at today's price: cost base (AMIT changes applied), market value, gain, the first day a sale gets the discount, and the estimated taxable gain if sold on the date, before capital losses from other parcels.
  - Every figure is at least Estimated, and no more certain than the parcel's cost base adjustments.
  - Which rules apply (`cgt-2027.ts`, following "CGT changes from 1 July 2027"):
  - **Before 1 July 2027, and always for super funds and companies:** the taxpayer's discount (50% individuals and trusts, 33⅓% super funds, none for companies) on a gain held 12 months or more.
    - A foreign-resident individual gets none (s 115-105); a parcel they bought by 8 May 2012 is Needs review, since part of its discount survives (s 115-115) and needs the 8 May 2012 value. Parcels with units below `UNIT_EPSILON` count as sold.
  - **From 1 July 2027, individual or trust, bought before then and held 12 months or more:** the deemed sale at 30 June 2027 (Subdiv 112-E).
    - The 30 June 2027 value is the one saved in Capital gains → Parcels, else the last close on or before 30 June 2027 (at most 7 days old); without either the row is Needs review with no discount.
    - Deferred gain = 30 June 2027 value - cost base at that date; post-2027 gain = value now - (30 June 2027 value + later cost base adjustments).
    - Losses go to the deferred gain first, then the post-2027 gain (s 102-5 step 1); the discount applies to what is left of the deferred gain.
  - **Bought before 1 July 2027, held under 12 months:** no deemed sale; the whole gain, with no discount and no indexation.
  - **Bought from 1 July 2027:** no discount.
  - **Pre-CGT (bought before 20 September 1985), any taxpayer:** before 1 July 2027 the estimated taxable gain is $0; from then it is value now - (30 June 2027 value + later cost base adjustments), with the discount (super funds only) and indexation counted from 1 July 2027 (s 112-175; see "Pre-CGT assets").
    - Without a 30 June 2027 value the row is Needs review, and its discount column says it needs that value. Every pre-CGT row notes when CGT event K6 could apply.
  - The discount column says "None" for a deemed sale when the taxpayer gets no discount (a foreign resident).
  - **Indexation (Phase 2):** a post-2027 gain that indexation would reduce (individuals and trusts that are not foreign residents, after the quarter starting 1 July 2027 for a deemed sale, or after 12 months for a purchase from 1 July 2027) is shown unindexed and marked Needs review. Losses are never indexed.
  - The CSV adds the rules applied, the deferred gain and the post-2027 gain. Its footer says the 2027 rules are applied except indexation, in place of the tax files' line that they are not.
- **CSV:** taxable income and sold securities use the tax files' header (DRAFT while unconfirmed) and footer, and file names `au-tax-<taxpayer>-fy<year>-taxable-income.csv` and `-sold-securities.csv`.
  - With an Account or Holding filter on, the header names the filter, a FILTERED row says the file is not the whole year and must not be lodged from, and the file name ends `-filtered-<filter>`. "Today" for every report is the date in the portfolio's time zone.
  - Price history is read again when Wealthfolio reports a portfolio update (a market data refresh included).
  - Performance and unrealised CGT are not tax-return files: their second row reads "Portfolio report - not for lodging", and they are named `au-portfolio-<scope>-performance-<start or since-first-purchase>-<end>.csv` and `-unrealised-cgt-<date>.csv`.

### AMMA cash reconciliation

Each AMMA statement is checked by adding its attributed components back to the net cash received.

- Statement capital gains means the fund's own attributed gains on that statement (discounted gains after the discount plus other-method gains), not the taxpayer's 18A, which is after personal losses.
- Amounts withheld (TFN and non-resident withholding) are subtracted because they were never paid in cash.
- For an AMIT, tax-deferred cash is already inside the AMIT excess, so it is not added again; for a non-AMIT, tax-deferred amounts and returns of capital are added directly. Each tax-deferred dollar enters the formula once.
- A variance over $0.02 marks the statement Needs review with a likely cause; it catches transcription errors such as a misplaced decimal or an amount under the wrong label.

```latex
\text{net cash} = 13U + 13C - 13Q + \text{statement capital gains} + \text{AMIT gross-up} + 20E - 20O - 20F_{\text{if in 20E}} + \text{NANE and exempt} + \begin{cases} \text{AMIT excess} - \text{AMIT shortfall} & \text{AMIT} \\ \text{tax-deferred} + \text{return of capital} & \text{non-AMIT} \end{cases} - \text{TFN withheld} - \text{non-resident withholding}
```

| Status | Meaning |
| --- | --- |
| OK | Variance within $0.02 (fund rounding) |
| Check | Variance over $0.02; likely cause shown (missing NANE, grossed-up flag, NZ credit flag, typo) |
| No data | Distributions received for the FY but no AMMA statement entered |

### CGT schedule CSV columns

```csv
fy,account,symbol,parcel_id,acquired,disposed,units,cost_base_aud,proceeds_aud,gain_aud,held_days,discount_eligible,matching,status
2026,CommSec,VAS.AX,p_0193,2023-08-14,2025-11-03,120,10876.40,12455.20,1578.80,812,true,FIFO,Confirmed
```

## Testing, phasing and risks

### Testing

- **Organised by feature, not by review.** Each test file covers one area (parcels, income, AMIT adjustments, foreign currency, storage, screens…); a fix found in a review gets its test in that area's file, named for the behaviour, never for the review or PR.
- **Engine unit tests (Vitest):** one fixture per rule:
  - FIFO, specific identification, 12-month boundary (day 365 vs 366), loss ordering, carried losses, split, DRP, transfer, return of capital exceeding cost base, franking gross-up, tax field as TFN / foreign / unknown (unknown maps to no label), 45-day pass/fail, small shareholder exemption, related payment made / none / unknown, AMIT excess and tax-deferred on AMIT vs non-AMIT statements, AMIT share applied before a mid-year sale, cash reconciliation with tax-deferred counted once, matching an existing core adjustment, corrected AMMA (unchanged re-save drafts nothing; changed amount goes to Needs review), post-1 July 2027 sale gated in Phase 1.
- **ATO worked examples:** encode the examples from the ATO's *Guide to capital gains tax* and *You and your shares* as golden tests, plus the Explanatory Memorandum's 2027 examples: Otis (deferred $20,000 plus a post-2027 indexed gain), XYZ trust (deferred $80,000 discount gain plus $100,000 indexed gain), JTS Trust (company beneficiary reverses indexation) and Asher (seven-step method statement, net capital gain $792,000).
- **Reconciliation:** for each account, the add-on's open cost base must equal core's `Holding.costBasis` when matching is `fifo_account`; differences are shown on the dashboard.
- **Real-year check:** before relying on the add-on, reconcile at least one full year against an independent source: broker or registry tax statements, an accountant-prepared return, or another tracker.
- **Sandbox tests:** use the repo's addon-sandbox Playwright config to check permissions and storage limits.

### Phasing

1. **Phase 0 — Spike (2 days):** scaffold, read all activities, confirm field shapes on real data, test whether UI edits keep `metadata.addons`.
2. **Phase 1 — MVP (built 30 November 2026, version 0.2.0; complete in 1.0.0):**
   - 30 June 2027 snapshot capture (must ship before July 2027)
   - settings, dividend annotations with period ends, record dates and per-asset defaults, FY by distribution period, record-date-weighted AMIT apportionment, full AMMA annotations with cash reconciliation, DRAFT `RETURN_OF_CAPITAL` / `NOTIONAL_DISTRIBUTION` activities created when an AMMA is saved (after matching existing core adjustments, see below), parcels (FIFO per account), discount, losses, 45-day holding period rule with the small shareholder exemption, FY income and CGT reports, label summary, CSV export, backup/restore, disclaimer.
3. **Phase 2:** split-gain calculation with CPI indexation and minimum tax estimate, AMMA PDF import if manual entry proves slow; reconciliation view. (Specific identification and the default matching methods are built: see "Parcel management".)
   - Phase 1 does not apply the CGT rules that start on 1 July 2027.
   - Any sale on or after that date, and every report for FY 2027/28 onward, stays Needs review with "requires post-2027 CGT rules" and cannot be confirmed or exported as final until Phase 2 ships; no discount is applied to such a sale in the meantime.
   - Phase 2 must ship before FY 2027/28 returns are due.
4. **Phase 3:** foreign income in AUD (purchases, sales and prices are built: see "Foreign currency"), demergers, SMSF and company rates, joint ownership, tax-loss planning view, annualised returns in the performance report. (Unrealised gains and returns including franking credits are built: see "Portfolio reports".)

### Backlog

Each item is its own future pull request.

- **Foreign dividends with no tax taken out.**
  - A directly held foreign share's dividend counts as foreign source income only when its tax field is answered as foreign tax (`taxFieldMeans: 'foreign'`).
  - With no tax withheld the question isn't asked, so the dividend stays at item 11: 11S, or 11T and 11U for a New Zealand franking company's franked dividend.
  - Tax withheld on an AUD payment is inferred as TFN withholding, so it lands at 11S and 11V, Estimated, until the taxpayer answers.
  - Only directly held foreign shares are affected: foreign income through ETFs and managed funds comes from the annual tax statement. Payments are almost always in AUD, so currency can't tell.
  - With directly held foreign shares (Phase 3), add a "Foreign company share" holding type, set once per holding, that sends every dividend to question 20 (decided 6 Dec 2026).
- **Needs data in the style of Wealthfolio's Data Health** (planned 19 Dec 2026). Add-ons can't add checks to Wealthfolio's Data Health page (its checks are built into core with fixed categories, and the SDK has no health API), so Needs data stays the add-on's own health page in AU Investor's header and takes Data Health's look, so the two read as the same kind of page.
  - **Page:** "Updated" with the time and a refresh button at the top, as Data Health has. With nothing to fix, Data Health's empty state: a check mark, "Nothing needs data", and a line saying every figure the add-on can confirm is confirmed.
  - **Rows:** one row per kind of item, not one per item: a severity dot, the title and a count badge, a one-line message, and a category badge with its icon (hidden on a phone, as Data Health does). Selecting a row opens a detail sheet listing its items, each with its fix (`IssueActions`, `IssueQuestion`), from the right on a wide screen and the bottom on a phone.
  - **Severity**, kept per code in `src/ui/shared/fixes.ts`: Warning for an item that makes a figure Needs review, Info for one that leaves it Estimated (a tax field inferred, AMIT changes spread by units). Severity filter chips above the list, as Data Health has.
  - **Categories:** Holdings (holding types), Dividends and distributions, Annual tax statements, Parcels and sales (opening parcels, chosen parcels, AMIT cost base changes, 30 June 2027 values), Prices and exchange rates, Saved details (changed or orphaned), Year questions (related payments, foreign tax over $1,000).
  - **Filters:** the taxpayer, year, account and holding toolbar stays.
  - **The Needs review panel** opens the kind's detail sheet on the item instead of marking a row in the list. For a missing price or exchange rate it also says that Wealthfolio's Data Health lists these across every holding, with a link to `/health`.
  - **Code:** `src/ui/inbox/` gets the row and detail sheet beside `InboxTab.tsx`; only classes Wealthfolio's health page already uses (`bg-warning`, `bg-muted-foreground`, `text-2xs`).
  - **To decide before building:** whether an item can be dismissed, as Data Health allows. A dismissed item would still keep its figures Needs review, so it may only hide the row, or not be offered at all.
- **Feature request to Wealthfolio:** a Data Health API for add-ons (`ctx.api.health`), so an add-on can register checks that return issues (title, message, severity, affected count, and a route that opens the fix), shown on Data Health under the add-on's own category. With it, Needs data items could also appear there. Filed by the user on the Wealthfolio repository; the draft names no user data.

### Onboarding existing holdings

1. **Transaction history:** import it into Wealthfolio with its CSV activity import. DRP allotments are DIVIDEND activities with subtype `DRIP`; returns of capital use subtype `RETURN_OF_CAPITAL`.
2. **Holdings without full history:** add an Opening parcel annotation (acquisition date and cost base) for each. Built:
   - **Asking:** a transfer in with no history is listed in Needs data with "Add parcels", which opens a form for one or more parcels (date bought, before the day of the transfer; units; cost base) and where the figures came from (statement, or estimate: Estimated).
     - Parcels that don't add up to the units transferred can be saved but stay Needs review.
   - **Parcel ids:** each saved parcel keeps its id when the form is saved again, since a sale's parcel selection refers to it, and a new parcel gets an id stamped with the save's time, so a deleted parcel's id is never reused.
   - **Saving:** the whole set is written in one write to the transfer's year first and old copies in other years removed after it, so a failed write never loses the saved set; loading keeps only each transfer's latest set, so a failed clean-up never leaves a mix.
     - Deleting goes the other way: the year holding the newest set (the transfer's year, or another if the date has moved) is cleared last, so a failed delete never brings back an older set.
   - **Editing:** saved sets are listed under Opening parcels on Capital gains → Parcels with Edit, even once their units are sold, to replace estimates with statement figures.
     - Each set's status is the one the parcels use: Needs review if the transfer changed since the save, the units don't add up, or the transfer is now paired (with the same accounts the engine uses, so a transfer from an excluded account doesn't pair).
3. **Past AMMA statements:** enter every year that still affects a cost base, then choose **Draft cost base change** on each (in Tax statements or Needs data) and approve the drafts on Wealthfolio's Activities page (or they go straight in, if Settings → Adding to Wealthfolio says so).
4. **Carried-forward capital losses:** enter the balance from the last lodged return.
5. **Record dates and franking:** fill in from payment advices for the years being reported; the Needs data inbox lists what is missing.

### Risks

| Risk | Mitigation |
| --- | --- |
| Uninstall wipes storage | Backup reminders; consider metadata for critical data after Phase 0 test |
| Activity edited after annotation | Fingerprint check marks it stale |
| Tax rules or labels change | Versioned rule and label tables; "rules as at" date shown in reports |
| Wrong figures relied on | Status chips, Draft badge, disclaimer, reconciliation |
| SDK changes (3.x) | Pin `minWealthfolioVersion`; wrap SDK calls in the data adapter only |
| Large histories exceed a storage value | Shard by FY with index key |
| 2027 rules amended or still unpublished (ATO trust statement form, Tax Reform No. 3 final text) | Versioned rule table citing sections of Act No. 49 of 2026; open items listed in reports until the instruments and ATO forms are published |
| No 30 June 2027 price for a holding | Needs data item; manual entry with source |

### Decisions

| Topic | Decision |
| --- | --- |
| Taxpayers in v1 | Individuals and industry super Member Direct accounts; SMSFs later |
| AMMA cost base adjustments | After an AMMA is saved, **Draft cost base change** (asked for by the user, not done on save) creates DRAFT ADJUSTMENT activities in Wealthfolio: for an AMIT, `RETURN_OF_CAPITAL` for the AMIT excess and `NOTIONAL_DISTRIBUTION` for the AMIT shortfall (tax-deferred amounts are already in these); for a non-AMIT, `RETURN_OF_CAPITAL` for tax-deferred amounts and returns of capital. An existing matching adjustment in core is linked instead of duplicated. The user reviews and posts the drafts. Needs `activities.create` |
| Parcel matching | Per account: the taxpayer's default method (FIFO unless changed, each change from its date), with per-sale parcel selection within that account |
| AMMA entry | Manual form laid out like the statement; PDF import later if needed |
| Name and repo | Australian Investor Toolkit (formerly Australian Tax Tracker); repo `wealthfolio-au-investor-toolkit`; MIT licence |
| Stale annotations | Still applied, but the figures they feed become Needs review until saved again; checked by fingerprint on every load |
| Holding type in the dividend editor | Setting it there saves the holding's AssetDefaults, so it applies to every payment from that holding |
| First run | Figures stay hidden until the disclaimer is accepted; then Settings opens if none are saved |
| Needs review | A button on every screen, opening a panel of the figure's reasons, each with a way to its fix; Confirmed and Estimated stay plain (19 Dec 2026, see "Why a figure needs review") |

### Open questions

- [ ] ATO approved form for the trust beneficiary statement (s 115-235)
- [ ] Royal Assent and final text of the Tax Reform No. 3 Bill (Schedule 4, including Senate amendments)
- [ ] Whether the apportioning method instrument is made as drafted (the draft excludes listed shares)
- [ ] How the super fund applies tax and credits franking within Member Direct (fund PDS)
- [x] FY attribution of June-quarter ETF distributions: by distribution period end (decided 28 Nov 2026; see Financial year attribution)
- [x] Meaning of the activity `tax` field: asked in plain words on the payment, else inferred from currency and residency (decided 29 Nov 2026; see Franking credits and dividends)
- [x] Taxpayers and profiles: one tax return per taxpayer, accounts assigned to a taxpayer or excluded, joint split later, filters on the registers only (decided 29 Nov 2026; see Taxpayers and filters)
