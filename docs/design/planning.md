# Design spec: Testing, phasing and planning

Part of the [design spec](../design-spec.md).

## Testing, phasing and risks

### Testing

- **Organised by feature, not by review.** Each test file covers one area (parcels, income, AMIT adjustments, foreign currency, storage, screens…); a fix found in a review gets its test in that area's file, named for the behaviour, never for the review or PR.
- **Findings and edge cases:** every finding fixed from a code review gets a test that fails without the fix, in the same change. So does each edge case found while building or reviewing: the first and last day a rule or rate applies, blank against 0, rounding limits. When a fix changes something other code reads, each place that reads it (a label, a report, a screen) is tested too. A finding that is declined, or can't be tested, is said so in the pull request, with why.
- **Locked and unlocked:** anything that changes a sale's figures, status or reasons is tested with the sale unlocked and in a locked period, both as calculated and as previewed in Parcels sold. When locked, it keeps the lock's reason beside its own, and a sale nothing changed for stays as it was. A new review step goes in `sale-review.ts`, so the preview gets it.
- **Engine unit tests (Vitest):** one fixture per rule:
  - FIFO, specific identification, 12-month boundary (day 365 vs 366), loss ordering, carried losses, split, DRP, transfer, return of capital exceeding cost base, franking gross-up, tax field as TFN / foreign / unknown (unknown maps to no label), 45-day pass/fail, small shareholder exemption, related payment made / none / unknown, AMIT excess and tax-deferred on AMIT vs non-AMIT statements, AMIT share applied before a mid-year sale, cash reconciliation with tax-deferred counted once, matching an existing core adjustment, corrected AMMA (unchanged re-save drafts nothing; changed amount goes to Needs review), post-1 July 2027 sale gated in Phase 1.
- **ATO worked examples:** encode the examples from the ATO's *Guide to capital gains tax* and *You and your shares* as golden tests, plus the Explanatory Memorandum's 2027 examples: Otis (deferred $20,000 plus a post-2027 indexed gain), XYZ trust (deferred $80,000 discount gain plus $100,000 indexed gain), JTS Trust (company beneficiary reverses indexation) and Asher (seven-step method statement, net capital gain $792,000).
- **Reconciliation:** for each account, the add-on's open cost base must equal core's `Holding.costBasis` when matching is `fifo_account`; differences are shown on the dashboard.
- **Real-year check:** before relying on the add-on, reconcile at least one full year against an independent source: broker or registry tax statements, an accountant-prepared return, or another tracker.
- **Sandbox tests:** use the repo's addon-sandbox Playwright config to check permissions and storage limits.

### Order of use

Decided 27 Dec 2026. A feature is designed for every order in which people meet it, not only for someone who has just installed it. Before building one, go through this matrix and write down in its spec section what happens in each situation that applies: what the user sees **before** using it, what they are asked **during**, and what happens **after**, when things change. Each situation that applies gets a test, named for the situation.

| # | Wealthfolio | Add-on | What to check |
| --- | --- | --- | --- |
| 1 | New, nothing in it | New | Empty screens say what to do; nothing is asked about data that isn't there |
| 2 | In use: accounts, holdings, years of sales | New | Defaults suit old data; past years aren't taken as checked; one step to accept what is right |
| 3 | New account | In use | Asked about once it matters; its figures aren't silently put with someone else's |
| 4 | New holding in a known account | In use | Which defaults it gets, and where the user sees that |
| 5 | Old transactions added, edited or deleted | In use | Saved details, locked years and past figures that change say so |
| 6 | In use | Updated from a version without the feature | A missing setting reads as "not asked yet", never as an answer; figures don't change without a word |
| 7 | In use | Setting changed later | Applies to the whole history or from a date (say which); past sales it reaches are confirmed first |
| 8 | In use | Backup restored, or a second device | An older backup without the setting still loads; changes made elsewhere aren't overwritten |

Also check each with one taxpayer and with several, and with an account in no tax return.

**Example: whose tax return an account belongs to**

| # | Before | During | After |
| --- | --- | --- | --- |
| 1 | Nothing is asked: there are no accounts | - | The setup screen shows once there is an account |
| 2 | No figures until answered | Setup screen, filled in with the first taxpayer; one click confirms | Not shown again |
| 3 | Counts under the first taxpayer. One taxpayer: a reminder. Several: Needs review | Needs data opens Settings to choose or confirm | Settled by the answer |
| 4 | Follows its account: nothing is asked | - | - |
| 5 | Follows its account; a locked year's sales show Needs review | - | - |
| 6 | Figures wait for the setup screen | It shows the choices already made | As 2 |
| 7 | - | Lists the past sales that move, then asks; refused while their taxpayer has a lock | Corrects the whole history |
| 8 | A backup without `confirmedAccounts` shows the setup screen once | As 6 | As 2 |

### Phasing

1. **Phase 0 — Spike (2 days):** scaffold, read all activities, confirm field shapes on real data, test whether UI edits keep `metadata.addons`.
2. **Phase 1 — MVP (built 30 November 2026, version 0.2.0; complete in 1.0.0):**
   - 30 June 2027 snapshot capture (must ship before July 2027)
   - settings, dividend annotations with period ends, record dates and per-asset defaults, FY by distribution period, record-date-weighted AMIT apportionment, full AMMA annotations with cash reconciliation, DRAFT `RETURN_OF_CAPITAL` / `NOTIONAL_DISTRIBUTION` activities created when an AMMA is saved (after matching existing core adjustments, see below), parcels (FIFO per account), discount, losses, 45-day holding period rule with the small shareholder exemption, FY income and CGT reports, label summary, CSV export, backup/restore, disclaimer.
3. **Phase 2:** split-gain calculation with CPI indexation (built in 1.1.0: see "CGT changes from 1 July 2027"), gain categories on trust statements (the minimum tax is not worked out: see "CGT changes from 1 July 2027"), AMMA PDF import if manual entry proves slow; reconciliation view. (Specific identification and the default matching methods are built: see "Parcel management".)
   - Each release from October 2027 adds the CPI quarters the ABS has published.
   - Before FY 2027/28 returns are due: check 18H and 18A against the published return and raise `FIRST_UNPUBLISHED_RETURN_FY`, and read the trust statements' gain categories.
4. **Phase 3:** foreign income in AUD (purchases, sales and prices are built: see "Foreign currency"), demergers, SMSF and company rates, joint ownership, tax-loss planning view, annualised returns in the performance report. (Unrealised gains and returns including franking credits are built: see "Portfolio reports".)

### Out of scope

- **Foreign tax residents** (decided 27 Dec 2026): not supported. The add-on is only for people who were Australian tax residents for the whole time they held their investments, and its figures are wrong for anyone else. The README and Settings → Taxpayers say so.
  - Their rules differ throughout: gains and losses on assets that aren't taxable Australian property, which most listed shares and ETFs aren't, are disregarded (ITAA 1997 s 855-10, s 855-15, s 855-40); the CGT discount is cut for days as a foreign or temporary resident after 8 May 2012 (s 115-105, s 115-115); and becoming or ceasing to be a resident resets cost bases or is itself a CGT event (s 855-45, s 104-160).
  - Supporting only part of this, such as removing the discount, would give figures that look right and aren't.

### Backlog

Each item is its own future pull request.

- **Foreign dividends with no tax taken out.**
  - A directly held foreign share's dividend counts as foreign source income only when its tax field is answered as foreign tax (`taxFieldMeans: 'foreign'`).
  - With no tax withheld the question isn't asked, so the dividend stays at item 11: 11S, or 11T and 11U for a New Zealand franking company's franked dividend.
  - Tax withheld on an AUD payment is inferred as TFN withholding, so it lands at 11S and 11V, Estimated, until the taxpayer answers.
  - Only directly held foreign shares are affected: foreign income through ETFs and managed funds comes from the annual tax statement. Payments are almost always in AUD, so currency can't tell.
  - With directly held foreign shares (Phase 3), add a "Foreign company share" holding type, set once per holding, that sends every dividend to question 20 (decided 6 Dec 2026).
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
| 2027 rules amended or still unpublished (ATO trust statement form) | Versioned rule table citing sections of Act No. 49 of 2026; open items listed in reports until the instruments and ATO forms are published |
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
| First run | Figures stay hidden until the disclaimer is accepted and the owner of each account confirmed; then Settings opens if none are saved |
| New features | Designed and tested for every order of use: see "Order of use" (27 Dec 2026) |
| Needs review | A button on every screen, opening a panel of the figure's reasons, each with a way to its fix; Confirmed and Estimated stay plain (19 Dec 2026, see "Why a figure needs review") |

### Open questions

- [ ] ATO approved form for the trust beneficiary statement (s 115-235)
- [x] Royal Assent and final text of Tax Reform No. 3 (Act No. 112 of 2026, assented 2 December 2026; Schedule 4 read)
- [ ] Whether the apportioning method instrument is made as drafted (the draft excludes listed shares)
- [ ] How the super fund applies tax and credits franking within Member Direct (fund PDS)
- [x] FY attribution of June-quarter ETF distributions: by distribution period end (decided 28 Nov 2026; see Financial year attribution)
- [x] Meaning of the activity `tax` field: asked in plain words on the payment, else inferred from currency (decided 29 Nov 2026; see Franking credits and dividends)
- [x] Taxpayers and profiles: one tax return per taxpayer, accounts assigned to a taxpayer or excluded, joint split later, filters on the registers only (decided 29 Nov 2026; see Taxpayers and filters)
