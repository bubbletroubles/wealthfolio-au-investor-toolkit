# Design spec: Architecture and data model

Part of the [design spec](../design-spec.md).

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
- **DRP can be recorded as a cash DIVIDEND plus a separate BUY** for the allotment, instead of DIVIDEND subtype `DRIP`. Both shapes produce one parcel; the dividend stays income either way. It can also be a DRIP entry plus a cash DIVIDEND for the leftover (Tax engine, "Reinvested dividends").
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
  pairedWith?: { activityId: string; fingerprint: string };   // the reinvested or cash part of the same dividend (Tax engine, "Reinvested dividends")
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
  holdingMatching?: { taxpayerId: string; assetId: string; accountId?: string; method: 'fifo' | 'lifo' | 'maximise_gain' | 'minimise_gain' | 'minimise_cgt' | 'default'; from: string }[];  // a holding's own method, in one account or (no accountId) all; 'default' ends it
  matchingLocks?: { taxpayerId: string; through: string | null; at: string; holdings: { assetId: string; hash: string }[] }[];  // locks on past sales, newest last; through null = unlocked (Locking past sales)
  accountMatching?: { accountId: string; assetId?: string; method: 'fifo' | 'lifo' | 'maximise_gain' | 'minimise_gain' | 'minimise_cgt'; from: string; until: string; discountRate?: number }[];  // methods kept for an account's earlier sales when it moves to another taxpayer or its taxpayer's discount changes, each with the CGT discount Minimise CGT used to rank those sales
  amitApportionment: 'record_date_weighted' | 'units_at_30_june';  // always record-date weighted; 'units_at_30_june' is no longer offered and is ignored
  cgtRules: { version: string; smsfDiscount: number; withinCategoryLossOrder: 'largest_gain_first' | 'manual' };  // category order fixed by s 102-5
  cpi: { source: 'abs' | 'manual'; series?: string; table?: { quarter: string; index: number }[] };
  minTaxEstimate?: { taxpayerId: string; fy: number; taxableIncomeAud: number; incomeSupportExempt: boolean }[];
  carriedLosses: { taxpayerId: string; fy: number; amountAud: number }[];
  relatedPaymentsDeclaration?: { taxpayerId: string; fy: number; noneMade: boolean }[];  // "I made no related payments this year"
  trustCreditClaims?: { taxpayerId: string; fy: number; credits: { id: string; creditAud: number; claimAud: number }[] }[];  // 13Q and 20F claimed where the 45-day rule applies, and the credits it was given for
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

A shard over 200 KB splits into `au:v1:ann:fy2026:2`, and the index records it. Entries stay in the part they are in; a transfer's opening parcels are replaced as one set, stored together in one write (a set too big for one part, hundreds of parcels, takes several); a part that grows past the limit sends some on to the next, and the last part is written first, so an entry that moves is stored in its new part before the one it leaves is rewritten and a failed write never loses it (`src/store/shard-parts.ts`).

### Integrity

- **Stale:** the activity's current fingerprint differs from the saved one → Needs review, for every kind of detail (dividend details, parcel selections, opening parcels, statement payments).
  - The fingerprint includes every activity field a calculation reads.
  - Versions have been published, so its fields are never changed in place: a change needs a versioned comparison (each new version is prefixed, and a saved fingerprint is compared using the version it was made with), so existing saved details are not all flagged at once.
  - Version 1 (no prefix) was saved up to 0.5.0. Version 2 (`v2:`, from 0.6.0) adds the exchange rate, which converted trades use. Details saved with version 1 can't notice a changed exchange rate until they are saved again. Details with no fingerprint (an edited backup) don't match, so they are Needs review.
- **One copy per key:** saving details writes them to the shard of the activity's current year and removes any copy in another year's shard (the date may have moved in Wealthfolio); delete removes every copy. If a failed write or an older version left copies, the newest `updatedAt` wins, on load and when the year is next saved.
- **Settings saves** apply each change to the latest saved settings, one save at a time, so two quick changes can't overwrite each other.
- **Orphaned:** the activity id no longer exists → listed in the inbox to delete or keep.
- **Backup reminder:** once anything is saved, the Summary shows a reminder when no backup has been exported, or the last export was more than 30 days ago. The export date is kept in `au:v1:lastbackup`, which is not itself in backups.
- **Migrations:** `schemaVersion` bump runs a migration on load and writes a backup copy first.
- **Backup:** Settings → Export saves a single JSON (`{ format: "au-investor-toolkit-backup", version: 1, exportedAt, values }`, every `au:v1:*` key) via `files.openSaveDialog`.
  - Restore reads the file with a browser file picker (the SDK has no file-open dialog that returns content), validates it (format, version, only `au:v1:*` keys, every indexed shard present) before writing, writes shards before the index, and deletes keys the backup lacks.
  - Decided 25 Dec 2026: only backups the add-on exported are supported, not ones edited by hand. Restore's checks are there to refuse a damaged file, and nothing is built for details only an edited file could hold.
  - A reminder appears after 30 days without a backup (not built yet).
