# Design spec: Reports and exports

Part of the [design spec](../design-spec.md).

## Reports and exports

Every report covers one financial year per taxpayer and exports through `files.openSaveDialog` as CSV, with the disclaimer footer, the rules applied and the count of unconfirmed items.

**As built (Yearly summary → Tax agent files):** five CSV files per taxpayer and year:

- **Files:** label summary (with the s 102-5 method statement lines), tax return by holding (what myTax asks for, record by record: see [By holding](screens.md#by-holding)), CGT schedule, income schedule (with the credit allowed after the holding period rule, the 45-day result, and TFN, foreign and non-resident withholding in their own columns) and cost base register (parcels held now).
- **Header:** the first row names the report, taxpayer and year.
  - While any figure in the file is not Confirmed, the second row reads "DRAFT - N figures in this file not Confirmed. Do not lodge from this file as it is."; when the file's own rows are all Confirmed but the year isn't, it reads "DRAFT - other figures for this year are not Confirmed (see Needs data)."
- **Footer:** each file ends with the export date, the year's Needs data count, the disclaimer, and the date the tax rules were last reviewed (`RULES_REVIEWED`).
- **Formula guard:** text cells a spreadsheet would read as a formula (starting =, +, - or @) get a leading apostrophe, since account names are typed by users.
- **Not built yet:** JSON export.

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

The label summary has one row per label: `label`, `description`, `amount_aud`, `status`. What each holding adds is in a file of its own, one row per line (tax return by holding). ETF distributions are entered on myTax's **managed fund distributions** screen, not trust distributions; that file's `section` says which screen each record belongs on.

### Other reports

- **Nothing left out:** the tests list every field each file is made from, with its column or why it is left out (`reports-test-helpers.ts`), so a new field can't be missed: the type check fails until its column is decided.
- **CGT schedule:** one row per parcel consumed — asset, acquired, disposed, units, cost base, proceeds, gain, discount method, matching method and where it was set.
- **Income schedule:** one row per payment — date, asset, cash, franked, unfranked, credit, withholding, 45-day result, status.
- **Unrealised gains:** open parcels with cost base, market value, gain, the date each becomes discount-eligible, and from 30 June 2027 the locked-in pre-2027 gain. Built as the Unrealised CGT portfolio report (below), with the deferred pre-2027 gain from 1 July 2027 and, since Phase 2, CPI indexation of the gain after it where the CPI quarters are published.
- **Cost base register:** per asset, parcels with every AMIT and return-of-capital adjustment applied, and the first day a sale of each passes the 12-month test (`discount_eligible_from`) and what the discount covers (`cgt_discount`).

### Portfolio reports

**As built (the Reports tab):**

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
  - Franking credits: for a company, the full credit entered on the payment (not the credit allowed after the 45-day rule); for a trust or ETF, in full too, whatever is claimed under that rule: the annual tax statement's 13Q plus 20F (Australian franking credits from a New Zealand franking company, s 220-25, s 220-30; ATO question 20 Part G), spread over the statement's payments by their cash.
  - Foreign tax credits: tax paid overseas on the income, which comes back as the foreign income tax offset (ATO question 20 Part H). For a company, the foreign tax withheld from the payment; for a trust or ETF, the statement's 20O, spread the same way.
  - A payment no statement covers yet gets $0 of both credits and is Needs review, since its credits arrive on a later statement (Estimated while that statement can't have been issued yet).
  - Units are counted per account and holding (a split applies to its own account's units), in the parcels' order and dates (`activity-order.ts`: a paired transfer leaves on the earlier of its two dates and arrives on the later; on one day, additions, cost changes, splits, sales, transfers out, transfers in), then added up per holding, so they agree with Capital gains → Parcels.
    - A sale or transfer out of more units than the account holds is Needs review, since the history before it is incomplete; selling every unit is not.
  - Prices are read only for holdings traded by the end of the period, four requests at a time.
  - Values use the last close on or before the date, at most 7 days old (`closeOn`), in AUD or converted to it (see "Foreign currency"); without one, see "Holdings with no recent price" below. Purchases and sales in another currency are in AUD with the status of their exchange rate (see "Foreign currency"); one with no rate is Needs review.
  - **Holdings with no recent price** (decided 27 Dec 2026; `unpriced.ts`, `lastPrice`): a delisted or suspended share, or a gap in Wealthfolio's prices. Each is Estimated, with a note, and nothing has to be entered:
    - **Since sold, with no price until then:** what it went on to pay from the day after the date until it was sold: sale proceeds, dividends and returns of capital, less anything bought. The last market price would be wrong for a company that has paid out most of its value since. It needs an earlier price: a holding never priced hasn't been shown to have stopped trading, and years of gain would be hidden. A payment after the sale is left out, as a gain on its own day. A transfer between the user's accounts isn't a sale, even when only one of them is shown. A sale whose exchange rate needs review makes the value Needs review too. The note says why a value is needed (the period starts while the units were held), so the same holding can be Confirmed over a longer period.
    - **Otherwise the last price,** however old. One added in Wealthfolio (Add Quote) takes over: from its day, or, for $0 (worthless), once the last price above $0 is more than 7 days old. A price provider's $0 is ignored.
    - **Paid something since the last price: Needs review, at $0,** asking for a newer price, dated from the latest payment on. The payment would be counted twice, and taking it off the price was tried and dropped (27 Dec 2026): Wealthfolio doesn't say which units a payment was for, so transfers, late entries and payments split between accounts gave wrong values shown as Estimated. A price falls for a payment on its ex-date, so a payment whose saved ex-date (`paymentExDates`) is on or before the price's day doesn't count; an ex-date from details that need review isn't used. A payment in another currency counts too; one with no amount doesn't.
    - **Also Needs review, at $0:** no earlier price at all (or the prices couldn't be read); units split since the last price, which may be for the units before it; or a last price in another currency with no exchange rate. Splits and payments are read from all the taxpayer's accounts, whichever are shown.
    - Unrealised CGT uses the last price too, as its parcels are still held, reading splits and payments from the holding's activities and income (`history`). The 30 June 2027 value never does: tax is worked out from it.
  - Total return = capital gain + dividends + franking credits + foreign tax credits: every tax credit paid for the investor counts, as each comes back as a tax offset. Each is also shown as a percentage of start value plus purchases; annualised returns are Phase 3.
  - **Chart** (`performanceSeries`, `src/ui/reports/PerformanceChart.tsx`), above the table, for the holdings the Account and Holding filters leave:
    - **Range buttons:** 1M, 3M, 6M, FY (financial year to date), 1Y (the default), 5Y and All (since the first purchase or other event the report counts, not an earlier cash deposit), ending today. The choice is kept while other screens are open. They set the period for the chart and the table, and the report's title names it ("Performance - past year").
    - **Points:** the report's totals worked out at up to 120 evenly spaced dates (`chartDates`), so the last point is the table's figures for the same period (less any holding left out, see Missing prices). A dated range starts from the value at the close before its first day, and that day is its first point, so the return starts at $0 and a one-day range (FY on 1 July) still has two points. Activities are paired and ordered, and prices sorted, once for all the points (`preparePerformance`).
    - **No holdings** in the range: a message instead of a chart and $0 figures.
    - **Missing prices** (decided 13 Dec 2026, narrowed 27 Dec 2026 to dates that "Holdings with no recent price" can't value): missing prices never show as a gain or loss, and never hide the rest of the portfolio. Each case is named above the chart as Needs review.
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
  - The columns follow the discount, not the holding period: from 1 July 2027, for an individual or trust, only a deferred gain to 30 June 2027 is discountable, and the gain after it is in the other column. A super fund's gain keeps its discount. A deferred loss counts as a loss.
  - When the year has deferred gains, an **Of which deferred** column (`deferred_gain` in the CSV) shows how much of the gains they are.
  - Its totals agree with the CGT method statement before losses and the discount; trust capital gains are in the taxable income report.
- **Unrealised CGT report** (`unrealisedReport`): each parcel held now at today's price: cost base (AMIT changes applied), market value, gain, what the discount covers and from when, and the estimated taxable gain if sold on the date, before capital losses from other parcels.
  - Every figure is at least Estimated, and no more certain than the parcel's cost base adjustments.
  - Which rules apply (`cgt-2027.ts`, following "CGT changes from 1 July 2027"):
  - **Before 1 July 2027, and always for super funds and companies:** the taxpayer's discount (50% individuals and trusts, 33⅓% super funds, none for companies) on a gain held 12 months or more.
    - Parcels with units below `UNIT_EPSILON` count as sold.
  - **From 1 July 2027, individual or trust, bought before then:** the deemed sale at 30 June 2027 (Subdiv 112-E), whatever the time held. Held under 12 months, the deferred gain gets no discount and nothing is indexed.
    - The 30 June 2027 value is the one saved in Capital gains → Parcels, else the last close on or before 30 June 2027 (at most 7 days old); without either the row is Needs review with no discount.
    - Deferred gain = 30 June 2027 value - cost base at that date; post-2027 gain = value now - (30 June 2027 value + later cost base adjustments).
    - Losses go to the deferred gain first, then the post-2027 gain (s 102-5 step 1); the discount applies to what is left of the deferred gain.
  - **Bought from 1 July 2027:** no discount; indexed after 12 months.
  - **Pre-CGT (bought before 20 September 1985), any taxpayer:** before 1 July 2027 the estimated taxable gain is $0; from then it is value now - (30 June 2027 value + later cost base adjustments), with the discount (super funds only) counted from 1 July 2027, and the reset cost base indexed from the quarter starting 1 July 2027 once the parcel has been held 12 months, counted from the original purchase (s 112-175, s 114-10(9); see "Pre-CGT assets").
    - Without a 30 June 2027 value the row is Needs review, and its discount column says it needs that value. Every pre-CGT row notes when CGT event K6 could apply.
  - **Discount column** (decided 26 Dec 2026): the same words as the Parcels page (`discountToday`, `discount-wording.ts`; see "Parcel holdings"), so a parcel that reaches 12 months from 1 July 2027 reads "Gain to 30 June 2027, from <date>", not a bare date, and a taxpayer with no discount reads "None".
    - Two cases depend on the 30 June 2027 value, which only this report reads: "Needs the 30 June 2027 value" without one, and "None (no gain to 30 June 2027)" when there is no deferred gain to discount.
    - The CSV has the words in `cgt_discount`, beside `discount_eligible_from`, which stays the 12-month date (from 1 July 2027, counted from that day for a pre-CGT parcel, here and in the cost base register).
  - **Indexation:** the cost base the post-2027 gain is worked from is indexed by the bundled CPI (`cpi.ts`; "Calculating the two gains"), for individuals and trusts, held 12 months. Where the quarter's index number isn't in the add-on yet the gain is shown unindexed, with a note. Losses are never indexed.
  - The CSV adds the rules applied, the deferred gain and the post-2027 gain. Its footer says the 2027 rules are applied, indexing by the CPI quarters the add-on has.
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
fy,account,symbol,parcel_id,acquired,disposed,units,cost_base_aud,reduced_cost_base_aud,proceeds_aud,gain_aud,held_days,discount_eligible,matching,matching_from,event,status,notes
2026,CommSec,VAS.AX,p_0193,2023-08-14,2025-11-03,120,10876.40,10876.40,12455.20,1578.80,812,true,FIFO,Portfolio default,A1 sale,Confirmed,
```

From FY 2027/28, in a year with sales from 1 July 2027, six columns follow `gain_aud` ("CGT changes from 1 July 2027"): `deferred_gain_aud`, `deferred_discountable`, `value_30_june_2027_aud`, `gain_from_1_july_2027_aud`, `cost_base_from_1_july_2027_aud` (indexed) and `indexation_factor`. Earlier years keep the columns above.
